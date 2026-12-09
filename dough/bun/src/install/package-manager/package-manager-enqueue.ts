"use on demand";
"use among threads";
import { Buf, concat } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, cut, isSame, isText, startsWithText } from "../../../rust/bytes.ts";
import { Ref, caught, failureOf, holdsFor, orderOf, unreachable } from "../../../rust/core.ts";
import { Formatter, displayed, formatted, shownFloat64 } from "../../../rust/formatting.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { saturatingAddU32 } from "../../../rust/integers.ts";
import { ThrownUsize, anyFrom } from "../../../rust/lists.ts";
import { type Aim, ToPlace, ToRef, aim, aimed, boxed } from "../../../rust/pointers.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, chunkByList, mappedList, partitionPoint, pinned, searchBy, vecCopied, vecOf } from "../../../rust/vec.ts";
import { Relaxed, bitOf, ch, i64, lastingOf, letters, subarray, u64 } from "dough";
import {
  FolderResolutionKind,
  GlobalOrRelativeKind,
  PackageWorkspaceSearchPathFormatter,
  Scripts,
  getOrPut,
  listedDependencies,
} from "../../ahead.ts";
import { type Data, Kind0, LOC_EMPTY, type Msg, RANGE_NONE, type Source, allocPrint, locDefault, rangeData } from "../../ast/index.ts";
import {
  EscapeControlCharsBStrAsDisplay,
  EscapeControlCharsRedactedResolutionFormatterU64AsDisplay,
  PathFormatOptions,
  PathSep,
  escapeControlCharsFmt,
  escapeControlCharsFmt_BStr,
  escapeControlCharsFmt_RedactedBStr,
  escapeControlCharsFmt_RedactedResolutionFormatterU642,
  fmtPathU8,
  forTerminal,
  redactedFmt,
} from "../../bun-core/fmt.ts";
import { resultUnwrapOrOom, resultUnwrapOrOom_PackagePackageU64AllocError } from "../../bun-core/global.ts";
import { Destination, ENABLE_ANSI_COLORS_STDERR, errGeneric, printTintedTo, printTo } from "../../bun-core/output.ts";
import { indexOfCharPos } from "../../bun-core/string/immutable.ts";
import { MS_PER_S as UTIL_MS_PER_S, timestamp, zBoxAsZstr, zBoxFromBytes_VecU8 } from "../../bun-core/util.ts";
import { DynamicBitSet } from "../../collections/bit-set.ts";
import {
  identityContextCtxEql_Id,
  identityContextCtxEql_U64,
  identityContextCtxHash_Id,
  identityContextCtxHash_U64,
} from "../../collections/identity-context.ts";
import { sortVecBy } from "../../collections/index-sort.ts";
import {
  type AutoHashContext,
  type HashMap,
  type OfAutoHashContext22,
  autoHashContextCtxEql_Id,
  autoHashContextCtxEql_U64,
  autoHashContextCtxHash_Id,
  autoHashContextCtxHash_U64,
} from "../../collections/zig-hash-map.ts";
import { vecTaskCallbackContextDefault } from "../../common/answers.ts";
import { StrAsDisplay } from "../../common/behind.ts";
import { type OfU32s, OfU642 } from "../../common/manuals.ts";
import { ownEql2, ownHash3 } from "../../common/traits.ts";
import {
  BEHAVIOR_OPTIONAL,
  BEHAVIOR_PROD,
  type Behavior,
  Dependency,
  type DependencyVersion,
  DependencyVersionTag,
  DependencyVersionValueKind,
  ExternalSlice,
  type ExternalStringMap,
  FEATURES_NPM,
  Features,
  LIBC_NONE,
  type NpmInfo,
  PreinstallState,
  type Repository,
  URIKind,
  VersionedURLType,
  behaviorIsBundled,
  behaviorIsEnabled,
  behaviorIsOptional,
  behaviorIsOptionalPeer,
  behaviorIsPeer,
  behaviorIsPlaced,
  behaviorIsRequired,
  behaviorIsWorkspace,
  libcForDependency,
} from "../../install-types/resolver-hooks.ts";
import { Parked } from "../auto-installer.ts";
import { Bin, binTargetEscapesPackageDir } from "../bin.ts";
import { type NpmRange, effectiveNpmRange } from "../dedupe.ts";
import {
  LINK_PATH_RULE,
  containsControlCharacter,
  dependencyCloneWithDifferentBuffers,
  dependencyRealname,
  dependencyVersionEql,
  dependencyVersionTagInfer,
  dependencyVersionTagIsNpm,
  isLinkPath,
  parseWithTag,
  trimLiteral,
} from "../dependency.ts";
import { ErrorKind, type InstallErrorError, ThrownInstallErrorError, errorName } from "../error.ts";
import { ExtractTarball } from "../extract-tarball.ts";
import { bareRepoFolderName, enqueueGitTask } from "../git-runner.ts";
import { type TaskCallbackContext, TaskCallbackContextKind, invalid_package_id } from "../index.ts";
import { Integrity } from "../integrity.ts";
import { servedPeers as installIsolatedInstallServedPeers } from "../isolated-install.ts";
import { type Lockfile, type LockfileFields, QueuedRows, type StringBuilder, linkedWorkspacePath } from "../lockfile.ts";
import { mayStayUnresolved } from "../lockfile/bun.lock.ts";
import { overrideRuleDep } from "../lockfile/override-map.ts";
import {
  Package,
  diffLockedVersionSatisfies,
  multiArrayListItemsDependencies,
  multiArrayListItemsMeta,
  multiArrayListItemsMetaMut,
  multiArrayListItemsName,
  multiArrayListItemsNameHash,
  multiArrayListItemsResolution,
} from "../lockfile/package.ts";
import { Meta } from "../lockfile/package/meta.ts";
import {
  Options,
  packages as lockfileReachablePackages,
  packagesReachedWithoutPeerProvider,
  packagesWithoutPeerProvider,
  requiredWithout,
} from "../lockfile/reachable.ts";
import { servedPeers as lockfileTreeServedPeers } from "../lockfile/tree.ts";
import {
  DedupeMapEntry,
  ForTarballError,
  ManifestOrigin,
  NetworkTask,
  ThrownForManifestError,
  ThrownForTarballError,
  addErrorOrWarning,
  errorFromForManifestError,
  errorFromForTarballError,
  storedString,
} from "../network-task.ts";
import {
  type FindResult,
  FindVersionError,
  type FindVersionResult,
  FindVersionResultKind,
  type PackageManifest,
  findVersionResultUnwrap,
} from "../npm.ts";
import type { OfflineMisses } from "../package-install.ts";
import { aliasIsSafeInstallTarget } from "../package-installer.ts";
import {
  FailureReport,
  type HeldAbout,
  HeldAboutKind,
  type LookAhead,
  ManifestFailure,
  PackageUpdateInfo,
  RemoteTurn,
  Subcommand,
  hasEnoughTimePassedBetweenWaitingMessages,
  logMut,
  verboseInstall as installPackageManagerVerboseInstall,
} from "../package-manager.ts";
import {
  GitCheckoutRequest,
  GitCloneRequest,
  GitCommitRequest,
  type Id,
  type Job,
  JobKind,
  type Subject,
  SubjectKind,
  TarballSourceKind,
  Task,
  ThrownId,
  idForGitCheckout,
  idForGitClone,
  idForGitCommit,
  idForManifest,
  idForNpmPackage,
  idForTarball,
  subjectDependency,
  subjectStaysUnpinned,
} from "../package-manager-task.ts";
import { steersCatalogsToLatest } from "./package-jsoneditor.ts";
import {
  ThrownDirectoryError,
  exitOrLog,
  getTemporaryDirectory,
  globalLinkDirPath,
  isFolderInCache,
  lockedTarball,
  manifestCacheTemporaryDirectory,
  manifestDiskCacheCtx,
  repinsTarball,
  skipsVerify,
  tryGetCacheDirectory,
  tryGetTemporaryDirectory,
  tryGlobalLinkDir,
} from "./package-manager-directories.ts";
import { determinePreinstallState, getPreinstallState, setPreinstallState } from "./package-manager-lifecycle.ts";
import {
  DO_PREFETCH_RESOLVED_TARBALLS,
  DO_SAVE_LOCKFILE,
  DO_SAVE_YARN_LOCK,
  DO_UPDATE_TO_LATEST,
  OfflineMode,
  enableManifestCache,
  enableManifestCacheControl,
  logLevelIsSilent,
  logLevelIsVerbose,
  logLevelShowProgress,
} from "./package-manager-options.ts";
import { assignResolution, assignRootResolution, scopeForPackageName } from "./package-manager-resolution.ts";
import type { ListedDependencies, PackageManager } from "./process-dependency-list.ts";
import { endProgressBar, startProgressBarIfNone } from "./progress-strings.ts";
import {
  CallerKind,
  allocGithubUrl,
  drainDependencyList,
  failUpdateRequests,
  flushNetworkQueue,
  generateNetworkTaskForTarball,
  hasCreatedNetworkTask,
  isNetworkTaskRequired,
  markNetworkTaskFailed,
  networkTaskHasFailed,
  pendingTaskCount,
  scheduleTasks,
} from "./run-tasks.ts";
import { indexOfUpdateRequest, isUpdateRequest } from "./update-request.ts";
import { PackageManifestMap } from "../package-manifest-map.ts";
import { type Callback, CallbackKind, EnqueueAfterState, PatchTask, callbackApplyMut } from "../patch-install.ts";
import { lockedScpLike } from "../repository.ts";
import {
  type ResolutionFormatterU64,
  ResolutionType,
  TAG_Folder,
  TAG_Git,
  TAG_Github,
  TAG_LocalTarball,
  TAG_Npm,
  TAG_RemoteTarball,
  TAG_Root,
  TAG_Workspace,
  type TaggedValue,
  TaggedValueKind,
} from "../resolution.ts";
import type { FolderResolution, GlobalOrRelative } from "../resolvers/folder-resolver.ts";
import { UpdateScope } from "../update-scope.ts";
import { patchedDependencyKeys } from "../update-transitive.ts";
import { CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import type { Display } from "../../model/core/fmt.ts";
import { flush } from "../../model/core/output.ts";
import { eventLoopHandleIterationNumber } from "../../model/event-loop/any-event-loop.ts";
import { runTasks } from "../../model/install/package-manager-real/run-tasks.ts";
import { intoBatch } from "../../model/install/package-manager-task.ts";
import { type ScopeGuard, guard as scopeguardGuard } from "../../model/scopeguard.ts";
import { Batch } from "../../model/threading/thread-pool.ts";
import { GenericPath } from "../../paths/path.ts";
import type { HeapBackend } from "../../paths/path-backend.ts";
import { fromPortable, fromPortableRooted } from "../../paths/portable.ts";
import { FileSystem } from "../../resolver/index.ts";
import {
  type SemverStringString,
  SlicedString,
  builderStringHash,
  stringEql,
  stringFmt,
  stringInit,
  stringIsEmpty,
  stringSlice,
  stringSliced,
} from "../../semver/index.ts";
import type { Group } from "../../semver/intersects.ts";
import { GroupFormatterAsDisplay } from "../../semver/semver-query.ts";
import { VersionType } from "../../semver/version.ts";

function verboseInstall(): boolean {
  return installPackageManagerVerboseInstall();
}

const MS_PER_S: number = Number(UTIL_MS_PER_S);

function bindExisting(
  this_: PackageManager,
  dependencyId: u32,
  packageId: u32,
  successFn: (a: PackageManager, b: u32, c: u32) => void,
): Pinned<ResolvedPackageResult> | null | ThrownInstallErrorError {
  successFn(this_, dependencyId, packageId);
  // Read this after `successFn`, which can change the packages array.
  return new ResolvedPackageResult(
    new Package<u64>(
      this_.lockfile.packages.name.room[packageId],
      this_.lockfile.packages.nameHash.room[packageId],
      this_.lockfile.packages.resolution.room[packageId].copy(),
      this_.lockfile.packages.dependencies.room[packageId],
      this_.lockfile.packages.resolutions.room[packageId],
      this_.lockfile.packages.meta.room[packageId].copy(),
      this_.lockfile.packages.bin.room[packageId],
      this_.lockfile.packages.scripts.room[packageId],
    ).copy(),
    false,
    null,
  );
}

function taskCallbackList(this_: PackageManager, taskId: Id): Pinned<Vec<TaskCallbackContext>> {
  return this_.taskQueue.getOrPutVec(taskId, vecTaskCallbackContextDefault).valuePtr;
}

/** Makes a git, GitHub or tarball dependency wait for the task that fetches its package. */
function waitForRemoteTask(this_: PackageManager, taskId: Id, waiter: TaskCallbackContext): void {
  const waiting = taskCallbackList(this_, taskId);
  // `requestRemotePackageAhead` may have put the dependency on the list before its turn.
  if (
    !waiting
      .all()
      .some(
        item =>
          item.kind === TaskCallbackContextKind.Dependency &&
          waiter.kind === TaskCallbackContextKind.Dependency &&
          item.value === waiter.value,
      )
  )
    waiting.push(waiter);
  if (!this_.remotePackages.tasks.all().includes(taskId)) this_.remotePackages.tasks.push(taskId);
}

/** Returns false if `taskId` already had a list, which means the task was started earlier. */
function pushTaskCallback(this_: PackageManager, taskId: Id, callback: TaskCallbackContext): boolean {
  "use inline";
  const entry = this_.taskQueue.getOrPutVec(taskId, vecTaskCallbackContextDefault);
  entry.valuePtr.push(callback);
  return !entry.foundExisting;
}

/** What `bindRow` did with a dependency. */
export const enum RowKind {
  /** The dependency is resolved, or it cannot be and the reason is logged. */
  Done,
  /** The dependency needs the manifest that this task is fetching, so it must be tried again. */
  Waiting,
}
export type Row = { readonly kind: RowKind.Done } | { readonly kind: RowKind.Waiting; readonly value: Id };

/**
 * Resolves a dependency that the command wants resolved. With its manifest at hand that happens
 * right here, and the code that follows can rely on it. Otherwise a copy of `dependency` is
 * queued, and so is every later one: they are resolved in the order they were asked for.
 */
export function enqueueDependencyWithMain(
  this_: PackageManager,
  id: u32,
  dependency: Pinned<Dependency>,
  resolution: u32,
  installPeer: boolean,
): true | ThrownInstallErrorError {
  if (!this_.lockfile.scratch.dependencyListQueue.hasCommandedRows()) {
    const row = bindRow(this_, id, dependency, resolution, installPeer, assignResolution, false);
    if (row instanceof ThrownInstallErrorError) return row;
    if (row.kind === RowKind.Done) return true;
  }
  this_.lockfile.scratch.dependencyListQueue.pushCommanded(id, dependency.clone(), installPeer);
  return true;
}

/** Returns a queued dependency in the form that it should be resolved in. */
function queuedRow(this_: PackageManager, id: u32, queuedRows: QueuedRows): Pinned<Dependency> {
  "use inline";
  const askedAs = queuedRows.fromCommand ? this_.lockfile.scratch.dependencyListQueue.withAskedAs(id) : null;
  return askedAs ?? this_.lockfile.buffers.dependencies.room[id];
}

export function enqueueDependencyList(this_: PackageManager, dependenciesList: ExternalSlice<Pinned<Dependency>>): void {
  // Step 1. Go through main dependencies
  const end = saturatingAddU32(dependenciesList.off, dependenciesList.len);
  let i: u32 = dependenciesList.off;
  // we have to be very careful with pointers here
  while (i < end) {
    const dependency = pinned(this_.lockfile.buffers.dependencies.room[i].clone());
    const resolution = this_.lockfile.buffers.resolutions.room[i];
    const result = enqueueDependencyWithMain(this_, i, dependency, resolution, false);
    if (result instanceof ThrownInstallErrorError) {
      const err = result.error;
      addDependencyError(this_, dependency, err);
    }
    i = (i + 1) >>> 0;
  }
  drainDependencyList(this_);
}

/**
 * Resolves the queued dependencies from the front of the queue, and stops at the first one whose
 * manifest has not arrived. `runTasks` calls this again after every batch of finished tasks.
 */
export function advance(this_: PackageManager): void {
  // Trying the same dependency again is pointless until the task that it waits for has ended.
  const taskId = this_.lockfile.scratch.dependencyListQueue.waitsFor;
  if (
    taskId !== null &&
    !this_.lookAhead.arrived.all().includes(taskId) &&
    !this_.manifestFailures.containsKey(taskId, identityContextCtxHash_Id)
  ) {
    requestAhead(this_);
    return;
  }
  this_.lockfile.scratch.dependencyListQueue.waitsFor = null;
  for (;;) {
    for (
      let head: QueuedRows | null = this_.lockfile.scratch.dependencyListQueue.head();
      head !== null;
      head = this_.lockfile.scratch.dependencyListQueue.head()
    ) {
      const from = head.rows.off;
      const end = head.rows.end();
      for (let id = from; id < end; id++) {
        const dependency = pinned(queuedRow(this_, id, head).clone());
        const resolution = this_.lockfile.buffers.resolutions.room[id];
        // It stays unresolved, which `verifyResolutions` reports if it matters.
        const result = bindRow(this_, id, dependency, resolution, head.installPeer, assignResolution, false);
        if (!(!(result instanceof ThrownInstallErrorError) && result.kind === RowKind.Done)) {
          if (!(result instanceof ThrownInstallErrorError) && result.kind === RowKind.Waiting) {
            const taskId = result.value;
            const queue = this_.lockfile.scratch.dependencyListQueue;
            queue.finishRowsBefore(head, id);
            queue.waitsFor = taskId;
            requestAhead(this_);
            return;
          }
          if (result instanceof ThrownInstallErrorError) {
            const err = result.error;
            if (head.fromCommand) addDependencyError(this_, dependency, err);
          }
        }
      }
      this_.lockfile.scratch.dependencyListQueue.finishRowsBefore(head, head.rows.end());
    }
    // The queue is empty, so it is the turn of the next git, GitHub or tarball package.
    if (this_.remotePackages.tasks.length === 0) return;
    if (!this_.appendNextRemotePackage(RemoteTurn.InOrder)) {
      // While the queue waits for that package, the look-ahead goes on from the others.
      requestAhead(this_);
      return;
    }
  }
}

/** Logs the error to `this.log`. The install fails later, when `hasErrors()` is checked. */
export function addDependencyError(this_: PackageManager, dependency: Pinned<Dependency>, err: InstallErrorError): void {
  "use cold";
  const pathSep = dependency.version.tag() === DependencyVersionTag.Folder ? PathSep.Auto : PathSep.Any;
  const realname = dependencyRealname(dependency);
  const pathFmt = fmtPathU8(this_.lockfile.str(realname), new PathFormatOptions(pathSep, false));
  const log = logMut(this_);
  if (behaviorIsOptional(dependency.behavior) || behaviorIsPeer(dependency.behavior)) {
    log.addWarningWithNote(
      null,
      locDefault(),
      bytesNear(errorName(err)),
      `error occurred while resolving ${formatted(f => pathFmt.fmt2(f))}`,
    );
    return;
  }
  log.addZigErrorWithNote(errorName(err), `error occurred while resolving ${formatted(f => pathFmt.fmt2(f))}`);
}

/** Brings a package of the lockfile into the cache. `canEnqueueInstallTask` must hold for it. */
export function enqueueInstallTask(
  this_: PackageManager,
  dependencyId: u32,
  packageId: u32,
  taskContext: TaskCallbackContext,
  patchNameAndVersionHash: u64 | null,
): void {
  const tag = multiArrayListItemsResolution(this_.lockfile.packages)[packageId].tag;
  if (tag === TAG_Git) {
    enqueueGitForCheckout(this_, dependencyId, packageId, taskContext, patchNameAndVersionHash);
    return;
  }
  if (tag === TAG_LocalTarball) {
    enqueueTarballForReading(this_, dependencyId, packageId, taskContext);
    return;
  }
  enqueueDownload(this_, dependencyId, packageId, taskContext);
}

function enqueueDownload(this_: PackageManager, dependencyId: u32, packageId: u32, taskContext: TaskCallbackContext): void {
  const name = multiArrayListItemsName(this_.lockfile.packages)[packageId];
  const resolution = multiArrayListItemsResolution(this_.lockfile.packages)[packageId];
  const githubUrl: Pinned<Buf> | null = resolution.tag === TAG_Github ? allocGithubUrl(this_, resolution.github()) : null;
  const taskId: Id =
    githubUrl !== null
      ? idForTarball(githubUrl.bytes())
      : githubUrl === null && resolution.tag === TAG_Npm
        ? idForNpmPackage(this_.lockfile.str(name), resolution.npm().version)
        : idForTarball(this_.lockfile.str(resolution.remoteTarball()));
  if (hasAlreadyFailed(this_, taskId, dependencyId, packageId, taskContext)) throw new ThrownForTarballError(ForTarballError.AlreadyFailed);
  if (this_.options.offline === OfflineMode.Offline) {
    const isRequired = !isAskedByLinker(taskContext) && isPackageRequired(this_, dependencyId, packageId);
    offlineMiss(this_, taskId, "", name, isRequired);
    throw new ThrownForTarballError(ForTarballError.Offline);
  }
  if (!pushTaskCallback(this_, taskId, taskContext)) return;
  const isRequired = isPackageRequired(this_, dependencyId, packageId);
  const package_ = pinned(
    new Package<u64>(
      this_.lockfile.packages.name.room[packageId],
      this_.lockfile.packages.nameHash.room[packageId],
      this_.lockfile.packages.resolution.room[packageId].copy(),
      this_.lockfile.packages.dependencies.room[packageId],
      this_.lockfile.packages.resolutions.room[packageId],
      this_.lockfile.packages.meta.room[packageId].copy(),
      this_.lockfile.packages.bin.room[packageId],
      this_.lockfile.packages.scripts.room[packageId],
    ).copy(),
  );
  const task = generateNetworkTaskForTarball(
    this_,
    taskId,
    githubUrl !== null ? githubUrl.bytes() : null,
    isRequired,
    { kind: SubjectKind.Package, id: packageId, reachedBy: dependencyId },
    package_,
  );
  if (task !== null) {
    this_.networkTarballBatch.push(NetworkTask.intoRequest(task));
    scheduleTasks(this_);
  }
}

function enqueueTarballForReading(this_: PackageManager, dependencyId: u32, packageId: u32, taskContext: TaskCallbackContext): void {
  const resolution = pinned(multiArrayListItemsResolution(this_.lockfile.packages)[packageId].copy());
  const taskId = idForTarball(this_.lockfile.str(resolution.localTarball()));
  if (hasAlreadyFailed(this_, taskId, dependencyId, packageId, taskContext)) throw new ThrownForTarballError(ForTarballError.AlreadyFailed);
  if (!pushTaskCallback(this_, taskId, taskContext)) return;
  const alias = this_.lockfile.buffers.dependencies.room[dependencyId].name;
  const task = enqueueLocalTarball(this_, taskId, { kind: SubjectKind.Package, id: packageId, reachedBy: dependencyId }, alias, resolution);
  this_.taskBatch.push(intoBatch(task));
}

/**
 * Returns `Err(Offline)` if the repository isn't cached. Nothing is queued then, and the caller
 * counts the package as failed or skipped.
 */
function enqueueGitForCheckout(
  this_: PackageManager,
  dependencyId: u32,
  packageId: u32,
  taskContext: TaskCallbackContext,
  patchNameAndVersionHash: u64 | null,
): void {
  const resolution = pinned(multiArrayListItemsResolution(this_.lockfile.packages)[packageId].copy());
  const repository = resolution.git();
  const alias = this_.lockfile.buffers.dependencies.room[dependencyId].name;
  const url = this_.lockfile.str(repository.repo);
  const cloneId = idForGitClone(url);
  const checkoutId = idForGitCheckout(url, this_.lockfile.str(repository.resolved));
  const isCloned = this_.gitRepositories.containsKey(cloneId, autoHashContextCtxHash_Id);
  const isRequired = isCloned || isPackageRequired(this_, dependencyId, packageId);
  // --offline: decide before any queue registration, so an optional miss leaves
  // nothing behind and a later required edge still reaches the report
  if (!isCloned && offlineGitMiss(this_, cloneId, alias, isRequired && !isAskedByLinker(taskContext)))
    throw new ThrownForTarballError(ForTarballError.Offline);
  if (!pushTaskCallback(this_, checkoutId, taskContext)) return;
  if (isCloned) {
    const resolved = storedString(this_.lockfile.str(repository.resolved));
    const task = enqueueGitCheckout(
      this_,
      checkoutId,
      { kind: SubjectKind.Package, id: packageId, reachedBy: dependencyId },
      alias,
      resolution,
      resolved,
      patchNameAndVersionHash !== null ? [packageId, patchNameAndVersionHash] : null,
    );
    enqueueGitTask(this_, task);
  } else {
    taskCallbackList(this_, cloneId).push({ kind: TaskCallbackContextKind.GitCheckout, dependencyId, packageId });
    if (!hasCreatedNetworkTask(this_, cloneId, isRequired)) {
      const task = enqueueGitClone(this_, cloneId, alias, repository);
      enqueueGitTask(this_, task);
    }
  }
}

/** A dependency that `LookAhead` follows. */
export class Wanted implements Value {
  constructor(
    /**
     * The name in package.json, the version range, and the name in the registry. They share a
     * buffer so that one parsed `dependency::Version` can point at the first two.
     */
    readonly text: Bytes,
    readonly aliasLen: usize,
    readonly rangeLen: usize,
    /** The hash of the name in the registry. */
    readonly nameHash: u64,
    /** True if it was found during the peer pass, which installs the peers that nothing provides. */
    readonly followsPeers: boolean,
  ) {}

  static new(alias: Bytes, range: Bytes, name: Bytes, nameHash: u64, followsPeers: boolean): Wanted {
    "use inline";
    const buffer = pinned(concat(alias, range, name));
    return new Wanted(/* text */ buffer.bytes(), alias.length, range.length, nameHash, followsPeers);
  }

  /** The name that the registry knows the package by. */
  getName(): Bytes {
    return cut(this.text, this.aliasLen + this.rangeLen);
  }

  /** The strings of the returned version are in `this.text`. */
  version(): DependencyVersion | null {
    const at = this.aliasLen;
    const alias = cut(this.text, 0, at);
    const rest = cut(this.text, at);
    const range = cut(rest, 0, this.rangeLen);
    return parseWithTag(
      stringInit(this.text, alias),
      null,
      range,
      dependencyVersionTagInfer(trimLiteral(range)),
      SlicedString.init(this.text, range),
      null,
      null,
    );
  }
}

/**
 * An `--offline` miss is only returned to a linker and not logged, because `reportOfflineMisses`
 * evaluates all of them together.
 */
function isAskedByLinker(context: TaskCallbackContext): boolean {
  "use inline";
  if (
    context.kind === TaskCallbackContextKind.DependencyInstallContext ||
    context.kind === TaskCallbackContextKind.IsolatedPackageInstallContext
  )
    return true;
  return false;
}

/** Returns true if `taskId` has failed, which means that nothing would answer a request for it. */
function hasAlreadyFailed(this_: PackageManager, taskId: Id, dependencyId: u32, packageId: u32, context: TaskCallbackContext): boolean {
  if (!networkTaskHasFailed(this_, taskId)) return false;
  if (isAskedByLinker(context)) reportFailedDownloadAsRequired(this_, taskId, dependencyId, packageId);
  return true;
}

/**
 * The download failed with only a warning, because only optional dependencies needed it at the
 * time. A linker that requires the package reports an error.
 */
function reportFailedDownloadAsRequired(this_: PackageManager, taskId: Id, dependencyId: u32, packageId: u32): void {
  "use cold";
  if (isNetworkTaskRequired(this_, taskId) || !isPackageRequired(this_, dependencyId, packageId)) return;
  hasCreatedNetworkTask(this_, taskId, true);
  if (logLevelIsSilent(this_.options.logLevel)) return;
  const lockfile = this_.lockfile;
  const package_ = pinned(
    new Package<u64>(
      lockfile.packages.name.room[packageId],
      lockfile.packages.nameHash.room[packageId],
      lockfile.packages.resolution.room[packageId].copy(),
      lockfile.packages.dependencies.room[packageId],
      lockfile.packages.resolutions.room[packageId],
      lockfile.packages.meta.room[packageId].copy(),
      lockfile.packages.bin.room[packageId],
      lockfile.packages.scripts.room[packageId],
    ),
  );
  errGeneric("failed to download <b>{}@{}<r>", [
    formatted(f => escapeControlCharsFmt_RedactedBStr(forTerminal(lockfile.str(package_.name)), f)),
    formatted(f =>
      escapeControlCharsFmt_RedactedResolutionFormatterU642(
        forTerminal(package_.resolution.fmt(lockfile.buffers.stringBytes.bytes(), PathSep.Auto)),
        f,
      ),
    ),
  ]);
  flush();
}

/**
 * Reports the miss once, if the package is required. Doesn't register a task, because nothing
 * would ever complete it.
 */
export function offlineMiss(this_: PackageManager, taskId: Id, what: string, name: SemverStringString, isRequired: boolean): void {
  if (isRequired && !networkTaskHasFailed(this_, taskId)) {
    // reserve + mark failed so later dependents take the already-failed path
    hasCreatedNetworkTask(this_, taskId, true);
    markNetworkTaskFailed(this_, taskId);
    const mut = logMut(this_);
    mut.addErrorFmt<Pinned<Source> | null>(
      null,
      LOC_EMPTY,
      `--offline: ${what}"${formatted(f => escapeControlCharsFmt_RedactedBStr(forTerminal<Bytes>(this_.lockfile.str(name)), f))}" is not in the cache`,
    );
  }
}

/**
 * Returns true if the clone must not be enqueued, because `--offline` is set and the repository
 * isn't in the cache.
 */
function offlineGitMiss(this_: PackageManager, cloneId: Id, name: SemverStringString, isRequired: boolean): boolean {
  if (this_.options.offline !== OfflineMode.Offline) return false;
  const folder = zBoxFromBytes_VecU8(bareRepoFolderName(cloneId));
  if (isFolderInCache(this_, zBoxAsZstr(folder))) return false;
  // let a later required edge on the same repository report it
  if (!isRequired) this_.networkDedupeMap.remove(cloneId);
  offlineMiss(this_, cloneId, "git repository for ", name, isRequired);
  return true;
}

export function enqueueParseNpmPackage(this_: PackageManager, taskId: Id, name: Bytes, network: Pinned<NetworkTask>): Task {
  const job: Job = { kind: JobKind.PackageManifest, name, network, tempDir: manifestCacheTemporaryDirectory(this_), manifest: null };
  return Task.create(this_, taskId, job);
}

export const enum DependencyToEnqueueKind {
  Resolution,
  NotFound,
  Failure,
}
export type DependencyToEnqueue =
  | { readonly kind: DependencyToEnqueueKind.Resolution; readonly packageId: u32; readonly resolution: Pinned<ResolutionType<u64>> }
  | { readonly kind: DependencyToEnqueueKind.NotFound }
  | { readonly kind: DependencyToEnqueueKind.Failure; readonly value: InstallErrorError };

export function enqueueDependencyToRoot(
  this_: PackageManager,
  name: Bytes,
  version: DependencyVersion,
  versionBuf: Bytes,
  behavior: Behavior,
): DependencyToEnqueue {
  const result = caught(() => tryGetCacheDirectory(this_), ThrownDirectoryError);
  if (result instanceof ThrownDirectoryError) {
    const why = result.error;
    exitOrLog(this_, why);
    return { kind: DependencyToEnqueueKind.NotFound };
  }
  let x: usize;
  block: {
    const strBuf = this_.lockfile.buffers.stringBytes.bytes();
    const all = this_.lockfile.buffers.dependencies.all();
    for (let id = 0; id < all.length; id++) {
      const dep = all[id];
      if (!isSame(stringSlice(dep.name, strBuf), name)) continue;
      if (!dependencyVersionEql(dep.version, version, strBuf, versionBuf)) continue;
      x = id;
      break block;
    }
    const [builder, lf]: [Pinned<StringBuilder>, LockfileFields] = this_.lockfile.stringBuilderSplit();
    const dummy = pinned(new Dependency(builderStringHash(name), stringInit(name, name), version.clone(), behavior));
    // The importing file can belong to any package, so no `npm:` alias is registered for this
    // import. The project's own aliases were registered when its package.json was parsed.
    let e: ThrownInstallErrorError;
    const cloneWithDifferentBuffers2 = dependencyCloneWithDifferentBuffers(dummy, name, versionBuf, builder);
    if (cloneWithDifferentBuffers2 instanceof ThrownInstallErrorError) {
      e = cloneWithDifferentBuffers2;
      unreachable();
    }
    const index = lf.dependencies.length;
    lf.dependencies.push(cloneWithDifferentBuffers2);
    lf.resolutions.push(invalid_package_id);
    x = index;
    break block;
  }
  const depId = x >>> 0;
  // If the project's package.json lists the peer's name, the peer resolves to what the project
  // asks for, whatever the peer's own range says. `bun install` does the same.
  const rows = this_.lockfile.buffers.dependencies.all();
  const root = this_.lockfile.rootPackage();
  let x2: u32 | null;
  if (root !== null && behaviorIsPeer(rows[depId].behavior)) {
    const ref: Gc<Ref<[u32, u32]>> = new Ref<[u32, u32]>([root.dependencies.off, root.dependencies.end()]);
    const from = ref.value[0];
    const end = ref.value[1];
    let found: u32 | null = null;
    for (let item = from; item < end; item++) {
      const own = rows[item];
      if (own.nameHash === rows[depId].nameHash) {
        const tag = own.version.tag();
        if (!(tag === DependencyVersionTag.Workspace || tag === DependencyVersionTag.Folder || tag === DependencyVersionTag.Symlink)) {
          found = item;
          break;
        }
      }
    }
    x2 = found;
  } else {
    x2 = null;
  }
  const depId2 = x2 ?? depId;
  // A peer would wait for the peer pass, which auto-install does not have, so it is resolved like
  // a regular dependency.
  const row = this_.lockfile.buffers.dependencies.room[depId2];
  if (behaviorIsPeer(row.behavior)) row.behavior = BEHAVIOR_PROD;
  // A failed lookup is remembered until the next iteration of the event loop. A 404 is remembered
  // for as long as a manifest is cached.
  const turn = eventLoopHandleIterationNumber(this_.eventLoop);
  const realName = dependencyRealname(this_.lockfile.buffers.dependencies.room[depId2]);
  const manifestTaskId = idForManifest(this_.lockfile.str(realName));
  if (this_.lockfile.buffers.resolutions.room[depId2] === invalid_package_id) {
    const entry = this_.networkDedupeMap.get(manifestTaskId, identityContextCtxHash_Id, identityContextCtxEql_Id);
    if (entry !== null && entry.missedIn !== null && entry.missedIn !== turn && i64(entry.missingUntil) <= timestamp())
      this_.networkDedupeMap.remove(manifestTaskId);
    // Copy to the stack: `bindRow` can call `Package.fromNpm`, which grows
    // `buffers.dependencies` and would invalidate a pointer taken directly into it.
    const dependency = pinned(this_.lockfile.buffers.dependencies.room[depId2].clone());
    const row = bindRow(this_, depId2, dependency, invalid_package_id, false, assignRootResolution, true);
    if (row instanceof ThrownInstallErrorError) {
      const err = row.error;
      return { kind: DependencyToEnqueueKind.Failure, value: err };
    }
  }
  // With a manifest from the disk cache, the dependency is resolved immediately and only the
  // tarball is queued.
  drainDependencyList(this_);
  const id = this_.lockfile.buffers.resolutions.room[depId2];
  let resolutionId: u32;
  if (id === invalid_package_id || pendingTaskCount(this_) > 0) {
    const wait = waitForTasks(this_);
    if (wait instanceof ThrownInstallErrorError) {
      const err = wait.error;
      return { kind: DependencyToEnqueueKind.Failure, value: err };
    }
    resolutionId = this_.lockfile.buffers.resolutions.room[depId2];
  } else {
    const pkgId = this_.lockfile.buffers.resolutions.room[depId2];
    // we managed to synchronously resolve the dependency
    resolutionId = pkgId;
  }
  if (resolutionId === invalid_package_id) {
    const i = this_.networkDedupeMap.getIndex(manifestTaskId, identityContextCtxHash_Id, identityContextCtxEql_Id);
    let dedupeMapEntry: Aim<DedupeMapEntry> | null;
    if (i !== null) {
      dedupeMapEntry =
        this_.networkDedupeMap.slots.room[i] !== null
          ? new ToPlace<DedupeMapEntry>(
              () => this_.networkDedupeMap.slots.room[i]![1],
              dedupeMapEntry2 => {
                this_.networkDedupeMap.slots.room[i] = [this_.networkDedupeMap.slots.room[i]![0], dedupeMapEntry2];
              },
            )
          : null;
    } else {
      dedupeMapEntry = null;
    }
    if (dedupeMapEntry !== null) {
      const entry = dedupeMapEntry;
      aim<DedupeMapEntry>(entry, aimed<DedupeMapEntry>(entry).withMissedIn(turn));
    }
    this_.taskQueue.remove(manifestTaskId);
    return { kind: DependencyToEnqueueKind.NotFound };
  }
  const resolution = pinned(multiArrayListItemsResolution(this_.lockfile.packages)[resolutionId].copy());
  return { kind: DependencyToEnqueueKind.Resolution, packageId: resolutionId, resolution };
}

/**
 * Auto-install: an import needs an npm package that is resolved but not in the cache. It came
 * from the lockfile on disk and nothing has asked for its tarball, or its download failed.
 */
export function downloadMissingPackage(this_: PackageManager, packageId: u32): true | ThrownInstallErrorError {
  const dependencyId = this_.lockfile.buffers.legacyPackageToDependencyId(packageId);
  if (dependencyId instanceof ThrownInstallErrorError) return dependencyId;
  const name = multiArrayListItemsName(this_.lockfile.packages)[packageId];
  const resolution = multiArrayListItemsResolution(this_.lockfile.packages)[packageId];
  // A failed download is remembered for the rest of this turn of the event loop, like a failed
  // lookup. After that it is tried again.
  const taskId = idForNpmPackage(this_.lockfile.str(name), resolution.npm().version);
  const turn = eventLoopHandleIterationNumber(this_.eventLoop);
  const entry = this_.networkDedupeMap.get(taskId, identityContextCtxHash_Id, identityContextCtxEql_Id);
  if (entry !== null && entry.failed && entry.missedIn !== turn) this_.networkDedupeMap.remove(taskId);
  try {
    enqueueDownload(this_, dependencyId, packageId, { kind: TaskCallbackContextKind.RootRequestId });
  } catch (e) {
    if (!(e instanceof ThrownForTarballError)) throw e;
    return new ThrownInstallErrorError(errorFromForTarballError(e.error));
  }
  const wait = waitForTasks(this_);
  if (wait instanceof ThrownInstallErrorError) return wait;
  if (networkTaskHasFailed(this_, taskId)) return new ThrownInstallErrorError({ kind: ErrorKind.TarballFailedToDownload });
  return true;
}

/** Blocks the thread until no task is pending. The event loop does not run. */
function waitForTasks(this_: PackageManager): true | ThrownInstallErrorError {
  if (logLevelShowProgress(this_.options.logLevel)) startProgressBarIfNone(this_);
  flush();
  const parked = pinned(Parked.new());
  let parkedLives = true;
  try {
    let result: true | ThrownInstallErrorError;
    for (;;) {
      const wakes = parked.wakes();
      if (pendingTaskCount(this_) > 0) {
        const tasks = runTasks(this_, { kind: CallerKind.BlockedImport }, false, this_.options.logLevel);
        if (tasks instanceof ThrownInstallErrorError) {
          const err = tasks.error;
          result = new ThrownInstallErrorError(err);
          break;
        }
        if (verboseInstall() && pendingTaskCount(this_) > 0) {
          if (hasEnoughTimePassedBetweenWaitingMessages(this_)) {
            const p = pendingTaskCount(this_);
            printTintedTo(Destination.Stderr, c => `${c.d}[PackageManager]${c.r} waiting for ${p} tasks\n`);
          }
        }
      }
      if (pendingTaskCount(this_) === 0) {
        result = true;
        break;
      }
      parked.wait(wakes);
    }
    parkedLives = false;
    parked.drop();
    if (logLevelShowProgress(this_.options.logLevel)) {
      endProgressBar(this_);
      flush();
    }
    if (result instanceof ThrownInstallErrorError) return result;
    return true;
  } finally {
    if (parkedLives) parked.drop();
  }
}

export function enqueueNetworkTask(this_: PackageManager, task: Pinned<NetworkTask>): void {
  "use inline";
  if (this_.networkTaskFifo.writableLength() === 0) flushNetworkQueue(this_);
  this_.networkTaskFifo.writeItemNetworkTask(task);
}

export function enqueuePatchTask(this_: PackageManager, task: PatchTask): void {
  "use inline";
  this_.patchBatch.push(Batch.fromOwned(task));
}

/** We need to calculate all the patchfile hashes at the beginning so we don't run into problems with stale hashes */
export function enqueuePatchTaskPre(this_: PackageManager, task: PatchTask): void {
  task.pre = true;
  enqueuePatchTask(this_, task);
  const old = Relaxed.add(this_.pendingPreCalcHashesAt, 0, 1);
}

/**
 * A resolve task's callback queue is drained exactly once. If `taskId`
 * already completed and appended a package, resolve `id` against it directly:
 * a context queued now would never be processed.
 */
function resolveFromAppendedTask(this_: PackageManager, taskId: Id, id: u32): u32 | null {
  const pkgId = this_.appendedTaskPackages.get(taskId, autoHashContextCtxHash_Id, autoHashContextCtxEql_Id);
  if (pkgId === null) return null;
  const pkgName = multiArrayListItemsName(this_.lockfile.packages)[pkgId];
  const pkgRes = pinned(multiArrayListItemsResolution(this_.lockfile.packages)[pkgId].copy());
  this_.lockfile.buffers.dependencies.room[id].version = nameResolvedRow(
    this_.lockfile.buffers.dependencies.room[id].version,
    pkgName,
    pkgRes,
  );
  return pkgId;
}

/**
 * A git or tarball dependency only learns its name when it's extracted. With `overrides`, its tag
 * can differ from its task's tag.
 */
export function nameResolvedRow(v: DependencyVersion, pkgName: SemverStringString, pkgRes: Pinned<ResolutionType<u64>>): DependencyVersion {
  const x = v.value;
  switch (x.kind) {
    case DependencyVersionValueKind.Git: {
      let repo = x.value;
      if (pkgRes.tag === TAG_Git) {
        repo = repo.withResolved(pkgRes.git().resolved);
        v = v.withValue({ kind: DependencyVersionValueKind.Git, value: repo });
      }
      repo = repo.withPackageName(pkgName);
      v = v.withValue({ kind: DependencyVersionValueKind.Git, value: repo });
      return v;
    }
    case DependencyVersionValueKind.Github: {
      let github = x.value;
      github = github.withPackageName(pkgName);
      v = v.withValue({ kind: DependencyVersionValueKind.Github, value: github });
      return v;
    }
    case DependencyVersionValueKind.Tarball: {
      let tarball = x.value;
      tarball = tarball.withPackageName(pkgName);
      v = v.withValue({ kind: DependencyVersionValueKind.Tarball, value: tarball });
      return v;
    }
    default:
      return v;
  }
  return v;
}

/** `cached` makes the request conditional on its etag / last-modified. */
function enqueueManifestDownload(
  this_: PackageManager,
  taskId: Id,
  name: Bytes,
  cached: Pinned<PackageManifest> | null,
  isOptional: boolean,
): true | ThrownInstallErrorError {
  // How an earlier request for this manifest failed no longer matters.
  this_.manifestFailures.remove(taskId);
  // A list for the task, even an empty one, tells `runTasks` that a dependency wants it.
  taskCallbackList(this_, taskId);
  const networkTask = NetworkTask.create(this_, taskId);
  const built = failureOf(
    () =>
      networkTask.forManifest(
        this_,
        name,
        scopeForPackageName(this_, name),
        cached,
        isOptional,
        this_.options.minimumReleaseAgeMs !== null,
      ),
    ThrownForManifestError,
  );
  if (built instanceof ThrownForManifestError) {
    const err = built.error;
    // `forManifest` has logged why. The next dependency on this package must not wait for a
    // request that was never sent.
    const reported = pinned(ManifestFailure.alreadyReported());
    this_.manifestFailures.insert(taskId, reported);
    return new ThrownInstallErrorError(errorFromForManifestError(err));
  }
  enqueueNetworkTask(this_, networkTask);
  return true;
}

/**
 * The cached manifest doesn't have the version a dependency needs, and a conditional request would
 * only confirm the stale copy with a 304. Sends one unconditional request per run. Returns true
 * while that request is in flight.
 */
function refetchStaleManifest(this_: PackageManager, name: Bytes, isOptional: boolean): boolean | ThrownInstallErrorError {
  if (this_.options.offline === OfflineMode.Offline) return false;
  const taskId = idForManifest(name);
  const getorputresult = this_.networkDedupeMap.getOrPut(taskId, DedupeMapEntry.default2);
  const entry = getorputresult.valuePtr;
  switch (aimed<DedupeMapEntry>(entry).manifest) {
    case ManifestOrigin.Registry:
      return false;
    case ManifestOrigin.Refetching:
      return true;
    default:
      aim<DedupeMapEntry>(entry, aimed<DedupeMapEntry>(entry).withManifest(ManifestOrigin.Refetching));
      break;
  }
  if (verboseInstall()) {
    printTo(Destination.Stderr, `Enqueue package manifest for download, the cached one lacks the version: ${asUtf8(name)}\n`);
  }
  const result = enqueueManifestDownload(this_, taskId, name, null, isOptional);
  if (result instanceof ThrownInstallErrorError) return result;
  return true;
}

function warnLatestNamesNoVersion(this_: PackageManager, manifest: Pinned<PackageManifest>, instead: FindResult): void {
  "use cold";
  if (!logLevelIsVerbose(this_.options.logLevel)) return;
  const mut = logMut(this_);
  mut.addWarningFmt(
    null,
    LOC_EMPTY,
    `"latest" tag of "${formatted(f => escapeControlCharsFmt_BStr(manifest.getName(), f))}" points to unpublished version, using ${formatted(f => instead.version.fmt(manifest.stringBuf).fmt(f))}`,
  );
}

/**
 * Returns what bun.lock has for a git or tarball dependency in package.json whose name isn't known
 * yet.
 */
function lockedRepository(this_: PackageManager, dependency: Pinned<Dependency>, res: Pinned<ResolutionType<u64>>): u32 | null {
  "use inline";
  if (repinsTarball(this_, dependency, this_.lockfile.buffers.stringBytes.bytes(), true)) return null;
  return lockedTarball(this_, res);
}

/** Only a package.json read from the project may name a tarball in the project. */
function mayNameLocalTarball(lockfile: Lockfile, declarer: u32, dependency: Pinned<Dependency>): boolean {
  return (
    lockfile.isLocalDeclarer(declarer) ||
    lockfile.hasEqualRootDependency(dependency) ||
    multiArrayListItemsResolution(lockfile.packages)[declarer].tag === TAG_LocalTarball
  );
}

/** Returns false for a dependency that never `refreshesInPlace`, whatever bun.lock has for it. */
export function mayRefreshInPlace(dependency: Pinned<Dependency>): boolean {
  "use inline";
  if (!behaviorIsOptional(dependency.behavior)) return false;
  const tag = dependency.version.tag();
  return tag === DependencyVersionTag.Git || tag === DependencyVersionTag.Github || tag === DependencyVersionTag.Tarball;
}

/** Returns true if `dependency` of `declarer` keeps `locked` while this run reads its source again. */
export function refreshesInPlace(this_: PackageManager, declarer: u32, dependency: Pinned<Dependency>, locked: u32): boolean {
  if (!mayRefreshInPlace(dependency)) return false;
  const lockfile = this_.lockfile;
  const all = multiArrayListItemsResolution(lockfile.packages);
  if (locked >= all.length) return false;
  const lockedRes = all[locked];
  const buf = lockfile.buffers.stringBytes.bytes();
  // An older bun.lock binds a dependency that never resolved to any package of its name.
  const x = dependency.version.value;
  let isFromSource: boolean;
  switch (x.kind) {
    case DependencyVersionValueKind.Github: {
      const asks = x.value;
      isFromSource =
        lockedRes.tag === TAG_Github &&
        stringEql(lockedRes.github().owner, asks.owner, buf, buf) &&
        stringEql(lockedRes.github().repo, asks.repo, buf, buf);
      break;
    }
    case DependencyVersionValueKind.Git: {
      const git = x.value;
      const asks = stringSlice(git.repo, buf);
      // bun.lock has `host:path` as a URL.
      const recorded = lockedScpLike(asks);
      isFromSource =
        lockedRes.tag === TAG_Git && isSame(stringSlice(lockedRes.git().repo, buf), recorded !== null ? recorded.bytes() : asks);
      break;
    }
    case DependencyVersionValueKind.Tarball: {
      const tarball = x.value;
      const uri = tarball.uri;
      if (uri.kind === URIKind.Remote) {
        const url = uri.value;
        isFromSource = lockedRes.tag === TAG_RemoteTarball && stringEql(lockedRes.remoteTarball(), url, buf, buf);
      } else {
        const path = uri.value;
        isFromSource =
          lockedRes.tag === TAG_LocalTarball &&
          stringEql(lockedRes.localTarball(), path, buf, buf) &&
          mayNameLocalTarball(lockfile, declarer, dependency);
      }
      break;
    }
    default:
      return false;
  }
  // A rule replaces what the dependency declares, and a changed rule can replace `locked`.
  let holds = isFromSource;
  if (holds) {
    const nameHash = dependency.nameHash;
    holds = !(
      lockfile.overrides.hasRuleForName(nameHash) ||
      !(searchBy(this_.summary.overriddenNames.all(), x => orderOf(x, nameHash)) instanceof ThrownUsize)
    );
  }
  let holds2 = holds;
  if (holds2) {
    const nameHash = multiArrayListItemsNameHash(lockfile.packages)[locked];
    holds2 = !(
      lockfile.overrides.hasRuleForName(nameHash) ||
      !(searchBy(this_.summary.overriddenNames.all(), x => orderOf(x, nameHash)) instanceof ThrownUsize)
    );
  }
  return holds2 && unsafeAlias(lockfile, dependency) === null;
}

/**
 * Returns the `npm:` alias that the project declares for `name`, if any. A dependency of the root
 * package.json only follows an alias that the root package.json itself declares.
 */
function followedNpmAlias(
  this_: PackageManager,
  id: u32,
  isRoot: boolean,
  name: SemverStringString,
  nameHash: u64,
): DependencyVersion | null {
  const known = this_.knownNpmAliases.get(nameHash, autoHashContextCtxHash_U64, autoHashContextCtxEql_U64);
  if (known === null) return null;
  const lockfile = this_.lockfile;
  // `isRoot` is an import that the runtime resolves, not a row of the root package.json.
  const all = multiArrayListItemsDependencies(lockfile.packages);
  if (!(all.length > 0 && !isRoot && all[0].contains(id))) {
    const literal = resultUnwrapOrOom(lockfile.stringBuf().append(known));
    const sliced = stringSliced(literal, lockfile.buffers.stringBytes.bytes());
    return parseWithTag(name, nameHash, sliced.slice, DependencyVersionTag.Npm, sliced, null, null);
  }
  const rootDependencies = all[0];
  const dependencys = rootDependencies.get(lockfile.buffers.dependencies.all());
  let found: DependencyVersion | null = null;
  for (const dependency of dependencys) {
    if (dependency.nameHash !== nameHash) continue;
    const catalogDependency = lockfile.resolveCatalogDependency(dependency);
    if (catalogDependency === null) continue;
    if (catalogDependency.isNpmAlias()) {
      found = catalogDependency;
      break;
    }
  }
  return found;
}

/**
 * Like npm, a dependency shares the folder of a same-named alias only if its range accepts the
 * version that the alias resolves to. `Err`: the returned task is still fetching the manifest
 * that says which version that is.
 */
function takesAliasTarget(
  this_: PackageManager,
  declared: Pinned<Group>,
  aliased: DependencyVersion,
  alias: Pinned<NpmInfo>,
): boolean | ThrownId {
  const lockfile = this_.lockfile;
  const buf = lockfile.buffers.stringBytes.bytes();
  const name = stringSlice(alias.name, buf);
  const nameHash = builderStringHash(name);
  if (linksWorkspace(this_, nameHash, alias.version)) return linksWorkspace(this_, nameHash, declared);
  const id = lockfile.packageSatisfying(nameHash, aliased, given => true);
  if (id !== null) {
    const bound = multiArrayListItemsResolution(lockfile.packages)[id].npm().version;
    return declared.satisfies(bound, buf, buf);
  }
  const name2 = pinned(Buf.of(name));
  const manifestState = prefetchManifest(this_, name2.bytes(), nameHash, () => null);
  switch (manifestState.kind) {
    case ManifestStateKind.Ready:
      break;
    case ManifestStateKind.Requested: {
      const taskId = manifestState.value;
      return new ThrownId(taskId);
    }
    case ManifestStateKind.Unavailable:
      // The dependency follows the alias, and then reports why the manifest cannot be read.
      return true;
  }
  const buf2 = this_.lockfile.buffers.stringBytes.bytes();
  const manifest = this_.manifests.byNameHashInMemory(name2.bytes(), nameHash);
  if (manifest === null) return true;
  const found = manifest.findForRange(
    stringSlice(aliased.literal, buf2),
    alias.version,
    buf2,
    this_.options.minimumReleaseAgeMs,
    this_.options.minimumReleaseAgeExcludes,
  );
  if (found.kind === FindVersionResultKind.Err && found.value === FindVersionError.NotFound) return false;
  const findResult = findVersionResultUnwrap(found);
  return findResult === null || declared.satisfies(findResult.version, buf2, manifest.stringBuf);
}

/** Where `prefetchManifest` left a manifest. */
const enum ManifestStateKind {
  /** It is in `PackageManager.manifests` and can be read now. */
  Ready,
  /** This task is fetching it. */
  Requested,
  /** It is not in memory and no task will bring it. */
  Unavailable,
}
type ManifestState =
  | { readonly kind: ManifestStateKind.Ready }
  | { readonly kind: ManifestStateKind.Requested; readonly value: Id }
  | { readonly kind: ManifestStateKind.Unavailable };

/**
 * Makes sure that the manifest of `name` is in memory or on its way, without resolving anything.
 * `exact` returns the version of a dependency that asks for exactly one.
 */
function prefetchManifest(this_: PackageManager, name: Bytes, nameHash: u64, exact: () => VersionType<u64> | null): ManifestState {
  const cacheCtx = manifestDiskCacheCtx(this_);
  const expired: Gc<Ref<boolean>> = new Ref<boolean>(false);
  const cached = this_.manifests.byNameHashAllowExpired(
    cacheCtx,
    this_.options.scopeForPackageName(name),
    name,
    nameHash,
    new ToRef<boolean>(expired),
    this_.options.minimumReleaseAgeMs !== null,
  );
  if (cached !== null && !expired.value) return { kind: ManifestStateKind.Ready };
  let cached2: Pinned<PackageManifest> | null;
  if (cached !== null) {
    // `bindRow` takes an exact version from an expired manifest without asking the registry.
    const versionType = exact();
    if (versionType !== null && cached.findByVersion(versionType) !== null) return { kind: ManifestStateKind.Unavailable };
    cached2 = cached.clone();
  } else {
    cached2 = null;
  }
  if (this_.options.offline === OfflineMode.Offline) return { kind: ManifestStateKind.Unavailable };
  const taskId = idForManifest(name);
  // Not required: only a dependency that is being resolved can say that the install needs it.
  if (hasCreatedNetworkTask(this_, taskId, false)) {
    if (this_.manifestFailures.containsKey(taskId, identityContextCtxHash_Id)) return { kind: ManifestStateKind.Unavailable };
    return { kind: ManifestStateKind.Requested, value: taskId };
  }
  if (verboseInstall()) {
    printTo(Destination.Stderr, `Enqueue package manifest for download: ${asUtf8(name)}\n`);
  }
  const logMark = logMut(this_).msgs.length;
  if (!(enqueueManifestDownload(this_, taskId, name, cached2, true) instanceof ThrownInstallErrorError)) {
    return { kind: ManifestStateKind.Requested, value: taskId };
  }
  // The dependency that needs the manifest makes the request again and reports the error.
  pinned(takeLogSince(this_, logMark));
  this_.manifestFailures.remove(taskId);
  this_.networkDedupeMap.remove(taskId);
  return { kind: ManifestStateKind.Unavailable };
}

/**
 * Starts the downloads of the dependencies that are queued behind the one that `advance` stopped
 * at, so that they do not have to wait for their turn to ask. Nothing is resolved here.
 */
function requestAhead(this_: PackageManager): void {
  "use cold";
  for (
    let item = this_.lockfile.scratch.dependencyListQueue.nextUnrequested();
    item !== null;
    item = this_.lockfile.scratch.dependencyListQueue.nextUnrequested()
  ) {
    const from = item.rows.off;
    const end = item.rows.end();
    for (let id = from; id < end; id++) requestRowAhead(this_, id, item);
  }
  // These are not queued yet: they are the next batch of the peer pass.
  while (this_.lookAhead.inPeerPass && this_.lookAhead.deferredPeersSeen < this_.peerDependencies.count) {
    const id = this_.peerDependencies.peekItem<u32, typeof OfU32s>(this_.lookAhead.deferredPeersSeen);
    this_.lookAhead.deferredPeersSeen++;
    const item2: QueuedRows = new QueuedRows(ExternalSlice.new(id, 1), true, false);
    requestRowAhead(this_, id, item2);
  }
  for (const taskId of this_.lookAhead.arrived.taken().all()) {
    const wanted = this_.lookAhead.waiting.remove(taskId);
    if (wanted !== null) lookAhead(this_, wanted);
  }
}

/** Requests what the row `id` of `item` will need when its turn comes, and looks ahead from it. */
function requestRowAhead(this_: PackageManager, id: u32, queuedRows: QueuedRows): void {
  const row = queuedRow(this_, id, queuedRows);
  // Most names come up many times, and one request serves all of them.
  if (behaviorIsOptionalPeer(row.behavior)) return;
  const npm = row.version.tryNpm();
  if (npm !== null && !npm.isAlias && this_.lookAhead.seen.containsKey(row.nameHash, identityContextCtxHash_U64)) return;
  const dependency = pinned(row.clone());
  let replacement: DependencyVersion | null = null;
  let asked: Pinned<Asked> | ThrownId;
  {
    const ref = new Ref<DependencyVersion | null>(replacement);
    const version = askedVersion(this_, id, dependency, false, ref);
    replacement = ref.value;
    asked = version;
  }
  if (!!(asked instanceof ThrownId)) return;
  if (unsafeName(this_.lockfile, dependency, asked) !== null) return;
  // The rows of a package that the peer pass added are queued like any other package's. Its
  // peers are in the next batch, and all they wait for is their turn.
  const installPeer = queuedRows.installPeer || this_.lookAhead.inPeerPass;
  switch (asked.version.tag()) {
    case DependencyVersionTag.Npm:
      if (stringIsEmpty(asked.version.literal)) return;
      break;
    case DependencyVersionTag.DistTag:
      break;
    case DependencyVersionTag.Git:
    case DependencyVersionTag.Github:
    case DependencyVersionTag.Tarball:
      requestRemotePackageAhead(this_, id, queuedRows, dependency, asked, installPeer);
      // `Wanted` keeps the text of a range, and a range that a command made up has none. A tag
      // without text is what `bun add <name>` and `"name": ""` ask for, and it means `latest`.
      return;
    case DependencyVersionTag.Folder:
    case DependencyVersionTag.Workspace:
      lookAheadFromProjectFolder(this_, id, asked);
      return;
    default:
      return;
  }
  const latestForTarget = picksLatestTag(this_, dependency, id, asked.nameHash, asked.name, asked.version, asked.versionWasReplaced);
  const resolution = this_.lockfile.buffers.resolutions.room[id];
  const settled = settleWithoutManifest(
    this_,
    asked.nameHash,
    dependency,
    asked.version,
    asked.versionWasReplaced,
    id,
    resolution,
    installPeer,
    latestForTarget,
  );
  if (settled !== null || this_.lookAhead.seen.insertTrue(asked.nameHash, true, identityContextCtxEql_U64) !== null) return;
  const buf = this_.lockfile.buffers.stringBytes.bytes();
  const wanted = Wanted.new(
    stringSlice(dependency.name, buf),
    stringSlice(asked.version.literal, buf),
    stringSlice(asked.name, buf),
    asked.nameHash,
    installPeer,
  );
  lookAhead(this_, wanted);
}

/**
 * Starts the download of a git, GitHub or tarball dependency before its turn. The package waits
 * for its own turn once it is downloaded (`RemotePackages`), so nothing is resolved by this.
 */
function requestRemotePackageAhead(
  this_: PackageManager,
  id: u32,
  queuedRows: QueuedRows,
  dependency: Pinned<Dependency>,
  asked: Pinned<Asked>,
  installPeer: boolean,
): void {
  const resolution = this_.lockfile.buffers.resolutions.room[id];
  let holds: boolean =
    !this_.lockfile.awaitsResolve(id) || this_.options.runtimeAutoInstall || (behaviorIsPeer(dependency.behavior) && !installPeer);
  if (!holds) {
    const x = asked.version.value;
    if (x.kind === DependencyVersionValueKind.Tarball) {
      const tarball = x.value;
      // A deferred peer doesn't request anything, because the tree may provide it.
      const uri = tarball.uri;
      if (uri.kind === URIKind.Local) {
        // Whether another package may name a tarball in the project is decided at its turn.
        holds = !this_.lockfile.isDependencyOfLocalPackage(id);
      } else {
        const url = uri.value;
        // A local package that is resolved before this dependency may still name the URL.
        holds = this_.options.hasTarballUrlCredentials() && !this_.lockfile.isTarballUrlOfProject(this_.lockfile.str(url));
      }
    } else {
      holds = false;
    }
  }
  if (holds) return;
  const started = bindRowWithoutManifest(this_, id, dependency, resolution, installPeer, assignResolution, false, asked);
  // The task is on record now, so the dependency does not run into the same error at its turn.
  if (started instanceof ThrownInstallErrorError) {
    const err = started.error;
    if (queuedRows.fromCommand) addDependencyError(this_, dependency, err);
  }
}

/**
 * Looks ahead from what a `file:` or `workspace:` folder of the project depends on. Resolving the
 * folder needs no download, but it has to wait for its turn like any other dependency.
 */
function lookAheadFromProjectFolder(this_: PackageManager, id: u32, asked: Pinned<Asked>): void {
  // What the `file:` folder of another package depends on is not resolved. A dependency that
  // bun.lock has resolved is done when its turn comes, and its folder is not read then either.
  if (!this_.lockfile.isWorkspaceDependency(id) || this_.lockfile.buffers.resolutions.room[id] !== invalid_package_id) return;
  const lockfile = this_.lockfile;
  const wasReplaced = asked.versionWasReplaced;
  const x = asked.version.value;
  let path: Pinned<GenericPath<Pinned<HeapBackend>>>;
  if (x.kind === DependencyVersionValueKind.Workspace) {
    const path2 = x.value;
    path = workspaceFolder(lockfile, id, asked.nameHash, path2, wasReplaced);
  } else if (x.kind === DependencyVersionValueKind.Folder) {
    const path2 = x.value;
    path = declaredPath(lockfile, id, path2, wasReplaced);
  } else {
    return;
  }
  const listed = listedDependencies(asked.version.tag(), path.asSlice(), this_);
  if (listed !== null) {
    const locked = pinned(namesLockedForFolder(this_, listed));
    lookAheadFrom(this_, listed, locked.all());
  }
}

/**
 * The dependencies in `listed`, by name, that keep the version that bun.lock has for them. When the
 * package.json of a folder that bun.lock has is read again, `Diff.keep_resolutions` leaves a
 * dependency on its version if its range is unchanged or still accepts that version, and that
 * takes no manifest.
 */
function namesLockedForFolder(this_: PackageManager, listed: Pinned<ListedDependencies>): Vec<u64> {
  const lockfile = this_.lockfile;
  if (this_.toUpdate) return new Vec<u64>();
  const resolutions = multiArrayListItemsResolution(lockfile.packages);
  const lists = multiArrayListItemsDependencies(lockfile.packages);
  const all = lockfile.packagesNamed(listed.package_.nameHash);
  const lockedRows = pinned(new Vec<usize>());
  for (const part of all) {
    if (part >= lockfile.loadedPackageCount) continue;
    const tag = resolutions[part].tag;
    if (!(tag === TAG_Workspace || tag === TAG_Folder)) continue;
    const from = lists[part].off;
    const end = lists[part].end();
    for (let item = from; item < end; item++) {
      if (lockfile.buffers.resolutions.room[item] === invalid_package_id) continue;
      lockedRows.push(item);
    }
  }
  const buf = lockfile.buffers.stringBytes.bytes();
  const listedBuf = listed.lockfile.buffers.stringBytes.bytes();
  const dependencys = listed.package_.dependencies.get(listed.lockfile.buffers.dependencies.all());
  const vec = pinned(new Vec<u64>());
  for (const dependency of dependencys) {
    if (
      !lockedRows.all().some(x => {
        const locked = lockfile.buffers.dependencies.room[x];
        return (
          locked.nameHash === dependency.nameHash &&
          (isSame(stringSlice(locked.version.literal, buf), stringSlice(dependency.version.literal, listedBuf)) ||
            diffLockedVersionSatisfies(lockfile, lockfile.buffers.resolutions.room[x], dependency, listedBuf))
        );
      })
    ) {
      continue;
    }
    vec.push(dependency.nameHash);
  }
  return vec.moved();
}

/**
 * Requests the manifest of `first`. Once that is in memory, guesses which version `first` will
 * resolve to, and does the same for everything that version depends on. See `LookAhead`.
 */
function lookAhead(this_: PackageManager, first: Wanted): void {
  const stack = pinned(vecOf<Wanted>([first]));
  while (stack.length > 0) {
    const wanted = stack.pop();
    const exact = (): VersionType<u64> | null => {
      const version = wanted.version();
      if (version === null) return null;
      const npm = version.tryNpm();
      if (npm === null) return null;
      return npm.version.getExactVersion();
    };
    const manifest = prefetchManifest(this_, wanted.getName(), wanted.nameHash, exact);
    switch (manifest.kind) {
      case ManifestStateKind.Ready:
        followLikelyVersion(this_, wanted, stack);
        break;
      case ManifestStateKind.Requested: {
        const taskId = manifest.value;
        this_.lookAhead.waiting.insert(taskId, wanted);
        break;
      }
      case ManifestStateKind.Unavailable:
        break;
    }
  }
}

/**
 * Pushes what the version that `wanted` most likely resolves to depends on, except for the
 * packages that were looked at before. The manifest of `wanted` is in memory.
 */
function followLikelyVersion(this_: PackageManager, wanted: Wanted, stack: Pinned<Vec<Wanted>>): void {
  const nameHash = wanted.nameHash;
  const version = wanted.version();
  if (version === null) return;
  const hasPatches = hasPatchedVersions(this_);
  // If the lockfile has a version that the range accepts, the dependency most likely shares it,
  // and what that version depends on is queued already.
  const lockfile = this_.lockfile;
  const buf = lockfile.buffers.stringBytes.bytes();
  const resolutions = multiArrayListItemsResolution(lockfile.packages);
  const x = version.value;
  if (x.kind === DependencyVersionValueKind.Npm) {
    const npm = x.value;
    if (
      lockfile.packagesNamed(nameHash).some(x => {
        const existing = resolutions[x];
        return existing.tag === TAG_Npm && npm.version.satisfies(existing.npm().version, wanted.text, buf);
      })
    ) {
      return;
    }
  }
  const manifest = this_.manifests.byNameHashInMemory(wanted.getName(), nameHash);
  if (manifest === null) return;
  const found = findVersionResultUnwrap(
    manifest.findForDependency(version, wanted.text, this_.options.minimumReleaseAgeMs, this_.options.minimumReleaseAgeExcludes),
  );
  if (found === null) return;
  let patched: FindResult | null;
  if (hasPatches) {
    const patchedVersions = this_.patchedVersions;
    const patched2: Lasting<[u64, VersionType<u64>][]> = patchedVersions !== null ? patchedVersions.all() : [];
    patched = patchedVersionInRange(patched2, manifest, version, wanted.text);
  } else {
    patched = null;
  }
  const package_ = (patched ?? found).package_;
  if (!manifest.isInBounds(package_) || package_.allDependenciesBundled()) return;
  const bundled = package_.bundledDependencies.get(manifest.bundledDepsBuf);
  const follow = pinned(new Follow(lockfile, this_.knownNpmAliases, this_.lookAhead, wanted.followsPeers));
  // Only the first entry of a name is followed. An optional dependency goes first because it
  // replaces a dependency of the same name.
  const all: Lasting<[ExternalStringMap, boolean][]> = [
    [package_.optionalDependencies, false],
    [package_.dependencies, false],
    [package_.peerDependencies, true],
  ];
  for (const [group, isPeer] of all) {
    // Before the peer pass nobody can tell whether the tree will provide a peer.
    if (isPeer && !wanted.followsPeers) break;
    const optionalPeers = isPeer ? package_.nonOptionalPeerDependenciesStart : 0;
    const names = group.name.get(manifest.externalStrings);
    const ranges = group.value.get(manifest.externalStringsForVersions);
    const count = Math.min(names.length, ranges.length);
    for (let i = optionalPeers; i < count; i++) {
      const alias = names[i];
      const range = ranges[i];
      // A bundled dependency comes in the tarball of its parent.
      if (bundled.includes(alias.hash)) continue;
      const range2 = range.slice(manifest.stringBuf);
      const name = alias.slice(manifest.stringBuf);
      const dependency = follow.dependency(name, alias.hash, range2, isPeer);
      if (dependency !== null) stack.push(dependency);
    }
  }
}

/** Decides which of the dependencies that a package lists `lookAhead` follows. */
class Follow implements Value {
  constructor(
    readonly lockfile: Lockfile,
    public knownNpmAliases: Pinned<HashMap<u64, Bytes, AutoHashContext, typeof OfAutoHashContext22>>,
    readonly lookAhead: Pinned<LookAhead>,
    /** See `Wanted.followsPeers`. */
    readonly followsPeers: boolean,
  ) {}

  /**
   * Returns the dependency `alias@range` if it is worth following, and then marks its package
   * as looked at.
   */
  dependency(this: Pinned<Follow>, alias: Bytes, aliasHash: u64, range: Bytes, isPeer: boolean): Wanted | null {
    const lockfile = this.lockfile;
    const buf = lockfile.buffers.stringBytes.bytes();
    const isNpmAlias = startsWithText(trimLiteral(range), "npm:");
    if (!isNpmAlias && this.lookAhead.seen.containsKey(aliasHash, identityContextCtxHash_U64)) return null;
    // A name that the project aliases, overrides or has a workspace for is left to the queued
    // dependency, because those rules depend on which package the dependency belongs to.
    if (
      this.knownNpmAliases.containsKey(aliasHash, autoHashContextCtxHash_U64) ||
      lockfile.workspacePaths.containsU64(aliasHash) ||
      lockfile.overrides.containsName(aliasHash, alias, buf) ||
      (isPeer && (isText(alias, "bun") || lockfile.packagesNamed(aliasHash).length !== 0))
    )
      return null;
    const followsPeers = this.followsPeers;
    let next: Wanted;
    if (isNpmAlias) {
      // Only the parser knows where the name in `npm:name@range` ends.
      const unnamed = Wanted.new(alias, range, NOTHING, 0n, followsPeers);
      const version = unnamed.version();
      if (version === null) return null;
      const x = version.value;
      let name: Bytes;
      if (x.kind === DependencyVersionValueKind.Npm) {
        const npm = x.value;
        name = stringSlice(npm.name, unnamed.text);
      } else if (x.kind === DependencyVersionValueKind.DistTag) {
        const distTag = x.value;
        name = stringSlice(distTag.name, unnamed.text);
      } else {
        // The running runtime is the `bun` that a package asks for.
        return null;
      }
      const nameHash = builderStringHash(name);
      next = Wanted.new(alias, range, name, nameHash, followsPeers);
    } else if (dependencyVersionTagIsNpm(dependencyVersionTagInfer(trimLiteral(range)))) {
      next = Wanted.new(alias, range, alias, aliasHash, followsPeers);
    } else {
      // Only the registry is asked on a guess, never a git host or a tarball's server.
      return null;
    }
    // The name comes from somebody else's package, so it is checked as `unsafeName` does.
    const isNew =
      aliasIsSafeInstallTarget(next.getName()) && this.lookAhead.seen.insertTrue(next.nameHash, true, identityContextCtxEql_U64) === null;
    return isNew ? next : null;
  }
}

/**
 * Looks ahead from what a package that waits for its turn depends on, except for the names in
 * `locked`.
 */
export function lookAheadFrom(this_: PackageManager, listed: Pinned<ListedDependencies>, locked: Lasting<u64[]>): void {
  "use cold";
  const followsPeers = this_.lookAhead.inPeerPass;
  const lockfile = this_.lockfile;
  const buf = listed.lockfile.buffers.stringBytes.bytes();
  const rows = listed.package_.dependencies.get(listed.lockfile.buffers.dependencies.all());
  const follow = pinned(new Follow(lockfile, this_.knownNpmAliases, this_.lookAhead, followsPeers));
  const wanted = pinned(new Vec<Wanted>());
  for (const row of rows) {
    const holds =
      !behaviorIsBundled(row.behavior) &&
      !behaviorIsOptionalPeer(row.behavior) &&
      (followsPeers || !behaviorIsPeer(row.behavior)) &&
      !locked.includes(row.nameHash);
    if (!holds) continue;
    const dependency = follow.dependency(
      stringSlice(row.name, buf),
      row.nameHash,
      stringSlice(row.version.literal, buf),
      behaviorIsPeer(row.behavior),
    );
    if (dependency === null) continue;
    wanted.push(dependency);
  }
  for (const wanted2 of wanted.all()) lookAhead(this_, wanted2);
}

function onFirstResolution(
  this_: PackageManager,
  version: DependencyVersion,
  package_: Pinned<Package<u64>>,
): true | ThrownInstallErrorError {
  if (verboseInstall()) {
    const all = this_.lockfile.str(package_.name);
    const p = this_.lockfile.str(version.literal);
    const p2 = this_.lockfile.str(package_.name);
    const p3 = forTerminal(package_.resolution.fmt(this_.lockfile.buffers.stringBytes.bytes(), PathSep.Auto));
    printTo(
      Destination.Stderr,
      `   - "${asUtf8(all)}": "${formatted(f => escapeControlCharsFmt_BStr(p, f))}" - ${asUtf8(p2)}@${formatted(f => escapeControlCharsFmt(p3, f, redactedFmt))}\n`,
    );
  }
  this_.lockfile.scratch.dependencyListQueue.push(new QueuedRows(package_.dependencies, false, false));
  return true;
}

function enqueueResolvedTask(this_: PackageManager, packageId: u32, task: ResolvedPackageTask): void {
  const state = getPreinstallState(this_, packageId);
  if (task.kind === ResolvedPackageTaskKind.NetworkTask) {
    const networkTask = task.value;
    if (state === PreinstallState.Extract) {
      setPreinstallState(this_, packageId, PreinstallState.Extracting);
      enqueueNetworkTask(this_, networkTask);
      return;
    }
    return;
  }
  const patchTask = task.value;
  let ready: PreinstallState;
  let started: PreinstallState;
  if (patchTask.callback.kind === CallbackKind.CalcHash) {
    ready = PreinstallState.CalcPatchHash;
    started = PreinstallState.CalcingPatchHash;
  } else {
    ready = PreinstallState.ApplyPatch;
    started = PreinstallState.ApplyingPatch;
  }
  if (state === ready) {
    setPreinstallState(this_, packageId, started);
    enqueuePatchTask(this_, patchTask);
  }
}

/**
 * Q: "What do we do with a dependency in a package.json?" A: "We enqueue it!"
 * What a dependency asks for once the project's `npm:` aliases, `overrides` and catalogs apply.
 */
class Asked implements Value {
  constructor(
    readonly name: SemverStringString,
    public nameHash: u64,
    readonly version: DependencyVersion,
    /** One of those three replaced the version that the dependency declares. */
    readonly versionWasReplaced: boolean,
  ) {}
}

/**
 * `replacement` is where the caller keeps the version if one of the three replaces the declared
 * one. Most dependencies keep theirs, and a version is too big to copy for each of them.
 * `Err`: the answer depends on a manifest that the returned task is still fetching.
 */
function askedVersion(
  this_: PackageManager,
  id: u32,
  dependency: Pinned<Dependency>,
  isRoot: boolean,
  replacement: Ref<DependencyVersion | null>,
): Pinned<Asked> | ThrownId {
  "use inline";
  let name = dependencyRealname(dependency);
  const tag = dependency.version.tag();
  let x: u64;
  switch (tag) {
    case DependencyVersionTag.DistTag:
    case DependencyVersionTag.Git:
    case DependencyVersionTag.Github:
    case DependencyVersionTag.Npm:
    case DependencyVersionTag.Tarball:
    case DependencyVersionTag.Workspace:
      x = builderStringHash(this_.lockfile.str(name));
      break;
    default:
      x = dependency.nameHash;
  }
  let nameHash = x;
  block: {
    // Only a plain dependency follows a same-named `npm:` alias of the project.
    const x = dependency.version.value;
    if (x.kind === DependencyVersionValueKind.Npm) {
      const npm = x.value;
      if (!npm.isAlias && !this_.knownNpmAliases.isEmpty()) {
        // It has the alias's name but doesn't accept its version, so it's a normal npm
        // dependency that overrides can apply to.
        const aliased = followedNpmAlias(this_, id, isRoot, name, nameHash);
        if (aliased !== null) {
          const x = aliased.value;
          if (x.kind === DependencyVersionValueKind.Npm) {
            const alias = x.value;
            const group = npm.version;
            const buf = this_.lockfile.buffers.stringBytes.bytes();
            const aliasGroup = alias.version;
            // The bounds guess where the alias resolves. A peer is not held to its range.
            if (
              (behaviorIsPeer(dependency.behavior) || group.intersects(buf, aliasGroup, buf)) &&
              group.isSatisfiedByABoundOf(buf, aliasGroup, buf) &&
              (behaviorIsWorkspace(dependency.behavior) || this_.lockfile.overrides.lookup(this_.lockfile, id, nameHash) === null)
            ) {
              let holds: boolean = behaviorIsPeer(dependency.behavior) || group.isStar();
              if (!holds) {
                const result = takesAliasTarget(this_, group, aliased, alias);
                if (result instanceof ThrownId) return result;
                holds = result;
              }
              if (holds) {
                // A rule for this dependency wins over the alias.
                name = alias.name;
                nameHash = builderStringHash(this_.lockfile.str(name));
                replacement.value = aliased as DependencyVersion | null;
                break block;
              }
            }
          }
        }
      }
    }
    // A workspaceOnly dependency is never overridden. `lookup` decides which rules reach an alias.
    if (!behaviorIsWorkspace(dependency.behavior)) {
      const isAlias = dependency.version.isNpmAlias();
      // Rules for an alias are keyed by the alias, not by the package it points at.
      const ruleNameHash = isAlias ? dependency.nameHash : nameHash;
      // Auto-install only follows an override that points to the registry. Others, such
      // as `file:`, are ignored.
      const overrideRule = this_.lockfile.overrides.lookupDeclared(this_.lockfile, id, ruleNameHash, dependency.version);
      const rule = overrideRule !== null ? overrideRuleDep(overrideRule) : null;
      let rule2: Pinned<Dependency> | null;
      if (rule !== null) {
        const holds =
          !this_.options.runtimeAutoInstall ||
          holdsFor(
            rule.version.tag(),
            tag => tag === DependencyVersionTag.Npm || tag === DependencyVersionTag.DistTag || tag === DependencyVersionTag.Catalog,
          );
        rule2 = holds ? rule : null;
      } else {
        rule2 = null;
      }
      if (rule2 !== null) {
        // The value is read under the name in the key, like a dependency of that name.
        const updateNameAndNameHash = updateNameAndNameHashFromVersionReplacement(
          this_.lockfile,
          rule2.name,
          rule2.nameHash,
          rule2.version,
        );
        const [lhs, updateNameAndNameHashLhs] = updateNameAndNameHash;
        name = lhs;
        nameHash = updateNameAndNameHashLhs;
      }
      const declared = rule2 !== null ? rule2.version : dependency.version;
      const x = declared.value;
      if (x.kind === DependencyVersionValueKind.Catalog) {
        const catalog = x.value;
        const catalogDep = this_.lockfile.catalogs.get(this_.lockfile, catalog, name);
        if (catalogDep !== null) {
          const v = catalogDep.version;
          const [lhs, updateNameAndNameHashLhs] = updateNameAndNameHashFromVersionReplacement(this_.lockfile, name, nameHash, v);
          name = lhs;
          nameHash = updateNameAndNameHashLhs;
          replacement.value = v;
          break block;
        }
      }
      if (rule2 !== null) replacement.value = rule2.version.clone();
    }
  }
  const replacement2 = replacement.value;
  return new Asked(name, nameHash, replacement2 ?? dependency.version, /* versionWasReplaced */ replacement2 !== null);
}

/**
 * The alias (a future folder) or the registry name of a dependency, if it is unsafe. Such a
 * dependency is refused before anything is fetched for it or printed about it.
 */
function unsafeName(lockfile: Lockfile, dependency: Pinned<Dependency>, asked: Pinned<Asked>): Bytes | null {
  "use inline";
  const alias = unsafeAlias(lockfile, dependency);
  if (alias !== null) return alias;
  const tag = asked.version.tag();
  const registryName = tag === DependencyVersionTag.Npm || tag === DependencyVersionTag.DistTag ? lockfile.str(asked.name) : null;
  // A name like `""`, `@1.0.0` or `@scope/` (from an older lockfile or an override) would request
  // `/` or `/@1.0.0`.
  return registryName !== null && !aliasIsSafeInstallTarget(registryName) ? registryName : null;
}

/** The alias of a dependency, which is a future folder, if it is unsafe. */
function unsafeAlias(lockfile: Lockfile, dependency: Pinned<Dependency>): Bytes | null {
  "use inline";
  const alias = lockfile.str(dependency.name);
  // Until `assignResolution` runs, the alias of `bun add <specifier>` is the specifier
  // itself. It never becomes a folder name, but it is printed.
  const aliasIsSafe = isSame(alias, lockfile.str(dependency.version.literal))
    ? !containsControlCharacter(alias)
    : alias.length === 0 || aliasIsSafeInstallTarget(alias);
  return !aliasIsSafe ? alias : null;
}

/** Resolves one dependency: binds it to a package that the lockfile has, or appends the package. */
export function bindRow(
  this_: PackageManager,
  id: u32,
  dependency: Pinned<Dependency>,
  resolution: u32,
  installPeer: boolean,
  successFn: (a: PackageManager, b: u32, c: u32) => void,
  isRoot: boolean,
): Row | ThrownInstallErrorError {
  if (behaviorIsOptionalPeer(dependency.behavior)) return { kind: RowKind.Done };
  let replacement: DependencyVersion | null = null;
  let asked2: Pinned<Asked> | ThrownId;
  {
    const ref = new Ref<DependencyVersion | null>(replacement);
    const version = askedVersion(this_, id, dependency, isRoot, ref);
    replacement = ref.value;
    asked2 = version;
  }
  if (asked2 instanceof ThrownId) {
    const taskId = asked2.error;
    // `advance` tries a queued dependency again. An import of the runtime is not queued, so it is
    // tried again when the task that it waits for finishes. The task's list is created in both
    // cases, because without one `runTasks` takes the task for one that no dependency wants.
    const waiting = taskCallbackList(this_, taskId);
    if (isRoot) waiting.push({ kind: TaskCallbackContextKind.RootDependency, value: id });
    return { kind: RowKind.Waiting, value: taskId };
  }
  const asked = asked2;
  const invalidName = unsafeName(this_.lockfile, dependency, asked);
  if (invalidName !== null) {
    const name = forTerminal<Bytes>(invalidName);
    addErrorOrWarning(
      logMut(this_),
      behaviorIsRequired(dependency.behavior),
      `invalid dependency name "${formatted(f => escapeControlCharsFmt_RedactedBStr(name, f))}"`,
    );
    return { kind: RowKind.Done };
  }
  const { name, nameHash, version, versionWasReplaced } = asked;
  // A rule for the name that its source has now replaces what the dependency asks for.
  let resolution2: u32;
  if (versionWasReplaced && this_.lockfile.isRefreshing(id)) {
    this_.lockfile.unbindRefreshing(id);
    resolution2 = invalid_package_id;
  } else {
    resolution2 = resolution;
  }
  let loadedManifest: Pinned<PackageManifest> | null = null;
  const tag = version.tag();
  if (tag === DependencyVersionTag.DistTag || tag === DependencyVersionTag.Folder || tag === DependencyVersionTag.Npm) {
    outer: for (;;) {
      const orPutResolvedPackage = getOrPutResolvedPackage(
        this_,
        nameHash,
        name,
        dependency,
        version,
        versionWasReplaced,
        dependency.behavior,
        id,
        resolution2,
        installPeer,
        successFn,
      );
      let resolveResult_ = orPutResolvedPackage;
      for (;;) {
        if (resolveResult_ instanceof ThrownInstallErrorError) {
          const err = resolveResult_.error;
          const logMark = logMut(this_).msgs.length;
          const resolveError = reportResolveError(this_, id, dependency, name, version, err, isRoot);
          if (resolveError instanceof ThrownInstallErrorError) return resolveError;
          // The manifest is loaded and doesn't have that version.
          if (dependencyVersionTagIsNpm(version.tag())) holdLogSince(this_, logMark, id);
          return { kind: RowKind.Done };
        }
        const resolveResult = resolveResult_;
        if (resolveResult !== null) {
          if (resolveResult.isFirstTime) {
            const firstResolution = onFirstResolution(this_, version, resolveResult.package_);
            if (firstResolution instanceof ThrownInstallErrorError) return firstResolution;
          }
          const task = resolveResult.task;
          if (task !== null) enqueueResolvedTask(this_, resolveResult.package_.meta.id, task);
          return { kind: RowKind.Done };
        }
        if (!dependencyVersionTagIsNpm(version.tag())) return { kind: RowKind.Done };
        if (behaviorIsPeer(dependency.behavior) && !installPeer) {
          this_.peerDependencies.writeItem<u32, typeof OfU32s>(id);
          return { kind: RowKind.Done };
        }
        const cacheCtx = manifestDiskCacheCtx(this_);
        // Owned: resolving can reallocate `stringBytes`, and this is read afterwards.
        const nameStr = pinned(Buf.of(this_.lockfile.str(name)));
        const taskId = idForManifest(nameStr.bytes());
        if (hasCreatedNetworkTask(this_, taskId, behaviorIsRequired(dependency.behavior))) {
          if (this_.manifestFailures.containsKey(taskId, identityContextCtxHash_Id)) {
            reportManifestFailure(this_, taskId, id, dependency, nameStr.bytes());
            return { kind: RowKind.Done };
          }
          // The code that marked the task as failed also reported why, like
          // `--offline` does.
          if (networkTaskHasFailed(this_, taskId)) return { kind: RowKind.Done };
          const waiting = taskCallbackList(this_, taskId);
          if (isRoot) waiting.push({ kind: TaskCallbackContextKind.RootDependency, value: id });
          return { kind: RowKind.Waiting, value: taskId };
        }
        const needsExtendedManifest = this_.options.minimumReleaseAgeMs !== null;
        if (enableManifestCache(this_.options.enable)) {
          const expired: Gc<Ref<boolean>> = new Ref<boolean>(false);
          const scope = this_.options.scopeForPackageName(nameStr.bytes());
          const manifest = this_.manifests.byNameHashAllowExpired(
            cacheCtx,
            scope,
            nameStr.bytes(),
            nameHash,
            new ToRef<boolean>(expired),
            needsExtendedManifest,
          );
          if (manifest !== null) {
            loadedManifest = manifest.clone();
            const excludes = this_.options.minimumReleaseAgeExcludes;
            // An exact version in an expired manifest needs no request.
            const npm = version.tryNpm();
            const exact = npm !== null && npm.version.isExact() ? npm.version.head.head.range.left.version : null;
            if (
              exact !== null &&
              (!needsExtendedManifest ||
                loadedManifest.pkg.getHasExtendedManifest() ||
                loadedManifest.shouldExcludeFromAgeFilter(excludes)) &&
              !picksLatestTag(this_, dependency, id, nameHash, name, version, versionWasReplaced)
            ) {
              const findResult = loadedManifest.findByVersion(exact);
              if (findResult !== null && loadedManifest.isInBounds(findResult.package_)) {
                const minAgeMs = this_.options.minimumReleaseAgeMs;
                if (
                  minAgeMs !== null &&
                  !loadedManifest.shouldExcludeFromAgeFilter(excludes) &&
                  loadedManifest.isVersionBlockedByAgeFilter(findResult, minAgeMs, excludes) &&
                  lockedVersionInLockfile(this_, nameHash, version) === null
                ) {
                  // The gate is for new resolutions, not for pinned ones.
                  // Report it the same way as for a fresh manifest.
                  resolveResult_ = new ThrownInstallErrorError({ kind: ErrorKind.TooRecentVersion });
                  this_.networkDedupeMap.remove(taskId);
                  continue;
                }
                const orPutResolvedPackageWithFindResult = getOrPutResolvedPackageWithFindResult(
                  this_,
                  nameHash,
                  name,
                  dependency,
                  version,
                  false,
                  id,
                  dependency.behavior,
                  loadedManifest,
                  findResult,
                  successFn,
                );
                const resolvedPackageResult =
                  orPutResolvedPackageWithFindResult instanceof ThrownInstallErrorError ? undefined : orPutResolvedPackageWithFindResult;
                const newResolveResult = resolvedPackageResult !== undefined ? resolvedPackageResult : null;
                if (newResolveResult !== null) {
                  resolveResult_ = newResolveResult as Pinned<ResolvedPackageResult> | null | ThrownInstallErrorError;
                  this_.networkDedupeMap.remove(taskId);
                  continue;
                }
              }
            }
            // The offline modes treat every cached manifest as fresh. In that case
            // `expired` means the full manifest is needed.
            if (!expired.value && (enableManifestCacheControl(this_.options.enable) || this_.options.offline !== OfflineMode.Online)) {
              this_.networkDedupeMap.remove(taskId);
              continue outer;
            }
          }
        }
        if (this_.options.offline === OfflineMode.Offline) {
          // An optional dependency releases the reservation, so that a required
          // dependency that comes later still reports the error.
          if (behaviorIsRequired(dependency.behavior)) {
            markNetworkTaskFailed(this_, taskId);
            logMut(this_).addErrorFmt<Pinned<Source> | null>(
              null,
              LOC_EMPTY,
              `--offline: no cached manifest for "${asUtf8(nameStr.bytes())}" (run once online, or use --prefer-offline)`,
            );
          } else {
            this_.networkDedupeMap.remove(taskId);
          }
          return { kind: RowKind.Done };
        }
        if (verboseInstall()) {
          const p = nameStr.bytes();
          printTo(Destination.Stderr, `Enqueue package manifest for download: ${asUtf8(p)}\n`);
        }
        const manifestDownload = enqueueManifestDownload(
          this_,
          taskId,
          nameStr.bytes(),
          loadedManifest,
          behaviorIsOptional(dependency.behavior),
        );
        if (manifestDownload instanceof ThrownInstallErrorError) return manifestDownload;
        const waiting = taskCallbackList(this_, taskId);
        if (isRoot) waiting.push({ kind: TaskCallbackContextKind.RootDependency, value: id });
        return { kind: RowKind.Waiting, value: taskId };
      }
    }
  } else {
    const rowWithoutManifest = bindRowWithoutManifest(this_, id, dependency, resolution2, installPeer, successFn, isRoot, asked);
    if (rowWithoutManifest instanceof ThrownInstallErrorError) return rowWithoutManifest;
    return { kind: RowKind.Done };
  }
}

/**
 * Resolves a git, GitHub, tarball, `link:` or `workspace:` dependency. One that has to be
 * downloaded does not keep the queue waiting: `appendNextRemotePackage` resolves it later.
 */
function bindRowWithoutManifest(
  this_: PackageManager,
  id: u32,
  dependency: Pinned<Dependency>,
  resolution: u32,
  installPeer: boolean,
  successFn: (a: PackageManager, b: u32, c: u32) => void,
  isRoot: boolean,
  asked: Pinned<Asked>,
): true | ThrownInstallErrorError {
  const { name, nameHash, version, versionWasReplaced } = asked;
  const x = version.value;
  let target: SemverStringString;
  switch (x.kind) {
    case DependencyVersionValueKind.Git: {
      const dep = x.value;
      const res = pinned(ResolutionType.init({ kind: TaggedValueKind.Git, value: dep }));
      // First: see if we already loaded the git package in-memory
      const pkgId = this_.lockfile.getPackageId(nameHash, null, res) ?? lockedRepository(this_, dependency, res);
      if (pkgId !== null) {
        successFn(this_, id, pkgId);
        return true;
      }
      // A git child exits through the event loop, which `autoInstaller::Parked` never runs.
      if (this_.options.runtimeAutoInstall) {
        // An import needs it.
        if (isRoot) {
          const buf = this_.lockfile.buffers.stringBytes.bytes();
          const mut = logMut(this_);
          mut.addErrorFmt<Pinned<Source> | null>(
            null,
            LOC_EMPTY,
            `"${formatted(f => escapeControlCharsFmt_BStr(stringSlice(dependency.name, buf), f))}@${formatted(f => escapeControlCharsFmt_RedactedBStr(forTerminal<Bytes>(stringSlice(version.literal, buf)), f))}" is a git dependency, run \`bun install\``,
          );
        }
        return true;
      }
      const alias = dependency.name;
      const url = this_.lockfile.str(dep.repo);
      const cloneId = idForGitClone(url);
      if (this_.gitRepositories.containsKey(cloneId, autoHashContextCtxHash_Id)) {
        const needsCtx = this_.lockfile.awaitsResolve(id);
        // Waits on a `git log` task; `runTasks` fills `gitCommits` and re-enters here.
        const commitId = idForGitCommit(url, this_.lockfile.str(dep.committish));
        const resolved2 = this_.gitCommits.get(commitId, autoHashContextCtxHash_Id, autoHashContextCtxEql_Id);
        if (resolved2 === null) {
          waitForRemoteTask(
            this_,
            commitId,
            isRoot ? { kind: TaskCallbackContextKind.RootDependency, value: id } : { kind: TaskCallbackContextKind.Dependency, value: id },
          );
          if (behaviorIsPeer(dependency.behavior) && !installPeer) {
            this_.peerDependencies.writeItem<u32, typeof OfU32s>(id);
            return true;
          }
          if (hasCreatedNetworkTask(this_, commitId, behaviorIsRequired(dependency.behavior))) return true;
          const task = enqueueGitCommit(this_, commitId, cloneId, alias, dep.committish);
          enqueueGitTask(this_, task);
          return true;
        }
        const resolved: Pinned<Buf> = resolved2.clone();
        const checkoutId: Id = idForGitCheckout(url, resolved.bytes());
        if (needsCtx) {
          const pkgId = resolveFromAppendedTask(this_, checkoutId, id);
          if (pkgId !== null) {
            successFn(this_, id, pkgId);
            return true;
          }
        }
        taskCallbackList(this_, checkoutId);
        if (needsCtx) {
          waitForRemoteTask(
            this_,
            checkoutId,
            isRoot ? { kind: TaskCallbackContextKind.RootDependency, value: id } : { kind: TaskCallbackContextKind.Dependency, value: id },
          );
        }
        if (behaviorIsPeer(dependency.behavior) && !installPeer) {
          this_.peerDependencies.writeItem<u32, typeof OfU32s>(id);
          return true;
        }
        if (hasCreatedNetworkTask(this_, checkoutId, behaviorIsRequired(dependency.behavior))) return true;
        const task = enqueueGitCheckout(
          this_,
          checkoutId,
          { kind: SubjectKind.Dependency, value: id },
          alias,
          res,
          storedString(resolved.bytes()),
          null,
        );
        enqueueGitTask(this_, task);
      } else {
        waitForRemoteTask(
          this_,
          cloneId,
          isRoot ? { kind: TaskCallbackContextKind.RootDependency, value: id } : { kind: TaskCallbackContextKind.Dependency, value: id },
        );
        if (behaviorIsPeer(dependency.behavior) && !installPeer) {
          this_.peerDependencies.writeItem<u32, typeof OfU32s>(id);
          return true;
        }
        if (hasCreatedNetworkTask(this_, cloneId, behaviorIsRequired(dependency.behavior))) return true;
        if (offlineGitMiss(this_, cloneId, alias, behaviorIsRequired(dependency.behavior))) return true;
        const task = enqueueGitClone(this_, cloneId, alias, dep);
        enqueueGitTask(this_, task);
      }
      return true;
    }
    case DependencyVersionValueKind.Symlink:
      target = x.value;
      break;
    case DependencyVersionValueKind.Workspace:
      target = x.value;
      break;
    case DependencyVersionValueKind.Github:
    case DependencyVersionValueKind.Tarball: {
      const x = version.value;
      let taggedValue: TaggedValue;
      if (x.kind === DependencyVersionValueKind.Github) {
        const github = x.value;
        taggedValue = { kind: TaggedValueKind.Github, value: github };
      } else if (x.kind === DependencyVersionValueKind.Tarball) {
        const tarball = x.value;
        const uri = tarball.uri;
        if (uri.kind === URIKind.Local) {
          const path = uri.value;
          taggedValue = { kind: TaggedValueKind.LocalTarball, value: path };
        } else {
          const url = uri.value;
          taggedValue = { kind: TaggedValueKind.RemoteTarball, value: url };
        }
      } else {
        unreachable();
      }
      const res = pinned(ResolutionType.init(taggedValue));
      if (res.tag === TAG_LocalTarball && !versionWasReplaced) {
        const declarer = this_.lockfile.getParentPkgOfDependency(id);
        if (declarer !== null && !mayNameLocalTarball(this_.lockfile, declarer, dependency)) {
          if (behaviorIsRequired(dependency.behavior)) rejectLocalTarballOfRemotePackage(this_, declarer, dependency);
          return true;
        }
      }
      // First: see if we already loaded the package in-memory
      const pkgId = this_.lockfile.getPackageId(nameHash, null, res) ?? lockedRepository(this_, dependency, res);
      if (pkgId !== null) {
        successFn(this_, id, pkgId);
        return true;
      }
      const githubUrl: Pinned<Buf> | null = res.tag === TAG_Github ? allocGithubUrl(this_, res.github()) : null;
      const taskId = idForTarball(
        githubUrl !== null
          ? githubUrl.bytes()
          : githubUrl === null && res.tag === TAG_LocalTarball
            ? this_.lockfile.str(res.localTarball())
            : this_.lockfile.str(res.remoteTarball()),
      );
      if (this_.lockfile.awaitsResolve(id)) {
        const pkgId: u32 | null = resolveFromAppendedTask(this_, taskId, id);
        if (pkgId !== null) {
          successFn(this_, id, pkgId);
          return true;
        }
      }
      waitForRemoteTask(
        this_,
        taskId,
        isRoot ? { kind: TaskCallbackContextKind.RootDependency, value: id } : { kind: TaskCallbackContextKind.Dependency, value: id },
      );
      if (behaviorIsPeer(dependency.behavior) && !installPeer) {
        this_.peerDependencies.writeItem<u32, typeof OfU32s>(id);
        return true;
      }
      if (res.tag === TAG_LocalTarball) {
        const result = caught(() => tryGetTemporaryDirectory(this_), ThrownDirectoryError);
        if (result instanceof ThrownDirectoryError) {
          const why = result.error;
          exitOrLog(this_, why);
          return true;
        }
        if (!hasCreatedNetworkTask(this_, taskId, behaviorIsRequired(dependency.behavior))) {
          const task = enqueueLocalTarball(this_, taskId, { kind: SubjectKind.Dependency, value: id }, dependency.name, res);
          this_.taskBatch.push(intoBatch(task));
        }
        return true;
      }
      const other = caught(
        () =>
          generateNetworkTaskForTarball(
            this_,
            taskId,
            githubUrl !== null ? githubUrl.bytes() : null,
            behaviorIsRequired(dependency.behavior),
            { kind: SubjectKind.Dependency, value: id },
            new Package<u64>(
              dependency.name,
              dependency.nameHash,
              res.copy(),
              /* dependencies */ ExternalSlice.default2(),
              /* resolutions */ ExternalSlice.default2(),
              Meta.init(),
              Bin.default(),
              Scripts.default(),
            ),
          ),
        ThrownForTarballError,
      );
      if (other instanceof ThrownForTarballError && other.error === ForTarballError.Offline) return true;
      let networkTask: Pinned<NetworkTask> | null;
      try {
        if (other instanceof ThrownForTarballError) throw other;
        networkTask = other;
      } catch (e) {
        if (!(e instanceof ThrownForTarballError)) throw e;
        return new ThrownInstallErrorError(errorFromForTarballError(e.error));
      }
      if (networkTask !== null) enqueueNetworkTask(this_, networkTask);
      // An `--offline` miss. It was already reported if required, or skipped if optional.
      return true;
    }
    default:
      return true;
  }
  const dependencyTag = version.tag();
  // The same trust rule as in the `file:` arm of `getOrPutResolvedPackage`.
  const isLinkPath2 = dependencyTag === DependencyVersionTag.Symlink && isLinkPath(this_.lockfile.str(target));
  if (isLinkPath2 && !this_.lockfile.isTrustedFolderDependency(id)) {
    if (behaviorIsRequired(dependency.behavior)) rejectLinkPathOfRemotePackage(this_, id, dependency, version);
    return true;
  }
  const orPutResolvedPackage = getOrPutResolvedPackage(
    this_,
    nameHash,
    name,
    dependency,
    version,
    versionWasReplaced,
    dependency.behavior,
    id,
    resolution,
    installPeer,
    successFn,
  );
  let pinned2: Pinned<ResolvedPackageResult> | null;
  if (!(orPutResolvedPackage instanceof ThrownInstallErrorError)) {
    pinned2 = orPutResolvedPackage;
  } else if (orPutResolvedPackage instanceof ThrownInstallErrorError && orPutResolvedPackage.error.kind === ErrorKind.MissingPackageJSON) {
    pinned2 = null;
  } else {
    if (!(orPutResolvedPackage instanceof ThrownInstallErrorError)) unreachable();
    const err: InstallErrorError = orPutResolvedPackage.error;
    return new ThrownInstallErrorError(err);
  }
  if (pinned2 !== null) {
    if (pinned2.isFirstTime) {
      const firstResolution = onFirstResolution(this_, version, pinned2.package_);
      if (firstResolution instanceof ThrownInstallErrorError) return firstResolution;
    }
    // should not trigger a network call
    return true;
  }
  const isRequired = requiresLocalTarget(this_, id, dependency);
  if (!isRequired && !logLevelIsVerbose(this_.options.logLevel)) return true;
  if (isLinkPath2) {
    const log = logMut(this_);
    const formatter = new Formatter();
    escapeControlCharsFmt_BStr(this_.lockfile.str(target), formatter);
    addErrorOrWarning(
      log,
      isRequired,
      `directory "${formatter.text}" not found for linked dependency "${formatted(f => escapeControlCharsFmt_BStr(this_.lockfile.str(name), f))}"`,
    );
  } else if (dependencyTag === DependencyVersionTag.Workspace) {
    if (isRequired) {
      if (ENABLE_ANSI_COLORS_STDERR[0]) {
        const mut = logMut(this_);
        const all = this_.lockfile.str(name);
        const self = pinned(declaredPath(this_.lockfile, id, target, versionWasReplaced));
        mut.addErrorFmt<Pinned<Source> | null>(
          null,
          LOC_EMPTY,
          `Workspace dependency "${asUtf8(all)}" not found\n\nSearched in \u001b[1m${displayed(new PackageWorkspaceSearchPathFormatter(this_, self.asSlice()))}\u001b[0m\n\nWorkspace documentation: https://bun.com/docs/install/workspaces\n\n`,
        );
      } else {
        const mut = logMut(this_);
        const all = this_.lockfile.str(name);
        const self = pinned(declaredPath(this_.lockfile, id, target, versionWasReplaced));
        mut.addErrorFmt<Pinned<Source> | null>(
          null,
          LOC_EMPTY,
          `Workspace dependency "${asUtf8(all)}" not found\n\nSearched in ${displayed(new PackageWorkspaceSearchPathFormatter(this_, self.asSlice()))}\n\nWorkspace documentation: https://bun.com/docs/install/workspaces\n\n`,
        );
      }
    } else if (ENABLE_ANSI_COLORS_STDERR[0]) {
      const mut = logMut(this_);
      const all = this_.lockfile.str(name);
      const self = pinned(declaredPath(this_.lockfile, id, target, versionWasReplaced));
      mut.addWarningFmt(
        null,
        LOC_EMPTY,
        `Workspace dependency "${asUtf8(all)}" not found\n\nSearched in \u001b[1m${displayed(new PackageWorkspaceSearchPathFormatter(this_, self.asSlice()))}\u001b[0m\n\nWorkspace documentation: https://bun.com/docs/install/workspaces\n\n`,
      );
    } else {
      const mut = logMut(this_);
      const all = this_.lockfile.str(name);
      const self = pinned(declaredPath(this_.lockfile, id, target, versionWasReplaced));
      mut.addWarningFmt(
        null,
        LOC_EMPTY,
        `Workspace dependency "${asUtf8(all)}" not found\n\nSearched in ${displayed(new PackageWorkspaceSearchPathFormatter(this_, self.asSlice()))}\n\nWorkspace documentation: https://bun.com/docs/install/workspaces\n\n`,
      );
    }
  } else if (isRequired) {
    if (ENABLE_ANSI_COLORS_STDERR[0]) {
      logMut(this_).addErrorFmt<Pinned<Source> | null>(
        null,
        LOC_EMPTY,
        `Package "${asUtf8(this_.lockfile.str(name))}" is not linked\n\nTo install a linked package:\n   \u001b[36mbun link my-pkg-name-from-package-json\u001b[0m\n\nTip: the package name is from package.json, which can differ from the folder name.\n\n`,
      );
    } else {
      logMut(this_).addErrorFmt<Pinned<Source> | null>(
        null,
        LOC_EMPTY,
        `Package "${asUtf8(this_.lockfile.str(name))}" is not linked\n\nTo install a linked package:\n   bun link my-pkg-name-from-package-json\n\nTip: the package name is from package.json, which can differ from the folder name.\n\n`,
      );
    }
  } else if (ENABLE_ANSI_COLORS_STDERR[0]) {
    logMut(this_).addWarningFmt(
      null,
      LOC_EMPTY,
      `Package "${asUtf8(this_.lockfile.str(name))}" is not linked\n\nTo install a linked package:\n   \u001b[36mbun link my-pkg-name-from-package-json\u001b[0m\n\nTip: the package name is from package.json, which can differ from the folder name.\n\n`,
    );
  } else {
    logMut(this_).addWarningFmt(
      null,
      LOC_EMPTY,
      `Package "${asUtf8(this_.lockfile.str(name))}" is not linked\n\nTo install a linked package:\n   bun link my-pkg-name-from-package-json\n\nTip: the package name is from package.json, which can differ from the folder name.\n\n`,
    );
  }
  return true;
}

/**
 * `dependency` needs a manifest whose request failed. Logs the failure, unless a dependency that
 * needed the manifest earlier has logged it already.
 */
function reportManifestFailure(this_: PackageManager, taskId: Id, id: u32, dependency: Pinned<Dependency>, name: Bytes): void {
  "use cold";
  // `logHeld` and `failUpdateRequests` read this list to see who needs the manifest.
  taskCallbackList(this_, taskId).push({ kind: TaskCallbackContextKind.Dependency, value: id });
  const isOfProject = this_.lockfile.isWorkspaceDependency(id);
  const canHold = this_.heldMessages !== null;
  const failure = this_.manifestFailures.getMut(taskId);
  if (failure === null) return;
  // A peer that finds the failure already reported stays unbound, which is not an error.
  const failsInstall =
    !failure.sparesOptional ||
    (behaviorIsRequired(dependency.behavior) && (!behaviorIsPeer(dependency.behavior) || failure.reported === FailureReport.NotYet));
  const kind = failsInstall ? Kind0.Err : Kind0.Warn;
  const isUnanswered = failure.isUnanswered && failsInstall;
  // Dedupe may still drop a dependency of a package, but never one of the project. Only "there is
  // no such package" is held back for that. A request that got no response doesn't say anything
  // about the package.
  const holds = failure.isMissing && canHold && !(failsInstall && isOfProject);
  const before = failure.reported;
  const kind2 = kind as Kind0;
  failure.reported =
    before === FailureReport.Errored || ((before === FailureReport.Warned || before === FailureReport.Held) && kind2 === Kind0.Warn)
      ? before
      : (before === FailureReport.NotYet || before === FailureReport.Held) && holds
        ? FailureReport.Held
        : kind2 === Kind0.Err
          ? FailureReport.Errored
          : FailureReport.Warned;
  const after = failure.reported as FailureReport;
  const msgs = mappedList<Msg, Msg>(failure.msgs.all(), item => item.clone());
  if (after !== FailureReport.Held) {
    if (after !== before && !(before === FailureReport.Warned && raiseCopiesToErrors(this_, msgs.all()))) {
      logCopies(this_, msgs.all(), kind);
    }
  } else {
    const held = this_.heldMessages;
    if (held !== null) {
      if (before === FailureReport.NotYet) {
        for (const msg of msgs.all()) msg.kind = kind as Kind0;
        held.push([{ kind: HeldAboutKind.Task, value: taskId }, msgs]);
      } else if ((kind as Kind0) === Kind0.Err) {
        // A held warning becomes an error as soon as a dependency that requires the package
        // comes up.
        const heldAbouts = held.all();
        for (let i = 0; i < heldAbouts.length; i++) {
          const about = heldAbouts[i][0];
          if (!(about.kind === HeldAboutKind.Task && about.value === taskId)) continue;
          const msgs = heldAbouts[i][1];
          for (const msg of msgs.all()) msg.kind = kind as Kind0;
        }
      }
    }
  }
  failUpdateRequests(this_, taskId, name, null, isUnanswered);
}

/** Logs why `getOrPutResolvedPackage` failed. The caller has to report an `Err` itself. */
function reportResolveError(
  this_: PackageManager,
  id: u32,
  dependency: Pinned<Dependency>,
  name: SemverStringString,
  version: DependencyVersion,
  err: InstallErrorError,
  isRoot: boolean,
): true | ThrownInstallErrorError {
  "use cold";
  matched: {
    switch (err.kind) {
      case ErrorKind.DistTagNotFound:
      case ErrorKind.NoMatchingVersion:
      case ErrorKind.TooRecentVersion:
        if (!behaviorIsRequired(dependency.behavior)) return true;
        // `update_transitive::reresolve` passes a copy of a peer without its peer bit.
        if (behaviorIsPeer(dependency.behavior) || behaviorIsPeer(this_.lockfile.buffers.dependencies.room[id].behavior)) {
          warnUnmetPeerDependency(this_, name, version, err);
          return true;
        }
        break matched;
      case ErrorKind.MissingPackageJSON:
        if (!requiresLocalTarget(this_, id, dependency)) return true;
        break matched;
    }
    if (!isRoot) return new ThrownInstallErrorError(err);
  }
  const buf = this_.lockfile.buffers.stringBytes.bytes();
  const name2 = stringSlice(name, buf);
  const ageGateS: number = (this_.options.minimumReleaseAgeMs ?? 0) / MS_PER_S;
  const log = logMut(this_);
  switch (err.kind) {
    case ErrorKind.DistTagNotFound: {
      const x = version.value;
      if (x.kind === DependencyVersionValueKind.DistTag) {
        const distTag = x.value;
        log.addErrorFmt<Pinned<Source> | null>(
          null,
          LOC_EMPTY,
          `Package "${formatted(f => escapeControlCharsFmt_BStr(name2, f))}" with tag "${formatted(f => escapeControlCharsFmt_BStr(stringSlice(distTag.tag, buf), f))}" not found, but package exists`,
        );
        return true;
      }
      break;
    }
    case ErrorKind.NoMatchingVersion:
      if (ENABLE_ANSI_COLORS_STDERR[0]) {
        log.addErrorFmt<Pinned<Source> | null>(
          null,
          LOC_EMPTY,
          `No version matching "${formatted(f => escapeControlCharsFmt_BStr(stringSlice(version.literal, buf), f))}" found for specifier "${formatted(f => escapeControlCharsFmt_BStr(name2, f))}"\u001b[0m \u001b[2m(but package exists)\u001b[0m`,
        );
      } else {
        log.addErrorFmt<Pinned<Source> | null>(
          null,
          LOC_EMPTY,
          `No version matching "${formatted(f => escapeControlCharsFmt_BStr(stringSlice(version.literal, buf), f))}" found for specifier "${formatted(f => escapeControlCharsFmt_BStr(name2, f))}" (but package exists)`,
        );
      }
      return true;
    case ErrorKind.TooRecentVersion: {
      const x = version.value;
      if (x.kind === DependencyVersionValueKind.DistTag) {
        const distTag = x.value;
        if (ENABLE_ANSI_COLORS_STDERR[0]) {
          log.addErrorFmt<Pinned<Source> | null>(
            null,
            LOC_EMPTY,
            `Package "${formatted(f => escapeControlCharsFmt_BStr(name2, f))}" with tag "${formatted(f => escapeControlCharsFmt_BStr(stringSlice(distTag.tag, buf), f))}" not found\u001b[0m \u001b[2m(all versions blocked by minimum-release-age: ${shownFloat64(ageGateS, null)} seconds)\u001b[0m`,
          );
        } else {
          log.addErrorFmt<Pinned<Source> | null>(
            null,
            LOC_EMPTY,
            `Package "${formatted(f => escapeControlCharsFmt_BStr(name2, f))}" with tag "${formatted(f => escapeControlCharsFmt_BStr(stringSlice(distTag.tag, buf), f))}" not found (all versions blocked by minimum-release-age: ${shownFloat64(ageGateS, null)} seconds)`,
          );
        }
        return true;
      }
      if (ENABLE_ANSI_COLORS_STDERR[0]) {
        log.addErrorFmt<Pinned<Source> | null>(
          null,
          LOC_EMPTY,
          `No version matching "${formatted(f => escapeControlCharsFmt_BStr(stringSlice(version.literal, buf), f))}" found for specifier "${formatted(f => escapeControlCharsFmt_BStr(name2, f))}"\u001b[0m \u001b[2m(blocked by minimum-release-age: ${shownFloat64(ageGateS, null)} seconds)\u001b[0m`,
        );
      } else {
        log.addErrorFmt<Pinned<Source> | null>(
          null,
          LOC_EMPTY,
          `No version matching "${formatted(f => escapeControlCharsFmt_BStr(stringSlice(version.literal, buf), f))}" found for specifier "${formatted(f => escapeControlCharsFmt_BStr(name2, f))}" (blocked by minimum-release-age: ${shownFloat64(ageGateS, null)} seconds)`,
        );
      }
      return true;
    }
    case ErrorKind.MissingPackageJSON: {
      const x = version.value;
      if (x.kind === DependencyVersionValueKind.Folder) {
        const folder = x.value;
        log.addErrorFmt<Pinned<Source> | null>(
          null,
          LOC_EMPTY,
          `package.json not found for "file:${formatted(f => escapeControlCharsFmt_BStr(stringSlice(folder, buf), f))}" dependency "${formatted(f => escapeControlCharsFmt_BStr(name2, f))}"`,
        );
        return true;
      }
      log.addErrorFmt<Pinned<Source> | null>(
        null,
        LOC_EMPTY,
        `package.json not found for dependency "${formatted(f => escapeControlCharsFmt_BStr(name2, f))}"`,
      );
      return true;
    }
  }
  log.addErrorFmt<Pinned<Source> | null>(
    null,
    LOC_EMPTY,
    `${errorName(err)} while resolving package "${formatted(f => escapeControlCharsFmt_BStr(name2, f))}"`,
  );
  return true;
}

/** An unmet peer stays unresolved instead of failing the install. See `mayStayUnresolved`. */
function warnUnmetPeerDependency(
  this_: PackageManager,
  name: SemverStringString,
  version: DependencyVersion,
  err: InstallErrorError,
): void {
  "use cold";
  const literal = this_.lockfile.str(version.literal);
  const name2 = this_.lockfile.str(name);
  if (err.kind === ErrorKind.TooRecentVersion) {
    if (ENABLE_ANSI_COLORS_STDERR[0]) {
      const mut = logMut(this_);
      const minimumReleaseAgeMs = this_.options.minimumReleaseAgeMs;
      mut.addWarningFmt(
        null,
        LOC_EMPTY,
        `No version matching "${asUtf8(literal)}" found for peer dependency "${asUtf8(name2)}"\u001b[0m \u001b[2m(blocked by minimum-release-age: ${shownFloat64((minimumReleaseAgeMs ?? 0) / MS_PER_S, null)} seconds)\u001b[0m`,
      );
    } else {
      const mut = logMut(this_);
      const minimumReleaseAgeMs = this_.options.minimumReleaseAgeMs;
      mut.addWarningFmt(
        null,
        LOC_EMPTY,
        `No version matching "${asUtf8(literal)}" found for peer dependency "${asUtf8(name2)}" (blocked by minimum-release-age: ${shownFloat64((minimumReleaseAgeMs ?? 0) / MS_PER_S, null)} seconds)`,
      );
    }
    return;
  }
  if (ENABLE_ANSI_COLORS_STDERR[0]) {
    logMut(this_).addWarningFmt(
      null,
      LOC_EMPTY,
      `No version matching "${asUtf8(literal)}" found for peer dependency "${asUtf8(name2)}"\u001b[0m \u001b[2m(but package exists)\u001b[0m`,
    );
  } else {
    logMut(this_).addWarningFmt(
      null,
      LOC_EMPTY,
      `No version matching "${asUtf8(literal)}" found for peer dependency "${asUtf8(name2)}" (but package exists)`,
    );
  }
}

/** `enqueueLocalTarball` would read the path relative to the project, not to the declarer. */
function rejectLocalTarballOfRemotePackage(this_: PackageManager, declarer: u32, dependency: Pinned<Dependency>): void {
  "use cold";
  const buf = this_.lockfile.buffers.stringBytes.bytes();
  const packages = this_.lockfile.packages;
  const name = stringSlice(dependency.name, buf);
  const literal = stringSlice(dependency.version.literal, buf);
  const declarerName = stringSlice(multiArrayListItemsName(packages)[declarer], buf);
  // A bundled dependency ships inside the package that declares it, so adding it to the root
  // wouldn't help.
  let notes: Lasting<Data[]>;
  if (behaviorIsBundled(dependency.behavior)) {
    notes = [];
  } else {
    const all: Lasting<Data[]> = [
      rangeData(
        null,
        RANGE_NONE,
        allocPrint(
          `add "${formatted(f => escapeControlCharsFmt_BStr(name, f))}": "${formatted(f => escapeControlCharsFmt_BStr(literal, f))}" to the root package.json to install it for ${formatted(f => escapeControlCharsFmt_BStr(declarerName, f))} too`,
        ),
      ),
    ];
    notes = all;
  }
  const mut = logMut(this_);
  mut.addRangeErrorFmtWithNotes(
    null,
    RANGE_NONE,
    notes,
    `refusing to resolve "${formatted(f => escapeControlCharsFmt_BStr(name, f))}@${formatted(f => escapeControlCharsFmt_BStr(literal, f))}" declared by ${formatted(f => escapeControlCharsFmt_BStr(declarerName, f))}@${formatted(f => escapeControlCharsFmt(forTerminal<ResolutionFormatterU64>(multiArrayListItemsResolution(packages)[declarer].fmt(buf, PathSep.Posix)), f, redactedFmt))}: local tarballs are only allowed in this project's package.json files`,
  );
}

/** `version` is the declared specifier, or the one that a scoped override supplied. */
function rejectLinkPathOfRemotePackage(
  this_: PackageManager,
  dependencyId: u32,
  dependency: Pinned<Dependency>,
  version: DependencyVersion,
): void {
  "use cold";
  const buf = this_.lockfile.buffers.stringBytes.bytes();
  const packages = this_.lockfile.packages;
  const name = stringSlice(dependency.name, buf);
  const literal = stringSlice(version.literal, buf);
  const declarer = this_.lockfile.getParentPkgOfDependency(dependencyId);
  if (declarer !== null) {
    const mut = logMut(this_);
    mut.addErrorFmt<Pinned<Source> | null>(
      null,
      LOC_EMPTY,
      `refusing to resolve "${formatted(f => escapeControlCharsFmt_BStr(name, f))}@${formatted(f => escapeControlCharsFmt_BStr(literal, f))}" declared by ${formatted(f => escapeControlCharsFmt_BStr(stringSlice(multiArrayListItemsName(packages)[declarer], buf), f))}@${formatted(f => escapeControlCharsFmt(forTerminal<ResolutionFormatterU64>(multiArrayListItemsResolution(packages)[declarer].fmt(buf, PathSep.Posix)), f, redactedFmt))}: ${REASON}`,
    );
    return;
  }
  const mut = logMut(this_);
  mut.addErrorFmt<Pinned<Source> | null>(
    null,
    LOC_EMPTY,
    `refusing to resolve "${formatted(f => escapeControlCharsFmt_BStr(name, f))}@${formatted(f => escapeControlCharsFmt_BStr(literal, f))}": ${REASON}`,
  );
}

const REASON: string = LINK_PATH_RULE;

/** Not in a group this install omits; then no lockfile is saved (`mayStayUnresolved`). */
function requiresLocalTarget(this_: PackageManager, id: u32, dependency: Pinned<Dependency>): boolean {
  "use cold";
  const declarer2 = this_.lockfile.getParentPkgOfDependency(id);
  const declarer = declarer2 !== null ? multiArrayListItemsResolution(this_.lockfile.packages)[declarer2].tag : TAG_Root;
  const omitted = !behaviorIsEnabled(dependency.behavior, this_.options.dependencyFeatures(declarer));
  if (omitted && !mayStayUnresolved(dependency)) this_.options.do_ = this_.options.do_ & (~(DO_SAVE_LOCKFILE | DO_SAVE_YARN_LOCK) & 0xffff);
  return !omitted && behaviorIsRequired(dependency.behavior);
}

function tarballToExtract(this_: PackageManager, network: Pinned<NetworkTask>): ExtractTarball {
  const tarball = network.tarball();
  return new ExtractTarball(
    tarball.name,
    tarball.resolution.copy(),
    tarball.tempDir,
    tarball.subject,
    /* skipVerify */ skipsVerify(this_, tarball.resolution.tag),
    tarball.inTrustedDependencies,
    tarball.integrity.copy(),
    tarball.staysUnpinned,
    tarball.url,
    tarball.githubResolved,
    tarball.registry,
  );
}

/** Allocated up front on the main thread, because `preallocated_resolve_tasks` isn't thread-safe. */
export function createExtractTaskForStreaming(this_: PackageManager, network: Pinned<NetworkTask>): Task {
  "use inline";
  const job: Job = {
    kind: JobKind.Extract,
    tarball: tarballToExtract(this_, network),
    source: { kind: TarballSourceKind.Network, value: null },
    data: null,
  };
  return Task.create(this_, network.taskId, job);
}

export function enqueueExtractNpmPackage(this_: PackageManager, network: Pinned<NetworkTask>): Task {
  "use inline";
  const id = network.taskId;
  const job: Job = {
    kind: JobKind.Extract,
    tarball: tarballToExtract(this_, network),
    source: { kind: TarballSourceKind.Network, value: network },
    data: null,
  };
  return Task.create(this_, id, job);
}

function enqueueGitClone(this_: PackageManager, taskId: Id, name: SemverStringString, repository: Repository): Task {
  const job: Job = {
    kind: JobKind.GitClone,
    request: new GitCloneRequest(storedString(this_.lockfile.str(name)), storedString(this_.lockfile.str(repository.repo))),
  };
  return Task.create(this_, taskId, job);
}

/** `git log`: resolves `committish` in the bare repository of `cloneId`. */
function enqueueGitCommit(this_: PackageManager, taskId: Id, cloneId: Id, name: SemverStringString, committish: SemverStringString): Task {
  const job: Job = {
    kind: JobKind.GitCommit,
    request: new GitCommitRequest(cloneId, storedString(this_.lockfile.str(name)), storedString(this_.lockfile.str(committish))),
    sha: new Buf(),
  };
  return Task.create(this_, taskId, job);
}

export function enqueueGitCheckout(
  this_: PackageManager,
  taskId: Id,
  subject: Subject,
  name: SemverStringString,
  resolution: Pinned<ResolutionType<u64>>,
  resolved: Bytes,
  patch: [u32, u64] | null,
): Task {
  // The patched-dependency entry can be missing (or its hash not yet
  // computed) when install state went stale — e.g. the patch was removed
  // from package.json, leaving the hash only in
  // `patchedDependenciesToRemove`. Install the package unpatched instead
  // of panicking.
  let patch2: [u32, u64, u64] | null;
  if (patch !== null) {
    const f = ([pkgId, h]: [u32, u64]): [u32, u64, u64] | null => {
      const patchedDep = this_.lockfile.patchedDependencies.get_2(h, ownHash3, ownEql2);
      if (patchedDep === null) return null;
      const patchfileHash = patchedDep.patchfileHash();
      if (patchfileHash === null) return null;
      return [pkgId, h, patchfileHash];
    };
    patch2 = f(patch);
  } else {
    patch2 = null;
  }
  const x = pinned(resolution.copy());
  const storedString2 = storedString(this_.lockfile.str(name));
  const url = storedString(this_.lockfile.str(resolution.git().repo));
  let applyPatchTask: PatchTask | null;
  if (patch2 !== null) {
    const [pkgId, h, patchHash] = patch2;
    const pt = PatchTask.newApplyPatchHash(this_, pkgId, patchHash, h);
    const ref = new Ref<Callback>(pt.callback);
    const result = callbackApplyMut(ref);
    pt.callback = ref.value;
    result.taskId = taskId;
    applyPatchTask = pt;
  } else {
    applyPatchTask = null;
  }
  const job: Job = {
    kind: JobKind.GitCheckout,
    request: new GitCheckoutRequest(subject, /* name */ storedString2, url, resolved, /* resolution */ x.moved(), applyPatchTask),
    data: null,
  };
  return Task.create(this_, taskId, job);
}

function enqueueLocalTarball(
  this_: PackageManager,
  taskId: Id,
  subject: Subject,
  name: SemverStringString,
  resolution: Pinned<ResolutionType<u64>>,
): Task {
  const tempDir = getTemporaryDirectory(this_);
  let integrity: Pinned<Integrity>;
  if (subject.kind === SubjectKind.Dependency) {
    integrity = Integrity.default();
  } else {
    const id = subject.id;
    integrity = multiArrayListItemsMeta(this_.lockfile.packages)[id].integrity.copy();
  }
  const path = this_.lockfile.str(resolution.localTarball());
  // Resolve the on-disk tarball path here on the main thread. The task
  // callback runs on a ThreadPool worker and must not read
  // `lockfile.packages` / `lockfile.buffers.stringBytes`: those buffers
  // can be reallocated concurrently by the main thread while processing
  // other dependencies (e.g. `appendPackage` / `StringBuilder.append`
  // in `Package.fromNPM`).
  let tarballPath: Bytes;
  const baseDir = localTarballBaseDir(this_.lockfile, subjectDependency(subject), path);
  let normalize: boolean;
  if (baseDir === null) {
    tarballPath = storedString(cowDeref_U8s(fromPortableRooted(path)));
    normalize = true;
  } else {
    const self = pinned(GenericPath.resolve([FileSystem.get().topLevelDir(), baseDir, cowDeref_U8s(fromPortable(path))]));
    tarballPath = storedString(self.asSlice());
    normalize = false;
  }
  const name2 = storedString(this_.lockfile.str(name));
  const resolution2 = pinned(resolution.copy());
  const integrity2 = pinned(integrity.copy());
  const staysUnpinned = subjectStaysUnpinned(subject, this_);
  const url = storedString(path);
  const job: Job = {
    kind: JobKind.Extract,
    tarball: new ExtractTarball(
      name2,
      resolution2.moved(),
      tempDir,
      subject,
      /* skipVerify */ false,
      /* inTrustedDependencies */ false,
      integrity2.moved(),
      staysUnpinned,
      url,
      /* githubResolved */ NOTHING,
      /* registry */ null,
    ),
    source: { kind: TarballSourceKind.Local, path: tarballPath, normalize },
    data: null,
  };
  return Task.create(this_, taskId, job);
}

/** The workspace or `file:` folder directory that `path` is relative to; `null` is the top-level dir. */
function localTarballBaseDir(lockfile: Lockfile, dependencyId: u32, path: Bytes): Bytes | null {
  const declared = lockfile.buffers.dependencies.room[dependencyId].version;
  const x = declared.value;
  if (x.kind !== DependencyVersionValueKind.Tarball || x.value.uri.kind !== URIKind.Local || !isSame(lockfile.str(x.value.uri.value), path))
    return null;
  const declarer = lockfile.getParentPkgOfDependency(dependencyId);
  if (declarer === null) return null;
  const declarerRes = multiArrayListItemsResolution(lockfile.packages)[declarer];
  let baseDir: SemverStringString;
  if (declarerRes.tag === TAG_Workspace) {
    baseDir = declarerRes.workspace();
  } else if (declarerRes.tag === TAG_Folder) {
    baseDir = declarerRes.folder();
  } else {
    // Overrides, resolutions and catalogs are all written in the root package.json.
    return null;
  }
  return lockfile.str(baseDir);
}

function updateNameAndNameHashFromVersionReplacement(
  lockfile: Lockfile,
  originalName: SemverStringString,
  originalNameHash: u64,
  newVersion: DependencyVersion,
): [SemverStringString, u64] {
  const x = newVersion.value;
  switch (x.kind) {
    case DependencyVersionValueKind.DistTag: {
      const distTag = x.value;
      // only get name hash for npm and dist_tag. git, github, tarball don't have names until after extracting tarball
      return [distTag.name, builderStringHash(lockfile.str(distTag.name))];
    }
    case DependencyVersionValueKind.Npm: {
      const npm = x.value;
      return [npm.name, builderStringHash(lockfile.str(npm.name))];
    }
    case DependencyVersionValueKind.Git: {
      const repo = x.value;
      return [repo.packageName, originalNameHash];
    }
    case DependencyVersionValueKind.Github: {
      const repo = x.value;
      return [repo.packageName, originalNameHash];
    }
    case DependencyVersionValueKind.Tarball: {
      const tarball = x.value;
      return [tarball.packageName, originalNameHash];
    }
    default:
      return [originalName, originalNameHash];
  }
}

function linksWorkspace(this_: PackageManager, nameHash: u64, range: Pinned<Group>): boolean {
  "use inline";
  const lockfile = this_.lockfile;
  return (
    linkedWorkspacePath(
      this_.options.linkWorkspacePackages,
      lockfile.workspacePaths,
      lockfile.workspaceVersions,
      nameHash,
      range,
      lockfile.buffers.stringBytes.bytes(),
    ) !== null
  );
}

function rootWorkspacePackageId(lockfile: Lockfile, nameHash: u64): u32 | null {
  const rootPackage = lockfile.rootPackage();
  if (rootPackage === null) return null;
  const rootDependencies = rootPackage.dependencies.get(lockfile.buffers.dependencies.all());
  const rootResolutions = rootPackage.resolutions.get<u32>(lockfile.buffers.resolutions.all());
  const count = Math.min(rootDependencies.length, rootResolutions.length);
  for (let i = 0; i < count; i++) {
    const rootDep = rootDependencies[i];
    const workspacePackageId = rootResolutions[i];
    if (
      workspacePackageId !== invalid_package_id &&
      rootDep.version.tag() === DependencyVersionTag.Workspace &&
      rootDep.nameHash === nameHash
    )
      return workspacePackageId;
  }
  return null;
}

export function hasLinkableWorkspace(this_: PackageManager, nameHash: u64): boolean {
  return this_.options.linkWorkspacePackages && this_.lockfile.workspacePaths.containsU64(nameHash);
}

/**
 * Returns true if `dependency` is what this run's `bun add <name>` adds, with no version or tag
 * given. An empty version that was already in a package.json doesn't count: it means `latest`.
 */
function isBareAddRequest(this_: PackageManager, dependency: Pinned<Dependency>, id: u32): boolean {
  if (this_.subcommand !== Subcommand.Add || !stringIsEmpty(dependency.version.literal)) return false;
  const lockfile = this_.lockfile;
  const name = lockfile.str(dependency.name);
  const request = indexOfUpdateRequest(this_, dependency.nameHash, name);
  if (request === null) return false;
  const list = pinned(
    lockfile.workspacesOfUpdateRequest(this_.pendingFilteredWrite, this_.workspaceNameHash, this_.updateRequests[request]),
  );
  return list.all().some(x => multiArrayListItemsDependencies(lockfile.packages)[x].contains(id));
}

const enum ResolvedPackageTaskKind {
  /** Pending network task to schedule */
  NetworkTask,
  /** Apply patch task or calc patch hash task */
  PatchTask,
}
type ResolvedPackageTask =
  | { readonly kind: ResolvedPackageTaskKind.NetworkTask; readonly value: Pinned<NetworkTask> }
  | { readonly kind: ResolvedPackageTaskKind.PatchTask; readonly value: PatchTask };

class ResolvedPackageResult implements Value {
  constructor(
    readonly package_: Inline<Pinned<Package<u64>>>,
    /** Is this the first time we've seen this package? */
    readonly isFirstTime: boolean,
    readonly task: ResolvedPackageTask | null,
  ) {}

  static default(): ResolvedPackageResult {
    return new ResolvedPackageResult(Package.default(), false, null);
  }
}

/**
 * Warns once per version. For a version that none of the project's package.json files ask for,
 * only with `--verbose`.
 */
function warnDeprecated(this_: PackageManager, dependencyId: u32, manifest: Pinned<PackageManifest>, found: FindResult): void {
  "use cold";
  if (!this_.lockfile.isWorkspaceDependency(dependencyId) && !logLevelIsVerbose(this_.options.logLevel)) return;
  const mut = logMut(this_);
  mut.addWarningFmt(
    null,
    LOC_EMPTY,
    `deprecated ${formatted(f => escapeControlCharsFmt_BStr(manifest.getName(), f))}@${formatted(f => found.version.fmt(manifest.stringBuf).fmt(f))}: ${formatted(f => escapeControlCharsFmt_BStr(stringSlice(found.package_.deprecated, manifest.stringBuf), f))}`,
  );
}

/** Fills `PackageManager.patchedVersions` if the project has patches. Returns true if it does. */
function hasPatchedVersions(this_: PackageManager): boolean {
  "use inline";
  if (this_.lockfile.patchedDependencies.count() === 0) return false;
  if (this_.patchedVersions === null) this_.patchedVersions = indexPatchedVersions(this_);
  return true;
}

/**
 * A dependency whose range accepts a patched version resolves to that version, whichever other
 * versions are in the lockfile.
 * `patched` is `PackageManager.patchedVersions`, and the strings of `version` are in `buf`.
 */
function patchedVersionInRange(
  patched: Lasting<[u64, VersionType<u64>][]>,
  manifest: Pinned<PackageManifest>,
  version: DependencyVersion,
  buf: Bytes,
): FindResult | null {
  const npm = version.tryNpm();
  if (npm === null) return null;
  const group = npm.version;
  const versions = manifest.stringBuf;
  // Prefer the highest release. Take the highest prerelease only if there is no release.
  let best: FindResult | null = null;
  for (const item of patched) {
    if (item[0] !== manifest.pkg.name.hash) continue;
    const b = manifest.findByVersion(item[1]);
    if (b === null) continue;
    if (!group.satisfies(b.version, buf, versions)) continue;
    let findResult: FindResult;
    if (best === null) {
      findResult = b;
    } else {
      const hasPre = b.version.tag.hasPre();
      const hasPre2 = best.version.tag.hasPre();
      const order = bitOf(hasPre) - bitOf(hasPre2);
      findResult = (order !== 0 ? order : best.version.order(b.version, versions, versions)) <= 0 ? b : best;
    }
    best = findResult;
  }
  return best;
}

/**
 * Reads the `name@version` keys of `patchedDependencies` from package.json, because the lockfile
 * only has their hashes.
 */
function indexPatchedVersions(this_: PackageManager): Vec<[u64, VersionType<u64>]> {
  "use cold";
  const keys = pinned(patchedDependencyKeys(this_));
  const patched = this_.lockfile.patchedDependencies;
  const all = keys.all();
  const vec = pinned(new Vec<[u64, VersionType<u64>]>());
  for (const item of all) {
    if (!patched.containsU64(builderStringHash(item))) continue;
    const f = (key: Bytes): [u64, VersionType<u64>] | null => {
      // The version starts after the first `@` that is not the leading `@` of a scope.
      const index = indexOfCharPos(key, ch("@"), 1);
      if (index === null) return null;
      const name = cut(key, 0, index);
      const text = cut(key, index);
      const text2 = cut(text, 1);
      const version = VersionType.parseExact(SlicedString.init(text2, text2));
      if (version === null) return null;
      // A patch only applies if its key spells the version the way Bun prints it.
      return isText(
        text2,
        formatted(f => version.fmt(text2).fmt(f)),
      )
        ? [builderStringHash(name), version]
        : null;
    };
    const versionType = f(item);
    if (versionType === null) continue;
    vec.push(versionType);
  }
  return vec.moved();
}

/**
 * Returns true if this install skips the dependency's package and everything below it, which is
 * what `isFilteredDependencyOrWorkspace` decides later. Its tarball isn't downloaded then.
 */
function isRowUnplaced(
  this_: PackageManager,
  package_: Pinned<Package<u64>>,
  behavior: Behavior,
  dependencyId: u32,
  insideBundle: boolean,
): boolean {
  // A bundled dependency came inside its parent's tarball. If an import does not find it
  // there, it is downloaded at that point.
  if (this_.options.runtimeAutoInstall) return insideBundle;
  // `localPackageFeatures` also works for a remote package: `remotePackageFeatures` only
  // lacks dependency groups that no remote package has.
  return (
    !behaviorIsPlaced(behavior, this_.options.localPackageFeatures) ||
    package_.meta.isDisabled(this_.options.cpu, this_.options.os, libcForDependency(this_.options.libc, behavior)) ||
    this_.lockfile.isInUnplacedSubtree(dependencyId)
  );
}

function tarballTask(
  this_: PackageManager,
  name: SemverStringString,
  package_: Pinned<Package<u64>>,
  behavior: Behavior,
  dependencyId: u32,
): ResolvedPackageTask | null | ThrownInstallErrorError {
  const taskId = idForNpmPackage(this_.lockfile.str(name), package_.resolution.npm().version);
  let task: Pinned<NetworkTask> | null;
  try {
    task = generateNetworkTaskForTarball(
      this_,
      taskId,
      null,
      behaviorIsRequired(behavior),
      { kind: SubjectKind.Package, id: package_.meta.id, reachedBy: dependencyId },
      package_,
    );
  } catch (e) {
    if (!(e instanceof ThrownForTarballError)) throw e;
    return new ThrownInstallErrorError(errorFromForTarballError(e.error));
  }
  return { kind: ResolvedPackageTaskKind.NetworkTask, value: task! };
}

function getOrPutResolvedPackageWithFindResult(
  this_: PackageManager,
  nameHash: u64,
  name: SemverStringString,
  dependency: Pinned<Dependency>,
  version: DependencyVersion,
  latestForTarget: boolean,
  dependencyId: u32,
  behavior: Behavior,
  manifest: Pinned<PackageManifest>,
  findResult: FindResult,
  successFn: (a: PackageManager, b: u32, c: u32) => void,
): Pinned<ResolvedPackageResult> | null | ThrownInstallErrorError {
  let shouldUpdate = this_.toUpdate;
  if (shouldUpdate) {
    if (this_.updateRequests.length !== 0) {
      // Other resolutions stay pinned.
      shouldUpdate =
        namesUpdateRequest(this_, dependency, nameHash, name) && UpdateScope.of(this_).containsDependency(this_.lockfile, dependencyId);
    } else {
      // A bare `bun update` updates the dependencies that the targeted workspaces declare.
      // Catalogs belong to the root.
      shouldUpdate = dependency.version.tag() === DependencyVersionTag.Catalog || updateTargetDeclares(this_, dependencyId);
    }
  }
  // A patched package stays at its version as long as the range allows it. Only `--latest` and
  // `bun audit fix` move it.
  if (shouldUpdate && !latestForTarget && !behaviorIsPeer(behavior)) {
    const id = this_.lockfile.patchedPackageSatisfying(nameHash, version);
    if (id !== null) {
      this_.keptPatched.push(id);
      const result = bindExisting(this_, dependencyId, id, successFn);
      if (result instanceof ThrownInstallErrorError) return result;
      return result;
    }
  }
  const patched =
    latestForTarget || behaviorIsPeer(behavior) || !hasPatchedVersions(this_)
      ? null
      : patchedVersionInRange(
          this_.patchedVersions !== null ? this_.patchedVersions.all() : [],
          manifest,
          version,
          this_.lockfile.buffers.stringBytes.bytes(),
        );
  const findResult2 = patched ?? findResult;
  const npmResolution = pinned(
    ResolutionType.init({
      kind: TaggedValueKind.Npm,
      value: new VersionedURLType<u64>(findResult2.package_.tarballUrl.value, findResult2.version),
    }),
  );
  const reusableRange = shouldUpdate || patched !== null ? null : version;
  const insideBundle = this_.lockfile.isRowInsideBundle(dependencyId, behavior);
  const existing = insideBundle
    ? this_.lockfile.getPackageId(nameHash, reusableRange, npmResolution)
    : this_.lockfile.getPackageIdOutsideBundles(nameHash, reusableRange, npmResolution);
  if (existing !== null) {
    // The existing entry may come from an abbreviated manifest or a pre-`libc` lockfile.
    if (findResult2.package_.libc !== LIBC_NONE) {
      const buf = this_.lockfile.buffers.stringBytes.bytes();
      const sameVersion = multiArrayListItemsResolution(this_.lockfile.packages)[existing].eql(npmResolution, buf, buf);
      const meta = multiArrayListItemsMetaMut(this_.lockfile.packages)[existing];
      if (sameVersion && meta.libc === LIBC_NONE) meta.libc = findResult2.package_.libc;
    }
    const result = bindExisting(this_, dependencyId, existing, successFn);
    if (result instanceof ThrownInstallErrorError) return result;
    return result;
  }
  // A damaged file in the cache is fetched again.
  if (!manifest.isInBounds(findResult2.package_)) {
    const result = refetchStaleManifest(this_, manifest.getName(), behaviorIsOptional(behavior));
    if (result instanceof ThrownInstallErrorError) return result;
    if (result) return null;
    return new ThrownInstallErrorError({ kind: ErrorKind.PackageFailedToParse });
  }
  const log = logMut(this_);
  const package_ = pinned(
    Package.fromNpm(this_.lockfile, log, this_.options.logLevel, manifest, findResult2.version, findResult2.package_, FEATURES_NPM),
  );
  // appendPackage sets the PackageID on the package
  const package2 = pinned(this_.lockfile.appendPackage(package_));
  const packageId = package2.meta.id;
  if (version.isExactNpm()) this_.lockfile.markExactPin(packageId);
  // `successFn` runs however the rest exits, including through `?`.
  let e: ThrownInstallErrorError;
  let result: Pinned<ResolvedPackageResult> | null | ThrownInstallErrorError;
  tried: {
    failed: {
      let package3: Pinned<Package<u64>>;
      if (this_.lockfile.packageExtensions.rules.length === 0) {
        package3 = package2.copy();
      } else {
        const log = logMut(this_);
        package3 = this_.lockfile.extendNewPackage(log, package2.meta.id);
      }
      const unplaced = isRowUnplaced(this_, package3, behavior, dependencyId, insideBundle);
      if (unplaced) {
        this_.lockfile.markUnplacedSubtree(package3.dependencies);
        if (insideBundle) this_.lockfile.markOnlyBundled(package3.meta.id);
      } else if (!stringIsEmpty(findResult2.package_.deprecated) && !this_.options.runtimeAutoInstall) {
        warnDeprecated(this_, dependencyId, manifest, findResult2);
      }
      // non-null if the package is in "patchedDependencies"
      let nameAndVersionHash: u64 | null = null;
      let patchfileHash: u64 | null = null;
      const ref = new Ref<u64 | null>(nameAndVersionHash);
      const ref2 = new Ref<u64 | null>(patchfileHash);
      const preinstallState = determinePreinstallState(this_, package3, behavior, ref, ref2);
      nameAndVersionHash = ref.value;
      patchfileHash = ref2.value;
      let task: ResolvedPackageTask | null;
      matched: {
        switch (preinstallState) {
          case PreinstallState.Done:
            // Already in the cache: no download, but its dependencies are enqueued
            // If a placed dependency needs it too, the install phase fetches and patches it.
            // e.g., --lockfile-only
            task = null;
            break matched;
        }
        if (unplaced) {
          task = null;
          break matched;
        }
        switch (preinstallState) {
          case PreinstallState.Extract: {
            if ((this_.options.do_ & DO_PREFETCH_RESOLVED_TARBALLS) !== DO_PREFETCH_RESOLVED_TARBALLS) {
              task = null;
              break matched;
            }
            // Do we need to download the tarball?
            const tarballTask2 = tarballTask(this_, name, package3, behavior, dependencyId);
            if (tarballTask2 instanceof ThrownInstallErrorError) {
              e = tarballTask2;
              break failed;
            }
            task = tarballTask2;
            break matched;
          }
          case PreinstallState.CalcPatchHash:
            task = {
              kind: ResolvedPackageTaskKind.PatchTask,
              value: PatchTask.newCalcPatchHash(this_, nameAndVersionHash!, new EnqueueAfterState(package3.meta.id, dependencyId)),
            };
            break matched;
          case PreinstallState.ApplyPatch:
            task = {
              kind: ResolvedPackageTaskKind.PatchTask,
              value: PatchTask.newApplyPatchHash(this_, package3.meta.id, patchfileHash!, nameAndVersionHash!),
            };
            break matched;
        }
        unreachable();
      }
      result = new ResolvedPackageResult(package3.copy(), true, task);
      break tried;
    }
    result = e;
  }
  successFn(this_, dependencyId, packageId);
  if (result instanceof ThrownInstallErrorError) return result;
  return result;
}

/** How a dependency is resolved when no manifest is needed. */
const enum SettledKind {
  /** It binds to this package. */
  Package,
  /** The lockfile already has its resolution. */
  Resolved,
  /** It is a peer that a folder, a tarball or a repository next to it provides. It stays unbound. */
  ProvidedLocally,
  /** It is a peer, and the peer pass has not started. */
  Deferred,
}
type Settled =
  | { readonly kind: SettledKind.Package; readonly value: u32 }
  | { readonly kind: SettledKind.Resolved }
  | { readonly kind: SettledKind.ProvidedLocally }
  | { readonly kind: SettledKind.Deferred };

/**
 * Returns `null` if the dependency can only be resolved from its manifest. `requestAhead` calls
 * this too, so it never requests a manifest that `getOrPutResolvedPackage` wouldn't need.
 */
function settleWithoutManifest(
  this_: PackageManager,
  nameHash: u64,
  dependency: Pinned<Dependency>,
  version: DependencyVersion,
  versionWasReplaced: boolean,
  dependencyId: u32,
  resolution: u32,
  installPeer: boolean,
  latestForTarget: boolean,
): Settled | null {
  "use inline";
  const isPeer = behaviorIsPeer(dependency.behavior);
  if (installPeer && isPeer && !latestForTarget) {
    indexPeerAskers(this_);
    const ranges = versionWasReplaced ? pinned(new Records<NpmRange>()) : pinned(rangesOfEveryAsker(this_, dependency, dependencyId));
    // If no installed version satisfies every range, the registry may have one, unless two of
    // the ranges don't overlap. Then the result is the same with and without the manifest.
    let existingId: u32 | null;
    if (ranges.length === 0) {
      existingId = installedPeerTarget(this_, nameHash, version, dependencyId);
    } else {
      const lockfile = this_.lockfile;
      const installedVersion = installedVersionInRanges(lockfile, nameHash, version, ranges.all());
      if (installedVersion !== null) {
        existingId = installedVersion;
      } else {
        const f = (): u32 | null => {
          if (!hasDisjointRanges(lockfile, ranges.all())) return null;
          return (
            installedPeerTarget(this_, nameHash, version, dependencyId) ??
            installedVersionInAnyRange(lockfile, nameHash, dependencyId, ranges.all())
          );
        };
        existingId = f();
      }
    }
    if (existingId !== null) return { kind: SettledKind.Package, value: existingId };
  }
  if (resolution < this_.lockfile.packages.len) return { kind: SettledKind.Resolved };
  const x = version.value;
  let links: boolean;
  if (x.kind === DependencyVersionValueKind.Npm) {
    const npm = x.value;
    links = linksWorkspace(this_, nameHash, npm.version);
  } else if (x.kind === DependencyVersionValueKind.DistTag) {
    // `bun add <name>` asks for no version and no tag, so it links a workspace as `*` would.
    links = hasLinkableWorkspace(this_, nameHash) && !versionWasReplaced && isBareAddRequest(this_, dependency, dependencyId);
  } else {
    return null;
  }
  if (links) {
    const workspaceId = rootWorkspacePackageId(this_.lockfile, nameHash);
    if (workspaceId !== null) return { kind: SettledKind.Package, value: workspaceId };
  }
  if (!isPeer) return null;
  // Until every other dependency is resolved, nobody can tell which versions a peer can choose
  // from. Reading a manifest now would also make the answer depend on what the cache holds.
  if (!installPeer) return { kind: SettledKind.Deferred };
  indexPeerAskers(this_);
  if (isPeerProvidedLocally(this_, dependency, dependencyId)) return { kind: SettledKind.ProvidedLocally };
  const alias = aliasOfEveryDependent(this_, dependency, version, dependencyId);
  return alias !== null ? { kind: SettledKind.Package, value: alias } : null;
}

function getOrPutResolvedPackage(
  this_: PackageManager,
  nameHash: u64,
  name: SemverStringString,
  dependency: Pinned<Dependency>,
  version: DependencyVersion,
  versionWasReplaced: boolean,
  behavior: Behavior,
  dependencyId: u32,
  resolution: u32,
  installPeer: boolean,
  successFn: (a: PackageManager, b: u32, c: u32) => void,
): Pinned<ResolvedPackageResult> | null | ThrownInstallErrorError {
  const latestForTarget = picksLatestTag(this_, dependency, dependencyId, nameHash, name, version, versionWasReplaced);
  const withoutManifest = settleWithoutManifest(
    this_,
    nameHash,
    dependency,
    version,
    versionWasReplaced,
    dependencyId,
    resolution,
    installPeer,
    latestForTarget,
  );
  if (withoutManifest !== null && withoutManifest.kind === SettledKind.Package) {
    // make sure verifyResolutions sees this resolution as a valid package id
    const result = bindExisting(this_, dependencyId, withoutManifest.value, successFn);
    if (result instanceof ThrownInstallErrorError) return result;
    return result;
  }
  if (withoutManifest !== null && withoutManifest.kind === SettledKind.Resolved)
    return new ResolvedPackageResult(
      new Package<u64>(
        this_.lockfile.packages.name.room[resolution],
        this_.lockfile.packages.nameHash.room[resolution],
        this_.lockfile.packages.resolution.room[resolution].copy(),
        this_.lockfile.packages.dependencies.room[resolution],
        this_.lockfile.packages.resolutions.room[resolution],
        this_.lockfile.packages.meta.room[resolution].copy(),
        this_.lockfile.packages.bin.room[resolution],
        this_.lockfile.packages.scripts.room[resolution],
      ).copy(),
      false,
      null,
    );
  if (withoutManifest !== null && withoutManifest.kind === SettledKind.ProvidedLocally) return ResolvedPackageResult.default();
  if (withoutManifest !== null && withoutManifest.kind === SettledKind.Deferred) return null;
  const x = version.value;
  switch (x.kind) {
    case DependencyVersionValueKind.Npm:
    case DependencyVersionValueKind.DistTag: {
      // Resolve the version from the loaded NPM manifest
      const cacheCtx = manifestDiskCacheCtx(this_);
      const needsExt = this_.options.minimumReleaseAgeMs !== null;
      // Taken out, so that the manifest can be read while the manager changes.
      const manifests = pinned(this_.manifests.moved());
      this_.manifests.become(PackageManifestMap.default());
      const guard: Pinned<
        ScopeGuard<[PackageManager, Pinned<PackageManifestMap>], (a: [PackageManager, Pinned<PackageManifestMap>]) => void>
      > = scopeguardGuard<[PackageManager, Pinned<PackageManifestMap>]>([this_, manifests], ([givenThis, givenManifests]) => {
        givenThis.manifests.become(givenManifests);
      });
      try {
        const packageManager = guard.value;
        if (packageManager === null) unreachable();
        const [packageManagerThis, manifests] = packageManager;
        const nameStr = packageManagerThis.lockfile.str(name);
        const scope = packageManagerThis.options.scopeForPackageName(nameStr);
        const manifest = manifests.byNameHash(cacheCtx, scope, nameStr, nameHash, needsExt);
        if (manifest === null) {
          // The registry doesn't have the name. `runTasks` sent the dependency back here
          // after the 404.
          if (
            version.tag() === DependencyVersionTag.DistTag &&
            hasLinkableWorkspace(packageManagerThis, nameHash) &&
            networkTaskHasFailed(packageManagerThis, idForManifest(nameStr))
          ) {
            const id = rootWorkspacePackageId(packageManagerThis.lockfile, nameHash);
            if (id !== null) {
              const result = bindExisting(packageManagerThis, dependencyId, id, successFn);
              if (result instanceof ThrownInstallErrorError) return result;
              return result;
            }
          }
          // manifest might still be downloading. This feels unreliable.
          return null;
        }
        const peerRanges =
          installPeer && behaviorIsPeer(behavior) && !versionWasReplaced
            ? pinned(rangesOfEveryAsker(packageManagerThis, dependency, dependencyId))
            : pinned(new Records<NpmRange>());
        let versionResult: FindVersionResult;
        if (latestForTarget) {
          versionResult = manifest.findByDistTagWithFilter(
            letters("latest"),
            packageManagerThis.options.minimumReleaseAgeMs,
            packageManagerThis.options.minimumReleaseAgeExcludes,
          );
        } else {
          const shared = versionEveryPeerAccepts(packageManagerThis, manifest, peerRanges.all());
          if (shared !== null) {
            versionResult = shared;
          } else {
            if (installPeer && behaviorIsPeer(behavior)) {
              const id =
                installedPeerTarget(packageManagerThis, nameHash, version, dependencyId) ??
                installedVersionInAnyRange(packageManagerThis.lockfile, nameHash, dependencyId, peerRanges.all());
              if (id !== null) {
                const result = bindExisting(packageManagerThis, dependencyId, id, successFn);
                if (result instanceof ThrownInstallErrorError) return result;
                return result;
              }
            }
            versionResult = manifest.findForDependency(
              version,
              packageManagerThis.lockfile.buffers.stringBytes.bytes(),
              packageManagerThis.options.minimumReleaseAgeMs,
              packageManagerThis.options.minimumReleaseAgeExcludes,
            );
          }
        }
        let findResultOpt: FindResult | null;
        switch (versionResult.kind) {
          case FindVersionResultKind.Found:
            findResultOpt = versionResult.value;
            break;
          case FindVersionResultKind.FoundWithFilter: {
            const { result: result2, newestFiltered } = versionResult;
            if (logLevelIsVerbose(packageManagerThis.options.logLevel) && newestFiltered !== null) {
              const packageName = packageManagerThis.lockfile.str(name);
              const minAgeSeconds: number = (packageManagerThis.options.minimumReleaseAgeMs ?? 0) / MS_PER_S;
              const manifestBuf = manifest.stringBuf;
              const buf = packageManagerThis.lockfile.buffers.stringBytes.bytes();
              const x = version.value;
              let wanted: Display;
              if (x.kind === DependencyVersionValueKind.DistTag) {
                const distTag = x.value;
                wanted = new EscapeControlCharsBStrAsDisplay(lastingOf<Bytes>(1, stringSlice(distTag.tag, buf)));
              } else if (x.kind === DependencyVersionValueKind.Npm) {
                const npm = x.value;
                wanted = new GroupFormatterAsDisplay(boxed(npm.version.fmt(buf)));
              } else {
                unreachable();
              }
              const p = pinned(result2.version.fmt(manifestBuf));
              const newestFilteredP = pinned(newestFiltered.fmt(manifestBuf));
              const formatter = new Formatter();
              wanted.fmt(formatter);
              printTintedTo(
                Destination.Stderr,
                c =>
                  `${c.d}[minimum-release-age]${c.r} ${c.b}${asUtf8(packageName)}@${formatter.text}${c.r} selected ${c.green}${displayed(p)}${c.r} instead of ${c.yellow}${displayed(newestFilteredP)}${c.r} due to ${shownFloat64(minAgeSeconds, null)}-second filter\n`,
              );
            }
            findResultOpt = result2;
            break;
          }
          case FindVersionResultKind.Err: {
            const errType = versionResult.value;
            // No published version satisfies the range, so fall back to the installed
            // version that `installedPeerTarget` skipped.
            if (installPeer && behaviorIsPeer(behavior)) {
              const id = highestPeerCandidate(packageManagerThis.lockfile, nameHash, version);
              if (id !== null) {
                const existing = bindExisting(packageManagerThis, dependencyId, id, successFn);
                if (existing instanceof ThrownInstallErrorError) return existing;
                return existing;
              }
            }
            if (errType === FindVersionError.TooRecent || errType === FindVersionError.AllVersionsTooRecent) {
              // The gate is for new resolutions, not for pinned ones.
              const lockedVersion = lockedVersionInLockfile(packageManagerThis, nameHash, version);
              const locked = lockedVersion !== null ? manifest.findByVersion(lockedVersion[0]) : null;
              if (locked !== null) findResultOpt = locked;
              else return new ThrownInstallErrorError({ kind: ErrorKind.TooRecentVersion });
            } else {
              // Handle below with existing logic
              findResultOpt = null;
            }
            break;
          }
        }
        let findResult2: FindResult;
        if (findResultOpt !== null) {
          findResult2 = findResultOpt;
        } else {
          block: {
            // An unmet peer only warns.
            if (!behaviorIsPeer(behavior)) {
              const staleManifest = refetchStaleManifest(packageManagerThis, manifest.getName(), behaviorIsOptional(behavior));
              if (staleManifest instanceof ThrownInstallErrorError) return staleManifest;
              if (staleManifest) return null;
            }
            // A workspace is only used for a dist-tag if the registry can't satisfy it.
            if (version.tag() === DependencyVersionTag.DistTag) {
              const id = rootWorkspacePackageId(packageManagerThis.lockfile, nameHash);
              if (id !== null) {
                const existing = bindExisting(packageManagerThis, dependencyId, id, successFn);
                if (existing instanceof ThrownInstallErrorError) return existing;
                return existing;
              }
            }
            // A mirror that lags behind its own dist-tags, or a registry that serves none.
            if (
              latestForTarget ||
              holdsFor(
                version.value,
                it => it.kind === DependencyVersionValueKind.DistTag && isText(packageManagerThis.lockfile.str(it.value.tag), "latest"),
              )
            ) {
              const instead = findVersionResultUnwrap(
                manifest.findAnyVersion(
                  packageManagerThis.options.minimumReleaseAgeMs,
                  packageManagerThis.options.minimumReleaseAgeExcludes,
                ),
              );
              if (instead !== null) {
                warnLatestNamesNoVersion(packageManagerThis, manifest, instead);
                findResult2 = instead;
                break block;
              }
            }
            const tag = version.tag();
            if (tag === DependencyVersionTag.Npm) return new ThrownInstallErrorError({ kind: ErrorKind.NoMatchingVersion });
            if (tag === DependencyVersionTag.DistTag) return new ThrownInstallErrorError({ kind: ErrorKind.DistTagNotFound });
            unreachable();
          }
        }
        let findResult = findResult2;
        // `--latest` never moves a dependency below the version in bun.lock.
        if (latestForTarget) {
          const lockedVersion = lockedVersionInLockfile(packageManagerThis, nameHash, version);
          if (lockedVersion !== null) {
            const [locked, buf] = lockedVersion;
            if (findResult.version.order(locked, manifest.stringBuf, buf) === -1) {
              const kept = manifest.findByVersion(locked);
              if (kept !== null) findResult = kept;
            }
          }
        }
        // It also never moves a dependency on a dist-tag below the version that the tag points
        // to.
        if (latestForTarget && version.tag() === DependencyVersionTag.DistTag) {
          const tagged = findVersionResultUnwrap(
            manifest.findForDependency(
              version,
              packageManagerThis.lockfile.buffers.stringBytes.bytes(),
              packageManagerThis.options.minimumReleaseAgeMs,
              packageManagerThis.options.minimumReleaseAgeExcludes,
            ),
          );
          if (tagged !== null && tagged.isNewerThan(manifest, findResult.version, manifest.stringBuf)) findResult = tagged;
        }
        // Apply both rules to `catalog:` dependencies too. `--latest` has already replaced the
        // catalog entry with the `latest` tag, so compare against the original entry.
        const original = catalogEntryBeforeLatest(packageManagerThis, dependency);
        if (original !== null) {
          const { originalVersionStringBuf: lockedBuf, originalVersion: locked } = original;
          if (locked !== null && findResult.version.order(locked, manifest.stringBuf, lockedBuf) === -1) {
            const kept = manifest.findByVersion(locked);
            if (kept !== null) findResult = kept;
          }
          const tagged = findVersionResultUnwrap(
            manifest.findByDistTagWithFilter(
              trimLiteral(original.originalVersionLiteral),
              packageManagerThis.options.minimumReleaseAgeMs,
              packageManagerThis.options.minimumReleaseAgeExcludes,
            ),
          );
          if (tagged !== null && tagged.isNewerThan(manifest, findResult.version, manifest.stringBuf)) findResult = tagged;
        }
        const orPutResolvedPackageWithFindResult = getOrPutResolvedPackageWithFindResult(
          packageManagerThis,
          nameHash,
          name,
          dependency,
          version,
          latestForTarget,
          dependencyId,
          behavior,
          manifest,
          findResult,
          successFn,
        );
        if (orPutResolvedPackageWithFindResult instanceof ThrownInstallErrorError) return orPutResolvedPackageWithFindResult;
        return orPutResolvedPackageWithFindResult;
      } finally {
        guard.drop();
      }
    }
    case DependencyVersionValueKind.Folder: {
      const folder = x.value;
      let res: FolderResolution;
      block: {
        const folderPath = pinned(declaredPath(this_.lockfile, dependencyId, folder, versionWasReplaced));
        const escapes = binTargetEscapesPackageDir(folderPath.asSlice());
        // A rule of the root package.json wrote the path: read like a root `file:` row.
        const fromRootRule =
          versionWasReplaced && !behaviorIsBundled(behavior) && (!escapes || this_.lockfile.isTrustedFolderDependency(dependencyId));
        if (fromRootRule || this_.lockfile.isWorkspaceDependency(dependencyId)) {
          res = resolveProjectFolder(this_, version, folderPath.asSlice());
          break block;
        }
        const pathIsTopLevelRelative = this_.lockfile.isTrustedFolderDependency(dependencyId);
        // transitive folder dependencies do not have their dependencies resolved
        // Nothing installs a bundled one: the linkers and `bun patch` refuse its path.
        if (!behaviorIsBundled(behavior) && escapes && !pathIsTopLevelRelative) {
          res = { kind: FolderResolutionKind.Err, value: { kind: ErrorKind.MissingPackageJSON } };
          break block;
        }
        // One such path is one folder, so reuse the package another declarer loaded
        if (pathIsTopLevelRelative) {
          const existingId = this_.lockfile.getPackageId(
            nameHash,
            null,
            ResolutionType.init({ kind: TaggedValueKind.Folder, value: folder }),
          );
          if (existingId !== null) {
            res = { kind: FolderResolutionKind.PackageId, value: existingId };
            break block;
          }
        }
        let package_: Pinned<Package<u64>> = Package.default();
        // Copied out of `stringBytes`, which `append` may grow.
        const nameSlice = pinned(Buf.of(this_.lockfile.str(name)));
        const builder = pinned(this_.lockfile.stringBuilder());
        package_.name = builder.append<SemverStringString, typeof OfU642>(nameSlice.bytes(), OfU642);
        package_.nameHash = nameHash;
        package_.resolution.become(
          ResolutionType.init({
            kind: TaggedValueKind.Folder,
            value: builder.append<SemverStringString, typeof OfU642>(folderPath.asSlice(), OfU642),
          }),
        );
        package_.scripts = package_.scripts.withFilled(true);
        package_.meta.setHasInstallScript(false);
        package_ = resultUnwrapOrOom_PackagePackageU64AllocError(this_.lockfile.appendPackage(package_));
        res = { kind: FolderResolutionKind.NewPackageId, value: package_.meta.id };
        break block;
      }
      const folderPackage = resolvedFolderPackage(this_, res, dependencyId, successFn);
      if (folderPackage instanceof ThrownInstallErrorError) return folderPackage;
      return folderPackage;
    }
    case DependencyVersionValueKind.Workspace: {
      const workspace = x.value;
      if (!behaviorIsWorkspace(behavior) && !this_.lockfile.isWorkspaceDependency(dependencyId)) {
        const buf = this_.lockfile.buffers.stringBytes.bytes();
        if (!this_.lockfile.overrides.containsName(dependency.nameHash, stringSlice(dependency.name, buf), buf)) {
          const workspaceId = rootWorkspacePackageId(this_.lockfile, nameHash);
          if (workspaceId === null) return new ThrownInstallErrorError({ kind: ErrorKind.MissingPackageJSON });
          const existing = bindExisting(this_, dependencyId, workspaceId, successFn);
          if (existing instanceof ThrownInstallErrorError) return existing;
          return existing;
        }
      }
      const folder = pinned(workspaceFolder(this_.lockfile, dependencyId, nameHash, workspace, versionWasReplaced));
      const res = resolveProjectFolder(this_, version, folder.asSlice());
      const folderPackage = resolvedFolderPackage(this_, res, dependencyId, successFn);
      if (folderPackage instanceof ThrownInstallErrorError) return folderPackage;
      return folderPackage;
    }
    case DependencyVersionValueKind.Symlink: {
      const symlink = x.value;
      const path = pinned(declaredPath(this_.lockfile, dependencyId, symlink, versionWasReplaced));
      let base: GlobalOrRelative;
      if (isLinkPath(this_.lockfile.str(symlink))) {
        base = { kind: GlobalOrRelativeKind.Relative, value: DependencyVersionTag.Symlink };
      } else {
        const result = caught(() => tryGlobalLinkDir(this_), ThrownDirectoryError);
        if (result instanceof ThrownDirectoryError) {
          const why = result.error;
          exitOrLog(this_, why);
          return new ThrownInstallErrorError({ kind: ErrorKind.MissingPackageJSON });
        }
        base = { kind: GlobalOrRelativeKind.Global, value: globalLinkDirPath(this_) };
      }
      const res = getOrPut(base, version, path.asSlice(), this_);
      const folderPackage = resolvedFolderPackage(this_, res, dependencyId, successFn);
      if (folderPackage instanceof ThrownInstallErrorError) return folderPackage;
      return folderPackage;
    }
    default:
      return null;
  }
}

function resolvedFolderPackage(
  this_: PackageManager,
  res: FolderResolution,
  dependencyId: u32,
  successFn: (a: PackageManager, b: u32, c: u32) => void,
): Pinned<ResolvedPackageResult> | null | ThrownInstallErrorError {
  let packageId: u32;
  let isFirstTime: boolean;
  switch (res.kind) {
    case FolderResolutionKind.Err: {
      const err = res.value;
      return new ThrownInstallErrorError(err);
    }
    case FolderResolutionKind.PackageId:
      packageId = res.value;
      isFirstTime = false;
      break;
    case FolderResolutionKind.NewPackageId:
      packageId = res.value;
      isFirstTime = true;
      break;
  }
  successFn(this_, dependencyId, packageId);
  return new ResolvedPackageResult(
    new Package<u64>(
      this_.lockfile.packages.name.room[packageId],
      this_.lockfile.packages.nameHash.room[packageId],
      this_.lockfile.packages.resolution.room[packageId].copy(),
      this_.lockfile.packages.dependencies.room[packageId],
      this_.lockfile.packages.resolutions.room[packageId],
      this_.lockfile.packages.meta.room[packageId].copy(),
      this_.lockfile.packages.bin.room[packageId],
      this_.lockfile.packages.scripts.room[packageId],
    ).copy(),
    isFirstTime,
    null,
  );
}

/**
 * Reads the package.json of a `file:` or `workspace:` folder. `path` is absolute or relative to
 * the project.
 */
function resolveProjectFolder(this_: PackageManager, version: DependencyVersion, path: Bytes): FolderResolution {
  "use inline";
  return getOrPut({ kind: GlobalOrRelativeKind.Relative, value: version.tag() }, version, path, this_);
}

function workspaceFolder(
  lockfile: Lockfile,
  dependencyId: u32,
  nameHash: u64,
  path: SemverStringString,
  versionWasReplaced: boolean,
): GenericPath<Pinned<HeapBackend>> {
  const member = lockfile.workspacePaths.get_2(nameHash, ownHash3, ownEql2);
  if (member !== null) return GenericPath.fromU8(lockfile.str(member));
  return declaredPath(lockfile, dependencyId, path, versionWasReplaced);
}

/** Only what a local package declares was made relative to the project. The rest is as package.json spells it. */
function declaredPath(
  lockfile: Lockfile,
  dependencyId: u32,
  path: SemverStringString,
  versionWasReplaced: boolean,
): GenericPath<Pinned<HeapBackend>> {
  const lockfilePath = lockfile.str(path);
  const portable = fromPortable(lockfilePath);
  if (portable.kind === CowKind.Owned) {
    const converted = portable.value;
    if (versionWasReplaced || !lockfile.isDependencyOfLocalPackage(dependencyId)) return GenericPath.fromU8(converted.bytes());
  }
  return GenericPath.fromU8(lockfilePath);
}

/**
 * For `bun update <name>`: returns true if the dependency refers to a requested package, either by
 * its own name or through `npm:`.
 */
function namesUpdateRequest(this_: PackageManager, dependency: Pinned<Dependency>, nameHash: u64, name: SemverStringString): boolean {
  const buf = this_.lockfile.buffers.stringBytes.bytes();
  return (
    isUpdateRequest(this_, dependency.nameHash, stringSlice(dependency.name, buf)) ||
    (nameHash !== dependency.nameHash && isUpdateRequest(this_, nameHash, stringSlice(name, buf)))
  );
}

/**
 * Only applies to a dependency that keeps its declared specifier. If an override or a catalog
 * replaced it, it isn't moved here.
 */
function picksLatestTag(
  this_: PackageManager,
  dependency: Pinned<Dependency>,
  dependencyId: u32,
  nameHash: u64,
  name: SemverStringString,
  version: DependencyVersion,
  versionWasReplaced: boolean,
): boolean {
  if (
    !this_.toUpdate ||
    versionWasReplaced ||
    (this_.options.do_ & DO_UPDATE_TO_LATEST) !== DO_UPDATE_TO_LATEST ||
    !dependencyVersionTagIsNpm(version.tag())
  )
    return false;
  return (
    (this_.updateRequests.length === 0 || namesUpdateRequest(this_, dependency, nameHash, name)) &&
    updateTargetDeclares(this_, dependencyId)
  );
}

/**
 * The targets are the workspaces that `-r` or `--filter` select, or else the workspace that the
 * command runs in.
 */
function updateTargetDeclares(this_: PackageManager, dependencyId: u32): boolean {
  const lockfile = this_.lockfile;
  const updateTargetWorkspaces = this_.updateTargetWorkspaces;
  if (updateTargetWorkspaces !== null) return lockfile.isDependencyOfWorkspaceIn(updateTargetWorkspaces, dependencyId);
  const inMember = this_.workspaceNameHash !== null;
  const id2 = this_.rootPackageId.id;
  let id: u32;
  if (id2 !== null && (id2 !== 0 || !inMember)) {
    id = id2;
  } else {
    const lockfileId = lockfile.getWorkspacePackageId(this_.workspaceNameHash);
    if (lockfileId === 0 && inMember) return false;
    this_.rootPackageId.id = lockfileId;
    id = lockfileId;
  }
  const all = multiArrayListItemsDependencies(lockfile.packages);
  return id < all.length && all[id].contains(dependencyId);
}

/**
 * Returns what a `catalog:` dependency's catalog entry looked like before `bun update --latest`
 * replaced it with the `latest` tag: its original text and the version in bun.lock. Returns `null`
 * for any other dependency.
 */
function catalogEntryBeforeLatest(this_: PackageManager, dependency: Pinned<Dependency>): Pinned<PackageUpdateInfo> | null {
  const x = dependency.version.value;
  if (x.kind !== DependencyVersionValueKind.Catalog) return null;
  const catalog = x.value;
  if (!steersCatalogsToLatest(this_)) return null;
  const buf = this_.lockfile.buffers.stringBytes.bytes();
  const catalogName = stringSlice(catalog, buf);
  const key = pinned(PackageUpdateInfo.catalogRowKey(stringSlice(dependency.name, buf), catalogName));
  return this_.updatingPackages.get(key.bytes());
}

/**
 * Returns the version from the loaded lockfile that the dependency's range accepts.
 * `packageIndex` lists the highest version first.
 */
function lockedVersionInLockfile(this_: PackageManager, nameHash: u64, version: DependencyVersion): [VersionType<u64>, Bytes] | null {
  const lockfile = this_.lockfile;
  const inLockfile = (id: u32): boolean => id < lockfile.loadedPackageCount;
  const id = lockfile.packageSatisfying(nameHash, version, inLockfile);
  if (id === null) return null;
  const res = multiArrayListItemsResolution(lockfile.packages)[id];
  return res.tag === TAG_Npm ? [res.npm().version, lockfile.buffers.stringBytes.bytes()] : null;
}

/**
 * Picks an installed package for a peer dependency, going by its own range. Returns `null` if the
 * registry should decide.
 */
function installedPeerTarget(this_: PackageManager, nameHash: u64, version: DependencyVersion, row: u32): u32 | null {
  const lockfile = this_.lockfile;
  const id = lockfile.packageSatisfying(nameHash, version, given => true);
  if (id !== null) return id;
  // An override chose this peer's version, so no other version stands in for it.
  if (lockfile.isOverriddenDependency(row)) return null;
  const provided = peerProvidedFromAbove(lockfile, nameHash, row);
  if (provided === null) return null;
  return !wouldReviveLeftover(lockfile, row, provided) ? provided : null;
}

/** Returns the highest installed version that satisfies `version` and every range in `ranges`. */
function installedVersionInRanges(lockfile: Lockfile, nameHash: u64, version: DependencyVersion, ranges: Lasting<NpmRange[]>): u32 | null {
  const buf = lockfile.buffers.stringBytes.bytes();
  const resolutions = multiArrayListItemsResolution(lockfile.packages);
  return lockfile.packageSatisfying(nameHash, version, id => {
    const resolution = resolutions[id];
    return resolution.tag === TAG_Npm && ranges.every(x => x.npm.version.satisfies(resolution.npm().version, buf, buf));
  });
}

/** Returns true if two of the ranges have no version in common. */
function hasDisjointRanges(lockfile: Lockfile, ranges: Lasting<NpmRange[]>): boolean {
  const buf = lockfile.buffers.stringBytes.bytes();
  return anyFrom(0, ranges.length, i => {
    const a = ranges[i];
    const from = i + 1;
    return anyFrom(from, ranges.length, i2 => !a.npm.version.intersects(buf, ranges[i2].npm.version, buf));
  });
}

/**
 * No version satisfies every range in `ranges`, and no installed version satisfies `row`. Returns
 * the highest installed version that satisfies one of the other ranges.
 *
 * pnpm installs nothing in this case. A second version would often end up at the top of a hoisted
 * `node_modules`, where it splits packages that have to share one copy, like `type-graphql` and its
 * helpers with `graphql`. So `row` shares the copy that's already used as a peer, out of range.
 */
function installedVersionInAnyRange(lockfile: Lockfile, nameHash: u64, row: u32, ranges: Lasting<NpmRange[]>): u32 | null {
  const buf = lockfile.buffers.stringBytes.bytes();
  const resolutions = multiArrayListItemsResolution(lockfile.packages);
  const found =
    lockfile.packagesNamed(nameHash).find(item => {
      const resolution = resolutions[item];
      return (
        resolution.tag === TAG_Npm &&
        ranges.some(x => x.npm.version.satisfies(resolution.npm().version, buf, buf)) &&
        !wouldReviveLeftover(lockfile, row, item)
      );
    }) ?? null;
  return found;
}

/**
 * Returns the package that `row`'s owner, or the nearest package above it, loads under this name. As
 * in pnpm, the peer uses that package even if its version is out of range:
 * - Every library under a workspace that depends on `react@17` uses `react@17`.
 * - A library uses the same copy as the UI kit that depends on it, if both have the peer dependency.
 *
 * Returns `null` if nothing above the owner has a dependency or a peer dependency on this name.
 */
function peerProvidedFromAbove(lockfile: Lockfile, nameHash: u64, row: u32): u32 | null {
  const deps = lockfile.buffers.dependencies.all();
  const resolutions = lockfile.buffers.resolutions.all();
  const lists = multiArrayListItemsDependencies(lockfile.packages);
  const names = multiArrayListItemsNameHash(lockfile.packages);
  const owner = lockfile.getParentPkgOfDependency(row);
  if (owner === null) return null;
  const from = lists[owner].off;
  const end = lists[owner].end();
  let found: u32 | null = null;
  for (let item = from; item < end; item++) {
    if (!(
      deps[item].nameHash === nameHash &&
      behaviorIsPeer(deps[item].behavior) === false &&
      !behaviorIsOptionalPeer(deps[item].behavior)
    ))
      continue;
    const resolution = resolutions[item];
    if (resolution < names.length && names[resolution] === nameHash) {
      found = resolution;
      break;
    }
  }
  const own = found;
  if (own !== null) return own;
  // A project's own peer dependency is resolved like one of its regular dependencies.
  const packages = multiArrayListItemsResolution(lockfile.packages);
  const seen = resultUnwrapOrOom<Pinned<DynamicBitSet>>(DynamicBitSet.initEmpty(lists.length));
  let level = resultUnwrapOrOom<Pinned<DynamicBitSet>>(DynamicBitSet.initEmpty(lists.length));
  seen.set(owner);
  level.set(owner);
  for (;;) {
    const above = resultUnwrapOrOom<Pinned<DynamicBitSet>>(DynamicBitSet.initEmpty(lists.length));
    let anyAbove: boolean = false;
    // As in pnpm, a package that's only installed for a peer dependency belongs to the project.
    // The packages that have that peer dependency provide nothing to it, but the packages
    // above them do.
    const all: Lasting<boolean[]> = [false, true];
    for (const followsPeers of all) {
      for (let parent = 0; parent < lists.length; parent++) {
        const list = lists[parent];
        if (seen.isSet(parent)) continue;
        const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([list.off, list.end()]);
        const refFrom = ref.value[0];
        const end = ref.value[1];
        let holds: boolean = false;
        for (let item = refFrom; item < end; item++) {
          const holds2 =
            followsPeers ||
            !behaviorIsPeer(deps[item].behavior) ||
            holdsFor(packages[parent].tag, tag => tag === TAG_Root || tag === TAG_Workspace);
          if (holds2 && level.isSetAllowOutOfBound(resolutions[item], false)) {
            holds = true;
            break;
          }
        }
        if (!holds) continue;
        // A package provides itself to everything below it. A project doesn't: a plugin in
        // the repository of its host gets the published host.
        if (names[parent] === nameHash) {
          const tag = packages[parent].tag;
          if (!(tag === TAG_Root || tag === TAG_Workspace)) return parent >>> 0;
        }
        if (!followsPeers) {
          const fromOff = lists[parent].off;
          const end = lists[parent].end();
          let found: u32 | null = null;
          for (let item = fromOff; item < end; item++) {
            if (!(
              deps[item].nameHash === nameHash &&
              behaviorIsPeer(deps[item].behavior) === false &&
              !behaviorIsOptionalPeer(deps[item].behavior)
            ))
              continue;
            const resolution = resolutions[item];
            if (resolution < names.length && names[resolution] === nameHash) {
              found = resolution;
              break;
            }
          }
          const result = found;
          let provided: u32 | null;
          if (result !== null) {
            provided = result;
          } else {
            const fromOff = lists[parent].off;
            const end = lists[parent].end();
            let found: u32 | null = null;
            for (let item = fromOff; item < end; item++) {
              if (!(
                deps[item].nameHash === nameHash &&
                behaviorIsPeer(deps[item].behavior) === true &&
                !behaviorIsOptionalPeer(deps[item].behavior)
              ))
                continue;
              const resolution = resolutions[item];
              if (resolution < names.length && names[resolution] === nameHash) {
                found = resolution;
                break;
              }
            }
            provided = found;
          }
          if (provided !== null) return provided;
        }
        seen.set(parent);
        above.set(parent);
        anyAbove = true;
      }
      if (anyAbove) break;
    }
    if (!anyAbove) return null;
    level = above;
  }
}

/**
 * Returns true if a `file:`, `link:`, tarball or git dependency provides the peer. The tree
 * builder then binds the peer to the nearest copy.
 */
function isPeerProvidedLocally(this_: PackageManager, peer: Pinned<Dependency>, row: u32): boolean {
  const lockfile = this_.lockfile;
  // Every dependency group of the declaring package counts (`Features.main()`), because bun.lock
  // records them all, whatever this install omits.
  const result = peerAskers(this_, peer.nameHash).find(item => item[1] === row) ?? null;
  const owner = result !== null ? result[2] : lockfile.getParentPkgOfDependency(row);
  if (owner !== null) {
    const features = Features.main();
    const deps = lockfile.buffers.dependencies.all();
    const resolutions = lockfile.buffers.resolutions.all();
    const packages = multiArrayListItemsResolution(lockfile.packages);
    const dependencies = multiArrayListItemsDependencies(lockfile.packages);
    const list = owner < dependencies.length ? dependencies[owner] : null;
    const [from, end]: [usize, usize] = list !== null ? [list.off, list.end()] : [0, 0];
    let holds: boolean = false;
    for (let item = from; item < end; item++) {
      if (!(!behaviorIsPeer(deps[item].behavior) && behaviorIsEnabled(deps[item].behavior, features))) continue;
      const at = resolutions[item];
      const holds2 =
        at < packages.length &&
        holdsFor(packages[at], package_ => !(package_.tag === TAG_Npm || package_.tag === TAG_Workspace || package_.tag === TAG_Root));
      if (!holds2) continue;
      if (deps[item].nameHash === peer.nameHash) {
        holds = true;
        break;
      }
    }
    if (holds) return true;
  }
  const nameHash = peer.nameHash;
  return this_.localInRoot.all().includes(nameHash);
}

/**
 * Fills `peerAskers` with the required peer dependencies that no package provides in at least one
 * place, of every package that is in the tree without counting peers. Resolving peers does not
 * change that list, because all of those packages are resolved before the first peer is. Also
 * fills `localInRoot` and `aliasRows`, which are final by then for the same reason.
 */
function indexPeerAskers(this_: PackageManager): void {
  if (this_.peerAskers !== null) return;
  const lockfile = this_.lockfile;
  const features = this_.options.localPackageFeatures;
  const deps = lockfile.buffers.dependencies.all();
  const resolutions = lockfile.buffers.resolutions.all();
  const packages = multiArrayListItemsResolution(lockfile.packages);
  const all = multiArrayListItemsDependencies(lockfile.packages);
  const list: ExternalSlice<Pinned<Dependency>> | null = 0 < all.length ? all[0] : null;
  const [from, end]: [usize, usize] = list !== null ? [list.off, list.end()] : [0, 0];
  const vec = pinned(new Vec<u64>());
  for (let item = from; item < end; item++) {
    if (!(!behaviorIsPeer(deps[item].behavior) && behaviorIsEnabled(deps[item].behavior, features))) continue;
    const at = resolutions[item];
    const holds =
      at < packages.length &&
      holdsFor(packages[at], package_ => !(package_.tag === TAG_Npm || package_.tag === TAG_Workspace || package_.tag === TAG_Root));
    if (!holds) continue;
    vec.push(deps[item].nameHash);
  }
  this_.localInRoot.become(vec);
  const lockfileDeps = lockfile.buffers.dependencies.all();
  const lockfileResolutions = lockfile.buffers.resolutions.all();
  const base = Options.all(0);
  const known = pinned(
    lockfileReachablePackages(
      lockfile,
      lockfile.buffers.resolutions.all(),
      new Options(base.root, base.dev, base.optional, /* peer */ false, /* optionalPeer */ false, base.bundled, base.platform),
    ),
  );
  const askers = pinned(new Vec<[u64, u32, u32, boolean]>());
  const aliases = pinned(new Vec<[u64, u32, u32]>());
  const dependencies = multiArrayListItemsDependencies(lockfile.packages);
  for (let owner = 0; owner < dependencies.length; owner++) {
    const list = dependencies[owner];
    const fromOff = list.off;
    const end = list.end();
    for (let id = fromOff; id < end; id++) {
      if (!known.isSet(owner)) continue;
      const dep = lockfileDeps[id];
      if (behaviorIsPeer(dep.behavior)) {
        if (!behaviorIsOptionalPeer(dep.behavior)) askers.push([dep.nameHash, id, owner >>> 0, false]);
      } else if (dep.version.isNpmAlias() && lockfileResolutions[id] !== invalid_package_id) {
        aliases.push([dep.nameHash, owner >>> 0, lockfileResolutions[id]]);
      }
    }
  }
  sortVecBy(askers, (a, b) => {
    return orderOf(a[0], b[0]);
  });
  // As in pnpm, only the packages that nobody provides the peer for have to agree on a version.
  // A package that has a provider in one place and none in another uses the provider's version,
  // but the others still have to agree with its range, because they can be loaded together.
  // A project's own peer dependency is resolved like one of its regular dependencies.
  const packages2 = multiArrayListItemsResolution(lockfile.packages);
  const unprovided = pinned(new Vec<[u64, u32, u32, boolean]>());
  for (const named of chunkByList(askers.all(), (a, b) => a[0] === b[0])) {
    if (named.length <= 1) continue;
    const nameHash = named[0][0];
    const nowhere = pinned(packagesWithoutPeerProvider(lockfile, lockfileResolutions, nameHash));
    const somewhere = pinned(packagesReachedWithoutPeerProvider(lockfile, lockfileResolutions, nameHash));
    for (const item of named) {
      const owner = item[2];
      if (!(packages2[owner].tag === TAG_Npm && somewhere.isSet(owner))) continue;
      const owner2 = item[2];
      unprovided.push([item[0], item[1], owner2, nowhere.isSet(owner2)]);
    }
  }
  this_.peerAskers = unprovided;
  this_.aliasRows.become(aliases);
}

/**
 * If every package that depends on the peer's declaring package installs an `npm:` alias under the
 * peer's name, those aliases provide the peer, and this returns the package they resolve to. An
 * alias that some other package declares does not count.
 */
function aliasOfEveryDependent(this_: PackageManager, peer: Pinned<Dependency>, range: DependencyVersion, row: u32): u32 | null {
  const all = this_.aliasRows.all();
  if ((all.find(item => item[0] === peer.nameHash) ?? null) === null) return null;
  const lockfile = this_.lockfile;
  const deps = lockfile.buffers.dependencies.all();
  const resolutions = lockfile.buffers.resolutions.all();
  const package_ = lockfile.getParentPkgOfDependency(row);
  if (package_ === null) return null;
  let target: u32 | null = null as u32 | null;
  const dependencies = multiArrayListItemsDependencies(lockfile.packages);
  for (let dependent = 0; dependent < dependencies.length; dependent++) {
    const list = dependencies[dependent];
    const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([list.off, list.end()]);
    const from = ref.value[0];
    const end = ref.value[1];
    if (anyFrom(from, end, i => resolutions[i] === package_ && !behaviorIsPeer(deps[i].behavior))) {
      let alias: [u64, u32, u32] | null = null;
      for (const item of all) {
        if (item[0] !== peer.nameHash) continue;
        if (item[1] === dependent >>> 0) {
          alias = item;
          break;
        }
      }
      if (alias === null) return null;
      target = target ?? alias[2];
    }
  }
  if (target === null) return null;
  const buf = lockfile.buffers.stringBytes.bytes();
  const resolution = multiArrayListItemsResolution(lockfile.packages)[target];
  let holds = resolution.tag === TAG_Npm;
  if (holds) {
    const npm = range.tryNpm();
    if (npm === null) return null;
    holds = npm.version.satisfies(resolution.npm().version, buf, buf);
  }
  return holds ? target : null;
}

/**
 * Returns the entries of `peerAskers` for `nameHash`, in the order of the packages that declare
 * them.
 */
function peerAskers(this_: PackageManager, nameHash: u64): Lasting<[u64, u32, u32, boolean][]> {
  const peerAskers2 = this_.peerAskers;
  const askers: Lasting<[u64, u32, u32, boolean][]> = peerAskers2 !== null ? peerAskers2.all() : [];
  const start = partitionPoint(askers, 0, askers.length, asker => asker[0] < nameHash);
  const count = partitionPoint(askers, start, askers.length, asker => asker[0] === nameHash);
  return subarray(askers, start, start + count);
}

/**
 * Returns the distinct ranges of the packages that have to agree with `row` on a version of this
 * peer dependency. Returns an empty list if the range of `row` alone should decide.
 */
function rangesOfEveryAsker(this_: PackageManager, peer: Pinned<Dependency>, row: u32): Records<NpmRange> {
  const lockfile = this_.lockfile;
  const buf = lockfile.buffers.stringBytes.bytes();
  const deps = lockfile.buffers.dependencies.all();
  const ranges = pinned(new Records<NpmRange>());
  let rowCounts: boolean = false;
  const all = peerAskers(this_, peer.nameHash);
  for (const [, id, , hasNoProvider] of all) {
    const dep = deps[id];
    const range = effectiveNpmRange(lockfile, id, dep);
    if (range === null) continue;
    if (range.npm.isAlias) continue;
    rowCounts ||= id === row && hasNoProvider;
    if (!ranges.all().some(x => stringEql(x.literal, range.literal, buf, buf))) ranges.push(range);
  }
  if (!rowCounts || ranges.length < 2) ranges.length = 0;
  return ranges.moved();
}

/**
 * Returns the newest version that satisfies every range in `ranges`, which come from
 * `rangesOfEveryAsker`.
 */
function versionEveryPeerAccepts(
  this_: PackageManager,
  manifest: Pinned<PackageManifest>,
  ranges: Lasting<NpmRange[]>,
): FindVersionResult | null {
  const buf = this_.lockfile.buffers.stringBytes.bytes();
  let best: [VersionType<u64>, FindVersionResult] | null = null;
  for (const range of ranges) {
    const found = manifest.findForRange(
      stringSlice(range.literal, buf),
      range.npm.version,
      buf,
      this_.options.minimumReleaseAgeMs,
      this_.options.minimumReleaseAgeExcludes,
    );
    if (!(found.kind === FindVersionResultKind.Found || found.kind === FindVersionResultKind.FoundWithFilter)) continue;
    let version: VersionType<u64>;
    version = (
      found.kind === FindVersionResultKind.Found
        ? found.value
        : found.kind === FindVersionResultKind.FoundWithFilter
          ? found.result
          : unreachable()
    ).version;
    const versions = manifest.stringBuf;
    if (ranges.every(x => x.npm.version.satisfies(version, buf, versions))) {
      if (!(best !== null && version.order(best[0], versions, versions) !== 1)) best = [version, found];
    }
  }
  return best !== null ? best[1] : null;
}

/** `packageIndex` lists the highest version first. */
function highestPeerCandidate(lockfile: Lockfile, nameHash: u64, version: DependencyVersion): u32 | null {
  const all = lockfile.packagesNamed(nameHash);
  if (all.length === 0) return null;
  const highest = all[0];
  const resolutionTypes = multiArrayListItemsResolution(lockfile.packages);
  if (highest >= resolutionTypes.length) return null;
  const resolution = resolutionTypes[highest];
  const tag = version.tag();
  const sameKind =
    (resolution.tag === TAG_Npm && tag === DependencyVersionTag.Npm) ||
    (resolution.tag === TAG_Git && tag === DependencyVersionTag.Git) ||
    (resolution.tag === TAG_Github && tag === DependencyVersionTag.Github);
  return sameKind ? highest : null;
}

/**
 * Returns true if only the peer dependencies of non-root packages resolve to `packageId`, which
 * is usually left over from this dependency's own earlier install. For a peer that a dependency
 * declares, the check is stricter: no dependency at all resolves to the package, which happens
 * when a changed override has unbound all of them.
 */
function wouldReviveLeftover(lockfile: Lockfile, row: u32, packageId: u32): boolean {
  if (packageId >= lockfile.loadedPackageCount) return false;
  const anyHolder = !lockfile.isWorkspaceDependency(row);
  const deps = lockfile.buffers.dependencies.all();
  const resolutions = lockfile.buffers.resolutions.all();
  const all = multiArrayListItemsDependencies(lockfile.packages);
  return !anyFrom(0, all.length, i => {
    const list = all[i];
    const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([list.off, list.end()]);
    const from = ref.value[0];
    const end = ref.value[1];
    return anyFrom(from, end, i2 => resolutions[i2] === packageId && (anyHolder || i === 0 || !behaviorIsPeer(deps[i2].behavior)));
  });
}

/**
 * Returns false if every dependency on the package is optional. The root's dependency on a
 * workspace doesn't count.
 */
export function isPackageRequired(self: PackageManager, dependencyId: u32, packageId: u32): boolean {
  const lockfile = self.lockfile;
  const dependencies = lockfile.buffers.dependencies.all();
  const resolutions = lockfile.buffers.resolutions.all();
  if ((dependencies[dependencyId].behavior & BEHAVIOR_OPTIONAL) !== BEHAVIOR_OPTIONAL) return true;
  const features = self.options.localPackageFeatures;
  const linked = pinned(lockfileReachablePackages(lockfile, resolutions, Options.install(self)));
  // A peer needs the copy that the tree gives it, unless the name is also in
  // `optionalDependencies`.
  const count = Math.min(resolutions.length, dependencies.length);
  const names = pinned(new Vec<u64>());
  for (let i = 0; i < count; i++) {
    const resolution = resolutions[i];
    const dependency = dependencies[i];
    if (resolution !== packageId) continue;
    names.push(dependency.nameHash);
  }
  let served: Pinned<Vec<[u32, u32]>> | null = null;
  const externalSlices = multiArrayListItemsDependencies(lockfile.packages);
  let found: boolean = false;
  for (let item = 0; item < externalSlices.length; item++) {
    const slice = externalSlices[item];
    if (!!linked.isSet(item)) {
      const from = slice.off;
      const to = slice.end();
      const [from2, end]: [usize, usize] = [from, to];
      let holds: boolean = false;
      for (let item = from2; item < end; item++) {
        const behavior = dependencies[item].behavior;
        let holds2: boolean;
        if (
          (dependencies[item].behavior & BEHAVIOR_OPTIONAL) === BEHAVIOR_OPTIONAL ||
          behaviorIsWorkspace(behavior) ||
          !behaviorIsPlaced(behavior, features)
        ) {
          holds2 = false;
        } else if (!behaviorIsPeer(behavior)) {
          holds2 = resolutions[item] === packageId;
        } else {
          const nameHash = dependencies[item].nameHash;
          holds2 = names.all().includes(nameHash);
          if (holds2) {
            const [from2, end]: [usize, usize] = [from, to];
            holds2 = !anyFrom(
              from2,
              end,
              i => dependencies[i].nameHash === nameHash && (dependencies[i].behavior & BEHAVIOR_OPTIONAL) !== 0,
            );
          }
          if (holds2) {
            if (served === null) served = lockfileTreeServedPeers(lockfile);
            const x = item >>> 0;
            holds2 = served.all().some(other => other[0] === x && other[1] === packageId);
          }
        }
        if (holds2) {
          holds = true;
          break;
        }
      }
      if (holds) {
        found = true;
        break;
      }
    }
  }
  return found;
}

/** Removes the messages that were logged since `mark` from the log and returns them. */
function takeLogSince(self: PackageManager, mark: usize): Vec<Msg> {
  "use cold";
  const log = logMut(self);
  const start = Math.min(mark, log.msgs.length);
  const msgs = pinned(vecOf(log.msgs.drainFrom(start).slice()));
  for (const msg of msgs.all()) {
    const kind = msg.kind;
    if (kind === Kind0.Err) log.errors = (log.errors - 1) >>> 0;
    else if (kind === Kind0.Warn) log.warnings = (log.warnings - 1) >>> 0;
  }
  return msgs.moved();
}

/**
 * Turns the copies of `msgs` that `logCopies` logged as warnings into errors, so that the
 * failure is printed once. Returns false if the log no longer has them.
 */
function raiseCopiesToErrors(self: PackageManager, msgs: Lasting<Msg[]>): boolean {
  "use cold";
  const log = logMut(self);
  let raised: boolean = false;
  for (const logged of log.msgs.all()) {
    if (logged.kind === Kind0.Warn && msgs.some(x => isSame(cowDeref_U8s(x.data.text), cowDeref_U8s(logged.data.text)))) {
      logged.kind = Kind0.Err;
      log.warnings = (log.warnings - 1) >>> 0;
      log.errors = (log.errors + 1) >>> 0;
      raised = true;
    }
  }
  return raised;
}

/** Logs copies of `msgs`, all as errors or all as warnings. */
function logCopies(self: PackageManager, msgs: Lasting<Msg[]>, kind: Kind0): void {
  "use cold";
  const log = logMut(self);
  for (const msg of msgs) {
    if (kind === Kind0.Err) log.errors = (log.errors + 1) >>> 0;
    else if (kind === Kind0.Warn) log.warnings = (log.warnings + 1) >>> 0;
    const msg2 = msg.clone();
    msg2.kind = kind;
    log.msgs.push(msg2);
  }
}

/**
 * The manifest has no version for `row`. Keeps what was logged about that since `mark` out of
 * the log until `logHeld` knows whether `row` is still in the tree.
 */
function holdLogSince(self: PackageManager, mark: usize, row: u32): void {
  "use cold";
  // Dedupe never drops what a package.json of the project asks for.
  if (self.heldMessages === null || self.lockfile.isWorkspaceDependency(row)) return;
  const msgs = pinned(takeLogSince(self, mark));
  const held = self.heldMessages;
  if (held !== null && msgs.length !== 0) held.push([{ kind: HeldAboutKind.Row, value: row }, msgs]);
}

/**
 * A manifest request ended without a manifest, and what was logged since `mark` says why.
 * Moves that out of the log, to be reported by the first dependency that needs the manifest.
 */
export function keepManifestFailure(self: PackageManager, taskId: Id, mark: usize, failure: Pinned<ManifestFailure>): void {
  "use cold";
  failure.msgs.become(takeLogSince(self, mark));
  self.manifestFailures.insert(taskId, failure);
  self.lookAhead.waiting.remove(taskId);
}

/**
 * Logs the held messages. It runs after dedupe, and an error only fails the install if a
 * dependency that is still in the tree needs the missing package or version.
 */
export function logHeld(self: PackageManager): void {
  "use cold";
  const old = self.heldMessages;
  self.heldMessages = null;
  const held = old ?? pinned(new Vec<[HeldAbout, Pinned<Vec<Msg>>]>());
  if (held.length === 0) return;
  const lockfile = self.lockfile;
  const options = Options.all(0);
  const tree = pinned(lockfileReachablePackages(lockfile, lockfile.buffers.resolutions.all(), options));
  const log = logMut(self);
  const heldAbouts = held.all();
  for (const [about, msgs] of heldAbouts) {
    let isNeeded: boolean;
    switch (about.kind) {
      case HeldAboutKind.Row: {
        const row = about.value;
        // A dependency of the project needed the manifest later on and logged the error.
        const parentPkgOfDependency = lockfile.getParentPkgOfDependency(row);
        isNeeded = parentPkgOfDependency === null || tree.isSet(parentPkgOfDependency);
        break;
      }
      case HeldAboutKind.Task: {
        const id = about.value;
        const manifestFailure = self.manifestFailures.get(id, identityContextCtxHash_Id, identityContextCtxEql_Id);
        if (manifestFailure !== null && manifestFailure.reported === FailureReport.Errored) continue;
        const aboutId = about.value;
        const waiters = self.taskQueue.get(aboutId, autoHashContextCtxHash_Id, autoHashContextCtxEql_Id);
        if (waiters !== null && waiters.length !== 0) {
          const found = waiters.all().some(item => {
            if (!(item.kind === TaskCallbackContextKind.Dependency || item.kind === TaskCallbackContextKind.RootDependency)) return true;
            const row = item.value;
            const parentPkgOfDependency = lockfile.getParentPkgOfDependency(row);
            return (
              (parentPkgOfDependency === null || tree.isSet(parentPkgOfDependency)) &&
              behaviorIsRequired(lockfile.buffers.dependencies.room[row].behavior)
            );
          });
          isNeeded = found;
        } else {
          isNeeded = true;
        }
        break;
      }
    }
    for (const msg of msgs.all()) {
      // It is still printed, as a warning, because the missing package may have changed
      // how other dependencies were resolved.
      if (msg.kind === Kind0.Err && !isNeeded) msg.kind = Kind0.Warn as Kind0;
      const kind = msg.kind;
      if (kind === Kind0.Err) log.errors = (log.errors + 1) >>> 0;
      else if (kind === Kind0.Warn) log.warnings = (log.warnings + 1) >>> 0;
      log.msgs.push(msg);
    }
  }
}

/**
 * Reports the `Summary.offlineMisses` that the install can't continue without, and returns
 * how many there are.
 */
export function reportOfflineMisses(self: PackageManager, misses: Pinned<OfflineMisses>, roots: Lasting<u32[]>, isolated: boolean): u32 {
  "use cold";
  if (misses.missing.length === 0) return 0;
  const lockfile = self.lockfile;
  const missing = pinned(DynamicBitSet.initEmpty(lockfile.packages.len));
  for (const packageId of misses.missing.all()) missing.set(packageId);
  // A package with an installed copy isn't skipped, because that copy needs its dependencies.
  const leftOut = pinned(missing.clone());
  for (const packageId of misses.inPlace.all()) leftOut.unset(packageId);
  // A peer needs the copy that the linker gives it. The copies it gets in other places count
  // as needed too.
  const resolutions = pinned(lockfile.buffers.resolutions.clone());
  const all = resolutions.all();
  const dependencys = lockfile.buffers.dependencies.all();
  const count = Math.min(all.length, dependencys.length);
  for (let i = 0; i < count; i++) {
    const dependency = dependencys[i];
    if (behaviorIsPeer(dependency.behavior)) all[i] = invalid_package_id;
  }
  const roots2 = pinned(vecCopied(roots));
  const served = isolated ? pinned(installIsolatedInstallServedPeers(self, lockfile)) : pinned(lockfileTreeServedPeers(lockfile));
  const servedAll = served.all();
  for (const [dependencyId, packageId] of servedAll) {
    if (resolutions.room[dependencyId] === invalid_package_id) resolutions.room[dependencyId] = packageId;
    else roots2.push(packageId);
  }
  const required = pinned(requiredWithout(lockfile, resolutions.all(), roots2.all(), Options.install(self), leftOut));
  let reported: u32 = 0;
  for (const packageId of misses.missing.all()) {
    // Report each package once.
    if (!missing.isSet(packageId) || !required.isSet(packageId)) continue;
    missing.unset(packageId);
    reported = (reported + 1) >>> 0;
    const name = lockfile.str(multiArrayListItemsName(lockfile.packages)[packageId]);
    const mut = logMut(self);
    mut.addErrorFmt<Pinned<Source> | null>(
      null,
      LOC_EMPTY,
      `--offline: "${formatted(f => escapeControlCharsFmt_RedactedBStr(forTerminal<Bytes>(name), f))}" is not in the cache`,
    );
  }
  return reported;
}

/**
 * `served` lists the peer dependencies in the layout that a linker wrote, each with the copy
 * that its dependent loads.
 */
export function warnIncorrectPeers(self: PackageManager, served: Lasting<[u32, u32][]>): void {
  "use cold";
  const lockfile = self.lockfile;
  const buf = lockfile.buffers.stringBytes.bytes();
  const names = multiArrayListItemsName(lockfile.packages);
  const resolutions = multiArrayListItemsResolution(lockfile.packages);
  for (const [row, copy_] of served) {
    const peer = lockfile.buffers.dependencies.room[row];
    if (behaviorIsOptionalPeer(peer.behavior)) continue;
    const range = effectiveNpmRange(lockfile, row, peer);
    const version = lockfile.packageVersion(copy_);
    if (!(range !== null && version !== null)) continue;
    if (range.npm.version.satisfies(version, buf, buf)) continue;
    const dependent = lockfile.getParentPkgOfDependency(row);
    if (dependent === null) continue;
    const dependentResolution = forTerminal(resolutions[dependent].fmt(buf, PathSep.Posix));
    // The root's resolution prints as nothing.
    const mut = logMut(self);
    const formatter = new Formatter();
    stringFmt(names[copy_], buf).fmt(formatter);
    const formatter2 = new Formatter();
    escapeControlCharsFmt(forTerminal(resolutions[copy_].fmt(buf, PathSep.Posix)), formatter2, redactedFmt);
    const formatter3 = new Formatter();
    stringFmt(names[dependent], buf).fmt(formatter3);
    const formatter4 = new Formatter();
    (dependent === 0
      ? new StrAsDisplay(lastingOf(1, "root"))
      : new EscapeControlCharsRedactedResolutionFormatterU64AsDisplay(boxed(dependentResolution))
    ).fmt(formatter4);
    mut.addWarningFmt(
      null,
      LOC_EMPTY,
      `incorrect peer dependency "${formatter.text}@${formatter2.text}": "${formatter3.text}@${formatter4.text}" requires "${displayed(stringFmt(peer.name, buf))}@${formatted(f => escapeControlCharsFmt_BStr(stringSlice(range.literal, buf), f))}"`,
    );
  }
}

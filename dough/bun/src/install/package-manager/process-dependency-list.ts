"use on demand";
"use among threads";
import { Buf, concat } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, isText, kept } from "../../../rust/bytes.ts";
import { Ref, caught, orderOf, unreachable } from "../../../rust/core.ts";
import { displayed, formatted } from "../../../rust/formatting.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { anyFrom } from "../../../rust/lists.ts";
import { Ptr } from "../../../rust/pointers.ts";
import { Vec, filled, partitionPoint, pinned, roomy, vecOf } from "../../../rust/vec.ts";
import { ch, int, letters, subarray, u64 } from "dough";
import { Expr } from "../../ast/expr.ts";
import { LOC_EMPTY, Log, type Msg, Source } from "../../ast/index.ts";
import { PathSep, escapeControlCharsFmt, escapeControlCharsFmt_BStr, forTerminal, redactedFmt } from "../../bun-core/fmt.ts";
import { type NodeId, handleOom2 } from "../../bun-core/global.ts";
import { Destination, err as outputErr, printTintedTo } from "../../bun-core/output.ts";
import type { Progress } from "../../bun-core/progress.ts";
import { order as stringImmutableOrder } from "../../bun-core/string/immutable.ts";
import type { ArrayHashMap, StringArrayHashMap } from "../../collections/array-hash-map.ts";
import type { DynamicBitSet } from "../../collections/bit-set.ts";
import {
  type IdentityContext,
  type OfIdentityContextId,
  type OfIdentityContextU64,
  identityContextCtxHash_Id,
} from "../../collections/identity-context.ts";
import type { LinearFifo, LinearFifo2 } from "../../collections/index.ts";
import { identity, sortIndicesUnstable, sortSliceBy } from "../../collections/index-sort.ts";
import {
  type AutoHashContext,
  type HashMap,
  type OfAutoHashContext22,
  type OfAutoHashContext28,
  type OfAutoHashContext7,
  autoHashContextCtxEql_Id,
  autoHashContextCtxHash_Id,
} from "../../collections/zig-hash-map.ts";
import { type OfU32s, OfU642 } from "../../common/manuals.ts";
import type { Loader } from "../../dotenv/env-loader.ts";
import type { AsyncHTTP } from "../../http/async-http.ts";
import {
  Dependency,
  DependencyVersion,
  DependencyVersionValueKind,
  ExternalSlice,
  FEATURES_NPM,
  INVALID_PACKAGE_ID,
  PreinstallState,
  URIKind,
  behaviorIsBundled,
  behaviorIsRequired,
} from "../../install-types/resolver-hooks.ts";
import type { PlannedFix } from "../audit-fix.ts";
import { binTargetEscapesPackageDir } from "../bin.ts";
import type { Report } from "../dedupe.ts";
import { dependencyVersionTagInfer, fallbackPackageName, parseWithTag } from "../dependency.ts";
import { ThrownInstallErrorError, errorErrNameName, errorName } from "../error.ts";
import { readPackageJsonIn } from "../git-runner.ts";
import { ExtractData, ExtractDataJson, type TaskCallbackContext, TaskCallbackContextKind } from "../index.ts";
import { tagIsSupported } from "../integrity.ts";
import type { LifecycleScriptSubprocess } from "../lifecycle-script-runner.ts";
import { Lockfile, QueuedRows, type StringBuilder } from "../lockfile.ts";
import {
  type DiffSummary,
  Package,
  ResolverContext,
  ResolverContextIsVoid,
  diffKeepWhileRefreshing,
  fallbackName,
  multiArrayListItemsDependencies,
  multiArrayListItemsName,
  multiArrayListItemsResolution,
} from "../lockfile/package.ts";
import type { List as PackageScriptsList } from "../lockfile/package/scripts.ts";
import type { DedupeMapEntry, NetworkTask } from "../network-task.ts";
import {
  ArrivedPackage,
  type CatalogUpdateInfo,
  type HeldAbout,
  type LookAhead,
  type ManifestFailure,
  type PackageUpdateInfo,
  type RemotePackages,
  RemoteTurn,
  type RootPackageId,
  type Subcommand,
  type TrackInstalledBin,
  type UpdateTargetWorkspace,
  crash,
  logMut,
} from "../package-manager.ts";
import type { Id, Task } from "../package-manager-task.ts";
import type { State } from "./add-catalog.ts";
import type { PendingWrite } from "./add-remove-with-filter.ts";
import type { EditedPackageJson, MigratedPackageJson } from "./package-json-write-back.ts";
import { RowKind, addDependencyError, bindRow, lookAheadFrom } from "./package-manager-enqueue.ts";
import { setPreinstallState } from "./package-manager-lifecycle.ts";
import { LogLevel, type Options } from "./package-manager-options.ts";
import { assignResolution, assignRootResolution } from "./package-manager-resolution.ts";
import type { PendingCommit } from "./patch-package.ts";
import { networkTaskHasFailed, pendingTaskCount, resolveWaitersOfAppendedPackage } from "./run-tasks.ts";
import type { UpdateRequest } from "./update-request.ts";
import type { WorkspacePackageJSONCache } from "./workspace-package-jsoncache.ts";
import type { LinkTargets } from "./workspace-selection.ts";
import type { PackageManifestMap } from "../package-manifest-map.ts";
import type { List as InstallPostinstallOptimizerList } from "../postinstall-optimizer.ts";
import { type GitEnv, lockedScpLike, repositoryFallbackPackageName } from "../repository.ts";
import {
  type ResolutionFormatterU64,
  ResolutionType,
  TAG_Git,
  TAG_Github,
  TAG_LocalTarball,
  TAG_RemoteTarball,
  TAG_Root,
  TAG_Workspace,
  type TaggedValue,
  TaggedValueKind,
  tagIsTarball,
} from "../resolution.ts";
import type { Entry, Key } from "../resolvers/folder-resolver.ts";
import type { RetryQueue } from "../retry-timer.ts";
import { CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import type { VecDeque } from "../../model/alloc/collections/vec-deque.ts";
import type { EventLoopHandle } from "../../model/event-loop/any-event-loop.ts";
import type { DirEntry } from "../../model/resolver/fs-full.ts";
import type { Batch } from "../../model/threading/thread-pool.ts";
import { bunPathsComponents, dirname, isAbsolute, withoutTrailingSep } from "../../paths/index.ts";
import { GenericPath } from "../../paths/path.ts";
import { fromPortable } from "../../paths/portable.ts";
import type { BackRef } from "../../ptr/index.ts";
import { FileSystem, dirnameStoreAppend } from "../../resolver/index.ts";
import { ExternalString, type SemverStringString, stringSlice, stringSliced } from "../../semver/index.ts";
import type { VersionType } from "../../semver/version.ts";
import { Dir } from "../../sys/dir.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import { NOFOLLOW, O_CLOEXEC, RDONLY } from "../../sys/index.ts";

export class GitResolverAsResolverContext extends ResolverContext {
  constructor(readonly it: Pinned<GitResolver>) {
    super();
  }

  isVoid(): boolean {
    return ResolverContextIsVoid<Pinned<GitResolver>>(this.it);
  }

  checkBundledDependencies(): boolean {
    return this.it.checkBundledDependencies();
  }

  resolve(a: Pinned<StringBuilder>, b: Expr): Pinned<ResolutionType<u64>> | ThrownInstallErrorError {
    const result = this.it.resolve(a, b);
    if (result instanceof ThrownInstallErrorError) return result;
    return result;
  }

  fallbackName(): Pinned<Buf> | null {
    return this.it.resolverContextFallbackName();
  }
}

export class OnlyDependenciesAsResolverContext extends ResolverContext {
  isVoid(): boolean {
    return onlyDependenciesIsVoid();
  }

  checkBundledDependencies(): boolean {
    return onlyDependenciesCheckBundledDependencies();
  }

  resolve(a: Pinned<StringBuilder>, b: Expr): Pinned<ResolutionType<u64>> | ThrownInstallErrorError {
    const result = onlyDependenciesResolve(a, b);
    if (result instanceof ThrownInstallErrorError) return result;
    return result;
  }

  fallbackName(): Pinned<Buf> | null {
    return fallbackName();
  }
}

export class TarballResolverAsResolverContext extends ResolverContext {
  constructor(readonly it: Pinned<TarballResolver>) {
    super();
  }

  isVoid(): boolean {
    return ResolverContextIsVoid<Pinned<TarballResolver>>(this.it);
  }

  checkBundledDependencies(): boolean {
    return this.it.checkBundledDependencies();
  }

  resolve(a: Pinned<StringBuilder>, b: Expr): Pinned<ResolutionType<u64>> | ThrownInstallErrorError {
    const result = this.it.resolve(a, b);
    if (result instanceof ThrownInstallErrorError) return result;
    return result;
  }

  fallbackName(): Pinned<Buf> | null {
    return this.it.fallbackName();
  }
}

export class ToActiveLifecycleScriptsOfPackageManager extends Ptr<LifecycleScriptSubprocess | null> {
  constructor(private readonly it: PackageManager) {
    super();
  }

  get(): LifecycleScriptSubprocess | null {
    return this.it.activeLifecycleScripts;
  }

  set(x: LifecycleScriptSubprocess | null): void {
    this.it.activeLifecycleScripts = x;
  }
}

export class ToTotalTasksOfPackageManager extends Ptr<u32> {
  constructor(private readonly it: PackageManager) {
    super();
  }

  get(): u32 {
    return this.it.totalTasks;
  }

  set(x: u32): void {
    this.it.totalTasks = x;
  }
}

/**
 * The dependencies of a package.json, parsed into a separate lockfile. `LookAhead` reads it to
 * request manifests for a package before the package is resolved.
 */
export class ListedDependencies implements Value {
  constructor(
    readonly lockfile: Lockfile,
    readonly package_: Inline<Pinned<Package<u64>>>,
  ) {}

  static default(): ListedDependencies {
    "use inline";
    return new ListedDependencies(Lockfile.default(), Package.default());
  }
}

function onlyDependenciesIsVoid(): boolean {
  return true;
}

function onlyDependenciesCheckBundledDependencies(): boolean {
  return true;
}

function onlyDependenciesResolve(builder: Pinned<StringBuilder>, json: Expr): Pinned<ResolutionType<u64>> | ThrownInstallErrorError {
  return ResolutionType.default();
}

export class GitResolver implements Value {
  constructor(
    public resolved: Bytes,
    readonly resolution: Pinned<ResolutionType<u64>>,
    /** Copied out of the lockfile string buffer, which parsing appends to. */
    readonly fallbackName: Bytes,
    /** Written to the lockfile in place of a `host:path` repository. See `lockedScpLike`. */
    readonly lockedRepo: Pinned<Buf> | null,
  ) {}

  checkBundledDependencies(this: Pinned<GitResolver>): boolean {
    return true;
  }

  resolve(this: Pinned<GitResolver>, builder: Pinned<StringBuilder>, json: Expr): Pinned<ResolutionType<u64>> | ThrownInstallErrorError {
    // `git` and `github` share the `Repository` payload in the value union,
    // so writing through `.github` is correct for both tags.
    let repo = this.resolution.repository();
    const next = builder.append<SemverStringString, typeof OfU642>(this.resolved, OfU642);
    repo = repo.withResolved(next);
    const locked = this.lockedRepo;
    if (locked !== null) {
      const next = builder.append<SemverStringString, typeof OfU642>(locked.bytes(), OfU642);
      repo = repo.withRepo(next);
    }
    // Only constructed inside the `.git | .github` arm of
    // `processExtractedTarballPackage`; any other tag is a bug.
    let taggedValue: TaggedValue;
    if (this.resolution.tag === TAG_Git) taggedValue = { kind: TaggedValueKind.Git, value: repo };
    else if (this.resolution.tag === TAG_Github) taggedValue = { kind: TaggedValueKind.Github, value: repo };
    else unreachable();
    return ResolutionType.init(taggedValue);
  }

  resolverContextFallbackName(this: Pinned<GitResolver>): Pinned<Buf> | null {
    return Buf.of(this.fallbackName);
  }
}

export class TarballResolver implements Value {
  constructor(
    public url: Bytes,
    readonly resolution: Pinned<ResolutionType<u64>>,
  ) {}

  checkBundledDependencies(this: Pinned<TarballResolver>): boolean {
    return true;
  }

  resolve(
    this: Pinned<TarballResolver>,
    builder: Pinned<StringBuilder>,
    json: Expr,
  ): Pinned<ResolutionType<u64>> | ThrownInstallErrorError {
    let taggedValue: TaggedValue;
    if (this.resolution.tag === TAG_LocalTarball) {
      taggedValue = { kind: TaggedValueKind.LocalTarball, value: builder.append<SemverStringString, typeof OfU642>(this.url, OfU642) };
    } else if (this.resolution.tag === TAG_RemoteTarball) {
      taggedValue = { kind: TaggedValueKind.RemoteTarball, value: builder.append<SemverStringString, typeof OfU642>(this.url, OfU642) };
    } else {
      unreachable();
    }
    return ResolutionType.init(taggedValue);
  }

  fallbackName(this: Pinned<TarballResolver>): Pinned<Buf> | null {
    return Buf.of(fallbackPackageName(this.url));
  }
}

/**
 * Reads `<package_dir>/<folder>/package.json` without following any symlink, so the file that is
 * read is always inside the package.
 */
function readContainedPackageJson(packageDir: Bytes, folder: Bytes): Buf {
  let dir = Dir.open(packageDir);
  try {
    const iterator = pinned(bunPathsComponents(folder));
    for (let component = iterator.next(); component !== null; component = iterator.next()) {
      if (!isText(component, ".")) {
        const next = dir.openAtWith(component, RDONLY | O_CLOEXEC | NOFOLLOW);
        dir.drop();
        dir = next;
      }
    }
    return readPackageJsonIn(dir);
  } finally {
    dir.drop();
  }
}

export class PackageManager {
  readonly runningGitTasksAt: Inline<Lasting<u32[]>, 1>;

  get runningGitTasks(): u32 {
    return this.runningGitTasksAt[0];
  }

  set runningGitTasks(x: u32) {
    this.runningGitTasksAt[0] = x;
  }

  readonly pendingPreCalcHashesAt: Inline<Lasting<u32[]>, 1>;

  get pendingPreCalcHashes(): u32 {
    return this.pendingPreCalcHashesAt[0];
  }

  set pendingPreCalcHashes(x: u32) {
    this.pendingPreCalcHashesAt[0] = x;
  }

  readonly pendingLifecycleScriptTasksAt: Inline<Lasting<u32[]>, 1>;

  get pendingLifecycleScriptTasks(): u32 {
    return this.pendingLifecycleScriptTasksAt[0];
  }

  set pendingLifecycleScriptTasks(x: u32) {
    this.pendingLifecycleScriptTasksAt[0] = x;
  }

  readonly finishedInstallingAt: Inline<Lasting<boolean[]>, 1>;

  get finishedInstalling(): boolean {
    return this.finishedInstallingAt[0];
  }

  set finishedInstalling(x: boolean) {
    this.finishedInstallingAt[0] = x;
  }

  constructor(
    public rootDir: Pinned<DirEntry>,
    public log: Log | null,
    public timestampForManifestCacheControl: u32,
    public extractedCount: u32,
    readonly summary: Inline<Pinned<DiffSummary>>,
    public env: BackRef<Pinned<Loader>, Pinned<Loader>> | null,
    /** Install thread only. */
    readonly progress: Inline<Pinned<Progress>>,
    public downloadsNode: NodeId | null,
    public scriptsNode: NodeId | null,
    public trackInstalledBin: TrackInstalledBin,
    public toUpdate: boolean,
    public subcommand: Subcommand,
    public updateRequests: Lasting<Pinned<UpdateRequest>[]>,
    readonly updateRequestIndex: Inline<Pinned<HashMap<u64, u32, IdentityContext<u64>, typeof OfIdentityContextU64>>>,
    public auditFixPins: Lasting<Pinned<PlannedFix>[]>,
    /** Only set in `bun pm` */
    public rootPackageJsonNameAtTimeOfInit: Bytes,
    /**
     * The package id corresponding to the workspace the install is happening in. Could be root, or
     * could be any of the workspaces.
     */
    readonly rootPackageId: Inline<Pinned<RootPackageId>>,
    /**
     * The hash of the `name` in the root package.json. `workspacePaths` only has the workspaces,
     * not the root.
     */
    public workspaceRootNameHash: u64,
    /** The `version` in the root package.json, as written. The lockfile records none for the root. */
    public workspaceRootVersion: Bytes,
    readonly taskBatch: Inline<Pinned<Batch>>,
    readonly taskQueue: Inline<Pinned<HashMap<Id, Pinned<Vec<TaskCallbackContext>>, AutoHashContext, typeof OfAutoHashContext7>>>,
    readonly manifests: Inline<Pinned<PackageManifestMap>>,
    readonly folders: Inline<Pinned<HashMap<Key, Entry, AutoHashContext, typeof OfAutoHashContext28>>>,
    readonly gitRepositories: Inline<Pinned<HashMap<Id, true, AutoHashContext, typeof OfAutoHashContext7>>>,
    readonly gitCommits: Inline<Pinned<HashMap<Id, Pinned<Buf>, AutoHashContext, typeof OfAutoHashContext7>>>,
    /** Git tasks queued by `enqueueGitTask` and not yet started. */
    readonly gitTasks: Inline<Pinned<VecDeque<Task>>>,
    /** Git tasks whose `git_runner::GitSubprocess` is alive. */
    runningGitTasks: u32,
    /** Set by the first git task. */
    public gitEnv: GitEnv | null,
    readonly appendedTaskPackages: Inline<Pinned<HashMap<Id, u32, AutoHashContext, typeof OfAutoHashContext7>>>,
    readonly networkDedupeMap: Inline<Pinned<HashMap<Id, DedupeMapEntry, IdentityContext<Id>, typeof OfIdentityContextId>>>,
    readonly networkTarballBatch: Inline<Pinned<Vec<AsyncHTTP>>>,
    readonly networkResolveBatch: Inline<Pinned<Vec<AsyncHTTP>>>,
    readonly networkTaskFifo: Inline<Pinned<LinearFifo2<Pinned<NetworkTask>, Lasting<(Pinned<NetworkTask> | null)[]>, 32>>>,
    readonly retryQueue: Inline<Pinned<RetryQueue>>,
    /** Joins `taskBatch` in `flushDependencyQueue`. */
    readonly patchBatch: Inline<Pinned<Batch>>,
    /**
     * We actually need to calculate the patch file hashes
     * every single time, because someone could edit the patchfile at anytime
     *
     * TODO: Does this need to be atomic? It seems to be accessed only from the main thread.
     */
    pendingPreCalcHashes: u32,
    public totalTasks: u32,
    pendingLifecycleScriptTasks: u32,
    finishedInstalling: boolean,
    public totalScripts: usize,
    public hasConfiguredEnvForScripts: boolean,
    public rootLifecycleScripts: Pinned<PackageScriptsList> | null,
    public nodeGypTempdirName: Bytes,
    public lockfile: Lockfile,
    readonly options: Inline<Pinned<Options>>,
    readonly preinstallState: Inline<Pinned<Vec<PreinstallState>>>,
    readonly postinstallOptimizer: Inline<Pinned<InstallPostinstallOptimizerList>>,
    public globalLinkDir: Pinned<Dir> | null,
    public globalDir: Pinned<Dir> | null,
    public globalLinkDirPath: Bytes,
    readonly peerDependencies: Inline<Pinned<LinearFifo<u32, Lasting<u32[]>, typeof OfU32s>>>,
    public peerAskers: Pinned<Vec<[u64, u32, u32, boolean]>> | null,
    readonly localInRoot: Inline<Pinned<Vec<u64>>>,
    readonly aliasRows: Inline<Pinned<Vec<[u64, u32, u32]>>>,
    public patchedVersions: Pinned<Vec<[u64, VersionType<u64>]>> | null,
    readonly knownNpmAliases: Inline<Pinned<HashMap<u64, Bytes, AutoHashContext, typeof OfAutoHashContext22>>>,
    public eventLoop: EventLoopHandle,
    readonly trustedDepsToAddToPackageJson: Inline<Pinned<Vec<Bytes>>>,
    public anyFailedToInstall: boolean,
    public originalPackageJsonPath: Bytes,
    /** `<top_level_dir>/package.json`. Empty for auto-install, which does not call `init`. */
    public rootPackageJsonPath: Bytes,
    public workspaceNameHash: u64 | null,
    readonly workspacePackageJsonCache: Inline<Pinned<WorkspacePackageJSONCache>>,
    readonly updatingPackages: Inline<Pinned<StringArrayHashMap<Pinned<PackageUpdateInfo>>>>,
    readonly updatingCatalogs: Inline<Pinned<Vec<Pinned<CatalogUpdateInfo>>>>,
    public updateTargetWorkspaces: Lasting<UpdateTargetWorkspace[]> | null,
    public namedUpdateReachable: Pinned<DynamicBitSet> | null,
    readonly keptPatched: Inline<Pinned<Vec<u32>>>,
    readonly keptPatchedText: Inline<Pinned<Buf>>,
    public heldMessages: Pinned<Vec<[HeldAbout, Pinned<Vec<Msg>>]>> | null,
    readonly manifestFailures: Inline<Pinned<HashMap<Id, Pinned<ManifestFailure>, IdentityContext<Id>, typeof OfIdentityContextId>>>,
    readonly lookAhead: Inline<Pinned<LookAhead>>,
    readonly remotePackages: Inline<Pinned<RemotePackages>>,
    public dedupeReport: Report | null,
    public filteredLinkTargets: LinkTargets | null,
    public pendingFilteredWrite: Pinned<PendingWrite> | null,
    readonly editedPackageJsons: Inline<Pinned<Vec<Pinned<EditedPackageJson>>>>,
    public wrotePackageJson: boolean,
    readonly migratedPackageJsonMoves: Inline<Pinned<Vec<Pinned<MigratedPackageJson>>>>,
    readonly catalogAdd: Inline<Pinned<State>>,
    readonly patchedDependenciesToRemove: Inline<Pinned<ArrayHashMap<u64, true>>>,
    readonly pendingPatchCommit: Inline<Pinned<PendingCommit>>,
    public activeLifecycleScripts: LifecycleScriptSubprocess | null,
    public lastReportedSlowLifecycleScriptAt: u64,
    public cachedTickForSlowLifecycleScriptLogging: u64,
  ) {
    this.runningGitTasksAt = [runningGitTasks];
    this.pendingPreCalcHashesAt = [pendingPreCalcHashes];
    this.pendingLifecycleScriptTasksAt = [pendingLifecycleScriptTasks];
    this.finishedInstallingAt = [finishedInstalling];
  }

  /** Appends `package` and queues its dependencies, or reuses one of its name and resolution. */
  appendExtractedPackage(package_: Pinned<Package<u64>>, data: Pinned<ExtractData>, packageId: Ref<u32>): Package<u64> {
    let package2: Pinned<Package<u64>> = package_.copy();
    const existingId = this.lockfile.getPackageId(package2.nameHash, null, package2.resolution);
    if (existingId !== null) {
      packageId.value = existingId;
      const existing = pinned(
        new Package<u64>(
          this.lockfile.packages.name.room[existingId],
          this.lockfile.packages.nameHash.room[existingId],
          this.lockfile.packages.resolution.room[existingId].copy(),
          this.lockfile.packages.dependencies.room[existingId],
          this.lockfile.packages.resolutions.room[existingId],
          this.lockfile.packages.meta.room[existingId].copy(),
          this.lockfile.packages.bin.room[existingId],
          this.lockfile.packages.scripts.room[existingId],
        ).copy(),
      );
      const fromLockfile = existingId < this.lockfile.loadedPackageCount;
      // A nested git ref can move, so `bun update` resolves the dependencies again.
      // Only `repinsTarball` reads one again that bun.lock has.
      const moved =
        existing.resolution.tag === TAG_Git || existing.resolution.tag === TAG_Github
          ? this.toUpdate
          : (existing.resolution.tag === TAG_LocalTarball || existing.resolution.tag === TAG_RemoteTarball) &&
            !existing.meta.integrity.equals(data.integrity);
      if (!(fromLockfile && moved)) return existing.copy();
      if (tagIsTarball(existing.resolution.tag) && tagIsSupported(existing.meta.integrity.tag)) {
        const name = pinned(Buf.of(this.lockfile.str(existing.name)));
        logMut(this).addWarningFmt(
          null,
          LOC_EMPTY,
          `"${asUtf8(name.bytes())}" has changed: bun.lock recorded ${displayed(existing.meta.integrity)}, now ${displayed(data.integrity)}`,
        );
      }
      diffKeepWhileRefreshing(this, existingId, existing.dependencies, package2.dependencies);
      existing.dependencies = package2.dependencies;
      existing.resolutions = package2.resolutions;
      existing.bin = package2.bin;
      if (tagIsSupported(data.integrity.tag)) existing.meta.integrity.become(data.integrity);
      this.lockfile.packages.name.room[existingId] = existing.name;
      this.lockfile.packages.nameHash.room[existingId] = existing.nameHash;
      this.lockfile.packages.resolution.room[existingId] = existing.resolution.copy();
      this.lockfile.packages.dependencies.room[existingId] = existing.dependencies;
      this.lockfile.packages.resolutions.room[existingId] = existing.resolutions;
      this.lockfile.packages.meta.room[existingId] = existing.meta.copy();
      this.lockfile.packages.bin.room[existingId] = existing.bin;
      this.lockfile.packages.scripts.room[existingId] = existing.scripts;
      package2 = existing.copy();
    } else {
      // The lockfile pins the content that the server sent.
      if (tagIsSupported(data.integrity.tag)) package2.meta.integrity.become(data.integrity);
      package2 = this.lockfile.appendPackage(package2);
      packageId.value = package2.meta.id;
    }
    this.lockfile.scratch.dependencyListQueue.push(new QueuedRows(package2.dependencies, false, false));
    handleOom2(true);
    return package2.copy();
  }

  parseExtracted(package_: Pinned<Package<u64>>, source: Pinned<Source>, resolver: Pinned<GitResolver>): true | ThrownInstallErrorError {
    "use inline";
    return package_.parseFromRealManager(this, source, resolver);
  }

  parseExtractedTarballResolver(
    package_: Pinned<Package<u64>>,
    source: Pinned<Source>,
    resolver: Pinned<TarballResolver>,
  ): true | ThrownInstallErrorError {
    "use inline";
    return package_.parseFromRealManagerU64(this, source, resolver);
  }

  /** Parses the package.json of an extracted package and adds what its `file:` folders depend on. */
  parseWithFolders(package_: Pinned<Package<u64>>, json: ExtractDataJson, resolver: Pinned<GitResolver>): true | ThrownInstallErrorError {
    const source = pinned(Source.initPathString(json.path, json.buf.bytes()));
    const result = this.parseExtracted(package_, source, resolver);
    if (result instanceof ThrownInstallErrorError) return result;
    return this.adoptContainedFolders(package_, json.path, (this_, source) => {
      const start = this_.lockfile.buffers.dependencies.length;
      const extracted = this_.parseExtracted(pinned(Package.default()), source, resolver);
      if (extracted instanceof ThrownInstallErrorError) return extracted;
      this_.lockfile.buffers.resolutions.truncate(start);
      return this_.lockfile.buffers.dependencies.splitOff(start);
    });
  }

  /** Parses the package.json of an extracted package and adds what its `file:` folders depend on. */
  parseWithFoldersTarballResolver(
    package_: Pinned<Package<u64>>,
    json: ExtractDataJson,
    resolver: Pinned<TarballResolver>,
  ): true | ThrownInstallErrorError {
    const source = pinned(Source.initPathString(json.path, json.buf.bytes()));
    const result = this.parseExtractedTarballResolver(package_, source, resolver);
    if (result instanceof ThrownInstallErrorError) return result;
    return this.adoptContainedFolders(package_, json.path, (this_, source) => {
      const start = this_.lockfile.buffers.dependencies.length;
      const extractedTarballResolver = this_.parseExtractedTarballResolver(pinned(Package.default()), source, resolver);
      if (extractedTarballResolver instanceof ThrownInstallErrorError) return extractedTarballResolver;
      this_.lockfile.buffers.resolutions.truncate(start);
      return this_.lockfile.buffers.dependencies.splitOff(start);
    });
  }

  /**
   * Adds the dependencies of the `file:` folders inside `package` to its own rows, because Node
   * resolves what such a folder imports from the package's `node_modules`. `package` is parsed
   * but not appended yet, so its rows are the last in the buffer. `parse` returns a folder's
   * rows.
   */
  adoptContainedFolders(
    package_: Pinned<Package<u64>>,
    packageJsonPath: Bytes,
    parse: (a: PackageManager, b: Pinned<Source>) => Pinned<Vec<Pinned<Dependency>>> | ThrownInstallErrorError,
  ): true | ThrownInstallErrorError {
    const { off, len: ownLen } = package_.dependencies;
    const packageDir = dirname(packageJsonPath) ?? NOTHING;
    // The added rows are visited too, because a folder can depend on the folder next to it.
    let next: usize = off;
    while (next < this.lockfile.buffers.dependencies.length) {
      const row = pinned(this.lockfile.buffers.dependencies.room[next].clone());
      next++;
      const buf = this.lockfile.buffers.stringBytes.bytes();
      const x = row.version.value;
      if (x.kind !== DependencyVersionValueKind.Folder) continue;
      const folder = x.value;
      if (behaviorIsBundled(row.behavior) || this.lockfile.overrides.containsName(row.nameHash, stringSlice(row.name, buf), buf)) continue;
      const portable = fromPortable(stringSlice(folder, buf));
      const portableFolder: Pinned<Buf> = portable.kind === CowKind.Borrowed ? Buf.of(portable.value) : portable.value;
      // The resolver rejects a folder outside the package, so its package.json is not read.
      if (binTargetEscapesPackageDir(portableFolder.bytes())) continue;
      const json = caught((): Pinned<Buf> => readContainedPackageJson(packageDir, portableFolder.bytes()), ThrownSysErrorError);
      if (json instanceof ThrownSysErrorError) {
        const err = json.error;
        if (behaviorIsRequired(row.behavior)) {
          const mut = logMut(this);
          mut.addErrorFmt<Pinned<Source> | null>(
            null,
            LOC_EMPTY,
            `failed to read package.json of "${formatted(f => escapeControlCharsFmt_BStr(stringSlice(row.name, buf), f))}@${formatted(f => escapeControlCharsFmt_BStr(stringSlice(row.version.literal, buf), f))}" declared by ${formatted(f => escapeControlCharsFmt_BStr(stringSlice(package_.name, buf), f))}@${formatted(f => escapeControlCharsFmt(forTerminal<ResolutionFormatterU64>(package_.resolution.fmt(buf, PathSep.Posix)), f, redactedFmt))}: ${asUtf8(err.getName())}`,
          );
        }
        continue;
      }
      const dirnameStore = FileSystem.get().dirnameStore;
      const self = pinned(GenericPath.fromParts([packageDir, portableFolder.bytes(), letters("package.json")]));
      const path = dirnameStoreAppend(true, self.asSlice());
      const source = pinned(Source.initPathString(path, json.bytes()));
      const sourceParse = parse(this, source);
      if (sourceParse instanceof ThrownInstallErrorError) return sourceParse;
      for (const declared of sourceParse.all()) {
        // Each name is only added once. The package's own dependency wins, then the one of
        // the folder that was read first.
        if (
          anyFrom(
            off,
            this.lockfile.buffers.dependencies.length,
            i => this.lockfile.buffers.dependencies.room[i].nameHash === declared.nameHash,
          )
        )
          continue;
        const x = declared.version.value;
        let adopted: Pinned<Dependency>;
        matched: {
          switch (x.kind) {
            case DependencyVersionValueKind.Folder: {
              const path = x.value;
              adopted = this.rebaseContainedFolder(declared, path, portableFolder.bytes());
              break matched;
            }
            case DependencyVersionValueKind.Npm:
            case DependencyVersionValueKind.DistTag:
            case DependencyVersionValueKind.Git:
            case DependencyVersionValueKind.Github:
              adopted = declared;
              break matched;
            case DependencyVersionValueKind.Tarball:
              if (x.value.uri.kind === URIKind.Remote) {
                adopted = declared;
                break matched;
              }
              break;
          }
          // `workspace:`, `link:`, `catalog:` and a tarball's path mean something in the
          // project of the package's author. Here they would be read in the user's.
          continue;
        }
        this.lockfile.buffers.dependencies.push(adopted);
        this.lockfile.buffers.resolutions.push(INVALID_PACKAGE_ID);
      }
    }
    const len = this.lockfile.buffers.dependencies.length - off;
    if (len !== ownLen) {
      const buffers = this.lockfile.buffers;
      const buf = buffers.stringBytes.bytes();
      sortSliceBy(subarray(buffers.dependencies.room, off, buffers.dependencies.length), (a, b) => Dependency.cmp(buf, a, b));
      package_.dependencies = ExternalSlice.new(off, len);
      package_.resolutions = ExternalSlice.new(off, len);
    }
    return true;
  }

  /**
   * Returns `row`, a `file:` dependency that the package.json in the folder `base` declares,
   * with its path `folder` made relative to the package's root.
   */
  rebaseContainedFolder(row: Pinned<Dependency>, folder: SemverStringString, base: Bytes): Dependency {
    const folder2 = stringSlice(folder, this.lockfile.buffers.stringBytes.bytes());
    const folder3 = cowDeref_U8s(fromPortable(folder2));
    // An absolute path is left as it is, and the resolver rejects it.
    if (isAbsolute(folder3)) return row.moved();
    const joined = pinned(GenericPath.join([base, folder3]).intoPortable());
    const joined2 = withoutTrailingSep(joined.asSlice());
    const literal =
      joined2.length === 1 && joined2[0] === ch(".") ? pinned(Buf.ofText("file:")) : pinned(concat(letters("file:"), joined2));
    const literal2 = this.lockfile.stringBuf().append(literal.bytes());
    const sliced = stringSliced(literal2, this.lockfile.buffers.stringBytes.bytes());
    const version =
      parseWithTag(row.name, row.nameHash, sliced.slice, dependencyVersionTagInfer(sliced.slice), sliced, logMut(this), null) ??
      DependencyVersion.default();
    return new Dependency(row.nameHash, row.name, version, row.behavior);
  }

  /** Returns true if we need to drain dependencies */
  processExtractedTarballPackage(
    packageId: Ref<u32>,
    resolution: Pinned<ResolutionType<u64>>,
    data: Pinned<ExtractData>,
    logLevel: LogLevel,
  ): Pinned<Package<u64>> | null {
    if (resolution.tag === TAG_Git || resolution.tag === TAG_Github) {
      const fallbackName = pinned(
        Buf.of(repositoryFallbackPackageName(resolution.repository(), this.lockfile.buffers.stringBytes.bytes())),
      );
      const repo = this.lockfile.str(resolution.repository().repo);
      const resolver = pinned(new GitResolver(data.resolved, resolution, fallbackName.bytes(), lockedScpLike(repo)));
      const pkg = pinned(Package.default());
      const json = data.json;
      let package_: Pinned<Package<u64>>;
      if (json !== null) {
        const result = this.parseWithFolders(pkg, json, resolver);
        if (result instanceof ThrownInstallErrorError) {
          const err = result.error;
          if (logLevel !== LogLevel.Silent) {
            const stringBuf = this.lockfile.buffers.stringBytes.bytes();
            const x = "failed to parse package.json for <b>{}<r>";
            outputErr(errorErrNameName(err), x, [
              formatted(f => escapeControlCharsFmt(forTerminal(resolution.fmtUrl(stringBuf)), f, redactedFmt)),
            ]);
          }
          crash(this);
        }
        package_ = pkg.copy();
      } else {
        // package.json doesn't exist, no dependencies to worry about but we need to decide on a name for the dependency
        const builder = pinned(this.lockfile.stringBuilder());
        const name = builder.append<ExternalString, typeof ExternalString>(fallbackName.bytes(), ExternalString);
        pkg.name = name.value;
        pkg.nameHash = name.hash;
        const resolve = resolver.resolve(builder, Expr.default2());
        if (resolve instanceof ThrownInstallErrorError) unreachable();
        pkg.resolution.become(resolve);
        package_ = pkg.copy();
      }
      return this.appendExtractedPackage(package_, data, packageId);
    }
    if (resolution.tag === TAG_LocalTarball || resolution.tag === TAG_RemoteTarball) {
      const json = data.json!;
      const package_ = pinned(Package.default());
      const resolver = pinned(new TarballResolver(data.url, resolution));
      const result = this.parseWithFoldersTarballResolver(package_, json, resolver);
      if (result instanceof ThrownInstallErrorError) {
        const err = result.error;
        if (logLevel !== LogLevel.Silent) {
          const stringBuf = this.lockfile.buffers.stringBytes.bytes();
          const p = forTerminal(resolution.fmtUrl(stringBuf));
          const p2 = errorName(err);
          printTintedTo(
            Destination.Stderr,
            c =>
              `${c.r}${c.red}error:${c.r} expected package.json in ${c.b}${formatted(f => escapeControlCharsFmt(p, f, redactedFmt))}${c.r} to be a JSON file: ${p2}\n`,
          );
        }
        crash(this);
      }
      return this.appendExtractedPackage(package_, data, packageId);
    }
    return null;
  }

  /**
   * Returns true if the package that `taskId` downloaded has to wait for its turn. See
   * `RemotePackages`. The runtime's auto-install writes no lockfile, and an import only waits
   * for its own package.
   */
  defersRemotePackage(taskId: Id, resolution: Pinned<ResolutionType<u64>>): boolean {
    // `bun pm fetch` downloads what's in bun.lock and doesn't resolve any dependency.
    if (!(
      !this.options.runtimeAutoInstall &&
      (resolution.tag === TAG_Git ||
        resolution.tag === TAG_Github ||
        resolution.tag === TAG_LocalTarball ||
        resolution.tag === TAG_RemoteTarball)
    ))
      return false;
    const waiting = this.taskQueue.get(taskId, autoHashContextCtxHash_Id, autoHashContextCtxEql_Id);
    let holds: boolean;
    if (waiting !== null) {
      holds = waiting.all().some(x => {
        return x.kind === TaskCallbackContextKind.Dependency;
      });
    } else {
      holds = false;
    }
    return holds;
  }

  /**
   * Keeps a downloaded package until `appendNextRemotePackage` adds it to the lockfile.
   * Until then the manifests that its dependencies need are requested.
   */
  keepArrivedPackage(taskId: Id, resolution: Pinned<ResolutionType<u64>>, data: Pinned<ExtractData>): void {
    "use cold";
    const json = data.json;
    if (json !== null) {
      const source = pinned(Source.initPathString(json.path, json.buf.bytes()));
      const listed = pinned(ListedDependencies.default());
      // Errors in the package.json are reported when the package is added.
      let parsed: true | ThrownInstallErrorError;
      const room = Log.init();
      parsed = listed.package_.parseU64(listed.lockfile, this, room, source, FEATURES_NPM);
      if (!(parsed instanceof ThrownInstallErrorError)) lookAheadFrom(this, listed, []);
    }
    const json2 = data.json;
    const data2 = pinned(
      new ExtractData(
        kept(data.url),
        kept(data.resolved),
        json2 !== null ? new ExtractDataJson(kept(json2.path), json2.buf.clone()) : null,
        data.integrity.copy(),
      ),
    );
    const arrived = pinned(new ArrivedPackage(resolution.copy(), data2.moved()));
    this.remotePackages.arrived.insert(taskId, arrived);
  }

  /** Returns true if a git, GitHub or tarball package still has to be added to the lockfile. */
  waitsForRemotePackage(): boolean {
    // With nothing running and nothing downloaded, none of them can be added any more.
    if (!(this.remotePackages.tasks.length !== 0 && (pendingTaskCount(this) > 0 || !this.remotePackages.arrived.isEmpty()))) return false;
    const all = this.remotePackages.tasks.all();
    const all2 = this.remotePackages.tasks.all();
    let found: [u32, u64] | null = null;
    for (const item of all2) {
      const f = (given: Id): [u32, Id] | null => {
        if (!this.networkDedupeMap.containsKey(given, identityContextCtxHash_Id) || networkTaskHasFailed(this, given)) return null;
        const taskCallbackContexts = this.taskQueue.get(given, autoHashContextCtxHash_Id, autoHashContextCtxEql_Id);
        if (taskCallbackContexts === null) return null;
        const taskCallbackContexts2 = taskCallbackContexts.all();
        let best: u32 | null = null;
        let top: u32 | null = null;
        for (const item of taskCallbackContexts2) {
          const x = item.kind === TaskCallbackContextKind.Dependency ? item.value : null;
          if (x === null) continue;
          if (top === null || orderOf(x, top) < 0) {
            best = x;
            top = x;
          }
        }
        if (best === null) return null;
        return [best, given];
      };
      const id = f(item);
      if (id === null) continue;
      found = id;
      break;
    }
    return found !== null;
  }

  /**
   * Adds the next git, GitHub or tarball package to the lockfile and resolves the dependencies
   * that were waiting for it. Only call this when the queue is empty, because it queues the
   * package's own dependencies. Returns false if no package was added.
   */
  appendNextRemotePackage(turn: RemoteTurn): boolean {
    "use cold";
    if (this.remotePackages.arrived.isEmpty()) return false;
    const all = this.remotePackages.tasks.all();
    let best: [u32, u64] | null = null;
    let top: u32 | null = null;
    for (const item of all) {
      const f = (given: Id): [u32, Id] | null => {
        if (!this.networkDedupeMap.containsKey(given, identityContextCtxHash_Id) || networkTaskHasFailed(this, given)) return null;
        const taskCallbackContexts = this.taskQueue.get(given, autoHashContextCtxHash_Id, autoHashContextCtxEql_Id);
        if (taskCallbackContexts === null) return null;
        const taskCallbackContexts2 = taskCallbackContexts.all();
        let best: u32 | null = null;
        let top: u32 | null = null;
        for (const item of taskCallbackContexts2) {
          const x = item.kind === TaskCallbackContextKind.Dependency ? item.value : null;
          if (x === null) continue;
          if (top === null || orderOf(x, top) < 0) {
            best = x;
            top = x;
          }
        }
        if (best === null) return null;
        return [best, given];
      };
      const id = f(item);
      if (id === null) continue;
      const taskId = id[1];
      if (!(turn === RemoteTurn.InOrder || this.remotePackages.arrived.containsKey(taskId, identityContextCtxHash_Id))) continue;
      const key = id[0];
      if (top === null || orderOf(key, top) < 0) {
        best = id;
        top = key;
      }
    }
    const next = best;
    if (next === null) return false;
    const [row, taskId] = next;
    const arrived = this.remotePackages.arrived.remove(taskId);
    if (arrived === null) return false;
    let packageId: u32 = INVALID_PACKAGE_ID;
    const logLevel = this.options.logLevel;
    const ref = new Ref<u32>(packageId);
    const package_ = this.processExtractedTarballPackage(ref, arrived.resolution, arrived.data, logLevel);
    packageId = ref.value;
    if (package_ === null) return true;
    const installPeer = this.lookAhead.inPeerPass;
    const waitersOfAppendedPackage = resolveWaitersOfAppendedPackage(this, taskId, package_, installPeer);
    if (waitersOfAppendedPackage instanceof ThrownInstallErrorError) {
      const err = waitersOfAppendedPackage.error;
      const dependency = pinned(this.lockfile.buffers.dependencies.room[row].clone());
      addDependencyError(this, dependency, err);
    }
    // A git checkout is not a tarball that the linker would otherwise extract again.
    if (arrived.resolution.tag !== TAG_Git) setPreinstallState(this, packageId, PreinstallState.Done);
    return true;
  }

  processDependencyListItem(taskCallbackContext: TaskCallbackContext, installPeer: boolean): true | ThrownInstallErrorError {
    // A linker's `runTasks` starts this checkout. Here it would be dropped.
    if (
      taskCallbackContext.kind === TaskCallbackContextKind.Dependency ||
      taskCallbackContext.kind === TaskCallbackContextKind.RootDependency
    ) {
      const dependencyId = taskCallbackContext.value;
      const isRoot = taskCallbackContext.kind === TaskCallbackContextKind.RootDependency;
      // Cloned out of the buffer, which the enqueue can grow.
      const dependency = pinned(this.lockfile.buffers.dependencies.room[dependencyId].clone());
      const resolution = this.lockfile.buffers.resolutions.room[dependencyId];
      const row = bindRow(
        this,
        dependencyId,
        dependency,
        resolution,
        installPeer,
        isRoot ? assignRootResolution : assignResolution,
        isRoot,
      );
      if (row instanceof ThrownInstallErrorError) return row;
      // An import of the runtime has put itself on the list of the task it waits for.
      if (row.kind !== RowKind.Done && !isRoot) {
        this.lockfile.scratch.dependencyListQueue.push(new QueuedRows(ExternalSlice.new(dependencyId, 1), installPeer, false));
      }
    } else if (taskCallbackContext.kind === TaskCallbackContextKind.GitCheckout) {
    }
    return true;
  }

  /**
   * Returns true if `processPeerDependencyList` has something to do. The peers that were
   * found while the queue was being resolved wait until it's empty, so that they all see the
   * same tree. A git, GitHub or tarball package brings its own dependencies, so the peers wait
   * for it too.
   */
  hasPeersToProcess(): boolean {
    "use inline";
    return this.peerDependencies.count > 0 && this.lockfile.scratch.dependencyListQueue.isEmpty() && !this.waitsForRemotePackage();
  }

  /** Returns true if the deferred peers are all that's left to resolve, and are worth resolving. */
  isReadyForPeers(): boolean {
    // An error ends the install, so the peers are not worth their requests.
    return this.hasPeersToProcess() && !logMut(this).hasErrors();
  }

  /**
   * Queues the deferred peers for `drainDependencyList`, in `peerBatchOrder`. The first
   * dependency on a name to be resolved decides what the others bind to.
   */
  processPeerDependencyList(): true | ThrownInstallErrorError {
    if (!this.hasPeersToProcess()) return true;
    const batch = pinned(roomy<u32>(this.peerDependencies.count));
    for (;;) {
      const peerDependencyId = this.peerDependencies.readItem<u32, typeof OfU32s>();
      if (peerDependencyId === null) break;
      batch.push(peerDependencyId);
    }
    this.lookAhead.inPeerPass = true;
    this.lookAhead.deferredPeersSeen = 0;
    for (const item of this.peerBatchOrder(batch.all()).all()) {
      this.lockfile.scratch.dependencyListQueue.push(new QueuedRows(ExternalSlice.new(batch.room[item], 1), true, true));
    }
    return true;
  }

  /** Sorts `batch` by id and returns indices into it, in an order independent of arrival. */
  peerBatchOrder(batch: Lasting<u32[]>): Vec<u32> {
    const order = pinned(identity(batch.length));
    if (batch.length < 2) return order.moved();
    sortIndicesUnstable(batch, (a, b) => orderOf(a, b));
    const lockfile = this.lockfile;
    const owners = pinned(vecOf(filled<u32>(batch.length, INVALID_PACKAGE_ID)));
    const all = multiArrayListItemsDependencies(lockfile.packages);
    for (let owner = 0; owner < all.length; owner++) {
      const slice = all[owner];
      const first = partitionPoint(batch, 0, batch.length, given => given < slice.off);
      const end = first + partitionPoint(batch, first, batch.length, given => given < slice.end());
      owners.room.fill(owner >>> 0, first, end);
    }
    const buf = lockfile.buffers.stringBytes.bytes();
    const names = multiArrayListItemsName(lockfile.packages);
    const resolutions = multiArrayListItemsResolution(lockfile.packages);
    // The project's own ranges are resolved first. A package's peer then uses what they
    // resolved to.
    const dependencies = lockfile.buffers.dependencies.all();
    sortIndicesUnstable(order.all(), (a, b) => {
      const owner = owners.room[a];
      const y = owners.room[b];
      let byOwner: int;
      if (owner === y) {
        byOwner = 0;
      } else if (owner >= names.length || y >= names.length) {
        byOwner = orderOf(owner, y);
      } else {
        const tag = resolutions[owner].tag;
        const resolutionsTag = resolutions[y].tag;
        const x = tag === TAG_Root ? 0 : tag === TAG_Workspace ? 1 : 2;
        const order2 = orderOf(x, resolutionsTag === TAG_Root ? 0 : resolutionsTag === TAG_Workspace ? 1 : 2);
        const order3 = order2 !== 0 ? order2 : stringImmutableOrder(stringSlice(names[owner], buf), stringSlice(names[y], buf));
        byOwner = order3 !== 0 ? order3 : resolutions[owner].order(resolutions[y], buf, buf);
      }
      const item = batch[a];
      const batchItem = batch[b];
      const order2 =
        byOwner !== 0
          ? byOwner
          : stringImmutableOrder(stringSlice(dependencies[batch[a]].name, buf), stringSlice(dependencies[batch[b]].name, buf));
      return order2 !== 0 ? order2 : orderOf(item, batchItem);
    });
    return order.moved();
  }
}

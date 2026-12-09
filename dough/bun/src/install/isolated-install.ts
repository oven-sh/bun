"use on demand";
"use among threads";
import { Buf, bytesOf32, bytesOf64, oneByte, stripPrefix, twoBytes, zeros } from "../../rust/buf.ts";
import { type Bytes, bytesNear, cut, isSame, kept, startsWithText } from "../../rust/bytes.ts";
import { Ref, caught, failureOf, orNull, orderOf, unreachable } from "../../rust/core.ts";
import { Formatter, displayed, formatted } from "../../rust/formatting.ts";
import { asUtf8 } from "../../rust/highway.ts";
import { maxU64, saturatingSubU64, usizeOf } from "../../rust/integers.ts";
import { anyFrom, lastPositionFrom, positionFrom } from "../../rust/lists.ts";
import { aim, aimed, storedAll } from "../../rust/pointers.ts";
import { swapped64 } from "../../rust/rare.ts";
import { Records } from "../../rust/records.ts";
import { nanoseconds } from "../../rust/system.ts";
import { Vec, filled, madeTimes, pinned, reversePart, roomy, vecCopied, vecOf } from "../../rust/vec.ts";
import { Wide } from "../../rust/wide.ts";
import { Relaxed, bitOf, ch, letters, load64, subarray, u64 } from "dough";
import { isWholeFileSystem } from "../ahead.ts";
import {
  PathSep,
  escapeControlCharsFmt,
  escapeControlCharsFmt_BStr,
  fmtDurationOneDecimal,
  forTerminal,
  redactedFmt,
} from "../bun-core/fmt.ts";
import { ISOLATED_BUN_INSTALL } from "../bun-core/global.ts";
import { Destination, err as outputErr, errGeneric, errSys, printTintedTo, printTo } from "../bun-core/output.ts";
import { Progress } from "../bun-core/progress.ts";
import { containsChar } from "../bun-core/string/immutable.ts";
import { type Fd, FileKind, MAX_PATH_BYTES, fdCwd, zBoxAsZstr, zStrFromSliceWithNul, zStrIsEmpty, zStrLen } from "../bun-core/util.ts";
import { ArrayHashMap, AutoContext, StringArrayHashMap, autoContextEql_U64, autoContextHash_U64 } from "../collections/array-hash-map.ts";
import { DynamicBitSet, DynamicBitSetList } from "../collections/bit-set.ts";
import { LinearFifo, MultiArrayListNodeNode, MultiArrayListStoreEntryEntry } from "../collections/index.ts";
import { sortIndices, sortSliceUnstableBy } from "../collections/index-sort.ts";
import {
  type AutoHashContext,
  HashMap,
  OfAutoHashContext18,
  OfAutoHashContext21,
  OfAutoHashContext22,
  OfAutoHashContext5,
  OfAutoHashContext9,
  autoHashContextCtxEql_U32AndU32,
} from "../collections/zig-hash-map.ts";
import { OfQueuedEntrys } from "../common/manuals.ts";
import { OF_TEXT_TABLE } from "../common/tables.ts";
import { SystemErrno } from "../errno/linux-errno.ts";
import {
  type Dependency,
  DependencyVersionTag,
  PreinstallState,
  behaviorIsPeer,
  behaviorIsPlaced,
  behaviorIsWorkspace,
} from "../install-types/resolver-hooks.ts";
import { binTargetEscapesPackageDir } from "./bin.ts";
import { LINK_PATH_RULE, isLinkPath } from "./dependency.ts";
import { type InstallErrorError, ThrownInstallErrorError, errorErrNameName } from "./error.ts";
import { type TaskCallbackContext, TaskCallbackContextKind, invalid_dependency_id, invalid_package_id } from "./index.ts";
import {
  CompleteState,
  Installer,
  type PatchInfo,
  PatchInfoKind,
  Relink,
  type Result,
  ResultKind,
  Step,
  Task,
  type TaskError,
  TaskErrorKind,
  ThrownTaskError,
  Which,
  installedMarker,
  patchInfoNameAndVersionHash,
  taskCallback,
} from "./isolated-install/installer.ts";
import {
  DependenciesItem,
  DependenciesOrderedArraySetCtx,
  Entry,
  Ids,
  Node,
  OrderedArraySet,
  PEER_HASH_NONE,
  type PeerHash,
  Store,
  StorePathFormatter,
  TransitivePeer,
  TransitivePeerOrderedArraySetCtx,
  fmtStorePath,
  multiArrayListEntryColumnsItemsDependencies,
  multiArrayListEntryColumnsSplitMut,
  multiArrayListItemsDepId,
  multiArrayListItemsDependenciesMut,
  multiArrayListItemsNestedFolder,
  multiArrayListItemsNodeId,
  multiArrayListItemsNodes,
  multiArrayListItemsParentId,
  multiArrayListItemsParents,
  multiArrayListItemsPeers,
  multiArrayListItemsPkgId,
  multiArrayListItemsStep,
  multiArrayListNodeColumnsItemsDependencies,
  multiArrayListNodeColumnsSplitMut,
  newIdDefault,
  newIdEq,
  newIdFrom,
  newIdGet,
  newIdTryGet,
  peerHashFrom,
} from "./isolated-install/store.ts";
import { DepSorter, type Lockfile } from "./lockfile.ts";
import { PeerRanges } from "./lockfile/bun.lock.ts";
import {
  multiArrayListItemsDependencies,
  multiArrayListItemsMeta,
  multiArrayListItemsName,
  multiArrayListItemsNameHash,
  multiArrayListItemsResolution,
} from "./lockfile/package.ts";
import { skipsLinkToPrunedWorkspace } from "./lockfile/pruned-workspaces.ts";
import { Linked } from "./lockfile/reachable.ts";
import { isFilteredDependencyOrWorkspace } from "./lockfile/tree.ts";
import { dropStagingLock } from "./members.ts";
import { ForTarballError, ThrownForTarballError, forTarballErrorName } from "./network-task.ts";
import { BUN_TAG, OfflineMisses, PackageInstall, Summary, isLinkedFolder, tarballTagMatches } from "./package-install.ts";
import { aliasIsSafeInstallTarget, nameIsSinglePathEntry } from "./package-installer.ts";
import type { WorkspaceFilter } from "./package-manager.ts";
import {
  globalLinkDirPath,
  isPackageInCacheAt,
  nodeCanImportFrom,
  packageManagerGetCacheDirectory,
  skipsVerify,
} from "./package-manager/package-manager-directories.ts";
import {
  enqueueInstallTask,
  warnIncorrectPeers as packageManagerEnqueueWarnIncorrectPeers,
} from "./package-manager/package-manager-enqueue.ts";
import {
  findTrustedDependenciesFromUpdateRequests,
  getPreinstallState,
  setPreinstallState,
} from "./package-manager/package-manager-lifecycle.ts";
import {
  LogLevel,
  OfflineMode,
  enableFailEarly,
  enableForceInstall,
  enableGlobalVirtualStore,
  logLevelIsVerbose,
  logLevelShowProgress,
} from "./package-manager/package-manager-options.ts";
import type { PackageManager } from "./package-manager/process-dependency-list.ts";
import { startInstallProgressBar } from "./package-manager/progress-strings.ts";
import { CallerKind, incrementPendingTasks, pendingTaskCount } from "./package-manager/run-tasks.ts";
import { LinkedNodeModules, OLD_MODULES_PREFIX, isLeftover, removePlantedLinks, unlinkUnhoisted } from "./prune.ts";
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
  tagIsLocalPackage,
} from "./resolution.ts";
import { VecDeque } from "../model/alloc/collections/vec-deque.ts";
import { exit } from "../model/core.ts";
import { hexBytesFmt } from "../model/core/fmt.ts";
import { Cursor } from "../model/core/io/cursor.ts";
import { flush } from "../model/core/output.ts";
import { fastRandom } from "../model/core/util.ts";
import { eventLoopHandleTick } from "../model/event-loop/any-event-loop.ts";
import { startTask } from "../model/install/isolated-install/installer.ts";
import { runTasks } from "../model/install/package-manager-real/run-tasks.ts";
import type { Stat } from "../model/libc/unix/linux-like/linux.ts";
import { unboundedQueueDefault } from "../model/threading/unbounded-queue.ts";
import { waitGroupWait } from "../model/threading/wait-group.ts";
import { update } from "../model/wyhash.ts";
import { isAbsolute } from "../paths/index.ts";
import { GenericPath } from "../paths/path.ts";
import type { HeapBackend } from "../paths/path-backend.ts";
import { pathBufferPoolGet } from "../paths/path-buffer-pool.ts";
import { BackRef } from "../ptr/index.ts";
import { FileSystem } from "../resolver/index.ts";
import { type SemverStringString, builderStringHash, stringSlice } from "../semver/index.ts";
import { Dir } from "../sys/dir.ts";
import { SysErrorError, ThrownSysErrorError } from "../sys/error.ts";
import { fdDeleteTree } from "../sys/fd.ts";
import { File } from "../sys/file.ts";
import {
  ExistsAtType,
  TAG_fstatat,
  directoryExistsAt,
  existsAtType,
  existsZ,
  iterateDir,
  mkdirat,
  renameat,
  rmdir,
  stat,
} from "../sys/index.ts";
import { CountedTask } from "../threading/thread-pool.ts";
import { type OneShotHasher, Wyhash, Wyhash11 } from "../wyhash/index.ts";

function dropInstaller(installer: Installer): void {
  installer.dropSelf();
  const x = installer.stagingLockAt[0];
  if (x !== null) dropStagingLock(x);
}

const OUT: Bytes = kept(letters("node_modules\u0000"));

const PACKAGES_OUT_1: Bytes = kept(letters("node_modules/.bun\u0000"));

const PACKAGES_OUT_2: Bytes = kept(letters("node_modules/.bun/node_modules\u0000"));

const OUT_3: Bytes = kept(letters("node_modules/.bun/node_modules\u0000"));

const OUT_4: Bytes = kept(letters("node_modules/.bun\u0000"));

class QueuedNode implements Value {
  constructor(
    readonly parentId: u32,
    readonly depId: u32,
    readonly pkgId: u32,
  ) {}
}

export class EarlyDedupeKey implements Value {
  constructor(
    readonly pkgId: u32,
    readonly ctxHash: u64,
  ) {}

  eq(other: EarlyDedupeKey): boolean {
    return this.equals(other);
  }

  equals(earlyDedupeKey: EarlyDedupeKey): boolean {
    return this.pkgId === earlyDedupeKey.pkgId && this.ctxHash === earlyDedupeKey.ctxHash;
  }

  hash(state: Pinned<OneShotHasher>): void {
    state.writeU32(this.pkgId);
    state.writeU64(this.ctxHash);
  }
}

const Z: Bytes = zStrFromSliceWithNul(OUT);

const INSTALL_ISOLATED_PACKAGES_Z_1: Bytes = zStrFromSliceWithNul(PACKAGES_OUT_1);

const INSTALL_ISOLATED_PACKAGES_Z_2: Bytes = zStrFromSliceWithNul(PACKAGES_OUT_2);

const INSTALL_ISOLATED_PACKAGES_Z_3: Bytes = zStrFromSliceWithNul(OUT_3);

const INSTALL_ISOLATED_PACKAGES_Z_4: Bytes = zStrFromSliceWithNul(OUT_4);

export class DedupeInfo implements Value {
  constructor(
    public entryId: u32,
    public depId: u32,
    readonly peers: Inline<Pinned<OrderedArraySet<TransitivePeer>>>,
  ) {}

  moved(): DedupeInfo {
    return new DedupeInfo(this.entryId, this.depId, this.peers.moved());
  }

  become(this: Pinned<DedupeInfo>, other: DedupeInfo): void {
    this.entryId = other.entryId;
    this.depId = other.depId;
    this.peers.become(other.peers);
  }
}

export class QueuedEntry implements Value {
  constructor(
    readonly nodeId: u32,
    readonly entryParentId: u32,
  ) {}
}

/**
 * Returns the hash of the DefinitelyTyped name: `react` becomes `@types/react`, and `@scope/pkg`
 * becomes `@types/scope__pkg`.
 */
function typesPackageNameHash(name: Bytes): u64 {
  const typesName = pinned(Buf.ofText("@types/"));
  for (const c of stripPrefix(name, "@") ?? name) {
    if (c === ch("/")) typesName.addShort(0x5f5fn, 2);
    else typesName.push(c);
  }
  return builderStringHash(typesName.bytes());
}

class WorkFrame implements Value {
  constructor(
    public v: u32,
    public child: u32,
  ) {}

  moved(): WorkFrame {
    return new WorkFrame(this.v, this.child);
  }

  become(this: Pinned<WorkFrame>, other: WorkFrame): void {
    this.v = other.v;
    this.child = other.child;
  }
}

/** Part of every global-store entry's hash. Bump it when what Bun writes into an entry changes. */
const GLOBAL_STORE_LAYOUT: u8 = 1;

/**
 * Compute entry_hash for the global virtual store. The hash makes a
 * global-store directory name unique to this entry's *resolved* dependency
 * closure, so two projects that resolve `react@18.3.1` to the same set of
 * transitive versions share one on-disk entry, while a project that
 * resolves a transitive dep to a different version gets its own.
 *
 * Eligibility propagates: an entry is only global-store-eligible (hash != 0)
 * when the package itself comes from an immutable cache (npm/git/tarball,
 * unpatched, no lifecycle scripts) *and* every dependency it links to is
 * also eligible. The second condition matters because dep symlinks live
 * inside the global entry; baking a project-local path (workspace, folder)
 * into a shared directory would break for every other consumer.
 */
class WyhashWriter implements Value {
  constructor(public hasher: Pinned<Wyhash>) {}

  write(this: Pinned<WyhashWriter>, bytes: Bytes): usize | null {
    "use inline";
    this.hasher.update(bytes);
    return bytes.length;
  }
}

class Wait implements Value {
  constructor(
    readonly installer: Installer,
    public err: InstallErrorError | null,
  ) {}

  isDone(this: Pinned<Wait>): boolean {
    // `Installer.manager` is a BACKREF raw pointer; `manager_mut()`
    // materializes the unique `&mut PackageManager` for this main-thread
    // tick without aliasing `&mut Installer`.
    const pkgManager = this.installer.manager!;
    const logLevel = pkgManager.options.logLevel;
    // `runTasks` must not call `installer.manager_mut()` — `pkgManager`
    // is the live `&mut PackageManager` for this call.
    const result = runTasks(pkgManager, { kind: CallerKind.IsolatedLinker, value: this.installer }, true, logLevel);
    if (result instanceof ThrownInstallErrorError) {
      const err = result.error;
      this.err = err;
      return true;
    }
    this.installer.releaseMembers();
    const pkgManager2 = this.installer.manager!;
    const node = pkgManager2.scriptsNode;
    if (node !== null) {
      // if we're just waiting for scripts, make it known.
      // .monotonic is okay because this is just used for progress; we don't rely on
      // any side effects from completed tasks.
      const pendingLifecycleScripts = pkgManager2.pendingLifecycleScriptTasksAt[0];
      // `+ 1` because the root task needs to wait for everything
      if (pendingLifecycleScripts > 0 && pendingTaskCount(pkgManager2) <= (pendingLifecycleScripts + 1) >>> 0) {
        pkgManager2.progress.activate(node);
        pkgManager2.progress.refresh();
      }
    }
    return pendingTaskCount(pkgManager2) === 0;
  }
}

/** Grants `node_modules/.bun/node_modules/<dep_name>` to the first dependency that asks for it. */
function claimHiddenHoist(manager: PackageManager, hiddenHoisted: Pinned<StringArrayHashMap<true>>, depName: Bytes): boolean {
  "use inline";
  return (
    manager.options.hoist &&
    (manager.options.hoistPattern === null || manager.options.hoistPattern.isMatch(depName)) &&
    !pinned(hiddenHoisted.getOrPutTrue(depName)).foundExisting
  );
}

/** Every `(peer edge, package)` pair the isolated store wires, one per peer context of the owner. */
export function servedPeers(manager: PackageManager, lockfile: Lockfile): Vec<[u32, u32]> {
  "use inline";
  const store = buildWholeStore(manager, lockfile);
  return peersServedIn(store, lockfile, null);
}

/**
 * Returns the nodes whose links are written to disk: one per entry, and only the first entry of a
 * workspace.
 */
function linkedNodes(store: Store, lockfile: Lockfile): DynamicBitSet {
  const pkgResolutions = multiArrayListItemsResolution(lockfile.packages);
  const nodePkgIds = multiArrayListItemsPkgId(store.nodes);
  const entryNodeIds = multiArrayListItemsNodeId(store.entries);
  const entryDependencies = multiArrayListEntryColumnsItemsDependencies(store.entries);
  const queue = pinned(vecOf<usize>([0]));
  const workspaces = pinned(DynamicBitSet.initEmpty(pkgResolutions.length));
  const end = entryNodeIds.length;
  for (let entry = 1; entry < end; entry++) {
    const pkgId = nodePkgIds[newIdGet(entryNodeIds[entry])];
    if (pkgResolutions[pkgId].tag === TAG_Workspace && !workspaces.isSet(pkgId)) {
      workspaces.set(pkgId);
      queue.push(entry);
    }
  }
  const linked = pinned(DynamicBitSet.initEmpty(nodePkgIds.length));
  while (queue.length > 0) {
    const entry = queue.pop();
    const node = newIdGet(entryNodeIds[entry]);
    if (linked.isSet(node)) continue;
    linked.set(node);
    for (const dependency of entryDependencies[entry].slice()) {
      const entry2 = newIdGet(dependency.entryId);
      const pkgId = nodePkgIds[newIdGet(entryNodeIds[entry2])];
      if (pkgResolutions[pkgId].tag !== TAG_Workspace) queue.push(entry2);
    }
  }
  return linked.moved();
}

function peersServedIn(store: Store, lockfile: Lockfile, only: Pinned<DynamicBitSet> | null): Vec<[u32, u32]> {
  const nodes = store.nodes;
  const nodePkgIds = multiArrayListItemsPkgId(nodes);
  const nodeDependencies = multiArrayListNodeColumnsItemsDependencies(nodes);
  const dependencies = lockfile.buffers.dependencies.all();
  const pkgDependencies = multiArrayListItemsDependencies(lockfile.packages);
  const served = pinned(new Vec<[u32, u32]>());
  const seen = pinned(HashMap.default2<[u32, u32], true, AutoHashContext, typeof OfAutoHashContext18>(OfAutoHashContext18));
  const end = nodes.len;
  for (let node = 0; node < end; node++) {
    if (!(only === null || only.isSet(node))) continue;
    const wired = nodeDependencies[node];
    const deps = pkgDependencies[nodePkgIds[node]];
    const from = deps.off;
    const depsEnd = deps.end();
    for (let depId = from; depId < depsEnd; depId++) {
      const dep = dependencies[depId];
      if (!behaviorIsPeer(dep.behavior)) continue;
      // The edge itself if the store queued it, else the owner's own dependency of that name.
      const all = wired.all();
      let found: Ids | null = null;
      for (const item of all) {
        if (item.depId === depId) {
          found = item;
          break;
        }
      }
      const ids = found ?? wired.all().find(item => dependencies[item.depId].nameHash === dep.nameHash) ?? null;
      const target = ids !== null ? ids.pkgId : null;
      if (
        target !== null &&
        target !== invalid_package_id &&
        seen.insertTrue([depId, target], true, autoHashContextCtxEql_U32AndU32) === null
      )
        served.push([depId, target]);
    }
  }
  return served.moved();
}

/** A dependency's directory under `node_modules/.bun`. */
class StoreFolder implements Value {
  constructor(
    /** One of the dependencies that resolve to it. */
    public depId: u32,
    public pkgId: u32,
    /** Edges between the root and `depId`'s owner. */
    public depth: usize,
    /**
     * `node_modules/.bun/<entry>`; the package is in `node_modules/<package name>` below it.
     * For a `link:` dependency, this is the folder of the package that declares `depId`, and the
     * link is in `node_modules/<dependency name>` below it.
     */
    readonly entryDir: Inline<Pinned<Buf>>,
  ) {}

  moved(): StoreFolder {
    return new StoreFolder(this.depId, this.pkgId, this.depth, this.entryDir.moved());
  }

  become(this: Pinned<StoreFolder>, other: StoreFolder): void {
    this.depId = other.depId;
    this.pkgId = other.pkgId;
    this.depth = other.depth;
    this.entryDir.become(other.entryDir);
  }
}

export function storeFolders(manager: PackageManager, lockfile: Lockfile): Records<StoreFolder> {
  const store = buildWholeStore(manager, lockfile);
  const nodeDepIds = multiArrayListItemsDepId(store.nodes);
  const nodePkgIds = multiArrayListItemsPkgId(store.nodes);
  const nodeParentIds = multiArrayListItemsParentId(store.nodes);
  const entryNestedFolder = multiArrayListItemsNestedFolder(store.entries);
  const entryParents = multiArrayListItemsParents(store.entries);
  const pkgResolutions = multiArrayListItemsResolution(lockfile.packages);
  const folders = pinned(new Records<StoreFolder>());
  const all = multiArrayListItemsNodeId(store.entries);
  for (let entry = 0; entry < all.length; entry++) {
    const nodeId = all[entry];
    const depId = nodeDepIds[newIdGet(nodeId)];
    const pkgId = nodePkgIds[newIdGet(nodeId)];
    const tag = pkgResolutions[pkgId].tag;
    if (depId === invalid_dependency_id || entryNestedFolder[entry] || tag === TAG_Root || tag === TAG_Workspace) continue;
    let depth: usize = 0;
    let parent: u32 = nodeParentIds[newIdGet(nodeId)];
    while (!newIdEq(parent, 0) && !newIdEq(parent, 0xffffffff)) {
      depth++;
      parent = nodeParentIds[newIdGet(parent)];
    }
    const holder = tag === TAG_Symlink ? entryParents[entry].room[0] : newIdFrom(entry >>> 0);
    const holderRes = pkgResolutions[store.ids(holder).pkgId];
    const entryDir = pinned(new Buf());
    if (holderRes.tag !== TAG_Root) {
      if (holderRes.tag === TAG_Workspace) {
        entryDir.add(lockfile.str(holderRes.workspace()));
      } else {
        const formatter = new Formatter();
        fmtStorePath(holder, store, lockfile).fmt(formatter);
        entryDir.addText("node_modules/.bun/");
        entryDir.addText(formatter.text);
      }
    }
    folders.push(new StoreFolder(depId, pkgId, depth, entryDir.moved()));
  }
  return folders.moved();
}

/** A `file:` path relative to the package declaring it, not to the project (local, `overrides`). */
function dependencyIsContainedFolder(lockfile: Lockfile, declarer: Pinned<ResolutionType<u64>>, dep: Pinned<Dependency>): boolean {
  if (tagIsLocalPackage(declarer.tag) || dep.version.tag() !== DependencyVersionTag.Folder) return false;
  const stringBuf = lockfile.buffers.stringBytes.bytes();
  return !lockfile.overrides.containsName(dep.nameHash, stringSlice(dep.name, stringBuf), stringBuf);
}

/** The `DependencyID`s that are contained folders, and the `PackageID`s only those resolve to. */
function containedFolders(lockfile: Lockfile): [Pinned<DynamicBitSet>, Pinned<DynamicBitSet>] {
  const pkgs = lockfile.packages;
  const pkgResolutions = multiArrayListItemsResolution(pkgs);
  const resolutions = lockfile.buffers.resolutions.all();
  const dependencies = lockfile.buffers.dependencies.all();
  const contained = pinned(DynamicBitSet.initEmpty(dependencies.length));
  const nested = pinned(DynamicBitSet.initEmpty(pkgResolutions.length));
  for (let pkgId = 0; pkgId < pkgResolutions.length; pkgId++) {
    const pkgRes = pkgResolutions[pkgId];
    if (pkgRes.tag === TAG_Folder) nested.set(pkgId);
  }
  if (nested.count() === 0) return [contained, nested];
  const insideAPackage = pinned(DynamicBitSet.initEmpty(pkgResolutions.length));
  const all = multiArrayListItemsDependencies(pkgs);
  for (let pkgId = 0; pkgId < all.length; pkgId++) {
    const pkgDeps = all[pkgId];
    const from = pkgDeps.off;
    const end = pkgDeps.end();
    for (let depId = from; depId < end; depId++) {
      const target = resolutions[depId];
      if (target === invalid_package_id || target >= pkgResolutions.length || pkgResolutions[target].tag !== TAG_Folder) continue;
      if (dependencyIsContainedFolder(lockfile, pkgResolutions[pkgId], dependencies[depId])) {
        contained.set(depId);
        insideAPackage.set(target);
      } else if (!behaviorIsPeer(dependencies[depId].behavior)) {
        nested.unset(target);
      }
    }
  }
  // The hoisted tree binds an optional peer to a folder whose path only its declarer can follow.
  nested.setIntersection(insideAPackage);
  return [contained, nested];
}

/** `pkgId` has a `dependencyIsContainedFolder` dependency resolving to `folderPkgId`. */
export function folderIsInsidePackage(lockfile: Lockfile, pkgId: u32, folderPkgId: u32): boolean {
  const pkgs = lockfile.packages;
  const declarer = multiArrayListItemsResolution(pkgs)[pkgId];
  const pkgDeps = multiArrayListItemsDependencies(pkgs)[pkgId];
  const resolutions = lockfile.buffers.resolutions.all();
  const dependencies = lockfile.buffers.dependencies.all();
  const ref: Gc<Ref<[u32, u32]>> = new Ref<[u32, u32]>([pkgDeps.off, pkgDeps.end()]);
  const from = ref.value[0];
  const end = ref.value[1];
  return anyFrom(from, end, i => resolutions[i] === folderPkgId && dependencyIsContainedFolder(lockfile, declarer, dependencies[i]));
}

const SHORT_LIST: usize = 16;

/**
 * Returns the dependencies of a finished node, starting at the first one named `nameHash`.
 * A list of at most `SHORT_LIST` is returned whole, so callers still have to compare names.
 */
function dependenciesNamed(
  firstNamed: Pinned<HashMap<[u32, u64], usize, AutoHashContext, typeof OfAutoHashContext9>>,
  nodeDependencies: Lasting<Pinned<Vec<Ids>>[]>,
  nodeId: u32,
  nameHash: u64,
): Lasting<Ids[]> {
  const list = nodeDependencies[newIdGet(nodeId)].all();
  if (list.length <= SHORT_LIST) return list;
  const first = firstNamed.get_2([nodeId, nameHash]);
  if (first !== null) return subarray(list, first);
  return [];
}

/** The store of an install that selects everything. */
export function buildWholeStore(manager: PackageManager, lockfile: Lockfile): Store {
  return buildStore(manager, lockfile, true, [], null, false);
}

function buildStore(
  manager: PackageManager,
  lockfile: Lockfile,
  installRootDependencies: boolean,
  workspaceFilters: Lasting<WorkspaceFilter[]>,
  packagesToInstall: Lasting<u32[]> | null,
  printTimings: boolean,
): Store {
  let timer = nanoseconds(true);
  const pkgs = lockfile.packages;
  const pkgDependencySlices = multiArrayListItemsDependencies(pkgs);
  const pkgResolutions = multiArrayListItemsResolution(pkgs);
  const pkgNames = multiArrayListItemsName(pkgs);
  const resolutions = lockfile.buffers.resolutions.all();
  const dependencies = lockfile.buffers.dependencies.all();
  const stringBuf = lockfile.buffers.stringBytes.bytes();
  const peerRangeCache = pinned(
    HashMap.default2<u64, [Pinned<DynamicBitSet>, Lasting<u32[]>], AutoHashContext, typeof OfAutoHashContext22>(OfAutoHashContext22),
  );
  const peerRanges = new PeerRanges(peerRangeCache, lockfile);
  const peerCtx = new TransitivePeerOrderedArraySetCtx(stringBuf, pkgNames);
  const dependenciesCtx = new DependenciesOrderedArraySetCtx(stringBuf, dependencies);
  const [contained, nestedFolders]: [Pinned<DynamicBitSet>, Pinned<DynamicBitSet>] = containedFolders(lockfile);
  const linked = pinned(Linked.default());
  const nodes = pinned(
    new MultiArrayListNodeNode(
      /* depId */ new Vec<u32>(),
      /* pkgId */ new Vec<u32>(),
      /* parentId */ new Vec<u32>(),
      /* dependencies */ new Vec<Pinned<Vec<Ids>>>(),
      /* peers */ new Vec<Pinned<OrderedArraySet<TransitivePeer>>>(),
      /* nodes */ new Vec<Pinned<Vec<u32>>>(),
      /* len */ 0,
    ),
  );
  // DFS so a deduplicated node's full subtree (and therefore its `peers`)
  // is finalized before any later sibling encounters it.
  const nodeQueue = pinned(new Vec<QueuedNode>());
  nodeQueue.push(new QueuedNode(0xffffffff, invalid_dependency_id, 0));
  const depIdsSortBuf = pinned(new Vec<u32>());
  // For each package, the peer dependency names declared anywhere in its
  // transitive closure that are not satisfied within that closure (i.e., the
  // walk-up in the loop below would continue past this package).
  //
  // A node's `peers` set (the second-pass dedup key) is exactly the resolved
  // package for each of these names as seen from the node's ancestor chain, so
  // two nodes with the same package and the same ancestor resolution for each
  // name will produce identical subtrees and identical second-pass entries.
  //
  // The universe of distinct peer-dependency names is small even in large
  // lockfiles, so each per-package set is a bitset over that universe and the
  // fixpoint is bitwise OR/ANDNOT on a contiguous buffer.
  const peerNameIdx = pinned(ArrayHashMap.default2<u64, true, AutoContext, typeof AutoContext>(AutoContext));
  for (const dep of dependencies) {
    if (behaviorIsPeer(dep.behavior)) peerNameIdx.putTrue(dep.nameHash, true, autoContextHash_U64, autoContextEql_U64);
  }
  const peerNameCount = peerNameIdx.count();
  const leakingPeers = pinned(DynamicBitSetList.initEmpty(lockfile.packages.len, peerNameCount));
  if (peerNameCount !== 0) {
    const each = pinned(new Vec<u32>());
    const peerTargets = pinned(vecOf(madeTimes(peerNameCount, (): Pinned<Vec<u32>> => each.clone())));
    // The runtime child of a peer edge is whichever package an ancestor's
    // dependency with that name resolves to, which may be an `npm:`-aliased
    // target whose package name differs. Index resolutions by *dependency*
    // name so the union below covers every package a peer could become.
    const count = Math.min(dependencies.length, resolutions.length);
    for (let i = 0; i < count; i++) {
      const dep = dependencies[i];
      const res = resolutions[i];
      if (res === invalid_package_id) continue;
      const bit = peerNameIdx.getIndex_2(dep.nameHash, autoContextHash_U64, autoContextEql_U64);
      if (bit === null) continue;
      if (!peerTargets.room[bit].all().includes(res)) peerTargets.room[bit].push(res);
    }
    // Per-package bits computed once: own peer-dep names, and non-peer
    // dependency names that will appear in `nodeDependencies` (i.e., not
    // filtered out by bundled/disabled/unresolved).
    const ownPeers = pinned(DynamicBitSetList.initEmpty(lockfile.packages.len, peerNameCount));
    const provides = pinned(DynamicBitSetList.initEmpty(lockfile.packages.len, peerNameCount));
    const end = lockfile.packages.len;
    for (let pkgIdx = 0; pkgIdx < end; pkgIdx++) {
      const deps = pkgDependencySlices[pkgIdx];
      const from = deps.off;
      const depsEnd = deps.end();
      for (let depId = from; depId < depsEnd; depId++) {
        const dep = dependencies[depId];
        const bit = peerNameIdx.getIndex_2(dep.nameHash, autoContextHash_U64, autoContextEql_U64);
        if (bit === null) continue;
        if (behaviorIsPeer(dep.behavior)) {
          ownPeers.atMut(pkgIdx).set(bit);
        } else if (
          !contained.isSet(depId) &&
          !isFilteredDependencyOrWorkspace(depId, pkgIdx, workspaceFilters, installRootDependencies, manager, lockfile, resolutions, linked)
        ) {
          provides.atMut(pkgIdx).set(bit);
        }
      }
    }
    const scratch = pinned(DynamicBitSet.initEmpty(peerNameCount));
    let changed: boolean = true;
    while (changed) {
      changed = false;
      const end = lockfile.packages.len;
      for (let pkgIdx = 0; pkgIdx < end; pkgIdx++) {
        const deps = pkgDependencySlices[pkgIdx];
        scratch.copyFrom(ownPeers.at(pkgIdx));
        const from = deps.off;
        const depsEnd = deps.end();
        for (let depId = from; depId < depsEnd; depId++) {
          const dep = dependencies[depId];
          if (behaviorIsPeer(dep.behavior)) {
            const bit = peerNameIdx.getIndex_2(dep.nameHash, autoContextHash_U64, autoContextEql_U64);
            if (bit !== null) {
              for (const child of peerTargets.room[bit].all()) scratch.setUnion(leakingPeers.at(child));
            }
          } else {
            const resPkg = resolutions[depId];
            if (resPkg !== invalid_package_id) scratch.setUnion(leakingPeers.at(resPkg));
          }
        }
        scratch.setExclude(provides.at(pkgIdx));
        const dst = pinned(leakingPeers.atMut(pkgIdx));
        if (!scratch.eql(dst)) {
          dst.copyFrom(scratch);
          changed = true;
        }
      }
    }
  }
  // Two would-be nodes with the same (pkg_id, ctx_hash) will end up with the
  // same `peers` set and therefore become the same entry in the second pass.
  // ctx_hash is 0 when the package has no leaking peers (or is a workspace).
  const earlyDedupe = pinned(HashMap.default2<EarlyDedupeKey, u32, AutoHashContext, typeof OfAutoHashContext5>(OfAutoHashContext5));
  const rootDeclaresWorkspace = pinned(DynamicBitSet.initEmpty(lockfile.packages.len));
  const from = pkgDependencySlices[0].off;
  const end = pkgDependencySlices[0].end();
  for (let depIdx = from; depIdx < end; depIdx++) {
    if (!behaviorIsWorkspace(dependencies[depIdx].behavior)) continue;
    const res = resolutions[depIdx];
    if (res === invalid_package_id) continue;
    // Only mark workspaces that root will actually queue; an entry excluded
    // by --filter or `bun install <pkgs>` never gets a root-declared node,
    // so a `workspace:` reference must keep its dependencies.
    if (isFilteredDependencyOrWorkspace(depIdx, 0, workspaceFilters, installRootDependencies, manager, lockfile, resolutions, linked))
      continue;
    if (packagesToInstall !== null) {
      if (!packagesToInstall.includes(res)) continue;
    }
    rootDeclaresWorkspace.set(res);
  }
  // A workspace member is not linked into the root's `node_modules` when one of the root's own
  // dependencies has the same name.
  const rootFolder =
    lockfile.buffers.trees.length > 0
      ? lockfile.buffers.trees.room[0].dependencies.get<u32>(lockfile.buffers.hoistedDependencies.all())
      : null;
  const peerDepIds = pinned(new Vec<u32>());
  const firstNamed = pinned(HashMap.default2<[u32, u64], usize, AutoHashContext, typeof OfAutoHashContext9>(OfAutoHashContext9));
  const visitedParentNodeIds = pinned(new Vec<u32>());
  // First pass: create full dependency tree with resolved peers
  outer: while (nodeQueue.length > 0) {
    const entry = nodeQueue.pop();
    block: {
      // check for cycles
      const parts = pinned(multiArrayListNodeColumnsSplitMut(nodes));
      const nodePkgIds = parts.pkgId;
      const nodeDepIds = parts.depId;
      const nodeParentIds = parts.parentId;
      const nodeNodes = parts.nodes;
      let currId: u32 = entry.parentId;
      while (!newIdEq(currId, 0xffffffff)) {
        if (nodePkgIds[newIdGet(currId)] === entry.pkgId) {
          // skip the new node, and add the previously added node to parent so it appears in
          // 'node_modules/.bun/parent@version/node_modules'.
          const depId = nodeDepIds[newIdGet(currId)];
          if (depId === invalid_dependency_id && entry.depId === invalid_dependency_id) {
            nodeNodes[newIdGet(entry.parentId)].push(currId);
            continue outer;
          }
          if (depId === invalid_dependency_id || entry.depId === invalid_dependency_id) break block;
          const currDep = dependencies[depId];
          const entryDep = dependencies[entry.depId];
          // ensure the dependency name is the same before skipping the cycle. if they aren't
          // we lose dependency name information for the symlinks
          if (currDep.nameHash === entryDep.nameHash && behaviorIsWorkspace(currDep.behavior) === behaviorIsWorkspace(entryDep.behavior)) {
            // also ensure workspace self deps are not skipped.
            // implicit workspace dep != explicit workspace dep
            nodeNodes[newIdGet(entry.parentId)].push(currId);
            continue outer;
          }
        }
        currId = nodeParentIds[newIdGet(currId)];
      }
    }
    const nodeId = newIdFrom(nodes.len);
    const pkgDeps = pkgDependencySlices[entry.pkgId];
    // for skipping dependnecies of workspace packages and the root package. the dependencies
    // of these packages should only be pulled in once, but we might need to create more than
    // one entry if there's multiple dependencies on the workspace or root package.
    let skipDependencies: boolean = entry.pkgId === 0 && entry.depId !== invalid_dependency_id;
    if (entry.depId !== invalid_dependency_id) {
      const entryDep = dependencies[entry.depId];
      // A `workspace:` protocol reference does not own the workspace's
      // dependencies when root also declares that workspace; the
      // root-declared entry does. (If root does not declare it, the
      // protocol reference is the only one and must keep them.)
      if (
        entryDep.version.tag() === DependencyVersionTag.Workspace &&
        !behaviorIsWorkspace(entryDep.behavior) &&
        rootDeclaresWorkspace.isSet(entry.pkgId)
      )
        skipDependencies = true;
      block2: {
        const parts = pinned(multiArrayListNodeColumnsSplitMut(nodes));
        const nodePkgIds = parts.pkgId;
        const nodeNodes = parts.nodes;
        const nodeDepIds = parts.depId;
        const nodeParentIds = parts.parentId;
        const nodeDependencies = parts.dependencies;
        const nodePeers = parts.peers;
        let ctxHash: u64;
        if (entryDep.version.tag() === DependencyVersionTag.Workspace || peerNameCount === 0) {
          ctxHash = 0n;
        } else {
          const leaks = pinned(leakingPeers.at(entry.pkgId));
          if (leaks.count() === 0) {
            ctxHash = 0n;
          } else {
            const peerNames = peerNameIdx.getKeys();
            const hasher = Wyhash11.init(0n);
            const it = pinned(leaks.iterator());
            for (let bit: usize | null = it.next(); bit !== null; bit = it.next()) {
              const peerNameHash = peerNames[bit];
              let resolved: u32;
              block4: {
                let currId: u32 = entry.parentId;
                while (!newIdEq(currId, 0xffffffff)) {
                  for (const ids of dependenciesNamed(firstNamed, nodeDependencies, currId, peerNameHash)) {
                    if (dependencies[ids.depId].nameHash === peerNameHash && !contained.isSet(ids.depId)) {
                      resolved = ids.pkgId;
                      break block4;
                    }
                  }
                  for (const ids of nodePeers[newIdGet(currId)].list.all()) {
                    if (!ids.autoInstalled && dependencies[ids.depId].nameHash === peerNameHash) {
                      resolved = ids.pkgId;
                      break block4;
                    }
                  }
                  currId = nodeParentIds[newIdGet(currId)];
                }
                resolved = invalid_package_id;
                break block4;
              }
              // `invalid_package_id` is part of the key: an
              // unresolved peer auto-installs the declarer's own
              // `resolutions[peer_dep_id]`, which is position-
              // independent, so two positions that both leave
              // the name unresolved expand identically.
              update(hasher, bytesOf64(peerNameHash));
              update(hasher, bytesOf32(resolved));
            }
            ctxHash = hasher.final();
          }
        }
        const dedupeEntry = earlyDedupe.getOrPut(new EarlyDedupeKey(entry.pkgId, ctxHash), newIdDefault);
        if (dedupeEntry.foundExisting) {
          const dedupeNodeId = aimed<u32>(dedupeEntry.valuePtr);
          const dedupeDepId = nodeDepIds[newIdGet(dedupeNodeId)];
          if (dedupeDepId === invalid_dependency_id) break block2;
          const dedupeDep = dependencies[dedupeDepId];
          if (dedupeDep.nameHash !== entryDep.nameHash) break block2;
          if ((dedupeDep.version.tag() === DependencyVersionTag.Workspace) !== (entryDep.version.tag() === DependencyVersionTag.Workspace))
            break block2;
          if (dedupeDep.version.tag() === DependencyVersionTag.Workspace && entryDep.version.tag() === DependencyVersionTag.Workspace) {
            if (behaviorIsWorkspace(dedupeDep.behavior) !== behaviorIsWorkspace(entryDep.behavior)) break block2;
          }
          // The skipped subtree would have walked up through this
          // ancestor chain marking each node with its leaking peers.
          // DFS guarantees `dedupe_node`'s subtree is fully processed,
          // so its `peers` is exactly that set; propagate it here.
          // Reshaped for borrowck — clone the dedupe peers slice
          // before mutating node_peers.
          const dedupePeers = pinned(nodePeers[newIdGet(dedupeNodeId)].list.clone());
          for (const peer of dedupePeers.all()) {
            const peerNameHash = dependencies[peer.depId].nameHash;
            let currId: u32 = entry.parentId;
            outer3: while (!newIdEq(currId, 0xffffffff)) {
              for (const ids of dependenciesNamed(firstNamed, nodeDependencies, currId, peerNameHash)) {
                if (dependencies[ids.depId].nameHash === peerNameHash && !contained.isSet(ids.depId)) break outer3;
              }
              // A package is never its own peer.
              if (nodePkgIds[newIdGet(currId)] !== peer.pkgId) nodePeers[newIdGet(currId)].insert(peer, peerCtx);
              currId = nodeParentIds[newIdGet(currId)];
            }
          }
          nodeNodes[newIdGet(entry.parentId)].push(dedupeNodeId);
          // no parent provides the peer, and it is optional or omitted
          continue;
        }
        aim<u32>(dedupeEntry.valuePtr, nodeId);
      }
    }
    const row = new Node(
      entry.depId,
      entry.pkgId,
      entry.parentId,
      skipDependencies ? new Vec<Ids>() : roomy<Ids>(pkgDeps.len),
      /* peers */ OrderedArraySet.EMPTY(),
      /* nodes */ skipDependencies ? new Vec<u32>() : roomy<u32>(pkgDeps.len),
    );
    nodes.depId.push(row.depId);
    nodes.pkgId.push(row.pkgId);
    nodes.parentId.push(row.parentId);
    nodes.dependencies.push(row.dependencies);
    nodes.peers.push(row.peers);
    nodes.nodes.push(row.nodes);
    nodes.len++;
    const parts = pinned(multiArrayListNodeColumnsSplitMut(nodes));
    const nodePkgIds = parts.pkgId;
    const nodeParentIds = parts.parentId;
    const nodeDependencies = parts.dependencies;
    const nodePeers = parts.peers;
    const nodeNodes = parts.nodes;
    const parentId = newIdTryGet(entry.parentId);
    if (parentId !== null) nodeNodes[parentId].push(nodeId);
    if (skipDependencies) continue;
    const queueMark = nodeQueue.length;
    depIdsSortBuf.length = 0;
    const fromOff = pkgDeps.off;
    const end = pkgDeps.end();
    for (let item = fromOff; item < end; item++) depIdsSortBuf.push(item);
    // TODO: make this sort in an order that allows peers to be resolved last
    // and devDependency handling to match `hoistDependency`
    const sorter: DepSorter = new DepSorter(lockfile);
    sortIndices(depIdsSortBuf.all(), (a, b) => {
      if (sorter.isLessThan(a, b)) return -1;
      if (sorter.isLessThan(b, a)) return 1;
      return 0;
    });
    peerDepIds.length = 0;
    // Under `--omit=peer` the copy an ancestor provides is installed anyway, and is linked.
    const depFeatures = manager.options.dependencyFeatures(pkgResolutions[entry.pkgId].tag);
    if (packagesToInstall !== null && newIdEq(nodeId, 0)) {
      // TODO: print an error when scanner is actually a dependency of a workspace (we should not support this)
      for (const depId of depIdsSortBuf.all()) {
        const pkgId = resolutions[depId];
        if (pkgId === invalid_package_id) continue;
        for (const packageToInstall of packagesToInstall) {
          if (packageToInstall === pkgId) {
            nodeDependencies[newIdGet(nodeId)].push(new Ids(depId, pkgId));
            nodeQueue.push(new QueuedNode(nodeId, depId, pkgId));
            break;
          }
        }
      }
    } else {
      for (const depId of depIdsSortBuf.all()) {
        const dep = dependencies[depId];
        if (
          !(behaviorIsPeer(dep.behavior) && !behaviorIsPlaced(dep.behavior, depFeatures)) &&
          isFilteredDependencyOrWorkspace(
            depId,
            entry.pkgId,
            workspaceFilters,
            installRootDependencies,
            manager,
            lockfile,
            resolutions,
            linked,
          )
        )
          continue;
        const pkgId = resolutions[depId];
        // TODO: handle duplicate dependencies. should be similar logic
        // like we have for dev dependencies in `hoistDependency`
        if (!behaviorIsPeer(dep.behavior)) {
          // simple case:
          // - add it as a dependency
          // - queue it
          if (!(behaviorIsWorkspace(dependencies[depId].behavior) && rootFolder !== null && !rootFolder.includes(depId)))
            nodeDependencies[newIdGet(nodeId)].push(new Ids(depId, pkgId));
          nodeQueue.push(new QueuedNode(nodeId, depId, pkgId));
          continue;
        }
        peerDepIds.push(depId);
      }
    }
    for (const peerDepId of peerDepIds.all()) {
      let x: [u32, boolean];
      block3: {
        // Go through the peers parents looking for a package with the same name.
        // If none is found, use current best version. Parents visited must have
        // the package id for the chosen peer marked as a transitive peer. Nodes
        // are deduplicated only if their package id and their transitive peer package
        // ids are equal.
        const peerDep = dependencies[peerDepId];
        const bestVersion = peerRanges.sharedVersion(entry.pkgId, peerDep) ?? resolutions[peerDepId];
        const bestVersion2 =
          (behaviorIsPeer(peerDep.behavior) && !behaviorIsPlaced(peerDep.behavior, depFeatures)) ||
          nestedFolders.isSetAllowOutOfBound(bestVersion, false)
            ? invalid_package_id
            : bestVersion;
        // TODO: double check this
        // Start with the current package. A package
        // can satisfy it's own peers.
        let currId: u32 = nodeId;
        visitedParentNodeIds.length = 0;
        while (!newIdEq(currId, 0xffffffff)) {
          const named = newIdEq(currId, nodeId)
            ? nodeDependencies[newIdGet(currId)].all()
            : dependenciesNamed(firstNamed, nodeDependencies, currId, peerDep.nameHash);
          for (const ids of named) {
            const dep = dependencies[ids.depId];
            if (dep.nameHash !== peerDep.nameHash) continue;
            // It's private to the ancestor. A package's own folder still satisfies its
            // own peer.
            if (!newIdEq(currId, nodeId) && contained.isSet(ids.depId)) continue;
            // As in `hoistDependency`, no other package stands in for an overridden
            // peer.
            if (
              !newIdEq(currId, nodeId) &&
              bestVersion2 !== invalid_package_id &&
              multiArrayListItemsNameHash(pkgs)[ids.pkgId] !== multiArrayListItemsNameHash(pkgs)[bestVersion2] &&
              lockfile.isOverriddenDependency(peerDepId)
            ) {
              x = [bestVersion2, true];
              break block3;
            }
            x = [ids.pkgId, false];
            break block3;
          }
          const currPeers = nodePeers[newIdGet(currId)];
          for (const ids of currPeers.list.all()) {
            const transitivePeerDep = dependencies[ids.depId];
            if (transitivePeerDep.nameHash !== peerDep.nameHash) continue;
            // A transitive peer with the same name has already passed
            // through this node
            if (!ids.autoInstalled) {
              // The resolution was found here or above. Choose the same
              // peer resolution. No need to mark this node or above.
              x = [ids.pkgId, false];
              break block3;
            }
            // It didn't find a matching name and auto installed
            // from somewhere this peer can't reach. Choose best
            // version. Only mark all parents if resolution is
            // different from this transitive peer.
            if (bestVersion2 === invalid_package_id) {
              x = [invalid_package_id, true];
              break block3;
            }
            if (bestVersion2 === ids.pkgId) {
              x = [ids.pkgId, true];
              break block3;
            }
            // add the remaining parent ids
            while (!newIdEq(currId, 0xffffffff)) {
              visitedParentNodeIds.push(currId);
              currId = nodeParentIds[newIdGet(currId)];
            }
            x = [bestVersion2, true];
            break block3;
          }
          // TODO: prevent marking workspace and symlink deps with transitive peers
          // add to visited parents after searching for a peer resolution.
          // if a node resolves a transitive peer, it can still be deduplicated
          visitedParentNodeIds.push(currId);
          currId = nodeParentIds[newIdGet(currId)];
        }
        // choose the current best version
        x = [bestVersion2, true];
        break block3;
      }
      const [resolvedPkgId, autoInstalled] = x;
      if (resolvedPkgId === invalid_package_id) continue;
      if (skipsLinkToPrunedWorkspace(manager, lockfile, entry.pkgId, dependencies[peerDepId], resolvedPkgId)) continue;
      for (const visitedParentId of visitedParentNodeIds.all()) {
        // A package is never its own peer.
        if (nodePkgIds[newIdGet(visitedParentId)] === resolvedPkgId) continue;
        const peer: TransitivePeer = new TransitivePeer(peerDepId, resolvedPkgId, autoInstalled);
        nodePeers[newIdGet(visitedParentId)].insert(peer, peerCtx);
      }
      if (visitedParentNodeIds.length !== 0) {
        // visited parents length == 0 means the node satisfied it's own
        // peer. don't queue.
        nodeDependencies[newIdGet(nodeId)].push(new Ids(peerDepId, resolvedPkgId));
        nodeQueue.push(new QueuedNode(nodeId, peerDepId, resolvedPkgId));
      }
    }
    const list = nodeDependencies[newIdGet(nodeId)];
    const idss = list.all();
    for (let i = 0; i < idss.length; i++) {
      const ids = idss[i];
      if (list.length <= SHORT_LIST) continue;
      const nameHash = dependencies[ids.depId].nameHash;
      if (peerNameIdx.containsAutoContext(nameHash)) {
        const first = firstNamed.getOrPutUsize([nodeId, nameHash]);
        if (!first.foundExisting) aim<usize>(first.valuePtr, i);
      }
    }
    // node_queue is a stack: reverse children so the first one pushed is the
    // first popped, matching BFS sibling order.
    reversePart(nodeQueue.room, queueMark, nodeQueue.length);
  }
  if (printTimings) {
    const fullTreeEnd = saturatingSubU64(nanoseconds(true), timer);
    timer = nanoseconds(true);
    const p = fmtDurationOneDecimal(new Wide(fullTreeEnd, 0n).low);
    printTo(Destination.Stderr, `Resolved peers [${displayed(p)}]\n`);
  }
  const dedupe = pinned(
    HashMap.default2<u32, Pinned<Records<DedupeInfo>>, AutoHashContext, typeof OfAutoHashContext21>(OfAutoHashContext21),
  );
  const resFmtBuf = pinned(new Buf());
  const nodePkgIds = multiArrayListItemsPkgId(nodes);
  const nodeDepIds = multiArrayListItemsDepId(nodes);
  const nodePeers = multiArrayListItemsPeers(nodes);
  const nodeNodes = multiArrayListItemsNodes(nodes);
  const storeEntries = pinned(
    new MultiArrayListStoreEntryEntry(
      /* nodeId */ new Vec<u32>(),
      new Vec<Pinned<OrderedArraySet<DependenciesItem>>>(),
      /* parents */ new Vec<Pinned<Vec<u32>>>(),
      /* step */ new Vec<u32>(),
      /* hoisted */ new Vec<boolean>(),
      /* nestedFolder */ new Vec<boolean>(),
      /* peerHash */ new Vec<u64>(),
      /* entryHash */ new Vec<u64>(),
      /* len */ 0,
    ),
  );
  const entryQueue = pinned(LinearFifo.init2<QueuedEntry, typeof OfQueuedEntrys, QueuedEntry>(OfQueuedEntrys));
  entryQueue.writeItem(new QueuedEntry(newIdFrom(0), 0xffffffff));
  const publicHoisted = pinned(StringArrayHashMap.default2<true>());
  const hiddenHoisted = pinned(StringArrayHashMap.default2<true>());
  const hiddenHoistKeys = pinned(new Vec<DependenciesItem>());
  // Second pass: Deduplicate nodes when the pkg_id and peer set match an existing entry.
  outer: for (;;) {
    const entry = entryQueue.readItem<QueuedEntry, typeof OfQueuedEntrys>();
    if (entry === null) break;
    const pkgId = nodePkgIds[newIdGet(entry.nodeId)];
    const dedupeEntry = dedupe.getOrPutRecordsDedupeInfo(pkgId);
    // nothing matched - create a new entry
    if (!dedupeEntry.foundExisting) {
      dedupeEntry.valuePtr.become(new Records<DedupeInfo>());
    } else {
      const currPeers = nodePeers[newIdGet(entry.nodeId)];
      const currDepId = nodeDepIds[newIdGet(entry.nodeId)];
      for (const item of dedupeEntry.valuePtr.all()) {
        if (item.depId === invalid_dependency_id || currDepId === invalid_dependency_id) {
          if (item.depId !== currDepId) continue;
        }
        if (item.depId !== invalid_dependency_id && currDepId !== invalid_dependency_id) {
          const currDep = dependencies[currDepId];
          const existingDep = dependencies[item.depId];
          if (existingDep.version.tag() === DependencyVersionTag.Workspace && currDep.version.tag() === DependencyVersionTag.Workspace) {
            if (behaviorIsWorkspace(existingDep.behavior) !== behaviorIsWorkspace(currDep.behavior)) continue;
          }
        }
        if (item.peers.eql(currPeers, peerCtx)) {
          // dedupe! depend on the already created entry
          const dependenciesItem: DependenciesItem = new DependenciesItem(item.entryId, currDepId);
          // A second name for the entry. One that is not linked leaves it to the next.
          if (
            currDepId !== invalid_dependency_id &&
            item.depId !== invalid_dependency_id &&
            pkgResolutions[pkgId].canEnqueueInstallTask()
          ) {
            const currDep = dependencies[currDepId];
            if (
              currDep.nameHash !== dependencies[item.depId].nameHash &&
              claimHiddenHoist(manager, hiddenHoisted, stringSlice(currDep.name, stringBuf))
            )
              hiddenHoistKeys.push(dependenciesItem);
          }
          const parts = pinned(multiArrayListEntryColumnsSplitMut(storeEntries));
          const entryDependencies = parts.dependencies;
          const entryParents = parts.parents;
          entryParents[newIdGet(item.entryId)].push(entry.entryParentId);
          if (currDepId === invalid_dependency_id || !behaviorIsWorkspace(dependencies[currDepId].behavior))
            entryDependencies[newIdGet(entry.entryParentId)].insert(dependenciesItem, dependenciesCtx);
          continue outer;
        }
      }
    }
    let newEntryPeerHash: PeerHash;
    block: {
      const peers = nodePeers[newIdGet(entry.nodeId)];
      // Read it once, here, because the integrity of a package that has none is recorded
      // while tasks run.
      const tag = pkgResolutions[pkgId].tag;
      const pinned2 =
        tag === TAG_LocalTarball || tag === TAG_RemoteTarball ? multiArrayListItemsMeta(pkgs)[pkgId].integrity.getSlice() : OF_TEXT_TABLE;
      if (peers.len() === 0) {
        if (pinned2.length >= 8) {
          const head = cut(pinned2, 0, 8);
          newEntryPeerHash = peerHashFrom(swapped64(load64(head, 0)));
        } else {
          newEntryPeerHash = PEER_HASH_NONE;
        }
        // one is the root package, one is a dependency on the root package (it has a valid dep_id)
        // create a new node for it.
        break block;
      }
      const hasher = Wyhash11.init(0n);
      update(hasher, pinned2);
      for (const peerIds of peers.slice()) {
        const pkgName = pkgNames[peerIds.pkgId];
        update(hasher, stringSlice(pkgName, stringBuf));
        const pkgRes = pkgResolutions[peerIds.pkgId];
        resFmtBuf.length = 0;
        resFmtBuf.addText(formatted(f => pkgRes.fmt(stringBuf, PathSep.Posix).fmt(f)));
        update(hasher, resFmtBuf.bytes());
      }
      newEntryPeerHash = peerHashFrom(hasher.final());
      break block;
    }
    const newEntryDepId = nodeDepIds[newIdGet(entry.nodeId)];
    const newEntryIsRoot = newEntryDepId === invalid_dependency_id;
    const newEntryIsWorkspace = !newEntryIsRoot && dependencies[newEntryDepId].version.tag() === DependencyVersionTag.Workspace;
    const newEntryDependencies =
      dedupeEntry.foundExisting && newEntryIsWorkspace
        ? pinned(OrderedArraySet.default())
        : pinned(OrderedArraySet.initCapacity(nodeNodes[newIdGet(entry.nodeId)].length));
    // never hoisted, so it must not claim the hoist slots for its name below
    const newEntryNestedFolder = nestedFolders.isSet(pkgId);
    // An entry that is not linked claims its name too, or a deeper package would shadow it.
    const hoisted =
      !newEntryNestedFolder &&
      newEntryDepId !== invalid_dependency_id &&
      !(behaviorIsWorkspace(dependencies[newEntryDepId].behavior) && rootFolder !== null && !rootFolder.includes(newEntryDepId)) &&
      claimHiddenHoist(manager, hiddenHoisted, lockfile.str(dependencies[newEntryDepId].name));
    const newEntryId = newIdFrom(storeEntries.len);
    const row = pinned(
      new Entry(
        entry.nodeId,
        newEntryDependencies.moved(),
        /* parents */ vecOf<u32>([entry.entryParentId]),
        /* step */ 0,
        hoisted,
        newEntryNestedFolder,
        newEntryPeerHash,
        /* entryHash */ 0n,
      ),
    );
    storeEntries.nodeId.push(row.nodeId);
    storeEntries.dependencies.push(row.dependencies.moved());
    storeEntries.parents.push(row.parents.moved());
    storeEntries.step.push(row.stepAt[0]);
    storeEntries.hoisted.push(row.hoisted);
    storeEntries.nestedFolder.push(row.nestedFolder);
    storeEntries.peerHash.push(row.peerHash);
    storeEntries.entryHash.push(row.entryHash);
    storeEntries.len++;
    // skip implicit workspace dependencies on the root.
    const entryParentId = newIdTryGet(entry.entryParentId);
    if (entryParentId !== null && newEntryDepId < dependencies.length) {
      const newEntryDep = dependencies[newEntryDepId];
      if (!behaviorIsWorkspace(newEntryDep.behavior)) {
        const dependenciesItem: DependenciesItem = new DependenciesItem(newEntryId, newEntryDepId);
        const entryDependencies = multiArrayListItemsDependenciesMut(storeEntries);
        // transitive dependencies (also direct dependencies of workspaces!)
        entryDependencies[entryParentId].insert(dependenciesItem, dependenciesCtx);
        const depName = stringSlice(newEntryDep.name, stringBuf);
        if (newIdEq(entry.entryParentId, 0)) {
          // make sure direct dependencies are not replaced
          publicHoisted.putTrue(depName, true);
        } else {
          const holds =
            !newEntryNestedFolder && manager.options.publicHoistPattern !== null && manager.options.publicHoistPattern.isMatch(depName);
          if (holds && !pinned(publicHoisted.getOrPutTrue(depName)).foundExisting)
            entryDependencies[0].insert(dependenciesItem, dependenciesCtx);
        }
      }
    }
    dedupeEntry.valuePtr.push(new DedupeInfo(newEntryId, newEntryDepId, nodePeers[newIdGet(entry.nodeId)].clone()));
    for (const childNodeId of nodeNodes[newIdGet(entry.nodeId)].all()) entryQueue.writeItem(new QueuedEntry(childNodeId, newEntryId));
  }
  if (printTimings) {
    const dedupeEnd = saturatingSubU64(nanoseconds(true), timer);
    const p = fmtDurationOneDecimal(new Wide(dedupeEnd, 0n).low);
    printTo(Destination.Stderr, `Created store [${displayed(p)}]\n`);
  }
  return new Store(storeEntries, nodes, hiddenHoistKeys);
}

/**
 * Moves what another linker installed out of every `node_modules`, into `.old_modules-<hex>`. The
 * entries are moved one by one, because `node_modules` itself may be a mount point.
 */
export function moveNodeModulesAside(lockfile: Lockfile, keepLinks: boolean, logLevel: LogLevel): Bytes | null {
  const oldModules = pinned(GenericPath.fromU8(letters("node_modules")));
  const rand = fastRandom();
  oldModules.pushFmt(`${OLD_MODULES_PREFIX}${formatted(f => hexBytesFmt(bytesOf64(rand), f, true))}`);
  if (failureOf(() => mkdirat(fdCwd(), oldModules.asSlice(), 493), ThrownSysErrorError) instanceof ThrownSysErrorError) return null;
  const oldModulesName = pinned(Buf.of(oldModules.basename()));
  const notCleared = pinned(new Vec<Bytes>());
  const nodeModules = pinned(GenericPath.fromU8(letters("node_modules")));
  const f = (nodeModules: Bytes): boolean | null => {
    // Nothing is moved out of a `node_modules` that is a symlink. See `LinkedNodeModules`.
    // Returns `null` if `node_modules` does not exist.
    const isLinked = LinkedNodeModules.isAt(nodeModules);
    if (isLinked === null) return null;
    if (isLinked && holdsATree(nodeModules, oldModulesName.bytes())) notCleared.push(kept(nodeModules));
    return isLinked;
  };
  if (f(nodeModules.asSlice()) === false) moveEntriesAside(nodeModules, oldModules, keepLinks, logLevel);
  const all = lockfile.workspacePaths.getValues<[u64], Vec<SemverStringString>, [u64]>();
  for (let i = 0; i < all.length; i++) {
    const workspacePath = all[i];
    const workspacePath2 = stringSlice(workspacePath, lockfile.buffers.stringBytes.bytes());
    if (lockfile.isMemberPathOutside(workspacePath2)) continue;
    const workspaceNodeModules = pinned(GenericPath.fromParts([workspacePath2, letters("node_modules")]));
    const f2 = (nodeModules: Bytes): boolean | null => {
      const isLinked = LinkedNodeModules.isAt(nodeModules);
      if (isLinked === null) return null;
      if (isLinked && holdsATree(nodeModules, oldModulesName.bytes())) notCleared.push(kept(nodeModules));
      return isLinked;
    };
    if (f2(workspaceNodeModules.asSlice()) !== false) continue;
    // Don't use the folder's name, because `apps/web` and `packages/web` would collide.
    using oldWorkspaceModules = pinned(oldModules.save());
    oldWorkspaceModules.path.pushFmt(`.old_${i}_modules`);
    moveEntriesAside(workspaceNodeModules, oldWorkspaceModules.path, false, logLevel);
    failureOf(() => rmdir(workspaceNodeModules.asSlice()), ThrownSysErrorError);
  }
  LinkedNodeModules.warnNotCleared(logLevel, notCleared.all());
  // nothing was there
  const result = failureOf(() => rmdir(oldModules.asSlice()), ThrownSysErrorError);
  if (!(result instanceof ThrownSysErrorError)) return null;
  return oldModulesName.bytes();
}

/**
 * Returns true if a linker created the `node_modules` entry `name`. No package name starts with a
 * dot, so a dot entry that no package manager creates belongs to another tool (e.g. `.vite`).
 */
function isALinkers(name: Bytes): boolean {
  return (
    name[0] !== ch(".") ||
    isSame(name, OF_A_PACKAGE_MANAGER[0]) ||
    isSame(name, OF_A_PACKAGE_MANAGER[1]) ||
    isSame(name, OF_A_PACKAGE_MANAGER[2]) ||
    isSame(name, OF_A_PACKAGE_MANAGER[3]) ||
    isSame(name, OF_A_PACKAGE_MANAGER[4]) ||
    isSame(name, OF_A_PACKAGE_MANAGER[5]) ||
    startsWithText(name, ".pnpm") ||
    isLeftover(name)
  );
}

const OF_A_PACKAGE_MANAGER: Lasting<Bytes[]> = [
  letters(".bin"),
  letters(".bun"),
  letters(".modules.yaml"),
  letters(".package-lock.json"),
  letters(".yarn-integrity"),
  letters(".yarn-state.yml"),
];

/** Returns true if `moveEntriesAside` would move anything out of `node_modules`. */
function holdsATree(nodeModules: Bytes, oldModulesName: Bytes): boolean {
  const result = caught(() => Dir.open(nodeModules), ThrownSysErrorError);
  if (!!(result instanceof ThrownSysErrorError)) return false;
  using dir = result;
  const iter = pinned(iterateDir(dir.fd));
  for (;;) {
    const entry = caught(() => iter.next(), ThrownSysErrorError);
    if (!(!(entry instanceof ThrownSysErrorError) && entry !== null)) break;
    const name = entry.name;
    if (isALinkers(name) && !isSame(name, oldModulesName)) return true;
  }
  return false;
}

/**
 * Creates `to` and moves every entry that a linker created from `from` into it. `to` may be a
 * directory inside `from`.
 */
function moveEntriesAside(
  from: Pinned<GenericPath<Pinned<HeapBackend>>>,
  to: Pinned<GenericPath<Pinned<HeapBackend>>>,
  keepLinks: boolean,
  logLevel: LogLevel,
): void {
  const result = caught(() => Dir.open(from.asSlice()), ThrownSysErrorError);
  if (!!(result instanceof ThrownSysErrorError)) return;
  using dir = result;
  failureOf(() => mkdirat(fdCwd(), to.asSlice(), 493), ThrownSysErrorError);
  const iter = pinned(iterateDir(dir.fd));
  for (;;) {
    const result = caught(() => iter.next(), ThrownSysErrorError);
    if (!(!(result instanceof ThrownSysErrorError) && result !== null)) break;
    const entry = result;
    const name = entry.name;
    if (!isALinkers(name) || isSame(name, to.basename())) continue;
    if (keepLinks && entry.kind === FileKind.SymLink) continue;
    const fromPushScoped = pinned(from.pushScoped(name));
    try {
      const toPushScoped = pinned(to.pushScoped(name));
      try {
        const isScope = entry.kind === FileKind.Directory && name[0] === ch("@");
        // A scope that is too long to open falls through, so that the failure is reported.
        if (isScope && zStrLen(fromPushScoped.path.asSlice()) < MAX_PATH_BYTES) {
          moveEntriesAside(fromPushScoped.path, toPushScoped.path, keepLinks, logLevel);
          failureOf(() => rmdir(fromPushScoped.path.asSlice()), ThrownSysErrorError);
        } else {
          const result = failureOf(() => moveOrDelete(fromPushScoped.path.asSlice(), toPushScoped.path.asSlice()), ThrownSysErrorError);
          if (result instanceof ThrownSysErrorError) {
            const err = result.error;
            if (logLevel !== LogLevel.Silent) {
              const all = err.getName();
              const p1 = fromPushScoped.path.asSlice();
              printTintedTo(
                Destination.Stderr,
                c => `${c.yellow}warn${c.r}${c.d}:${c.r} ${asUtf8(all)}: failed to remove ${asUtf8(p1)} (installed by another linker)\n`,
              );
              flush();
            }
          }
        }
      } finally {
        toPushScoped.drop();
      }
    } finally {
      fromPushScoped.drop();
    }
  }
}

/**
 * Moves `from` to `to`, or deletes it if it cannot be moved, because anything left of the other
 * linker's tree would shadow the new one. A mount point is left in place.
 */
function moveOrDelete(from: Bytes, to: Bytes): void {
  const result = failureOf(() => renameat<Fd, Fd>(fdCwd(), from, fdCwd(), to), ThrownSysErrorError);
  if (!(result instanceof ThrownSysErrorError)) return;
  const err = result.error;
  if (err.getErrno() === SystemErrno.ENOENT) return;
  const result2 = failureOf(() => rmdir(from), ThrownSysErrorError);
  if (!(result2 instanceof ThrownSysErrorError) || result2.error.getErrno() === SystemErrno.EBUSY) {
    // `EBUSY` means that `from` is a mount point. The rename's own error does not show that: it
    // is `EXDEV` when `to` is inside a mounted volume as well.
    return;
  }
  // `from` is on another file system, or it is a directory from a lower overlayfs layer (Docker).
  if (err.getErrno() === SystemErrno.EXDEV) {
    fdDeleteTree(fdCwd(), from);
    return;
  }
  // On Windows, a program has a file in `from` open. Deleting `from` would stop halfway, so it is
  // left intact.
  throw new ThrownSysErrorError(err);
}

/** Fails unless `path`, links followed, is a directory. */
function expectDirectory(path: Bytes): void {
  // `existsAtType` reports a junction itself, so a dangling one would pass.
  if (existsAtType(fdCwd(), path) === ExistsAtType.Directory) return;
  throw new ThrownSysErrorError(SysErrorError.fromCode(SystemErrno.ENOTDIR, TAG_fstatat));
}

/**
 * Runs before anything on disk changes, because dependencies loaded from bun.lock skip the
 * resolver's trust check.
 */
function checkLinkEntries(manager: PackageManager, lockfile: Lockfile, store: Store): void {
  const stringBuf = lockfile.buffers.stringBytes.bytes();
  const pkgs = lockfile.packages;
  const pkgNames = multiArrayListItemsName(pkgs);
  const pkgResolutions = multiArrayListItemsResolution(pkgs);
  const nodePkgIds = multiArrayListItemsPkgId(store.nodes);
  for (const nodeId of multiArrayListItemsNodeId(store.entries)) {
    const pkgId = nodePkgIds[newIdGet(nodeId)];
    const pkgRes = pkgResolutions[pkgId];
    if (pkgRes.tag !== TAG_Symlink) continue;
    const target = stringSlice(pkgRes.symlink(), stringBuf);
    const name = stringSlice(pkgNames[pkgId], stringBuf);
    let baseLen: usize;
    if (!isLinkPath(target)) {
      baseLen = globalLinkDirPath(manager).length + 1;
    } else {
      if (!lockfile.isTrustedFolderPackage(pkgId)) {
        errGeneric('refusing to link dependency <b>{}<r> to "{}": {}', [
          asUtf8(name),
          formatted(f => escapeControlCharsFmt_BStr(target, f)),
          LINK_PATH_RULE,
        ]);
        flush();
        exit(1);
      }
      if (isAbsolute(target)) baseLen = 0;
      else baseLen = FileSystem.get().topLevelDir().length + 1;
    }
    if (baseLen + target.length >= MAX_PATH_BYTES) {
      outputErr("ENAMETOOLONG", "link path for package <b>{}<r> is too long", [asUtf8(name)]);
      flush();
      exit(1);
    }
  }
}

/** Runs on main thread */
export function installIsolatedPackages(
  manager: PackageManager,
  installRootDependencies: boolean,
  workspaceFilters: Lasting<WorkspaceFilter[]>,
  packagesToInstall: Lasting<u32[]> | null,
  warnIncorrectPeers: boolean,
): Summary {
  let was: usize = ISOLATED_BUN_INSTALL[0];
  let isDone = false;
  while (!isDone) {
    const old = Relaxed.compareExchange(ISOLATED_BUN_INSTALL, 0, was, was + 1);
    isDone = old === was;
    was = old;
  }
  const lockfile: Lockfile | null = manager.lockfile;
  const store = buildStore(
    manager,
    lockfile,
    installRootDependencies,
    workspaceFilters,
    packagesToInstall,
    logLevelIsVerbose(manager.options.logLevel),
  );
  checkLinkEntries(manager, lockfile, store);
  if (warnIncorrectPeers) {
    const linked = pinned(linkedNodes(store, lockfile));
    packageManagerEnqueueWarnIncorrectPeers(manager, peersServedIn(store, lockfile, linked).all());
  }
  const hasGlobalStore =
    enableGlobalVirtualStore(manager.options.enable) && nodeCanImportFrom(zBoxAsZstr(packageManagerGetCacheDirectory(manager).path));
  let globalStorePath: Pinned<GenericPath<Pinned<HeapBackend>>> | null;
  if (hasGlobalStore) {
    const parts = pinned(multiArrayListEntryColumnsSplitMut(store.entries));
    const entryHashes = parts.entryHash;
    const entryNodeIds = parts.nodeId;
    const entryDependencies = parts.dependencies;
    const entryPeerHashes: Lasting<PeerHash[]> = parts.peerHash;
    const nodePkgIds = multiArrayListItemsPkgId(store.nodes);
    const nodeDepIds = multiArrayListItemsDepId(store.nodes);
    const pkgs = lockfile.packages;
    const pkgNames = multiArrayListItemsName(pkgs);
    const pkgResolutions = multiArrayListItemsResolution(pkgs);
    const pkgMetas = multiArrayListItemsMeta(pkgs);
    const stringBuf = lockfile.buffers.stringBytes.bytes();
    const dependencies: Lasting<Pinned<Dependency>[]> = lockfile.buffers.dependencies.all();
    // Packages newly trusted via `bun add --trust` (not yet written to the
    // lockfile) will have their lifecycle scripts run this install; treat
    // them the same as lockfile-trusted packages for eligibility.
    const trustedFromUpdate = pinned(findTrustedDependenciesFromUpdateRequests(manager));
    const noVerify = skipsVerify(manager, TAG_Npm);
    const trustedEntries = pinned(new Vec<usize>());
    const typesPkgNameHashes = pinned(ArrayHashMap.default2<u64, true, AutoContext, typeof AutoContext>(AutoContext));
    const all = multiArrayListItemsNameHash(pkgs);
    const count = Math.min(pkgNames.length, all.length);
    for (let i = 0; i < count; i++) {
      const name = pkgNames[i];
      const nameHash = all[i];
      if (startsWithText(stringSlice(name, stringBuf), "@types/"))
        typesPkgNameHashes.putTrue(nameHash, true, autoContextHash_U64, autoContextEql_U64);
    }
    // 0 means "not eligible". The SCC pass turns each 1 into the entry's hash, or into 0.
    const end = entryHashes.length;
    for (let entryIdx = 0; entryIdx < end; entryIdx++) {
      const nodeId = entryNodeIds[entryIdx];
      const pkgId = nodePkgIds[newIdGet(nodeId)];
      const depId = nodeDepIds[newIdGet(nodeId)];
      const pkgRes = pkgResolutions[pkgId];
      // Don't use `do.run_scripts` or `hasInstallScript()`, because they vary between
      // installs.
      const depName: Bytes =
        depId !== invalid_dependency_id ? stringSlice(dependencies[depId].name, stringBuf) : stringSlice(pkgNames[pkgId], stringBuf);
      const isTrusted =
        lockfile.hasTrustedDependency(manager.options, depName, stringSlice(pkgNames[pkgId], stringBuf), pkgRes) ||
        trustedFromUpdate.containsU32(pkgId);
      let eligible: boolean;
      if (
        pkgRes.tag === TAG_Npm ||
        pkgRes.tag === TAG_Git ||
        pkgRes.tag === TAG_Github ||
        pkgRes.tag === TAG_LocalTarball ||
        pkgRes.tag === TAG_RemoteTarball
      ) {
        block2: {
          // A patch or a lifecycle script changes the package's own directory.
          if (isTrusted) {
            trustedEntries.push(entryIdx);
            eligible = false;
            break block2;
          }
          if (lockfile.patchedDependencies.count() > 0) {
            using nameVersionBuf = pinned(pathBufferPoolGet());
            const cursor = pinned(new Cursor(nameVersionBuf.buf, 0));
            if (
              cursor.writeAll(
                bytesNear(
                  `${asUtf8(stringSlice(pkgNames[pkgId], stringBuf))}@${formatted(f => pkgRes.fmt(stringBuf, PathSep.Posix).fmt(f))}`,
                ),
              ) === null
            ) {
              // Too long to look up, so possibly patched.
              eligible = false;
              break block2;
            }
            const n = usizeOf(u64(cursor.at));
            const nameVersion: Bytes = cut(nameVersionBuf.buf, 0, n);
            if (lockfile.patchedDependencies.containsU64(builderStringHash(nameVersion))) {
              eligible = false;
              break block2;
            }
          }
          // From the cache TypeScript cannot reach the project's `@types`.
          if (typesPkgNameHashes.count() > 0) {
            const peers = multiArrayListItemsPeers(store.nodes)[newIdGet(nodeId)];
            for (const peer of peers.slice()) {
              const typesNameHash = typesPackageNameHash(stringSlice(dependencies[peer.depId].name, stringBuf));
              if (
                typesPkgNameHashes.containsAutoContext(typesNameHash) &&
                !entryDependencies[entryIdx].slice().some(x => dependencies[x.depId].nameHash === typesNameHash)
              ) {
                eligible = false;
                break block2;
              }
            }
          }
          eligible = true;
        }
      } else if (pkgRes.tag === TAG_Folder) {
        // The root and workspaces are excluded, because otherwise most of the graph
        // would be project-local.
        if (isTrusted) trustedEntries.push(entryIdx);
        eligible = false;
      } else {
        eligible = false;
      }
      entryHashes[entryIdx] = u64(bitOf(eligible));
    }
    // A trusted entry's scripts can write through its `node_modules/<dep>` links.
    const visited = pinned(DynamicBitSet.initEmpty(entryHashes.length));
    while (trustedEntries.length > 0) {
      const entryIdx = trustedEntries.pop();
      for (const dep of entryDependencies[entryIdx].slice()) {
        const depEntryIdx = newIdGet(dep.entryId);
        if (!visited.isSet(depEntryIdx)) {
          visited.set(depEntryIdx);
          entryHashes[depEntryIdx] = 0n;
          trustedEntries.push(depEntryIdx);
        }
      }
    }
    // SCC pass (Tarjan). The members of a cycle share one hash, no matter which one is
    // listed first.
    const n = entryHashes.length;
    const tarjanIndex = vecOf<u32>(filled<u32>(n, 0xffffffff)).all();
    const lowlink = vecOf(filled<u32>(n, 0)).all();
    const onStack = vecOf(filled<boolean>(n, false)).all();
    const sccStack = pinned(new Vec<u32>());
    const work = pinned(new Records<WorkFrame>());
    let indexCounter: u32 = 0;
    for (let root = 0; root < n; root++) {
      if (tarjanIndex[root] !== 0xffffffff) continue;
      work.push(new WorkFrame(root, 0));
      while (work.length !== 0) {
        const frameIdx = work.length - 1;
        const v = work.room[frameIdx].v;
        if (work.room[frameIdx].child === 0) {
          tarjanIndex[v] = indexCounter;
          lowlink[v] = indexCounter;
          indexCounter = (indexCounter + 1) >>> 0;
          sccStack.push(v);
          onStack[v] = true;
        }
        const deps = entryDependencies[v].slice();
        let recursed: boolean = false;
        while (work.room[frameIdx].child < deps.length) {
          const w = newIdGet(deps[work.room[frameIdx].child].entryId);
          if (tarjanIndex[w] === 0xffffffff) {
            work.room[frameIdx].child = (work.room[frameIdx].child + 1) >>> 0;
            work.push(new WorkFrame(w, 0));
            recursed = true;
            break;
          }
          if (onStack[w]) lowlink[v] = Math.min(lowlink[v], tarjanIndex[w]);
          work.room[frameIdx].child = (work.room[frameIdx].child + 1) >>> 0;
        }
        if (recursed) continue;
        if (lowlink[v] === tarjanIndex[v]) {
          const all = sccStack.all();
          const start = lastPositionFrom(0, all.length, i => all[i] === v)!;
          const members = pinned(vecCopied(subarray(sccStack.room, start, sccStack.length)));
          for (const m of members.all()) onStack[m] = false;
          if (members.length === 1) {
            // SCCs come in reverse topological order, so the hash of each
            // dependency is already final.
            const m = members.room[0];
            if (entryHashes[m] !== 0n) {
              const seed: u64 = 0x9e3779b97f4a7c15n;
              // Include the integrity, because the store path `name@version` isn't unique across
              // registries.
              const h = Wyhash.init(seed);
              // `noVerify` is hashed so that a verified install never shares an entry whose
              // bytes were not checked.
              h.update(twoBytes(GLOBAL_STORE_LAYOUT, bitOf(noVerify)));
              const pkgId = nodePkgIds[newIdGet(entryNodeIds[m])];
              const path: StorePathFormatter = new StorePathFormatter(pkgId, entryPeerHashes[m], lockfile);
              // The path is the only input without a fixed length, so a NUL marks its end.
              const room = pinned(new WyhashWriter(h));
              let rest = bytesNear(`${displayed(path)}\u0000`);
              while (rest.length > 0) {
                const written = room.write(rest);
                if (written === null) break;
                rest = rest.subarray(written);
              }
              h.update(
                storedAll([pkgMetas[pkgId].integrity], 65, (integrity, to, at) => {
                  integrity.store(to, at);
                }),
              );
              const sub = pinned(h.copy());
              let poisoned: boolean = false;
              for (const dep of entryDependencies[m].slice()) {
                const dh = entryHashes[newIdGet(dep.entryId)];
                if (dh === 0n) {
                  poisoned = true;
                  break;
                }
                const depNameHash = dependencies[dep.depId].nameHash;
                sub.update(bytesOf64(depNameHash));
                sub.update(bytesOf64(dh));
              }
              entryHashes[m] = poisoned ? 0n : maxU64(sub.final(), 1n);
            }
          } else if (members.length > 1) {
            // The whole SCC gets one hash of its members' sub-hashes, which are
            // sorted by content so that the hash is the same in every project.
            const all = members.all();
            const own = pinned(new Vec<u64>());
            own.reserve(all.length);
            for (const item of all) {
              const seed: u64 = 0n;
              const h = Wyhash.init(seed);
              h.update(twoBytes(GLOBAL_STORE_LAYOUT, bitOf(noVerify)));
              const pkgId = nodePkgIds[newIdGet(entryNodeIds[item])];
              const path: StorePathFormatter = new StorePathFormatter(pkgId, entryPeerHashes[item], lockfile);
              const room = pinned(new WyhashWriter(h));
              let rest = bytesNear(`${displayed(path)}\u0000`);
              while (rest.length > 0) {
                const written = room.write(rest);
                if (written === null) break;
                rest = rest.subarray(written);
              }
              h.update(
                storedAll([pkgMetas[pkgId].integrity], 65, (integrity, to, at) => {
                  integrity.store(to, at);
                }),
              );
              own.push(h.final());
            }
            const memberSub = pinned(new Vec<u64>());
            let anyIneligible: boolean = false;
            const membersAll = members.all();
            const ownAll = own.all();
            const count = Math.min(membersAll.length, ownAll.length);
            for (let i = 0; i < count; i++) {
              const m = membersAll[i];
              const ownHash = ownAll[i];
              if (entryHashes[m] === 0n) anyIneligible = true;
              const sub = Wyhash.init(0n);
              sub.update(bytesOf64(ownHash));
              // The list is sorted by alias, which is the name of the link.
              for (const dep of entryDependencies[m].slice()) {
                const di = newIdGet(dep.entryId);
                // The final hash of another member is not known yet, so
                // its `own` hash is used instead.
                const all = members.all();
                const inScc = positionFrom(0, all.length, i2 => all[i2] === di);
                const linked = inScc !== null ? own.room[inScc] : entryHashes[di];
                if (linked === 0n) anyIneligible = true;
                sub.update(bytesOf64(dependencies[dep.depId].nameHash));
                sub.update(oneByte(bitOf(inScc !== null)));
                sub.update(bytesOf64(linked));
              }
              memberSub.push(sub.final());
            }
            sortSliceUnstableBy<u64>(memberSub.all(), (a, b) => orderOf(a, b));
            const hasher = Wyhash.init(0x42a7c15f9e3779b9n);
            for (const k of memberSub.all()) hasher.update(bytesOf64(k));
            const h = maxU64(hasher.final(), 1n);
            const finalH = anyIneligible ? 0n : h;
            for (const m of members.all()) entryHashes[m] = finalH;
          }
          sccStack.truncate(start);
        }
        work.length > 0 ? pinned(work.pop()) : null;
        if (work.length > 0) {
          const parent = work.room[work.length - 1];
          const pv = parent.v;
          lowlink[pv] = Math.min(lowlink[pv], lowlink[v]);
        }
      }
    }
    // <cache_dir>/links — created lazily by the first task that misses.
    const cacheDirPath = packageManagerGetCacheDirectory(manager).path;
    globalStorePath = GenericPath.resolve([zBoxAsZstr(cacheDirPath), letters("links")]);
  } else {
    globalStorePath = null;
  }
  const nodeModules = pinned(GenericPath.fromTopLevelDir());
  nodeModules.push(letters("node_modules"));
  const linked = LinkedNodeModules.at(nodeModules.asSlice());
  // setup node_modules/.bun
  let oldModules: Bytes | null = null;
  const nodeModulesPath = Z;
  const bunModulesPath = INSTALL_ISOLATED_PACKAGES_Z_1;
  const isNewNodeModules = !(failureOf(() => mkdirat(fdCwd(), nodeModulesPath, 493), ThrownSysErrorError) instanceof ThrownSysErrorError);
  // 'node_modules' itself may be a link.
  if (!isNewNodeModules) {
    const result = failureOf(() => removePlantedLinks(INSTALL_ISOLATED_PACKAGES_Z_2, zStrLen(nodeModulesPath)), ThrownSysErrorError);
    if (result instanceof ThrownSysErrorError) {
      const err = result.error;
      errSys(err, "failed to remove a link at './node_modules/.bun'", [""]);
      exit(1);
    }
  }
  let holds = !isNewNodeModules;
  if (holds) {
    try {
      holds = directoryExistsAt(fdCwd(), bunModulesPath);
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      holds = false;
    }
  }
  let isNewBunModules: boolean;
  if (holds) {
    isNewBunModules = false;
  } else {
    // The existing contents weren't created by this linker. `--filter` leaves the workspaces
    // that it doesn't link alone.
    if (!isNewNodeModules || (!lockfile.workspacePaths.isEmpty() && workspaceFilters.length === 0))
      oldModules = moveNodeModulesAside(lockfile, manager.options.global, manager.options.logLevel);
    const result = failureOf(() => mkdirat(fdCwd(), bunModulesPath, 493), ThrownSysErrorError);
    if (result instanceof ThrownSysErrorError) {
      const err = result.error;
      errSys(err, "failed to create './node_modules/.bun'", [""]);
      exit(1);
    }
    isNewBunModules = true;
  }
  // Remove the fallback a previous install with hoisting on left behind.
  // `deleteTree` succeeds on a missing tree, so any error here is real.
  const clearsFallback = !isNewBunModules && linked === null;
  if (clearsFallback && !manager.options.hoist) {
    const result = failureOf(() => fdDeleteTree(fdCwd(), INSTALL_ISOLATED_PACKAGES_Z_3), ThrownSysErrorError);
    if (result instanceof ThrownSysErrorError) {
      const err = result.error;
      errSys(err, "hoist is disabled, but the existing './node_modules/.bun/node_modules' could not be removed", [""]);
      exit(1);
    }
  } else if (clearsFallback) {
    unlinkUnhoisted(manager);
  }
  const result: Pinned<Stat> | null = orNull(() => stat(INSTALL_ISOLATED_PACKAGES_Z_4), ThrownSysErrorError);
  let storeInode: [u64, u64] | null;
  if (result !== null) {
    const st = result as Pinned<Stat>;
    storeInode = [st.stDev, st.stIno];
  } else {
    storeInode = null;
  }
  if (logLevelShowProgress(manager.options.logLevel)) startInstallProgressBar(manager, store.entries.len);
  const nodePkgIds = multiArrayListItemsPkgId(store.nodes);
  const entries = store.entries;
  const entryNodeIds = multiArrayListItemsNodeId(entries);
  multiArrayListItemsStep(entries);
  const entryDependencies = multiArrayListEntryColumnsItemsDependencies(entries);
  const entryNestedFolder = multiArrayListItemsNestedFolder(entries);
  // The columns sliced here are never mutated through `installer.lockfile`.
  const lockfilePtr: Lockfile | null = lockfile;
  const lockfileRef = BackRef.from(lockfilePtr!);
  const lockfileRo = lockfileRef.get<Lockfile>();
  const stringBuf = lockfileRo.buffers.stringBytes.bytes();
  const pkgs = lockfileRo.packages;
  const pkgNames = multiArrayListItemsName(pkgs);
  const pkgResolutions = multiArrayListItemsResolution(pkgs);
  // TODO: delete
  const seenWorkspaceIds = pinned(HashMap.default2<u32, true, AutoHashContext, typeof OfAutoHashContext21>(OfAutoHashContext21));
  const installed = pinned(DynamicBitSet.initEmpty(lockfile.packages.len));
  const trustedDependenciesFromUpdateRequests = pinned(findTrustedDependenciesFromUpdateRequests(manager));
  const managerPtr: PackageManager | null = manager;
  const list = pinned(vecOf(filled<u32>(store.entries.len, 0xffffffff)));
  const list2 = pinned(vecOf(filled<u32>(store.entries.len, 0xffffffff)));
  const tasks: Lasting<Task[]> = [];
  const supportedBackend = PackageInstall.supportedMethod();
  const globalStorePath2: Bytes | null = globalStorePath !== null ? globalStorePath.asSlice() : null;
  const globalStoreTmpSuffix: u64 = fastRandom();
  const summary = pinned(
    new Summary(
      /* fail */ 0,
      /* success */ 0,
      /* skipped */ 0,
      /* successfullyInstalled */ null,
      /* packagesWithBlockedScripts */ ArrayHashMap.default2<u32, usize, AutoContext, typeof AutoContext>(AutoContext),
      oldModules,
      /* places */ new Vec<[u64, u32]>(),
      OfflineMisses.default(),
    ),
  );
  const heldMembers = pinned(new Vec<u32>());
  const installer = new Installer(
    lockfilePtr,
    summary.moved(),
    installed.moved(),
    isNewBunModules,
    linked,
    /* stagingLock */ null,
    managerPtr,
    store,
    /* taskQueue */ unboundedQueueDefault(),
    tasks,
    supportedBackend,
    trustedDependenciesFromUpdateRequests.moved(),
    globalStorePath2,
    globalStoreTmpSuffix,
    /* waitersHead */ list.all(),
    /* nextWaiter */ list2.all(),
    heldMembers,
    /* leftOutEntries */ new Vec<u32>(),
    /* pendingLifecycleScripts */ VecDeque.default(),
  );
  let installerLives = true;
  try {
    // From here on, no `&mut PackageManager` is held across a call on `installer`, because it
    // would alias.
    const installerPtr: Installer | null = installer as Installer | null;
    const installerBackref = BackRef.from(installerPtr!);
    // Patched below once `installer` has an address. It's never dereferenced before
    // that.
    const end = store.entries.len;
    const all = pinned(new Vec<Task>());
    all.reserve(end);
    for (let i = 0; i < end; i++) {
      const entryId = newIdFrom(i);
      const result: Result = { kind: ResultKind.None };
      const task = CountedTask.new(taskCallback);
      all.push(
        new Task(
          entryId,
          installerBackref,
          task,
          result,
          Relink.Off,
          /* newlyTrusted */ false,
          /* blockedScripts */ 0,
          /* scripts */ null,
          /* leftOutLinks */ new Vec<Bytes>(),
        ),
      );
    }
    installer.tasks = all.all();
    // Check this before any file system work, because an entry is linked under names that later
    // entries declare.
    const count = Math.min(entryNodeIds.length, entryDependencies.length);
    for (let i = 0; i < count; i++) {
      const nodeId = entryNodeIds[i];
      const deps = entryDependencies[i];
      const pkgId = nodePkgIds[newIdGet(nodeId)];
      const name: Bytes = stringSlice(pkgNames[pkgId], stringBuf);
      // Only a package that's downloaded or copied gets a folder with its own name, in its
      // store entry.
      const ownNameIsSafe = pkgResolutions[pkgId].canEnqueueInstallTask() ? aliasIsSafeInstallTarget(name) : nameIsSinglePathEntry(name);
      let unsafeFolderName: Bytes | null;
      if (name.length !== 0 && !ownNameIsSafe) {
        unsafeFolderName = name;
      } else {
        const dependenciesItems: Lasting<DependenciesItem[]> = deps.slice();
        let found: Bytes | null = null;
        for (const dependenciesItem of dependenciesItems) {
          const alias: Bytes = stringSlice(lockfileRo.buffers.dependencies.room[dependenciesItem.depId].name, stringBuf);
          if (!aliasIsSafeInstallTarget(alias)) {
            found = alias;
            break;
          }
        }
        unsafeFolderName = found;
      }
      if (unsafeFolderName !== null) {
        const name = unsafeFolderName as Bytes;
        errGeneric('"{}" is not a valid install folder name', [formatted(f => escapeControlCharsFmt_BStr(name, f))]);
        flush();
        exit(1);
      }
    }
    // add the pending task count upfront
    incrementPendingTasks(installer.manager!, store.entries.len);
    const { len: end2, len: end3 } = store.entries;
    using folderNameBuf = pinned(pathBufferPoolGet());
    const vec = pinned(new Vec<usize>());
    for (let item = 0; item < end2; item++) {
      // `link:` entries go first, because `Installer.startLinkTask` must run before the tasks
      // of their dependents start.
      const pkgId = nodePkgIds[newIdGet(entryNodeIds[item])];
      if (pkgResolutions[pkgId].tag !== TAG_Symlink) continue;
      vec.push(item);
    }
    for (let item = 0; item < end3; item++) {
      const pkgId = nodePkgIds[newIdGet(entryNodeIds[item])];
      if (pkgResolutions[pkgId].tag === TAG_Symlink) continue;
      vec.push(item);
    }
    for (const entryId of vec.all()) {
      const entryId2 = newIdFrom(entryId);
      const ids = store.ids(entryId2);
      const { depId, pkgId } = ids;
      const pkgName = pkgNames[pkgId];
      const pkgRes = pinned(pkgResolutions[pkgId].copy());
      if ((pkgRes.tag as u8) === TAG_Root) {
        if (depId === invalid_dependency_id) {
          installer.setStep(entryId2, Step.SymlinkDependencies);
          startTask(installer, entryId2);
          continue;
        }
        // Dependents link straight to the project's folder. Older versions of Bun
        // copied the project into the store, so that copy is deleted.
        if (!isNewBunModules) {
          let result: true | ThrownSysErrorError;
          try {
            const absLocalStoreEntryPath = pinned(installer.absLocalStoreEntryPath(entryId2));
            fdDeleteTree(fdCwd(), absLocalStoreEntryPath.asSlice());
            result = true;
          } catch (e) {
            if (!(e instanceof ThrownSysErrorError)) throw e;
            result = e;
          }
        }
        installer.setStep(entryId2, Step.Done);
        installer.onTaskComplete(entryId2, CompleteState.Skipped);
      } else if ((pkgRes.tag as u8) === TAG_Workspace) {
        // if injected=true this might be false
        if (!seenWorkspaceIds.getOrPut_6(pkgId).foundExisting) {
          installer.setStep(entryId2, Step.SymlinkDependencies);
          startTask(installer, entryId2);
          continue;
        }
        installer.setStep(entryId2, Step.Done);
        installer.onTaskComplete(entryId2, CompleteState.Skipped);
      } else if (pkgRes.tag === TAG_Symlink) {
        // Same target check as the hoisted linker's `installFromLink`.
        let genericPath: Pinned<GenericPath<Pinned<HeapBackend>>> | ThrownSysErrorError;
        try {
          const target = pinned(installer.absStorePath(entryId2));
          expectDirectory(target.asSlice());
          genericPath = target;
        } catch (e) {
          if (!(e instanceof ThrownSysErrorError)) throw e;
          genericPath = e;
        }
        if (!(genericPath instanceof ThrownSysErrorError)) {
          installer.startLinkTask(entryId2, genericPath.asSlice());
        } else {
          const err = genericPath.error;
          installer.onTaskFail(entryId2, { kind: TaskErrorKind.LinkPackage, value: err });
        }
      } else if (pkgRes.tag === TAG_Folder) {
        // linked by the packages containing it (`Installer.symlinkDependencies`)
        const nested = entryNestedFolder[newIdGet(entryId2)];
        const folder: Bytes = stringSlice(pkgRes.folder(), stringBuf);
        // The resolver rejects most of these, so they come from an edited or old lockfile.
        const refused =
          nested || !lockfileRo.isTrustedFolderPackage(pkgId) ? binTargetEscapesPackageDir(folder) : isWholeFileSystem(folder);
        if (nested || refused) {
          let state: CompleteState;
          if (refused) {
            errGeneric('refusing to install dependency <b>{}<r> with unsafe folder path "{}"', [
              asUtf8(stringSlice(pkgName, stringBuf)),
              formatted(f => escapeControlCharsFmt_BStr(folder, f)),
            ]);
            flush();
            if (enableFailEarly(installer.manager!.options.enable)) exit(1);
            state = CompleteState.Fail;
          } else {
            state = CompleteState.Skipped;
          }
          installer.setStep(entryId2, Step.Done);
          installer.onTaskComplete(entryId2, state);
          continue;
        }
        // folders are always hardlinked to keep them up-to-date
        if (!isNewBunModules && !enableForceInstall(installer.manager!.options.enable)) {
          const storePath = caught(
            (): Pinned<GenericPath<Pinned<HeapBackend>>> => installer.absRealStorePath(entryId2, Which.Final),
            ThrownSysErrorError,
          );
          if (!(storePath instanceof ThrownSysErrorError)) {
            const src = caught(() => Dir.open(folder), ThrownSysErrorError);
            const dest = caught((): Pinned<Dir> => Dir.open(storePath.asSlice()), ThrownSysErrorError);
            if (!(src instanceof ThrownSysErrorError) && !(dest instanceof ThrownSysErrorError)) {
              try {
                try {
                  if (isLinkedFolder(src, dest)) {
                    installer.startRelinkTask(entryId2);
                    continue;
                  }
                } finally {
                  dest.drop();
                }
              } finally {
                src.drop();
              }
            }
          }
        }
        startTask(installer, entryId2);
      } else if (
        pkgRes.tag === TAG_Npm ||
        pkgRes.tag === TAG_Git ||
        pkgRes.tag === TAG_Github ||
        (pkgRes.tag as u8) === TAG_LocalTarball ||
        (pkgRes.tag as u8) === TAG_RemoteTarball
      ) {
        const result = caught((): PatchInfo => installer.packagePatchInfo(pkgId), ThrownTaskError);
        if (result instanceof ThrownTaskError) {
          const err: TaskError = result.error;
          installer.onTaskFail(entryId2, err);
          continue;
        }
        const patchInfo: PatchInfo = result as PatchInfo;
        const usesGlobalStore = installer.entryUsesGlobalStore(entryId2);
        let needsInstall: boolean =
          enableForceInstall(installer.manager!.options.enable) ||
          (isNewBunModules && !usesGlobalStore) ||
          (patchInfo as PatchInfo).kind === PatchInfoKind.Remove;
        if (!needsInstall) {
          block2: {
            // A freshly-created `node_modules/.bun` only implies the
            // *project-local* entries are missing; global virtual-
            // store entries persist across `rm -rf node_modules` and
            // should still take the cheap symlink-only path.
            if (usesGlobalStore) {
              // Global entries are built under a per-process
              // staging path and renamed into place as the
              // final step, so the directory existing at its
              // final path is the completeness signal.
              let holds: boolean;
              try {
                const globalStoreEntryPath = pinned(installer.globalStoreEntryPath(entryId2, Which.Final));
                holds = directoryExistsAt(fdCwd(), globalStoreEntryPath.asSlice());
              } catch (e) {
                if (!(e instanceof ThrownSysErrorError)) throw e;
                holds = false;
              }
              needsInstall = !holds;
              break block2;
            }
            // Likewise, the package directory appears here only once fully linked.
            const result = caught(
              (): Pinned<GenericPath<Pinned<HeapBackend>>> => installer.absLocalStoreEntryPath(entryId2),
              ThrownSysErrorError,
            );
            if (!!(result instanceof ThrownSysErrorError)) {
              needsInstall = true;
              break block2;
            }
            const storePath = result as Pinned<GenericPath<Pinned<HeapBackend>>>;
            zStrLen(storePath.asSlice());
            storePath.push(letters("node_modules"));
            storePath.push(stringSlice(pkgName, stringBuf));
            const hashBuf: Bytes = zeros(26);
            const marker: Bytes = installedMarker(pkgRes.tag, patchInfo, hashBuf);
            // `exists` follows the link of an entry that left the global store.
            const made = pinned(storePath.pushScoped(marker));
            let holds: boolean;
            try {
              holds = !existsZ(made.path.asSlice());
            } finally {
              made.drop();
            }
            if (holds) {
              needsInstall = true;
              break block2;
            }
            // Like the hoisted linker, replace a tarball copy that holds other bytes than bun.lock pins.
            if ((pkgRes.tag as u8) === TAG_LocalTarball || (pkgRes.tag as u8) === TAG_RemoteTarball) {
              const tagPath = pinned(storePath.pushScoped(BUN_TAG));
              try {
                const result = caught((): Pinned<Buf> => File.readFromFd(fdCwd(), tagPath.path.asSlice()), ThrownSysErrorError);
                const isCurrent =
                  !(result instanceof ThrownSysErrorError) &&
                  tarballTagMatches(
                    result.bytes(),
                    multiArrayListItemsMeta(pkgs)[pkgId].integrity,
                    skipsVerify(installer.manager!, pkgRes.tag),
                  );
                if (!isCurrent) {
                  needsInstall = true;
                  break block2;
                }
              } finally {
                tagPath.drop();
              }
            }
            // The `..` check below does not work on Windows, which removes `..`
            // from a path before it follows links.
            // `..` goes up from a symlink's target. If part of this path is a link
            // out of the store, going back up does not reach `node_modules/.bun`.
            const up: Bytes = containsChar(stringSlice(pkgName, stringBuf), ch("/")) ? letters("../../../..") : letters("../../..");
            storePath.push(up);
            const result2 = caught((): Pinned<Stat> => stat(storePath.asSlice()), ThrownSysErrorError);
            let holds2: boolean;
            if (!(result2 instanceof ThrownSysErrorError)) {
              const st = result2 as Pinned<Stat>;
              holds2 = storeInode !== null && storeInode[0] === st.stDev && storeInode[1] === st.stIno;
            } else {
              holds2 = false;
            }
            needsInstall = !holds2;
          }
        }
        if (!needsInstall) {
          if (installer.manager!.options.offline === OfflineMode.Offline) installer.summary.offlineMisses.inPlace.push(pkgId);
          let state: CompleteState = CompleteState.Skipped;
          if (usesGlobalStore) {
            // Warm hit: the global virtual store already holds
            // this entry's files, dep symlinks, and bin links.
            // The only per-install work is the project-level
            // `node_modules/.bun/<storepath>` → global symlink.
            const result = caught(() => installer.linkProjectToGlobalStore(entryId2), ThrownSysErrorError);
            if (!(result instanceof ThrownSysErrorError) && result) {
              // The entry is new to this project and none of its tasks run, so
              // its blocked scripts are counted here.
              const blocked = Task.countBlockedScripts(installer, entryId2, Which.Final);
              installer.tasks[newIdGet(entryId2)].blockedScripts = blocked;
              state = CompleteState.Success;
            } else if (!(!(result instanceof ThrownSysErrorError) && !result)) {
              if (!(result instanceof ThrownSysErrorError)) unreachable();
              const err = result.error;
              installer.onTaskFail(entryId2, { kind: TaskErrorKind.SymlinkDependencies, value: err });
              continue;
            }
          }
          installer.linkToHiddenNodeModules(entryId2);
          if (!usesGlobalStore) {
            installer.startRelinkTask(entryId2);
            continue;
          }
          installer.setStep(entryId2, Step.Done);
          installer.onTaskComplete(entryId2, state);
          continue;
        }
        // Downloads only produce the unpatched folder; `applyPackagePatch` derives the rest.
        const cacheSubpathZ: Bytes = installer.cachedFolderName(folderNameBuf.buf, entryId2, null);
        const cacheDir = packageManagerGetCacheDirectory(installer.manager!).handle.fd;
        const preinstallState = getPreinstallState(installer.manager!, pkgId);
        let missingFromCache: boolean;
        if (zStrIsEmpty(cacheSubpathZ)) {
          // A tarball's cache entry has no name until extraction records its
          // integrity.
          missingFromCache = true;
        } else if (preinstallState === PreinstallState.Done) {
          missingFromCache = false;
        } else {
          const exists = isPackageInCacheAt(cacheDir, cacheSubpathZ, pkgRes.tag);
          if (exists) setPreinstallState(installer.manager!, pkgId, PreinstallState.Done);
          missingFromCache = !exists;
        }
        if (!missingFromCache) {
          const result = failureOf(() => installer.applyPackagePatch(entryId2, patchInfo), ThrownTaskError);
          if (!(result instanceof ThrownTaskError)) {
            startTask(installer, entryId2);
          } else {
            const err: TaskError = result.error;
            installer.onTaskFail(entryId2, err);
          }
          continue;
        }
        const ctx: TaskCallbackContext = {
          kind: TaskCallbackContextKind.IsolatedPackageInstallContext,
          value: entryId2,
        };
        const result2 = failureOf(
          () => enqueueInstallTask(installer.manager!, depId, pkgId, ctx, patchInfoNameAndVersionHash(patchInfo)),
          ThrownForTarballError,
        );
        if (!!(result2 instanceof ThrownForTarballError)) {
          if (result2 instanceof ThrownForTarballError && result2.error === ForTarballError.OutOfMemory) unreachable();
          if (
            result2 instanceof ThrownForTarballError &&
            (result2.error === ForTarballError.AlreadyFailed || result2.error === ForTarballError.Offline)
          ) {
            installer.onDownloadNotQueued(entryId2);
          } else {
            if (!(result2 instanceof ThrownForTarballError && result2.error === ForTarballError.InvalidURL)) unreachable();
            const err = result2.error;
            outputErr(forTarballErrorName(err), "failed to enqueue {} for download: {}@{}", [
              (pkgRes.tag as u8) === TAG_Npm ? "package" : (pkgRes.tag as u8) === TAG_Github ? "github package" : "tarball",
              asUtf8(stringSlice(pkgName, stringBuf)),
              formatted(f => escapeControlCharsFmt(forTerminal(pkgRes.fmt(stringBuf, PathSep.Auto)), f, redactedFmt)),
            ]);
            flush();
            if (enableFailEarly(installer.manager!.options.enable)) exit(1);
            installer.setStep(entryId2, Step.Done);
            installer.onTaskComplete(entryId2, CompleteState.Fail);
          }
        }
      } else {
        // this is `uninitialized` or `singleFileModule`.
        installer.setStep(entryId2, Step.Done);
        installer.onTaskComplete(entryId2, CompleteState.Skipped);
      }
    }
    if (pendingTaskCount(installer.manager!) > 0) {
      const wait = pinned(new Wait(installer, null));
      flush();
      while (!wait.isDone()) {
        const manager = wait.installer.manager!;
        eventLoopHandleTick(manager.eventLoop, null);
      }
      const err = wait.err;
      if (err !== null) {
        outputErr(errorErrNameName(err), "failed to install packages", [""]);
        exit(1);
      }
    }
    waitGroupWait();
    installer.relinkBinsOfMembersWithScripts();
    installer.unlinkLeftOutEntries();
    installer.warnLeftOutLinks();
    installer.recordUpdateRequestTrust();
    const manager = installer.manager!;
    if (logLevelShowProgress(manager.options.logLevel)) {
      manager.progress.end();
      manager.progress.become(Progress.default());
    }
    manager.scriptsNode = null;
    manager.downloadsNode = null;
    const summary = pinned(installer.summary.moved());
    installer.summary.become(Summary.default());
    const old = pinned(installer.installed.moved());
    installer.installed.become(DynamicBitSet.default());
    summary.successfullyInstalled = old;
    return summary.moved();
  } finally {
    if (installerLives) dropInstaller(installer);
  }
}

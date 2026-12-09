"use on demand";
"use among threads";
import { bytesOf32, zeros } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, kept } from "../../../rust/bytes.ts";
import { Ref, orderOf, unreachable } from "../../../rust/core.ts";
import { displayed, formatted } from "../../../rust/formatting.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { rotateLeftU64 } from "../../../rust/integers.ts";
import { ThrownUsize, anyFrom, either } from "../../../rust/lists.ts";
import { type Aim, Ptr, ToPlace, aim, aimed } from "../../../rust/pointers.ts";
import { Records, recordsMade, recordsOver } from "../../../rust/records.ts";
import { Vec, filled, isSameList, pinned, roomy, searchBy, sortPart, vecOf } from "../../../rust/vec.ts";
import { letters, load32, subarray, u64, wrapU64 } from "dough";
import { LOC_EMPTY, type Log, type Source } from "../../ast/index.ts";
import { PathSep, escapeControlCharsFmt_RedactedBStr, forTerminal } from "../../bun-core/fmt.ts";
import { crash, resultUnwrapOrOom } from "../../bun-core/global.ts";
import { Destination, errGeneric, printTintedTo } from "../../bun-core/output.ts";
import { MAX_PATH_BYTES, zStrLen } from "../../bun-core/util.ts";
import {
  ArrayHashMap,
  AutoContext,
  arrayHashMapU32UnitAutoContextDefault_Default,
  autoContextEql_U64,
  autoContextHash_U64,
} from "../../collections/array-hash-map.ts";
import { DynamicBitSet } from "../../collections/bit-set.ts";
import { type LinearFifo, MultiArrayListBuilderEntry } from "../../collections/index.ts";
import { sortIndicesUnstable } from "../../collections/index-sort.ts";
import {
  type AutoHashContext,
  HashMap,
  type Keys,
  MapEntryKind,
  OfAutoHashContext18,
  OfAutoHashContext19,
  autoHashContextCtxEql_U32AndU32,
  autoHashContextCtxEql_U32AndU64,
  autoHashContextCtxHash_U32AndU32,
  autoHashContextCtxHash_U32AndU64,
} from "../../collections/zig-hash-map.ts";
import { idEq, u64Hash } from "../../common/answers.ts";
import type { OfFillItems } from "../../common/manuals.ts";
import { ownNext } from "../../common/traits.ts";
import {
  type Dependency,
  DependencyVersionTag,
  DependencyVersionValueKind,
  ExternalSlice,
  architectureIsMatch,
  behaviorIsBundled,
  behaviorIsOptional,
  behaviorIsOptionalPeer,
  behaviorIsPeer,
  behaviorIsPlaced,
  behaviorIsWorkspace,
  libcForDependency,
  operatingSystemIsMatch,
} from "../../install-types/resolver-hooks.ts";
import { isSafeInstallFolderName } from "../dependency.ts";
import { invalid_dependency_id, invalid_package_id } from "../index.ts";
import { DepSorter, type Lockfile } from "../lockfile.ts";
import { resolvePeerDepVersionBased } from "./bun.lock.ts";
import {
  multiArrayListItemsDependencies as package_MultiArrayListItemsDependencies,
  multiArrayListItemsMeta,
  multiArrayListItemsName,
  multiArrayListItemsNameHash,
  multiArrayListItemsResolution,
  multiArrayListItemsResolutions,
} from "./package.ts";
import { skipsLinkToPrunedWorkspace } from "./pruned-workspaces.ts";
import type { Linked } from "./reachable.ts";
import { aliasIsSafeInstallTarget } from "../package-installer.ts";
import { WorkspaceFilter } from "../package-manager.ts";
import { logLevelIsVerbose } from "../package-manager/package-manager-options.ts";
import type { PackageManager } from "../package-manager/process-dependency-list.ts";
import { TAG_Folder, TAG_Npm, TAG_Symlink, TAG_Workspace } from "../resolution.ts";
import { BorrowedBuf } from "../../model/core/io/borrowed-buf.ts";
import { GenericPath } from "../../paths/path.ts";
import type { HeapBackend } from "../../paths/path-backend.ts";
import { toPortableInPlace } from "../../paths/portable.ts";
import { parentRefGet } from "../../ptr/index.ts";
import { stringEql, stringFmt, stringSlice } from "../../semver/index.ts";

export class ToIdOfTree extends Ptr<u32> {
  constructor(private readonly it: Pinned<Tree>) {
    super();
  }

  get(): u32 {
    return this.it.id;
  }

  set(x: u32): void {
    this.it.id = x;
  }
}

export class ToParentOfTree extends Ptr<u32> {
  constructor(private readonly it: Pinned<Tree>) {
    super();
  }

  get(): u32 {
    return this.it.parent;
  }

  set(x: u32): void {
    this.it.parent = x;
  }
}

function filled341U32(x: u32): Lasting<u32[]> {
  "use inline";
  return pinned(new Room341U32(new Array<u32>(341).fill(x))).all;
}

export class Tree implements Value {
  constructor(
    public id: u32,
    public dependencyId: u32,
    public parent: u32,
    public dependencies: ExternalSlice<u32>,
  ) {}

  moved(): Tree {
    return new Tree(this.id, this.dependencyId, this.parent, this.dependencies);
  }

  become(this: Pinned<Tree>, other: Tree): void {
    this.id = other.id;
    this.dependencyId = other.dependencyId;
    this.parent = other.parent;
    this.dependencies = other.dependencies;
  }

  copy(): Tree {
    return new Tree(this.id, this.dependencyId, this.parent, this.dependencies);
  }

  static default(): Tree {
    return new Tree(INVALID_ID, invalid_dependency_id, /* parent */ INVALID_ID, /* dependencies */ ExternalSlice.default2());
  }

  folderName(this: Pinned<Tree>, deps: Lasting<Pinned<Dependency>[]>, buf: Bytes): Bytes {
    "use inline";
    const depId = this.dependencyId;
    if (depId === invalid_dependency_id) return NOTHING;
    return stringSlice(deps[depId].name, buf);
  }

  /**
   * Returns true if this tree belongs to a workspace that has no symlink in the root
   * `node_modules`, because `hoistDependency` gave its name to one of the root's dependencies.
   */
  isUnlinkedMember(
    this: Pinned<Tree>,
    trees: Lasting<Tree[]>,
    hoistedDependencies: Lasting<u32[]>,
    deps: Lasting<Pinned<Dependency>[]>,
  ): boolean {
    if (this.parent === INVALID_ID) return false;
    const at = this.dependencyId;
    if (at >= deps.length) return false;
    const dep = deps[at];
    if (!(behaviorIsWorkspace(dep.behavior) && dep.version.tag() === DependencyVersionTag.Workspace)) return false;
    const dependencyId = this.dependencyId;
    return !trees[this.parent].dependencies.get<u32>(hoistedDependencies).includes(dependencyId);
  }

  toExternal(this: Pinned<Tree>): Bytes {
    const out = zeros(20);
    out.set(bytesOf32(this.id));
    out.set(bytesOf32(this.dependencyId), 4);
    out.set(bytesOf32(this.parent), 8);
    out.set(bytesOf32(this.dependencies.off), 12);
    out.set(bytesOf32(this.dependencies.len), 16);
    return kept(out);
  }

  static toTree(out: Bytes): Tree {
    "use inline";
    return new Tree(
      /* id */ load32(out, 0),
      /* dependencyId */ load32(out, 4),
      /* parent */ load32(out, 8),
      /* dependencies */ ExternalSlice.new(load32(out, 12), load32(out, 16)),
    );
  }

  processSubtree<METHOD extends BuilderMethod>(
    this: Pinned<Tree>,
    dependencyId: u32,
    hoistRootId: u32,
    builder: Pinned<Builder<METHOD>>,
  ): void {
    const parentPkgId = dependencyId === ROOT_DEP_ID ? 0 : builder.resolutions[dependencyId];
    const resolutionList = builder.resolutionLists[parentPkgId];
    if (resolutionList.len === 0) return;
    // This dependency links back to a workspace package from inside that package's own tree.
    // The ancestor tree already places what the workspace package needs.
    if (
      dependencyId !== ROOT_DEP_ID &&
      !behaviorIsWorkspace(builder.dependencies[dependencyId].behavior) &&
      multiArrayListItemsResolution(builder.getLockfile().packages)[parentPkgId].tag === TAG_Workspace
    ) {
      let treeId: u32 = this.id;
      while (treeId !== INVALID_ID) {
        const tree = pinned(multiArrayListItemsTree(builder.list)[treeId].copy());
        const at = tree.dependencyId;
        if (at < builder.resolutions.length && builder.resolutions[at] === parentPkgId) return;
        treeId = tree.parent;
      }
    }
    const period = repeatingPeriod(builder.list, this.id, dependencyId);
    if (period !== null) builder.crashOnEndlessNesting(this.id, dependencyId, period);
    // @truncate
    const row = pinned(
      new BuilderEntry(
        new Tree(/* id */ builder.list.len >>> 0, dependencyId, /* parent */ this.id, /* dependencies */ ExternalSlice.default2()),
        new Vec<u32>(),
      ),
    );
    builder.list.tree.push(row.tree.copy());
    builder.list.dependencies.push(row.dependencies.moved());
    builder.list.len++;
    const nextId = (builder.list.len - 1) >>> 0;
    // A self-contained workspace is a hoisting barrier: nothing below it may be
    // placed above its own node_modules.
    const hoistRootId2 =
      dependencyId !== ROOT_DEP_ID &&
      behaviorIsWorkspace(builder.dependencies[dependencyId].behavior) &&
      builder.selfContained.all().includes(parentPkgId)
        ? nextId
        : hoistRootId;
    const shipped = builder.shippedRows.containsKey([this.id, dependencyId], autoHashContextCtxHash_U32AndU32);
    builder.inShippedFolder = shipped;
    const firstWalk = !builder.walked.isSet(parentPkgId);
    builder.walked.set(parentPkgId);
    // Copied out, so that neither keeps `builder` borrowed.
    const lockfileRef = builder.lockfile;
    const lockfile = parentRefGet(lockfileRef);
    const pkgs = lockfile.packages;
    const pkgResolutions = multiArrayListItemsResolution(pkgs);
    const dependencies = builder.dependencies;
    builder.sortBuf.length = 0;
    const from = resolutionList.off;
    const end = resolutionList.end();
    for (let item = from; item < end; item++) builder.sortBuf.push(item);
    const sorter = new DepSorter(lockfile);
    sortIndicesUnstable(builder.sortBuf.all(), (a, b) => {
      if (sorter.isLessThan(a, b)) return -1;
      if (sorter.isLessThan(b, a)) return 1;
      return 0;
    });
    const builderEnd = builder.sortBuf.length;
    outer: for (let sortIdx = 0; sortIdx < builderEnd; sortIdx++) {
      const depId = builder.sortBuf.room[sortIdx];
      const boundByVersion = builder.bindPeer(depId);
      const pkgId = builder.resolutions[depId];
      const dependency = dependencies[depId];
      // Unresolved packages already had their chance to resolve. Bundled ones are still kept.
      if (builder.method === BuilderMethod.Filter && !shipped && !behaviorIsBundled(dependency.behavior) && pkgId === invalid_package_id)
        continue;
      if (builder.olderLayout && !shipped && builder.linkedRows()?.leavesOut(depId, parentPkgId) === true) continue;
      // Returns true if resolving `depId` to `resId` doesn't need another pass. Nothing
      // reads a resolution before the first walk of the package that lists it, so another
      // pass would give the same result.
      let hoisted: HoistDependencyResult;
      block: {
        // don't hoist if it's a folder dependency or a bundled dependency.
        if (behaviorIsBundled(dependency.behavior)) {
          builder.bundlePlaced = true;
          hoisted = { kind: HoistDependencyResultKind.Placement, id: nextId, bundled: true };
          break block;
        }
        if (pkgId === invalid_package_id) {
          // skip unresolvable dependencies. An unbound peer binds to the nearest copy.
          if (!behaviorIsPeer(dependency.behavior)) continue;
        } else if (pkgResolutions[pkgId].tag === TAG_Folder) {
          // A peer an ancestor edge already provides dedupes instead of nesting
          // a second copy of the folder.
          if (behaviorIsPeer(dependency.behavior)) {
            const provided = Tree.hoistDependency(nextId, hoistRootId2, pkgId, depId, resolutionList, builder, true);
            if (provided.kind === HoistDependencyResultKind.Hoisted || provided.kind === HoistDependencyResultKind.Served) {
              hoisted = provided;
              break block;
            }
          }
          // Folder packages never hoist, so a cycle between them would nest forever.
          let treeId: u32 = nextId;
          while (treeId !== INVALID_ID) {
            const tree = pinned(multiArrayListItemsTree(builder.list)[treeId].copy());
            const ancestorDepId = tree.dependencyId;
            if (
              ancestorDepId < dependencies.length &&
              builder.resolutions[ancestorDepId] === pkgId &&
              dependencies[ancestorDepId].nameHash === dependency.nameHash
            )
              continue outer;
            treeId = tree.parent;
          }
          // It's its own hoist root, so it stays in this tree and only dedupes against a
          // sibling with the same name.
          hoisted = Tree.hoistDependency(nextId, nextId, pkgId, depId, resolutionList, builder, true);
          break block;
        }
        hoisted = Tree.hoistDependency(nextId, hoistRootId2, pkgId, depId, resolutionList, builder, true);
      }
      switch (hoisted.kind) {
        case HoistDependencyResultKind.DependencyLoop:
        case HoistDependencyResultKind.Hoisted:
          continue;
        case HoistDependencyResultKind.Served: {
          const resId2 = hoisted.value;
          // A dependency has one resolution, however many times its package is placed.
          // The first placement decides it, as in `Rebind`.
          if (firstWalk && boundByVersion) builder.served.push([depId, resId2]);
          break;
        }
        case HoistDependencyResultKind.Contested: {
          const id = hoisted.id;
          builder.contested.insertTrue([id, dependency.nameHash], true, autoHashContextCtxEql_U32AndU64);
          // The dependency gets no row but still gets a tree, so its own dependencies are
          // placed in case `keepLinkedRows` picks it.
          if (
            builder.contestedRows.insertTrue([id, depId], true, autoHashContextCtxEql_U32AndU32) === null &&
            builder.resolutionLists[pkgId].len > 0
          )
            builder.queue.writeItem(new FillItem(id, depId, hoistRootId2));
          break;
        }
        case HoistDependencyResultKind.Resolve: {
          const resId2 = hoisted.value;
          // As in `Rebind`, only the first walk resolves an optional peer. Resolved on a
          // later walk, it would get its own copy at the package's first placement.
          if (firstWalk || !behaviorIsOptionalPeer(dependency.behavior)) {
            builder.resolutions[depId] = resId2;
            // Once resolved, it may get a copy of its own next to a peer of `resId`.
            const holds =
              firstWalk &&
              !builder.bundlePlaced &&
              Tree.hoistDependency(nextId, hoistRootId2, resId2, depId, resolutionList, builder, true).kind ===
                HoistDependencyResultKind.Hoisted;
            if (!holds) builder.lateBoundPeer = true;
          }
          break;
        }
        case HoistDependencyResultKind.ResolveReplace: {
          const { id, depId: replaced } = hoisted;
          builder.replacedRow = true;
          // A replaced workspace package keeps its resolution and only loses its symlink.
          // Its tree is already queued, and holds the dependencies that cannot hoist.
          if (!behaviorIsWorkspace(dependencies[replaced].behavior)) {
            builder.lateBoundPeer = true;
            builder.resolutions[replaced] = pkgId;
            builder.bindPendingPeers(dependency.nameHash, pkgId);
          }
          const all = multiArrayListItemsDependenciesMut(builder.list)[id].all();
          for (let i = 0; i < all.length; i++) if (all[i] === replaced) all[i] = depId;
          const i = builder.placed.getIndex([id, dependency.nameHash], PlaceContext.ctxHash, PlaceContext.ctxEql);
          let placed: Aim<u32> | null;
          if (i !== null) {
            placed =
              builder.placed.slots.room[i] !== null
                ? new ToPlace<u32>(
                    () => builder.placed.slots.room[i]![1],
                    x2 => {
                      builder.placed.slots.room[i] = [builder.placed.slots.room[i]![0], x2];
                    },
                  )
                : null;
          } else {
            placed = null;
          }
          if (placed !== null) {
            if (aimed<u32>(placed) === replaced) aim<u32>(placed, depId);
          }
          builder.shippedRows.remove_2([id, replaced]);
          if (shipped) builder.shippedRows.insertTrue([id, depId], true, autoHashContextCtxEql_U32AndU32);
          if (builder.resolutionLists[pkgId].len > 0) builder.queue.writeItem(new FillItem(id, depId, hoistRootId2));
          break;
        }
        case HoistDependencyResultKind.Rebind: {
          const resId2 = hoisted.value;
          // A dependency has one resolution, however many times its package is placed.
          // The first placement decides it, and that is the same one in every pass.
          if (firstWalk) {
            builder.resolutions[depId] = resId2;
            const holds =
              firstWalk &&
              !builder.bundlePlaced &&
              Tree.hoistDependency(nextId, hoistRootId2, resId2, depId, resolutionList, builder, true).kind ===
                HoistDependencyResultKind.Hoisted;
            if (!holds) builder.lateBoundPeer = true;
          }
          break;
        }
        case HoistDependencyResultKind.ResolveLater: {
          // an unresolved peer that deduplicated with another one. save it to resolve it
          // later if it's possible to resolve it.
          const entry = pinned(
            builder.pendingPeers.getOrPut(dependency.nameHash, u64Hash, idEq, arrayHashMapU32UnitAutoContextDefault_Default),
          );
          if (!entry.foundExisting) entry.valuePtr.become(ArrayHashMap.default2<u32, true, AutoContext, typeof AutoContext>(AutoContext));
          entry.valuePtr.putAutoContext(depId, true);
          break;
        }
        case HoistDependencyResultKind.Placement: {
          const { id, bundled } = hoisted;
          // The package also lists this name as a regular dependency, and loads that copy
          // wherever it was placed. A copy for the peer would shadow it.
          if (behaviorIsPeer(dependency.behavior) && !bundled) {
            const ref: Gc<Ref<[u32, u32]>> = new Ref<[u32, u32]>([resolutionList.off, resolutionList.end()]);
            const refFrom = ref.value[0];
            const end = ref.value[1];
            let own: u32 | null = null;
            for (let item = refFrom; item < end; item++) {
              const ownRow = dependencies[item];
              if (
                ownRow.nameHash === dependency.nameHash &&
                !behaviorIsPeer(ownRow.behavior) &&
                builder.resolutions[item] !== invalid_package_id
              ) {
                own = item;
                break;
              }
            }
            if (own !== null) {
              const ownPkgId = builder.resolutions[own];
              const ownBehavior = dependencies[own].behavior;
              const buf = lockfile.buffers.stringBytes.bytes();
              // Recorded under the same conditions as a `Served` result.
              if (
                firstWalk &&
                boundByVersion &&
                !behaviorIsOptional(ownBehavior) &&
                !behaviorIsBundled(ownBehavior) &&
                pkgResolutions[ownPkgId].satisfiesDependencyVersion(lockfile.catalogs.resolveRange(buf, dependency), buf, buf)
              )
                builder.served.push([depId, ownPkgId]);
              continue;
            }
          }
          // Only a placed row becomes a folder name. For an unresolved dependency,
          // enqueue already reported the name.
          const dependencyName = stringSlice(dependency.name, lockfile.buffers.stringBytes.bytes());
          if (pkgId !== invalid_package_id && dependencyName.length !== 0 && !aliasIsSafeInstallTarget(dependencyName)) {
            builder.log.addErrorFmt<Pinned<Source> | null>(
              null,
              LOC_EMPTY,
              `invalid dependency name "${formatted(f => escapeControlCharsFmt_RedactedBStr(forTerminal<Bytes>(dependencyName), f))}"`,
            );
            continue;
          }
          multiArrayListItemsDependenciesMut(builder.list)[id].push(depId);
          const placed = builder.placed.getOrPutU32([id, dependency.nameHash]);
          if (!placed.foundExisting) aim<u32>(placed.valuePtr, depId);
          const all = multiArrayListItemsTreeMut(builder.list);
          all[id].dependencies = all[id].dependencies.withLen((all[id].dependencies.len + 1) >>> 0);
          if ((builder.method as BuilderMethod) === BuilderMethod.Filter && (shipped || bundled))
            builder.shippedRows.insertTrue([id, depId], true, autoHashContextCtxEql_U32AndU32);
          // if it's bundled, start a new hoist root
          if (pkgId !== invalid_package_id && builder.resolutionLists[pkgId].len > 0)
            builder.queue.writeItem(new FillItem(id, depId, bundled ? id : hoistRootId2));
          break;
        }
      }
    }
    if (pinned(multiArrayListItemsTree(builder.list)[nextId].copy()).dependencies.len === 0) {
      let builderEntry: Pinned<BuilderEntry> | null;
      if (builder.list.len > 0) {
        const x = pinned(
          new BuilderEntry(
            builder.list.tree.room[builder.list.len - 1].copy(),
            builder.list.dependencies.room[builder.list.len - 1].moved(),
          ),
        );
        builder.list.tree.length--;
        builder.list.dependencies.length--;
        builder.list.len--;
        builderEntry = x;
      } else {
        builderEntry = null;
      }
    }
  }

  static hoistDependency<AS_DEFINED extends Exact<boolean>, METHOD extends BuilderMethod>(
    selfId: u32,
    hoistRootId: u32,
    packageId: u32,
    inputDepId: u32,
    inputDepRange: ExternalSlice<u32>,
    builder: Pinned<Builder<METHOD>>,
    asDefined: AS_DEFINED,
  ): HoistDependencyResult {
    const deps = builder.dependencies;
    const dependency = deps[inputDepId];
    const this_ = pinned(multiArrayListItemsTree(builder.list)[selfId].copy());
    this_.dependencies.get<u32>(multiArrayListItemsDependencies(builder.list)[selfId].all());
    if (
      !asDefined &&
      builder.peerProbes.first.length !== 0 &&
      builder.peerProbes.isHiddenBy(parentRefGet(builder.lockfile), deps, builder.resolutions, builder.placed, this_.id)
    ) {
      // 3
      return { kind: HoistDependencyResultKind.DependencyLoop };
    }
    const depId = builder.placed.get([this_.id, dependency.nameHash], PlaceContext.ctxHash, PlaceContext.ctxEql);
    if (depId !== null) {
      const dep = deps[depId];
      const resId = builder.resolutions[depId];
      // A dependency that Bun installs never resolves to a row that a tarball ships. The
      // exception is a peer, which shares the bundled copy.
      if (
        builder.method === BuilderMethod.Filter &&
        !builder.inShippedFolder &&
        packageId !== invalid_package_id &&
        !(behaviorIsPeer(dependency.behavior) && behaviorIsBundled(dep.behavior)) &&
        builder.shippedRows.containsKey([this_.id, depId], autoHashContextCtxHash_U32AndU32)
      ) {
        // 3
        return { kind: HoistDependencyResultKind.DependencyLoop };
      }
      if (
        !builder.contested.isEmpty() &&
        !inputDepRange.contains(depId) &&
        builder.contested.containsKey([this_.id, dependency.nameHash], autoHashContextCtxHash_U32AndU64)
      ) {
        // 3
        return { kind: HoistDependencyResultKind.DependencyLoop };
      }
      // The copy that a tarball ships stays in this folder, whether or not it's resolved.
      if (resId === invalid_package_id && behaviorIsBundled(dep.behavior)) {
        // 3
        return { kind: HoistDependencyResultKind.DependencyLoop };
      }
      if (resId === invalid_package_id && packageId === invalid_package_id) {
        // both peers will need to be resolved if they can resolve later.
        // remember input package_id and dependency for later
        return { kind: HoistDependencyResultKind.ResolveLater };
      }
      if (resId === invalid_package_id) return { kind: HoistDependencyResultKind.ResolveReplace, id: this_.id, depId };
      if (packageId === invalid_package_id) {
        // resolve peer to `builder.resolutions[dep_id]`
        // 1
        return { kind: HoistDependencyResultKind.Resolve, value: resId };
      }
      if (resId === packageId) {
        // this dependency is the same package as the other, hoist
        // 1
        return { kind: HoistDependencyResultKind.Hoisted };
      }
      // Every platform installs such a dependency, unless an option like `--omit` skips it.
      if (inputDepRange.contains(depId)) {
        // Only a bun.lockb from Bun 1.4 or older has a tag of a workspace's name as a
        // registry version. Their hoisted linker linked the workspace.
        if ((builder.method as BuilderMethod) === BuilderMethod.Filter && behaviorIsWorkspace(dep.behavior)) {
          const x = dependency.version.value;
          if (x.kind === DependencyVersionValueKind.DistTag) {
            const distTag = x.value;
            if (stringEql(distTag.name, dependency.name, builder.buf(), builder.buf())) {
              // 1
              return { kind: HoistDependencyResultKind.Hoisted };
            }
          }
        }
        // A root dependency named like a workspace package takes `node_modules/<name>` from
        // it, unless an earlier dependency group resolves to the workspace package.
        let workspace = behaviorIsWorkspace(dep.behavior);
        if (workspace) {
          const ref: Gc<Ref<[u32, u32]>> = new Ref<[u32, u32]>([inputDepRange.off, inputDepId]);
          const from = ref.value[0];
          const end = ref.value[1];
          workspace = !anyFrom(from, end, i => {
            const row = deps[i];
            return (
              row.nameHash === dependency.nameHash &&
              !behaviorIsWorkspace(row.behavior) &&
              !behaviorIsPeer(row.behavior) &&
              builder.resolutions[i] === resId
            );
          });
        }
        if (workspace) return { kind: HoistDependencyResultKind.ResolveReplace, id: this_.id, depId };
        // The package's own dependency of this name is always installed, so the peer
        // resolves to it.
        if (
          behaviorIsPeer(dependency.behavior) &&
          !behaviorIsOptionalPeer(dependency.behavior) &&
          !behaviorIsOptional(dep.behavior) &&
          !behaviorIsBundled(dep.behavior)
        ) {
          const range = builder.getLockfile().catalogs.resolveRange(builder.buf(), dependency);
          const resolution = multiArrayListItemsResolution(builder.getLockfile().packages)[resId];
          const npm = range.tryNpm();
          if (npm !== null && resolution.tag === TAG_Npm && npm.version.satisfies(resolution.npm().version, builder.buf(), builder.buf())) {
            // 1
            return { kind: HoistDependencyResultKind.Served, value: resId };
          }
        }
        // The root's dependencies are being walked again, below a link to the project
        // itself. This workspace package already has its tree.
        if (behaviorIsWorkspace(dependency.behavior)) {
          // 1
          return { kind: HoistDependencyResultKind.Hoisted };
        }
        // same package lists this name in another dependency group
        if ((builder.method as BuilderMethod) === BuilderMethod.Filter) return { kind: HoistDependencyResultKind.Contested, id: this_.id };
        // 1
        return { kind: HoistDependencyResultKind.Hoisted };
      }
      // now we either keep the dependency at this place in the tree,
      // or hoist if peer version allows it
      if (behaviorIsPeer(dependency.behavior)) {
        // An override chose this peer's package, so an alias of a different package can't
        // stand in for it.
        const pkgNameHashes = multiArrayListItemsNameHash(builder.getLockfile().packages);
        if (pkgNameHashes[resId] !== pkgNameHashes[packageId] && builder.getLockfile().isOverriddenDependency(inputDepId)) {
          // 3
          // An optional peer's binding follows the dedupe, but only in the tree being saved.
          return { kind: HoistDependencyResultKind.DependencyLoop };
        }
        const isRootDependency = builder.getLockfile().isWorkspaceRootDependency(depId);
        const range = builder.getLockfile().catalogs.resolveRange(builder.buf(), dependency);
        const resolution = multiArrayListItemsResolution(builder.getLockfile().packages)[resId];
        const npm = range.tryNpm();
        if (npm !== null && resolution.tag === TAG_Npm && npm.version.satisfies(resolution.npm().version, builder.buf(), builder.buf())) {
          // A root dependency and the package's own dependency provide the name under
          // both the hoisted and the isolated linker, wherever the package is placed.
          if (!behaviorIsOptionalPeer(dependency.behavior)) {
            let holds: boolean = isRootDependency && !behaviorIsOptional(dep.behavior) && !behaviorIsBundled(dep.behavior);
            if (!holds) {
              let isOptionalPeer2 = !behaviorIsOptionalPeer(dependency.behavior);
              if (isOptionalPeer2) {
                const ref: Gc<Ref<[u32, u32]>> = new Ref<[u32, u32]>([inputDepRange.off, inputDepRange.end()]);
                const from = ref.value[0];
                const end = ref.value[1];
                isOptionalPeer2 = anyFrom(from, end, i => {
                  const ownRow = deps[i];
                  return (
                    ownRow.nameHash === dependency.nameHash &&
                    !behaviorIsPeer(ownRow.behavior) &&
                    !behaviorIsOptional(ownRow.behavior) &&
                    !behaviorIsBundled(ownRow.behavior) &&
                    builder.resolutions[i] === resId
                  );
                });
              }
              holds = isOptionalPeer2;
            }
            if (holds) {
              // 1
              return { kind: HoistDependencyResultKind.Served, value: resId };
            }
          }
          // 1
          return (builder.method as BuilderMethod) === BuilderMethod.Resolvable && behaviorIsOptionalPeer(dependency.behavior)
            ? { kind: HoistDependencyResultKind.Rebind, value: resId }
            : { kind: HoistDependencyResultKind.Hoisted };
        }
        // Root dependencies are manually chosen by the user. Allow them
        // to hoist other peers even if they don't satisfy the version
        if (isRootDependency) {
          // 1
          return (builder.method as BuilderMethod) === BuilderMethod.Resolvable && behaviorIsOptionalPeer(dependency.behavior)
            ? { kind: HoistDependencyResultKind.Rebind, value: resId }
            : { kind: HoistDependencyResultKind.Hoisted };
        }
      }
      // 3
      return { kind: HoistDependencyResultKind.DependencyLoop };
    }
    // this dependency was not found in this tree, try hoisting or placing in the next parent
    if (this_.parent !== INVALID_ID && this_.id !== hoistRootId) {
      if (asDefined)
        builder.peerProbes.begin(
          parentRefGet(builder.lockfile),
          deps,
          builder.resolutions,
          inputDepRange,
          packageId,
          behaviorIsPeer(dependency.behavior),
        );
      const id = Tree.hoistDependency(this_.parent, hoistRootId, packageId, inputDepId, inputDepRange, builder, false);
      // 1 or 2
      if (!asDefined || id.kind !== HoistDependencyResultKind.DependencyLoop) return id;
    }
    // Check whether the hoist root is a bundle. In the install tree, it's only one for the rows
    // that it ships.
    // A bundle's dependency stops here, but it must not shadow a package that other
    // dependencies resolve through this folder.
    if (((builder.method as BuilderMethod) === BuilderMethod.Resolvable || builder.inShippedFolder) && (this_.id as u32) === hoistRootId) {
      if (
        (builder.method as BuilderMethod) === BuilderMethod.Resolvable &&
        !asDefined &&
        Tree.hoistRootResolvesElsewhere(this_.id, packageId, dependency.nameHash, builder)
      ) {
        // 3
        return { kind: HoistDependencyResultKind.DependencyLoop };
      }
      // Copying the bundling package into its own bundle would recurse forever.
      if (
        this_.dependencyId < deps.length &&
        builder.resolutions[this_.dependencyId] === packageId &&
        deps[this_.dependencyId].nameHash === dependency.nameHash
      ) {
        // 1
        return { kind: HoistDependencyResultKind.Hoisted };
      }
    }
    // place the dependency in the current tree
    // 2
    return { kind: HoistDependencyResultKind.Placement, id: this_.id, bundled: false };
  }

  /**
   * Returns true if a dependency on `nameHash` that loading `bun.lock` would rebind to
   * `hoistRoot` really resolves to a different package.
   */
  static hoistRootResolvesElsewhere<METHOD extends BuilderMethod>(
    hoistRoot: u32,
    packageId: u32,
    nameHash: u64,
    builder: Pinned<Builder<METHOD>>,
  ): boolean {
    // An unbound optional peer has no entry in bun.lock. Once it's bound, `Lockfile.resolve`
    // hoists again.
    if (packageId === invalid_package_id) return false;
    const trees = multiArrayListItemsTree(builder.list);
    if (trees[hoistRoot].parent === INVALID_ID) return false;
    const entryLists = multiArrayListItemsDependencies(builder.list);
    const deps = builder.dependencies;
    const resolutions = builder.resolutions;
    const resolutionLists = builder.resolutionLists;
    const owner = resolutions[trees[hoistRoot].dependencyId];
    const pkgDeps = resolutionLists[owner];
    const ref: Gc<Ref<[u32, u32]>> = new Ref<[u32, u32]>([pkgDeps.off, pkgDeps.end()]);
    const from = ref.value[0];
    const end = ref.value[1];
    if (
      anyFrom(from, end, i => {
        const dep = deps[i];
        return dep.nameHash === nameHash && !behaviorIsBundled(dep.behavior) && (builder.peerByVersion(i) ?? resolutions[i]) !== packageId;
      })
    ) {
      return true;
    }
    let anyNested: boolean = false;
    const ownDeps = resolutionLists[owner];
    for (const pkgId of trees[hoistRoot].dependencies.get<u32>(entryLists[hoistRoot].all())) {
      if (!(ownDeps.contains(pkgId) && !behaviorIsBundled(deps[pkgId].behavior))) continue;
      const resolutionsPkgId = resolutions[pkgId];
      if (resolutionsPkgId === invalid_package_id) continue;
      const pkgDeps = resolutionLists[resolutionsPkgId];
      const ref: Gc<Ref<[u32, u32]>> = new Ref<[u32, u32]>([pkgDeps.off, pkgDeps.end()]);
      const refFrom = ref.value[0];
      const end = ref.value[1];
      if (
        anyFrom(refFrom, end, i => {
          const dep = deps[i];
          return (
            dep.nameHash === nameHash && !behaviorIsBundled(dep.behavior) && (builder.peerByVersion(i) ?? resolutions[i]) !== packageId
          );
        })
      ) {
        return true;
      }
      anyNested = true;
    }
    if (!anyNested) return false;
    const scope = pinned(vecOf<[u32, u32]>([[hoistRoot, owner]]));
    // The nested packages' own trees contain more of them. A tree always comes after its
    // parent.
    const from2 = hoistRoot + 1;
    for (let i = from2; i < trees.length; i++) {
      const tree = trees[i];
      const found =
        scope.all().find(([scopeId]) => {
          return scopeId === tree.parent;
        }) ?? null;
      if (found === null) continue;
      const parentOwner = found[1];
      if (!resolutionLists[parentOwner].contains(tree.dependencyId) || behaviorIsBundled(deps[tree.dependencyId].behavior)) continue;
      const treeOwner = resolutions[tree.dependencyId];
      const treeId = i >>> 0;
      // Until this pass walks a peer's package, `resolutions` holds what the last pass
      // wrote in `bindServedPeers`. Ask `peerByVersion` first, as `bindPeer` will.
      // Returns `treeOwner`'s regular dependencies that are placed in its own node_modules,
      // `treeId`.
      const ownDeps = resolutionLists[treeOwner];
      const all = trees[treeId].dependencies.get<u32>(entryLists[treeId].all());
      let holds: boolean = false;
      for (const item of all) {
        if (!(ownDeps.contains(item) && !behaviorIsBundled(deps[item].behavior))) continue;
        const pkgId = resolutions[item];
        if (pkgId === invalid_package_id) continue;
        const pkgDeps = resolutionLists[pkgId];
        const ref: Gc<Ref<[u32, u32]>> = new Ref<[u32, u32]>([pkgDeps.off, pkgDeps.end()]);
        const refFrom = ref.value[0];
        const end = ref.value[1];
        if (
          anyFrom(refFrom, end, i2 => {
            const dep = deps[i2];
            return (
              dep.nameHash === nameHash && !behaviorIsBundled(dep.behavior) && (builder.peerByVersion(i2) ?? resolutions[i2]) !== packageId
            );
          })
        ) {
          holds = true;
          break;
        }
      }
      if (holds) return true;
      scope.push([i >>> 0, treeOwner]);
    }
    return false;
  }
}

export const ROOT_DEP_ID: u32 = invalid_package_id - 1;

export const INVALID_ID: u32 = 0xffffffff;

export const TREE_INVALID_ID: u32 = INVALID_ID;

export function depthBufUninit(): Lasting<u32[]> {
  return filled341U32(0);
}

const enum HoistDependencyResultKind {
  DependencyLoop,
  Hoisted,
  /**
   * `Filter` only: the same package lists this name in another dependency group, which resolves
   * to a different package and already has the name's row in tree `id`.
   */
  Contested,
  Resolve,
  ResolveReplace,
  ResolveLater,
  /** `Hoisted`, plus the optional peer's slot now points at the version it deduplicated onto. */
  Rebind,
  /**
   * Like `Hoisted`, but the required peer was deduplicated onto this package instead of the one
   * it resolves to.
   */
  Served,
  Placement,
}
type HoistDependencyResult =
  | { readonly kind: HoistDependencyResultKind.DependencyLoop }
  | { readonly kind: HoistDependencyResultKind.Hoisted }
  | { readonly kind: HoistDependencyResultKind.Contested; readonly id: u32 }
  | { readonly kind: HoistDependencyResultKind.Resolve; readonly value: u32 }
  | { readonly kind: HoistDependencyResultKind.ResolveReplace; readonly id: u32; readonly depId: u32 }
  | { readonly kind: HoistDependencyResultKind.ResolveLater }
  | { readonly kind: HoistDependencyResultKind.Rebind; readonly value: u32 }
  | { readonly kind: HoistDependencyResultKind.Served; readonly value: u32 }
  | { readonly kind: HoistDependencyResultKind.Placement; readonly id: u32; readonly bundled: boolean };

export const enum IteratorPathStyle {
  /**
   * `relativePath` will have the form `node_modules/jquery/node_modules/zod`.
   * Path separators are platform.
   */
  NodeModules,
  /**
   * `relativePath` will have the form `jquery/zod`. Path separators are always
   * posix separators.
   */
  PkgPath,
}

export class TreeIteratorNodeModules<PATH_STYLE extends Exact<IteratorPathStyle>> implements Value {
  constructor(
    public treeId: u32,
    readonly path: Inline<Pinned<GenericPath<Pinned<HeapBackend>>>>,
    readonly trees: Lasting<Tree[]>,
    readonly hoistedDependencies: Lasting<u32[]>,
    readonly dependencies: Lasting<Pinned<Dependency>[]>,
    readonly stringBytes: Bytes,
    readonly depthStack: Lasting<u32[]>,
    readonly pathStyle: PATH_STYLE,
  ) {}

  static init(lockfile: Lockfile): TreeIteratorNodeModules<IteratorPathStyle.NodeModules> {
    return TreeIteratorNodeModules.fromSlices(
      lockfile.buffers.trees.all(),
      lockfile.buffers.hoistedDependencies.all(),
      lockfile.buffers.dependencies.all(),
      lockfile.buffers.stringBytes.bytes(),
      IteratorPathStyle.NodeModules,
    );
  }

  /**
   * Construct from raw buffer slices. Used by `bun.lock.rs` so the iterator
   * borrows only `buffers.{trees,hoisted_dependencies,dependencies,string_bytes}`,
   * leaving the rest of `Lockfile` available for disjoint mutation while
   * iterating.
   */
  static fromSlices<PATH_STYLE extends Exact<IteratorPathStyle>>(
    trees: Lasting<Tree[]>,
    hoistedDependencies: Lasting<u32[]>,
    dependencies: Lasting<Pinned<Dependency>[]>,
    stringBytes: Bytes,
    pathStyle: PATH_STYLE,
  ): TreeIteratorNodeModules<PATH_STYLE> {
    "use inline";
    return new TreeIteratorNodeModules<PATH_STYLE>(
      /* treeId */ 0,
      GenericPath.new(),
      trees,
      hoistedDependencies,
      dependencies,
      stringBytes,
      /* depthStack */ depthBufUninit(),
      pathStyle,
    );
  }

  reset(this: Pinned<TreeIteratorNodeModules<PATH_STYLE>>): void {
    this.treeId = 0;
  }

  next(this: Pinned<TreeIteratorNodeModules<PATH_STYLE>>, completedTrees: Pinned<DynamicBitSet> | null): IteratorNext | null {
    const trees = this.trees;
    if (this.treeId >= trees.length) return null;
    while (trees[this.treeId].dependencies.len === 0) {
      if (this.pathStyle === IteratorPathStyle.NodeModules) {
        if (completedTrees !== null) completedTrees.set(this.treeId);
      }
      this.treeId = (this.treeId + 1) >>> 0;
      if (this.treeId >= trees.length) return null;
    }
    const currentTreeId = this.treeId;
    const tree = pinned(trees[currentTreeId].copy());
    const treeDependencies = tree.dependencies.get<u32>(this.hoistedDependencies);
    const pathAndDepth = relativePathAndDepth(
      trees,
      this.hoistedDependencies,
      this.dependencies,
      this.stringBytes,
      currentTreeId,
      this.path,
      this.depthStack,
      this.pathStyle,
    );
    const [relativePath, depth] = pathAndDepth;
    this.treeId = (this.treeId + 1) >>> 0;
    return new IteratorNext(relativePath, treeDependencies, currentTreeId, depth);
  }
}

export class IteratorNext implements Value {
  constructor(
    readonly relativePath: Bytes,
    readonly dependencies: Lasting<u32[]>,
    readonly treeId: u32,
    /**
     * depth of the node_modules folder in the tree
     *
     * ```text
     *     0 (./node_modules)
     *    / \
     *   1   1
     *  /
     * 2
     * ```
     */
    readonly depth: usize,
  ) {}
}

function multiArrayListItemsDependencies(self: Pinned<MultiArrayListBuilderEntry>): Lasting<Pinned<Vec<u32>>[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.dependencies.all();
}

export function multiArrayListItemsTree(self: Pinned<MultiArrayListBuilderEntry>): Lasting<Tree[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.tree.all();
}

function multiArrayListItemsDependenciesMut(self: Pinned<MultiArrayListBuilderEntry>): Lasting<Pinned<Vec<u32>>[]> {
  return self.dependencies.all();
}

function multiArrayListItemsTreeMut(self: Pinned<MultiArrayListBuilderEntry>): Lasting<Tree[]> {
  return self.tree.all();
}

/** Returns relative path and the depth of the tree */
export function relativePathAndDepth<PATH_STYLE extends Exact<IteratorPathStyle>>(
  trees: Lasting<Tree[]>,
  hoistedDependencies: Lasting<u32[]>,
  dependencies: Lasting<Pinned<Dependency>[]>,
  stringBuf: Bytes,
  treeId: u32,
  path: Pinned<GenericPath<Pinned<HeapBackend>>>,
  depthBuf: Lasting<u32[]>,
  pathStyle: PATH_STYLE,
): [Bytes, usize] {
  let depth: usize = 0;
  const tree = pinned(trees[treeId].copy());
  let parentId: u32 = tree.id;
  path.clear();
  if (pathStyle === IteratorPathStyle.NodeModules) path.setHeapBackend(letters("node_modules"));
  if (tree.id > 0) {
    const ids = pinned(new BorrowedBuf<u32, Lasting<u32[]>>(depthBuf, 0));
    while (parentId > 0 && parentId < trees.length) {
      if (ids.filled === ids.buf.length) return [path.asSlice(), 0];
      ids.append<u32>([parentId]);
      parentId = trees[parentId].parent;
    }
    depth = ids.filled;
    const all = ids.buf;
    const to = ids.filled;
    for (let i = 0; i < to; i++) {
      const id = all[to - 1 - i];
      if ((pathStyle as IteratorPathStyle) === IteratorPathStyle.NodeModules) path.pushTrailingSepHeapBackend();
      else if (i !== 0) path.extendFromSlice(letters("/"));
      let name = trees[id].folderName(dependencies, stringBuf);
      let isWorkspacePath: boolean = false;
      // The tree of an unlinked workspace package is a child of the root tree, so this is the
      // first component. The path starts at the package's own folder, or `./` in bun.lock.
      if (trees[id].isUnlinkedMember(trees, hoistedDependencies, dependencies)) {
        if ((pathStyle as IteratorPathStyle) === IteratorPathStyle.PkgPath) {
          path.setHeapBackend(letters("./"));
        } else {
          const member = dependencies[trees[id].dependencyId];
          const x = member.version.value;
          if (x.kind !== DependencyVersionValueKind.Workspace) unreachable();
          const folder = x.value;
          name = stringSlice(folder, stringBuf);
          // A workspace can be outside the project, e.g. `../shared`.
          isWorkspacePath = true;
        }
      }
      if (!isWorkspacePath && !isSafeInstallFolderName(name)) {
        errGeneric('Lockfile is malformed (dependency name "{}" is not a valid folder name)', [
          formatted(f => escapeControlCharsFmt_RedactedBStr(forTerminal(name), f)),
        ]);
        crash();
      }
      if (isWorkspacePath) {
        path.clear();
        path.push(name);
        // Keeps the `/` that it has in the lockfile.
        toPortableInPlace(path.asMutSlice());
      } else {
        path.extendFromSlice(name);
      }
      if ((pathStyle as IteratorPathStyle) === IteratorPathStyle.NodeModules) path.push(letters("node_modules"));
      if (zStrLen(path.asSlice()) >= MAX_PATH_BYTES) {
        errGeneric("Lockfile is malformed (dependency path is too long)");
        crash();
      }
    }
  }
  return [path.asSlice(), depth];
}

export const enum BuilderMethod {
  /**
   * Hoist, but include every dependency so it's resolvable if configuration
   * changes. For saving to disk.
   */
  Resolvable,
  /**
   * For installing. Every dependency is hoisted first, so where a package is installed does not
   * depend on this install's options. Then `keepLinkedRows` drops what this install skips.
   */
  Filter,
}

/** Where the `Filter` tree places the remaining packages when an install skips some dependencies. */
export const enum Layout {
  /** Every package is placed where bun.lock has it. */
  Locked,
  /** See `Builder.olderLayout`. */
  Older,
}

/** What `Lockfile.hoist` returns, besides the trees it stores in the lockfile. */
export class Hoisted implements Value {
  constructor(
    /** See `Builder.lateBoundPeer`. */
    readonly lateBoundPeer: boolean,
    /** See `Builder.places`. */
    readonly places: Pinned<Vec<[u64, u32]>>,
  ) {}
}

/**
 * Returns a key for each tree's `node_modules` folder: the `placeKey` of the package that owns
 * the folder. Two hoists give the same folder the same key, even when its tree id differs.
 */
export function folderKeys(trees: Lasting<Tree[]>, dependencies: Lasting<Pinned<Dependency>[]>): Vec<u64> {
  const keys = pinned(roomy<u64>(trees.length));
  for (const tree of trees) {
    // A tree always comes after its parent, so the parent's key is already in `keys`.
    const { parent: at, dependencyId: at2 } = tree;
    let key: u64;
    if (at < keys.length && at2 < dependencies.length) {
      const parent = keys.room[at];
      const owner = dependencies[at2];
      key = placeKey(parent, owner.nameHash);
    } else {
      key = 0n;
    }
    keys.push(key);
  }
  return keys.moved();
}

export function placeKey(folderKey: u64, nameHash: u64): u64 {
  "use inline";
  return wrapU64((rotateLeftU64(folderKey, 5) ^ nameHash) * 0x9e3779b97f4a7c15n);
}

function placesOf(
  trees: Lasting<Tree[]>,
  rows: Lasting<Pinned<Vec<u32>>[]>,
  dependencies: Lasting<Pinned<Dependency>[]>,
  resolutions: Lasting<u32[]>,
): Vec<[u64, u32]> {
  const folders = pinned(folderKeys(trees, dependencies));
  let sum: usize = 0;
  for (const row of rows) sum += row.length;
  const places = pinned(roomy<[u64, u32]>(sum));
  const all = folders.all();
  const count = Math.min(all.length, rows.length);
  for (let i = 0; i < count; i++) {
    const folder = all[i];
    const rows2 = rows[i];
    for (const item of rows2.all()) {
      const nameHash = dependencies[item].nameHash;
      places.push([placeKey(folder, nameHash), resolutions[item]]);
    }
  }
  return places.moved();
}

export class Builder<METHOD extends Exact<BuilderMethod>> implements Value {
  constructor(
    readonly list: Inline<Pinned<MultiArrayListBuilderEntry>>,
    readonly resolutions: Lasting<u32[]>,
    readonly dependencies: Lasting<Pinned<Dependency>[]>,
    readonly resolutionLists: Lasting<ExternalSlice<u32>[]>,
    readonly queue: Inline<Pinned<LinearFifo<FillItem, Lasting<FillItem[]>, typeof OfFillItems>>>,
    readonly log: Log,
    /**
     * Stored as `ParentRef` (raw
     * non-null backref) so the construction site (`Lockfile.hoist`) can
     * split-borrow `resolutions` mutably without borrowck rejecting the
     * overlap; reads go through `Builder.lockfile()` which never touches
     * `buffers.resolutions`.
     */
    readonly lockfile: Lockfile,
    readonly pendingPeers: Inline<Pinned<ArrayHashMap<u64, Pinned<ArrayHashMap<u32, true>>>>>,
    /**
     * This pass changed what a peer resolves to, and a pass that starts from the new resolution
     * could place a package somewhere else. `Lockfile.resolve` hoists again while this is set.
     */
    public lateBoundPeer: boolean,
    /**
     * This pass placed a bundled dependency. From then on, `hoistRootResolvesElsewhere` may
     * read the dependencies of packages that this pass has not walked yet.
     */
    public bundlePlaced: boolean,
    /**
     * The packages whose dependencies this pass has walked. A package is walked again for every
     * tree it is placed in.
     */
    readonly walked: Inline<Pinned<DynamicBitSet>>,
    /**
     * Peers that `bindPeer` resolved by version, each with the different package that its
     * dependent finds from the first tree it is placed in. See `bindServedPeers`.
     */
    readonly served: Inline<Pinned<Vec<[u32, u32]>>>,
    readonly manager: PackageManager | null,
    readonly sortBuf: Inline<Pinned<Vec<u32>>>,
    readonly workspaceFilters: Lasting<WorkspaceFilter[]>,
    readonly installRootDependencies: boolean,
    readonly packagesToInstall: Lasting<u32[]> | null,
    /** Workspace package ids that are hoisting barriers (self-contained node_modules). */
    readonly selfContained: Inline<Pinned<Vec<u32>>>,
    readonly peerProbes: Inline<Pinned<PeerProbes>>,
    /** The first row of each name in each tree, which is what `hoistDependency` looks for. */
    readonly placed: Inline<Pinned<HashMap<[u32, u64], u32, PlaceContext, typeof OfPlaceContext>>>,
    /** A later dependency replaced a row, so a row no longer tells which dependency placed it. */
    public replacedRow: boolean,
    /**
     * `Filter` tree rows for packages that ship inside a tarball. They're placed like in the saved
     * tree, and `clean` drops them afterwards.
     */
    readonly shippedRows: Inline<Pinned<HashMap<[u32, u32], true, AutoHashContext, typeof OfAutoHashContext18>>>,
    /** True if the folder that `processSubtree` is filling is one of `shippedRows`. */
    public inShippedFolder: boolean,
    /**
     * `Filter` only: the `(tree, name)` places where two dependency groups of one package resolve
     * the name to different packages. Which one is installed depends on what the install skips.
     */
    readonly contested: Inline<Pinned<HashMap<[u32, u64], true, AutoHashContext, typeof OfAutoHashContext19>>>,
    /**
     * The dependencies that did not get the row at a contested place. Each still gets one tree of
     * its own below that place, as a placed row does.
     */
    readonly contestedRows: Inline<Pinned<HashMap<[u32, u32], true, AutoHashContext, typeof OfAutoHashContext18>>>,
    /**
     * `Filter` only: the rows this install keeps, each mapped to the dependency id that `clean`
     * writes in its place for the installer to read. `null` keeps every row as it is.
     */
    public kept: Pinned<RowMap> | null,
    /**
     * Builds the `Filter` tree as Bun 1.4.3 and earlier did: skipped dependencies are not placed
     * at all, so other packages hoist higher. See `prune::removeCopiesOfTheOlderLayout`.
     */
    readonly olderLayout: boolean,
    /**
     * The `placeKey` of every row, with the package placed there. Left empty when `olderLayout`
     * would place every row that this install keeps exactly where it is now.
     */
    readonly places: Inline<Pinned<Vec<[u64, u32]>>>,
    readonly linked: Inline<Pinned<Linked>>,
    readonly method: METHOD,
  ) {}

  /** MUST NOT be used to read `buffers.resolutions`: `this.resolutions` is a live `&mut` to it. */
  getLockfile(this: Pinned<Builder<METHOD>>): Lockfile {
    return parentRefGet<Lockfile>(this.lockfile);
  }

  bindPendingPeers(this: Pinned<Builder<METHOD>>, nameHash: u64, pkgId: u32): void {
    const fetchSwapRemove = this.pendingPeers.fetchSwapRemove(nameHash, autoContextHash_U64, autoContextEql_U64);
    if (fetchSwapRemove !== null) {
      const peers = fetchSwapRemove[1];
      for (const depId of peers.getKeys()) this.resolutions[depId] = pkgId;
    }
  }

  buf(this: Pinned<Builder<METHOD>>): Bytes {
    return this.getLockfile().buffers.stringBytes.bytes();
  }

  /**
   * The package that loading `bun.lock` first resolves a peer to, going by its version range.
   * `null` means the dependency keeps the package it resolves to now.
   */
  peerByVersion(this: Pinned<Builder<METHOD>>, depId: u32): u32 | null {
    "use inline";
    const lockfile = this.getLockfile();
    return resolvePeerDepVersionBased(
      this.dependencies[depId],
      lockfile.catalogs,
      lockfile.packageIndex,
      lockfile.overrides,
      multiArrayListItemsResolution(lockfile.packages),
      lockfile.buffers.stringBytes.bytes(),
      given => true,
    );
  }

  /**
   * Resolves a peer to `peerByVersion` before it is placed, so that every hoist of the same
   * packages starts from the same resolution. Returns whether `peerByVersion` found a package.
   */
  bindPeer(this: Pinned<Builder<METHOD>>, depId: u32): boolean {
    if (!behaviorIsPeer(this.dependencies[depId].behavior)) return false;
    const bound = this.peerByVersion(depId);
    if (bound !== null) this.resolutions[depId] = bound;
    return bound !== null;
  }

  crashOnEndlessNesting(this: Pinned<Builder<METHOD>>, parent: u32, dependencyId: u32, period: usize): never {
    "use cold";
    const lockfile = this.getLockfile();
    const buf = this.buf();
    const pkgNames = multiArrayListItemsName(lockfile.packages);
    const pkgResolutions = multiArrayListItemsResolution(lockfile.packages);
    const trees = multiArrayListItemsTree(this.list);
    const round = pinned(vecOf<u32>([dependencyId]));
    let treeId: u32 = parent;
    for (let i = 0; i < period; i++) {
      round.push(trees[treeId].dependencyId);
      treeId = trees[treeId].parent;
    }
    let cycle: string = "";
    const all = round.all();
    for (let i = all.length - 1; i >= 0; i--) {
      const depId = all[i];
      const pkgId = this.resolutions[depId];
      const separator = cycle === "" ? "" : " > ";
      cycle =
        cycle +
        `${separator}${displayed(stringFmt(pkgNames[pkgId], buf))}@${formatted(f => pkgResolutions[pkgId].fmt(buf, PathSep.Posix).fmt(f))}`;
    }
    errGeneric("cannot install dependency cycle into node_modules: {}", [
      formatted(f => escapeControlCharsFmt_RedactedBStr(forTerminal(bytesNear(cycle)), f)),
    ]);
    printTintedTo(
      Destination.Stderr,
      c =>
        `${c.blue}note${c.r}${c.d}:${c.r} each needs a nested copy of the next, forever. Pin one to a single version with "overrides" in package.json\n`,
    );
    crash();
  }

  /** Returns `null` without a `manager`: there is no install, so no dependency is skipped. */
  linkedRows(this: Pinned<Builder<METHOD>>): Pinned<LinkedRows> | null {
    const manager = this.manager;
    if (manager === null) return null;
    return new LinkedRows(
      manager,
      parentRefGet(this.lockfile),
      /* trees */ multiArrayListItemsTree(this.list),
      this.dependencies,
      this.resolutions,
      this.resolutionLists,
      this.workspaceFilters,
      this.installRootDependencies,
      this.packagesToInstall,
      this.placed,
      this.replacedRow,
      this.shippedRows,
      this.contested,
      this.linked,
    );
  }

  /** Computes `kept`, and also `places` if the older layout could differ from this one. */
  keepLinkedRows(this: Pinned<Builder<METHOD>>): void {
    if (this.olderLayout) return;
    const rows = this.linkedRows();
    if (rows === null) return;
    const [kept, olderLayoutCanDiffer] = rows.walk();
    this.kept = kept;
    if (olderLayoutCanDiffer) {
      this.places.become(
        placesOf(multiArrayListItemsTree(this.list), multiArrayListItemsDependencies(this.list), this.dependencies, this.resolutions),
      );
    }
  }

  /** Flatten the multi-dimensional ArrayList of package IDs into a single easily serializable array */
  clean(this: Pinned<Builder<METHOD>>): CleanResult {
    let total: u32 = 0;
    const list = pinned(this.list.moved());
    this.list.become(new MultiArrayListBuilderEntry(new Records<Tree>(), new Vec<Pinned<Vec<u32>>>(), 0));
    const all = multiArrayListItemsTree(list);
    const trees = pinned(recordsOver(recordsMade(all.length, i => pinned(all[i].copy()))));
    const dependencies = multiArrayListItemsDependenciesMut(list);
    for (const tree of trees.all()) total = (total + tree.dependencies.len) >>> 0;
    const depIds = pinned(roomy<u32>(total));
    const trees2 = trees.all();
    const count = Math.min(trees2.length, dependencies.length);
    for (let i = 0; i < count; i++) {
      const tree = trees2[i];
      const child = dependencies[i];
      // The parent's list gets `edge` in place of this row, and `isUnlinkedMember` looks
      // for `tree.dependencyId` in that list.
      const kept = this.kept;
      if (kept !== null) {
        const edge = kept.get(tree.parent, tree.dependencyId);
        if (edge !== null) tree.dependencyId = edge;
      }
      const child2 = pinned(child.taken());
      const off = depIds.length;
      for (const depId of child2.all()) {
        const pkgId = this.resolutions[depId];
        // peers that never resolved
        if (pkgId === invalid_package_id) continue;
        const shipped = !this.shippedRows.isEmpty() && this.shippedRows.containsKey([tree.id, depId], autoHashContextCtxHash_U32AndU32);
        const kept = this.kept;
        const edge = kept === null ? depId : kept.get(tree.id, depId);
        if (!(!shipped && edge !== null)) continue;
        depIds.push(edge);
      }
      const len = (depIds.length - off) >>> 0;
      tree.dependencies = tree.dependencies.withOff(off);
      tree.dependencies = tree.dependencies.withLen(len);
    }
    return new CleanResult(trees, depIds);
  }
}

/**
 * The peers of the package that's being hoisted. Each one comes with whether the package loads an
 * in-range copy from the highest folder checked so far, and with the copy that its owner uses.
 *
 * An optional peer is only listed if the owner provides it. The bit sets cache which packages have
 * peers, and which packages a regular dependency resolves to.
 */
export class PeerProbes implements Value {
  constructor(
    readonly first: Inline<Pinned<Vec<[u32, boolean, OwnerCopy]>>>,
    public second: Pinned<DynamicBitSet> | null,
    public third: Pinned<DynamicBitSet> | null,
  ) {}

  static default(): PeerProbes {
    "use inline";
    return new PeerProbes(new Vec<[u32, boolean, OwnerCopy]>(), null, null);
  }

  /** `packageId` is about to be hoisted out of the package with `ownerDeps`. */
  begin(
    this: Pinned<PeerProbes>,
    lockfile: Lockfile,
    deps: Lasting<Pinned<Dependency>[]>,
    resolutions: Lasting<u32[]>,
    ownerDeps: ExternalSlice<u32>,
    packageId: u32,
    isForPeer: boolean,
  ): void {
    this.first.length = 0;
    if (packageId === invalid_package_id) return;
    if (this.second === null) {
      const lists = multiArrayListItemsResolutions(lockfile.packages);
      const set = resultUnwrapOrOom<Pinned<DynamicBitSet>>(DynamicBitSet.initEmpty(lists.length));
      for (let id = 0; id < lists.length; id++) {
        const list = lists[id];
        // A regular dependency on the same name is what gets installed next to the package.
        const ref: Gc<Ref<[u32, u32]>> = new Ref<[u32, u32]>([list.off, list.end()]);
        const from = ref.value[0];
        const end = ref.value[1];
        if (
          anyFrom(from, end, i => {
            const peer = deps[i];
            return behaviorIsPeer(peer.behavior) && peer.version.tag() === DependencyVersionTag.Npm;
          })
        ) {
          set.set(id);
        }
      }
      this.second = set;
    }
    const withPeers = this.second;
    if (!withPeers.isSet(packageId)) return;
    const pkgResolutions = multiArrayListItemsResolution(lockfile.packages);
    // Installed as a link, so a nested copy would resolve the same peers as the root copy.
    const tag = pkgResolutions[packageId].tag;
    if (tag === TAG_Workspace || tag === TAG_Symlink) return;
    const buf = lockfile.buffers.stringBytes.bytes();
    const pkgDeps = multiArrayListItemsResolutions(lockfile.packages)[packageId];
    const from = pkgDeps.off;
    const end = pkgDeps.end();
    for (let peerDepId = from; peerDepId < end; peerDepId++) {
      const peer = deps[peerDepId];
      if (!(behaviorIsPeer(peer.behavior) && peer.version.tag() === DependencyVersionTag.Npm)) continue;
      const ref: Gc<Ref<[u32, u32]>> = new Ref<[u32, u32]>([pkgDeps.off, pkgDeps.end()]);
      const refFrom = ref.value[0];
      const refEnd = ref.value[1];
      if (
        anyFrom(refFrom, refEnd, i => {
          const dep = deps[i];
          return dep.nameHash === peer.nameHash && !behaviorIsPeer(dep.behavior);
        })
      ) {
        continue;
      }
      // The owner's own copy of the peer, if any, is the one the package finds from here.
      const ref2: Gc<Ref<[u32, u32]>> = new Ref<[u32, u32]>([ownerDeps.off, ownerDeps.end()]);
      const from2 = ref2.value[0];
      const end2 = ref2.value[1];
      let found: u32 | null = null;
      for (let item = from2; item < end2; item++) {
        const dep = deps[item];
        if (dep.nameHash === peer.nameHash && !behaviorIsPeer(dep.behavior) && resolutions[item] !== invalid_package_id) {
          found = item;
          break;
        }
      }
      const ownerCopy = found !== null ? resolutions[found] : null;
      const isListed =
        ownerCopy !== null
          ? pkgResolutions[ownerCopy].satisfiesDependencyVersion(peer.version, buf, buf)
          : !behaviorIsOptionalPeer(peer.behavior);
      if (isListed) {
        let usedByOwner: OwnerCopy;
        if (isForPeer) {
          usedByOwner = { kind: OwnerCopyKind.None };
        } else if (ownerCopy !== null) {
          usedByOwner = { kind: OwnerCopyKind.Package, value: ownerCopy };
        } else {
          done4: {
            if (ownerCopy === null) {
              const ref: Gc<Ref<[u32, u32]>> = new Ref<[u32, u32]>([ownerDeps.off, ownerDeps.end()]);
              const refFrom = ref.value[0];
              const end = ref.value[1];
              if (
                anyFrom(refFrom, end, i => {
                  const dep = deps[i];
                  return dep.nameHash === peer.nameHash && !behaviorIsOptionalPeer(dep.behavior);
                })
              ) {
                usedByOwner = { kind: OwnerCopyKind.FirstAbove };
                break done4;
              }
            }
            usedByOwner = { kind: OwnerCopyKind.None };
          }
        }
        this.first.push([peerDepId, ownerCopy !== null, usedByOwner]);
      }
    }
  }

  /**
   * Returns true if the package must not be hoisted into tree `treeId`, because it would stop
   * loading the copy of a peer that it loads now. That's the case if the tree has:
   * - an out-of-range version of a required peer, or
   * - a different version than the package's owner uses, which was only installed for another
   *   package's peer dependency. Adding an unrelated package to a project must not split a
   *   plugin from its host. This doesn't apply to a package that's hoisted for a peer
   *   dependency. As in pnpm, it belongs to the project.
   */
  isHiddenBy(
    this: Pinned<PeerProbes>,
    lockfile: Lockfile,
    deps: Lasting<Pinned<Dependency>[]>,
    resolutions: Lasting<u32[]>,
    placed: Pinned<HashMap<[u32, u64], u32, PlaceContext, typeof OfPlaceContext>>,
    treeId: u32,
  ): boolean {
    const pkgResolutions = multiArrayListItemsResolution(lockfile.packages);
    const buf = lockfile.buffers.stringBytes.bytes();
    let i: usize = 0;
    while (i < this.first.length) {
      const [peerDepId, provided, ownerCopy] = this.first.room[i];
      const peer = deps[peerDepId];
      const x = placed.get([treeId, peer.nameHash], PlaceContext.ctxHash, PlaceContext.ctxEql);
      if (!(x !== null && resolutions[x] !== invalid_package_id)) {
        i++;
        continue;
      }
      const held = resolutions[x];
      const isOptional = behaviorIsOptionalPeer(peer.behavior);
      if (pkgResolutions[held].satisfiesDependencyVersion(peer.version, buf, buf)) {
        if (ownerCopy.kind === OwnerCopyKind.Package && ownerCopy.value !== held) {
          if (this.third === null) this.third = regularTargets(lockfile, deps, resolutions);
          if (!this.third.isSet(held)) return true;
          this.first.room[i] = [this.first.room[i][0], this.first.room[i][1], { kind: OwnerCopyKind.None }];
        } else if (ownerCopy.kind === OwnerCopyKind.FirstAbove) {
          this.first.room[i] = [this.first.room[i][0], this.first.room[i][1], { kind: OwnerCopyKind.Package, value: held }];
        }
        this.first.room[i] = [this.first.room[i][0], either(this.first.room[i][1], !isOptional), this.first.room[i][2]];
        i++;
      } else {
        if (provided && !isOptional) return true;
        // Out of range wherever the package ends up.
        this.first.swapRemoveNumber(i);
      }
    }
    return false;
  }
}

/** The copy of a peer that the owner of the package uses too. */
const enum OwnerCopyKind {
  /** The owner doesn't use the peer, or it only has a peer dependency on the package. */
  None,
  /** The owner has the same peer dependency, so it uses the first copy above it. */
  FirstAbove,
  /** The owner depends on this copy. */
  Package,
}
type OwnerCopy =
  | { readonly kind: OwnerCopyKind.None }
  | { readonly kind: OwnerCopyKind.FirstAbove }
  | { readonly kind: OwnerCopyKind.Package; readonly value: u32 };

/** Returns the packages that a dependency other than a peer dependency resolves to. */
function regularTargets(lockfile: Lockfile, deps: Lasting<Pinned<Dependency>[]>, resolutions: Lasting<u32[]>): DynamicBitSet {
  const set = resultUnwrapOrOom<Pinned<DynamicBitSet>>(DynamicBitSet.initEmpty(lockfile.packages.len));
  const count = Math.min(deps.length, resolutions.length);
  for (let i = 0; i < count; i++) {
    const dep = deps[i];
    const id = resolutions[i];
    if (!behaviorIsPeer(dep.behavior) && id !== invalid_package_id) set.set(id);
  }
  return set.moved();
}

class BuilderEntry implements Value {
  constructor(
    readonly tree: Inline<Pinned<Tree>>,
    readonly dependencies: Inline<Pinned<Vec<u32>>>,
  ) {}
}

class CleanResult implements Value {
  constructor(
    readonly trees: Pinned<Records<Tree>>,
    readonly depIds: Pinned<Vec<u32>>,
  ) {}
}

/**
 * Returns `Some(n)` if two identical rounds of `n` trees end at `parent`, which means a third
 * round would nest forever.
 */
function repeatingPeriod(list: Pinned<MultiArrayListBuilderEntry>, parent: u32, dependencyId: u32): usize | null {
  const trees = multiArrayListItemsTree(list);
  const entries = multiArrayListItemsDependencies(list);
  let period: usize = 1;
  let roundStart: u32 = parent;
  while (roundStart !== INVALID_ID) {
    const above = trees[roundStart].parent;
    if (trees[roundStart].dependencyId === dependencyId) {
      let lower: u32 = parent;
      let upper: u32 = above;
      let same: usize = 0;
      while (same < period && upper !== INVALID_ID && trees[lower].dependencyId === trees[upper].dependencyId) {
        const all = entries[upper];
        const entry = entries[lower];
        if (!(all.length >= entry.length && isSameList(subarray(all.room, 0, entry.length), entry.all(), (x, y) => x === y))) break;
        lower = trees[lower].parent;
        upper = trees[upper].parent;
        same++;
      }
      if (same === period) return period;
    }
    roundStart = above;
    period++;
  }
  return null;
}

/**
 * Runs once everything is placed. Resolves each peer in `Builder.served` to the package recorded
 * with it, unless the peer itself is a row in some tree.
 */
export function bindServedPeers(
  served: Pinned<Vec<[u32, u32]>>,
  list: Pinned<MultiArrayListBuilderEntry>,
  dependencies: Lasting<Pinned<Dependency>[]>,
  resolutions: Lasting<u32[]>,
): void {
  if (served.length === 0) return;
  const all = multiArrayListItemsDependencies(list);
  const placed = pinned(new Vec<u32>());
  for (const part of all) {
    for (const item of part.all()) {
      if (!behaviorIsPeer(dependencies[item].behavior)) continue;
      placed.push(item);
    }
  }
  sortPart(placed.room, 0, placed.length, (x, y) => orderOf(x, y));
  served.retain(([depId]) => {
    return searchBy(placed.all(), x => orderOf(x, depId)) instanceof ThrownUsize;
  });
  const drainFrom = served.drainFrom(0);
  for (const [depId, pkgId] of drainFrom) resolutions[depId] = pkgId;
}

/** Hashes a `(tree, name hash)` key cheaply, because the name hash is already well distributed. */
export class PlaceContext implements Value {
  static ctxHash(key: [u32, u64]): u64 {
    "use inline";
    return key[1] ^ wrapU64(u64(key[0]) * 0x9e3779b97f4a7c15n);
  }

  static ctxEql(a: [u32, u64], b: [u32, u64]): boolean {
    "use inline";
    return a[0] === b[0] && a[1] === b[1];
  }
}

/**
 * Maps a `(tree, row)` pair to a `u32`, where a row is a dependency id in that tree's list. Most
 * rows are in only one tree, which `first` covers. `more` holds the rest.
 */
class RowMap implements Value {
  constructor(
    /** Indexed by row: the first tree inserted for the row, and the value of that pair. */
    readonly first: Inline<Pinned<Vec<[u32, u32] | null>>>,
    readonly more: Inline<Pinned<HashMap<[u32, u32], u32, AutoHashContext, typeof OfAutoHashContext18>>>,
  ) {}

  static new(rows: usize): RowMap {
    "use inline";
    return new RowMap(vecOf(filled(rows, null)), HashMap.default2(OfAutoHashContext18));
  }

  get(this: Pinned<RowMap>, treeId: u32, row: u32): u32 | null {
    if (row >= this.first.length) return null;
    const item = this.first.room[row];
    if (item === null) return null;
    if (item !== null) {
      const [first, number] = item;
      if (first === treeId) return number;
    }
    return this.more.get([treeId, row], autoHashContextCtxHash_U32AndU32, autoHashContextCtxEql_U32AndU32);
  }

  getMut(this: Pinned<RowMap>, treeId: u32, row: u32): Aim<u32> | null {
    if (row >= this.first.length) return null;
    const item = this.first.room[row];
    if (item === null) return null;
    if (item !== null && this.first.room[row]![0] === treeId) {
      return new ToPlace<u32>(
        () => this.first.room[row]![1],
        x => {
          this.first.room[row] = [this.first.room[row]![0], x];
        },
      );
    }
    const i = this.more.getIndex([treeId, row], autoHashContextCtxHash_U32AndU32, autoHashContextCtxEql_U32AndU32);
    let x: Aim<u32> | null;
    if (i !== null) {
      x =
        this.more.slots.room[i] !== null
          ? new ToPlace<u32>(
              () => this.more.slots.room[i]![1],
              x2 => {
                this.more.slots.room[i] = [this.more.slots.room[i]![0], x2];
              },
            )
          : null;
    } else {
      x = null;
    }
    return x;
  }

  insert(this: Pinned<RowMap>, treeId: u32, row: u32, number: u32): void {
    "use inline";
    const slot = this.first.room[row];
    if (slot !== null && this.first.room[row]![0] !== treeId) {
      this.more.insert_2([treeId, row], number, autoHashContextCtxEql_U32AndU32);
      return;
    }
    this.first.room[row] = [treeId, number];
  }
}

/** The parts of a `Builder` that `keepLinkedRows` reads once the `Filter` tree is built. */
class LinkedRows implements Value {
  constructor(
    readonly manager: PackageManager,
    readonly lockfile: Lockfile,
    public trees: Lasting<Tree[]>,
    readonly dependencies: Lasting<Pinned<Dependency>[]>,
    readonly resolutions: Lasting<u32[]>,
    readonly resolutionLists: Lasting<ExternalSlice<u32>[]>,
    readonly workspaceFilters: Lasting<WorkspaceFilter[]>,
    readonly installRootDependencies: boolean,
    readonly packagesToInstall: Lasting<u32[]> | null,
    readonly placed: Pinned<HashMap<[u32, u64], u32, PlaceContext, typeof OfPlaceContext>>,
    readonly replacedRow: boolean,
    readonly shippedRows: Pinned<HashMap<[u32, u32], true, AutoHashContext, typeof OfAutoHashContext18>>,
    readonly contested: Pinned<HashMap<[u32, u64], true, AutoHashContext, typeof OfAutoHashContext19>>,
    readonly linked: Pinned<Linked>,
  ) {}

  /**
   * Returns true if this install skips the dependency `depId` of `pkgId`. The answer doesn't
   * apply to a copy of `pkgId` that's bundled in another package's tarball, which skips
   * nothing.
   */
  leavesOut(this: Pinned<LinkedRows>, depId: u32, pkgId: u32): boolean {
    const { manager, lockfile } = this;
    const dep = this.dependencies[depId];
    const target = this.resolutions[depId];
    if (target === invalid_package_id) return true;
    // A bundled dependency is never skipped here: see `shippedRows`.
    if (behaviorIsBundled(dep.behavior)) return false;
    // As in `buildStore`, `packagesToInstall` replaces the filters for the root's own rows.
    const packagesToInstall = this.packagesToInstall;
    const filtered =
      packagesToInstall !== null && pkgId === 0
        ? !packagesToInstall.includes(target)
        : isFilteredDependencyOrWorkspace(
            depId,
            pkgId,
            this.workspaceFilters,
            this.installRootDependencies,
            manager,
            lockfile,
            this.resolutions,
            this.linked,
          );
    return filtered || skipsLinkToPrunedWorkspace(manager, lockfile, pkgId, dep, target);
  }

  /**
   * Returns the rows that the root reaches without a skipped dependency (`null` means all rows)
   * and `olderLayoutCanDiffer`. Names are resolved as Node does, so this runs after hoisting.
   */
  walk(this: Pinned<LinkedRows>): [Pinned<RowMap> | null, boolean] {
    const dependencies = this.dependencies;
    const trees = this.trees;
    const lists = this.resolutionLists;
    const leftOut = pinned(vecOf(filled(dependencies.length, false)));
    // Indexed by dependency id. Each dependency belongs to exactly one package.
    let anyLeftOut: boolean = false;
    for (let pkgId = 0; pkgId < lists.length; pkgId++) {
      const list = lists[pkgId];
      const from = list.off;
      const end = list.end();
      for (let depId = from; depId < end; depId++) {
        const out = this.leavesOut(depId, pkgId >>> 0);
        leftOut.room[depId] = out;
        anyLeftOut ||= out && this.resolutions[depId] !== invalid_package_id;
      }
    }
    // Even if nothing is skipped, only one of the trees at a contested place is installed.
    if (!anyLeftOut && this.contested.isEmpty()) return [null, false];
    const kept = pinned(RowMap.new(dependencies.length));
    // Maps `(parent tree, dependency)` to the dependency's own tree. It is not keyed by name,
    // because a dependency that got no row can have a tree under the same name as a row.
    const ownFolder = pinned(RowMap.new(dependencies.length));
    for (let i = 1; i < trees.length; i++) {
      const tree = trees[i];
      ownFolder.insert(tree.parent, tree.dependencyId, tree.id);
    }
    // Each item: the tree to start lookups from, the package, and whether that copy is bundled.
    const todo = pinned(new Vec<[u32, u32, boolean]>());
    if (trees.length !== 0) todo.push([0, 0, false]);
    const walked = pinned(vecOf(filled(lists.length, false)));
    while (todo.length > 0) {
      const [from, pkgId, shipped] = todo.pop();
      walked.room[pkgId] = true;
      const list = this.resolutionLists[pkgId];
      const fromOff = list.off;
      const end = list.end();
      outer2: for (let depId = fromOff; depId < end; depId++) {
        const dep = dependencies[depId];
        const target = this.resolutions[depId];
        if (target === invalid_package_id || (!shipped && leftOut.room[depId])) continue;
        if (
          pkgId === 0 &&
          behaviorIsWorkspace(dep.behavior) &&
          this.placed.get([0, dep.nameHash], PlaceContext.ctxHash, PlaceContext.ctxEql) !== depId
        ) {
          const own = ownFolder.get(0, depId) ?? 0;
          todo.push([own, target, false]);
          continue;
        }
        let treeId: u32 = from;
        let row: u32;
        for (;;) {
          // Skip a row from another dependency group of the same package, and a bundled
          // row. Both were placed after this dependency found its package higher up.
          const row2 = this.placed.get([treeId, dep.nameHash], PlaceContext.ctxHash, PlaceContext.ctxEql);
          if (
            row2 !== null &&
            (this.resolutions[row2] === target ||
              !list.contains(row2) ||
              this.contested.containsKey([treeId, dep.nameHash], autoHashContextCtxHash_U32AndU64)) &&
            (shipped ||
              behaviorIsBundled(dep.behavior) ||
              (behaviorIsPeer(dep.behavior) && behaviorIsBundled(dependencies[row2].behavior)) ||
              !this.shippedRows.containsKey([treeId, row2], autoHashContextCtxHash_U32AndU32))
          ) {
            row = row2;
            break;
          }
          treeId = trees[treeId].parent;
          if (treeId === INVALID_ID) continue outer2;
        }
        const edge = kept.getMut(treeId, row);
        if (edge !== null) {
          if (depId === row) aim<u32>(edge, row);
          continue;
        }
        // The dependency that placed the row keeps a contested place, unless it is skipped.
        const takesOver = this.resolutions[row] !== target && list.contains(row);
        if (takesOver && (shipped || !leftOut.room[row])) continue;
        const filler = takesOver ? depId : row;
        // Record a dependency that is not skipped. The installer reads from it whether the
        // package is optional, which decides how a failure to install it is reported.
        const follows = takesOver || this.resolutions[row] === target;
        // The row holds a different package, which is kept only if its own dependency is.
        if (!follows && leftOut.room[row] && !this.shippedRows.containsKey([treeId, row], autoHashContextCtxHash_U32AndU32)) continue;
        kept.insert(treeId, row, follows ? depId : row);
        const fillerPkgId = this.resolutions[filler];
        if (fillerPkgId !== invalid_package_id) {
          const own = ownFolder.get(treeId, filler);
          const shipped = this.shippedRows.containsKey([treeId, row], autoHashContextCtxHash_U32AndU32);
          todo.push([own ?? treeId, fillerPkgId, shipped]);
        }
      }
    }
    const canDiffer = anyLeftOut && this.olderLayoutCanDiffer(kept, leftOut, walked.all());
    return [kept, canDiffer];
  }

  /**
   * Returns true if `olderLayout` could place a kept row somewhere else. That layout only
   * hoists the dependencies that this install keeps, so it only differs if a skipped one moved a
   * kept row.
   */
  olderLayoutCanDiffer(this: Pinned<LinkedRows>, kept: Pinned<RowMap>, idle: Pinned<Vec<boolean>>, walked: Lasting<boolean[]>): boolean {
    if (this.replacedRow || !this.contested.isEmpty()) return true;
    const all = this.resolutionLists;
    for (let pkgId = 0; pkgId < all.length; pkgId++) {
      const list = all[pkgId];
      const from = list.off;
      const end = list.end();
      for (let depId = from; depId < end; depId++) {
        if (!walked[pkgId]) {
          idle.room[depId] = true;
        } else if (
          idle.room[depId] &&
          behaviorIsPeer(this.dependencies[depId].behavior) &&
          this.resolutions[depId] !== invalid_package_id
        ) {
          return true;
        }
      }
    }
    const hasKeptRow = pinned(vecOf(filled(this.trees.length, false)));
    const keptAll = kept.first.all();
    const iterator: Pinned<Keys<[u32, u32], u32>> = kept.more.keys();
    for (let i = 0; i < keptAll.length; i++) {
      const slot = keptAll[i];
      if (slot === null) continue;
      const row = i >>> 0;
      const treeId = slot[0];
      if (idle.room[row]) return true;
      hasKeptRow.room[treeId] = true;
    }
    for (let next: [u32, u32] | null = iterator.next(ownNext); next !== null; next = iterator.next(ownNext)) {
      const [treeId, row] = next;
      if (idle.room[row]) return true;
      hasKeptRow.room[treeId] = true;
    }
    const inTheWay = pinned(new Vec<u64>());
    const iterator2 = pinned(this.placed.iter());
    for (let next = iterator2.next(); next !== null; next = iterator2.next()) {
      const treeId = next[0][0];
      const nameHash = next[0][1];
      const row = next[1];
      const target = this.resolutions[row];
      if (target >= walked.length || kept.get(treeId, row) !== null) continue;
      if (walked[target] && this.resolutionLists[target].len > 0) return true;
      if (treeId === 0 || hasKeptRow.room[treeId]) inTheWay.push(nameHash);
    }
    sortPart(inTheWay.room, 0, inTheWay.length, (x, y) => orderOf(x, y));
    if (inTheWay.length === 0) return false;
    const all2 = kept.first.all();
    const keys: Pinned<Keys<[u32, u32], u32>> = kept.more.keys();
    let found: boolean = false;
    outer: {
      for (let item = 0; item < all2.length; item++) {
        const slot = all2[item];
        if (slot === null) continue;
        const row = item >>> 0;
        const key = this.dependencies[row].nameHash;
        if (!(searchBy(inTheWay.all(), x => orderOf(x, key)) instanceof ThrownUsize)) {
          found = true;
          break outer;
        }
      }
      for (let next: [u32, u32] | null = keys.next(ownNext); next !== null; next = keys.next(ownNext)) {
        const key = this.dependencies[next[1]].nameHash;
        if (!(searchBy(inTheWay.all(), x => orderOf(x, key)) instanceof ThrownUsize)) {
          found = true;
          break outer;
        }
      }
    }
    return found;
  }
}

export function isFilteredDependencyOrWorkspace(
  depId: u32,
  parentPkgId: u32,
  workspaceFilters: Lasting<WorkspaceFilter[]>,
  installRootDependencies: boolean,
  manager: PackageManager,
  lockfile: Lockfile,
  resolutions: Lasting<u32[]>,
  linked: Pinned<Linked>,
): boolean {
  const pkgId = resolutions[depId];
  const dep = lockfile.buffers.dependencies.room[depId];
  if (pkgId >= lockfile.packages.len) return !behaviorIsOptionalPeer(dep.behavior);
  const pkgs = lockfile.packages;
  const pkgNames = multiArrayListItemsName(pkgs);
  const pkgMetas = multiArrayListItemsMeta(pkgs);
  const pkgResolutions = multiArrayListItemsResolution(pkgs);
  const parentRes = pkgResolutions[parentPkgId];
  if (pkgMetas[pkgId].isDisabled(manager.options.cpu, manager.options.os, libcForDependency(manager.options.libc, dep.behavior))) {
    if (logLevelIsVerbose(manager.options.logLevel)) {
      const meta = pkgMetas[pkgId];
      const match = operatingSystemIsMatch(meta.os, manager.options.os);
      const isMatch2 = architectureIsMatch(meta.arch, manager.options.cpu);
      const all = lockfile.str(pkgNames[pkgId]);
      const p = !match && !isMatch2 ? "cpu & os" : !match && isMatch2 ? "os" : match && !isMatch2 ? "cpu" : "libc";
      printTintedTo(Destination.Stderr, c => `${c.d}Skip installing${c.r} ${c.b}${asUtf8(all)}${c.r} ${c.d}- ${p} mismatch${c.r}\n`);
    }
    return true;
  }
  if (!behaviorIsPlaced(dep.behavior, manager.options.dependencyFeatures(parentRes.tag))) return true;
  if (
    behaviorIsOptionalPeer(dep.behavior) &&
    linked.omitsOptionalPeer(depId, parentPkgId, workspaceFilters, installRootDependencies, manager, lockfile, resolutions)
  )
    return true;
  // Peers are excluded, because an ancestor's copy can satisfy one. `processSubtree` and
  // `buildStore` decide that.
  if (!behaviorIsPeer(dep.behavior) && skipsLinkToPrunedWorkspace(manager, lockfile, parentPkgId, dep, pkgId)) return true;
  if (parentPkgId !== 0) return false;
  if (!behaviorIsWorkspace(dep.behavior)) return !installRootDependencies;
  const nameHash = dep.nameHash;
  if (manager.summary.prunedWorkspaces.all().includes(nameHash)) return true;
  return !WorkspaceFilter.isSelected(workspaceFilters, pkgId);
}

export class FillItem implements Value {
  constructor(
    readonly treeId: u32,
    readonly dependencyId: u32,
    /**
     * If valid, dependencies will not hoist
     * beyond this tree if they're in a subtree
     */
    readonly hoistRootId: u32,
  ) {}
}

/**
 * Returns every `(peer dependency, package)` pair that some placement of the owner resolves,
 * nearest folder first.
 */
export function servedPeers(lockfile: Lockfile): Vec<[u32, u32]> {
  const trees = lockfile.buffers.trees.all();
  const hoisted = lockfile.buffers.hoistedDependencies.all();
  const dependencies = lockfile.buffers.dependencies.all();
  const resolutions = lockfile.buffers.resolutions.all();
  const pkgDependencies = package_MultiArrayListItemsDependencies(lockfile.packages);
  const served = pinned(new Vec<[u32, u32]>());
  if (trees.length === 0) return served.moved();
  const seen = pinned(HashMap.default2<[u32, u32], true, AutoHashContext, typeof OfAutoHashContext18>(OfAutoHashContext18));
  // The `node_modules` folder of the package placed in `parent` under a name, if it has one.
  const ownFolder = pinned(HashMap.default2<[u32, u64], u32, AutoHashContext, typeof OfAutoHashContext19>(OfAutoHashContext19));
  for (let i = 1; i < trees.length; i++) {
    const tree = trees[i];
    if (tree.isUnlinkedMember(trees, hoisted, dependencies)) continue;
    const nameHash = dependencies[tree.dependencyId].nameHash;
    ownFolder.insert_2([tree.parent, nameHash], tree.id, autoHashContextCtxEql_U32AndU64);
  }
  const placed = pinned(HashMap.default2<[u32, u64], u32, AutoHashContext, typeof OfAutoHashContext19>(OfAutoHashContext19));
  for (let treeId = 0; treeId < trees.length; treeId++) {
    const tree = trees[treeId];
    for (const depId of tree.dependencies.get<u32>(hoisted)) {
      const entry = placed.entry([treeId >>> 0, dependencies[depId].nameHash], autoHashContextCtxEql_U32AndU64);
      let x: Aim<u32>;
      if (entry.kind === MapEntryKind.Occupied) {
        const o = entry.value;
        const at = o.idx;
        const slot = o.map.slots.room[at];
        if (slot === null) unreachable();
        x = new ToPlace<u32>(
          () => slot[1],
          x2 => {
            o.map.slots.room[at] = [slot[0], x2];
          },
        );
      } else {
        const v = entry.value;
        const value = resolutions[depId];
        const idx = v.map.getOrPutSlot_2(v.key, autoHashContextCtxEql_U32AndU64)[0];
        v.map.slots.room[idx] = [v.key, value];
        const slot = v.map.slots.room[idx];
        if (slot === null) unreachable();
        x = new ToPlace<u32>(
          () => slot[1],
          x2 => {
            v.map.slots.room[idx] = [slot[0], x2];
          },
        );
      }
    }
  }
  const pkgId = 0 as u32;
  const from = 0 as u32;
  const deps = pkgDependencies[pkgId];
  const fromOff = deps.off;
  const end = deps.end();
  for (let depId = fromOff; depId < end; depId++) {
    const dep = dependencies[depId];
    if (!behaviorIsPeer(dep.behavior)) continue;
    const f = (treeId: u32, nameHash: u64): u32 | null => {
      for (;;) {
        if (treeId >= trees.length) break;
        const tree = trees[treeId];
        const pkgId = placed.get([treeId, nameHash], autoHashContextCtxHash_U32AndU64, autoHashContextCtxEql_U32AndU64);
        if (pkgId !== null) return pkgId;
        treeId = tree.parent;
      }
      return null;
    };
    const target = f(from, dep.nameHash);
    if (
      target !== null &&
      target !== invalid_package_id &&
      seen.insertTrue([depId, target], true, autoHashContextCtxEql_U32AndU32) === null
    )
      served.push([depId, target]);
  }
  for (const tree of trees) {
    for (const depId of tree.dependencies.get<u32>(hoisted)) {
      const pkgId = resolutions[depId];
      if (pkgId === invalid_package_id) continue;
      const ownFolderFrom =
        ownFolder.get([tree.id, dependencies[depId].nameHash], autoHashContextCtxHash_U32AndU64, autoHashContextCtxEql_U32AndU64) ??
        tree.id;
      const deps = pkgDependencies[pkgId];
      const fromOff = deps.off;
      const end = deps.end();
      for (let depId = fromOff; depId < end; depId++) {
        const dep = dependencies[depId];
        if (!behaviorIsPeer(dep.behavior)) continue;
        const f = (treeId: u32, nameHash: u64): u32 | null => {
          for (;;) {
            if (treeId >= trees.length) break;
            const tree = trees[treeId];
            const pkgId = placed.get([treeId, nameHash], autoHashContextCtxHash_U32AndU64, autoHashContextCtxEql_U32AndU64);
            if (pkgId !== null) return pkgId;
            treeId = tree.parent;
          }
          return null;
        };
        const target = f(ownFolderFrom, dep.nameHash);
        if (
          target !== null &&
          target !== invalid_package_id &&
          seen.insertTrue([depId, target], true, autoHashContextCtxEql_U32AndU32) === null
        )
          served.push([depId, target]);
      }
    }
  }
  return served.moved();
}

class Room341U32 implements Value {
  constructor(readonly all: Inline<Lasting<u32[]>, 341>) {}
}

export class OfPlaceContext {
  static ctxHash(key: [u32, u64]): u64 {
    "use inline";
    return PlaceContext.ctxHash(key);
  }

  static ctxEql(a: [u32, u64], b: [u32, u64]): boolean {
    "use inline";
    return PlaceContext.ctxEql(a, b);
  }
}

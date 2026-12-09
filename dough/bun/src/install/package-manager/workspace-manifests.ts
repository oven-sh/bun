"use on demand";
"use among threads";
import { type Bytes, isSame, isText, kept } from "../../../rust/bytes.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { Vec, mappedList, pinned, roomy, vecOf } from "../../../rust/vec.ts";
import { letters, u64 } from "dough";
import { Log } from "../../ast/index.ts";
import { crash as bunCoreGlobalCrash, resultUnwrapOrOom, resultUnwrapOrOom_UnitAllocError } from "../../bun-core/global.ts";
import { errGeneric } from "../../bun-core/output.ts";
import {
  type AutoHashContext,
  HashMap,
  OfAutoHashContext22,
  OfAutoHashContext25,
  autoHashContextCtxEql_U64,
  autoHashContextCtxEql_U8s,
  autoHashContextCtxEql_U8s_2,
  autoHashContextCtxHash_U64,
  autoHashContextCtxHash_U8s_2,
} from "../../collections/zig-hash-map.ts";
import { OfU642 } from "../../common/manuals.ts";
import { ThrownLogAndInstallErrorError } from "../../common/records.ts";
import { ownEql2, ownHash3 } from "../../common/traits.ts";
import {
  BEHAVIOR_WORKSPACE,
  type Dependency,
  type DependencyVersion,
  DependencyVersionTag,
  DependencyVersionValueKind,
  type ExternalSlice,
  FEATURES_WORKSPACE,
  Features,
  behaviorIsWorkspace,
} from "../../install-types/resolver-hooks.ts";
import { ErrorKind, type InstallErrorError, ThrownInstallErrorError, errorName } from "../error.ts";
import { invalid_package_id } from "../index.ts";
import { Lockfile, type LockfileFields, type StringBuilder, linkedWorkspacePath } from "../lockfile.ts";
import {
  Package,
  UnitAsResolverContext,
  folderRelativeToTopLevelDir,
  multiArrayListItemsDependencies,
  multiArrayListItemsResolution,
} from "../lockfile/package.ts";
import type { FindResult, FindVersionResult, PackageManifest } from "../npm.ts";
import {
  WorkspaceTarget,
  fetchEntry,
  rootPackageJsonPath as addRemoveWithFilterRootPackageJsonPath,
  selectTargets,
} from "./add-remove-with-filter.ts";
import type { PackageManager } from "./process-dependency-list.ts";
import { GetJSONOptions, getResultUnwrap } from "./workspace-package-jsoncache.ts";
import { WorkspaceGraph } from "./workspace-selection.ts";
import { TAG_Npm } from "../resolution.ts";
import { errorWriter } from "../../model/core/output.ts";
import { newParentRef, parentRefGet } from "../../ptr/index.ts";
import { type SemverStringString, builderStringHash, stringFrom, stringSlice, stringSliced } from "../../semver/index.ts";
import { Wildcard } from "../../semver/semver-query.ts";
import { type VersionFormatterU64, type VersionType, versionTypeParse } from "../../semver/version.ts";

/**
 * Root + member package.json files parsed the way `bun install` parses them, into a throw-away lockfile.
 * Errors the parse only logs (an invalid catalog range, say) fail it, as in `bun install`.
 */
export class ScratchManifests implements Value {
  constructor(
    readonly lockfile: Lockfile,
    public log: Log,
    readonly root: Inline<Pinned<Package<u64>>>,
  ) {}

  static new(): ScratchManifests {
    "use inline";
    return new ScratchManifests(Lockfile.default(), Log.init(), Package.default());
  }

  /**
   * Must run first: it fills `lockfile.workspacePaths`, which `workspace:` rows in every file resolve through.
   * `features` must include `workspaces` for that, and `isMain` for the catalogs.
   */
  parseRoot(this: Pinned<ScratchManifests>, manager: PackageManager, features: Features): true | ThrownInstallErrorError {
    // Cloned because the `workspaces` walk below may grow the cache holding this entry.
    const entry = fetchEntry(manager, WorkspaceTarget.root());
    const rootSource = pinned(entry.source.clone());
    const rootJson = entry.root;
    const result = this.root.parseWithJson(
      this.lockfile,
      manager,
      this.log,
      rootSource,
      rootJson,
      new UnitAsResolverContext(true),
      features,
    );
    if (result instanceof ThrownInstallErrorError) return result;
    return this.failOnLoggedErrors();
  }

  /**
   * Doesn't read any workspace. Uses bun.lock's workspace paths, but not its versions, which may
   * be stale.
   */
  parseRootAlone(this: Pinned<ScratchManifests>, manager: PackageManager): true | ThrownInstallErrorError {
    const installed = manager.lockfile;
    const buf = installed.buffers.stringBytes.bytes();
    const [builder, scratch]: [Pinned<StringBuilder>, LockfileFields] = this.lockfile.stringBuilderSplit();
    const all = installed.workspacePaths.getKeys();
    const values = installed.workspacePaths.getValues<[u64], Vec<SemverStringString>, [u64]>();
    const count = Math.min(all.length, values.length);
    for (let i = 0; i < count; i++) {
      const nameHash = all[i];
      const path = values[i];
      const builderPath = builder.append<SemverStringString, typeof OfU642>(stringSlice(path, buf), OfU642);
      scratch.workspacePaths.put(nameHash, builderPath, ownHash3, ownEql2);
    }
    const base = Features.main();
    return this.parseRoot(
      manager,
      new Features(
        base.dependencies,
        base.devDependencies,
        base.isMain,
        base.isWorkspace,
        base.isFolder,
        base.optionalDependencies,
        base.peerDependencies,
        base.trustedDependencies,
        /* workspaces */ false,
        base.patchedDependencies,
        base.checkForDuplicateDependencies,
        /* uncheckedWorkspaceRanges */ true,
      ),
    );
  }

  /** For a caller that continues without the file. Nothing is printed, and `log` is left clean. */
  tryParseMember(
    this: Pinned<ScratchManifests>,
    manager: PackageManager,
    target: WorkspaceTarget,
  ): Pinned<Package<u64>> | ThrownInstallErrorError {
    const room = Log.init();
    const result = getResultUnwrap(
      manager.workspacePackageJsonCache.getWithPath(room, target.packageJsonPath, new GetJSONOptions(false, true)),
    );
    if (result instanceof ThrownInstallErrorError) return result;
    let parsed: Pinned<Package<u64>> | ThrownInstallErrorError;
    const memberAs = this.parseMemberAs(
      manager,
      target,
      new Features(
        FEATURES_WORKSPACE.dependencies,
        FEATURES_WORKSPACE.devDependencies,
        FEATURES_WORKSPACE.isMain,
        FEATURES_WORKSPACE.isWorkspace,
        FEATURES_WORKSPACE.isFolder,
        FEATURES_WORKSPACE.optionalDependencies,
        FEATURES_WORKSPACE.peerDependencies,
        FEATURES_WORKSPACE.trustedDependencies,
        FEATURES_WORKSPACE.workspaces,
        FEATURES_WORKSPACE.patchedDependencies,
        FEATURES_WORKSPACE.checkForDuplicateDependencies,
        /* uncheckedWorkspaceRanges */ true,
      ),
    );
    parsed = memberAs;
    if (parsed instanceof ThrownInstallErrorError) this.log.become(Log.init());
    if (parsed instanceof ThrownInstallErrorError) return parsed;
    return parsed;
  }

  parseMember(
    this: Pinned<ScratchManifests>,
    manager: PackageManager,
    target: WorkspaceTarget,
  ): Pinned<Package<u64>> | ThrownInstallErrorError {
    "use inline";
    const result = this.parseMemberAs(manager, target, FEATURES_WORKSPACE);
    if (result instanceof ThrownInstallErrorError) return result;
    return result;
  }

  parseMemberAs(
    this: Pinned<ScratchManifests>,
    manager: PackageManager,
    target: WorkspaceTarget,
    features: Features,
  ): Pinned<Package<u64>> | ThrownInstallErrorError {
    const entry = fetchEntry(manager, target);
    const source = newParentRef(entry.source);
    const json = entry.root;
    const pkg = pinned(Package.default());
    // Unlike the root's workspaces walk, a `Features.WORKSPACE` parse never grows the cache, so the entry stays put.
    const result = pkg.parseWithJson(
      this.lockfile,
      manager,
      this.log,
      parentRefGet(source),
      json,
      new UnitAsResolverContext(true),
      features,
    );
    if (result instanceof ThrownInstallErrorError) return result;
    const failOnLoggedErrors = this.failOnLoggedErrors();
    if (failOnLoggedErrors instanceof ThrownInstallErrorError) return failOnLoggedErrors;
    return pkg.copy();
  }

  failOnLoggedErrors(this: Pinned<ScratchManifests>): true | ThrownInstallErrorError {
    "use inline";
    if (this.log.hasErrors()) return new ThrownInstallErrorError({ kind: ErrorKind.InstallFailed });
    return true;
  }
}

/** A name listed in two groups has one row per group, so the group counts. */
export function sameRow(scratch: Pinned<Dependency>, row: Pinned<Dependency>): boolean {
  "use inline";
  return row.nameHash === scratch.nameHash && row.behavior === scratch.behavior;
}

export class DeclaredDependency implements Value {
  constructor(
    /** The root or workspace package whose package.json declares it. */
    readonly workspacePkgId: u32,
    /** Its row in the package.json parse, for `DeclaredDependencies.dependency`. */
    readonly depId: u32,
    /** The npm package that the last install resolved it to, in `manager.lockfile`. */
    readonly packageId: u32,
  ) {}
}

/**
 * What the package.json files declare now. bun.lock only supplies what's installed for each
 * dependency.
 */
export class DeclaredDependencies implements Value {
  constructor(
    /**
     * The result of parsing the package.json files: dependencies, their strings and the root's
     * catalogs. It has no packages.
     */
    readonly lockfile: Lockfile,
    readonly rows: Pinned<Vec<DeclaredDependency>>,
  ) {}

  /**
   * Exits if the root package.json doesn't parse. A dependency that's declared but not installed
   * is skipped.
   */
  static load(manager: PackageManager, workspacePkgIds: Lasting<u32[]>, brokenMember: BrokenMember): DeclaredDependencies {
    const scratch = pinned(ScratchManifests.new());
    const root = brokenMember === BrokenMember.Fatal ? scratch.parseRoot(manager, Features.main()) : scratch.parseRootAlone(manager);
    if (root instanceof ThrownInstallErrorError) {
      const err = root.error;
      crash(scratch.log, err, "failed to read package.json");
    }
    const rows = pinned(new Vec<DeclaredDependency>());
    for (const workspacePkgId of workspacePkgIds) {
      const target = WorkspaceTarget.ofLockfilePackage(manager.lockfile, workspacePkgId);
      if (target === null) continue;
      let pkg: Pinned<Package<u64>>;
      if (target.nameHash === null) {
        pkg = scratch.root.copy();
      } else {
        if (brokenMember === BrokenMember.Fatal) {
          const result = scratch.parseMember(manager, target);
          if (!(result instanceof ThrownInstallErrorError)) {
            pkg = result;
          } else {
            const err = result.error;
            crash(scratch.log, err, `failed to read package.json for workspace '${asUtf8(target.name)}'`);
          }
        } else {
          const result = scratch.tryParseMember(manager, target);
          if (!(result instanceof ThrownInstallErrorError)) {
            pkg = result;
          } else {
            const err = result.error;
            errGeneric("failed to load {}: {}", [asUtf8(target.packageJsonPath), errorName(err)]);
            continue;
          }
        }
      }
      const installed = multiArrayListItemsDependencies(manager.lockfile.packages)[workspacePkgId];
      const from = pkg.dependencies.off;
      const end = pkg.dependencies.end();
      for (let depId = from; depId < end; depId++) {
        const dep = scratch.lockfile.buffers.dependencies.room[depId];
        const range = scratch.lockfile.catalogs.resolveRange(scratch.lockfile.buffers.stringBytes.bytes(), dep);
        const tag = range.tag();
        if (!(tag === DependencyVersionTag.Npm || tag === DependencyVersionTag.DistTag)) continue;
        const installedDepId = installedRow(manager.lockfile, installed, dep);
        if (installedDepId === null) continue;
        const packageId = manager.lockfile.buffers.resolutions.room[installedDepId];
        if (packageId === invalid_package_id || multiArrayListItemsResolution(manager.lockfile.packages)[packageId].tag !== TAG_Npm)
          continue;
        rows.push(new DeclaredDependency(workspacePkgId, depId, packageId));
      }
    }
    return new DeclaredDependencies(scratch.lockfile, rows);
  }

  getRows(): Lasting<DeclaredDependency[]> {
    return this.rows.all();
  }

  /** The buffer that the names in `dependency` slice into. */
  stringBytes(): Bytes {
    return this.lockfile.buffers.stringBytes.bytes();
  }

  dependency(row: DeclaredDependency): Pinned<Dependency> {
    return this.lockfile.buffers.dependencies.room[row.depId];
  }

  /** An npm range or a dist tag, `catalog:` references resolved through the root package.json. */
  range(row: DeclaredDependency): DependencyVersion {
    "use inline";
    return this.lockfile.catalogs.resolveRange(this.stringBytes(), this.dependency(row));
  }

  /** The newest version that the declared range allows, under the minimum release age. */
  findUpdate(
    row: DeclaredDependency,
    manifest: Pinned<PackageManifest>,
    minimumReleaseAgeMs: number | null,
    exclusions: Pinned<Vec<[Bytes, VersionType<u64> | null]>> | null,
  ): FindVersionResult {
    return manifest.findForDependency(this.range(row), this.stringBytes(), minimumReleaseAgeMs, exclusions);
  }
}

/** What `DeclaredDependencies.load` does when a workspace's package.json can't be read. */
export const enum BrokenMember {
  /** The command installs afterwards, which reads every member, selected or not. */
  Fatal,
  /**
   * The command only reports. If a selected workspace can't be read, its name is printed to
   * stderr. The others are never read.
   */
  LeftOut,
}

/**
 * True if `bun update` would change the installed version, or if `latest` is newer than it.
 * `bun update` can also downgrade, when a dist-tag now points to an older version.
 */
export function isOutdated(
  current: VersionType<u64>,
  currentBuf: Bytes,
  update: FindResult | null,
  latest: FindResult,
  manifest: Pinned<PackageManifest>,
): boolean {
  return (update !== null && !update.version.eql(current)) || latest.isNewerThan(manifest, current, currentBuf);
}

/** Falls back to a row of the same name when `dep` moved to another group since the last install. */
function installedRow(lockfile: Lockfile, rows: ExternalSlice<Pinned<Dependency>>, dep: Pinned<Dependency>): u32 | null {
  let sameName: u32 | null = null;
  const from = rows.off;
  const end = rows.end();
  for (let id = from; id < end; id++) {
    const row = lockfile.buffers.dependencies.room[id];
    if (sameRow(dep, row)) return id;
    if (row.nameHash === dep.nameHash && sameName === null) sameName = id as u32 | null;
  }
  return sameName;
}

/**
 * The values that `bun pm pack` and `bun publish` substitute. They're read from the files, because
 * bun.lock's versions may be stale.
 */
export class WorkspaceManifests implements Value {
  constructor(
    readonly lockfile: Lockfile,
    /**
     * Has one `Behavior.WORKSPACE` entry per workspace, with its name and its directory relative
     * to the root.
     */
    readonly rootDependencies: ExternalSlice<Pinned<Dependency>>,
    readonly rootPackageJsonPath: Bytes,
  ) {}

  /** Exits with `bun install`'s errors when the root package.json or a workspace does not parse. */
  static load(manager: PackageManager): WorkspaceManifests {
    try {
      return WorkspaceManifests.tryLoad(manager);
    } catch (e) {
      if (!(e instanceof ThrownLogAndInstallErrorError)) throw e;
      const [log, err] = e.error;
      crash(log, err, "failed to read workspace package.json files");
    }
  }

  /** For a caller that continues without them. An unreadable root package.json still exits. */
  static tryLoad(manager: PackageManager): WorkspaceManifests {
    // Only what pack reads. The checks that `bun install` runs on the root's lists don't fail a
    // pack.
    const features = new Features(
      /* dependencies */ false,
      /* devDependencies */ false,
      /* isMain */ true,
      /* isWorkspace */ false,
      /* isFolder */ false,
      /* optionalDependencies */ false,
      /* peerDependencies */ false,
      /* trustedDependencies */ false,
      /* workspaces */ true,
      /* patchedDependencies */ false,
      /* checkForDuplicateDependencies */ false,
      /* uncheckedWorkspaceRanges */ false,
    );
    const scratch = pinned(ScratchManifests.new());
    const result = scratch.parseRoot(manager, features);
    if (result instanceof ThrownInstallErrorError) {
      const err = result.error;
      throw new ThrownLogAndInstallErrorError([scratch.log, err]);
    }
    // `workspace:` also links the root package by its name, unless a member has that name.
    const rootNameHash = scratch.root.nameHash;
    const lockfile = scratch.lockfile;
    if (rootNameHash !== 0n && !lockfile.workspacePaths.containsU64(rootNameHash)) {
      lockfile.workspacePaths.put(rootNameHash, stringFrom(letters(".")), ownHash3, ownEql2);
      resultUnwrapOrOom_UnitAllocError(true);
      const version = fetchEntry(manager, WorkspaceTarget.root()).root.get(letters("version"));
      const version2 = version !== null ? version.asUtf8StringLiteral() : null;
      if (version2 !== null) {
        const version = resultUnwrapOrOom(lockfile.stringBuf().append(version2));
        const parsed = pinned(versionTypeParse(stringSliced(version, lockfile.buffers.stringBytes.bytes())));
        if (parsed.valid && parsed.wildcard === Wildcard.None) {
          lockfile.workspaceVersions.put(rootNameHash, parsed.version.min(), ownHash3, ownEql2);
          resultUnwrapOrOom_UnitAllocError(true);
        }
      }
    }
    return new WorkspaceManifests(scratch.lockfile, scratch.root.dependencies, addRemoveWithFilterRootPackageJsonPath());
  }

  /**
   * Returns true if `workspace:` can link to a package named `name`, which is either a workspace
   * or the root package.
   */
  hasWorkspace(name: Bytes): boolean {
    const nameHash = builderStringHash(name);
    return this.lockfile.workspacePaths.containsU64(nameHash);
  }

  /** The workspace `workspace:<path>` in `packageDir` links, per `Package.parseDependency`. */
  workspaceNameAtPath(packageDir: Bytes, path: Bytes): Bytes | null {
    // Joined as a path, a bare `workspace:` would refer to `packageDir` itself.
    if (path.length === 0) return null;
    const folderRelative = folderRelativeToTopLevelDir(packageDir, path);
    if (folderRelative === null) return null;
    const relativeDirectory = folderRelative.asSlice();
    const stringBuf = this.lockfile.buffers.stringBytes.bytes();
    const found =
      this.rootDependencies.get(this.lockfile.buffers.dependencies.all()).find(item => {
        const holds =
          behaviorIsWorkspace(item.behavior) &&
          item.version.value.kind === DependencyVersionValueKind.Workspace &&
          isSame(stringSlice(item.version.value.value, stringBuf), relativeDirectory);
        return holds;
      }) ?? null;
    return found !== null ? stringSlice(found.name, stringBuf) : null;
  }

  containsPackageDir(packageDir: Bytes): boolean {
    const folderRelative = folderRelativeToTopLevelDir(packageDir, letters("."));
    return (
      (folderRelative !== null && isText(folderRelative.asSlice(), ".")) || this.workspaceNameAtPath(packageDir, letters(".")) !== null
    );
  }

  workspaceVersion(name: Bytes): Pinned<VersionFormatterU64> | null {
    const nameHash = builderStringHash(name);
    const version = this.lockfile.workspaceVersions.get_2(nameHash, ownHash3, ownEql2);
    if (version === null) return null;
    return version.fmt(this.lockfile.buffers.stringBytes.bytes());
  }

  /** The range as written. `""` or `"default"` names the default catalog. */
  catalogVersion(catalogName: Bytes, dependencyName: Bytes): Bytes | null {
    "use inline";
    const stringBuf = this.lockfile.buffers.stringBytes.bytes();
    const dependency = this.lockfile.catalogs.find(stringBuf, catalogName, dependencyName);
    if (dependency === null) return null;
    return stringSlice(dependency.version.literal, stringBuf);
  }
}

/** Graph index i == `targets[i]`; the target whose `nameHash` is `null` is the root. */
export function relationGraph(manager: PackageManager, targets: Lasting<WorkspaceTarget[]>, pattern: Bytes): WorkspaceGraph {
  const scratch = pinned(ScratchManifests.new());
  const result = scratch.parseRoot(manager, Features.main());
  if (result instanceof ThrownInstallErrorError) {
    const err = result.error;
    crashForFilter(scratch.log, pattern, err);
  }
  const parsed = pinned(roomy<[u32, Pinned<Package<u64>>]>(targets.length));
  for (let i = 0; i < targets.length; i++) {
    const target = targets[i];
    if (target.nameHash === null) {
      const x = i >>> 0;
      const old = pinned(scratch.root.moved());
      scratch.root.become(Package.default());
      parsed.push([x, old]);
      continue;
    }
    const member = scratch.parseMember(manager, target);
    if (!(member instanceof ThrownInstallErrorError)) {
      const pkg = pinned(member.copy());
      parsed.push([i >>> 0, pkg.copy()]);
    } else {
      const err = member.error;
      crashForFilter(scratch.log, pattern, err);
    }
  }
  const sbuf = scratch.lockfile.buffers.stringBytes.bytes();
  const dbuf = scratch.lockfile.buffers.dependencies.all();
  const indexByPath = pinned(HashMap.withCapacity<Bytes, AutoHashContext, typeof OfAutoHashContext25>(targets.length, OfAutoHashContext25));
  const indexByHash = pinned(HashMap.withCapacity<u64, AutoHashContext, typeof OfAutoHashContext22>(targets.length, OfAutoHashContext22));
  for (let i = 0; i < targets.length; i++) {
    const target = targets[i];
    const hash = target.nameHash;
    if (hash === null) continue;
    indexByHash.insert_2(hash, i >>> 0, autoHashContextCtxEql_U64);
    const path = scratch.lockfile.workspacePaths.get_2(hash, ownHash3, ownEql2);
    if (path !== null) indexByPath.insert_2(stringSlice(path, sbuf), i >>> 0, autoHashContextCtxEql_U8s);
  }
  const edges = pinned(new Vec<[u32, u32]>());
  const all = parsed.all();
  for (const [from, pkg] of all) {
    for (const dep of pkg.dependencies.get(dbuf)) {
      if (dep.behavior === BEHAVIOR_WORKSPACE) continue;
      const version = scratch.lockfile.catalogs.resolveRange(sbuf, dep);
      const x = version.value;
      let to: u32 | null;
      if (x.kind === DependencyVersionValueKind.Workspace) {
        const workspace = x.value;
        const indexByPathX = indexByPath.get(stringSlice(workspace, sbuf), autoHashContextCtxHash_U8s_2, autoHashContextCtxEql_U8s_2);
        to = indexByPathX ?? indexByHash.get(dep.nameHash, autoHashContextCtxHash_U64, autoHashContextCtxEql_U64) ?? null;
      } else if (x.kind === DependencyVersionValueKind.Npm) {
        const npm = x.value;
        const semverStringString = linkedWorkspacePath(
          manager.options.linkWorkspacePackages,
          scratch.lockfile.workspacePaths,
          scratch.lockfile.workspaceVersions,
          builderStringHash(stringSlice(npm.name, sbuf)),
          npm.version,
          sbuf,
        );
        const x2 =
          semverStringString !== null
            ? indexByPath.get(stringSlice(semverStringString, sbuf), autoHashContextCtxHash_U8s_2, autoHashContextCtxEql_U8s_2)
            : null;
        to = x2;
      } else {
        to = null;
      }
      if (to === null) continue;
      if (to === from) continue;
      edges.push([from, to]);
    }
  }
  return WorkspaceGraph.fromEdges(targets.length, edges);
}

/**
 * Returns the package.json paths that `--filter` selects (all of them without a filter). Each one
 * comes after the ones it depends on.
 */
export function selectedInDependencyOrder(manager: PackageManager, originalCwd: Bytes): Vec<Bytes> {
  const workspaceTargets = selectTargets(manager, originalCwd);
  if (workspaceTargets instanceof ThrownInstallErrorError) {
    const err = workspaceTargets.error;
    errGeneric("failed to select workspaces: {}", [errorName(err)]);
    bunCoreGlobalCrash();
  }
  const pattern = manager.options.filterPatterns.length > 0 ? manager.options.filterPatterns[0] : null;
  const graph = relationGraph(manager, vecOf(workspaceTargets.all().slice()).all(), pattern ?? letters("*"));
  return mappedList<u32, Bytes>(graph.dependencyOrder().all(), item => kept(workspaceTargets.room[item].packageJsonPath)).moved();
}

function crashForFilter(log: Log, pattern: Bytes, err: InstallErrorError): never {
  crash(log, err, `failed to read workspace dependencies for --filter "${asUtf8(pattern)}"`);
}

/** If there are parse errors, they explain the failure. `what` and `err` are the fallback. */
function crash(log: Log, err: InstallErrorError, what: string): never {
  "use inline";
  if (log.hasErrors()) log.print(errorWriter());
  else errGeneric("{}: {}", [what, errorName(err)]);
  bunCoreGlobalCrash();
}

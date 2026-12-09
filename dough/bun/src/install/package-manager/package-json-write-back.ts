"use on demand";
"use among threads";
import { type Bytes, NOTHING, bytesNear, isSame, kept } from "../../../rust/bytes.ts";
import { Ref, orderOf } from "../../../rust/core.ts";
import { Formatter, displayed } from "../../../rust/formatting.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { positionFrom } from "../../../rust/lists.ts";
import { Vec, pinned, roomy, rotate } from "../../../rust/vec.ts";
import { u64 } from "dough";
import type { Expr } from "../../ast/expr.ts";
import { Log } from "../../ast/index.ts";
import { quote, redacted, redactedFmt_BStr } from "../../bun-core/fmt.ts";
import { crash } from "../../bun-core/global.ts";
import { Destination, errGeneric, printTintedTo } from "../../bun-core/output.ts";
import { StringArrayHashMap } from "../../collections/array-hash-map.ts";
import { DynamicBitSet, Range } from "../../collections/bit-set.ts";
import { sortSliceUnstableBy } from "../../collections/index-sort.ts";
import { DependencyGroup, Features, behaviorIsOptionalPeer, behaviorIsWorkspace } from "../../install-types/resolver-hooks.ts";
import {
  dependencyCloneIn,
  dependencyCloneWithDifferentBuffers_LockfileRealStringBuilderZigHashMapHashMapU61i646l,
} from "../dependency.ts";
import { ThrownInstallErrorError } from "../error.ts";
import { invalid_package_id } from "../index.ts";
import type { Lockfile, LockfileFields, StringBuilder } from "../lockfile.ts";
import { OverrideMap } from "../lockfile/override-map.ts";
import {
  Package,
  multiArrayListItemsDependencies,
  multiArrayListItemsDependenciesMut,
  multiArrayListItemsName,
  multiArrayListItemsNameHash,
  multiArrayListItemsResolution,
  multiArrayListItemsResolutionsMut,
} from "../lockfile/package.ts";
import { type PackageUpdateInfo, Subcommand, type UpdateTargetWorkspace } from "../package-manager.ts";
import { editRootAfterInstall, editTarget } from "./add-catalog.ts";
import {
  type PendingWrite,
  WorkspaceTarget,
  fetchEntry,
  fetchEntryRoot,
  storeEntry,
  workspacePackageJsonPath,
  writeTarget,
} from "./add-remove-with-filter.ts";
import {
  Declared,
  EditOptions,
  editCatalogsAfterUpdate,
  editTrustedDependencies,
  editUpdateEntries,
  editUpdateNoArgs,
  fateOfDeclared,
  movesToTarget,
} from "./package-jsoneditor.ts";
import {
  DO_TRUST_DEPENDENCIES_FROM_ARGS,
  DO_UPDATE_TO_LATEST,
  DO_WRITE_PACKAGE_JSON,
  enableExactVersions,
  logLevelIsSilent,
} from "./package-manager-options.ts";
import type { PackageManager } from "./process-dependency-list.ts";
import type { UpdateRequest } from "./update-request.ts";
import { ScratchManifests, sameRow } from "./workspace-manifests.ts";
import { GetJSONOptions, GetResultKind, WorkspacePackageJSONCache } from "./workspace-package-jsoncache.ts";
import { TAG_Root, TAG_Workspace } from "../resolution.ts";
import { ThrownJsPrinterErrorError } from "../../js-printer/error.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { exit } from "../../model/core.ts";
import { errorWriter, flush as coreOutputFlush } from "../../model/core/output.ts";
import { GenericPath } from "../../paths/path.ts";
import { FileSystem } from "../../resolver/index.ts";
import { stringSlice } from "../../semver/index.ts";

/** A package.json whose cache entry was re-printed; `target.name_hash == None` is the root. */
export class EditedPackageJson implements Value {
  constructor(
    public target: WorkspaceTarget,
    /** The command's positionals were applied to this file's dependency lists. */
    public receivedRequests: boolean,
  ) {}
}

function push(edited: Pinned<Vec<Pinned<EditedPackageJson>>>, target: WorkspaceTarget, receivedRequests: boolean): void {
  const existing = edited.all().find(item => item.target.nameHash === target.nameHash) ?? null;
  if (existing !== null) {
    existing.receivedRequests ||= receivedRequests;
    return;
  }
  edited.push(new EditedPackageJson(target, receivedRequests));
}

export function record(manager: PackageManager, target: WorkspaceTarget, receivedRequests: boolean): void {
  push(manager.editedPackageJsons, target, receivedRequests);
}

/** A package.json whose cache entry a migration edited, and what to report once it's written. */
export class MigratedPackageJson implements Value {
  constructor(
    public target: WorkspaceTarget,
    readonly edits: Inline<Pinned<Vec<string>>>,
  ) {}
}

/** Commands that load the lockfile twice (`bun update -r`, `bun audit fix`) record an edit twice. */
export function recordMigrated(manager: PackageManager, target: WorkspaceTarget, edits: Pinned<Vec<string>>): void {
  const migrated = manager.migratedPackageJsonMoves;
  const existing = migrated.all().find(item => item.target.nameHash === target.nameHash) ?? null;
  if (existing === null) {
    migrated.push(new MigratedPackageJson(target, edits.moved()));
    return;
  }
  for (const edit of edits.all()) if (!existing.edits.all().includes(edit)) existing.edits.push(edit);
}

/** Just before the migrated lockfile that depends on them is saved. */
export function writeMigrated(manager: PackageManager): void {
  if (manager.migratedPackageJsonMoves.length === 0) return;
  const migrated = pinned(manager.migratedPackageJsonMoves.taken());
  for (const file of migrated.all()) if (!writeTarget(manager, file.target)) exit(1);
  if (logLevelIsSilent(manager.options.logLevel)) return;
  for (const file of migrated.all()) {
    const topLevelDir = FileSystem.get().topLevelDir();
    const relative = pinned(GenericPath.relative(topLevelDir, file.target.packageJsonPath));
    const p = file.edits.all().join(", ");
    const p1 = relative.asSlice();
    printTintedTo(Destination.Stderr, c => `${c.d}${p} in ${c.r}${c.green}${asUtf8(p1)}${c.r}\n`);
  }
}

/**
 * Phase 0, before the lockfile is cleaned. `bun add ./folder` knows the package's name now, and
 * only one dependency can have that name.
 */
export function foldResolvedPositionals(manager: PackageManager): void {
  if (manager.subcommand !== Subcommand.Add || manager.options.addCatalog !== null || manager.updateRequests.every(x => x.isAliased))
    return;
  const targetList = manager.options.update.prop;
  const moveToTarget = movesToTarget(manager);
  const all = manager.editedPackageJsons.all();
  const targets = pinned(new Vec<WorkspaceTarget>());
  for (const item of all) {
    if (!item.receivedRequests) continue;
    targets.push(item.target.clone());
  }
  const dropped = pinned(new Vec<[u32, usize]>());
  for (const target of targets.all()) {
    const written = fetchEntryRoot(manager, target).asProperty(targetList);
    if (written === null) continue;
    const requests = manager.updateRequests;
    const lockfile = manager.lockfile;
    const workspaceId = lockfile.getWorkspacePackageId(target.nameHash);
    const list = multiArrayListItemsDependencies(lockfile.packages)[workspaceId];
    const from = list.off;
    const to = (list.off + list.len) >>> 0;
    for (let index = 0; index < requests.length; index++) {
      const request = requests[index];
      // An entry that already had this literal took the request, so there is no second row.
      if (request.isAliased || written.expr.asProperty(request.getName()) === null) continue;
      const buf = lockfile.buffers.stringBytes.bytes();
      const rows = lockfile.buffers.dependencies.all();
      const [from2, end]: [usize, usize] = [from, to];
      let positional: usize | null = null;
      for (let item = from2; item < end; item++) {
        if (request.matchesExactly(rows[item], buf) && isSame(DependencyGroup.propForBehavior(rows[item].behavior), targetList)) {
          positional = item;
          break;
        }
      }
      if (positional === null) continue;
      const name = stringSlice(rows[positional].name, buf);
      // It isn't resolved, or its package.json has no name, which two unrelated packages can
      // have in common.
      if (name.length === 0 || isSame(name, request.getName())) continue;
      const takesSpec = pinned(new Vec<usize>());
      let folded: boolean = false;
      const [from3, end2]: [usize, usize] = [from, to];
      for (let i = from3; i < end2; i++) {
        const declared = rows[i];
        if (
          i === positional ||
          declared.nameHash !== rows[positional].nameHash ||
          !isSame(stringSlice(declared.name, buf), name) ||
          behaviorIsOptionalPeer(declared.behavior) ||
          behaviorIsWorkspace(declared.behavior)
        )
          continue;
        // The same command also asked for this package another way (`./a-v1 ./a-v2`).
        const other = positionFrom(0, requests.length, i2 => i2 !== index && requests[i2].matchesExactly(declared, buf));
        if (other !== null) {
          coreOutputFlush();
          const x = "{} and {} both resolve to {}";
          const formatter = new Formatter();
          redactedFmt_BStr(redacted(requests[Math.min(other, index)].getVersionBuf()), formatter);
          const quote2 = quote(bytesNear(formatter.text));
          const formatter2 = new Formatter();
          redactedFmt_BStr(redacted(requests[Math.max(other, index)].getVersionBuf()), formatter2);
          errGeneric(x, [displayed(quote2), displayed(quote(bytesNear(formatter2.text))), displayed(quote(name))]);
          printTintedTo(Destination.Stderr, c => `${c.blue}note${c.r}${c.d}:${c.r} add only one of them\n`);
          crash();
        }
        const declaredList = DependencyGroup.propForBehavior(declared.behavior);
        switch (fateOfDeclared(declaredList, targetList, moveToTarget)) {
          case Declared.Stays:
            break;
          case Declared.Removed:
            dropped.push([workspaceId, i]);
            break;
          default:
            takesSpec.push(i);
            folded ||= !moveToTarget || isSame(declaredList, targetList);
            break;
        }
      }
      for (const declared of takesSpec.all()) {
        const version = lockfile.buffers.dependencies.room[positional].version.clone();
        lockfile.buffers.dependencies.room[declared].version = version;
        lockfile.buffers.resolutions.room[declared] = lockfile.buffers.resolutions.room[positional];
      }
      if (folded) dropped.push([workspaceId, positional]);
    }
  }
  // Highest index first, because a removal only shifts the dependencies after it.
  sortSliceUnstableBy<[u32, usize]>(dropped.all(), (a, b) => {
    return orderOf(b[1], a[1]);
  });
  const lockfile = manager.lockfile;
  const droppedAll = dropped.all();
  for (const [workspaceId, row] of droppedAll) {
    const list = multiArrayListItemsDependencies(lockfile.packages)[workspaceId];
    const to = (list.off + list.len) >>> 0;
    const [from, to2]: [usize, usize] = [row, to];
    rotate(lockfile.buffers.dependencies.room, from, to2, 1);
    rotate(lockfile.buffers.resolutions.room, row, to, 1);
    const dependenciesMut = multiArrayListItemsDependenciesMut(lockfile.packages);
    dependenciesMut[workspaceId] = dependenciesMut[workspaceId].withLen((dependenciesMut[workspaceId].len - 1) >>> 0);
    const resolutionsMut = multiArrayListItemsResolutionsMut(lockfile.packages);
    resolutionsMut[workspaceId] = resolutionsMut[workspaceId].withLen((resolutionsMut[workspaceId].len - 1) >>> 0);
  }
}

/** How the version strings that `editAfterResolve` wrote to package.json changed the lockfile. */
class Synced implements Value {
  constructor(
    /**
     * A dependency that had resolved to a registry package now has a version range that matches a
     * workspace, so it was resolved to that workspace instead.
     */
    readonly links: boolean,
  ) {}

  static default(): Synced {
    return new Synced(false);
  }
}

/**
 * Phase 1, before bun.lock is saved: puts the resolved versions into the in-memory copies of the
 * edited package.json files, which `flush` writes later, and into the lockfile.
 */
export function editAfterResolve(manager: PackageManager): Synced | ThrownInstallErrorError {
  "use inline";
  if (
    manager.pendingFilteredWrite === null &&
    manager.updateTargetWorkspaces === null &&
    !manager.editedPackageJsons.all().some(x => x.receivedRequests)
  )
    return Synced.default();
  const result = editAfterResolveSlow(manager);
  if (result instanceof ThrownInstallErrorError) return result;
  return result;
}

function editAfterResolveSlow(manager: PackageManager): Synced | ThrownInstallErrorError {
  "use noinline";
  const edited = pinned(manager.editedPackageJsons.taken());
  const updates = manager.updateRequests;
  manager.updateRequests = [];
  const exact = enableExactVersions(manager.options.enable);
  const all = edited.all();
  const cwd = positionFrom(0, all.length, i => all[i].receivedRequests);
  let e: ThrownInstallErrorError;
  let result: Synced | ThrownInstallErrorError;
  tried: {
    failed: {
      const pending = manager.pendingFilteredWrite;
      manager.pendingFilteredWrite = null as Pinned<PendingWrite> | null;
      if (pending !== null) {
        const result = pending.editEntries(manager, updates);
        manager.pendingFilteredWrite = pending as Pinned<PendingWrite> | null;
        if (result instanceof ThrownInstallErrorError) {
          e = result;
          break failed;
        }
      } else {
        const targets = manager.updateTargetWorkspaces;
        manager.updateTargetWorkspaces = null as Lasting<UpdateTargetWorkspace[]> | null;
        if (targets !== null) {
          const result = editUpdateTargets(manager, targets, edited, exact);
          manager.updateTargetWorkspaces = targets as Lasting<UpdateTargetWorkspace[]> | null;
          if (result instanceof ThrownInstallErrorError) {
            e = result;
            break failed;
          }
        } else if (cwd !== null) {
          const managerEditCwd = editCwd(manager, edited, cwd, updates, exact);
          if (managerEditCwd instanceof ThrownInstallErrorError) {
            e = managerEditCwd;
            break failed;
          }
        }
      }
      const lockfile = syncLockfile(manager, edited.all());
      if (lockfile instanceof ThrownInstallErrorError) {
        e = lockfile;
        break failed;
      }
      result = lockfile;
      break tried;
    }
    result = e;
  }
  if (!(result instanceof ThrownInstallErrorError) && updates.length !== 0)
    manager.lockfile.bindUpdateRequests(manager.pendingFilteredWrite, manager.workspaceNameHash, updates);
  manager.updateRequests = updates;
  manager.editedPackageJsons.become(edited);
  const synced = result;
  if (synced instanceof ThrownInstallErrorError) return synced;
  return synced;
}

/** Bare `bun update -r` / `bun update --filter`: every targeted root/workspace package.json (named requests take the `pending` branch instead). */
function editUpdateTargets(
  manager: PackageManager,
  targets: Lasting<UpdateTargetWorkspace[]>,
  edited: Pinned<Vec<Pinned<EditedPackageJson>>>,
  exact: boolean,
): true | ThrownInstallErrorError {
  const selected = pinned(new Vec<WorkspaceTarget>());
  const lockfile = manager.lockfile;
  const buf = lockfile.buffers.stringBytes.bytes();
  const resolutions = multiArrayListItemsResolution(lockfile.packages);
  const nameHashes = multiArrayListItemsNameHash(lockfile.packages);
  const names = multiArrayListItemsName(lockfile.packages);
  const end = resolutions.length;
  for (let pkgId = 0; pkgId < end; pkgId++) {
    const res = pinned(resolutions[pkgId].copy());
    let nameHash: u64 | null;
    let rel: Bytes;
    if (res.tag === TAG_Root) {
      nameHash = null;
      rel = NOTHING;
    } else if (res.tag === TAG_Workspace) {
      nameHash = nameHashes[pkgId];
      rel = stringSlice(res.workspace(), buf);
    } else {
      continue;
    }
    const name = stringSlice(names[pkgId], buf);
    if (!targets.some(x => x.matches(nameHash === null, nameHashes[pkgId], name))) continue;
    selected.push(new WorkspaceTarget(kept(name), nameHash, workspacePackageJsonPath(rel)));
  }
  const updateToLatest = (manager.options.do_ & DO_UPDATE_TO_LATEST) !== 0;
  for (const target of selected.all()) {
    let ast = fetchEntryRoot(manager, target);
    const updating = pinned(StringArrayHashMap.default2<Pinned<PackageUpdateInfo>>());
    const editOptionss: Lasting<EditOptions[]> = [new EditOptions(true, true), new EditOptions(exact, false)];
    for (const options of editOptionss) {
      const ref = new Ref<Expr>(ast);
      editUpdateEntries(manager.lockfile, updating, target.nameHash, updateToLatest, ref, options, (given, given2) => true);
      ast = ref.value;
    }
    storeEntry(manager, target, ast);
    push(edited, target, false);
  }
  if (manager.updatingCatalogs.length !== 0) {
    const root = WorkspaceTarget.root();
    const rootAst = fetchEntryRoot(manager, root);
    if (editCatalogsAfterUpdate(manager, rootAst)) {
      storeEntry(manager, root, rootAst);
      push(edited, root, false);
    }
  }
  return true;
}

/** `bun add` / `bun update [names]` / `bun link` in the cwd's package.json, plus the root when its catalogs changed. */
function editCwd(
  manager: PackageManager,
  edited: Pinned<Vec<Pinned<EditedPackageJson>>>,
  cwdIndex: usize,
  updates: Lasting<Pinned<UpdateRequest>[]>,
  exact: boolean,
): true | ThrownInstallErrorError {
  const cwdTarget = edited.room[cwdIndex].target.clone();
  const inRoot = cwdTarget.nameHash === null;
  const options = new EditOptions(exact, false);
  let ast = fetchEntryRoot(manager, cwdTarget);
  if (updates.length === 0) {
    if (manager.subcommand === Subcommand.Update) {
      const ref = new Ref<Expr>(ast);
      editUpdateNoArgs(manager, ref, options);
      ast = ref.value;
    }
    if (inRoot && manager.updatingCatalogs.length !== 0) editCatalogsAfterUpdate(manager, ast);
  } else {
    const dependencyList = manager.options.update.prop;
    let slice = updates;
    const ref = new Ref<Lasting<Pinned<UpdateRequest>[]>>(slice);
    const ref2 = new Ref<Expr>(ast);
    editTarget(manager, ref, ref2, dependencyList, options);
    slice = ref.value;
    ast = ref2.value;
  }
  const catalogMode = manager.options.addCatalog !== null;
  if (catalogMode && inRoot) editRootAfterInstall(manager, ast);
  storeEntry(manager, cwdTarget, ast);
  if (inRoot) return true;
  const root = WorkspaceTarget.root();
  const rootAst = fetchEntryRoot(manager, root);
  let changed: boolean = catalogMode && updates.length !== 0;
  if (manager.updatingCatalogs.length !== 0) {
    const more = editCatalogsAfterUpdate(manager, rootAst);
    changed ||= more;
  }
  if (catalogMode) editRootAfterInstall(manager, rootAst);
  if (changed) {
    storeEntry(manager, root, rootAst);
    push(edited, root, false);
  }
  return true;
}

/** Package id of each edited file's row in `lockfile` (`invalid_package_id` when the workspace has none). */
function targetPackageIds(lockfile: Lockfile, edited: Lasting<Pinned<EditedPackageJson>[]>): Vec<u32> {
  const resolutions = multiArrayListItemsResolution(lockfile.packages);
  const nameHashes = multiArrayListItemsNameHash(lockfile.packages);
  const all = pinned(new Vec<u32>());
  all.reserve(edited.length);
  for (const item of edited) {
    const hash = item.target.nameHash;
    let x: u32;
    if (hash !== null) {
      const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, resolutions.length]);
      const from = ref.value[0];
      const end = ref.value[1];
      let found: usize | null = null;
      for (let item = from; item < end; item++) {
        if (resolutions[item].tag === TAG_Workspace && nameHashes[item] === hash) {
          found = item;
          break;
        }
      }
      x = found !== null ? found >>> 0 : invalid_package_id;
    } else {
      x = 0;
    }
    all.push(x);
  }
  return all.moved();
}

/** The root and every edited member, with its position in `edited`. */
function parseEdited(
  manager: PackageManager,
  scratch: Pinned<ScratchManifests>,
  edited: Lasting<Pinned<EditedPackageJson>[]>,
): Pinned<Vec<[usize, Pinned<Package<u64>>]>> | ThrownInstallErrorError {
  const result = scratch.parseRoot(manager, Features.main());
  if (result instanceof ThrownInstallErrorError) return result;
  const old = pinned(scratch.root.moved());
  scratch.root.become(Package.default());
  let rootPkg: Pinned<Package<u64>> | null = old;
  const parsed = pinned(roomy<[usize, Pinned<Package<u64>>]>(edited.length));
  for (let i = 0; i < edited.length; i++) {
    const e = edited[i];
    if (e.target.nameHash === null) {
      const old: Pinned<Package<u64>> | null = rootPkg === null ? null : rootPkg.copy();
      rootPkg = null;
      if (old !== null) parsed.push([i, old]);
      continue;
    }
    const member = scratch.parseMember(manager, e.target);
    if (member instanceof ThrownInstallErrorError) return member;
    parsed.push([i, member]);
  }
  return parsed;
}

/**
 * Copies the edited package.json files' dependency versions, overrides and catalogs into the
 * lockfile, so that the next install finds no difference between the two.
 */
function syncLockfile(manager: PackageManager, edited: Lasting<Pinned<EditedPackageJson>[]>): Synced | ThrownInstallErrorError {
  const scratch = pinned(ScratchManifests.new());
  const parsed = parseEdited(manager, scratch, edited);
  if (parsed instanceof ThrownInstallErrorError) {
    const err = parsed.error;
    scratch.log.print(errorWriter());
    return new ThrownInstallErrorError(err);
  }
  const { lockfile: scratch2, log } = scratch;
  const targetIds = pinned(targetPackageIds(manager.lockfile, edited));
  const sbuf = scratch2.buffers.stringBytes.bytes();
  const lockfile = manager.lockfile;
  const overridesChanged = OverrideMap.changed(lockfile.overrides, lockfile.buffers.stringBytes.bytes(), scratch2.overrides, sbuf);
  // Explains why an override is gone: the workspaces no longer agree on the literal that its
  // `$name` refers to.
  if (overridesChanged && !logLevelIsSilent(manager.options.logLevel)) log.print(errorWriter());
  const rewritten = pinned(new Vec<u32>());
  const all = parsed.all();
  for (const [i, pkg] of all) {
    const targetId = targetIds.room[i];
    if (targetId === invalid_package_id) continue;
    const isRoot = edited[i].target.nameHash === null;
    const row = multiArrayListItemsDependencies(manager.lockfile.packages)[targetId];
    const scratchDeps = pkg.dependencies.get(scratch2.buffers.dependencies.all());
    const lbuf = manager.lockfile.buffers.stringBytes.bytes();
    const rowDeps = row.get(manager.lockfile.buffers.dependencies.all());
    // Zero-length while every scratch dep so far matched the row at its own index.
    let claimed: Pinned<DynamicBitSet> = DynamicBitSet.default();
    const changed = pinned(new Vec<[usize, usize]>());
    for (let si = 0; si < scratchDeps.length; si++) {
      const s = scratchDeps[si];
      const sameIndex = si < rowDeps.length && !claimed.isSetAllowOutOfBound(si, false) && sameRow(s, rowDeps[si]);
      let ti: usize;
      if (sameIndex) {
        if (si < claimed.bitLength) claimed.set(si);
        ti = si;
      } else {
        if (claimed.bitLength === 0 && rowDeps.length !== 0) {
          claimed = DynamicBitSet.initEmpty(rowDeps.length);
          claimed.setRangeValue(new Range(0, Math.min(si, rowDeps.length)), true);
        }
        const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, rowDeps.length]);
        const from = ref.value[0];
        const end = ref.value[1];
        let ti2: usize | null = null;
        for (let item = from; item < end; item++) {
          if (!claimed.isSet(item) && sameRow(s, rowDeps[item])) {
            ti2 = item;
            break;
          }
        }
        if (ti2 === null) continue;
        claimed.set(ti2);
        ti = ti2;
      }
      if (!isSame(stringSlice(rowDeps[ti].version.literal, lbuf), stringSlice(s.version.literal, sbuf))) changed.push([ti, si]);
    }
    const syncMaps =
      isRoot &&
      (!scratch2.overrides.isEmpty() ||
        scratch2.catalogs.hasAny() ||
        !manager.lockfile.overrides.isEmpty() ||
        manager.lockfile.catalogs.hasAny());
    if (changed.length === 0 && !syncMaps) continue;
    const known = manager.knownNpmAliases;
    const [builder, lf]: [Pinned<StringBuilder>, LockfileFields] = manager.lockfile.stringBuilderSplit();
    const rows = row.mut(lf.dependencies.all());
    const changedAll = changed.all();
    for (const [ti, si] of changedAll) {
      const cloneIn2 = dependencyCloneIn(
        scratchDeps[si],
        known,
        sbuf,
        builder,
        dependencyCloneWithDifferentBuffers_LockfileRealStringBuilderZigHashMapHashMapU61i646l,
      );
      if (cloneIn2 instanceof ThrownInstallErrorError) return cloneIn2;
      rows[ti] = cloneIn2;
    }
    if (syncMaps) {
      const pinned2 = scratch2.overrides.clone(
        known,
        sbuf,
        builder,
        dependencyCloneWithDifferentBuffers_LockfileRealStringBuilderZigHashMapHashMapU61i646l,
      );
      if (pinned2 instanceof ThrownInstallErrorError) return pinned2;
      lf.overrides.become(pinned2);
      const result2 = scratch2.catalogs.clone(
        known,
        sbuf,
        builder,
        dependencyCloneWithDifferentBuffers_LockfileRealStringBuilderZigHashMapHashMapU61i646l,
      );
      if (result2 instanceof ThrownInstallErrorError) return result2;
      lf.catalogs.become(result2);
    }
    for (const item of changed.all()) rewritten.push((row.off + (item[0] >>> 0)) >>> 0);
  }
  // `steerUsedCatalogsToLatest` ran, also when the root is not edited.
  if (
    (manager.options.do_ & DO_UPDATE_TO_LATEST) === DO_UPDATE_TO_LATEST &&
    scratch2.catalogs.hasAny() &&
    edited.every(x => x.target.nameHash !== null)
  ) {
    const known = manager.knownNpmAliases;
    const [builder, lf]: [Pinned<StringBuilder>, LockfileFields] = manager.lockfile.stringBuilderSplit();
    const pinned2 = scratch2.catalogs.clone(
      known,
      sbuf,
      builder,
      dependencyCloneWithDifferentBuffers_LockfileRealStringBuilderZigHashMapHashMapU61i646l,
    );
    if (pinned2 instanceof ThrownInstallErrorError) return pinned2;
    lf.catalogs.become(pinned2);
  }
  // A `$name` of the root can name a literal that only a member declares.
  if (overridesChanged && edited.every(x => x.target.nameHash !== null)) {
    const known = manager.knownNpmAliases;
    const [builder, lf]: [Pinned<StringBuilder>, LockfileFields] = manager.lockfile.stringBuilderSplit();
    const pinned2 = scratch2.overrides.clone(
      known,
      sbuf,
      builder,
      dependencyCloneWithDifferentBuffers_LockfileRealStringBuilderZigHashMapHashMapU61i646l,
    );
    if (pinned2 instanceof ThrownInstallErrorError) return pinned2;
    lf.overrides.become(pinned2);
  }
  // An override can decide a rewritten row, so the rows are bound once the overrides are synced.
  const linkWorkspacePackages = manager.options.linkWorkspacePackages;
  let links: boolean = false;
  for (const row of rewritten.all()) {
    const more = manager.lockfile.bindWorkspaceLink(row, linkWorkspacePackages);
    links ||= more;
  }
  return new Synced(links);
}

function unchangedOnDisk(manager: PackageManager, target: WorkspaceTarget): boolean {
  const printed = cowDeref_U8s(fetchEntry(manager, target).source.contents);
  const file = pinned(WorkspacePackageJSONCache.default());
  const onDisk = file.getWithPath(Log.init(), target.packageJsonPath, new GetJSONOptions(false, true));
  if (onDisk.kind !== GetResultKind.Entry) return false;
  const onDisk2 = onDisk.value;
  if (isSame(cowDeref_U8s(onDisk2.source.contents), printed)) return true;
  // Printing the file unchanged can already give different bytes. That alone isn't a reason to
  // write it.
  const result = onDisk2.print(onDisk2.root);
  return !(result instanceof ThrownJsPrinterErrorError) && isSame(result.bytes(), printed);
}

/** Phase 2 (after bun.lock is saved): add `trustedDependencies` learned during the install and write every edited entry whose bytes differ from disk. */
export function flush(manager: PackageManager): true | ThrownInstallErrorError {
  if (manager.editedPackageJsons.length === 0 || (manager.options.do_ & DO_WRITE_PACKAGE_JSON) !== DO_WRITE_PACKAGE_JSON) return true;
  const edited = pinned(manager.editedPackageJsons.taken());
  const trusted: Pinned<Vec<Bytes>> =
    (manager.options.do_ & DO_TRUST_DEPENDENCIES_FROM_ARGS) === DO_TRUST_DEPENDENCIES_FROM_ARGS
      ? pinned(manager.trustedDepsToAddToPackageJson.taken())
      : new Vec<Bytes>();
  let anyFailed: boolean = false;
  for (const e of edited.all()) {
    if (e.receivedRequests && trusted.length !== 0) {
      let root = fetchEntryRoot(manager, e.target);
      root = editTrustedDependencies(root, trusted.all());
      // The new nodes live in the AST store and their strings in `trusted`.
      storeEntry(manager, e.target, root);
    }
    if (unchangedOnDisk(manager, e.target)) continue;
    if (writeTarget(manager, e.target)) manager.wrotePackageJson = true;
    else anyFailed = true;
  }
  if (anyFailed) exit(1);
  return true;
}

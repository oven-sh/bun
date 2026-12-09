"use on demand";
"use among threads";
import { Buf, stripPrefix } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, endsWithText, isSame, isText, kept, startsWithText } from "../../../rust/bytes.ts";
import { Ref, failureOf, orderOf } from "../../../rust/core.ts";
import { orderOfOptions } from "../../../rust/formatting.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { positionFrom } from "../../../rust/lists.ts";
import { Records, roomyRecords } from "../../../rust/records.ts";
import { Vec, madeTimes, mappedList, pinned, roomy, vecOf } from "../../../rust/vec.ts";
import { Wide } from "../../../rust/wide.ts";
import { ch, letters, subarray, swap, u64 } from "dough";
import type { Expr } from "../../ast/expr.ts";
import { crash } from "../../bun-core/global.ts";
import { Destination, errGeneric, printStartEndStdout, printTintedTo, printTo } from "../../bun-core/output.ts";
import { contains, containsChar } from "../../bun-core/string/immutable.ts";
import { MAX_PATH_BYTES, fdCwd, zBoxAsBytes } from "../../bun-core/util.ts";
import { StringArrayHashMap } from "../../collections/array-hash-map.ts";
import { identity, sortIndices, sortVecUnstableBy_OptionU64Fn, stablePartition } from "../../collections/index-sort.ts";
import { ThrownNameTooLong } from "../../common/records.ts";
import { DependencyVersionValueKind, URIKind } from "../../install-types/resolver-hooks.ts";
import { isLinkPath } from "../dependency.ts";
import { ThrownInstallErrorError, errorName } from "../error.ts";
import { type Lockfile, joinTopLevelDir } from "../lockfile.ts";
import { multiArrayListItemsName, multiArrayListItemsNameHash, multiArrayListItemsResolution } from "../lockfile/package.ts";
import { MissingWorkspaceKind, WorkspaceMap } from "../lockfile/package/workspace-map.ts";
import { PackageUpdateInfo, Subcommand, UpdateTargetWorkspace, logMut } from "../package-manager.ts";
import { editRootAfterInstall, editRootBeforeInstall, editTarget, prepare } from "./add-catalog.ts";
import { flush as packageManagerPackageJsonWriteBackFlush, record } from "./package-json-write-back.ts";
import { EditOptions } from "./package-jsoneditor.ts";
import { LogLevel, enableExactVersions } from "./package-manager-options.ts";
import type { PackageManager } from "./process-dependency-list.ts";
import {
  packageJsonEntryOrCrash,
  removeDependenciesFromPackageJson,
  removeLeftoverNodeModules,
  saveEntry,
} from "./update-package-jsonand-install.ts";
import { UpdateRequest, setUpdateRequests } from "./update-request.ts";
import { relationGraph } from "./workspace-manifests.ts";
import { GetJSONOptions, GetResultKind, type MapEntry } from "./workspace-package-jsoncache.ts";
import {
  Candidate,
  LinkTargets,
  RootSelection,
  type WorkspaceGraph,
  absPosixDir,
  errorUnmatched,
  firstRelational,
  select,
  warnUnmatched,
} from "./workspace-selection.ts";
import { TAG_Root, TAG_Workspace } from "../resolution.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { exit } from "../../model/core.ts";
import { errorWriter, flush as coreOutputFlush } from "../../model/core/output.ts";
import { nanoTimestamp } from "../../model/core/util/time.ts";
import { installWithManager } from "../../model/install/package-manager-real/install-with-manager.ts";
import type { ContextData } from "../../options-types/context.ts";
import { FileSystem as PathsFileSystem, bunPathsStripPrefix, climbsOut, dirname, dirnameOrRoot, isAbsolute } from "../../paths/index.ts";
import { GenericPath } from "../../paths/path.ts";
import type { HeapBackend } from "../../paths/path-backend.ts";
import { fromPortable, isSep } from "../../paths/portable.ts";
import { FileSystem as ResolverFileSystem } from "../../resolver/index.ts";
import { builderStringHash, stringSlice } from "../../semver/index.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import { File } from "../../sys/file.ts";

export class WorkspaceTarget implements Value {
  constructor(
    readonly name: Bytes,
    /** `null` = the workspace root. */
    readonly nameHash: u64 | null,
    readonly packageJsonPath: Bytes,
  ) {}

  clone(): WorkspaceTarget {
    return new WorkspaceTarget(kept(this.name), this.nameHash, kept(this.packageJsonPath));
  }

  static root(): WorkspaceTarget {
    return new WorkspaceTarget(NOTHING, null, rootPackageJsonPath());
  }

  /** `null` unless `pkgId` is the root or a workspace member. */
  static ofLockfilePackage(lockfile: Lockfile, pkgId: u32): WorkspaceTarget | null {
    const res = pinned(multiArrayListItemsResolution(lockfile.packages)[pkgId].copy());
    if (res.tag === TAG_Root) return WorkspaceTarget.root();
    if (res.tag === TAG_Workspace) {
      const buf = lockfile.buffers.stringBytes.bytes();
      const name = kept(stringSlice(multiArrayListItemsName(lockfile.packages)[pkgId], buf));
      const nameHash = multiArrayListItemsNameHash(lockfile.packages)[pkgId];
      const topLevelDir = joinTopLevelDir([stringSlice(res.workspace(), buf), letters("package.json")]);
      if (topLevelDir === null) return null;
      return new WorkspaceTarget(name, nameHash, kept(topLevelDir.asSlice()));
    }
    return null;
  }
}

export function rootPackageJsonPath(): Bytes {
  return workspacePackageJsonPath(NOTHING);
}

export function workspacePackageJsonPath(workspacePath: Bytes): Bytes {
  const topLevel = ResolverFileSystem.get().topLevelDir();
  const path = pinned(GenericPath.resolve([topLevel, workspacePath, letters("package.json")]));
  return kept(path.asSlice());
}

export class WorkspaceMembers implements Value {
  constructor(
    readonly rootPath: Bytes,
    readonly rootName: Bytes,
    readonly members: Pinned<WorkspaceMap>,
  ) {}
}

export function loadWorkspaceMembers(manager: PackageManager): WorkspaceMembers {
  const rootPath = rootPackageJsonPath();
  const log = logMut(manager);
  const entry = packageJsonEntryOrCrash(manager, log, rootPath);
  const rootSource = pinned(entry.source.clone());
  const rootExpr = entry.root;
  const nameExpr = rootExpr.get(letters("name"));
  const bytes = nameExpr !== null ? nameExpr.asUtf8StringLiteral() : null;
  const rootName = kept(bytes ?? NOTHING);
  const members = pinned(WorkspaceMap.init());
  const log2 = logMut(manager);
  const result = members.processManifest(manager.workspacePackageJsonCache, log2, rootExpr, rootSource, {
    kind: MissingWorkspaceKind.Error,
  });
  if (result instanceof ThrownInstallErrorError) {
    const err = result.error;
    if (log2.hasErrors()) log2.print(errorWriter());
    else errGeneric('failed to load workspaces from package.json "{}": {}', [asUtf8(rootPath), errorName(err)]);
    crash();
  }
  return new WorkspaceMembers(rootPath, rootName, members);
}

export function selectTargets(manager: PackageManager, originalCwd: Bytes): Pinned<Vec<WorkspaceTarget>> | ThrownInstallErrorError {
  const topLevel = ResolverFileSystem.get().topLevelDir();
  const workspaceMembers = loadWorkspaceMembers(manager);
  const rootPath = workspaceMembers.rootPath;
  const rootName = workspaceMembers.rootName;
  const members = workspaceMembers.members;
  const patterns = manager.options.filterPatterns;
  const candidates = pinned(roomy<[WorkspaceTarget, Bytes]>(members.count() + 1));
  candidates.push([new WorkspaceTarget(rootName, null, rootPath), absPosixDir(topLevel, letters("."))]);
  const all = members.keys();
  const values = members.values();
  const count = Math.min(all.length, values.length);
  for (let i = 0; i < count; i++) {
    const rel = all[i];
    const entry = values[i];
    candidates.push([
      new WorkspaceTarget(kept(entry.name), builderStringHash(entry.name), workspacePackageJsonPath(rel)),
      absPosixDir(topLevel, rel),
    ]);
  }
  const subcommand = manager.subcommand;
  const rootRule = subcommand === Subcommand.Add || subcommand === Subcommand.Remove ? RootSelection.ExplicitOnly : RootSelection.Implicit;
  const pattern = firstRelational(patterns);
  let graph: WorkspaceGraph | null;
  if (pattern !== null) {
    const workspaceTargets = candidates.all();
    const targets = pinned(new Vec<WorkspaceTarget>());
    targets.reserve(workspaceTargets.length);
    for (const [target] of workspaceTargets) targets.push(target);
    graph = relationGraph(manager, targets.all(), pattern);
  } else {
    graph = null;
  }
  const workspaceTargets = candidates.all();
  const subjects = pinned(new Vec<Candidate>());
  subjects.reserve(workspaceTargets.length);
  for (const [target, subject] of workspaceTargets) subjects.push(new Candidate(target.name, subject, target.nameHash === null));
  const selection = select(patterns, originalCwd, subjects.all(), graph, rootRule);
  const unmatchedPatterns = selection.unmatchedPatterns;
  const candidatesWorkspaceTargets = candidates.all();
  const targets = pinned(new Vec<WorkspaceTarget>());
  for (let item = 0; item < candidatesWorkspaceTargets.length; item++) {
    const candidatesWorkspaceTarget = candidatesWorkspaceTargets[item];
    if (!selection.selected.isSet(item)) continue;
    targets.push(candidatesWorkspaceTarget[0]);
  }
  if (targets.length === 0) {
    if (manager.options.logLevel === LogLevel.Silent) crash();
    errorUnmatched(patterns);
  }
  warnUnmatched(patterns, unmatchedPatterns.all());
  return targets;
}

export function fetchEntry(manager: PackageManager, target: WorkspaceTarget): Pinned<MapEntry> {
  const log = logMut(manager);
  const entry = manager.workspacePackageJsonCache.getWithPath(log, target.packageJsonPath, new GetJSONOptions(false, true));
  if (entry.kind === GetResultKind.Entry) return entry.value;
  const err = entry.value;
  errGeneric("failed to read/parse package.json for workspace '{}': {}", [asUtf8(target.name), errorName(err)]);
  crash();
}

export function fetchEntryRoot(manager: PackageManager, target: WorkspaceTarget): Expr {
  return fetchEntry(manager, target).root;
}

export function storeEntry(manager: PackageManager, target: WorkspaceTarget, root: Expr): void {
  "use inline";
  const log = logMut(manager);
  saveEntry(fetchEntry(manager, target), root, log);
}

export function writeTarget(manager: PackageManager, target: WorkspaceTarget): boolean {
  const entry = fetchEntry(manager, target);
  const path = pinned(GenericPath.fromU8(target.packageJsonPath));
  const result = failureOf(() => File.writeFileFd(fdCwd(), path.asSlice(), cowDeref_U8s(entry.source.contents)), ThrownSysErrorError);
  if (!(result instanceof ThrownSysErrorError)) return true;
  const err = result.error;
  if (target.name.length === 0) errGeneric("failed to write package.json: {}", [asUtf8(err.getName())]);
  else errGeneric("failed to write package.json for workspace '{}': {}", [asUtf8(target.name), asUtf8(err.getName())]);
  return false;
}

function resetEStrings(updates: Lasting<Pinned<UpdateRequest>[]>): void {
  "use inline";
  // `eString` points into the previous target's AST; `edit` skips requests that already have one.
  for (const request of updates) request.eString = null;
}

/** Moves the requests in `wanted` to the front, preserving order; returns how many there are. */
function moveToFront(updates: Lasting<Pinned<UpdateRequest>[]>, wanted: Lasting<u64[]>): usize {
  "use inline";
  return stablePartition(updates, request => {
    return wanted.includes(request.nameHash);
  });
}

/** Restores the order `updates` had before the `moveToFront` passes (`before[i]` is the i-th original name hash). */
function restoreOrder(updates: Lasting<Pinned<UpdateRequest>[]>, before: Lasting<u64[]>): void {
  const order = pinned(identity(updates.length));
  sortIndices(order.all(), (a, b) => {
    const request = updates[a];
    const updatesRequest = updates[b];
    return orderOfOptions(
      positionFrom(0, before.length, i => before[i] === request.nameHash),
      positionFrom(0, before.length, i => before[i] === updatesRequest.nameHash),
      (x, y) => orderOf(x, y),
    );
  });
  const end = order.length;
  for (let i = 0; i < end; i++) {
    let j: usize = order.room[i];
    while (j < i) j = order.room[j];
    swap(updates, i, j);
  }
}

/** The `(prefix, path)` of a positional naming a local path, which is relative to the invoking cwd. */
export function localRelativePath(request: Pinned<UpdateRequest>): [Bytes, Bytes] | null {
  const buf = request.getVersionBuf();
  const literal = stringSlice(request.version.literal, buf);
  const filePrefix = startsWithText(literal, "file:") ? letters("file:") : NOTHING;
  // Use the parsed path, not the literal: `file:/../lib` and `file://../lib` both mean `../lib`.
  let prefix: Bytes;
  const x = request.version.value;
  let path: Bytes;
  switch (x.kind) {
    case DependencyVersionValueKind.Folder: {
      const folder = x.value;
      prefix = filePrefix;
      path = stringSlice(folder, buf);
      break;
    }
    case DependencyVersionValueKind.Tarball: {
      const tarball = x.value;
      const uri = tarball.uri;
      if (uri.kind === URIKind.Local) {
        const uriPath = uri.value;
        prefix = filePrefix;
        path = stringSlice(uriPath, buf);
      } else {
        return null;
      }
      break;
    }
    case DependencyVersionValueKind.Symlink: {
      const rest = stripPrefix(literal, "link:");
      if (rest === null) return null;
      prefix = letters("link:");
      path = rest;
      break;
    }
    default:
      return null;
  }
  const isPath = isText(prefix, "link:")
    ? isLinkPath(path)
    : startsWithText(path, ".") || (path.length !== 0 && !contains(path, letters("://")));
  return isPath && !startsWithText(path, "//") && !isAbsolute(path) ? [prefix, path] : null;
}

function localPathTooLong(request: Pinned<UpdateRequest>): never {
  "use cold";
  errGeneric('Dependency "{}" has an unsafe folder path', [asUtf8(stringSlice(request.version.literal, request.getVersionBuf()))]);
  crash();
}

function resolveFromCwd(cwd: Bytes, request: Pinned<UpdateRequest>, path: Bytes): GenericPath<Pinned<HeapBackend>> {
  let result: Pinned<GenericPath<Pinned<HeapBackend>>>;
  try {
    result = GenericPath.resolve([cwd, cowDeref_U8s(fromPortable(path))]).checkLen();
  } catch (e) {
    if (!(e instanceof ThrownNameTooLong)) throw e;
    localPathTooLong(request);
  }
  return result.moved();
}

/** `null` means the global package.json, which stores `abs` itself, like `-g /abs/path` does. */
function spellRelativeTo(packageJsonPath: Bytes | null, request: Pinned<UpdateRequest>, prefix: Bytes, abs: Bytes): Buf {
  const targetDir: Bytes | null = packageJsonPath !== null ? dirname(packageJsonPath) : null;
  // In a relative path in package.json, `\` is a separator.
  const genericPath: Pinned<GenericPath<Pinned<HeapBackend>>> | null =
    targetDir !== null ? GenericPath.relative(targetDir, abs).intoPortable() : null;
  const relative: Pinned<GenericPath<Pinned<HeapBackend>>> | null =
    genericPath !== null && !containsChar(genericPath.asSlice(), ch("\\")) ? genericPath : null;
  const self = relative ?? pinned(GenericPath.resolve([abs]).intoPortable());
  const rel = self.asSlice();
  if (rel.length >= MAX_PATH_BYTES) localPathTooLong(request);
  const positional = pinned(new Buf(request.name.length + prefix.length + rel.length + 4));
  if (request.isAliased) {
    positional.add(request.name);
    positional.push(ch("@"));
  }
  positional.add(prefix);
  if (!climbsOut(rel)) positional.addShort(0x2f2en, 2);
  positional.add(rel);
  // The trailing separator is what tells a directory named `lib.tgz/` from a tarball.
  const typed = stringSlice(request.version.literal, request.getVersionBuf());
  if (typed.length > 0 && isSep(typed[typed.length - 1]) && !endsWithText(positional.bytes(), "/")) positional.push(ch("/"));
  return positional.moved();
}

/**
 * Without `--filter`: a local path that was typed in a different directory is rewritten relative
 * to the one target.
 */
export function respellLocalPaths(
  manager: PackageManager,
  originalCwd: Bytes,
  updates: Pinned<Vec<Pinned<UpdateRequest>>>,
): Vec<Pinned<UpdateRequest>> {
  const packageJsonPath = kept(zBoxAsBytes(manager.originalPackageJsonPath));
  let cwd: Bytes;
  let target: Bytes | null;
  if (manager.options.global) {
    // `original_cwd` is the global directory here, because `init` changes to it first.
    cwd = PathsFileSystem.instance().initialTopLevelDir();
    target = null;
  } else {
    const rest = bunPathsStripPrefix(dirnameOrRoot(packageJsonPath), originalCwd);
    if (rest !== null && isText(rest, "")) return updates.moved();
    cwd = originalCwd;
    target = packageJsonPath;
  }
  const requests = pinned(roomy<Pinned<UpdateRequest>>(updates.length));
  for (const request of updates.all()) {
    const relativePath = localRelativePath(request);
    if (relativePath === null) {
      requests.push(request);
      continue;
    }
    const [prefix, path] = relativePath;
    const abs = pinned(resolveFromCwd(cwd, request, path));
    const positional = pinned(spellRelativeTo(target, request, prefix, abs.asSlice()));
    const log = logMut(manager);
    const subcommand = manager.subcommand;
    UpdateRequest.parse(manager, log, [positional.bytes()], requests, subcommand);
  }
  return requests.moved();
}

/** The requests to install and, per target, the ones it receives; a local path becomes one request per distinct spelling. */
function assignRequests(
  manager: PackageManager,
  originalCwd: Bytes,
  updates: Pinned<Vec<Pinned<UpdateRequest>>>,
  targets: Lasting<WorkspaceTarget[]>,
): [Pinned<Vec<Pinned<UpdateRequest>>>, Pinned<Vec<Pinned<Vec<u64>>>>] {
  const requests = pinned(roomy<Pinned<UpdateRequest>>(updates.length));
  const slots = pinned(roomy<Slot>(updates.length));
  for (const request of updates.all()) {
    const relativePath = localRelativePath(request);
    if (relativePath === null) {
      slots.push({ kind: SlotKind.Shared, value: request.nameHash });
      requests.push(request);
      continue;
    }
    const [prefix, path] = relativePath;
    const abs = pinned(resolveFromCwd(originalCwd, request, path));
    slots.push({
      kind: SlotKind.PerTarget,
      value: mappedList<WorkspaceTarget, Pinned<Buf>>(targets, item =>
        spellRelativeTo(item.packageJsonPath, request, prefix, abs.asSlice()),
      ),
    });
  }
  const slots2 = slots.all();
  const positionals = pinned(new Vec<Bytes>());
  for (const part of slots2) {
    const bufs = part.kind === SlotKind.PerTarget ? part.value : null;
    if (bufs === null) continue;
    for (const buf of bufs.all()) positionals.push(buf.bytes());
  }
  if (positionals.length !== 0) {
    const log = logMut(manager);
    const subcommand = manager.subcommand;
    UpdateRequest.parse(manager, log, positionals.all(), requests, subcommand);
  }
  const end = targets.length;
  const assigned = pinned(new Vec<Pinned<Vec<u64>>>());
  for (let i = 0; i < end; i++) {
    const slots2 = slots.all();
    const vec = pinned(new Vec<u64>());
    vec.reserve(slots2.length);
    for (const slot of slots2) {
      let x: u64;
      if (slot.kind === SlotKind.Shared) {
        x = slot.value;
      } else {
        const spellings = slot.value;
        const updateRequests = requests.all();
        let found: Pinned<UpdateRequest> | null = null;
        for (const updateRequest of updateRequests) {
          if (isSame(updateRequest.getVersionBuf(), spellings.room[i].bytes())) {
            found = updateRequest;
            break;
          }
        }
        if (found === null) {
          errGeneric('"{}" is spelled differently relative to each selected workspace; add it to one workspace at a time', [
            asUtf8(spellings.room[i].bytes()),
          ]);
          crash();
        }
        x = found.nameHash;
      }
      vec.push(x);
    }
    assigned.push(vec);
  }
  return [requests, assigned];
}

const enum SlotKind {
  Shared,
  PerTarget,
}
type Slot =
  { readonly kind: SlotKind.Shared; readonly value: u64 } | { readonly kind: SlotKind.PerTarget; readonly value: Pinned<Vec<Pinned<Buf>>> };

function printNothingToRemove(startTime: Wide, updates: Lasting<Pinned<UpdateRequest>[]>, workspaces: Lasting<Bytes[]>): void {
  "use cold";
  const out = pinned(new Buf());
  for (const update of updates) {
    const name = update.name;
    if (out.length !== 0) out.addShort(0x202cn, 2);
    out.add(name.length === 0 ? letters("package.json") : name);
  }
  const out2 = pinned(new Buf());
  for (const name of workspaces) {
    if (out2.length !== 0) out2.addShort(0x202cn, 2);
    out2.add(name.length === 0 ? letters("package.json") : name);
  }
  const p = updates.length === 1 ? "is not a dependency" : "are not dependencies";
  const outP = out.bytes();
  const p2 = out2.bytes();
  printTintedTo(Destination.Stdout, c => `\n${c.r}${asUtf8(outP)} ${p} of ${asUtf8(p2)} `);
  printStartEndStdout(startTime, nanoTimestamp());
  printTo(Destination.Stdout, "\n");
  coreOutputFlush();
}

class PendingTarget implements Value {
  constructor(
    public target: WorkspaceTarget,
    public received: Lasting<u64[]>,
    readonly updating: Inline<Pinned<StringArrayHashMap<Pinned<PackageUpdateInfo>>>>,
  ) {}

  moved(): PendingTarget {
    return new PendingTarget(this.target, this.received, this.updating.moved());
  }

  become(this: Pinned<PendingTarget>, other: PendingTarget): void {
    this.target = other.target;
    this.received = other.received;
    this.updating.become(other.updating);
  }
}

/** The add/update --filter targets and the requests each one received; edited again once resolved. */
export class PendingWrite implements Value {
  constructor(
    readonly targets: Inline<Pinned<Records<PendingTarget>>>,
    readonly catalogMode: boolean,
  ) {}

  /** Package ids of the targets that received `request`; `cleanWithLogger` resolves it from these. */
  workspaceIdsReceiving(this: Pinned<PendingWrite>, lockfile: Lockfile, request: u64): Vec<u32> {
    const all = this.targets.all();
    const vec = pinned(new Vec<u32>());
    for (const item of all) {
      if (!item.received.includes(request)) continue;
      const id = lockfile.getWorkspacePackageId(item.target.nameHash);
      if (!(item.target.nameHash === null || id !== 0)) continue;
      vec.push(id);
    }
    return vec.moved();
  }

  /** Writes the resolved versions into every target's cache entry; `flush` puts them on disk. */
  editEntries(
    this: Pinned<PendingWrite>,
    manager: PackageManager,
    updates: Lasting<Pinned<UpdateRequest>[]>,
  ): true | ThrownInstallErrorError {
    const dependencyList = manager.options.update.prop;
    const exactVersions = enableExactVersions(manager.options.enable);
    const summaryOrder = pinned(new Vec<u64>());
    summaryOrder.reserve(updates.length);
    for (const update of updates) summaryOrder.push(update.nameHash);
    for (const target of this.targets.all()) {
      const kept = moveToFront(updates, target.received);
      manager.lockfile.bindUpdateRequests(null, target.target.nameHash, subarray(updates, 0, kept));
      const outer = pinned(target.updating.moved());
      target.updating.become(StringArrayHashMap.default2<Pinned<PackageUpdateInfo>>());
      manager.updatingPackages.swapWith(outer);
      const summaryWorkspace = manager.workspaceNameHash;
      manager.workspaceNameHash = target.target.nameHash;
      let root = fetchEntryRoot(manager, target.target);
      let slice = subarray(updates, 0, kept);
      const ref = new Ref<Lasting<Pinned<UpdateRequest>[]>>(slice);
      const ref2 = new Ref<Expr>(root);
      editTarget(manager, ref, ref2, dependencyList, new EditOptions(exactVersions, false));
      slice = ref.value;
      root = ref2.value;
      manager.workspaceNameHash = summaryWorkspace;
      manager.updatingPackages.swapWith(outer);
      target.updating.become(outer);
      storeEntry(manager, target.target, root);
    }
    restoreOrder(updates, summaryOrder.all());
    if (this.catalogMode) {
      const rootTarget = WorkspaceTarget.root();
      const root = fetchEntryRoot(manager, rootTarget);
      if (editRootAfterInstall(manager, root)) storeEntry(manager, rootTarget, root);
    }
    return true;
  }
}

/** bun add/remove --filter and bun update <name> -r/--filter: edits every selected package.json, then runs one install that links only the selected workspaces. */
export function updateFilteredWorkspacesAndInstall(
  manager: PackageManager,
  ctx: ContextData,
  originalCwd: Bytes,
  updates: Pinned<Vec<Pinned<UpdateRequest>>>,
): true | ThrownInstallErrorError {
  if (manager.options.global) {
    const flag = manager.options.filterPatterns.length === 0 ? "--recursive" : "--filter";
    errGeneric("{} cannot be used with --global", [flag]);
    crash();
  }
  const targets = selectTargets(manager, originalCwd);
  if (targets instanceof ThrownInstallErrorError) return targets;
  if (manager.options.filterPatterns.length !== 0) {
    const importers = mappedList<WorkspaceTarget, u64 | null>(targets.all(), item => item.nameHash);
    sortVecUnstableBy_OptionU64Fn(importers, (a, b) => orderOfOptions(a, b, (x, y) => orderOf(x, y)));
    importers.dedup((x, y) => x === y);
    manager.filteredLinkTargets = new LinkTargets(importers.all());
  }
  prepare(manager, updates.all());
  const subcommand = manager.subcommand;
  const isUpdate = subcommand === Subcommand.Update;
  const updateTargets = isUpdate
    ? mappedList<WorkspaceTarget, UpdateTargetWorkspace>(
        targets.all(),
        item => new UpdateTargetWorkspace(item.nameHash === null, item.nameHash ?? 0n, kept(item.name)),
      ).all()
    : null;
  const dependencyList = manager.options.update.prop;
  const exactVersions = enableExactVersions(manager.options.enable);
  const catalogMode = subcommand === Subcommand.Add && manager.options.addCatalog !== null;
  const rootTarget = WorkspaceTarget.root();
  let updates2: Pinned<Vec<Pinned<UpdateRequest>>>;
  let assigned: Pinned<Vec<Pinned<Vec<u64>>>>;
  if (subcommand === Subcommand.Remove) {
    const each = pinned(new Vec<u64>());
    updates2 = updates;
    assigned = vecOf(madeTimes(targets.length, () => each.clone()));
  } else {
    const requests = assignRequests(manager, originalCwd, updates, targets.all());
    updates2 = requests[0];
    assigned = requests[1];
  }
  const selectedNames: Pinned<Vec<Bytes>> =
    subcommand === Subcommand.Remove ? mappedList<WorkspaceTarget, Bytes>(targets.all(), item => kept(item.name)) : new Vec<Bytes>();
  const changed = pinned(roomyRecords<PendingTarget>(targets.length));
  const all = targets.all();
  const assignedAll = assigned.all();
  const count = Math.min(all.length, assignedAll.length);
  for (let i = 0; i < count; i++) {
    const target = all[i];
    const wanted = assignedAll[i];
    let root = fetchEntryRoot(manager, target);
    let received: Lasting<u64[]>;
    let updating: Pinned<StringArrayHashMap<Pinned<PackageUpdateInfo>>>;
    if (subcommand === Subcommand.Remove) {
      const ref = new Ref<Expr>(root);
      const removeDependencies = removeDependenciesFromPackageJson(ref, updates2.all());
      root = ref.value;
      if (!removeDependencies) continue;
      received = [];
      updating = StringArrayHashMap.default2();
    } else {
      const wantedLen = moveToFront(updates2.all(), wanted.all());
      resetEStrings(updates2.all());
      const outer = pinned(manager.updatingPackages.moved());
      manager.updatingPackages.become(StringArrayHashMap.default2<Pinned<PackageUpdateInfo>>());
      let slice = subarray(updates2.room, 0, wantedLen);
      const ref = new Ref<Lasting<Pinned<UpdateRequest>[]>>(slice);
      const ref2 = new Ref<Expr>(root);
      editTarget(manager, ref, ref2, dependencyList, new EditOptions(exactVersions, true));
      slice = ref.value;
      root = ref2.value;
      const sliceKept = slice.length;
      manager.updatingPackages.swapWith(outer);
      const bytess = outer.inner.keys.all();
      const packageUpdateInfos = outer.inner.values.all();
      const count = Math.min(bytess.length, packageUpdateInfos.length);
      for (let i2 = 0; i2 < count; i2++) {
        const name = bytess[i2];
        const info = packageUpdateInfos[i2];
        const entry = pinned(manager.updatingPackages.getOrPut(name, PackageUpdateInfo.default));
        if (!entry.foundExisting)
          entry.valuePtr.become(
            new PackageUpdateInfo(
              kept(info.originalVersionLiteral),
              /* writtenBack */ false,
              /* originalVersionStringBuf */ NOTHING,
              /* originalVersion */ null,
            ),
          );
      }
      const vec = pinned(new Vec<u64>());
      for (let i2 = 0; i2 < sliceKept; i2++) {
        const update = updates2.room[i2];
        if (update.eString === null) continue;
        vec.push(update.nameHash);
      }
      const vecReceived = vec.all();
      if (vecReceived.length === 0) continue;
      received = vecReceived;
      updating = outer;
    }
    storeEntry(manager, target, root);
    changed.push(new PendingTarget(target, received, updating.moved()));
  }
  for (const item of changed.all()) record(manager, item.target.clone(), subcommand !== Subcommand.Remove);
  if (subcommand === Subcommand.Remove && changed.length === 0) {
    if (manager.options.logLevel !== LogLevel.Silent) printNothingToRemove(ctx.startTime, updates2.all(), selectedNames.all());
    exit(0);
  }
  if (subcommand === Subcommand.Add) {
    updates2.retain(r => {
      return changed.all().some(x => {
        const nameHash = r.nameHash;
        return x.received.includes(nameHash);
      });
    });
  }
  if (catalogMode && updates2.length !== 0) {
    const root = fetchEntryRoot(manager, rootTarget);
    editRootBeforeInstall(manager, root);
    storeEntry(manager, rootTarget, root);
    record(manager, rootTarget.clone(), false);
  }
  // The install summary is printed from this workspace's point of view.
  const pendingTargets = changed.all();
  let found: Pinned<PendingTarget> | null = null;
  for (const pendingTarget of pendingTargets) {
    if (pendingTarget.received.length === updates2.length) {
      found = pendingTarget;
      break;
    }
  }
  const summaryTarget: Pinned<PendingTarget> | null = found ?? (changed.length > 0 ? changed.room[0] : null);
  manager.workspaceNameHash = summaryTarget !== null ? summaryTarget.target.nameHash : null;
  manager.toUpdate = isUpdate;
  setUpdateRequests(manager, updates2);
  if (updateTargets !== null) manager.updateTargetWorkspaces = updateTargets;
  if (subcommand !== Subcommand.Remove) manager.pendingFilteredWrite = new PendingWrite(changed.moved(), catalogMode);
  const rootPackageJsonPath = pinned(GenericPath.fromU8(rootTarget.packageJsonPath));
  const install = installWithManager(manager, ctx, rootPackageJsonPath.asSlice(), originalCwd);
  if (install instanceof ThrownInstallErrorError) return install;
  const managerFlush = packageManagerPackageJsonWriteBackFlush(manager);
  if (managerFlush instanceof ThrownInstallErrorError) return managerFlush;
  removeLeftoverNodeModules(manager);
  return true;
}

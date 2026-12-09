"use on demand";
"use among threads";
import { Buf, orderOfBytes } from "../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isSame, kept } from "../../rust/bytes.ts";
import { Ref, holdsFor, orderOf } from "../../rust/core.ts";
import { Formatter, displayed, formatted } from "../../rust/formatting.ts";
import { addAsUtf8, asUtf8 } from "../../rust/highway.ts";
import { anyFrom } from "../../rust/lists.ts";
import { ToRef } from "../../rust/pointers.ts";
import { Records } from "../../rust/records.ts";
import { Vec, filled, mappedList, pinned, roomy, vecOf } from "../../rust/vec.ts";
import { ch, int, letters, subarray, u64 } from "dough";
import type { Expr } from "../ast/expr.ts";
import { Kind0, LOC_EMPTY, type Loc, type Log, type Msg, type Source } from "../ast/index.ts";
import { PathSep, escapeControlCharsFmt_BStr, escapeControlCharsFmt_RedactedBStr, forTerminal } from "../bun-core/fmt.ts";
import { resultUnwrapOrOom, startTime } from "../bun-core/global.ts";
import { replaceOwned } from "../bun-core/index.ts";
import { Destination, enableAnsiColorsStdout, print, printStartEndStdout, printTintedTo, printTo } from "../bun-core/output.ts";
import { containsChar, indexOf, indexOfCharPos } from "../bun-core/string/immutable.ts";
import { DynamicBitSet, Range } from "../collections/bit-set.ts";
import { identityContextCtxEql_U64, identityContextCtxHash_U64 } from "../collections/identity-context.ts";
import { sortIndicesUnstable, sortVecUnstableBy } from "../collections/index-sort.ts";
import { ownEql2, ownHash3 } from "../common/traits.ts";
import {
  BEHAVIOR_PEER,
  type Behavior,
  type DependencyVersion,
  DependencyVersionTag,
  DependencyVersionValueKind,
  behaviorIsBundled,
  behaviorIsOptionalPeer,
  behaviorIsPeer,
  behaviorWith,
} from "../install-types/resolver-hooks.ts";
import { enqueuePinned } from "./audit-fix.ts";
import { dedupeLabel, effectiveNpmRange, effectiveVersion } from "./dedupe.ts";
import { ErrorKind, ThrownInstallErrorError, fromError } from "./error.ts";
import { invalid_package_id } from "./index.ts";
import { type Lockfile, entryAsSlice } from "./lockfile.ts";
import {
  multiArrayListItemsDependencies,
  multiArrayListItemsName,
  multiArrayListItemsNameHash,
  multiArrayListItemsResolution,
  multiArrayListItemsResolutions,
} from "./lockfile/package.ts";
import { findVersionResultUnwrap } from "./npm.ts";
import { PackageUpdateInfo, Subcommand, logMut } from "./package-manager.ts";
import {
  manifestDiskCacheCtx,
  packageManagerGetCacheDirectory,
  packageManagerGetTemporaryDirectory,
} from "./package-manager/package-manager-directories.ts";
import { enqueueDependencyWithMain } from "./package-manager/package-manager-enqueue.ts";
import { LogLevel, doSummary } from "./package-manager/package-manager-options.ts";
import { formatLaterVersionInCache } from "./package-manager/package-manager-resolution.ts";
import { PackagesKind, populateManifestCache } from "./package-manager/populate-manifest-cache.ts";
import type { PackageManager } from "./package-manager/process-dependency-list.ts";
import { GetJSONOptions, GetResultKind, type WorkspacePackageJSONCache } from "./package-manager/workspace-package-jsoncache.ts";
import { TAG_Npm, TAG_Root, TAG_Workspace } from "./resolution.ts";
import { UpdateScope } from "./update-scope.ts";
import { cowDeref_U8s } from "../model/alloc/borrow.ts";
import { errorWriter, flush } from "../model/core/output.ts";
import { nanoTimestamp } from "../model/core/util/time.ts";
import { GenericPath } from "../paths/path.ts";
import { type SemverStringString, builderStringHash, stringEql, stringIsInline, stringSlice } from "../semver/index.ts";
import type { VersionType } from "../semver/version.ts";

/** Root/workspace dependency rows as loaded from bun.lock, taken before the differ re-enqueues them. */
export class DirectDependencies implements Value {
  constructor(
    readonly owners: Pinned<Vec<[u32, u32, u32]>>,
    readonly rows: Pinned<Vec<[u64, Behavior, u32]>>,
  ) {}

  static default(): DirectDependencies {
    "use inline";
    return new DirectDependencies(new Vec<[u32, u32, u32]>(), new Vec<[u64, u8, u32]>());
  }

  static snapshot(lockfile: Lockfile): DirectDependencies {
    const pkgRes = multiArrayListItemsResolution(lockfile.packages);
    const depSlices = multiArrayListItemsDependencies(lockfile.packages);
    const resSlices = multiArrayListItemsResolutions(lockfile.packages);
    const deps = lockfile.buffers.dependencies.all();
    const resolutions = lockfile.buffers.resolutions.all();
    const out = DirectDependencies.default();
    const end = pkgRes.length;
    for (let owner = 0; owner < end; owner++) {
      const tag = pkgRes[owner].tag;
      if (!(tag === TAG_Root || tag === TAG_Workspace)) continue;
      const start = out.rows.length;
      const all = depSlices[owner].get(deps);
      const resSlicesAll = resSlices[owner].get<u32>(resolutions);
      const count = Math.min(all.length, resSlicesAll.length);
      for (let i = 0; i < count; i++) {
        const dep = all[i];
        out.rows.push([dep.nameHash, dep.behavior, resSlicesAll[i]]);
      }
      out.owners.push([owner, start, out.rows.length - start]);
    }
    return out;
  }

  /** Edges on the previous package of a moved direct dependency follow it if their range allows. */
  redirectDependents(lockfile: Lockfile, directOnly: boolean): void {
    "use inline";
    if (this.owners.length === 0 || lockfile.loadedPackageCount === 0) return;
    redirect(lockfile, this.movedPairs(lockfile), directOnly);
  }

  /** Returns the packages that direct dependencies have moved to since the snapshot. */
  movedTo(lockfile: Lockfile): Vec<u32> {
    const pairs = pinned(this.movedPairs(lockfile));
    const all = pairs.all();
    const vec = pinned(new Vec<u32>());
    vec.reserve(all.length);
    for (const item of all) vec.push(item[1]);
    return vec.moved();
  }

  movedPairs(lockfile: Lockfile): Vec<[u32, u32]> {
    const packagesLen = lockfile.packages.len;
    const pkgRes = multiArrayListItemsResolution(lockfile.packages);
    const nameHashes = multiArrayListItemsNameHash(lockfile.packages);
    const depSlices = multiArrayListItemsDependencies(lockfile.packages);
    const resSlices = multiArrayListItemsResolutions(lockfile.packages);
    const deps = lockfile.buffers.dependencies.all();
    const resolutions = lockfile.buffers.resolutions.all();
    const pairs = pinned(new Vec<[u32, u32]>());
    const all = this.owners.all();
    for (const [owner, start, len] of all) {
      if (owner >= packagesLen) continue;
      const rows = subarray(this.rows.room, start, (start + len) >>> 0);
      let claimed: Pinned<DynamicBitSet> | null = null;
      const dependencys = depSlices[owner].get(deps);
      const resSlicesAll = resSlices[owner].get<u32>(resolutions);
      const count = Math.min(dependencys.length, resSlicesAll.length);
      for (let i = 0; i < count; i++) {
        const dep = dependencys[i];
        const new_ = resSlicesAll[i];
        const holds = claimed === null && i < rows.length && holdsFor(rows[i], row => row[0] === dep.nameHash && row[1] === dep.behavior);
        let index: usize;
        if (holds) {
          index = i;
        } else {
          // Every row before the first miss was a same-index hit.
          if (claimed === null) {
            const taken = resultUnwrapOrOom<Pinned<DynamicBitSet>>(DynamicBitSet.initEmpty(rows.length));
            taken.setRangeValue(new Range(0, Math.min(i, rows.length)), true);
            claimed = taken;
          }
          const holds =
            !claimed.isSetAllowOutOfBound(i, true) && holdsFor(rows[i], row => row[0] === dep.nameHash && row[1] === dep.behavior);
          let hit: usize | null;
          if (holds) {
            hit = i;
          } else {
            const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, rows.length]);
            const from = ref.value[0];
            const end = ref.value[1];
            let found: usize | null = null;
            for (let item = from; item < end; item++) {
              if (!claimed.isSet(item)) {
                const row = rows[item];
                if (row[0] === dep.nameHash && row[1] === dep.behavior) {
                  found = item;
                  break;
                }
              }
            }
            hit = found;
          }
          if (hit === null) continue;
          claimed.set(hit);
          index = hit;
        }
        const old = rows[index][2];
        // A peer shares the version of a regular dependency of its owner or of the root.
        // If that dependency still resolves to `old`, or already resolves to `new`, only
        // the peer was rebound and nothing was updated.
        if (
          old === new_ ||
          old >= packagesLen ||
          new_ >= packagesLen ||
          pkgRes[new_].tag !== TAG_Npm ||
          nameHashes[old] !== nameHashes[new_]
        )
          continue;
        let peer = behaviorIsPeer(dep.behavior);
        if (peer) {
          const all: Lasting<usize[]> = [owner, 0];
          peer = all.some(x => {
            const dependencys = depSlices[x].get(deps);
            const resSlicesAll = resSlices[x].get<u32>(resolutions);
            const count = Math.min(dependencys.length, resSlicesAll.length);
            return anyFrom(0, count, i2 => {
              const other = dependencys[i2];
              const kept = resSlicesAll[i2];
              return other.nameHash === dep.nameHash && !behaviorIsPeer(other.behavior) && (kept === old || kept === new_);
            });
          });
        }
        if (peer) continue;
        pairs.push([old, new_]);
      }
    }
    return pairs.moved();
  }
}

/** One row per `(old, new)` npm pair, with the `(vX available)` hint of the `+` rows. */
function rowsBetween(manager: PackageManager, pairs: Pinned<Vec<[u32, u32]>>): Vec<Row> {
  const rows = pinned(roomy<Row>(pairs.length));
  const all = pairs.all();
  for (const [old, new_] of all) {
    const lockfile = manager.lockfile;
    const buf = lockfile.buffers.stringBytes.bytes();
    const pkgRes = multiArrayListItemsResolution(lockfile.packages);
    if (pkgRes[old].tag !== TAG_Npm) continue;
    const name = kept(stringSlice(multiArrayListItemsName(lockfile.packages)[old], buf));
    const from = text(pinned(pkgRes[old].npm().version.fmt(buf)));
    const to = text(pinned(pkgRes[new_].npm().version.fmt(buf)));
    const later = laterInCache(manager, new_);
    rows.push(new Row(name, from, to, later));
  }
  return rows.moved();
}

function laterInCache(manager: PackageManager, pkgId: u32): Bytes {
  const lockfile = manager.lockfile;
  const buf = lockfile.buffers.stringBytes.bytes();
  const name = kept(stringSlice(multiArrayListItemsName(lockfile.packages)[pkgId], buf));
  const nameHash = multiArrayListItemsNameHash(lockfile.packages)[pkgId];
  const resolution = pinned(multiArrayListItemsResolution(lockfile.packages)[pkgId].copy());
  const later = formatLaterVersionInCache(manager, name, nameHash, resolution);
  if (later !== null) return text(later);
  return NOTHING;
}

/** `moved` as recorded by the named path (row, package it resolved to before), paired with what the row resolves to now. */
function namedPairs(lockfile: Lockfile, moved: Lasting<[u32, u32][]>): Vec<[u32, u32]> {
  const packagesLen = lockfile.packages.len;
  const pkgRes = multiArrayListItemsResolution(lockfile.packages);
  const nameHashes = multiArrayListItemsNameHash(lockfile.packages);
  const resolutions = lockfile.buffers.resolutions.all();
  const all = pinned(new Vec<[u32, u32]>());
  for (const item of moved) {
    const from2 = item[1];
    const to = resolutions[item[0]];
    if (!(from2 !== to && from2 < packagesLen && to < packagesLen && pkgRes[to].tag === TAG_Npm && nameHashes[from2] === nameHashes[to]))
      continue;
    all.push([from2, to]);
  }
  return all.moved();
}

/** Every edge still resolving to an `old` package whose range accepts its `new` npm package is re-pointed at it. */
function redirect(lockfile: Lockfile, pairs: Pinned<Vec<[u32, u32]>>, directOnly: boolean): void {
  if (pairs.length === 0) return;
  let transitiveRows: Pinned<DynamicBitSet> | null;
  if (directOnly) {
    const rows = resultUnwrapOrOom<Pinned<DynamicBitSet>>(DynamicBitSet.initEmpty(lockfile.buffers.dependencies.length));
    const end = lockfile.packages.len;
    for (let owner = 0; owner < end; owner++) setRowsOf(rows, lockfile, owner);
    transitiveRows = rows;
  } else {
    transitiveRows = null;
  }
  const newOf = pinned(vecOf(filled<u32>(lockfile.packages.len, invalid_package_id)));
  const all = pairs.all();
  for (const [old, new_] of all) if (newOf.room[old] === invalid_package_id) newOf.room[old] = new_;
  const buf = lockfile.buffers.stringBytes.bytes();
  const pkgRes = multiArrayListItemsResolution(lockfile.packages);
  const deps = lockfile.buffers.dependencies.all();
  const moved = pinned(new Vec<[usize, u32]>());
  const lockfileAll = lockfile.buffers.resolutions.all();
  for (let j = 0; j < lockfileAll.length; j++) {
    const target = lockfileAll[j];
    if (target >= newOf.length) continue;
    const new_ = newOf.room[target];
    if (new_ === invalid_package_id) continue;
    const dep = deps[j];
    if (behaviorIsBundled(dep.behavior) || (transitiveRows !== null && transitiveRows.isSet(j))) continue;
    const range = effectiveNpmRange(lockfile, j >>> 0, dep);
    if (range === null) continue;
    if (range.npm.version.satisfies(pkgRes[new_].npm().version, buf, buf)) moved.push([j, new_]);
  }
  const movedAll = moved.all();
  for (const [j, new_] of movedAll) lockfile.buffers.resolutions.room[j] = new_;
}

class Pin implements Value {
  constructor(
    public depId: u32,
    public from: u32,
    /** `null` re-resolves the edge through its own dist-tag. */
    public to: VersionType<u64> | null,
  ) {}

  moved(): Pin {
    return new Pin(this.depId, this.from, this.to);
  }

  become(this: Pinned<Pin>, other: Pin): void {
    this.depId = other.depId;
    this.from = other.from;
    this.to = other.to;
  }
}

/** The transitive half of a bare `bun update`: every edge owned by a non-workspace package the selected workspaces reach (all of them from the root or with -r) moves to the newest release its own range allows, or to wherever its dist-tag points now. */
export class TransitiveUpdate implements Value {
  constructor(readonly pins: Pinned<Records<Pin>>) {}

  static default(): TransitiveUpdate {
    return new TransitiveUpdate(new Records<Pin>());
  }

  /** Runs once the differ has installed package.json's overrides and catalogs, before anything is enqueued; the moves surface as update rows of the install summary, or via `printPlan`. */
  static plan(manager: PackageManager, direct: DirectDependencies): TransitiveUpdate | ThrownInstallErrorError {
    const lockfile = manager.lockfile;
    const scope = pinned(UpdateScope.of(manager));
    const owners = !scope.wholeWorkspace ? scope.reachable(lockfile) : null;
    const edges = pinned(DynamicBitSet.initEmpty(lockfile.buffers.dependencies.length));
    const end = lockfile.packages.len;
    for (let owner = 0; owner < end; owner++) {
      if (owners === null || owners.isSetAllowOutOfBound(owner, false)) setRowsOf(edges, lockfile, owner);
    }
    const result = planEdges(manager, edges, direct);
    if (result instanceof ThrownInstallErrorError) return result;
    const [pins, moved] = result;
    const managerRegisterMoved = registerMoved(manager, moved.all());
    if (managerRegisterMoved instanceof ThrownInstallErrorError) return managerRegisterMoved;
    return new TransitiveUpdate(pins);
  }

  /**
   * Runs after the differ's own enqueues (including its override/catalog invalidation loops) so the pins win; edges the differ moved off their package are left to it.
   * Returns the rows it pinned so later invalidation passes leave them alone.
   */
  enqueue(manager: PackageManager): Pinned<DynamicBitSet> | ThrownInstallErrorError {
    if (this.pins.length === 0) return DynamicBitSet.default();
    const pinned2 = pinned(DynamicBitSet.initEmpty(manager.lockfile.buffers.resolutions.length));
    packageManagerGetCacheDirectory(manager);
    packageManagerGetTemporaryDirectory(manager);
    for (const pin of this.pins.all()) {
      if (manager.lockfile.buffers.resolutions.room[pin.depId] !== pin.from) continue;
      const to = pin.to;
      if (to !== null) {
        const result = enqueuePinned(manager, pin.depId, to);
        if (result instanceof ThrownInstallErrorError) return result;
      } else {
        const result = reresolve(manager, pin.depId);
        if (result instanceof ThrownInstallErrorError) return result;
      }
      pinned2.set(pin.depId);
      manager.summary.update = (manager.summary.update + 1) >>> 0;
    }
    return pinned2;
  }

  /** `--dry-run` / `--lockfile-only` have no install summary: once everything is resolved this prints the update rows (transitive plan, moved direct dependencies, `named` moves) and, for a dry run, the count line. */
  printPlan(manager: PackageManager, direct: DirectDependencies, named: Lasting<[u32, u32][]>): void {
    const options = manager.options;
    if (manager.subcommand !== Subcommand.Update || !(options.dryRun || options.lockfileOnly) || !doSummary(options.do_)) return;
    const dryRun = options.dryRun;
    // Read back from the resolutions so rows the collapse re-pointed print where they landed.
    const all = this.pins.all();
    const pinned2 = pinned(new Vec<[u32, u32]>());
    pinned2.reserve(all.length);
    for (const item of all) pinned2.push([item.depId, item.from]);
    const pairs = pinned(direct.movedPairs(manager.lockfile));
    pairs.add(namedPairs(manager.lockfile, named).all());
    pairs.add(namedPairs(manager.lockfile, pinned2.all()).all());
    const rows = pinned(rowsBetween(manager, pairs));
    sortDedupRows(rows);
    const kept = pinned(keptPatchedRows(manager));
    if (!dryRun && rows.length === 0 && kept.length === 0) return;
    printTo(Destination.Stdout, `\n`);
    printRows(rows.all());
    printKeptRows(kept.all());
    if (dryRun) {
      if (rows.length !== 0 || kept.length !== 0) {
        printTo(Destination.Stdout, `\n`);
      }
      if (rows.length === 0) {
        const n = manager.lockfile.packages.len;
        const p = n === 1 ? "" : "s";
        printTintedTo(Destination.Stdout, c => `Checked ${c.green}${n} package${p}${c.r}, nothing to update `);
      } else {
        const n = rows.length;
        const p = n === 1 ? "" : "s";
        printTintedTo(Destination.Stdout, c => `${c.green}${n}${c.r} package${p} would be updated `);
      }
      printStartEndStdout(startTime(), nanoTimestamp());
      printTo(Destination.Stdout, `\n`);
    }
    flush();
  }

  /** Once everything is resolved, the edges the plan skipped (peers that have a provider, bundled rows, other workspaces' pins) follow a moved package when their range allows, as they do for a moved direct dependency. */
  redirectDependents(lockfile: Lockfile): void {
    const all = this.pins.all();
    const moved = pinned(new Vec<[u32, u32]>());
    moved.reserve(all.length);
    for (const item of all) moved.push([item.depId, item.from]);
    redirectMovedEdges(lockfile, moved.all(), false);
  }
}

/** `bun update <name> --latest`: the edges owned by the given packages move in-range as under a bare update; call before anything is enqueued (like `plan`) and pass the returned moves to `redirectMovedEdges` once resolved. */
export function refreshChildrenOf(manager: PackageManager, packageIds: Lasting<u32[]>): Pinned<Vec<[u32, u32]>> | ThrownInstallErrorError {
  if (packageIds.length === 0) return new Vec<[u32, u32]>();
  const lockfile = manager.lockfile;
  const edges = pinned(DynamicBitSet.initEmpty(lockfile.buffers.dependencies.length));
  for (const owner of packageIds) if (owner < lockfile.packages.len) setRowsOf(edges, lockfile, owner);
  const result = planEdges(manager, edges, DirectDependencies.default());
  if (result instanceof ThrownInstallErrorError) return result;
  const [pins, moved] = result;
  const managerRegisterMoved = registerMoved(manager, moved.all());
  if (managerRegisterMoved instanceof ThrownInstallErrorError) return managerRegisterMoved;
  const update = new TransitiveUpdate(pins);
  const enqueue = update.enqueue(manager);
  if (enqueue instanceof ThrownInstallErrorError) return enqueue;
  const all = update.pins.all();
  const vec = pinned(new Vec<[u32, u32]>());
  vec.reserve(all.length);
  for (const item of all) vec.push([item.depId, item.from]);
  return vec;
}

/** Resolves the row again as if it were not a peer. The row in the lockfile keeps its peer bit. */
function reresolve(manager: PackageManager, depId: u32): true | ThrownInstallErrorError {
  const dep = pinned(manager.lockfile.buffers.dependencies.room[depId].clone());
  dep.behavior = behaviorWith(dep.behavior, BEHAVIOR_PEER, false);
  manager.lockfile.buffers.resolutions.room[depId] = invalid_package_id;
  return enqueueDependencyWithMain(manager, depId, dep, invalid_package_id, false);
}

/** `bun update <name>`: the `plannablePeerRows` naming a requested package, re-resolved after their manifests are fetched; each is appended to `moved` for `redirectMovedEdges`, and every package in `moved` is registered so the summary prints its update row. */
export function enqueuePeerRows(
  manager: PackageManager,
  rows: Lasting<u32[]>,
  moved: Pinned<Vec<[u32, u32]>>,
): true | ThrownInstallErrorError {
  if (rows.length !== 0) {
    const targets = mappedList<u32, u32>(rows, item => manager.lockfile.buffers.resolutions.room[item]);
    sortIndicesUnstable(targets.all(), (a, b) => orderOf(a, b));
    targets.dedup((x, y) => x === y);
    const result = populateManifestCache(manager, { kind: PackagesKind.Exact, value: targets.all() });
    if (result instanceof ThrownInstallErrorError) return result;
    const log = printLog(manager);
    if (log instanceof ThrownInstallErrorError) return log;
    for (const row of rows) {
      moved.push([row, manager.lockfile.buffers.resolutions.room[row]]);
      const managerReresolve = reresolve(manager, row);
      if (managerReresolve instanceof ThrownInstallErrorError) return managerReresolve;
    }
  }
  const all = moved.all();
  const fromVec = pinned(new Vec<u32>());
  fromVec.reserve(all.length);
  for (const item of all) fromVec.push(item[1]);
  sortIndicesUnstable(fromVec.all(), (a, b) => orderOf(a, b));
  fromVec.dedup((x, y) => x === y);
  return registerMoved(manager, fromVec.all());
}

/** Pending log lines go to stderr; `--silent` drops everything but errors. An error among them fails the install here, because the reset below hides it from `installWithManager`. */
function printLog(manager: PackageManager): true | ThrownInstallErrorError {
  const log = logMut(manager);
  const failed = log.hasErrors();
  if ((manager.options.logLevel !== LogLevel.Silent || failed) && log.print(errorWriter()) === null)
    return new ThrownInstallErrorError(fromError());
  log.reset();
  if (failed) return new ThrownInstallErrorError({ kind: ErrorKind.InstallFailed });
  return true;
}

/** `moved` pairs an invalidated edge with the package it used to resolve to; every other edge still on that package follows it to the edge's new npm resolution when its range allows. */
export function redirectMovedEdges(lockfile: Lockfile, moved: Lasting<[u32, u32][]>, directOnly: boolean): void {
  const pkgRes = multiArrayListItemsResolution(lockfile.packages);
  const resolutions = lockfile.buffers.resolutions.all();
  const pairs = pinned(new Vec<[u32, u32]>());
  for (const item of moved) {
    const item2 = item[1];
    const to = resolutions[item[0]];
    if (!(to !== item2 && to < pkgRes.length && pkgRes[to].tag === TAG_Npm)) continue;
    pairs.push([item2, to]);
  }
  redirect(lockfile, pairs, directOnly);
}

/** The package of `cleaned` with the name and the resolution of the package `oldId` of `beforeClean`. `null` if the clean dropped it. */
export function packageAfterClean(beforeClean: Lockfile, cleaned: Lockfile, oldId: u32): u32 | null {
  const all = multiArrayListItemsResolution(beforeClean.packages);
  if (oldId >= all.length) return null;
  const oldRes = all[oldId];
  const oldBuf = beforeClean.buffers.stringBytes.bytes();
  const newRes = multiArrayListItemsResolution(cleaned.packages);
  const newBuf = cleaned.buffers.stringBytes.bytes();
  const named = cleaned.packagesNamed(multiArrayListItemsNameHash(beforeClean.packages)[oldId]);
  return named.find(item => newRes[item].eql(oldRes, newBuf, oldBuf)) ?? null;
}

/** Packages of `cleaned` that the `moved` edges of `beforeClean` resolved to, for seeding the security scan. */
export function movedTargetsAfterClean(beforeClean: Lockfile, cleaned: Lockfile, moved: Lasting<[u32, u32][]>): Vec<u32> {
  const oldResolutions = beforeClean.buffers.resolutions.all();
  const all = pinned(new Vec<u32>());
  for (const [at] of moved) {
    if (at >= oldResolutions.length) continue;
    const afterClean = packageAfterClean(beforeClean, cleaned, oldResolutions[at]);
    if (afterClean === null) continue;
    all.push(afterClean);
  }
  return all.moved();
}

class Row implements Value {
  constructor(
    readonly name: Bytes,
    readonly from: Bytes,
    readonly to: Bytes,
    /** The `latest` dist-tag when it is newer than `to`; empty otherwise. */
    readonly later: Bytes,
  ) {}

  cmp(other: Row): int {
    "use inline";
    const cmp = orderOfBytes(this.name, other.name);
    if (cmp === 0) {
      const cmp2 = orderOfBytes(this.from, other.from);
      if (cmp2 === 0) {
        const cmp3 = orderOfBytes(this.to, other.to);
        if (cmp3 === 0) return orderOfBytes(this.later, other.later);
        return cmp3;
      }
      return cmp2;
    }
    return cmp;
  }
}

/** Registers each npm package of `moved` (pre-clean ids) like a `bun update <name>` request so the install summary prints its update row; a name with several moving instances keeps its lowest original. */
function registerMoved(manager: PackageManager, moved: Lasting<u32[]>): true | ThrownInstallErrorError {
  if (moved.length === 0) return true;
  const { lockfile, updatingPackages: updating } = manager;
  const buf = lockfile.buffers.stringBytes.bytes();
  const names = multiArrayListItemsName(lockfile.packages);
  const res = multiArrayListItemsResolution(lockfile.packages);
  for (const pkgId of moved) {
    if (pkgId >= res.length || res[pkgId].tag !== TAG_Npm) continue;
    const current = res[pkgId].npm().version;
    const entry = pinned(updating.getOrPut(stringSlice(names[pkgId], buf), PackageUpdateInfo.default));
    if (entry.foundExisting) {
      const info = entry.valuePtr;
      const keep =
        info.originalVersionLiteral.length !== 0 ||
        (info.originalVersion !== null && info.originalVersion.order(current, info.originalVersionStringBuf, buf) !== 1);
      if (keep) continue;
    }
    entry.valuePtr.become(PackageUpdateInfo.default2());
    entry.valuePtr.setOriginalVersion(current, buf);
  }
  return true;
}

function text<U extends { fmt(writer: Formatter): true | null }>(value: U): Bytes {
  "use inline";
  const out = pinned(new Buf());
  out.addText(displayed(value));
  return out.bytes();
}

function sortDedupRows(rows: Pinned<Vec<Row>>): void {
  sortVecUnstableBy(rows, (a, b) => a.cmp(b));
  rows.dedupAt(
    (i, k) =>
      isSame(rows.room[i].name, rows.room[k].name) &&
      isSame(rows.room[i].from, rows.room[k].from) &&
      isSame(rows.room[i].to, rows.room[k].to),
  );
}

/** The install family's version-change glyphs, degraded to ASCII when stdout has no colors. */
class RowGlyphs implements Value {
  constructor(
    readonly up: string,
    readonly down: string,
    readonly arrow: string,
  ) {}
}

export function rowGlyphs(): RowGlyphs {
  "use inline";
  if (enableAnsiColorsStdout()) return new RowGlyphs("\xe2\x86\x91", "\xe2\x86\x93", "\xe2\x86\x92");
  return new RowGlyphs("^", "v", "->");
}

/** `↑ name from → to` (`↓` in yellow for a downgrade) without the newline, so callers can append a suffix. */
export function prettyUpdateRow(name: Bytes, from: Bytes, to: Bytes, downgrade: boolean): void {
  const glyphs = rowGlyphs();
  if (downgrade) {
    const p = glyphs.down;
    printTintedTo(Destination.Stdout, c => `${c.yellow}${p}${c.r} `);
  } else {
    const p = glyphs.up;
    printTintedTo(Destination.Stdout, c => `${c.cyan}${p}${c.r} `);
  }
  const p = from;
  const p2 = to;
  const glyphsP = glyphs.arrow;
  printTintedTo(
    Destination.Stdout,
    c =>
      `${c.b}${asUtf8(name)}${c.r} ${c.d}${formatted(f => escapeControlCharsFmt_BStr(p, f))} ${glyphsP}${c.r} ${c.b}${c.cyan}${formatted(f => escapeControlCharsFmt_BStr(p2, f))}${c.r}`,
  );
}

function printRows(rows: Lasting<Row[]>): void {
  for (const row of rows) {
    prettyUpdateRow(row.name, row.from, row.to, false);
    if (row.later.length !== 0) {
      const p = row.later;
      printTintedTo(Destination.Stdout, c => ` ${c.d}(${c.blue}v${asUtf8(p)} available${c.r}${c.d})${c.r}`);
    }
    printTo(Destination.Stdout, `\n`);
  }
}

/** `name@version` of every drained `manager.keptPatched` id (pre-clean) whose rows would allow something newer, with that version. */
function keptPatchedRows(manager: PackageManager): Vec<Row> {
  const managerKept = pinned(manager.keptPatched.taken());
  sortIndicesUnstable(managerKept.all(), (a, b) => orderOf(a, b));
  managerKept.dedup((x, y) => x === y);
  const rows = pinned(new Vec<Row>());
  for (const id of managerKept.all()) {
    const later = newestAllowed(manager, id);
    if (later === null) continue;
    const lockfile = manager.lockfile;
    const buf = lockfile.buffers.stringBytes.bytes();
    const bytes = stringSlice(multiArrayListItemsName(lockfile.packages)[id], buf);
    rows.push(
      new Row(
        /* name */ kept(bytes),
        /* from */ text(pinned(multiArrayListItemsResolution(lockfile.packages)[id].npm().version.fmt(buf))),
        /* to */ NOTHING,
        later,
      ),
    );
  }
  return rows.moved();
}

function renderKeptRows(rows: Lasting<Row[]>): Buf {
  const colors = enableAnsiColorsStdout();
  const out = pinned(new Buf());
  for (const row of rows) {
    let x: true | null;
    if (colors) {
      out.addText("\u001b[2mkept\u001b[0m \u001b[1m");
      addAsUtf8(out, row.name);
      out.addText("\u001b[0m\u001b[2m@");
      addAsUtf8(out, row.from);
      out.addText("\u001b[0m \u001b[2m(patched, \u001b[34mv");
      addAsUtf8(out, row.later);
      out.addText(" available\u001b[0m\u001b[2m)\u001b[0m\n");
      x = true;
    } else {
      out.addShort(0x207470656bn, 5);
      addAsUtf8(out, row.name);
      out.push(64);
      addAsUtf8(out, row.from);
      out.addText(" (patched, v");
      addAsUtf8(out, row.later);
      out.addText(" available)\n");
      x = true;
    }
  }
  return out.moved();
}

function printKeptRows(rows: Lasting<Row[]>): void {
  "use inline";
  if (rows.length !== 0) print(asUtf8(renderKeptRows(rows).bytes()));
}

/** Once after resolution, before the lockfile is cleaned: the patched packages a move was held back for, rendered for the install summary (`tree_printer` flushes `keptPatchedText` after the update rows); `printPlan` prints them itself when it runs first. */
export function printKeptPatched(manager: PackageManager): void {
  "use inline";
  if (manager.keptPatched.length === 0) return;
  if (!doSummary(manager.options.do_)) {
    manager.keptPatched.length = 0;
    return;
  }
  const rows = pinned(keptPatchedRows(manager));
  manager.keptPatchedText.become(renderKeptRows(rows.all()));
}

/** `bun update`, once everything is resolved: a dependency whose source could not be read kept the package of bun.lock (`Scratch.refreshing`), which the warning about the failed read does not say. Each such package gets the line that `warnUnchecked` prints for a package whose manifest could not be fetched. A command that has failed by now saves nothing, and gets no such line. */
export function warnUncheckedSources(manager: PackageManager): void {
  if (manager.subcommand !== Subcommand.Update || logMut(manager).hasErrors() || manager.updateRequests.some(x => x.failed)) return;
  const lockfile = manager.lockfile;
  const buf = lockfile.buffers.stringBytes.bytes();
  const all = lockfile.keptWithoutRefresh().all();
  const kept = pinned(new Vec<[Bytes, Bytes]>());
  kept.reserve(all.length);
  for (const item of all) {
    const resolution = multiArrayListItemsResolution(lockfile.packages)[item];
    kept.push([stringSlice(multiArrayListItemsName(lockfile.packages)[item], buf), text(resolution.fmt(buf, PathSep.Posix))]);
  }
  sortVecUnstableBy(kept, (a, b) => orderOfBytes(a[0], b[0]) || orderOfBytes(a[1], b[1]));
  const log = logMut(manager);
  const bytess = kept.all();
  for (const [name, resolution] of bytess) {
    log.addWarningFmt(
      null,
      LOC_EMPTY,
      `${formatted(f => escapeControlCharsFmt_RedactedBStr(forTerminal<Bytes>(name), f))}@${formatted(f => escapeControlCharsFmt_RedactedBStr(forTerminal<Bytes>(resolution), f))} was not checked for updates`,
    );
  }
}

/** Returns the source of the root package.json and its `patchedDependencies` object. */
function rootPatchedDependencies(
  cache: Pinned<WorkspacePackageJSONCache>,
  log: Log,
  rootPackageJsonPath: Bytes,
  rootDir: Bytes,
): [Pinned<Source>, Expr] | null {
  // Auto-install does not call `init`, so the path is empty. It uses the package.json next to the
  // lockfile that it loaded.
  const path =
    rootPackageJsonPath.length === 0
      ? pinned(GenericPath.resolve([rootDir, letters("package.json")]))
      : pinned(GenericPath.fromU8(rootPackageJsonPath));
  const opts = new GetJSONOptions(false, false);
  const entry = cache.getWithPath(log, path.asSlice(), opts);
  if (entry.kind !== GetResultKind.Entry) return null;
  const entry2 = entry.value;
  const patched = entry2.root.getObject(letters("patchedDependencies"));
  if (patched === null) return null;
  return [entry2.source, patched];
}

/**
 * The `patchedDependencies` keys, read from the root package.json because the lockfile only stores
 * their hashes.
 */
export function patchedDependencyKeys(manager: PackageManager): Vec<Bytes> {
  const log = logMut(manager);
  const path = manager.rootPackageJsonPath;
  const rootDir = manager.rootDir.dir;
  const patchedDependencies = rootPatchedDependencies(manager.workspacePackageJsonCache, log, path, rootDir);
  if (patchedDependencies === null) return new Vec<Bytes>();
  const patched = patchedDependencies[1];
  const keys = pinned(roomy<Bytes>(patched.propertyCount()));
  patched.forEachProperty((key, given, given2) => {
    keys.push(kept(key));
  });
  return keys.moved();
}

/** A `patchedDependencies` key without a version matches no package, so its patch is never applied. */
function warnPatchKeyWithoutVersion(log: Log, source: Pinned<Source>, keyLoc: Loc, name: Bytes, lockfile: Lockfile): void {
  "use cold";
  const buf = lockfile.buffers.stringBytes.bytes();
  const packageIndexEntry = lockfile.packageIndex.get(builderStringHash(name), identityContextCtxHash_U64, identityContextCtxEql_U64);
  const installed: Lasting<u32[]> = packageIndexEntry !== null ? entryAsSlice(packageIndexEntry) : [];
  const keys = pinned(new Buf());
  for (const id of installed) {
    const resolution = multiArrayListItemsResolution(lockfile.packages)[id];
    const separator = keys.length === 0 ? "" : ", ";
    const formatter = new Formatter();
    resolution.fmt(buf, PathSep.Posix).fmt(formatter);
    keys.addText(separator);
    addAsUtf8(keys, name);
    keys.push(64);
    keys.addText(formatter.text);
  }
  if (keys.length === 0) {
    addAsUtf8(keys, name);
    keys.addText("@<version>");
  }
  const rangeOfString = source.rangeOfString(keyLoc);
  log.addRangeWarningFmt(
    source,
    rangeOfString,
    `patchedDependencies keys need a version: ${formatted(f => escapeControlCharsFmt_RedactedBStr(forTerminal<Bytes>(keys.bytes()), f))}`,
  );
}

/**
 * Runs after the lockfile is cleaned. Prints one warning per `patchedDependencies` key that
 * doesn't match an installed package.
 */
export function warnOrphanedPatches(manager: PackageManager): void {
  if (manager.lockfile.patchedDependencies.count() === 0 || manager.options.logLevel === LogLevel.Silent) return;
  const log = logMut(manager);
  const path = manager.rootPackageJsonPath;
  const rootDir = manager.rootDir.dir;
  const patchedDependencies = rootPatchedDependencies(manager.workspacePackageJsonCache, log, path, rootDir);
  if (patchedDependencies === null) return;
  const [source, patched] = patchedDependencies;
  const keys = pinned(roomy<[Bytes, i32]>(patched.propertyCount()));
  patched.forEachProperty((key, loc, given) => {
    keys.push([kept(key), loc]);
  });
  const lockfile = manager.lockfile;
  const buf = lockfile.buffers.stringBytes.bytes();
  const pkgRes = multiArrayListItemsResolution(lockfile.packages);
  const all = keys.all();
  for (const [key, keyLoc] of all) {
    // Split at the first `@` after the scope's. A URL in place of the version can contain more.
    const at = indexOfCharPos(key, ch("@"), 1);
    if (at === null) {
      warnPatchKeyWithoutVersion(log, source, keyLoc, key, lockfile);
      continue;
    }
    const patch = lockfile.patchedDependencies.get_2(builderStringHash(key), ownHash3, ownEql2);
    if (patch === null) continue;
    const name = cut(key, 0, at);
    const version = cut(key, at + 1);
    const packageIndexEntry = lockfile.packageIndex.get(builderStringHash(name), identityContextCtxHash_U64, identityContextCtxEql_U64);
    const installed: Lasting<u32[]> = packageIndexEntry !== null ? entryAsSlice(packageIndexEntry) : [];
    // `file:` folders, `link:` dependencies and workspaces are never patched.
    if (installed.some(x => !pkgRes[x].canEnqueueInstallTask())) continue;
    const now = pinned(new Buf());
    let stillApplies: boolean = false;
    for (const id of installed) {
      const current = text(pkgRes[id].fmt(buf, PathSep.Posix));
      if (isSame(current, version)) {
        stillApplies = true;
        break;
      }
      if (now.length !== 0) now.addShort(0x202cn, 2);
      now.add(current);
    }
    if (stillApplies) continue;
    if (now.length === 0) {
      const p = stringSlice(patch.path, buf);
      printTintedTo(
        Destination.Stderr,
        c =>
          `${c.yellow}warn${c.r}${c.d}:${c.r} ${formatted(f => escapeControlCharsFmt_BStr(p, f))} no longer applies (${formatted(f => escapeControlCharsFmt_BStr(name, f))} is no longer installed)\n`,
      );
      flush();
    } else {
      const p = stringSlice(patch.path, buf);
      const p2 = forTerminal(now.bytes());
      printTintedTo(
        Destination.Stderr,
        c =>
          `${c.yellow}warn${c.r}${c.d}:${c.r} ${formatted(f => escapeControlCharsFmt_BStr(p, f))} no longer applies (${formatted(f => escapeControlCharsFmt_BStr(name, f))} is now ${formatted(f => escapeControlCharsFmt_RedactedBStr(p2, f))})\n`,
      );
      flush();
    }
  }
  flush();
}

/** Newest release the rows still resolving to `pkgId` allow, when it is newer than the installed one. */
function newestAllowed(manager: PackageManager, pkgId: u32): Bytes | null {
  const cacheCtx = manifestDiskCacheCtx(manager);
  const { minimumReleaseAgeMs: minAge, minimumReleaseAgeExcludes: excludes } = manager.options;
  const lockfile = manager.lockfile;
  const buf = lockfile.buffers.stringBytes.bytes();
  const res = multiArrayListItemsResolution(lockfile.packages);
  if (pkgId >= res.length || res[pkgId].tag !== TAG_Npm) return null;
  const current = res[pkgId].npm().version;
  const name = stringSlice(multiArrayListItemsName(lockfile.packages)[pkgId], buf);
  const scopeForPackageName = manager.options.scopeForPackageName(name);
  const x = multiArrayListItemsNameHash(lockfile.packages)[pkgId];
  const ref: Gc<Ref<boolean>> = new Ref<boolean>(false);
  const manifest = manager.manifests.byNameHashAllowExpired(
    cacheCtx,
    scopeForPackageName,
    name,
    x,
    new ToRef<boolean>(ref),
    minAge !== null,
  );
  if (manifest === null) return null;
  const manifestBuf = manifest.stringBuf;
  let best: VersionType<u64> | null = null;
  const all = lockfile.buffers.dependencies.all();
  const lockfileAll = lockfile.buffers.resolutions.all();
  const count = Math.min(all.length, lockfileAll.length);
  for (let depId = 0; depId < count; depId++) {
    const dep = all[depId];
    const target = lockfileAll[depId];
    if (target !== pkgId || behaviorIsBundled(dep.behavior)) continue;
    const range = effectiveNpmRange(lockfile, depId >>> 0, dep);
    if (range === null) continue;
    const found = findVersionResultUnwrap(manifest.findForRange(stringSlice(range.literal, buf), range.npm.version, buf, minAge, excludes));
    if (found === null) continue;
    if (best === null || found.version.order(best, manifestBuf, manifestBuf) === 1) best = found.version;
  }
  if (best === null) return null;
  return best.order(current, manifestBuf, buf) === 1 ? text(pinned(best.fmt(manifestBuf))) : null;
}

/** Pairs each unchecked `(name, version)` with the fetch failure the manifest task logged for it and reports both as one warning; nothing under `--silent`. */
function warnUnchecked(manager: PackageManager, msgsBefore: usize, unchecked: Lasting<[Bytes, Bytes][]>): void {
  if (unchecked.length === 0) return;
  const log = logMut(manager);
  const silent = manager.options.logLevel === LogLevel.Silent;
  const used = resultUnwrapOrOom<Pinned<DynamicBitSet>>(DynamicBitSet.initEmpty(log.msgs.length));
  for (const [name, version] of unchecked) {
    const all = log.msgs.all();
    let reason: [usize, Msg] | null = null;
    for (let item = msgsBefore; item < all.length; item++) {
      const msg = all[item];
      if (msg.kind === Kind0.Warn && mentions(cowDeref_U8s(msg.data.text), name)) {
        reason = [item, msg];
        break;
      }
    }
    if (reason !== null) {
      const i = reason[0];
      used.set(i);
    }
    if (silent) continue;
    if (reason !== null) {
      const msg = reason[1];
      const p = cowDeref_U8s(msg.data.text);
      printTintedTo(
        Destination.Stderr,
        c => `${c.yellow}warn${c.r}${c.d}:${c.r} ${asUtf8(name)}@${asUtf8(version)} was not checked for updates: ${asUtf8(p)}\n`,
      );
      flush();
    } else {
      printTintedTo(
        Destination.Stderr,
        c => `${c.yellow}warn${c.r}${c.d}:${c.r} ${asUtf8(name)}@${asUtf8(version)} was not checked for updates\n`,
      );
      flush();
    }
  }
  const consumed = used.count();
  if (consumed === 0) return;
  let i: usize = 0;
  log.msgs.retain(given => {
    const keep = !used.isSet(i);
    i++;
    return keep;
  });
  log.warnings = Math.max(log.warnings - (consumed >>> 0), 0);
}

/** The fetch failures name the package as a URL segment (`/` + name, `/` encoded as `%2f`) or after `manifest `, followed by a space, an escape, or the end. */
function mentions(message: Bytes, name: Bytes): boolean {
  if (mentionsSpelling(message, name)) return true;
  return containsChar(name, ch("/")) && mentionsSpelling(message, replaceOwned(name, letters("/"), letters("%2f")).bytes());
}

function mentionsSpelling(message: Bytes, spelling: Bytes): boolean {
  let offset: usize = 0;
  for (;;) {
    const i = indexOf(cut(message, offset), spelling);
    if (i === null) break;
    const start = offset + i;
    const end = start + spelling.length;
    const boundedBefore = start === 0 || holdsFor(message[start - 1], item => item === 47 || item === 32 || item === 109);
    const boundedAfter = end >= message.length || holdsFor(message[end], b => b === ch(" ") || b === 27);
    if (boundedBefore && boundedAfter) return true;
    offset = start + 1;
  }
  return false;
}

class Want implements Value {
  constructor(
    public literal: SemverStringString | null,
    /** Post-override/catalog version; `Npm` or `DistTag`. */
    public version: DependencyVersion,
    readonly depIds: Inline<Pinned<Vec<u32>>>,
  ) {}

  moved(): Want {
    return new Want(this.literal, this.version, this.depIds.moved());
  }

  become(this: Pinned<Want>, other: Want): void {
    this.literal = other.literal;
    this.version = other.version;
    this.depIds.become(other.depIds);
  }
}

class Instance implements Value {
  constructor(
    public pkgId: u32,
    public current: VersionType<u64>,
    readonly wants: Inline<Pinned<Records<Want>>>,
    /** Patched: the manifest is still fetched so the kept row can say what it would have moved to. */
    public held: boolean,
  ) {}

  moved(): Instance {
    return new Instance(this.pkgId, this.current, this.wants.moved(), this.held);
  }

  become(this: Pinned<Instance>, other: Instance): void {
    this.pkgId = other.pkgId;
    this.current = other.current;
    this.wants.become(other.wants);
    this.held = other.held;
  }
}

/** Workspace-owned rows belong to the differ; rows it orphaned by re-parsing a workspace belong to nobody. */
function setRowsOf(edges: Pinned<DynamicBitSet>, lockfile: Lockfile, owner: usize): void {
  const slice = multiArrayListItemsDependencies(lockfile.packages)[owner];
  if (slice.len === 0) return;
  const tag = multiArrayListItemsResolution(lockfile.packages)[owner].tag;
  if (tag === TAG_Root || tag === TAG_Workspace) return;
  edges.setRangeValue(new Range(slice.off, slice.end()), true);
}

/** Peer rows of non-workspace packages whose target nothing depends on outright: the peer is the package's only reason to exist, so an update re-resolves it instead of following a provider. */
export function plannablePeerRows(lockfile: Lockfile, direct: DirectDependencies): DynamicBitSet {
  const packagesLen = lockfile.packages.len;
  const pkgRes = multiArrayListItemsResolution(lockfile.packages);
  const depSlices = multiArrayListItemsDependencies(lockfile.packages);
  const resSlices = multiArrayListItemsResolutions(lockfile.packages);
  const deps = lockfile.buffers.dependencies.all();
  const resolutions = lockfile.buffers.resolutions.all();
  const providers = resultUnwrapOrOom<Pinned<DynamicBitSet>>(DynamicBitSet.initEmpty(packagesLen));
  const all = direct.rows.all();
  for (const [, behavior, resolved] of all) if (!behaviorIsPeer(behavior) && resolved < packagesLen) providers.set(resolved);
  for (let owner = 0; owner < packagesLen; owner++) {
    const dependencys = depSlices[owner].get(deps);
    const all = resSlices[owner].get<u32>(resolutions);
    const count = Math.min(dependencys.length, all.length);
    for (let i = 0; i < count; i++) {
      const dep = dependencys[i];
      const resolved = all[i];
      if (!behaviorIsPeer(dep.behavior) && resolved < packagesLen) providers.set(resolved);
    }
  }
  const rows = resultUnwrapOrOom<Pinned<DynamicBitSet>>(DynamicBitSet.initEmpty(deps.length));
  for (let owner = 0; owner < packagesLen; owner++) {
    const tag = pkgRes[owner].tag;
    if (tag === TAG_Root || tag === TAG_Workspace) continue;
    const first = depSlices[owner].off;
    const dependencys = depSlices[owner].get(deps);
    const all = resSlices[owner].get<u32>(resolutions);
    const count = Math.min(dependencys.length, all.length);
    for (let i = 0; i < count; i++) {
      const dep = dependencys[i];
      const resolved = all[i];
      if (behaviorIsPeer(dep.behavior) && !behaviorIsOptionalPeer(dep.behavior) && resolved < packagesLen && !providers.isSet(resolved))
        rows.set(first + i);
    }
  }
  return rows.moved();
}

/** Also returns the pre-clean ids of the instances at least one row moves away from. */
function planEdges(
  manager: PackageManager,
  edges: Pinned<DynamicBitSet>,
  direct: DirectDependencies,
): [Pinned<Records<Pin>>, Pinned<Vec<u32>>] | ThrownInstallErrorError {
  const instances = pinned(new Records<Instance>());
  const kept2 = pinned(new Vec<u32>());
  const lockfile = manager.lockfile;
  const res = multiArrayListItemsResolution(lockfile.packages);
  const hasPatches = lockfile.patchedDependencies.count() > 0;
  const instanceOf = pinned(vecOf<u32>(filled(res.length, 0xffffffff)));
  const noOverrides = lockfile.overrides.isEmpty();
  const buf = lockfile.buffers.stringBytes.bytes();
  const pkgNames = multiArrayListItemsName(lockfile.packages);
  const deps = lockfile.buffers.dependencies.all();
  const resolutions = lockfile.buffers.resolutions.all();
  let plannablePeers: Pinned<DynamicBitSet> | null = null;
  const setEdges = pinned(edges.iterator());
  for (let depId: usize | null = setEdges.next(); depId !== null; depId = setEdges.next()) {
    if (depId >= resolutions.length) break;
    const target = resolutions[depId];
    if (target >= instanceOf.length) continue;
    const slot = instanceOf.room[target];
    const dep = deps[depId];
    if (slot === SKIP || behaviorIsBundled(dep.behavior)) continue;
    if (behaviorIsPeer(dep.behavior)) {
      if (plannablePeers === null) plannablePeers = plannablePeerRows(lockfile, direct);
      if (!plannablePeers.isSet(depId)) continue;
    }
    let instance: u32;
    if (slot !== 0xffffffff) {
      instance = slot;
    } else {
      if (res[target].tag !== TAG_Npm) {
        instanceOf.room[target] = SKIP;
        continue;
      }
      const held = hasPatches && lockfile.patchedDependencies.containsU64(builderStringHash(dedupeLabel(lockfile, target).bytes()));
      if (held) kept2.push(target);
      instanceOf.room[target] = instances.length;
      instances.push(new Instance(/* pkgId */ target, /* current */ res[target].npm().version, new Records<Want>(), held));
      instance = instanceOf.room[target];
    }
    const depId2 = depId >>> 0;
    const inst = instances.room[instance];
    let holds = noOverrides;
    if (holds) {
      const x = dep.version.value;
      const holds2 =
        x.kind === DependencyVersionValueKind.Npm ? !x.value.isAlias : x.kind === DependencyVersionValueKind.DistTag ? true : false;
      holds = holds2;
    }
    const literal = holds ? dep.version.literal : null;
    const all = inst.wants.all();
    const want =
      all.find(
        item =>
          item.literal !== null &&
          (item.literal === null || literal === null ? item.literal === null && literal === null : item.literal[0] === literal[0]),
      ) ?? null;
    if (want !== null) {
      want.depIds.push(depId2);
      continue;
    }
    const version = effectiveVersion(lockfile, depId2, dep);
    if (version === null) continue;
    const x = version.value;
    let names: SemverStringString;
    if (x.kind === DependencyVersionValueKind.Npm) names = x.value.name;
    else if (x.kind === DependencyVersionValueKind.DistTag) names = x.value.name;
    else continue;
    if (!stringEql(names, pkgNames[inst.pkgId], buf, buf)) continue;
    inst.wants.push(new Want(literal, version, vecOf([depId2])));
  }
  if (kept2.length !== 0) manager.keptPatched.add(kept2.all());
  instances.retain(inst => inst.wants.length !== 0);
  if (instances.length === 0) return [new Records<Pin>(), new Vec<u32>()];
  const all = instances.all();
  const ids = pinned(new Vec<u32>());
  ids.reserve(all.length);
  for (const item of all) ids.push(item.pkgId);
  const msgsBefore = logMut(manager).msgs.length;
  const manifestCache = populateManifestCache(manager, { kind: PackagesKind.Exact, value: ids.all() });
  if (manifestCache instanceof ThrownInstallErrorError) return manifestCache;
  const cacheCtx = manifestDiskCacheCtx(manager);
  const { minimumReleaseAgeMs: minAge, minimumReleaseAgeExcludes: excludes } = manager.options;
  const buf2 = manager.lockfile.buffers.stringBytes.bytes();
  const pkgNames2 = multiArrayListItemsName(manager.lockfile.packages);
  const pins = pinned(new Records<Pin>());
  const moved = pinned(new Vec<u32>());
  const unchecked = pinned(new Vec<[Bytes, Bytes]>());
  // Non-inline prerelease strings of planned versions live in the manifest buffer; copied into the lockfile's below.
  const preStrings = pinned(new Vec<[[usize, usize], u64, Bytes]>());
  for (const instance of instances.all()) {
    if (instance.held) continue;
    const name = stringSlice(pkgNames2[instance.pkgId], buf2);
    const expired: Gc<Ref<boolean>> = new Ref<boolean>(false);
    const scope = manager.options.scopeForPackageName(name);
    const manifest = manager.manifests.byNameAllowExpired(cacheCtx, scope, name, new ToRef<boolean>(expired), minAge !== null);
    if (manifest === null) {
      const entry = kept(name);
      const entry2 = text(pinned(instance.current.fmt(buf2)));
      if (!unchecked.all().some(other => isSame(other[0], entry) && isSame(other[1], entry2))) unchecked.push([entry, entry2]);
      continue;
    }
    const manifestBuf = manifest.stringBuf;
    const pinsBefore = pins.length;
    for (const want of instance.wants.all()) {
      let to: VersionType<u64> | null;
      if (want.version.tag() === DependencyVersionTag.Npm) {
        const found = findVersionResultUnwrap(manifest.findForDependency(want.version, buf2, minAge, excludes));
        if (found === null) continue;
        const v = found.version;
        if (v.order(instance.current, manifestBuf, buf2) !== 1) continue;
        if (!stringIsInline(v.tag.pre.value)) {
          const end = pins.length + want.depIds.length;
          preStrings.push([[pins.length, end], v.tag.pre.hash, kept(v.tag.pre.slice(manifestBuf))]);
        }
        to = v;
      } else {
        const found = findVersionResultUnwrap(manifest.findForDependency(want.version, buf2, minAge, excludes));
        if (found === null) continue;
        if (found.version.order(instance.current, manifestBuf, buf2) === 0) continue;
        to = null;
      }
      for (const depId of want.depIds.all()) pins.push(new Pin(depId, instance.pkgId, to));
    }
    if (pins.length !== pinsBefore) moved.push(instance.pkgId);
  }
  sortVecUnstableBy(unchecked, (a, b) => orderOfBytes(a[0], b[0]) || orderOfBytes(a[1], b[1]));
  warnUnchecked(manager, msgsBefore, unchecked.all());
  const log = printLog(manager);
  if (log instanceof ThrownInstallErrorError) return log;
  const bytess = preStrings.all();
  for (const [range, hash, pre] of bytess) {
    const managerPre = manager.lockfile.stringBuf().appendExternalWithHash(pre, hash);
    const [from, to] = range;
    for (let i = from; i < to; i++) {
      const pin = pins.room[i];
      if (pin.to !== null) pin.to = pin.to.withTag(pin.to.tag.withPre(managerPre));
    }
  }
  return [pins, moved];
}

const SKIP: u32 = 0xffffffff - 1;

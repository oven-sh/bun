"use on demand";
"use among threads";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, kept } from "../../rust/bytes.ts";
import { Ref, holdsFor, orderOf } from "../../rust/core.ts";
import { Formatter, formatted } from "../../rust/formatting.ts";
import { addAsUtf8, asUtf8 } from "../../rust/highway.ts";
import { positionFrom } from "../../rust/lists.ts";
import { Vec, filled, madeTimes, partitionPoint, pinned, roomy, vecCopied, vecOf } from "../../rust/vec.ts";
import { Wide } from "../../rust/wide.ts";
import { bitOf, ch, int } from "dough";
import { resultUnwrapOrOom, startTime as globalStartTime } from "../bun-core/global.ts";
import {
  Destination,
  enableAnsiColorsStdout,
  enableColorFor,
  err as outputErr,
  errGeneric,
  printStartEndStdout,
  printTintedTo,
  printTo,
} from "../bun-core/output.ts";
import { order as stringImmutableOrder } from "../bun-core/string/immutable.ts";
import { DynamicBitSet, Range } from "../collections/bit-set.ts";
import { sortIndices, sortSliceUnstableBy3, sortVecBy } from "../collections/index-sort.ts";
import {
  type Dependency,
  type DependencyVersion,
  DependencyVersionValueKind,
  Features,
  type NpmInfo,
  behaviorIsBundled,
  behaviorIsPeer,
  behaviorIsWorkspace,
} from "../install-types/resolver-hooks.ts";
import { ThrownInstallErrorError, errorErrNameName } from "./error.ts";
import { invalid_package_id } from "./index.ts";
import { EntryKind, type LoadResult, LoadResultKind, Lockfile, printLogErrors } from "./lockfile.ts";
import { type OverrideRule, overrideRuleDep } from "./lockfile/override-map.ts";
import {
  Package,
  UnitAsResolverContext,
  multiArrayListItemsDependencies,
  multiArrayListItemsName,
  multiArrayListItemsResolution,
} from "./lockfile/package.ts";
import { Options, packages, packagesFrom } from "./lockfile/reachable.ts";
import { logMut } from "./package-manager.ts";
import {
  ENABLE_FORCE_SAVE_LOCKFILE,
  LogLevel,
  doSaveLockfile,
  doSummary,
  enableFrozenLockfile,
} from "./package-manager/package-manager-options.ts";
import type { PackageManager } from "./package-manager/process-dependency-list.ts";
import { GetJSONOptions, GetResultKind } from "./package-manager/workspace-package-jsoncache.ts";
import { TAG_Npm, TAG_Root, TAG_Workspace } from "./resolution.ts";
import { exit } from "../model/core.ts";
import { flush } from "../model/core/output.ts";
import { nanoTimestamp } from "../model/core/util/time.ts";
import { type SemverStringString, builderStringHash, stringSlice } from "../semver/index.ts";

class Pass implements Value {
  constructor(
    readonly lockfile: Lockfile,
    readonly groups: Lasting<Pinned<Vec<u32>>[]>,
    readonly groupOf: Lasting<u32[]>,
    readonly pinned: Pinned<DynamicBitSet>,
    /** Versions that no dependency may move onto. See `dedupeLockfile`. */
    readonly closed: Pinned<DynamicBitSet>,
    /**
     * For `collapseAppended`: dependencies on loaded packages (ids below this) and the
     * dependencies of the root and workspaces don't move.
     */
    readonly frozenBelow: u32 | null,
    /** For each group, every dependency with the package that owns it. */
    readonly edges: Inline<Pinned<Vec<Pinned<Vec<[u32, u32]>>>>>,
    readonly candidates: Inline<Pinned<Vec<u32>>>,
    public edgeCount: usize,
    readonly sat: Inline<Pinned<DynamicBitSet>>,
    readonly movable: Inline<Pinned<DynamicBitSet>>,
    readonly curC: Inline<Pinned<Vec<usize>>>,
    readonly required: Inline<Pinned<DynamicBitSet>>,
    readonly chosen: Inline<Pinned<DynamicBitSet>>,
    readonly survivors: Inline<Pinned<DynamicBitSet>>,
    readonly covered: Inline<Pinned<DynamicBitSet>>,
    readonly voters: Inline<Pinned<DynamicBitSet>>,
    readonly voted: Inline<Pinned<DynamicBitSet>>,
    readonly count: Inline<Pinned<Vec<u32>>>,
    readonly protected_: Inline<Pinned<Vec<usize>>>,
  ) {}

  static new(
    lockfile: Lockfile,
    groups: Lasting<Pinned<Vec<u32>>[]>,
    groupOf: Lasting<u32[]>,
    pinned2: Pinned<DynamicBitSet>,
    closed: Pinned<DynamicBitSet>,
    frozenBelow: u32 | null,
    maxEdges: usize,
  ): Pass {
    const packageCount = lockfile.packages.len;
    let best: usize | null = null;
    let top: usize | null = null;
    for (const group of groups) {
      const item = group.length;
      if (top === null || orderOf(item, top) >= 0) {
        best = item;
        top = item;
      }
    }
    const maxCandidates = best ?? 0;
    const each = pinned(new Vec<[u32, u32]>());
    return new Pass(
      lockfile,
      groups,
      groupOf,
      pinned2,
      closed,
      frozenBelow,
      /* edges */ vecOf<Pinned<Vec<[u32, u32]>>>(madeTimes(groups.length, (): Pinned<Vec<[u32, u32]>> => each.clone())),
      roomy<u32>(maxCandidates),
      /* edgeCount */ 0,
      /* sat */ resultUnwrapOrOom<Pinned<DynamicBitSet>>(DynamicBitSet.initEmpty(maxEdges * maxCandidates)).moved(),
      /* movable */ resultUnwrapOrOom<Pinned<DynamicBitSet>>(DynamicBitSet.initEmpty(maxEdges)).moved(),
      /* curC */ roomy<usize>(maxEdges),
      /* required */ resultUnwrapOrOom<Pinned<DynamicBitSet>>(DynamicBitSet.initEmpty(maxCandidates)).moved(),
      /* chosen */ resultUnwrapOrOom<Pinned<DynamicBitSet>>(DynamicBitSet.initEmpty(maxCandidates)).moved(),
      /* survivors */ resultUnwrapOrOom<Pinned<DynamicBitSet>>(DynamicBitSet.initEmpty(maxCandidates)).moved(),
      /* covered */ resultUnwrapOrOom<Pinned<DynamicBitSet>>(DynamicBitSet.initEmpty(maxEdges)).moved(),
      /* voters */ resultUnwrapOrOom<Pinned<DynamicBitSet>>(DynamicBitSet.initEmpty(packageCount)).moved(),
      /* voted */ resultUnwrapOrOom<Pinned<DynamicBitSet>>(DynamicBitSet.initEmpty(packageCount)).moved(),
      /* count */ roomy<u32>(maxCandidates),
      /* protected_ */ new Vec<usize>(),
    );
  }

  cover(this: Pinned<Pass>): usize {
    const n = this.candidates.length;
    const m = this.edgeCount;
    this.chosen.copyFrom(this.required);
    this.covered.setAll(false);
    // `count[c]` is how many uncovered edges candidate `c` satisfies. `markCovered` updates it.
    this.count.length = 0;
    this.count.resize(n, 0);
    for (let e = 0; e < m; e++) {
      const row = e * n;
      for (let c = 0; c < n; c++) this.count.room[c] = (this.count.room[c] + bitOf(this.sat.isSet(row + c))) >>> 0;
    }
    let uncovered: usize = m;
    let size: usize = 0;
    for (let c = 0; c < n; c++) {
      if (this.chosen.isSet(c)) {
        size++;
        uncovered = this.markCovered(c, uncovered);
      }
    }
    while (uncovered > 0) {
      let best: usize | null = null;
      for (let c = 0; c < n; c++) {
        if (this.chosen.isSet(c) || this.count.room[c] === 0) continue;
        if (best === null || this.count.room[c] > this.count.room[best]) best = c as usize | null;
      }
      if (best === null) break;
      this.chosen.set(best);
      size++;
      uncovered = this.markCovered(best, uncovered);
    }
    return size;
  }

  markCovered(this: Pinned<Pass>, c: usize, uncovered: usize): usize {
    const n = this.candidates.length;
    const end = this.edgeCount;
    for (let e = 0; e < end; e++) {
      const row = e * n;
      if (!this.covered.isSet(e) && this.sat.isSet(row + c)) {
        this.covered.set(e);
        uncovered--;
        for (let other = 0; other < n; other++) {
          this.count.room[other] = (this.count.room[other] - bitOf(this.sat.isSet(row + other))) >>> 0;
        }
      }
    }
    return uncovered;
  }

  placement(this: Pinned<Pass>, e: usize): usize | null {
    const n = this.candidates.length;
    const row = e * n;
    const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, n]);
    const from = ref.value[0];
    const end = ref.value[1];
    let found: usize | null = null;
    for (let item = from; item < end; item++) {
      if (this.survivors.isSet(item) && this.sat.isSet(row + item)) {
        found = item;
        break;
      }
    }
    return found;
  }

  counts(this: Pinned<Pass>, dep: Pinned<Dependency>): boolean {
    "use inline";
    return this.frozenBelow === null || !behaviorIsBundled(dep.behavior);
  }

  anchoredPlacement(this: Pinned<Pass>, e: usize): usize | null {
    const n = this.candidates.length;
    const row = e * n;
    const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, n]);
    const from = ref.value[0];
    const end = ref.value[1];
    let found: usize | null = null;
    for (let item = from; item < end; item++) {
      if (this.required.isSet(item) && this.sat.isSet(row + item)) {
        found = item;
        break;
      }
    }
    return found ?? this.placement(e);
  }

  vote(this: Pinned<Pass>, cur: Lasting<u32[]>, live: Pinned<DynamicBitSet>): Vec<u32> {
    const lockfile = this.lockfile;
    const groups = this.groups;
    const groupOf = this.groupOf;
    const { pinned: pinned2, closed } = this;
    const buf = lockfile.buffers.stringBytes.bytes();
    const pkgRes = multiArrayListItemsResolution(lockfile.packages);
    const depSlices = multiArrayListItemsDependencies(lockfile.packages);
    const deps = lockfile.buffers.dependencies.all();
    for (const edges of this.edges.all()) edges.length = 0;
    this.voted.setAll(false);
    for (let pkgId = 0; pkgId < depSlices.length; pkgId++) {
      const slice = depSlices[pkgId];
      if (!this.voters.isSet(pkgId)) continue;
      const from = slice.off;
      const end = slice.end();
      for (let depId = from; depId < end; depId++) {
        const target = cur[depId];
        if (target === invalid_package_id || !this.counts(deps[depId])) continue;
        if (target >= groupOf.length) continue;
        const g = groupOf[target];
        if (g === 0xffffffff) continue;
        this.edges.room[g].push([depId, pkgId >>> 0]);
        this.voted.set(pkgId);
      }
    }
    const next = pinned(vecCopied(cur));
    for (let g = 0; g < groups.length; g++) {
      const group = groups[g];
      if (this.edges.room[g].length === 0) continue;
      this.candidates.length = 0;
      for (const item of group.all()) {
        if (!live.isSet(item)) continue;
        this.candidates.push(item);
      }
      const n = this.candidates.length;
      if (n < 2) continue;
      const edges = this.edges.room[g];
      this.edges.room[g] = new Vec<[u32, u32]>();
      const m = edges.length;
      this.edgeCount = m;
      this.sat.setRangeValue(new Range(0, m * n), false);
      this.movable.setAll(false);
      this.curC.length = 0;
      this.curC.resize(m, 0);
      this.required.setAll(false);
      let canMove: boolean = false;
      const all = edges.all();
      for (let e = 0; e < all.length; e++) {
        const [depId, owner] = all[e];
        const dep = deps[depId];
        const target = cur[depId];
        const all2 = this.candidates.all();
        const curC = positionFrom(0, all2.length, i => all2[i] === target)!;
        this.curC.room[e] = curC;
        const row = e * n;
        const frozenBelow = this.frozenBelow;
        const frozen =
          frozenBelow !== null && holdsFor(pkgRes[owner].tag, tag => tag === TAG_Root || tag === TAG_Workspace || target < frozenBelow);
        const range = pinned2.isSet(target) || frozen || behaviorIsBundled(dep.behavior) ? null : effectiveNpmRange(lockfile, depId, dep);
        if (range === null) {
          this.sat.set(row + curC);
          this.required.set(curC);
        } else {
          const query = range.npm.version;
          // The candidates are sorted, so the ones that an exact version can match
          // are next to each other.
          const exact = query.getExactVersion();
          let inQuestion: [usize, usize];
          if (exact !== null) {
            const exact2 = exact.major;
            const exact3 = exact.minor;
            const exact4 = exact.patch;
            const start = partitionPoint(this.candidates.room, 0, this.candidates.length, c => {
              const version = pkgRes[c].npm().version;
              return (orderOf(version.major, exact2) || orderOf(version.minor, exact3) || orderOf(version.patch, exact4)) > 0;
            });
            const same = partitionPoint(this.candidates.room, start, this.candidates.length, c => {
              const version = pkgRes[c].npm().version;
              return version.major === exact2 && version.minor === exact3 && version.patch === exact4;
            });
            inQuestion = [start, start + same];
          } else {
            inQuestion = [0, n];
          }
          const [from, end] = inQuestion;
          for (let c = from; c < end; c++) {
            const id = this.candidates.room[c];
            if ((c === curC || !closed.isSet(id)) && query.satisfies(pkgRes[id].npm().version, buf, buf)) {
              this.sat.set(row + c);
              this.movable.set(e);
              canMove ||= c !== curC;
            }
          }
          // No version is in range. An unmet peer follows the others (see
          // `installedPeerTarget`).
          if (!this.movable.isSet(e) && behaviorIsPeer(dep.behavior)) {
            this.movable.set(e);
            canMove = true;
            for (let c = 0; c < n; c++) if (c === curC || !closed.isSet(this.candidates.room[c])) this.sat.set(row + c);
          } else if (!this.movable.isSet(e)) {
            this.sat.set(row + curC);
            this.required.set(curC);
          }
        }
      }
      // No edge of this group accepts a version other than the one it already has.
      if (!canMove) {
        this.edges.room[g] = edges;
        continue;
      }
      const baseSize = this.cover();
      this.survivors.copyFrom(this.chosen);
      this.protected_.length = 0;
      const edgesAll = edges.all();
      for (let e = 0; e < edgesAll.length; e++) {
        const owner = edgesAll[e][1];
        const tag = pkgRes[owner].tag;
        if (!(tag === TAG_Root || tag === TAG_Workspace) || !this.movable.isSet(e) || this.survivors.isSet(this.curC.room[e])) continue;
        const placement = this.placement(e);
        if (placement !== null && placement > this.curC.room[e]) this.protected_.push(this.curC.room[e]);
      }
      if (this.protected_.length !== 0) {
        sortSliceUnstableBy3(this.protected_.all(), (a, b) => orderOf(a, b));
        this.protected_.dedup((x, y) => x === y);
        const end = this.protected_.length;
        for (let i = 0; i < end; i++) {
          const k = this.protected_.room[i];
          if (this.survivors.isSet(k)) continue;
          this.required.set(k);
          if (this.cover() === baseSize) this.survivors.copyFrom(this.chosen);
          else this.required.unset(k);
        }
      }
      const all2 = edges.all();
      for (let e = 0; e < all2.length; e++) {
        const [depId, owner] = all2[e];
        if (!this.movable.isSet(e)) continue;
        // Only in `collapseAppended`. When this dependency of a new package was resolved, it
        // could only share the versions that the dependencies resolved before it had added.
        const frozenBelow = this.frozenBelow;
        const placedEarly = frozenBelow !== null && owner >= frozenBelow && !behaviorIsPeer(deps[depId].behavior);
        let placement: usize | null;
        if (placedEarly) {
          placement = this.anchoredPlacement(e);
        } else {
          if (this.survivors.isSet(this.curC.room[e])) continue;
          placement = this.placement(e);
        }
        if (placement !== null) next.room[depId] = this.candidates.room[placement];
      }
      this.edges.room[g] = edges;
    }
    return next.moved();
  }

  settle(this: Pinned<Pass>, cur: Lasting<u32[]>, live: Pinned<DynamicBitSet>): Vec<u32> {
    this.voters.copyFrom(live);
    let best: Pinned<Vec<u32>> | null = null;
    for (;;) {
      const next = pinned(this.vote(cur, live));
      const after = pinned(reachable(this.lockfile, next.all(), this.frozenBelow));
      if (!after.subsetOf(this.voters)) return (best ?? next).moved();
      this.voted.setExclude(after);
      if (this.voted.count() === 0) return next.moved();
      this.voters.setExclude(this.voted);
      best = next;
    }
  }
}

export function dedupeLabel(lockfile: Lockfile, id: u32): Buf {
  const buf = lockfile.buffers.stringBytes.bytes();
  const label = pinned(new Buf());
  const formatter = new Formatter();
  multiArrayListItemsResolution(lockfile.packages)[id].npm().version.fmt(buf).fmt(formatter);
  addAsUtf8(label, stringSlice(multiArrayListItemsName(lockfile.packages)[id], buf));
  label.push(64);
  label.addText(formatter.text);
  return label.moved();
}

function orderByNameThenVersion(lockfile: Lockfile, a: u32, b: u32): int {
  const buf = lockfile.buffers.stringBytes.bytes();
  const names = multiArrayListItemsName(lockfile.packages);
  const pkgRes = multiArrayListItemsResolution(lockfile.packages);
  const order = stringImmutableOrder(stringSlice(names[a], buf), stringSlice(names[b], buf));
  return order !== 0 ? order : pkgRes[a].npm().version.order(pkgRes[b].npm().version, buf, buf);
}

function sortByNameThenVersion(lockfile: Lockfile, ids: Lasting<u32[]>): void {
  "use inline";
  sortIndices(ids, (a, b) => orderByNameThenVersion(lockfile, a, b));
}

class Row implements Value {
  constructor(
    readonly name: Bytes,
    /** The removed version. */
    readonly from: Bytes,
    /** Surviving version(s); empty when `from` is dropped outright. */
    readonly to: Bytes,
    /** Every survivor is a lower major than `from`. */
    readonly downgrade: boolean,
  ) {}
}

export class Report implements Value {
  constructor(
    readonly rows: Pinned<Vec<Row>>,
    readonly kept: Pinned<Vec<Bytes>>,
    readonly checked: usize,
  ) {}
}

function plural(n: usize): string {
  "use inline";
  if (n === 1) return "";
  return "s";
}

function dedupeLockfile(lockfile: Lockfile, frozenBelow: u32 | null): Report {
  const buf = lockfile.buffers.stringBytes.bytes();
  const pkgRes = multiArrayListItemsResolution(lockfile.packages);
  const checked = pkgRes.length;
  const hasPatches = lockfile.patchedDependencies.count() > 0;
  const groups = pinned(new Vec<Pinned<Vec<u32>>>());
  const groupOf = pinned(vecOf<u32>(filled<u32>(pkgRes.length, 0xffffffff)));
  const pinned2 = resultUnwrapOrOom<Pinned<DynamicBitSet>>(DynamicBitSet.initEmpty(pkgRes.length));
  if (hasPatches) {
    const end = pkgRes.length;
    for (let id = 0; id < end; id++) {
      if (pkgRes[id].tag === TAG_Npm && lockfile.patchedDependencies.containsU64(builderStringHash(dedupeLabel(lockfile, id).bytes())))
        pinned2.set(id);
    }
  }
  const iterator = pinned(lockfile.packageIndex.values());
  for (let entry = iterator.next(); entry !== null; entry = iterator.next()) {
    if (entry.kind !== EntryKind.Ids) continue;
    const ids = entry.value;
    const all = ids.all();
    const candidates = pinned(new Vec<u32>());
    for (const item of all) {
      if (pkgRes[item].tag !== TAG_Npm) continue;
      candidates.push(item);
    }
    if (candidates.length < 2 || (frozenBelow !== null && candidates.all().every(x => x < frozenBelow))) continue;
    sortIndices(candidates.all(), (a, b) => {
      const order = pkgRes[b].npm().version.order(pkgRes[a].npm().version, buf, buf);
      return order !== 0 ? order : orderOf(a, b);
    });
    for (const id of candidates.all()) groupOf.room[id] = groups.length;
    groups.push(candidates);
  }
  if (groups.length === 0) return new Report(new Vec<Row>(), new Vec<Bytes>(), checked);
  const edgeCounts = pinned(vecOf<u32>(filled<u32>(groups.length, 0)));
  // Re-pointing keeps an edge inside its group, so the initial per-group edge counts bound every pass.
  for (const target of lockfile.buffers.resolutions.all()) {
    if (target < groupOf.length) {
      const g = groupOf.room[target];
      if (g !== 0xffffffff) edgeCounts.room[g] = (edgeCounts.room[g] + 1) >>> 0;
    }
  }
  const all = edgeCounts.all();
  let best: u32 | null = null;
  let top: u32 | null = null;
  for (const item of all) {
    if (top === null || orderOf(item, top) >= 0) {
      best = item;
      top = item;
    }
  }
  const maxEdges = best ?? 0;
  const initial = pinned(reachable(lockfile, lockfile.buffers.resolutions.all(), frozenBelow));
  const end = pkgRes.length;
  const patched = pinned(new Vec<u32>());
  for (let item = 0; item < end; item++) {
    if (!(pinned2.isSet(item) && initial.isSet(item))) continue;
    patched.push(item >>> 0);
  }
  const kept2 = pinned(new Vec<[u32, Pinned<Vec<u32>>]>());
  const closed = resultUnwrapOrOom<Pinned<DynamicBitSet>>(DynamicBitSet.initEmpty(pkgRes.length));
  // Walked over the original resolutions: pinning every removed version that led to the orphan keeps those paths intact on the re-run.
  let cur: Pinned<Vec<u32>>;
  let live: Pinned<DynamicBitSet>;
  for (;;) {
    let live2 = resultUnwrapOrOom<Pinned<DynamicBitSet>>(initial.clone());
    let lockfileCur: Pinned<Vec<u32>> = lockfile.buffers.resolutions.clone();
    const pass = pinned(Pass.new(lockfile, groups.all(), groupOf.all(), pinned2, closed, frozenBelow, maxEdges));
    for (;;) {
      lockfileCur = pass.settle(lockfileCur.all(), live2);
      const after = pinned(reachable(lockfile, lockfileCur.all(), frozenBelow));
      if (after.eql(live2)) break;
      live2 = after;
    }
    // One held only by edges that moved onto it won on the vote of a package the move removed.
    const held = resultUnwrapOrOom<Pinned<DynamicBitSet>>(DynamicBitSet.initEmpty(pkgRes.length));
    const dependencies = multiArrayListItemsDependencies(lockfile.packages);
    for (let owner = 0; owner < dependencies.length; owner++) {
      const slice = dependencies[owner];
      if (!live2.isSet(owner)) continue;
      const from = slice.off;
      const end = slice.end();
      for (let depId = from; depId < end; depId++) {
        const target = lockfile.buffers.resolutions.room[depId];
        const bundled = behaviorIsBundled(lockfile.buffers.dependencies.room[depId].behavior);
        if (target < pkgRes.length && !(bundled && frozenBelow !== null)) held.set(target);
      }
    }
    const closedBefore = closed.count();
    for (const part of groups.all()) {
      for (const v of part.all()) if (live2.isSet(v) && !held.isSet(v)) closed.set(v);
    }
    if (closed.count() !== closedBefore) continue;
    const all = patched.all();
    const orphaned = pinned(new Vec<u32>());
    for (const item of all) {
      if (live2.isSet(item)) continue;
      orphaned.push(item);
    }
    if (orphaned.length === 0) {
      cur = lockfileCur;
      live = live2;
      break;
    }
    const before = kept2.length;
    for (const part of groups.all()) {
      for (const v of part.all()) {
        if (!initial.isSet(v) || live2.isSet(v) || pinned2.isSet(v)) continue;
        const leads = pinned(packagesFrom(lockfile, lockfile.buffers.resolutions.all(), [v], true, Options.all(0)));
        const all = orphaned.all();
        const needed = pinned(new Vec<u32>());
        for (const item of all) {
          if (!leads.isSet(item)) continue;
          needed.push(item);
        }
        if (needed.length !== 0) {
          pinned2.set(v);
          kept2.push([v, needed]);
        }
      }
    }
    if (kept2.length === before) {
      cur = lockfileCur;
      live = live2;
      break;
    }
  }
  sortVecBy(kept2, (given, given2) => {
    const a = given[0];
    const b = given2[0];
    return orderByNameThenVersion(lockfile, a, b);
  });
  const all2 = kept2.all();
  const kept3 = pinned(new Vec<Bytes>());
  kept3.reserve(all2.length);
  for (const [v, needed] of all2) {
    sortByNameThenVersion(lockfile, needed.all());
    const line = pinned(dedupeLabel(lockfile, v));
    line.addText(" (needed to reach patched ");
    const all = needed.all();
    for (let i = 0; i < all.length; i++) {
      const p = all[i];
      if (i > 0) line.addShort(0x202cn, 2);
      line.add(dedupeLabel(lockfile, p).bytes());
    }
    line.push(ch(")"));
    kept3.push(line.bytes());
  }
  const groupsAll = groups.all();
  const orphaned = pinned(new Vec<u32>());
  for (const part of groupsAll) {
    for (const item of part.all()) {
      if (!(initial.isSet(item) && !live.isSet(item))) continue;
      orphaned.push(item);
    }
  }
  if (orphaned.length === 0) {
    lockfile.buffers.resolutions.become(cur);
    return new Report(new Vec<Row>(), kept3, checked);
  }
  sortByNameThenVersion(lockfile, orphaned.all());
  const slot = pinned(vecOf<u32>(filled<u32>(pkgRes.length, 0xffffffff)));
  const orphanedAll = orphaned.all();
  for (let i = 0; i < orphanedAll.length; i++) {
    const id = orphanedAll[i];
    slot.room[id] = i >>> 0;
  }
  const each = pinned(new Vec<u32>());
  const targets = pinned(vecOf<Pinned<Vec<u32>>>(madeTimes(orphaned.length, () => each.clone())));
  const original = lockfile.buffers.resolutions.all();
  const dependencies = multiArrayListItemsDependencies(lockfile.packages);
  for (let owner = 0; owner < dependencies.length; owner++) {
    const slice = dependencies[owner];
    if (!live.isSet(owner)) continue;
    const from = slice.off;
    const end = slice.end();
    for (let depId = from; depId < end; depId++) {
      const at = original[depId];
      if (at >= slot.length) continue;
      const s = slot.room[at];
      if (s === 0xffffffff) continue;
      const to = cur.room[depId];
      if (!targets.room[s].all().includes(to)) targets.room[s].push(to);
    }
  }
  const names = multiArrayListItemsName(lockfile.packages);
  const all3 = orphaned.all();
  const targetsAll = targets.all();
  const count = Math.min(all3.length, targetsAll.length);
  const rows = pinned(new Vec<Row>());
  rows.reserve(count);
  for (let i = 0; i < count; i++) {
    const id = all3[i];
    const movedTo = targetsAll[i];
    const fromVersion = pkgRes[id].npm().version;
    const from = pinned(new Buf());
    from.addText(formatted(f => fromVersion.fmt(buf).fmt(f)));
    const survivors = pinned(movedTo.clone());
    sortVecBy(survivors, (given, given2) => pkgRes[given].npm().version.order(pkgRes[given2].npm().version, buf, buf));
    const to = pinned(new Buf());
    for (const c of survivors.all()) {
      if (to.length !== 0) to.addShort(0x202cn, 2);
      to.addText(formatted(f => pkgRes[c].npm().version.fmt(buf).fmt(f)));
    }
    const downgrade = survivors.length > 0 && pkgRes[survivors.room[survivors.length - 1]].npm().version.major < fromVersion.major;
    rows.push(new Row(kept(stringSlice(names[id], buf)), from.bytes(), to.bytes(), downgrade));
  }
  lockfile.buffers.resolutions.become(cur);
  return new Report(rows, kept3, checked);
}

/** A `dependency::Version` that is an npm range. */
export class NpmRange implements Value {
  constructor(
    public literal: SemverStringString,
    readonly npm: Inline<Pinned<NpmInfo>>,
  ) {}

  moved(): NpmRange {
    return new NpmRange(this.literal, this.npm.moved());
  }

  become(this: Pinned<NpmRange>, other: NpmRange): void {
    this.literal = other.literal;
    this.npm.become(other.npm);
  }
}

export function effectiveNpmRange(lockfile: Lockfile, depId: u32, dep: Pinned<Dependency>): Pinned<NpmRange> | null {
  const version = effectiveVersion(lockfile, depId, dep);
  if (version === null) return null;
  const literal = version.literal;
  const value = version.value;
  if (value.kind === DependencyVersionValueKind.Npm) {
    const npm = value.value;
    return new NpmRange(literal, npm.moved());
  }
  return null;
}

/** Like the resolver, never overrides a `workspace:` edge. */
export function appliedOverride(lockfile: Lockfile, depId: u32, dep: Pinned<Dependency>): OverrideRule | null {
  if (behaviorIsWorkspace(dep.behavior)) return null;
  return lockfile.overrides.lookup(lockfile, depId, dep.nameHash);
}

export function effectiveVersion(lockfile: Lockfile, depId: u32, dep: Pinned<Dependency>): DependencyVersion | null {
  return versionUnder(lockfile, dep, appliedOverride(lockfile, depId, dep));
}

/** Like `effectiveVersion`, but picks the rule the way yarn does (`OverrideMap.lookupAsYarn`). */
export function effectiveVersionAsYarn(lockfile: Lockfile, depId: u32, dep: Pinned<Dependency>): DependencyVersion | null {
  const rule = lockfile.overrides.lookupAsYarn(lockfile, depId, dep.nameHash);
  return versionUnder(lockfile, dep, rule);
}

function versionUnder(lockfile: Lockfile, dep: Pinned<Dependency>, rule: OverrideRule | null): DependencyVersion | null {
  "use inline";
  // A rule's `catalog:` names the catalog entry of its key, as in the resolver.
  return lockfile.resolveCatalogDependency(rule !== null ? overrideRuleDep(rule) : dep);
}

function reachable(lockfile: Lockfile, resolutions: Lasting<u32[]>, frozenBelow: u32 | null): DynamicBitSet {
  const base = Options.all(0);
  return packages(
    lockfile,
    resolutions,
    new Options(base.root, base.dev, base.optional, base.peer, base.optionalPeer, /* bundled */ frozenBelow === null, base.platform),
  );
}

export function dedupeBeforeInstall(manager: PackageManager, loadResult: LoadResult): true | ThrownInstallErrorError {
  const quiet = manager.options.logLevel === LogLevel.Silent;
  switch (loadResult.kind) {
    case LoadResultKind.NotFound:
      if (!quiet) {
        errGeneric("missing lockfile, nothing to dedupe");
        printTintedTo(Destination.Stderr, c => `${c.blue}note${c.r}${c.d}:${c.r} run 'bun install' first\n`);
      }
      exit(1);
    case LoadResultKind.Err: {
      const cause = loadResult.value;
      if (!quiet) cause.report(logMut(manager));
      exit(1);
    }
    case LoadResultKind.Ok:
      break;
  }
  const rootPackage = manager.lockfile.rootPackage();
  if (rootPackage === null || rootPackage.dependencies.len === 0) {
    const result = packageJsonDeclaresDependencies(manager);
    if (result instanceof ThrownInstallErrorError) return result;
    if (result) refuseOutOfDate(manager);
    reportAlreadyDeduplicated(manager, new Report(new Vec<Row>(), new Vec<Bytes>(), manager.lockfile.packages.len));
  }
  return true;
}

function packageJsonDeclaresDependencies(manager: PackageManager): boolean | ThrownInstallErrorError {
  const quiet = manager.options.logLevel === LogLevel.Silent;
  const log = logMut(manager);
  const path = manager.rootPackageJsonPath;
  const entry = manager.workspacePackageJsonCache.getWithPath(log, path, GetJSONOptions.default());
  if (entry.kind !== GetResultKind.Entry) {
    const err = entry.value;
    if (!quiet) {
      printLogErrors(log);
      outputErr(errorErrNameName(err), "failed to read {s}", [asUtf8(path)]);
    }
    exit(1);
  }
  const entry2 = entry.value;
  const source = entry2.source.clone();
  const json = entry2.root;
  const lockfile = Lockfile.default();
  const root = pinned(Package.default());
  const result = root.parseWithJson(lockfile, manager, log, source, json, new UnitAsResolverContext(true), Features.main());
  if (result instanceof ThrownInstallErrorError) {
    const err = result.error;
    if (!quiet) printLogErrors(log);
    return new ThrownInstallErrorError(err);
  }
  return root.dependencies.len > 0;
}

function refuseOutOfDate(manager: PackageManager): never {
  if (manager.options.logLevel !== LogLevel.Silent) {
    errGeneric("bun.lock does not match package.json, nothing to dedupe");
    printTintedTo(Destination.Stderr, c => `${c.blue}note${c.r}${c.d}:${c.r} run 'bun install' first\n`);
    flush();
  }
  exit(1);
}

function reportAlreadyDeduplicated(manager: PackageManager, report: Report): never {
  if (manager.options.logLevel !== LogLevel.Silent) {
    printKept(report.kept.all());
    if (doSummary(manager.options.do_)) {
      if (report.kept.length !== 0) printTo(Destination.Stdout, "\n");
      const p = plural(report.checked);
      const reportP = report.checked;
      printTintedTo(
        Destination.Stdout,
        c =>
          `\xf0\x9f\x8e\x89 ${c.green}No duplicates${c.r} ${c.d}\xe2\x80\x94 checked ${reportP} package${p} in bun.lock, every one already resolves to a single version${c.r} `,
      );
      printStartEndStdout(globalStartTime(), nanoTimestamp());
      printTo(Destination.Stdout, "\n");
    }
    flush();
  }
  exit(0);
}

function printKept(kept: Lasting<Bytes[]>): void {
  for (const line of kept) {
    printTintedTo(Destination.Stdout, c => `  ${c.d}kept${c.r} ${asUtf8(line)}\n`);
  }
}

function printWouldRemove(manager: PackageManager, report: Report): void {
  printRows(report);
  if (!doSummary(manager.options.do_)) return;
  const n = report.rows.length;
  const p = plural(n);
  const p2 = plural(report.checked);
  const reportP = report.checked;
  printTintedTo(
    Destination.Stdout,
    c => `\n${c.b}${n}${c.r} duplicate version${p} can be removed ${c.d}(checked ${reportP} package${p2} in bun.lock)${c.r} `,
  );
  printStartEndStdout(globalStartTime(), nanoTimestamp());
  printTo(Destination.Stdout, "\n");
}

function printRows(report: Report): void {
  let glyph: string;
  let arrow: string;
  if (enableAnsiColorsStdout()) {
    glyph = "\xe2\x86\xb3";
    arrow = "\xe2\x86\x92";
  } else {
    glyph = "~";
    arrow = "->";
  }
  for (const row of report.rows.all()) {
    if (row.to.length === 0) {
      const { name: p, from: p2 } = row;
      if (enableColorFor(Destination.Stdout)) {
        printTo(
          Destination.Stdout,
          `\u001b[36m${glyph}\u001b[0m \u001b[1m${asUtf8(p)}\u001b[0m \u001b[2m${asUtf8(p2)} ${arrow} (removed)\u001b[0m\n`,
        );
      } else {
        printTo(Destination.Stdout, `${glyph} ${asUtf8(p)} ${asUtf8(p2)} ${arrow} (removed)\n`);
      }
    } else if (row.downgrade) {
      const { name: p, from: p2, to: p3 } = row;
      if (enableColorFor(Destination.Stdout)) {
        printTo(
          Destination.Stdout,
          `\u001b[36m${glyph}\u001b[0m \u001b[1m${asUtf8(p)}\u001b[0m \u001b[2m${asUtf8(p2)} ${arrow}\u001b[0m \u001b[1m${asUtf8(p3)}\u001b[0m \u001b[33m(downgrade)\u001b[0m\n`,
        );
      } else {
        printTo(Destination.Stdout, `${glyph} ${asUtf8(p)} ${asUtf8(p2)} ${arrow} ${asUtf8(p3)} (downgrade)\n`);
      }
    } else {
      const { name: p, from: p2, to: p3 } = row;
      if (enableColorFor(Destination.Stdout)) {
        printTo(
          Destination.Stdout,
          `\u001b[36m${glyph}\u001b[0m \u001b[1m${asUtf8(p)}\u001b[0m \u001b[2m${asUtf8(p2)} ${arrow}\u001b[0m \u001b[1m${asUtf8(p3)}\u001b[0m\n`,
        );
      } else {
        printTo(Destination.Stdout, `${glyph} ${asUtf8(p)} ${asUtf8(p2)} ${arrow} ${asUtf8(p3)}\n`);
      }
    }
  }
  printKept(report.kept.all());
}

export function printDedupeSummary(manager: PackageManager, installed: u32, startTime: Wide): void {
  const report = manager.dedupeReport;
  if (report === null) return;
  if (manager.options.logLevel === LogLevel.Silent) return;
  printRows(report);
  if (!doSummary(manager.options.do_)) {
    flush();
    return;
  }
  const n = report.rows.length;
  const p = plural(n);
  printTintedTo(Destination.Stdout, c => `\n${c.b}${n}${c.r} duplicate version${p} removed`);
  if (installed > 0) {
    const p12 = plural(installed);
    printTintedTo(Destination.Stdout, c => `, ${c.b}${installed}${c.r} package${p12} installed`);
  }
  const p12 = plural(report.checked);
  const reportP = report.checked;
  printTintedTo(Destination.Stdout, c => ` ${c.d}(checked ${reportP} package${p12} in bun.lock)${c.r} `);
  printStartEndStdout(startTime, nanoTimestamp());
  printTo(Destination.Stdout, "\n");
  flush();
}

export function dedupeAfterDiffer(manager: PackageManager): void {
  const quiet = manager.options.logLevel === LogLevel.Silent;
  if (manager.summary.changesDependencies()) refuseOutOfDate(manager);
  const report = dedupeLockfile(manager.lockfile, null);
  if (report.rows.length === 0) reportAlreadyDeduplicated(manager, report);
  if (manager.options.dryRun) {
    if (!quiet) {
      printWouldRemove(manager, report);
      printTintedTo(Destination.Stdout, c => `  ${c.cyan}bun dedupe${c.r}\n`);
      flush();
    }
    exit(bitOf(manager.options.check_));
  }
  if (!doSaveLockfile(manager.options.do_)) {
    if (!quiet) {
      const why = !enableFrozenLockfile(manager.options.enable)
        ? "--no-save was passed"
        : manager.options.localPackageFeatures.devDependencies
          ? "--frozen-lockfile was passed"
          : "--production implies --frozen-lockfile";
      printWouldRemove(manager, report);
      flush();
      const n = report.rows.length;
      const p = plural(n);
      printTintedTo(
        Destination.Stderr,
        c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} ${n} duplicate version${p} can be removed, but ${why}\n`,
      );
      const p2 = n === 1 ? "it" : "them";
      printTintedTo(
        Destination.Stderr,
        c => `${c.blue}note${c.r}${c.d}:${c.r} run 'bun dedupe' to remove ${p2}, or 'bun dedupe --check' in CI\n`,
      );
      flush();
    }
    exit(1);
  }
  manager.dedupeReport = report;
  manager.options.enable = manager.options.enable | ENABLE_FORCE_SAVE_LOCKFILE;
}

/**
 * Runs after resolution. Collapses the versions that were appended in this session onto the fewest
 * versions that satisfy their dependents.
 */
export function collapseAppended(manager: PackageManager): void {
  const lockfile = manager.lockfile;
  const frozenBelow = lockfile.loadedPackageCount;
  if (lockfile.packages.len >>> 0 <= frozenBelow) return;
  const report = dedupeLockfile(lockfile, frozenBelow);
  for (const row of report.rows.all()) {
  }
}

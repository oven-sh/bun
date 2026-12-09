"use on demand";
"use among threads";
import { orderOfBytes } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, isSame, kept } from "../../../rust/bytes.ts";
import { Ref } from "../../../rust/core.ts";
import { formatted } from "../../../rust/formatting.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { allFrom } from "../../../rust/lists.ts";
import { Pulled, Vec, pinned } from "../../../rust/vec.ts";
import { letters, u64 } from "dough";
import { escapeControlCharsFmt_BStr } from "../../bun-core/fmt.ts";
import { crash } from "../../bun-core/global.ts";
import { Destination, printTintedTo } from "../../bun-core/output.ts";
import type { ArrayHashMap } from "../../collections/array-hash-map.ts";
import { sortVecUnstableBy } from "../../collections/index-sort.ts";
import { ownEql2, ownHash3 } from "../../common/traits.ts";
import {
  type Dependency,
  DependencyVersionTag,
  DependencyVersionValueKind,
  type ExternalSlice,
  behaviorIsWorkspace,
} from "../../install-types/resolver-hooks.ts";
import { dependencyVersionEql } from "../dependency.ts";
import { type Lockfile, joinTopLevelDir } from "../lockfile.ts";
import { mayStayUnresolved } from "./bun.lock.ts";
import { CatalogMap } from "./catalog-map.ts";
import {
  multiArrayListItemsDependencies,
  multiArrayListItemsName,
  multiArrayListItemsNameHash,
  multiArrayListItemsResolution,
} from "./package.ts";
import { Subcommand } from "../package-manager.ts";
import { enableFrozenLockfile } from "../package-manager/package-manager-options.ts";
import type { PackageManager } from "../package-manager/process-dependency-list.ts";
import { TAG_Root, TAG_Workspace, tagIsLocalPackage } from "../resolution.ts";
import { type SemverStringString, builderStringHash, stringSlice } from "../../semver/index.ts";
import { existsZ } from "../../sys/index.ts";

/**
 * Returns true if a workspace that's in bun.lock but missing on disk should be kept. A regular
 * install drops it. `--frozen-lockfile` keeps it, and so does `bun pm fetch`, so that a Docker
 * layer with only the root package.json and bun.lock can download every workspace's dependencies.
 */
export function keepsMissingWorkspaces(manager: PackageManager): boolean {
  "use inline";
  return enableFrozenLockfile(manager.options.enable) || manager.subcommand === Subcommand.Pm;
}

export function workspaceIsMissingOnDisk(lockfile: Lockfile, workspaceNameHash: u64): boolean {
  const workspacePath = lockfile.workspacePaths.get_2(workspaceNameHash, ownHash3, ownEql2);
  if (workspacePath === null) return false;
  const packageJsonPath = joinTopLevelDir([stringSlice(workspacePath, lockfile.buffers.stringBytes.bytes()), letters("package.json")]);
  if (packageJsonPath === null) return true;
  return !existsZ(packageJsonPath.asSlice());
}

/**
 * Doesn't apply to a dependency of a local package. That's an error (see
 * `exitIfSurvivorDependsOnMissing`).
 */
export function skipsLinkToPrunedWorkspace(
  manager: PackageManager,
  lockfile: Lockfile,
  dependent: u32,
  dep: Pinned<Dependency>,
  target: u32,
): boolean {
  const pruned = manager.summary.prunedWorkspaces;
  if (pruned.length === 0 || !mayStayUnresolved(dep)) return false;
  const pkgs = lockfile.packages;
  const resolutions = multiArrayListItemsResolution(pkgs);
  // A registry package can share the name of a pruned workspace.
  let holds = resolutions[target].tag === TAG_Workspace;
  if (holds) {
    const x = multiArrayListItemsNameHash(pkgs)[target];
    holds = pruned.all().includes(x);
  }
  return holds && !tagIsLocalPackage(resolutions[dependent].tag);
}

export function lockfileListsWorkspacePath(lockfile: Lockfile, workspacePath: Bytes): boolean {
  "use inline";
  const stringBytes = lockfile.buffers.stringBytes.bytes();
  return lockfile.workspacePaths
    .getValues<[u64], Vec<SemverStringString>, [u64]>()
    .some(x => isSame(stringSlice(x, stringBytes), workspacePath));
}

/** A package whose package.json is on disk in this checkout. */
export class Survivor implements Value {
  constructor(
    public name: SemverStringString,
    public dependencies: ExternalSlice<Pinned<Dependency>>,
    /** Its rows in the loaded lockfile. */
    public recorded: ExternalSlice<Pinned<Dependency>>,
  ) {}

  moved(): Survivor {
    return new Survivor(this.name, this.dependencies, this.recorded);
  }

  become(this: Pinned<Survivor>, other: Survivor): void {
    this.name = other.name;
    this.dependencies = other.dependencies;
    this.recorded = other.recorded;
  }
}

export function exitIfSurvivorDependsOnMissing(
  fromLockfile: Lockfile,
  missing: Lasting<u32[]>,
  toLockfile: Lockfile,
  root: Pinned<Survivor>,
  survivors: Lasting<Survivor[]>,
  keepsMissingWorkspaces: boolean,
  silent: boolean,
): void {
  const pkgs = fromLockfile.packages;
  const names = multiArrayListItemsName(pkgs);
  const nameHashes = multiArrayListItemsNameHash(pkgs);
  const pkgRes = multiArrayListItemsResolution(pkgs);
  const fromBuf = fromLockfile.buffers.stringBytes.bytes();
  const toBuf = toLockfile.buffers.stringBytes.bytes();
  const toDeps = toLockfile.buffers.dependencies.all();
  let found: boolean = false;
  // One line for a name that a package lists in two groups.
  const reported = pinned(new Vec<u32>());
  const all: Lasting<Pinned<Survivor>[]> = [root];
  let count = 0;
  const count2 = 1 + survivors.length;
  for (let i = 0; i < count2; i++) {
    const i2 = count++;
    const survivor = i < 1 ? all[i] : survivors[i - 1];
    reported.length = 0;
    for (const dep of survivor.dependencies.get(toDeps)) {
      if (behaviorIsWorkspace(dep.behavior)) continue;
      const f = (dep: Pinned<Dependency>, recorded: ExternalSlice<Pinned<Dependency>>): u32 | null => {
        if (dep.version.tag() === DependencyVersionTag.Workspace) {
          const id = missing.find(item => nameHashes[item] === dep.nameHash) ?? null;
          if (id !== null) return id;
        }
        // `--frozen-lockfile` and `bun pm fetch` must never look up a workspace's name in the
        // registry. A regular install can.
        if (!keepsMissingWorkspaces) return null;
        const from = recorded.off;
        const to = recorded.end();
        const [from2, to2]: [usize, usize] = [from, to];
        const count = Math.min(to2 - from2, to - from);
        let dependency: [Pinned<Dependency>, u32] | null = null;
        for (let i3 = 0; i3 < count; i3++) {
          const fromDep = fromLockfile.buffers.dependencies.room[from2 + i3];
          const resolution = fromLockfile.buffers.resolutions.room[from + i3];
          if (fromDep.nameHash === dep.nameHash && fromDep.behavior === dep.behavior) {
            dependency = [fromDep, resolution];
            break;
          }
        }
        const x = dependency !== null ? (missing.includes(dependency[1]) ? dependency[1] : null) : null;
        return x;
      };
      const target = f(dep, survivor.recorded);
      if (target === null) continue;
      found = true;
      if (silent || reported.all().includes(target)) continue;
      reported.push(target);
      const targetName = stringSlice(names[target], fromBuf);
      const targetPath = stringSlice(pkgRes[target].workspace(), fromBuf);
      if (i2 === 0) {
        printTintedTo(
          Destination.Stderr,
          c =>
            `${c.r}${c.red}error${c.r}${c.d}:${c.r} the root package depends on workspace ${c.b}"${asUtf8(targetName)}"${c.r} (${formatted(f => escapeControlCharsFmt_BStr(targetPath, f))}), which is listed in bun.lock but not on disk\n`,
        );
      } else {
        const p0 = stringSlice(survivor.name, toBuf);
        printTintedTo(
          Destination.Stderr,
          c =>
            `${c.r}${c.red}error${c.r}${c.d}:${c.r} workspace ${c.b}"${asUtf8(p0)}"${c.r} depends on workspace ${c.b}"${asUtf8(targetName)}"${c.r} (${formatted(f => escapeControlCharsFmt_BStr(targetPath, f))}), which is listed in bun.lock but not on disk\n`,
        );
      }
    }
  }
  if (found) {
    if (!silent) {
      printTintedTo(
        Destination.Stderr,
        c => `${c.blue}note${c.r}${c.d}:${c.r} a pruned checkout must keep every workspace that its remaining workspaces depend on\n`,
      );
    }
    crash();
  }
}

export function catalogEntriesMissingFromLockfile(from: Lockfile, to: Lockfile): Pinned<Vec<Bytes>> | null {
  const fromBuf = from.buffers.stringBytes.bytes();
  const toBuf = to.buffers.stringBytes.bytes();
  const allKept = forEachEntry(from.catalogs, fromBuf, (group, entry) => {
    const dependency = to.catalogs.find(toBuf, group, stringSlice(entry.name, fromBuf));
    return dependency !== null && dependencyVersionEql(dependency.version, entry.version, toBuf, fromBuf);
  });
  if (!allKept) return null;
  const skipped = pinned(new Vec<Bytes>());
  const unused = forEachEntry(to.catalogs, toBuf, (group, entry) => {
    const name = stringSlice(entry.name, toBuf);
    if (from.catalogs.find(fromBuf, group, name) !== null) return true;
    skipped.push(kept(name));
    return !catalogEntryIsReferenced(from, group, builderStringHash(name));
  });
  if (!unused) return null;
  sortVecUnstableBy(skipped, (a, b) => orderOfBytes(a, b));
  return skipped;
}

export function quotedNames(names: Pulled<Bytes>): string {
  "use inline";
  let list: string = "";
  while (!!names.has()) {
    const name = names.take();
    if (list !== "") list += ", ";
    list = list + `"${asUtf8(name)}"`;
  }
  return list;
}

function forEachEntry(catalogs: Pinned<CatalogMap>, buf: Bytes, f: (a: Bytes, b: Pinned<Dependency>) => boolean): boolean {
  if (!catalogs.default_.getValues<Pinned<Dependency>, Vec<Pinned<Dependency>>, Pinned<Dependency>>().every(x => f(NOTHING, x)))
    return false;
  const keys = catalogs.groups.getKeys();
  const values = catalogs.groups.getValues<
    Pinned<ArrayHashMap<SemverStringString, Pinned<Dependency>>>,
    Vec<Pinned<ArrayHashMap<SemverStringString, Pinned<Dependency>>>>,
    Pinned<ArrayHashMap<SemverStringString, Pinned<Dependency>>>
  >();
  const count = Math.min(keys.length, values.length);
  return allFrom(0, count, i => {
    const groupKey = keys[i];
    const group = values[i];
    const groupName = stringSlice(groupKey, buf);
    return group.getValues<Pinned<Dependency>, Vec<Pinned<Dependency>>, Pinned<Dependency>>().every(x => f(groupName, x));
  });
}

function catalogEntryIsReferenced(lockfile: Lockfile, group: Bytes, nameHash: u64): boolean {
  const buf = lockfile.buffers.stringBytes.bytes();
  const found = lockfile.overrides.map.getValues<Pinned<Dependency>, Vec<Pinned<Dependency>>, Pinned<Dependency>>().some(item => {
    const holds =
      item.nameHash === nameHash &&
      item.version.value.kind === DependencyVersionValueKind.Catalog &&
      CatalogMap.sameName(stringSlice(item.version.value.value, buf), group);
    return holds;
  });
  if (found) return true;
  const scopedOverrides = lockfile.overrides.scoped.all();
  let holds: boolean = false;
  for (const scopedOverride of scopedOverrides) {
    const dep = scopedOverride.dep;
    if (dep.nameHash === nameHash) {
      const x = dep.version.value;
      if (x.kind === DependencyVersionValueKind.Catalog && CatalogMap.sameName(stringSlice(x.value, buf), group)) {
        holds = true;
        break;
      }
    }
  }
  if (holds) return true;
  const pkgs = lockfile.packages;
  const nameHashes = multiArrayListItemsNameHash(pkgs);
  const pkgRes = multiArrayListItemsResolution(pkgs);
  const depSlices = multiArrayListItemsDependencies(pkgs);
  const deps = lockfile.buffers.dependencies.all();
  const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, pkgs.len]);
  const from = ref.value[0];
  const end = ref.value[1];
  let holds2: boolean = false;
  for (let item = from; item < end; item++) {
    const tag = pkgRes[item].tag;
    let holds: boolean;
    if (tag === TAG_Root) {
      const found = depSlices[item].get(deps).some(item2 => {
        const holds =
          item2.nameHash === nameHash &&
          item2.version.value.kind === DependencyVersionValueKind.Catalog &&
          CatalogMap.sameName(stringSlice(item2.version.value.value, buf), group);
        return holds;
      });
      holds = found;
    } else if (tag === TAG_Workspace) {
      const dependencys = depSlices[item].get(deps);
      let holds2: boolean = false;
      for (const dependency of dependencys) {
        if (dependency.nameHash === nameHash) {
          const x = dependency.version.value;
          if (x.kind === DependencyVersionValueKind.Catalog && CatalogMap.sameName(stringSlice(x.value, buf), group)) {
            holds2 = true;
            break;
          }
        }
      }
      holds = holds2 && !workspaceIsMissingOnDisk(lockfile, nameHashes[item]);
    } else {
      holds = false;
    }
    if (holds) {
      holds2 = true;
      break;
    }
  }
  return holds2;
}

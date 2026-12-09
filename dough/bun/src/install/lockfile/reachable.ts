"use on demand";
"use among threads";
import { holdsFor } from "../../../rust/core.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { bitOf, u64 } from "dough";
import { resultUnwrapOrOom } from "../../bun-core/global.ts";
import { DynamicBitSet } from "../../collections/bit-set.ts";
import {
  type Architecture,
  BEHAVIOR_OPTIONAL,
  type Behavior,
  type Dependency,
  type ExternalSlice,
  type Libc,
  type OperatingSystem,
  behaviorIsBundled,
  behaviorIsDev,
  behaviorIsOptional,
  behaviorIsOptionalPeer,
  behaviorIsPeer,
  behaviorIsWorkspace,
  libcForDependency,
} from "../../install-types/resolver-hooks.ts";
import type { Lockfile } from "../lockfile.ts";
import {
  multiArrayListItemsDependencies,
  multiArrayListItemsMeta,
  multiArrayListItemsNameHash,
  multiArrayListItemsResolution,
} from "./package.ts";
import type { Meta } from "./package/meta.ts";
import { WorkspaceFilter } from "../package-manager.ts";
import type { PackageManager } from "../package-manager/process-dependency-list.ts";
import { TAG_Root, TAG_Workspace } from "../resolution.ts";

export class Options implements Value {
  constructor(
    public root: u32,
    readonly dev: boolean,
    readonly optional: boolean,
    readonly peer: boolean,
    readonly optionalPeer: boolean,
    readonly bundled: boolean,
    readonly platform: [Architecture, OperatingSystem, Libc] | null,
  ) {}

  static all(root: u32): Pinned<Options> {
    "use inline";
    return new Options(
      root,
      /* dev */ true,
      /* optional */ true,
      /* peer */ true,
      /* optionalPeer */ true,
      /* bundled */ true,
      /* platform */ null,
    );
  }

  static install(manager: PackageManager): Pinned<Options> {
    "use inline";
    const features = manager.options.localPackageFeatures;
    return new Options(
      /* root */ 0,
      features.devDependencies,
      features.optionalDependencies,
      features.peerDependencies,
      /* optionalPeer */ features.peerDependencies,
      /* bundled */ false,
      /* platform */ [manager.options.cpu, manager.options.os, manager.options.libc],
    );
  }

  groupEnabled(this: Pinned<Options>, behavior: Behavior): boolean {
    if (behaviorIsOptionalPeer(behavior)) return this.optionalPeer;
    if (behaviorIsPeer(behavior)) return this.peer;
    if (behaviorIsOptional(behavior)) return this.optional;
    if (behaviorIsDev(behavior)) return this.dev;
    return true;
  }

  omitsOptionalPeer(this: Pinned<Options>, dep: Pinned<Dependency>, siblings: Lasting<Pinned<Dependency>[]>): boolean {
    if (!behaviorIsOptionalPeer(dep.behavior) || (this.dev && this.optional)) return false;
    let lenderOmitted: boolean = false;
    for (const sibling of siblings) {
      if (sibling.nameHash === dep.nameHash && !behaviorIsPeer(sibling.behavior)) {
        if (this.groupEnabled(sibling.behavior)) return false;
        lenderOmitted = true;
      }
    }
    return lenderOmitted;
  }
}

/** Caches that are valid for one `resolutions` buffer. Each set is computed on first use. */
export class Linked implements Value {
  constructor(
    /** The packages that this install links, given `--production`, `--omit` and `--filter`. */
    public packages: Pinned<DynamicBitSet> | null,
  ) {}

  static default(): Linked {
    return new Linked(null);
  }

  /** An optional peer of `parentPkgId` whose package only an omitted group asked for. */
  omitsOptionalPeer(
    this: Pinned<Linked>,
    depId: u32,
    parentPkgId: u32,
    workspaceFilters: Lasting<WorkspaceFilter[]>,
    installRootDependencies: boolean,
    manager: PackageManager,
    lockfile: Lockfile,
    resolutions: Lasting<u32[]>,
  ): boolean {
    const options = Options.install(manager);
    const deps = lockfile.buffers.dependencies.all();
    const depSlices = multiArrayListItemsDependencies(lockfile.packages);
    if (!options.omitsOptionalPeer(deps[depId], depSlices[parentPkgId].get(deps))) return false;
    if (this.packages === null) {
      const f = (): Pinned<DynamicBitSet> => {
        const pruned = manager.summary.prunedWorkspaces;
        if (workspaceFilters.length === 0 && installRootDependencies && pruned.length === 0)
          return packages(lockfile, resolutions, options);
        // `--filter` or a pruned checkout links only some importers.
        const roots = pinned(new Vec<u32>());
        if (installRootDependencies) roots.push(0);
        const from = depSlices[0].off;
        const end = depSlices[0].end();
        for (let row = from; row < end; row++) {
          const workspace = resolutions[row];
          if (behaviorIsWorkspace(deps[row].behavior) && workspace < depSlices.length) {
            const nameHash = deps[row].nameHash;
            if (!pruned.all().includes(nameHash) && WorkspaceFilter.isSelected(workspaceFilters, workspace)) roots.push(workspace);
          }
        }
        return packagesFrom(lockfile, resolutions, roots.all(), false, options);
      };
      this.packages = f();
    }
    const linked = this.packages;
    return !linked.isSet(resolutions[depId]);
  }
}

export function packages(lockfile: Lockfile, resolutions: Lasting<u32[]>, options: Pinned<Options>): DynamicBitSet {
  return packagesFrom(lockfile, resolutions, [options.root], true, options);
}

export function packagesFrom(
  lockfile: Lockfile,
  resolutions: Lasting<u32[]>,
  roots: Lasting<u32[]>,
  followWorkspaceEdges: boolean,
  options: Pinned<Options>,
): DynamicBitSet {
  return Walk.new(lockfile, resolutions, followWorkspaceEdges, options).reach(roots);
}

export function requiredWithout(
  lockfile: Lockfile,
  resolutions: Lasting<u32[]>,
  roots: Lasting<u32[]>,
  options: Pinned<Options>,
  leftOut: Pinned<DynamicBitSet>,
): DynamicBitSet {
  const walk = pinned(Walk.new(lockfile, resolutions, true, options));
  walk.leftOut = leftOut;
  const reached = pinned(walk.reach(roots));
  const required = pinned(walk.emptySeen());
  for (const root of roots) mark(required, root);
  const parents = pinned(reached.iterator());
  for (let parent: usize | null = parents.next(); parent !== null; parent = parents.next()) {
    const slice = walk.depSlices[parent >>> 0];
    const siblings = slice.get(walk.deps);
    const from = slice.off;
    const end = slice.end();
    for (let i = from; i < end; i++) {
      const dep = walk.deps[i];
      const followed = walk.followAll || (walk.follows(dep.behavior) && !walk.options.omitsOptionalPeer(dep, siblings));
      if (!followed) continue;
      const target = walk.resolutions[i];
      if ((dep.behavior & BEHAVIOR_OPTIONAL) !== BEHAVIOR_OPTIONAL && reached.isSetAllowOutOfBound(target, false)) required.set(target);
    }
  }
  return required.moved();
}

/**
 * Returns the dependency of `owner` that provides `nameHash` to the packages below it. Any regular
 * dependency does. So does a peer dependency of the root or of a workspace, resolved or not,
 * because it's installed like one of the project's regular dependencies. An `npm:` alias of a
 * package with a different name doesn't provide. See `enqueue::aliasOfEveryDependent`.
 */
function peerProvider(lockfile: Lockfile, resolutions: Lasting<u32[]>, owner: u32, nameHash: u64): u32 | null {
  const deps = lockfile.buffers.dependencies.all();
  const packages = multiArrayListItemsResolution(lockfile.packages);
  const names = multiArrayListItemsNameHash(lockfile.packages);
  const tag = packages[owner].tag;
  const isProject = tag === TAG_Root || tag === TAG_Workspace;
  const list = multiArrayListItemsDependencies(lockfile.packages)[owner];
  const from = list.off;
  const end = list.end();
  let best: usize | null = null;
  let top: boolean | null = null;
  for (let item = from; item < end; item++) {
    const dep = deps[item];
    const holds =
      dep.nameHash === nameHash &&
      (behaviorIsPeer(dep.behavior)
        ? isProject && !behaviorIsOptionalPeer(dep.behavior)
        : holdsFor(resolutions[item], at => at < names.length && names[at] === nameHash));
    if (!holds) continue;
    const key = behaviorIsPeer(deps[item].behavior);
    if (top === null || bitOf(key) - bitOf(top) < 0) {
      best = item;
      top = key;
    }
  }
  return best !== null ? best >>> 0 : null;
}

/**
 * Returns the packages that nothing provides a peer dependency on `nameHash` for: the ones that
 * aren't a provider and aren't below one.
 *
 * pnpm decides this for each path to a package. bun.lock has one resolution per dependency and the
 * hoisted linker usually installs one copy of a package, so a provider on any path counts.
 */
export function packagesWithoutPeerProvider(lockfile: Lockfile, resolutions: Lasting<u32[]>, nameHash: u64): DynamicBitSet {
  const lists = multiArrayListItemsDependencies(lockfile.packages);
  const dependencies = lockfile.buffers.dependencies.all();
  const provided = resultUnwrapOrOom<Pinned<DynamicBitSet>>(DynamicBitSet.initEmpty(lists.length));
  const end = lists.length;
  const stack = pinned(new Vec<u32>());
  for (let owner = 0; owner < end; owner++) {
    if (peerProvider(lockfile, resolutions, owner, nameHash) === null) continue;
    stack.push(owner);
  }
  for (const id of stack.all()) provided.set(id);
  while (stack.length > 0) {
    const id = stack.pop();
    const list = lists[id];
    const from = list.off;
    const end = list.end();
    for (let row = from; row < end; row++) {
      // Hoisting rebinds peers, so following them would make the result depend on when this
      // is called.
      if (!behaviorIsPeer(dependencies[row].behavior) && mark(provided, resolutions[row])) stack.push(resolutions[row]);
    }
  }
  provided.toggleAll();
  return provided.moved();
}

/**
 * Returns the packages that nothing provides a peer dependency on `nameHash` for in at least one
 * place where they're used: the ones that can be reached from the root without passing a provider.
 */
export function packagesReachedWithoutPeerProvider(lockfile: Lockfile, resolutions: Lasting<u32[]>, nameHash: u64): DynamicBitSet {
  const lists = multiArrayListItemsDependencies(lockfile.packages);
  const dependencies = lockfile.buffers.dependencies.all();
  const seen = resultUnwrapOrOom<Pinned<DynamicBitSet>>(DynamicBitSet.initEmpty(lists.length));
  const reached = resultUnwrapOrOom<Pinned<DynamicBitSet>>(DynamicBitSet.initEmpty(lists.length));
  const stack = pinned(new Vec<u32>());
  if (mark(seen, 0)) stack.push(0);
  while (stack.length > 0) {
    const id = stack.pop();
    if (peerProvider(lockfile, resolutions, id, nameHash) !== null) continue;
    reached.set(id);
    const list = lists[id];
    const from = list.off;
    const end = list.end();
    for (let row = from; row < end; row++) {
      if (!behaviorIsPeer(dependencies[row].behavior) && mark(seen, resolutions[row])) stack.push(resolutions[row]);
    }
  }
  return reached.moved();
}

function mark(seen: Pinned<DynamicBitSet>, id: u32): boolean {
  if (seen.isSetAllowOutOfBound(id, true)) return false;
  seen.set(id);
  return true;
}

export function devPackagesFrom(
  lockfile: Lockfile,
  resolutions: Lasting<u32[]>,
  roots: Lasting<u32[]>,
  followWorkspaceEdges: boolean,
  options: Pinned<Options>,
): DynamicBitSet {
  const walk = pinned(Walk.new(lockfile, resolutions, followWorkspaceEdges, options));
  const seen = pinned(walk.emptySeen());
  const importers = pinned(new Vec<u32>());
  for (const root of roots) if (mark(seen, root)) importers.push(root);
  const worklist = pinned(new Vec<u32>());
  while (importers.length > 0) {
    const importer = importers.pop();
    const slice = walk.depSlices[importer];
    const from = slice.off;
    const end = slice.end();
    for (let depId = from; depId < end; depId++) {
      const behavior = walk.deps[depId].behavior;
      const target = walk.resolutions[depId];
      if (behaviorIsWorkspace(behavior)) {
        if (followWorkspaceEdges && mark(seen, target)) importers.push(target);
        continue;
      }
      if (behaviorIsDev(behavior) && walk.follows(behavior)) walk.admit(target, behavior, seen, worklist);
    }
  }
  walk.drain(seen, worklist);
  return seen.moved();
}

class Walk implements Value {
  constructor(
    public depSlices: Lasting<ExternalSlice<Pinned<Dependency>>[]>,
    readonly metas: Lasting<Pinned<Meta>[]>,
    readonly deps: Lasting<Pinned<Dependency>[]>,
    readonly resolutions: Lasting<u32[]>,
    readonly followWorkspaceEdges: boolean,
    readonly followAll: boolean,
    readonly options: Pinned<Options>,
    public leftOut: Pinned<DynamicBitSet> | null,
  ) {}

  static new(lockfile: Lockfile, resolutions: Lasting<u32[]>, followWorkspaceEdges: boolean, options: Pinned<Options>): Walk {
    "use inline";
    return new Walk(
      /* depSlices */ multiArrayListItemsDependencies(lockfile.packages),
      /* metas */ multiArrayListItemsMeta(lockfile.packages),
      /* deps */ lockfile.buffers.dependencies.all(),
      resolutions,
      followWorkspaceEdges,
      /* followAll */ followWorkspaceEdges && options.dev && options.optional && options.peer && options.optionalPeer && options.bundled,
      options,
      /* leftOut */ null,
    );
  }

  emptySeen(this: Pinned<Walk>): DynamicBitSet {
    "use inline";
    return resultUnwrapOrOom<Pinned<DynamicBitSet>>(DynamicBitSet.initEmpty(this.depSlices.length)).moved();
  }

  reach(this: Pinned<Walk>, roots: Lasting<u32[]>): DynamicBitSet {
    const seen = pinned(this.emptySeen());
    const worklist = pinned(new Vec<u32>());
    for (const root of roots) if (mark(seen, root)) worklist.push(root);
    this.drain(seen, worklist);
    return seen.moved();
  }

  follows(this: Pinned<Walk>, behavior: Behavior): boolean {
    "use inline";
    return (
      !(!this.followWorkspaceEdges && behaviorIsWorkspace(behavior)) &&
      !(behaviorIsBundled(behavior) && !this.options.bundled) &&
      this.options.groupEnabled(behavior)
    );
  }

  admit(this: Pinned<Walk>, target: u32, behavior: Behavior, seen: Pinned<DynamicBitSet>, worklist: Pinned<Vec<u32>>): void {
    if (seen.isSetAllowOutOfBound(target, true)) return;
    if ((behavior & BEHAVIOR_OPTIONAL) !== 0 && this.leftOut !== null && this.leftOut.isSet(target)) return;
    const platform = this.options.platform;
    if (platform !== null) {
      const [cpu, os, libc] = platform;
      if (this.metas[target].isDisabled(cpu, os, libcForDependency(libc, behavior))) return;
    }
    seen.set(target);
    worklist.push(target);
  }

  drain(this: Pinned<Walk>, seen: Pinned<DynamicBitSet>, worklist: Pinned<Vec<u32>>): void {
    while (worklist.length > 0) {
      const parent = worklist.pop();
      const slice = this.depSlices[parent];
      const siblings = slice.get(this.deps);
      const from = slice.off;
      const end = slice.end();
      for (let i = from; i < end; i++) {
        const dep = this.deps[i];
        const followed = this.followAll || (this.follows(dep.behavior) && !this.options.omitsOptionalPeer(dep, siblings));
        if (!followed) continue;
        const target = this.resolutions[i];
        this.admit(target, dep.behavior, seen, worklist);
      }
    }
  }
}

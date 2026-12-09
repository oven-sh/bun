"use on demand";
"use among threads";
import { Buf, concat, stripPrefix, stripSuffix } from "../../../rust/buf.ts";
import { type Bytes, cut, endsWithText, isText, kept } from "../../../rust/bytes.ts";
import { Ref, isSomeAnd, orderOf, unreachable } from "../../../rust/core.ts";
import { orderOfOptions } from "../../../rust/formatting.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { ThrownUsize, at2, positionFrom } from "../../../rust/lists.ts";
import { Vec, madeTimes, mappedList, pinned, roomy, searchBy, vecOf } from "../../../rust/vec.ts";
import { ch, letters, u64 } from "dough";
import { crash, resultUnwrapOrOom } from "../../bun-core/global.ts";
import { replaceOwned, withoutTrailingSlash } from "../../bun-core/index.ts";
import { Destination, errGeneric, printTintedTo } from "../../bun-core/output.ts";
import { containsChar, hasPrefix, immutableLastIndexOfChar, splitOnceChar } from "../../bun-core/string/immutable.ts";
import { MAX_PATH_BYTES } from "../../bun-core/util.ts";
import { DynamicBitSet } from "../../collections/bit-set.ts";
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
import { Prepared } from "../../glob/index.ts";
import { match } from "../../glob/matcher.ts";
import { BEHAVIOR_WORKSPACE } from "../../install-types/resolver-hooks.ts";
import type { Lockfile } from "../lockfile.ts";
import {
  multiArrayListItemsDependencies,
  multiArrayListItemsName,
  multiArrayListItemsNameHash,
  multiArrayListItemsResolution,
  multiArrayListItemsResolutions,
} from "../lockfile/package.ts";
import { TAG_Root, TAG_Workspace } from "../resolution.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { VecDeque } from "../../model/alloc/collections/vec-deque.ts";
import { flush } from "../../model/core/output.ts";
import { withoutTrailingSep } from "../../paths/index.ts";
import { GenericPath } from "../../paths/path.ts";
import { fromPortable, toPortable } from "../../paths/portable.ts";
import { FileSystem } from "../../resolver/index.ts";
import { stringSlice } from "../../semver/index.ts";
import { convertedSpelling } from "../../sys/index.ts";

export class Candidate implements Value {
  constructor(
    readonly name: Bytes,
    readonly absPosixDir: Bytes,
    readonly isRoot: boolean,
  ) {}
}

export const enum RootSelection {
  Implicit,
  ExplicitOnly,
}

class Selection implements Value {
  constructor(
    readonly selected: Pinned<DynamicBitSet>,
    readonly unmatchedPatterns: Pinned<Vec<usize>>,
  ) {}
}

class LockfileSelection implements Value {
  constructor(
    readonly ids: Pinned<Vec<u32>>,
    readonly unmatchedPatterns: Pinned<Vec<usize>>,
  ) {}
}

/** Importers a filtered add/remove/update selected; None is the root. Only their dependencies get linked. */
export class LinkTargets implements Value {
  constructor(readonly importers: Lasting<(u64 | null)[]>) {}

  packageIds(lockfile: Lockfile): Vec<u32> {
    const tags = multiArrayListItemsResolution(lockfile.packages);
    const nameHashes = multiArrayListItemsNameHash(lockfile.packages);
    const end = tags.length;
    const all = pinned(new Vec<u32>());
    for (let item = 0; item < end; item++) {
      const tag = tags[item].tag;
      if (tag === TAG_Root) {
        if (searchBy(this.importers, x => orderOfOptions(x, null, (x, y) => orderOf(x, y))) instanceof ThrownUsize) continue;
      } else if (tag === TAG_Workspace) {
        const key = nameHashes[item];
        if (searchBy(this.importers, x => orderOfOptions(x, key, (x, y) => orderOf(x, y))) instanceof ThrownUsize) continue;
      } else {
        continue;
      }
      all.push(item >>> 0);
    }
    return all.moved();
  }
}

export class WorkspaceGraph implements Value {
  constructor(
    readonly dependencies: Pinned<Vec<Pinned<Vec<u32>>>>,
    readonly dependents: Pinned<Vec<Pinned<Vec<u32>>>>,
  ) {}

  static fromEdges(candidateCount: usize, edges: Pinned<Vec<[u32, u32]>>): WorkspaceGraph {
    const each = pinned(new Vec<u32>());
    const each2 = pinned(new Vec<u32>());
    const graph = new WorkspaceGraph(
      vecOf(madeTimes(candidateCount, () => each.clone())),
      vecOf(madeTimes(candidateCount, () => each2.clone())),
    );
    const all = edges.all();
    for (const [from, to] of all) {
      graph.dependencies.room[from].push(to);
      graph.dependents.room[to].push(from);
    }
    return graph;
  }

  static fromLockfile(lockfile: Lockfile, candidateNameHashes: Lasting<(u64 | null)[]>): WorkspaceGraph {
    const n = candidateNameHashes.length;
    const position = positionFrom(0, candidateNameHashes.length, i => candidateNameHashes[i] === null);
    const rootCandidate = position !== null ? position >>> 0 : null;
    const byHash = pinned(HashMap.withCapacity<u64, AutoHashContext, typeof OfAutoHashContext22>(n, OfAutoHashContext22));
    for (let i = 0; i < candidateNameHashes.length; i++) {
      const hash = candidateNameHashes[i];
      if (hash !== null) byHash.insert_2(hash, i >>> 0, autoHashContextCtxEql_U64);
    }
    const pkgResolutions = multiArrayListItemsResolution(lockfile.packages);
    const nameHashes = multiArrayListItemsNameHash(lockfile.packages);
    const resLists = multiArrayListItemsResolutions(lockfile.packages);
    const depLists = multiArrayListItemsDependencies(lockfile.packages);
    const resolutions = lockfile.buffers.resolutions.all();
    const dependencies = lockfile.buffers.dependencies.all();
    const count = Math.min(pkgResolutions.length, nameHashes.length);
    const candidateOf = pinned(new Vec<u32>());
    candidateOf.reserve(count);
    for (let i = 0; i < count; i++) {
      const res = pkgResolutions[i];
      const nameHash = nameHashes[i];
      const x =
        (res.tag as u8) === TAG_Root
          ? (rootCandidate ?? 0xffffffff)
          : (res.tag as u8) === TAG_Workspace
            ? (byHash.get(nameHash, autoHashContextCtxHash_U64, autoHashContextCtxEql_U64) ?? 0xffffffff)
            : 0xffffffff;
      candidateOf.push(x);
    }
    const each = pinned(new Vec<u32>());
    const each2 = pinned(new Vec<u32>());
    const graph = new WorkspaceGraph(vecOf(madeTimes(n, () => each.clone())), vecOf(madeTimes(n, () => each2.clone())));
    const all = candidateOf.all();
    for (let pkgId = 0; pkgId < all.length; pkgId++) {
      const from = all[pkgId];
      if (from === 0xffffffff) continue;
      const deps = depLists[pkgId].get(dependencies);
      const resListsAll = resLists[pkgId].get<u32>(resolutions);
      const count = Math.min(deps.length, resListsAll.length);
      for (let i = 0; i < count; i++) {
        const dep = deps[i];
        const depPkg = resListsAll[i];
        // The root's `workspaces` entries are not dependencies on the workspaces.
        if (dep.behavior === BEHAVIOR_WORKSPACE) continue;
        if (depPkg >= candidateOf.length) continue;
        const to = candidateOf.room[depPkg];
        if (to === 0xffffffff || to === from) continue;
        graph.dependencies.room[from].push(to);
        graph.dependents.room[to].push(from);
      }
    }
    return graph;
  }

  /** Candidate indices, each after those it depends on. A cycle is broken at one of its members. */
  dependencyOrder(): Vec<u32> {
    const n = this.dependencies.length;
    const all = this.dependencies.all();
    const remaining = pinned(new Vec<usize>());
    remaining.reserve(all.length);
    for (const item of all) remaining.push(item.length);
    const order = pinned(roomy<u32>(n));
    const queued = pinned(bitset(n));
    const queue = pinned(VecDeque.default<u32>());
    for (let i = 0; i < n; i++) {
      if (remaining.room[i] === 0) {
        queued.set(i);
        queue.all.push(i);
      }
    }
    for (;;) {
      for (let u: u32 | null = queue.popFront(); u !== null; u = queue.popFront()) {
        order.push(u);
        for (const v of this.dependents.room[u].all()) {
          if (queued.isSet(v)) continue;
          remaining.room[v]--;
          if (remaining.room[v] === 0) {
            queued.set(v);
            queue.all.push(v);
          }
        }
      }
      if (order.length === n) return order.moved();
      // The sort is stuck on a cycle. Follow unmet dependencies until one repeats, which
      // means that candidate is on the cycle.
      const onWalk = pinned(bitset(n));
      const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, n]);
      const from = ref.value[0];
      const end = ref.value[1];
      let found: usize | null = null;
      for (let item = from; item < end; item++) {
        if (!queued.isSet(item)) {
          found = item;
          break;
        }
      }
      let cur: usize = found!;
      while (!onWalk.isSet(cur)) {
        onWalk.set(cur);
        cur = (this.dependencies.room[cur].all().find(item => !queued.isSet(item)) ?? null)!;
      }
      queued.set(cur);
      queue.all.push(cur >>> 0);
    }
  }

  static fromDependencyNames(names: Lasting<Bytes[]>, dependencyNames: (a: usize) => Lasting<Bytes[]>): WorkspaceGraph {
    const n = names.length;
    const byName = pinned(HashMap.withCapacity<Bytes, AutoHashContext, typeof OfAutoHashContext25>(n, OfAutoHashContext25));
    for (let i = 0; i < names.length; i++) {
      const name = names[i];
      if (name.length !== 0 && !byName.containsKey(name, autoHashContextCtxHash_U8s_2))
        byName.insert_2(name, i >>> 0, autoHashContextCtxEql_U8s);
    }
    const each = pinned(new Vec<u32>());
    const each2 = pinned(new Vec<u32>());
    const graph = new WorkspaceGraph(vecOf(madeTimes(n, () => each.clone())), vecOf(madeTimes(n, () => each2.clone())));
    for (let from = 0; from < n; from++) {
      for (const dep of dependencyNames(from)) {
        const to = byName.get(dep, autoHashContextCtxHash_U8s_2, autoHashContextCtxEql_U8s_2);
        if (to === null) continue;
        if (to === from) continue;
        graph.dependencies.room[from].push(to);
        graph.dependents.room[to].push(from);
      }
    }
    return graph;
  }
}

const enum BaseKind {
  All,
  Name,
  Path,
  Subtree,
}
type Base =
  | { readonly kind: BaseKind.All }
  | { readonly kind: BaseKind.Name; readonly value: Prepared<Bytes> }
  | { readonly kind: BaseKind.Path; readonly value: [Prepared<Bytes>, Prepared<Bytes>] }
  | { readonly kind: BaseKind.Subtree; readonly value: [Prepared<Bytes>, Prepared<Bytes>] };

class Selector implements Value {
  constructor(
    public negated: boolean,
    readonly dependencies: boolean,
    readonly dependents: boolean,
    readonly excludeSelf: boolean,
    readonly base: Base,
  ) {}
}

function stripNegations(raw: Bytes): [Bytes, boolean] {
  "use inline";
  let remain = raw;
  let negated: boolean = false;
  for (;;) {
    const rest = stripPrefix(remain, "!");
    if (rest === null) break;
    negated = !negated;
    remain = rest;
  }
  return [remain, negated];
}

/** `packages\*` is `packages/*`, as in npm. In an entry that separates with `/` or escapes a bracket, `\` is an escape. */
export function workspacesEntry(written: Bytes): Cow<Bytes, Pinned<Buf>> {
  const path = stripNegations(written)[0];
  let rest: Bytes = stripPrefix(path, "./") ?? path;
  if (containsChar(rest, ch("/")) || !containsChar(rest, ch("\\")) || (rest.length === 1 && rest[0] === ch("\\")) || isText(rest, ".\\")) {
    return { kind: CowKind.Borrowed, value: written };
  }
  for (;;) {
    const parts = splitOnceChar(rest, ch("\\"));
    if (parts === null) break;
    const after = parts[1];
    if (
      after.length >= 1 &&
      (after[0] === ch("[") ||
        after[0] === ch("]") ||
        after[0] === ch("{") ||
        after[0] === ch("}") ||
        after[0] === ch(")") ||
        after[0] === ch("!") ||
        after[0] === ch("?") ||
        after[0] === ch(",") ||
        after[0] === ch("|") ||
        after[0] === ch(" ") ||
        after[0] === ch("\\"))
    ) {
      return { kind: CowKind.Borrowed, value: written };
    }
    rest = after;
  }
  const negations = cut(written, 0, written.length - path.length);
  return { kind: CowKind.Owned, value: pinned(concat(negations, cowDeref_U8s(toPortable(cowDeref_U8s(fromPortable(path)))))) };
}

/**
 * Returns true if `entry` is negated. It's then stored in the form of a matched directory, and
 * isn't walked.
 */
export function negatedWorkspacesTake(self: Pinned<Vec<Bytes>>, entry: Bytes): boolean {
  const [glob, negated] = stripNegations(entry);
  if (negated) {
    // `!a\.b` can mean `a/.b` or `a.b`, so it excludes both.
    const entry = workspacesEntry(glob);
    if (entry.kind === CowKind.Owned) {
      const converted = entry.value;
      negatedWorkspacesPush(self, converted.bytes());
    }
    negatedWorkspacesPush(self, cowDeref_U8s(toPortable(glob)));
  }
  return negated;
}

function negatedWorkspacesPush(self: Pinned<Vec<Bytes>>, glob: Bytes): void {
  for (;;) {
    const rest = stripPrefix(glob, "./");
    if (rest === null) break;
    glob = rest;
  }
  self.push(kept(withoutTrailingSlash(glob)));
}

/**
 * Only call this for a `dir` that a glob entry matched. A workspace that's listed by its exact
 * path is never excluded.
 */
export function negatedWorkspacesExcludes(self: Pinned<Vec<Bytes>>, dir: Bytes): boolean {
  // `dir/**` also removes `dir` itself, as in npm.
  return self
    .all()
    .some(item => match(item, dir).matches || isSomeAnd(stripSuffix(item, "/**"), stripSuffix2 => match(stripSuffix2, dir).matches));
}

export function absPosixDir(base: Bytes, path: Bytes): Bytes {
  const self = pinned(GenericPath.resolve([base, path]).intoPortable());
  return kept(withoutTrailingSep(self.asSlice()));
}

/** Whether every `\` stands before what a glob would not take for a letter. */
function onlyEscapes(glob: Bytes): boolean {
  for (;;) {
    const parts = splitOnceChar(glob, ch("\\"));
    if (parts === null) break;
    const rest = parts[1];
    if (!(
      rest.length >= 1 &&
      (rest[0] === ch("*") ||
        rest[0] === ch("?") ||
        rest[0] === ch("[") ||
        rest[0] === ch("]") ||
        rest[0] === ch("{") ||
        rest[0] === ch("}") ||
        rest[0] === ch("!") ||
        rest[0] === ch(",") ||
        rest[0] === ch("\\"))
    ))
      return false;
    const rest2 = cut(rest, 1);
    glob = rest2;
  }
  return true;
}

/** Accepted shapes: `!`* then `...`/`...^` prefix and/or `...`/`^...` suffix around `*`, `{dir}`, `./path` or a name glob. */
function parse(raw: Bytes, originalCwd: Bytes): Selector {
  const negations = stripNegations(raw);
  let remain = negations[0];
  const negated = negations[1];
  let dependencies: boolean = false;
  let dependents: boolean = false;
  let excludeSelf: boolean = false;
  const rest = stripPrefix(remain, "...");
  if (rest !== null) {
    dependents = true;
    remain = rest;
    const rest2 = stripPrefix(remain, "^");
    if (rest2 !== null) {
      excludeSelf = true;
      remain = rest2;
    }
  }
  const rest2 = stripSuffix(remain, "...");
  if (rest2 !== null) {
    dependencies = true;
    remain = rest2;
    const rest = stripSuffix(remain, "^");
    if (rest !== null) {
      excludeSelf = true;
      remain = rest;
    }
  }
  if ((dependencies || dependents) && remain.length === 0) {
    errGeneric('--filter "{}" is missing a workspace name or path', [asUtf8(raw)]);
    crash();
  }
  let base: Base;
  if (isText(remain, "*") || isText(remain, "**")) {
    base = { kind: BaseKind.All };
  } else if (remain.length >= 2 && remain[0] === ch("{") && remain[remain.length - 1] === ch("}")) {
    const part = cut(remain, 1, remain.length - 1);
    // A glob reads `\` as an escape.
    const base2 = pinned(replaceOwned(cowDeref_U8s(toPortable(originalCwd)), letters("\\"), letters("\\\\")));
    const path = cowDeref_U8s(convertedSpelling(part, fromPortable));
    const converted = pinned(replaceOwned(cowDeref_U8s(toPortable(path)), letters("\\"), letters("\\\\")));
    const escaped = onlyEscapes(part) ? part : converted.bytes();
    const convertedPart = converted.bytes();
    const joined = absPosixDir(base2.bytes(), convertedPart);
    if (joined.length >= MAX_PATH_BYTES) {
      errGeneric('--filter "{}" path is too long', [asUtf8(raw)]);
      crash();
    }
    const x = Prepared.new(joined);
    const joined2 = absPosixDir(base2.bytes(), escaped);
    if (joined2.length >= MAX_PATH_BYTES) {
      errGeneric('--filter "{}" path is too long', [asUtf8(raw)]);
      crash();
    }
    base = { kind: BaseKind.Subtree, value: [x, Prepared.new(joined2)] };
  } else if (remain.length > 0 && remain[0] === ch(".")) {
    const base2 = pinned(replaceOwned(cowDeref_U8s(toPortable(originalCwd)), letters("\\"), letters("\\\\")));
    const path = cowDeref_U8s(convertedSpelling(remain, fromPortable));
    const converted = pinned(replaceOwned(cowDeref_U8s(toPortable(path)), letters("\\"), letters("\\\\")));
    const escaped = onlyEscapes(remain) ? remain : converted.bytes();
    const convertedPart = converted.bytes();
    const joined = absPosixDir(base2.bytes(), convertedPart);
    if (joined.length >= MAX_PATH_BYTES) {
      errGeneric('--filter "{}" path is too long', [asUtf8(raw)]);
      crash();
    }
    const x = Prepared.new(joined);
    const joined2 = absPosixDir(base2.bytes(), escaped);
    if (joined2.length >= MAX_PATH_BYTES) {
      errGeneric('--filter "{}" path is too long', [asUtf8(raw)]);
      crash();
    }
    base = { kind: BaseKind.Path, value: [x, Prepared.new(joined2)] };
  } else {
    base = { kind: BaseKind.Name, value: Prepared.new(kept(remain)) };
  }
  return new Selector(negated, dependencies, dependents, excludeSelf, base);
}

function baseMatches(base: Base, spelling: usize, c: Candidate, explicitRootOnly: boolean): boolean {
  switch (base.kind) {
    case BaseKind.All:
      // A package.json without a name (bun run --filter's walk) is only selectable by path.
      if (c.isRoot) return !explicitRootOnly;
      return c.name.length !== 0;
    case BaseKind.Name:
      return base.value.match(c.name).matches;
    case BaseKind.Path: {
      const globs = base.value;
      return at2(globs, spelling).match(c.absPosixDir).matches;
    }
    case BaseKind.Subtree: {
      const globs = base.value;
      let dir = c.absPosixDir;
      for (;;) {
        if (at2(globs, spelling).match(dir).matches) return true;
        const i = immutableLastIndexOfChar(dir, ch("/"));
        if (i !== null && i > 0) dir = cut(dir, 0, i);
        else return false;
      }
      break;
    }
  }
  unreachable();
}

function bitset(n: usize): DynamicBitSet {
  "use inline";
  return resultUnwrapOrOom<Pinned<DynamicBitSet>>(DynamicBitSet.initEmpty(n)).moved();
}

/** `unreachable` is the root under `RootSelection.ExplicitOnly`: edges never select it, but it still seeds the walk when named. */
function walk(graph: WorkspaceGraph, sel: Pinned<Selector>, base: Pinned<DynamicBitSet>, unreachable: usize | null): DynamicBitSet {
  const n = base.bitLength;
  const reached = pinned(bitset(n));
  const visited = pinned(bitset(n));
  const queue = pinned(VecDeque.default<u32>());
  const all: Lasting<(Pinned<Vec<Pinned<Vec<u32>>>> | null)[]> = [
    sel.dependencies ? graph.dependencies : null,
    sel.dependents ? graph.dependents : null,
  ];
  for (const adjacency of all) {
    if (adjacency === null) continue;
    visited.copyFrom(base);
    if (unreachable !== null) visited.set(unreachable);
    const seeds = pinned(base.iterator());
    for (let i: usize | null = seeds.next(); i !== null; i = seeds.next()) queue.all.push(i >>> 0);
    for (let u: u32 | null = queue.popFront(); u !== null; u = queue.popFront()) {
      for (const v of adjacency.room[u].all()) {
        if (!visited.isSet(v)) {
          visited.set(v);
          queue.all.push(v);
        }
      }
    }
    reached.setUnion(visited);
  }
  if (sel.excludeSelf) reached.setExclude(base);
  else reached.setUnion(base);
  if (unreachable !== null && !base.isSet(unreachable)) reached.unset(unreachable);
  return reached.moved();
}

export function firstRelational(patterns: Lasting<Bytes[]>): Bytes | null {
  const found =
    patterns.find(item => {
      const trimmed = stripNegations(item)[0];
      return hasPrefix(trimmed, letters("...")) || endsWithText(trimmed, "...");
    }) ?? null;
  return found;
}

export function select(
  patterns: Lasting<Bytes[]>,
  originalCwd: Bytes,
  candidates: Lasting<Candidate[]>,
  graph: WorkspaceGraph | null,
  root: RootSelection,
): Selection {
  const n = candidates.length;
  const explicitRootOnly = root === RootSelection.ExplicitOnly && n > 1;
  const rootIndex = explicitRootOnly ? positionFrom(0, candidates.length, i => candidates[i].isRoot) : null;
  const include = pinned(bitset(n));
  const exclude = pinned(bitset(n));
  let anyPositive: boolean = false;
  const unmatchedPatterns = pinned(new Vec<usize>());
  for (let index = 0; index < patterns.length; index++) {
    const raw = patterns[index];
    const sel = pinned(parse(raw, originalCwd));
    let set: Pinned<DynamicBitSet> = bitset(n);
    for (let spelling = 0; spelling < 2; spelling++) {
      for (let i = 0; i < candidates.length; i++) {
        const c = candidates[i];
        if (baseMatches(sel.base, spelling, c, explicitRootOnly)) set.set(i);
      }
      if (set.count() > 0) break;
    }
    if ((sel.dependencies || sel.dependents) && graph !== null) set = walk(graph, sel, set, rootIndex);
    if (sel.negated) {
      exclude.setUnion(set);
    } else {
      anyPositive = true;
      if (set.count() === 0) unmatchedPatterns.push(index);
      include.setUnion(set);
    }
  }
  if (!anyPositive) {
    for (let i = 0; i < candidates.length; i++) {
      const c = candidates[i];
      if (baseMatches({ kind: BaseKind.All }, 0, c, explicitRootOnly)) include.set(i);
    }
  }
  include.setExclude(exclude);
  return new Selection(include, unmatchedPatterns);
}

export function selectLockfileWorkspaces(
  lockfile: Lockfile,
  patterns: Lasting<Bytes[]>,
  originalCwd: Bytes,
  root: RootSelection,
): LockfileSelection {
  const pkgResolutions = multiArrayListItemsResolution(lockfile.packages);
  const ids = pinned(new Vec<u32>());
  for (let item = 0; item < pkgResolutions.length; item++) {
    const res = pkgResolutions[item];
    if (!(res.tag === TAG_Root || res.tag === TAG_Workspace)) continue;
    ids.push(item >>> 0);
  }
  if (patterns.length === 0) return new LockfileSelection(ids, new Vec<usize>());
  const pkgNames = multiArrayListItemsName(lockfile.packages);
  const nameHashes = multiArrayListItemsNameHash(lockfile.packages);
  const stringBuf = lockfile.buffers.stringBytes.bytes();
  const topLevelDir = FileSystem.get().topLevelDir();
  const all = ids.all();
  const dirs = pinned(new Vec<Bytes>());
  dirs.reserve(all.length);
  for (const item of all) {
    const res = pkgResolutions[item];
    const rel = res.tag === TAG_Workspace ? stringSlice(res.workspace(), stringBuf) : letters(".");
    dirs.push(absPosixDir(topLevelDir, rel));
  }
  const idsAll = ids.all();
  const bytess = dirs.all();
  const count = Math.min(idsAll.length, bytess.length);
  const candidates = pinned(new Vec<Candidate>());
  candidates.reserve(count);
  for (let i = 0; i < count; i++) {
    const pkgId = idsAll[i];
    candidates.push(new Candidate(stringSlice(pkgNames[pkgId], stringBuf), bytess[i], pkgResolutions[pkgId].tag === TAG_Root));
  }
  const relational = firstRelational(patterns);
  let graph: WorkspaceGraph | null;
  if (relational !== null) {
    const candidates2 = candidates.all();
    const all = ids.all();
    const count = Math.min(candidates2.length, all.length);
    const hashes = pinned(new Vec<u64 | null>());
    hashes.reserve(count);
    for (let i = 0; i < count; i++) {
      const c = candidates2[i];
      const pkgId = all[i];
      hashes.push(!c.isRoot ? nameHashes[pkgId] : null);
    }
    graph = WorkspaceGraph.fromLockfile(lockfile, hashes.all());
  } else {
    graph = null;
  }
  const patternsSelect = select(patterns, originalCwd, candidates.all(), graph, root);
  const { selected, unmatchedPatterns } = patternsSelect;
  const all2 = ids.all();
  const ids2 = pinned(new Vec<u32>());
  for (let item = 0; item < all2.length; item++) {
    const item2 = all2[item];
    if (!selected.isSet(item)) continue;
    ids2.push(item2);
  }
  return new LockfileSelection(ids2, unmatchedPatterns);
}

export function quotePatterns(patterns: Lasting<Bytes[]>): Buf {
  const out = pinned(new Buf());
  for (let i = 0; i < patterns.length; i++) {
    const pattern = patterns[i];
    if (i > 0) out.addShort(0x202cn, 2);
    out.push(ch('"'));
    out.add(pattern);
    out.push(ch('"'));
  }
  return out.moved();
}

/** `No workspace packages matched the filter "a"` / `... the filters "a", "b"`; the one sentence every --filter command prints. */
export function unmatchedMessage(patterns: Lasting<Bytes[]>): Buf {
  const out =
    patterns.length === 1
      ? pinned(Buf.ofText("No workspace packages matched the filter "))
      : pinned(Buf.ofText("No workspace packages matched the filters "));
  out.add(quotePatterns(patterns).bytes());
  return out.moved();
}

export function warnUnmatched(patterns: Lasting<Bytes[]>, unmatchedPatterns: Lasting<usize[]>): void {
  if (unmatchedPatterns.length === 0) return;
  const unmatched = mappedList<usize, Bytes>(unmatchedPatterns, item => patterns[item]);
  const p = unmatchedMessage(unmatched.all()).bytes();
  printTintedTo(Destination.Stderr, c => `${c.yellow}warn${c.r}${c.d}:${c.r} ${asUtf8(p)}\n`);
  flush();
}

/** The nothing-selected case: `error: No workspace packages matched the filter(s) ...`, exit 1. */
export function errorUnmatched(patterns: Lasting<Bytes[]>): never {
  flush();
  errGeneric("{}", [asUtf8(unmatchedMessage(patterns).bytes())]);
  crash();
}

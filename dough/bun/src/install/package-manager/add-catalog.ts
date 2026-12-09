"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isSame, kept, startsWithText } from "../../../rust/bytes.ts";
import { Ref, unreachable } from "../../../rust/core.ts";
import { Formatter, formatted } from "../../../rust/formatting.ts";
import { addAsUtf8, asUtf8 } from "../../../rust/highway.ts";
import { anyFrom, positionFrom } from "../../../rust/lists.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, filled, pinned, vecOf } from "../../../rust/vec.ts";
import { ch, letters, subarray, swap, u64 } from "dough";
import { EObject, EString } from "../../ast/e.ts";
import { type Data, DataKind, Expr, dataEObject, dataEObjectMut, dataEString } from "../../ast/expr.ts";
import type { Property } from "../../ast/g.ts";
import { LOC_EMPTY } from "../../ast/index.ts";
import { storeRefAsPtr } from "../../ast/nodes.ts";
import { trim } from "../../bun-alloc/index.ts";
import { escapeControlCharsFmt_RedactedBStr, forTerminal } from "../../bun-core/fmt.ts";
import { crash } from "../../bun-core/global.ts";
import { Destination, errGeneric, printTintedTo } from "../../bun-core/output.ts";
import { WHITESPACE_CHARS } from "../../bun-core/string/immutable.ts";
import { vecLenU32, vecSlice, vecSliceMut } from "../../collections/vec-ext.ts";
import {
  DEPENDENCY_GROUP_FOUR,
  type DependencyGroup,
  DependencyVersionTag,
  DependencyVersionValueKind,
  INVALID_PACKAGE_ID,
} from "../../install-types/resolver-hooks.ts";
import { dependencyIsRemoteTarball, dependencyVersionTagInfer, trimLiteral } from "../dependency.ts";
import type { ThrownInstallErrorError } from "../error.ts";
import type { Lockfile } from "../lockfile.ts";
import { CatalogMap } from "../lockfile/catalog-map.ts";
import {
  multiArrayListItemsDependencies,
  multiArrayListItemsName,
  multiArrayListItemsNameHash,
  multiArrayListItemsResolution,
} from "../lockfile/package.ts";
import type { Entry } from "../lockfile/package/workspace-map.ts";
import { Subcommand, logMut } from "../package-manager.ts";
import {
  type WorkspaceMembers,
  WorkspaceTarget,
  fetchEntryRoot,
  loadWorkspaceMembers,
  localRelativePath,
  workspacePackageJsonPath,
} from "./add-remove-with-filter.ts";
import { type EditOptions, edit, stringPair } from "./package-jsoneditor.ts";
import { LogLevel, enableExactVersions } from "./package-manager-options.ts";
import type { PackageManager } from "./process-dependency-list.ts";
import { packageJsonEntryOrCrash, saveEntry } from "./update-package-jsonand-install.ts";
import type { UpdateRequest } from "./update-request.ts";
import { TAG_Npm, TAG_Root, TAG_Workspace } from "../resolution.ts";
import { allocSliceCopy2 } from "../../model/alloc/mimalloc-arena.ts";
import { flush } from "../../model/core/output.ts";
import { type SemverStringString, SlicedString, builderStringHash, stringSlice } from "../../semver/index.ts";
import { parse } from "../../semver/semver-query.ts";

export class State implements Value {
  constructor(
    public enabled: boolean,
    readonly autoUse: Inline<Pinned<Vec<u64>>>,
    readonly adds: Inline<Pinned<Records<Add>>>,
    /** (name, text) of every entry the flag's catalog had before this command; filled by prepare() in --catalog mode. */
    readonly rootEntries: Inline<Pinned<Vec<[Bytes, Bytes]>>>,
    readonly members: Inline<Pinned<Vec<WorkspaceTarget>>>,
  ) {}

  become(this: Pinned<State>, other: State): void {
    this.enabled = other.enabled;
    this.autoUse.become(other.autoUse);
    this.adds.become(other.adds);
    this.rootEntries.become(other.rootEntries);
    this.members.become(other.members);
  }

  static default(): State {
    "use inline";
    return new State(
      /* enabled */ false,
      /* autoUse */ new Vec<u64>(),
      new Records<Add>(),
      /* rootEntries */ new Vec<[Bytes, Bytes]>(),
      /* members */ new Vec<WorkspaceTarget>(),
    );
  }
}

export class Add implements Value {
  constructor(
    public name: Bytes,
    public nameHash: u64,
    public group: Bytes,
    public candidate: Candidate,
    public outcome: Outcome,
    /** Labels of the targets that received this add; left out of the "also used by" list when an entry is replaced. */
    readonly targets: Inline<Pinned<Vec<Bytes>>>,
  ) {}

  moved(): Add {
    return new Add(this.name, this.nameHash, this.group, this.candidate, this.outcome, this.targets.moved());
  }

  become(this: Pinned<Add>, other: Add): void {
    this.name = other.name;
    this.nameHash = other.nameHash;
    this.group = other.group;
    this.candidate = other.candidate;
    this.outcome = other.outcome;
    this.targets.become(other.targets);
  }
}

const enum CandidateKind {
  Explicit,
  Existing,
  Resolved,
  Latest,
}
type Candidate =
  | { readonly kind: CandidateKind.Explicit; readonly value: Bytes }
  | { readonly kind: CandidateKind.Existing; readonly value: Bytes }
  | { readonly kind: CandidateKind.Resolved; readonly value: Bytes }
  | { readonly kind: CandidateKind.Latest };

function candidateLiteral(self: Candidate): Bytes {
  "use inline";
  if (self.kind === CandidateKind.Explicit || self.kind === CandidateKind.Existing || self.kind === CandidateKind.Resolved) {
    return self.value;
  }
  return letters("latest");
}

const enum OutcomeKind {
  Pending,
  Reused,
  Seeded,
  Moved,
}
type Outcome =
  | { readonly kind: OutcomeKind.Pending }
  | { readonly kind: OutcomeKind.Reused }
  | { readonly kind: OutcomeKind.Seeded }
  | { readonly kind: OutcomeKind.Moved; readonly entry: Bytes };

const enum Decision {
  Convert,
  Keep,
}

function rootEntry(rootEntries: Lasting<[Bytes, Bytes][]>, name: Bytes): Bytes | null {
  const found =
    rootEntries.find(([entryName]) => {
      return isSame(entryName, name);
    }) ?? null;
  const bytes = found !== null ? found[1] : null;
  return bytes;
}

function targetLabel(packageJson: Expr): Bytes {
  const packageJsonLetters = packageJson.get(letters("name"));
  const x = packageJsonLetters !== null ? dataEString(packageJsonLetters.data) : null;
  const bytes = x !== null ? storeRefAsPtr<Pinned<EString>>(x)!.data : null;
  return kept(bytes !== null && bytes.length !== 0 ? bytes : letters("package.json"));
}

function noteFollows(quiet: boolean, name: Bytes, target: Bytes, entry: Bytes, declared: Bytes): void {
  if (quiet) return;
  const p = forTerminal(entry);
  const p2 = forTerminal(declared);
  printTintedTo(
    Destination.Stderr,
    c =>
      `${c.blue}note${c.r}${c.d}:${c.r} ${asUtf8(name)} in ${asUtf8(target)} now follows the catalog entry "${formatted(f => escapeControlCharsFmt_RedactedBStr(p, f))}" instead of "${formatted(f => escapeControlCharsFmt_RedactedBStr(p2, f))}"\n`,
  );
  flush();
}

function noteKeeps(quiet: boolean, name: Bytes, target: Bytes, declared: Bytes, entry: Bytes): void {
  if (quiet) return;
  const p = forTerminal(declared);
  const p2 = forTerminal(entry);
  printTintedTo(
    Destination.Stderr,
    c =>
      `${c.blue}note${c.r}${c.d}:${c.r} ${asUtf8(name)} in ${asUtf8(target)} keeps "${formatted(f => escapeControlCharsFmt_RedactedBStr(p, f))}" because the catalog entry is "${formatted(f => escapeControlCharsFmt_RedactedBStr(p2, f))}"\n`,
  );
  flush();
}

function noteReplaced(name: Bytes, from: Bytes, to: Bytes, alsoUsedBy: Lasting<Bytes[]>): void {
  const suffix = pinned(new Buf());
  for (let i = 0; i < alsoUsedBy.length; i++) {
    const user = alsoUsedBy[i];
    suffix.add(i === 0 ? letters(" (also used by ") : letters(", "));
    suffix.add(user);
  }
  if (alsoUsedBy.length !== 0) suffix.push(ch(")"));
  const p = forTerminal(from);
  const p2 = forTerminal(to);
  const suffixP = suffix.bytes();
  printTintedTo(
    Destination.Stderr,
    c =>
      `${c.blue}note${c.r}${c.d}:${c.r} catalog entry ${asUtf8(name)} changed from "${formatted(f => escapeControlCharsFmt_RedactedBStr(p, f))}" to "${formatted(f => escapeControlCharsFmt_RedactedBStr(p2, f))}"${asUtf8(suffixP)}\n`,
  );
  flush();
}

function refuseDeclared(literal: Bytes, target: Bytes, name: Bytes, flag: Bytes): never {
  const flagSpelling = pinned(Buf.ofText("--catalog"));
  if (flag.length !== 0) {
    flagSpelling.push(ch("="));
    flagSpelling.add(flag);
  }
  flush();
  errGeneric('--catalog cannot add "{s}": {s} already declares {s}\n  bun add {s}@{s} {s}', [
    formatted(f => escapeControlCharsFmt_RedactedBStr(forTerminal(literal), f)),
    asUtf8(target),
    asUtf8(name),
    asUtf8(name),
    formatted(f => escapeControlCharsFmt_RedactedBStr(forTerminal(literal), f)),
    asUtf8(flagSpelling.bytes()),
  ]);
  crash();
}

function estring(bytes: Bytes): Expr {
  "use inline";
  return Expr.allocate(pinned(EString.init(allocSliceCopy2(bytes))), LOC_EMPTY);
}

function referenceLiteral(name: Bytes): Bytes {
  if (name.length === 0) return letters("catalog:");
  const literal = pinned(new Buf(8 + name.length));
  literal.addShort(0x3a676f6c61746163n, 8);
  literal.add(name);
  return allocSliceCopy2(literal.bytes());
}

function setProperty(object: Expr, key: Bytes, value: Expr): void {
  const ref = new Ref<Data>(object.data);
  const result = dataEObjectMut(ref);
  object = object.withData(ref.value);
  const obj = result!;
  const q = obj.asProperty(key);
  if (q !== null) {
    vecSliceMut(obj.properties)[q.i].value = value;
    return;
  }
  obj.appendProperty(estring(key), value);
}

function objectProperty(container: Expr, key: Bytes, create: true | null): Expr | null {
  const ref = new Ref<Data>(container.data);
  const obj = dataEObjectMut(ref);
  container = container.withData(ref.value);
  if (obj === null) return null;
  const existing = obj.asProperty(key);
  if (existing !== null && existing.expr.data.kind === DataKind.EObject) return existing.expr;
  if (create === null) return null;
  const created = Expr.allocate(EObject.default2(), LOC_EMPTY);
  if (existing !== null) vecSliceMut(obj.properties)[existing.i].value = created;
  else obj.appendProperty(estring(key), created);
  return created;
}

function hasCatalogs(expr: Expr): boolean {
  return expr.get(letters("catalog")) !== null || expr.get(letters("catalogs")) !== null;
}

function rootDefinesCatalogs(root: Expr): boolean {
  "use inline";
  const workspaces = root.get(letters("workspaces"));
  if (workspaces === null) return false;
  return hasCatalogs(workspaces) || hasCatalogs(root);
}

function catalogsContainer(root: Expr): Expr | null {
  const workspaces = root.get(letters("workspaces"));
  if (workspaces === null) return null;
  const workspacesIsObject = workspaces.data.kind === DataKind.EObject;
  return workspacesIsObject && hasCatalogs(workspaces) ? workspaces : hasCatalogs(root) || !workspacesIsObject ? root : workspaces;
}

function defaultGroupObjects(container: Expr, group: Bytes): [Expr | null, Expr | null] {
  const singular = objectProperty(container, letters("catalog"), null);
  const property = objectProperty(container, letters("catalogs"), null);
  const inCatalogs = property !== null ? objectProperty(property, letters("default"), null) : null;
  if (group.length === 0) return [singular, inCatalogs];
  return [inCatalogs, singular];
}

function entriesObject(root: Expr, group: Bytes, dep: Bytes, create: true | null): Expr | null {
  const container = catalogsContainer(root);
  if (container === null) {
    if (create !== null) {
      errGeneric('--catalog requires a "workspaces" field in the root package.json');
      crash();
    }
    return null;
  }
  if (!CatalogMap.sameName(group, NOTHING)) {
    const catalogs = objectProperty(container, letters("catalogs"), create);
    if (catalogs === null) return null;
    return objectProperty(catalogs, group, create);
  }
  const candidates = defaultGroupObjects(container, group);
  let defining: Expr | null = null;
  for (const item of [candidates[0], candidates[1]] as const) {
    if (item === null) continue;
    if (item.asProperty(dep) !== null) {
      defining = item;
      break;
    }
  }
  if (defining !== null) return defining;
  let expr: Expr | null = null;
  for (const item of [candidates[0], candidates[1]] as const) {
    if (item === null) continue;
    expr = item;
    break;
  }
  if (expr !== null) return expr;
  return objectProperty(container, letters("catalog"), create);
}

function requestLiteral(request: Pinned<UpdateRequest>): Bytes {
  "use inline";
  return stringSlice(request.version.literal, request.getVersionBuf());
}

/** `bun add foo` parses as a DistTag with an empty literal, so the tag alone cannot tell a bare name from `foo@latest`. */
function hasExplicitVersion(request: Pinned<UpdateRequest>): boolean {
  "use inline";
  return request.version.tag() !== DependencyVersionTag.Uninitialized && requestLiteral(request).length !== 0;
}

function collectRootEntries(root: Expr, group: Bytes, out: Pinned<Vec<[Bytes, Bytes]>>): void {
  const container = catalogsContainer(root);
  if (container === null) return;
  let objects: [Expr | null, Expr | null];
  if (CatalogMap.sameName(group, NOTHING)) {
    objects = defaultGroupObjects(container, group);
  } else {
    const property = objectProperty(container, letters("catalogs"), null);
    objects = [property !== null ? objectProperty(property, group, null) : null, null];
  }
  const all: Lasting<(Expr | null)[]> = [objects[0], objects[1]];
  for (const object of all) {
    if (object === null) continue;
    const obj = dataEObject(object.data);
    if (obj === null) continue;
    for (const property of vecSlice<Vec<Pinned<Property>>, Pinned<Property>>(storeRefAsPtr<EObject>(obj)!.properties)) {
      const pair = stringPair(property);
      if (pair === null) continue;
      out.push([kept(pair[0]), kept(pair[1])]);
    }
  }
}

function memberTargets(ws: WorkspaceMembers): Vec<WorkspaceTarget> {
  const all = ws.members.keys();
  const values = ws.members.values();
  const count = Math.min(all.length, values.length);
  const vec = pinned(new Vec<WorkspaceTarget>());
  vec.reserve(count);
  for (let i = 0; i < count; i++) {
    const entry = values[i];
    vec.push(new WorkspaceTarget(kept(entry.name), builderStringHash(entry.name), workspacePackageJsonPath(all[i])));
  }
  return vec.moved();
}

export function prepare(manager: PackageManager, updates: Lasting<Pinned<UpdateRequest>[]>): void {
  if (manager.subcommand !== Subcommand.Add || manager.options.global || updates.length === 0) return;
  const group = manager.options.addCatalog;
  if (group !== null) {
    for (const request of updates) {
      if (localRelativePath(request) !== null) {
        if (request.isAliased) {
          errGeneric(
            '--catalog cannot add "{s}@{s}": a local path in the catalog would resolve from the workspace root, not from the package that added it',
            [asUtf8(request.name), asUtf8(requestLiteral(request))],
          );
        } else {
          errGeneric(
            '--catalog cannot add "{s}": a local path in the catalog would resolve from the workspace root, not from the package that added it',
            [asUtf8(requestLiteral(request))],
          );
        }
        crash();
      }
      if (request.version.tag() === DependencyVersionTag.Workspace) {
        errGeneric('--catalog cannot add a workspace package, but got "{s}@{s}"', [asUtf8(request.name), asUtf8(requestLiteral(request))]);
        crash();
      }
    }
    const ws = loadWorkspaceMembers(manager);
    for (const request of updates) {
      if (!request.isAliased) continue;
      if (isSame(ws.rootName, request.name)) {
        errGeneric('--catalog cannot add a workspace package, but "{s}" is the workspace root', [asUtf8(request.name)]);
        crash();
      }
      const all = ws.members.keys();
      const values = ws.members.values();
      const count = Math.min(all.length, values.length);
      let found: [Bytes, Pinned<Entry>] | null = null;
      for (let i = 0; i < count; i++) {
        const item = all[i];
        const entry = values[i];
        if (isSame(entry.name, request.name)) {
          found = [item, entry];
          break;
        }
      }
      if (found !== null) {
        const rel = found[0];
        errGeneric('--catalog cannot add a workspace package, but "{s}" is the workspace at {s}', [asUtf8(request.name), asUtf8(rel)]);
        crash();
      }
    }
    const root = fetchEntryRoot(manager, WorkspaceTarget.root());
    if (root.get(letters("workspaces")) === null) {
      errGeneric('--catalog requires a "workspaces" field in the root package.json');
      crash();
    }
    collectRootEntries(root, group, manager.catalogAdd.rootEntries);
    manager.catalogAdd.members.become(memberTargets(ws));
    manager.catalogAdd.enabled = true;
    return;
  }
  const root = fetchEntryRoot(manager, WorkspaceTarget.root());
  if (!rootDefinesCatalogs(root)) return;
  manager.catalogAdd.enabled = true;
  for (const request of updates) {
    if (!request.isAliased) continue;
    const entries = entriesObject(root, NOTHING, request.name, null);
    if (entries === null) continue;
    const q = entries.asProperty(request.name);
    if (q === null) continue;
    const entryText = q.expr.asUtf8StringLiteral();
    if (entryText === null) continue;
    if (!hasExplicitVersion(request) || isSame(requestLiteral(request), entryText)) manager.catalogAdd.autoUse.push(request.nameHash);
  }
}

function existingSlot(packageJson: Expr, name: Bytes): Bytes | null {
  const all: Lasting<DependencyGroup[]> = [
    DEPENDENCY_GROUP_FOUR[0],
    DEPENDENCY_GROUP_FOUR[1],
    DEPENDENCY_GROUP_FOUR[2],
    DEPENDENCY_GROUP_FOUR[3],
  ];
  for (const group of all) {
    const list = packageJson.get(group.prop);
    if (list === null) continue;
    if (list.data.kind !== DataKind.EObject) continue;
    const q = list.asProperty(name);
    if (q === null) continue;
    const eString2 = dataEString(q.expr.data);
    return eString2 !== null ? storeRefAsPtr<Pinned<EString>>(eString2)!.data : null;
  }
  return null;
}

function isCatalogReference(slot: Bytes): boolean {
  return dependencyVersionTagInfer(trimLiteral(slot)) === DependencyVersionTag.Catalog;
}

function catalogGroupOf(reference: Bytes): Bytes {
  const reference2 = trimLiteral(reference);
  return trim(cut(reference2, 8), WHITESPACE_CHARS);
}

function referencesFlagGroup(slot: Bytes, flag: Bytes): boolean {
  "use inline";
  return isCatalogReference(slot) && CatalogMap.sameName(catalogGroupOf(slot), flag);
}

function findAdd(adds: Lasting<Add[]>, nameHash: u64, group: Bytes): Pinned<Add> | null {
  return adds.find(item => item.nameHash === nameHash && CatalogMap.sameName(item.group, group)) ?? null;
}

function catalogableVerbatim(literal: Bytes): boolean {
  switch (dependencyVersionTagInfer(literal)) {
    case DependencyVersionTag.Npm:
    case DependencyVersionTag.DistTag:
    case DependencyVersionTag.Git:
    case DependencyVersionTag.Github:
      return true;
    case DependencyVersionTag.Tarball:
      return dependencyIsRemoteTarball(literal);
    default:
      return false;
  }
}

function recordAdd(
  state: Pinned<State>,
  request: Pinned<UpdateRequest>,
  group: Bytes,
  declared: Bytes | null,
  target: Bytes,
  quiet: boolean,
): Decision {
  if (hasExplicitVersion(request)) {
    if (findAdd(state.adds.all(), request.nameHash, group) === null) {
      const adds = state.adds;
      const candidate: Candidate = { kind: CandidateKind.Explicit, value: kept(requestLiteral(request)) };
      adds.push(
        new Add(
          kept(request.name),
          request.nameHash,
          kept(group),
          candidate,
          { kind: OutcomeKind.Pending },
          /* targets */ new Vec<Bytes>(),
        ),
      );
    }
    const add = findAdd(state.adds.all(), request.nameHash, group)!;
    add.targets.push(kept(target));
    return Decision.Convert;
  }
  const literal = declared !== null ? trimLiteral(declared) : null;
  const declared2 = literal !== null && catalogableVerbatim(literal) ? literal : null;
  const entry = rootEntry(state.rootEntries.all(), request.name);
  if (declared2 !== null && entry !== null) {
    if (!isSame(declared2, entry)) noteFollows(quiet, request.name, target, entry, declared2);
    if (findAdd(state.adds.all(), request.nameHash, group) === null) {
      const adds = state.adds;
      const candidate: Candidate =
        declared2 !== null ? { kind: CandidateKind.Existing, value: kept(declared2) } : { kind: CandidateKind.Latest };
      adds.push(
        new Add(
          kept(request.name),
          request.nameHash,
          kept(group),
          candidate,
          { kind: OutcomeKind.Pending },
          /* targets */ new Vec<Bytes>(),
        ),
      );
    }
    return Decision.Convert;
  }
  const add = findAdd(state.adds.all(), request.nameHash, group);
  if (add === null) {
    const adds = state.adds;
    const candidate: Candidate =
      declared2 !== null ? { kind: CandidateKind.Existing, value: kept(declared2) } : { kind: CandidateKind.Latest };
    adds.push(
      new Add(kept(request.name), request.nameHash, kept(group), candidate, { kind: OutcomeKind.Pending }, /* targets */ new Vec<Bytes>()),
    );
    return Decision.Convert;
  }
  const candidate = add.candidate;
  if (!(candidate.kind === CandidateKind.Latest && declared2 !== null)) {
    if (candidate.kind === CandidateKind.Existing && declared2 !== null) {
      const seed = candidate.value;
      if (isSame(declared2, seed)) return Decision.Convert;
      if (exactWithin(declared2, seed)) {
        noteFollows(quiet, request.name, target, seed, declared2);
        return Decision.Convert;
      }
      noteKeeps(quiet, request.name, target, declared2, seed);
      return Decision.Keep;
    }
    return Decision.Convert;
  }
  add.candidate = declared2 !== null ? { kind: CandidateKind.Existing, value: kept(declared2) } : { kind: CandidateKind.Latest };
  return Decision.Convert;
}

function dropAlreadyCataloged(
  updates: Ref<Lasting<Pinned<UpdateRequest>[]>>,
  packageJson: Expr,
  rootEntries: Lasting<[Bytes, Bytes][]>,
  flag: Bytes,
): void {
  let i: usize = 0;
  while (i < updates.value.length) {
    const request = updates.value[i];
    let already = !request.isAliased;
    if (already) {
      let found: boolean = false;
      for (const [entryName, text] of rootEntries) {
        if (isSame(text, requestLiteral(request))) {
          const slot = existingSlot(packageJson, entryName);
          if (slot !== null && referencesFlagGroup(slot, flag)) {
            found = true;
            break;
          }
        }
      }
      already = found;
    }
    if (!already) {
      i++;
      continue;
    }
    const last = updates.value.length - 1;
    swap(updates.value, i, last);
    const old = updates.value;
    updates.value = [];
    updates.value = subarray(old, 0, last);
  }
}

function keysNamed(packageJson: Expr, dependencyList: Bytes, name: Bytes): usize {
  const expr = packageJson.get(dependencyList);
  const list = expr !== null ? dataEObject(expr.data) : null;
  if (list !== null) {
    const all = vecSlice<Vec<Pinned<Property>>, Pinned<Property>>(storeRefAsPtr<EObject>(list)!.properties);
    let count = 0;
    for (const item of all) {
      const key = item.key;
      const x = key !== null ? dataEString(key.data) : null;
      if (!(x !== null && storeRefAsPtr<Pinned<EString>>(x)!.eqlBytes(name))) continue;
      count++;
    }
    return count;
  }
  return 0;
}

/** Runs between resolution and `cleanWithLogger`, whose hoist would otherwise silently collapse a nameless positional onto the target's own row for the same name, keeping whichever of the two it places first. */
export function refuseDeclaredPositionals(manager: PackageManager): void {
  const flag = manager.options.addCatalog;
  if (flag === null) return;
  if (!manager.catalogAdd.enabled) return;
  const lockfile = manager.lockfile;
  const buf = lockfile.buffers.stringBytes.bytes();
  const names = multiArrayListItemsName(lockfile.packages);
  const resolutions = multiArrayListItemsResolution(lockfile.packages);
  const dependencyLists = multiArrayListItemsDependencies(lockfile.packages);
  const dependencies = lockfile.buffers.dependencies.all();
  for (const request of manager.updateRequests) {
    if (request.isAliased) continue;
    const literal = requestLiteral(request);
    for (let pkgId = 0; pkgId < dependencyLists.length; pkgId++) {
      const list = dependencyLists[pkgId];
      const tag = resolutions[pkgId].tag;
      if (!(tag === TAG_Root || tag === TAG_Workspace)) continue;
      const deps = list.get(dependencies);
      const row = deps.find(item => isSame(stringSlice(item.version.literal, buf), literal)) ?? null;
      if (row === null) continue;
      const name = stringSlice(row.name, buf);
      if (isSame(name, literal)) continue;
      let count = 0;
      for (const dep of deps) {
        if (!(dep.nameHash === row.nameHash && dep.behavior === row.behavior)) continue;
        count++;
      }
      const declaredTwice = count > 1;
      if (declaredTwice) {
        const target = stringSlice(names[pkgId], buf);
        const target2 = target.length === 0 ? letters("package.json") : target;
        refuseDeclared(literal, target2, name, flag);
      }
    }
  }
}

/** Positional without a name (`bun add <url> --catalog`): the entry is whatever plain add just wrote for the resolved name. */
function settleResolvedPositional(
  state: Pinned<State>,
  request: Pinned<UpdateRequest>,
  lockfile: Lockfile,
  packageJson: Expr,
  dependencyList: Bytes,
  flag: Bytes,
  eString: Pinned<EString>,
  target: Bytes,
  quiet: boolean,
): Decision {
  const name = request.getResolvedName(lockfile);
  const nameHash = multiArrayListItemsNameHash(lockfile.packages)[request.packageId];
  const literal = storeRefAsPtr<Pinned<EString>>(eString)!.data;
  if (keysNamed(packageJson, dependencyList, name) > 1) refuseDeclared(literal, target, name, flag);
  const entry2 = rootEntry(state.rootEntries.all(), name);
  let entry: Bytes;
  if (entry2 !== null) {
    entry = entry2;
  } else {
    const all = state.adds.all();
    const position = positionFrom(0, all.length, i => {
      const add = all[i];
      return isSame(add.name, name) && CatalogMap.sameName(add.group, flag);
    });
    if (position !== null) {
      entry = candidateLiteral(state.adds.room[position].candidate);
    } else {
      state.adds.push(
        new Add(
          kept(name),
          nameHash,
          /* group */ kept(flag),
          { kind: CandidateKind.Resolved, value: kept(literal) },
          { kind: OutcomeKind.Pending },
          /* targets */ new Vec<Bytes>(),
        ),
      );
      entry = literal;
    }
  }
  if (!isSame(entry, literal)) {
    noteKeeps(quiet, name, target, literal, entry);
    return Decision.Keep;
  }
  return Decision.Convert;
}

export function editTarget(
  manager: PackageManager,
  updates: Ref<Lasting<Pinned<UpdateRequest>[]>>,
  packageJson: Ref<Expr>,
  dependencyList: Bytes,
  options: EditOptions,
): void {
  if (!manager.catalogAdd.enabled) {
    edit(manager, updates, packageJson, dependencyList, options);
    return;
  }
  const quiet = manager.options.logLevel === LogLevel.Silent;
  const flag = manager.options.addCatalog;
  const label = targetLabel(packageJson.value);
  if (options.beforeInstall && flag !== null) dropAlreadyCataloged(updates, packageJson.value, manager.catalogAdd.rootEntries.all(), flag);
  const all = updates.value;
  const captured = pinned(new Vec<[u64, Bytes]>());
  for (const item of all) {
    if (!item.isAliased) continue;
    const slot = existingSlot(packageJson.value, item.name);
    if (slot === null) continue;
    captured.push([item.nameHash, slot]);
  }
  edit(manager, updates, packageJson, dependencyList, options);
  const { lockfile, catalogAdd: state } = manager;
  const flagLiteral = flag !== null ? referenceLiteral(flag) : null;
  for (const request of updates.value) {
    const eString = request.eString;
    if (eString === null) continue;
    if (!request.isAliased) {
      if (flag === null) continue;
      if (options.beforeInstall || request.packageId === INVALID_PACKAGE_ID) continue;
      const decision = settleResolvedPositional(state, request, lockfile, packageJson.value, dependencyList, flag, eString, label, quiet);
      if (decision === Decision.Convert) storeRefAsPtr<Pinned<EString>>(eString)!.data = flagLiteral!;
      continue;
    }
    const result = captured.all().find(item => item[0] === request.nameHash) ?? null;
    const existing = result !== null ? result[1] : null;
    const existingRef = existing !== null && isCatalogReference(existing) ? existing : null;
    let literal: Bytes;
    if (!options.beforeInstall) {
      if (existingRef === null) continue;
      literal = existingRef;
    } else if (existingRef !== null && flag !== null) {
      recordAdd(state, request, catalogGroupOf(existingRef), null, label, quiet);
      literal = existingRef;
    } else if (existingRef !== null && flag === null && !hasExplicitVersion(request)) {
      literal = existingRef;
    } else if (existingRef === null && flag !== null) {
      const declared = existing;
      if (recordAdd(state, request, flag, declared, label, quiet) === Decision.Convert) {
        literal = flagLiteral!;
      } else {
        if (existing !== null) storeRefAsPtr<Pinned<EString>>(eString)!.data = existing;
        request.eString = null;
        continue;
      }
    } else {
      done5: {
        if (existingRef === null && flag === null) {
          const nameHash = request.nameHash;
          if (state.autoUse.all().includes(nameHash)) {
            literal = letters("catalog:");
            break done5;
          }
        }
        continue;
      }
    }
    storeRefAsPtr<Pinned<EString>>(eString)!.data = literal;
  }
}

function exactWithin(wanted: Bytes, entry: Bytes): boolean {
  const group = pinned(parse(wanted, SlicedString.init(wanted, wanted)));
  const version = group.getExactVersion();
  if (version === null) return false;
  const group2 = pinned(parse(entry, SlicedString.init(entry, entry)));
  return !group2.isEmpty() && group2.satisfies(version, entry, wanted);
}

function alphabetizeAppended(root: Expr, adds: Lasting<Add[]>, appended: Lasting<usize[]>): void {
  for (let n = 0; n < appended.length; n++) {
    const i = appended[n];
    const group = adds[i].group;
    if (anyFrom(0, n, i2 => CatalogMap.sameName(adds[appended[i2]].group, group))) continue;
    let entries = entriesObject(root, group, adds[i].name, null)!;
    const ref = new Ref<Data>(entries.data);
    const result = dataEObjectMut(ref);
    entries = entries.withData(ref.value);
    const obj = result!;
    if (vecLenU32(obj.properties) > 1) obj.alphabetizeProperties();
  }
}

export function editRootBeforeInstall(manager: PackageManager, rootPackageJson: Expr): void {
  const quiet = manager.options.logLevel === LogLevel.Silent;
  const replaced = pinned(new Vec<[usize, Bytes]>());
  const adds = manager.catalogAdd.adds;
  const appended = pinned(new Vec<usize>());
  const all = adds.all();
  for (let i = 0; i < all.length; i++) {
    const add = all[i];
    if (add.outcome.kind !== OutcomeKind.Pending) continue;
    const entries = entriesObject(rootPackageJson, add.group, add.name, true)!;
    const property = entries.asProperty(add.name);
    let existing: Bytes | null;
    if (property !== null) {
      const utf8StringLiteral = property.expr.asUtf8StringLiteral();
      existing = utf8StringLiteral !== null ? kept(utf8StringLiteral) : null;
    } else {
      existing = null;
    }
    const candidate = add.candidate;
    let outcome: Outcome;
    if (existing !== null && candidate.kind === CandidateKind.Explicit && isSame(existing, candidate.value)) {
      outcome = { kind: OutcomeKind.Reused };
    } else if (existing !== null && candidate.kind === CandidateKind.Explicit) {
      const wanted = candidate.value;
      setProperty(entries, add.name, estring(wanted));
      if (exactWithin(wanted, existing)) {
        outcome = { kind: OutcomeKind.Moved, entry: existing };
      } else {
        if (!quiet) replaced.push([i, existing]);
        outcome = { kind: OutcomeKind.Seeded };
      }
    } else if (
      existing !== null &&
      (candidate.kind === CandidateKind.Existing || candidate.kind === CandidateKind.Resolved || candidate.kind === CandidateKind.Latest)
    ) {
      outcome = { kind: OutcomeKind.Reused };
    } else {
      if (existing !== null) unreachable();
      setProperty(entries, add.name, estring(candidateLiteral(candidate)));
      appended.push(i);
      outcome = { kind: OutcomeKind.Seeded };
    }
    add.outcome = outcome as Outcome;
  }
  alphabetizeAppended(rootPackageJson, adds.all(), appended.all());
  const bytess = replaced.all();
  for (const [i, entry] of bytess) {
    const alsoUsedBy = pinned(otherUsersOf(manager, i, rootPackageJson));
    const add = manager.catalogAdd.adds.room[i];
    noteReplaced(add.name, entry, candidateLiteral(add.candidate), alsoUsedBy.all());
  }
}

/** Labels of the packages whose declaration follows the replaced entry but that were not targets of this add. */
function otherUsersOf(manager: PackageManager, addIndex: usize, rootPackageJson: Expr): Vec<Bytes> {
  const add = manager.catalogAdd.adds.room[addIndex];
  const name = kept(add.name);
  const group = kept(add.group);
  const targets = pinned(vecOf(add.targets.all().map(x => kept(x))));
  const users = pinned(new Vec<Bytes>());
  const rootLabel = targetLabel(rootPackageJson);
  if (!targets.all().some(other => isSame(other, rootLabel))) {
    const slot = existingSlot(rootPackageJson, name);
    if (slot !== null && referencesFlagGroup(slot, group)) users.push(rootLabel);
  }
  const members = pinned(manager.catalogAdd.members.taken());
  for (const member of members.all()) {
    const memberName = member.name;
    if (targets.all().some(other => isSame(other, memberName))) continue;
    const packageJson = fetchEntryRoot(manager, member);
    const slot = existingSlot(packageJson, name);
    if (slot !== null && referencesFlagGroup(slot, group)) users.push(kept(member.name));
  }
  manager.catalogAdd.members.become(members);
  return users.moved();
}

export function editRootEntryBeforeInstall(manager: PackageManager, root: Expr, path: Bytes): true | ThrownInstallErrorError {
  "use inline";
  if (manager.catalogAdd.adds.length === 0) return true;
  editRootBeforeInstall(manager, root);
  const log = logMut(manager);
  saveEntry(packageJsonEntryOrCrash(manager, log, path), root, log);
  return true;
}

/** Runs after `cleanWithLogger`: puts moved entries back, replaces dist-tag seeds with the resolved range and writes the entries of nameless positionals; the lockfile catalog is re-derived from the file by `package_json_write_back`. */
export function editRootAfterInstall(manager: PackageManager, rootPackageJson: Expr): boolean {
  const adds = manager.catalogAdd.adds;
  if (adds.length === 0) return false;
  const exact = enableExactVersions(manager.options.enable);
  const lockfile = manager.lockfile;
  const buf = lockfile.buffers.stringBytes.bytes();
  const resolutions = multiArrayListItemsResolution(lockfile.packages);
  const resolved = pinned(vecOf(filled<u32>(adds.length, INVALID_PACKAGE_ID)));
  const all = adds.all();
  let count = 0;
  for (const item of all) {
    if (item.outcome.kind !== OutcomeKind.Seeded) continue;
    count++;
  }
  let missing: usize = count;
  if (missing !== 0) {
    const dependencys = lockfile.buffers.dependencies.all();
    const all = lockfile.buffers.resolutions.all();
    const count = Math.min(dependencys.length, all.length);
    for (let i = 0; i < count; i++) {
      const dep = dependencys[i];
      const pkgId = all[i];
      const x = dep.version.value;
      if (x.kind !== DependencyVersionValueKind.Catalog) continue;
      const catalog = x.value;
      if (pkgId === INVALID_PACKAGE_ID || pkgId >= resolutions.length || resolutions[pkgId].tag !== TAG_Npm) continue;
      const adds2 = adds.all();
      const i2 = positionFrom(0, adds2.length, i22 => {
        const add = adds2[i22];
        return (
          add.outcome.kind === OutcomeKind.Seeded &&
          add.nameHash === dep.nameHash &&
          CatalogMap.sameName(stringSlice(catalog, buf), add.group)
        );
      });
      if (i2 === null) continue;
      if (resolved.room[i2] !== INVALID_PACKAGE_ID) continue;
      resolved.room[i2] = pkgId;
      missing--;
      if (missing === 0) break;
    }
  }
  let changed: boolean = false;
  const appended = pinned(new Vec<usize>());
  const adds2 = adds.all();
  const resolvedAll = resolved.all();
  const count2 = Math.min(adds2.length, resolvedAll.length);
  for (let i = 0; i < count2; i++) {
    const add = adds2[i];
    const pkgId = resolvedAll[i];
    const outcome = add.outcome;
    let literal: Pinned<Buf>;
    switch (outcome.kind) {
      case OutcomeKind.Pending: {
        const candidate = add.candidate;
        if (candidate.kind !== CandidateKind.Resolved) continue;
        const literal = candidate.value;
        const entries = entriesObject(rootPackageJson, add.group, add.name, true)!;
        const current = entries.asProperty(add.name);
        const bytes = current !== null ? current.expr.asUtf8StringLiteral() : null;
        if (bytes !== null && isSame(bytes, literal)) continue;
        if (current === null) appended.push(i);
        setProperty(entries, add.name, estring(literal));
        changed = true;
        continue;
      }
      case OutcomeKind.Reused:
        continue;
      case OutcomeKind.Moved:
        literal = Buf.of(outcome.entry);
        break;
      case OutcomeKind.Seeded: {
        if (pkgId === INVALID_PACKAGE_ID) continue;
        // The seed is read back from the lockfile catalog: the requests were rebound to the `catalog:` rows by `bindUpdateRequests`.
        const seed = lockfile.catalogs.find(buf, add.group, add.name);
        if (seed === null) continue;
        const x = seed.version.value;
        let target: SemverStringString;
        if (x.kind === DependencyVersionValueKind.DistTag) {
          target = x.value.name;
        } else {
          if (x.kind === DependencyVersionValueKind.Npm && exact && add.candidate.kind === CandidateKind.Explicit) {
            // With `--exact`, a range the user typed is also replaced by the exact version.
            target = x.value.name;
          } else {
            continue;
          }
        }
        const literal2 = pinned(new Buf());
        if (startsWithText(stringSlice(seed.version.literal, buf), "npm:")) {
          literal2.addShort(0x3a6d706en, 4);
          addAsUtf8(literal2, stringSlice(target, buf));
          literal2.push(64);
        }
        const formatter = new Formatter();
        resolutions[pkgId].npm().version.fmt(buf).fmt(formatter);
        literal2.addText(exact ? "" : "^");
        literal2.addText(formatter.text);
        literal = literal2;
        break;
      }
    }
    const entries = entriesObject(rootPackageJson, add.group, add.name, null);
    if (entries === null) continue;
    let entries2 = entries;
    const ref = new Ref<Data>(entries2.data);
    const result = dataEObjectMut(ref);
    entries2 = entries2.withData(ref.value);
    const obj = result!;
    const q = obj.asProperty(add.name);
    if (q === null) continue;
    const utf8StringLiteral = q.expr.asUtf8StringLiteral();
    if (utf8StringLiteral !== null && isSame(utf8StringLiteral, literal.bytes())) continue;
    const next = estring(literal.bytes());
    vecSliceMut(obj.properties)[q.i].value = next;
    changed = true;
  }
  alphabetizeAppended(rootPackageJson, adds.all(), appended.all());
  return changed;
}

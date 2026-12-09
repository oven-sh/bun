"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, bytesNear, cut, isSame, isText, startsWithText } from "../../../rust/bytes.ts";
import { caught, unreachable } from "../../../rust/core.ts";
import { formatted } from "../../../rust/formatting.ts";
import { anyFrom, positionFrom } from "../../../rust/lists.ts";
import { defined } from "../../../rust/pointers.ts";
import { Records, roomyRecords } from "../../../rust/records.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { bitOf, ch, int, letters, u64 } from "dough";
import type { Expr, Query } from "../../ast/expr.ts";
import { LOC_EMPTY, type Loc, type Log, type Source } from "../../ast/index.ts";
import { escapeControlCharsFmt_BStr } from "../../bun-core/fmt.ts";
import { ArrayHashMap, AutoContext, autoContextEql_U64, autoContextHash_U64 } from "../../collections/array-hash-map.ts";
import { sortVecBy2 } from "../../collections/index-sort.ts";
import { idEq, u64Hash } from "../../common/answers.ts";
import { OfU642 } from "../../common/manuals.ts";
import {
  DEPENDENCY_GROUP_FOUR,
  Dependency,
  DependencyVersion,
  DependencyVersionTag,
  DependencyVersionValueKind,
  type ExternalSlice,
  behaviorIsWorkspace,
  internalBitFlagsDefault,
} from "../../install-types/resolver-hooks.ts";
import {
  NpmAliasRegistry,
  dependencyCloneIn,
  dependencyCloneIn_LockfileRealStringBuilderNoAliases,
  dependencyEql,
  dependencyParse,
  dependencyVersionEql,
  parse,
  parseWithTag,
  withoutNpmProtocol,
} from "../dependency.ts";
import { ErrorKind, type InstallErrorError, ThrownInstallErrorError } from "../error.ts";
import { invalid_package_id } from "../index.ts";
import type { Lockfile, StringBuilder } from "../lockfile.ts";
import { CatalogMap } from "./catalog-map.ts";
import {
  type PackageSelector,
  SelectorError,
  ThrownOverrideSelectorSelectorError,
  parsePackageSegment,
  parseSelector,
} from "./override-selector.ts";
import { type Package, multiArrayListItemsDependencies, multiArrayListItemsNameHash, valueLocOf } from "./package.ts";
import { type WorkspaceMap, packageJsonDir } from "./package/workspace-map.ts";
import type { PackageManager } from "../package-manager/process-dependency-list.ts";
import { GetJSONOptions, GetResultKind } from "../package-manager/workspace-package-jsoncache.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { valueLocOfProperty } from "../../parsers/json.ts";
import { GenericPath } from "../../paths/path.ts";
import {
  type SemverStringBuf,
  type SemverStringString,
  builderStringHash,
  stringEql,
  stringInit,
  stringOrder,
  stringSlice,
  stringSliced,
} from "../../semver/index.ts";
import type { VersionType } from "../../semver/version.ts";

export class NoAliasesAsNpmAliasRegistry extends NpmAliasRegistry {
  recordNpmAlias(a: u64, b: Bytes): void {}
}

/** A rule that is not a plain name: scoped to a parent, to the range the dependent declares, or both. */
export class ScopedOverride implements Value {
  constructor(
    public parent: Pinned<Dependency> | null,
    public targetRange: DependencyVersion,
    readonly dep: Inline<Pinned<Dependency>>,
  ) {}

  moved(): ScopedOverride {
    return new ScopedOverride(this.parent, this.targetRange, this.dep.moved());
  }

  become(this: Pinned<ScopedOverride>, other: ScopedOverride): void {
    this.parent = other.parent;
    this.targetRange = other.targetRange;
    this.dep.become(other.dep);
  }

  parentHasRange(this: Pinned<ScopedOverride>): boolean {
    "use inline";
    const parent = this.parent;
    return parent !== null && parent.version.tag() === DependencyVersionTag.Npm;
  }

  hasTargetRange(this: Pinned<ScopedOverride>): boolean {
    return this.targetRange.tag() !== DependencyVersionTag.Uninitialized;
  }
}

export const enum OverrideRuleKind {
  Flat,
  Scoped,
}
export type OverrideRule =
  | { readonly kind: OverrideRuleKind.Flat; readonly value: Pinned<Dependency> }
  | { readonly kind: OverrideRuleKind.Scoped; readonly value: Pinned<ScopedOverride> };

/** The rule as stored: the name in its key and its value. `catalog:` is the entry of that name. */
export function overrideRuleDep(self: OverrideRule): Pinned<Dependency> {
  "use inline";
  if (self.kind === OverrideRuleKind.Flat) return self.value;
  return self.value.dep;
}

export function overrideRuleVersion(self: OverrideRule): DependencyVersion {
  "use inline";
  return overrideRuleDep(self).version;
}

/** How the range in a `name@<range>` key is compared with the range that a dependency declares. */
const enum Selects {
  /** The key matches if the two ranges overlap. npm and pnpm do this. */
  Overlapping,
  /** The key matches only if the two ranges are the same text. yarn does this. */
  SameRange,
}

/**
 * Returns true if a rule with the key `name@<range>` applies to a dependency declared as
 * `declared`.
 */
function rangeSelects(range: DependencyVersion, declared: DependencyVersion, selects: Selects, buf: Bytes): boolean {
  const x = range.value;
  const declaredX = declared.value;
  if (x.kind === DependencyVersionValueKind.Npm && declaredX.kind === DependencyVersionValueKind.Npm) {
    const rangeNpm = x.value;
    const declaredNpm = declaredX.value;
    const isSameText = isSame(withoutNpmProtocol(stringSlice(range.literal, buf)), withoutNpmProtocol(stringSlice(declared.literal, buf)));
    // An alias key selects aliases of the same package. A plain key never selects an alias.
    return (
      rangeNpm.isAlias === declaredNpm.isAlias &&
      (!rangeNpm.isAlias || stringEql(rangeNpm.name, declaredNpm.name, buf, buf)) &&
      (selects === Selects.Overlapping ? rangeNpm.version.intersects(buf, declaredNpm.version, buf) : isSameText)
    );
  }
  if (x.kind === DependencyVersionValueKind.Catalog && declaredX.kind === DependencyVersionValueKind.Catalog) {
    const range = x.value;
    const declared = declaredX.value;
    return CatalogMap.sameName(stringSlice(range, buf), stringSlice(declared, buf));
  }
  return false;
}

function cmpRangeText(l: Pinned<ScopedOverride>, r: Pinned<ScopedOverride>, buf: Bytes): int {
  const a = l.parent;
  const b = r.parent;
  const byParent =
    a !== null && b !== null && l.parentHasRange() && r.parentHasRange() ? stringOrder(a.version.literal, b.version.literal, buf, buf) : 0;
  return byParent !== 0 ? byParent : stringOrder(l.targetRange.literal, r.targetRange.literal, buf, buf);
}

/**
 * Maps a dependency id to the package that owns it. Filled lazily and verified on use, because a
 * package's dependencies can move.
 */
export class OwnerIndex implements Value {
  constructor(
    readonly byDep: Inline<Pinned<Vec<u32>>>,
    public packagesIndexed: usize,
  ) {}

  become(this: Pinned<OwnerIndex>, other: OwnerIndex): void {
    this.byDep.become(other.byDep);
    this.packagesIndexed = other.packagesIndexed;
  }

  moved(): OwnerIndex {
    return new OwnerIndex(this.byDep.moved(), this.packagesIndexed);
  }

  static default(): OwnerIndex {
    return new OwnerIndex(new Vec<u32>(), 0);
  }

  record(this: Pinned<OwnerIndex>, owner: u32, rows: ExternalSlice<Pinned<Dependency>>, dependenciesLen: usize): void {
    const end = Math.min(rows.end(), dependenciesLen);
    const begin2 = Math.min(rows.off, end);
    if (end > this.byDep.length) this.byDep.resize(end, invalid_package_id);
    this.byDep.room.fill(owner, begin2, end);
  }
}

export class OverrideMap implements Value {
  constructor(
    readonly map: Inline<Pinned<ArrayHashMap<u64, Pinned<Dependency>>>>,
    readonly scoped: Inline<Pinned<Records<ScopedOverride>>>,
    readonly scopedNames: Inline<Pinned<ArrayHashMap<u64, true>>>,
    readonly ownerIndex: Inline<Pinned<OwnerIndex>>,
  ) {}

  become(this: Pinned<OverrideMap>, other: OverrideMap): void {
    this.map.become(other.map);
    this.scoped.become(other.scoped);
    this.scopedNames.become(other.scopedNames);
    this.ownerIndex.become(other.ownerIndex);
  }

  moved(): OverrideMap {
    return new OverrideMap(this.map.moved(), this.scoped.moved(), this.scopedNames.moved(), this.ownerIndex.moved());
  }

  static default(): OverrideMap {
    "use inline";
    return new OverrideMap(
      ArrayHashMap.default2<u64, Pinned<Dependency>, AutoContext, typeof AutoContext>(AutoContext),
      new Records<ScopedOverride>(),
      /* scopedNames */ ArrayHashMap.default2<u64, true, AutoContext, typeof AutoContext>(AutoContext),
      OwnerIndex.default(),
    );
  }

  /** Precedence: ranged parent > parent > none; within a tier a matching target range wins; ties go to the parent range text, then the target range text, that sorts first; then the flat map. */
  get(this: Pinned<OverrideMap>, lockfile: Lockfile, dependencyId: u32, nameHash: u64): DependencyVersion | null {
    const overrideRule = this.lookup(lockfile, dependencyId, nameHash);
    return overrideRule !== null ? overrideRuleVersion(overrideRule).clone() : null;
  }

  lookup(this: Pinned<OverrideMap>, lockfile: Lockfile, dependencyId: u32, nameHash: u64): OverrideRule | null {
    "use inline";
    const declared = lockfile.buffers.dependencies.room[dependencyId].version;
    return this.lookupDeclared(lockfile, dependencyId, nameHash, declared);
  }

  /**
   * Like `lookup`, but a `name@<range>` key only matches a dependency that declares exactly that
   * range, as in yarn.
   */
  lookupAsYarn(this: Pinned<OverrideMap>, lockfile: Lockfile, dependencyId: u32, nameHash: u64): OverrideRule | null {
    "use inline";
    const declared = lockfile.buffers.dependencies.room[dependencyId].version;
    return this.lookupSelecting(lockfile, dependencyId, nameHash, declared, Selects.SameRange);
  }

  /** `declared` is the version being resolved. `enqueuePinned` resolves another one than the row's. */
  lookupDeclared(
    this: Pinned<OverrideMap>,
    lockfile: Lockfile,
    dependencyId: u32,
    nameHash: u64,
    declared: DependencyVersion,
  ): OverrideRule | null {
    return this.lookupSelecting(lockfile, dependencyId, nameHash, declared, Selects.Overlapping);
  }

  lookupSelecting(
    this: Pinned<OverrideMap>,
    lockfile: Lockfile,
    dependencyId: u32,
    nameHash: u64,
    declared: DependencyVersion,
    selects: Selects,
  ): OverrideRule | null {
    if (this.scoped.length !== 0 && this.scopedNames.containsAutoContext(nameHash)) {
      const rule = this.scopedRuleFor(lockfile, dependencyId, nameHash, declared, selects);
      if (rule !== null) return { kind: OverrideRuleKind.Scoped, value: rule };
    }
    // Only a key that spells out the alias (`name@npm:other@^1`) overrides an `npm:` alias.
    const flat = this.getFlat(nameHash);
    return flat !== null && !declared.isNpmAlias() ? flat : null;
  }

  getFlat(this: Pinned<OverrideMap>, nameHash: u64): OverrideRule | null {
    "use inline";
    if (this.map.count() === 0) return null;
    const dependency = this.map.get_2(nameHash, autoContextHash_U64, autoContextEql_U64);
    return dependency !== null ? { kind: OverrideRuleKind.Flat, value: dependency } : null;
  }

  scopedRuleFor(
    this: Pinned<OverrideMap>,
    lockfile: Lockfile,
    dependencyId: u32,
    nameHash: u64,
    declared: DependencyVersion,
    selects: Selects,
  ): Pinned<ScopedOverride> | null {
    const buf = lockfile.buffers.stringBytes.bytes();
    let owner: [u64, VersionType<u64> | null] | null | undefined = undefined;
    let best: [Pinned<ScopedOverride>, u8] | null = null;
    for (const item of this.scoped.all()) {
      if (item.dep.nameHash !== nameHash || (!item.hasTargetRange() && declared.isNpmAlias())) continue;
      let tier: u8 = 0;
      const parent = item.parent;
      if (parent !== null) {
        if (owner === undefined) owner = this.ownerOf(lockfile, dependencyId);
        const ownerDefined = defined(owner);
        if (ownerDefined === null) continue;
        const [ownerNameHash, ownerVersion] = ownerDefined;
        if (ownerNameHash !== parent.nameHash) continue;
        const x = parent.version.value;
        if (x.kind === DependencyVersionValueKind.Npm) {
          const range = x.value;
          if (ownerVersion === null) continue;
          if (!range.version.satisfies(ownerVersion, buf, buf)) continue;
          tier = 4;
        } else {
          tier = 2;
        }
      }
      if (item.hasTargetRange()) {
        if (best !== null && best[1] > ((tier + 1) & 255)) continue;
        if (!rangeSelects(item.targetRange, declared, selects, buf)) continue;
        tier = (tier + 1) & 255;
      }
      const replace = best === null || tier > best[1] || (tier === best[1] && cmpRangeText(item, best[0], buf) === -1);
      if (replace) best = [item, tier];
    }
    return best !== null ? best[0] : null;
  }

  ownerOf(this: Pinned<OverrideMap>, lockfile: Lockfile, dependencyId: u32): [u64, VersionType<u64> | null] | null {
    "use inline";
    const ownerId = this.ownerPackageId(lockfile, dependencyId);
    if (ownerId === invalid_package_id) return null;
    return [multiArrayListItemsNameHash(lockfile.packages)[ownerId], lockfile.packageVersion(ownerId)];
  }

  ownerPackageId(this: Pinned<OverrideMap>, lockfile: Lockfile, dependencyId: u32): u32 {
    const depSlices = multiArrayListItemsDependencies(lockfile.packages);
    const dependenciesLen = lockfile.buffers.dependencies.length;
    const index = this.ownerIndex;
    if (index.packagesIndexed < depSlices.length) {
      for (let i = index.packagesIndexed; i < depSlices.length; i++) {
        const slice = depSlices[i];
        index.record(i >>> 0, slice, dependenciesLen);
      }
      index.packagesIndexed = depSlices.length;
    }
    const owner = dependencyId < index.byDep.length ? index.byDep.room[dependencyId] : invalid_package_id;
    if (owner !== invalid_package_id && depSlices[owner].contains(dependencyId)) return owner;
    const owner2 = positionFrom(0, depSlices.length, i => depSlices[i].contains(dependencyId));
    if (owner2 === null) return invalid_package_id;
    index.record(owner2 >>> 0, depSlices[owner2], dependenciesLen);
    return owner2 >>> 0;
  }

  /** Plain rules only: a scoped rule does not make every edge of this name root-authored (trust checks in PackageManagerEnqueue.rs / PackageInstaller.rs). */
  containsName(this: Pinned<OverrideMap>, nameHash: u64, name: Bytes, buf: Bytes): boolean {
    "use inline";
    if (this.map.count() === 0) return false;
    const dependency = this.map.get_2(nameHash, autoContextHash_U64, autoContextEql_U64);
    return dependency !== null && isSame(stringSlice(dependency.name, buf), name);
  }

  isEmpty(this: Pinned<OverrideMap>): boolean {
    "use inline";
    return this.map.count() === 0 && this.scoped.length === 0;
  }

  hasScoped(this: Pinned<OverrideMap>): boolean {
    return this.scoped.length !== 0;
  }

  hasRuleForName(this: Pinned<OverrideMap>, nameHash: u64): boolean {
    "use inline";
    return this.map.containsAutoContext(nameHash) || this.scopedNames.containsAutoContext(nameHash);
  }

  appendOverriddenNameHashes(this: Pinned<OverrideMap>, out: Pinned<Vec<u64>>): void {
    "use inline";
    out.add(this.map.getKeys());
    out.add(this.scopedNames.getKeys());
  }

  appendCatalogValuedNameHashes(this: Pinned<OverrideMap>, out: Pinned<Vec<u64>>): void {
    const all = this.map.keys.all();
    const dependencys = this.map.values.all();
    const count = Math.min(all.length, dependencys.length);
    for (let i = 0; i < count; i++) {
      const nameHash = all[i];
      const dep = dependencys[i];
      if (dep.version.tag() === DependencyVersionTag.Catalog) out.push(nameHash);
    }
    for (const item of this.scoped.all()) if (item.dep.version.tag() === DependencyVersionTag.Catalog) out.push(item.dep.nameHash);
  }

  /**
   * Warns about each `catalog:` rule whose package is not in the catalog, because the
   * dependencies that the rule applies to then have no version to resolve.
   */
  warnMissingCatalogEntries(
    this: Pinned<OverrideMap>,
    catalogs: Pinned<CatalogMap>,
    buf: Bytes,
    log: Log,
    source: Pinned<Source>,
    root: Expr,
    hasWorkspaces: boolean,
  ): void {
    const all = this.map.getValues<Pinned<Dependency>, Vec<Pinned<Dependency>>, Pinned<Dependency>>();
    const scopedOverrides = this.scoped.all();
    for (const dep of all) {
      const x = dep.version.value;
      if (x.kind !== DependencyVersionValueKind.Catalog) continue;
      const catalog = x.value;
      if (catalogs.getRef(buf, catalog, dep.name) !== null) continue;
      const name = stringSlice(dep.name, buf);
      const rangeOfString = source.rangeOfString(ruleLoc(root, name));
      log.addRangeWarningFmt(
        source,
        rangeOfString,
        `${formatted(f => escapeControlCharsFmt_BStr(name, f))}@${formatted(f => escapeControlCharsFmt_BStr(stringSlice(dep.version.literal, buf), f))} not in catalog${hasWorkspaces ? "" : ': catalogs require a "workspaces" field in the root package.json'}`,
      );
    }
    for (const scopedOverride of scopedOverrides) {
      const dep = scopedOverride.dep;
      const x = dep.version.value;
      if (x.kind !== DependencyVersionValueKind.Catalog) continue;
      const catalog = x.value;
      if (catalogs.getRef(buf, catalog, dep.name) !== null) continue;
      const name = stringSlice(dep.name, buf);
      const rangeOfString = source.rangeOfString(ruleLoc(root, name));
      log.addRangeWarningFmt(
        source,
        rangeOfString,
        `${formatted(f => escapeControlCharsFmt_BStr(name, f))}@${formatted(f => escapeControlCharsFmt_BStr(stringSlice(dep.version.literal, buf), f))} not in catalog${hasWorkspaces ? "" : ': catalogs require a "workspaces" field in the root package.json'}`,
      );
    }
  }

  static changed(from: Pinned<OverrideMap>, fromStringBytes: Bytes, to: Pinned<OverrideMap>, toStringBytes: Bytes): boolean {
    if (from.map.count() !== to.map.count() || from.scoped.length !== to.scoped.length) return true;
    if (from.isEmpty()) return false;
    from.sort(fromStringBytes);
    to.sort(toStringBytes);
    const all = from.map.keys.all();
    const dependencys = from.map.values.all();
    const count = Math.min(all.length, dependencys.length);
    const toAll = to.map.keys.all();
    const toDependencys = to.map.values.all();
    const count2 = Math.min(toAll.length, toDependencys.length);
    const count3 = Math.min(count, count2);
    const flatChanged = anyFrom(
      0,
      count3,
      i => all[i] !== toAll[i] || !dependencyEql(dependencys[i], toDependencys[i], fromStringBytes, toStringBytes),
    );
    if (flatChanged) return true;
    const scopedOverrides = from.scoped.all();
    const toScopedOverrides = to.scoped.all();
    const count4 = Math.min(scopedOverrides.length, toScopedOverrides.length);
    return anyFrom(0, count4, i => {
      const fromRule = scopedOverrides[i];
      const toRule = toScopedOverrides[i];
      const fromParent = fromRule.parent;
      const toParent = toRule.parent;
      const parentChanged =
        !(fromParent === null && toParent === null) &&
        (fromParent !== null && toParent !== null ? !dependencyEql(fromParent, toParent, fromStringBytes, toStringBytes) : true);
      return (
        parentChanged ||
        !dependencyVersionEql(fromRule.targetRange, toRule.targetRange, fromStringBytes, toStringBytes) ||
        !dependencyEql(fromRule.dep, toRule.dep, fromStringBytes, toStringBytes)
      );
    });
  }

  sort(this: Pinned<OverrideMap>, stringBytes: Bytes): void {
    this.map.sort((given, deps, l, r) => stringOrder(deps[l].name, deps[r].name, stringBytes, stringBytes) === -1);
    sortVecBy2(this.scoped, (l: Pinned<ScopedOverride>, r: Pinned<ScopedOverride>): int => {
      const x = l.parent !== null;
      const x2 = r.parent !== null;
      const order = bitOf(x) - bitOf(x2);
      let x3: int;
      if (order !== 0) {
        x3 = order;
      } else {
        const lp = l.parent;
        const rp = r.parent;
        if (lp !== null && rp !== null) {
          const order2 = stringOrder(lp.name, rp.name, stringBytes, stringBytes);
          x3 = order2 !== 0 ? order2 : stringOrder(lp.version.literal, rp.version.literal, stringBytes, stringBytes);
        } else {
          x3 = 0;
        }
      }
      const order2 = x3 !== 0 ? x3 : stringOrder(l.dep.name, r.dep.name, stringBytes, stringBytes);
      return order2 !== 0 ? order2 : stringOrder(l.targetRange.literal, r.targetRange.literal, stringBytes, stringBytes);
    });
  }

  clone<PM>(
    this: Pinned<OverrideMap>,
    pm: PM,
    oldStringBytes: Bytes,
    newBuilder: Pinned<StringBuilder>,
    cloneWithDifferentBuffers: (
      resolverHooksDependency: Pinned<Dependency>,
      packageManager: PM,
      nameBuf: Bytes,
      versionBuf: Bytes,
      builder: Pinned<StringBuilder>,
    ) => Pinned<Dependency> | ThrownInstallErrorError,
  ): Pinned<OverrideMap> | ThrownInstallErrorError {
    const new_ = pinned(OverrideMap.default());
    new_.map.ensureTotalCapacity(this.map.count());
    const all = this.map.getKeys();
    const values = this.map.getValues<Pinned<Dependency>, Vec<Pinned<Dependency>>, Pinned<Dependency>>();
    const count = Math.min(all.length, values.length);
    for (let i = 0; i < count; i++) {
      const k = all[i];
      const v = values[i];
      const result = dependencyCloneIn(v, pm, oldStringBytes, newBuilder, cloneWithDifferentBuffers);
      if (result instanceof ThrownInstallErrorError) return result;
      new_.map.putAssumeCapacity(k, result, autoContextHash_U64, autoContextEql_U64);
    }
    if (this.scoped.length !== 0) {
      new_.scoped.become(roomyRecords<ScopedOverride>(this.scoped.length));
      new_.scopedNames.ensureTotalCapacity(this.scopedNames.count());
      for (const item of this.scoped.all()) {
        const parent2 = item.parent;
        let parent: Pinned<Dependency> | null;
        if (parent2 === null) {
          parent = null;
        } else {
          const result = dependencyCloneIn_LockfileRealStringBuilderNoAliases(parent2, oldStringBytes, newBuilder);
          if (result instanceof ThrownInstallErrorError) return result;
          parent = result;
        }
        const dep = dependencyCloneIn_LockfileRealStringBuilderNoAliases(item.dep, oldStringBytes, newBuilder);
        if (dep instanceof ThrownInstallErrorError) return dep;
        const targetRange = item.hasTargetRange()
          ? cloneRange(dep, item.targetRange, oldStringBytes, newBuilder)
          : DependencyVersion.default();
        new_.pushScoped(new ScopedOverride(parent, targetRange, dep.moved()), newBuilder.stringBytes.bytes());
      }
    }
    return new_;
  }

  /** Replaces the rule with the same (parent, parent range, target, target range); `buf` is the buffer `rule` was appended into. */
  pushScoped(this: Pinned<OverrideMap>, rule: Pinned<ScopedOverride>, buf: Bytes): void {
    if (this.scopedNames.containsAutoContext(rule.dep.nameHash)) {
      const all = this.scoped.all();
      let existing: Pinned<ScopedOverride> | null = null;
      for (const item of all) {
        if (item.dep.nameHash === rule.dep.nameHash) {
          const a = item.parent;
          const b = rule.parent;
          if (
            ((a === null && b === null) ||
              (a !== null && b !== null && a.nameHash === b.nameHash && stringEql(a.version.literal, b.version.literal, buf, buf))) &&
            stringEql(item.targetRange.literal, rule.targetRange.literal, buf, buf)
          ) {
            existing = item;
            break;
          }
        }
      }
      if (existing !== null) {
        existing.become(rule);
        return;
      }
    } else {
      this.scopedNames.insert_2(rule.dep.nameHash, true, u64Hash, idEq);
    }
    this.scoped.push(rule);
  }

  /** Row constructor for bun.lock / pnpm-lock.yaml; `Ok(false)` when `value`, the parent range or the target range does not parse. */
  putLockfileRule(
    this: Pinned<OverrideMap>,
    parent: PackageSelector | null,
    target: PackageSelector,
    value: Bytes,
    buf: Pinned<SemverStringBuf>,
    log: Log,
  ): boolean | ThrownInstallErrorError {
    const nameHash = builderStringHash(target.name);
    const name = buf.appendWithHash(target.name, nameHash);
    const targetRange = lockfileRange(name, nameHash, target.range, true, buf, log);
    if (targetRange instanceof ThrownInstallErrorError) return targetRange;
    if (targetRange === null) return false;
    let parent2: Pinned<Dependency> | null;
    if (parent === null) {
      parent2 = null;
    } else {
      const parentNameHash = builderStringHash(parent.name);
      const parentName = buf.appendWithHash(parent.name, parentNameHash);
      const version = lockfileRange(parentName, parentNameHash, parent.range, false, buf, log);
      if (version instanceof ThrownInstallErrorError) return version;
      if (version === null) return false;
      parent2 = new Dependency(parentNameHash, parentName, version, internalBitFlagsDefault());
    }
    const isFlat = parent2 === null && targetRange.tag() === DependencyVersionTag.Uninitialized;
    const sliced = stringSliced(buf.append(value), buf.bytes.bytes());
    const version = parse<Log, u64>(name, nameHash, sliced.slice, sliced, log, null);
    if (version === null) return false;
    const dep = pinned(new Dependency(nameHash, name, version, internalBitFlagsDefault()));
    if (isFlat) this.map.put(nameHash, dep, autoContextHash_U64, autoContextEql_U64);
    else this.pushScoped(new ScopedOverride(parent2, targetRange, dep.moved()), buf.bytes.bytes());
    return true;
  }

  parseAppend(
    this: Pinned<OverrideMap>,
    pm: PackageManager,
    lockfileDependencies: Lasting<Pinned<Dependency>[]>,
    rootPackage: Pinned<Package<u64>>,
    log: Log,
    jsonSource: Pinned<Source>,
    workspaceNames: Pinned<WorkspaceMap>,
    expr: Expr,
    builder: Pinned<StringBuilder>,
  ): true | ThrownInstallErrorError {
    // only call parse once
    const field2 = fieldOf(expr);
    if (field2 === null) return true;
    const [field, rules] = field2;
    const ctx = pinned(new ParseContext(field, pm, lockfileDependencies, rootPackage, log, jsonSource, workspaceNames, builder));
    if (field === Field.Overrides) {
      const result = this.parseFromOverrides(ctx, rules.expr);
      if (result instanceof ThrownInstallErrorError) return result;
    } else {
      const result = this.parseFromResolutions(ctx, rules.expr);
      if (result instanceof ThrownInstallErrorError) return result;
    }
    return true;
  }

  /** https://docs.npmjs.com/cli/v9/configuring-npm/package-json#overrides */
  parseFromOverrides(this: Pinned<OverrideMap>, ctx: Pinned<ParseContext>, expr: Expr): true | ThrownInstallErrorError {
    if (!expr.isObject()) return new ThrownInstallErrorError(notAnObject(ctx, expr.loc));
    this.map.ensureUnusedCapacity(expr.propertyCount());
    return expr.tryForEachPropertyError((k, keyLoc, valueExpr) => {
      if (k.length === 0) {
        ctx.log.addWarningFmt(ctx.source, keyLoc, fieldMissingNameMessage(ctx.field));
        return true;
      }
      if (isCommentKey(k)) return true;
      const valueLoc = valueLocOfProperty(cowDeref_U8s(ctx.source.contents), keyLoc, valueExpr);
      const value = valueExpr.asUtf8StringLiteral();
      if (value !== null) {
        const result = this.parseStringRule(ctx, k, keyLoc, value, valueLoc);
        if (result instanceof ThrownInstallErrorError) return result;
        return true;
      }
      if (!valueExpr.isObject()) {
        ctx.log.addWarningFmt(ctx.source, valueLoc, `Invalid override value for "${formatted(f => escapeControlCharsFmt_BStr(k, f))}"`);
        return true;
      }
      const parentSelector = parsePackageSegment(k);
      if (parentSelector instanceof ThrownOverrideSelectorSelectorError) {
        const err = parentSelector.error;
        warnSelectorError(ctx, k, keyLoc, err);
        return true;
      }
      const parent = parseParent(ctx, keyLoc, parentSelector);
      if (parent === null) return true;
      const valueExprResult = valueExpr.tryForEachPropertyError((childKey, childKeyLoc, childValueExpr) => {
        if (isCommentKey(childKey)) return true;
        const childValueLoc = valueLocOfProperty(cowDeref_U8s(ctx.source.contents), childKeyLoc, childValueExpr);
        if (childValueExpr.isObject()) {
          warnSelectorError(ctx, childKey, childKeyLoc, SelectorError.TooDeep);
          return true;
        }
        const childValue = childValueExpr.asUtf8StringLiteral();
        if (childValue === null) {
          ctx.log.addWarningFmt(
            ctx.source,
            childValueLoc,
            `Invalid override value for "${formatted(f => escapeControlCharsFmt_BStr(childKey, f))}"`,
          );
          return true;
        }
        if (isText(childKey, ".")) {
          const putRule = this.putRule(ctx, null, parentSelector, keyLoc, childValue, childValueLoc);
          if (putRule instanceof ThrownInstallErrorError) return putRule;
          return true;
        }
        const selector = parseSelector(childKey);
        if (!(!(selector instanceof ThrownOverrideSelectorSelectorError) && selector.parent === null)) {
          if (!(selector instanceof ThrownOverrideSelectorSelectorError) && selector.parent !== null) {
            warnSelectorError(ctx, childKey, childKeyLoc, SelectorError.TooDeep);
            return true;
          }
          if (!(selector instanceof ThrownOverrideSelectorSelectorError)) unreachable();
          const err = selector.error;
          warnSelectorError(ctx, childKey, childKeyLoc, err);
          return true;
        }
        const target = selector.target;
        const putRule = this.putRule(ctx, parent, target, childKeyLoc, childValue, childValueLoc);
        if (putRule instanceof ThrownInstallErrorError) return putRule;
        return true;
      });
      if (valueExprResult instanceof ThrownInstallErrorError) return valueExprResult;
      return true;
    });
  }

  /**
   * yarn classic: https://classic.yarnpkg.com/lang/en/docs/selective-version-resolutions/
   * yarn berry: https://yarnpkg.com/configuration/manifest#resolutions
   */
  parseFromResolutions(this: Pinned<OverrideMap>, ctx: Pinned<ParseContext>, expr: Expr): true | ThrownInstallErrorError {
    if (!expr.isObject()) return new ThrownInstallErrorError(notAnObject(ctx, expr.loc));
    this.map.ensureUnusedCapacity(expr.propertyCount());
    return expr.tryForEachPropertyError((k, keyLoc, valueExpr) => {
      if (k.length === 0) {
        ctx.log.addWarningFmt(ctx.source, keyLoc, fieldMissingNameMessage(ctx.field));
        return true;
      }
      if (isCommentKey(k)) return true;
      const valueLoc = valueLocOfProperty(cowDeref_U8s(ctx.source.contents), keyLoc, valueExpr);
      const value = valueExpr.asUtf8StringLiteral();
      if (value === null) {
        ctx.log.addWarningFmt(ctx.source, valueLoc, `Invalid resolution value for "${formatted(f => escapeControlCharsFmt_BStr(k, f))}"`);
        return true;
      }
      const stringRule = this.parseStringRule(ctx, k, keyLoc, value, valueLoc);
      if (stringRule instanceof ThrownInstallErrorError) return stringRule;
      return true;
    });
  }

  parseStringRule(
    this: Pinned<OverrideMap>,
    ctx: Pinned<ParseContext>,
    key: Bytes,
    keyLoc: Loc,
    value: Bytes,
    valueLoc: Loc,
  ): true | ThrownInstallErrorError {
    const selector = parseSelector(key);
    if (selector instanceof ThrownOverrideSelectorSelectorError) {
      const err = selector.error;
      warnSelectorError(ctx, key, keyLoc, err);
      return true;
    }
    const { parent, target } = selector;
    let parent2: Pinned<Dependency> | null;
    if (parent === null) {
      parent2 = null;
    } else {
      const dependency = parseParent(ctx, keyLoc, parent);
      if (dependency !== null) parent2 = dependency;
      else return true;
    }
    return this.putRule(ctx, parent2, target, keyLoc, value, valueLoc);
  }

  putRule(
    this: Pinned<OverrideMap>,
    ctx: Pinned<ParseContext>,
    parent: Pinned<Dependency> | null,
    target: PackageSelector,
    keyLoc: Loc,
    value: Bytes,
    valueLoc: Loc,
  ): true | ThrownInstallErrorError {
    if (startsWithText(value, "patch:")) {
      // TODO(dylan-conway): apply .patch files to packages
      ctx.log.addWarningFmt(ctx.source, keyLoc, `Bun currently does not support patched package "${fieldJsonName(ctx.field)}"`);
      return true;
    }
    const nameHash = builderStringHash(target.name);
    const isFlat = parent === null && target.range.length === 0;
    const dep = parseOverrideValue(ctx, valueLoc, target.name, nameHash, value, isFlat);
    if (dep instanceof ThrownInstallErrorError) return dep;
    if (dep === null) return true;
    const targetRange = parseRange(ctx, keyLoc, dep.name, dep.nameHash, target.range, true);
    if (targetRange === null) return true;
    if (isFlat) {
      this.map.putAssumeCapacity(dep.nameHash, dep, autoContextHash_U64, autoContextEql_U64);
    } else {
      this.pushScoped(
        new ScopedOverride(parent !== null ? parent.clone() : null, targetRange, dep.moved()),
        ctx.builder.stringBytes.bytes(),
      );
    }
    return true;
  }
}

export const enum Field {
  Overrides,
  Resolutions,
}

/** Only one of the two fields is read: `"resolutions"` is ignored if `"overrides"` exists. */
export function fieldOf(root: Expr): [Field, Query] | null {
  let found: [Field, Query] | null = null;
  for (const item of [Field.Overrides, Field.Resolutions] as const) {
    const f = (field: Field): [Field, Query] | null => {
      const property = root.asProperty(bytesNear(fieldJsonName(field)));
      if (property === null) return null;
      return [field, property];
    };
    const field = f(item);
    if (field !== null) {
      found = field;
      break;
    }
  }
  return found;
}

function fieldLabel(self: Field): string {
  "use inline";
  if (self === Field.Overrides) return "override";
  return "resolution";
}

export function fieldJsonName(self: Field): string {
  "use inline";
  if (self === Field.Overrides) return "overrides";
  return "resolutions";
}

function fieldMissingNameMessage(self: Field): string {
  "use inline";
  if (self === Field.Overrides) return "Missing overridden package name";
  return "Missing resolution package name";
}

function isCommentKey(key: Bytes): boolean {
  return startsWithText(key, "//");
}

class ParseContext implements Value {
  constructor(
    readonly field: Field,
    readonly pm: PackageManager,
    public lockfileDependencies: Lasting<Pinned<Dependency>[]>,
    readonly rootPackage: Pinned<Package<u64>>,
    readonly log: Log,
    readonly source: Pinned<Source>,
    readonly workspaceNames: Pinned<WorkspaceMap>,
    readonly builder: Pinned<StringBuilder>,
  ) {}
}

/**
 * The location of the top-level rule for `name` in the root package.json. If there is none, the
 * location of the `"overrides"` or `"resolutions"` field.
 */
function ruleLoc(root: Expr, name: Bytes): Loc {
  const field = fieldOf(root);
  if (field !== null) {
    const rules = field[1];
    const property = rules.expr.asProperty(name);
    return property !== null ? property.loc : rules.loc;
  }
  return LOC_EMPTY;
}

/** A parent is selected by its installed version. A target is selected by how it is declared. */
function isSelectorRange(version: DependencyVersion, isTarget: boolean): boolean {
  "use inline";
  const x = version.value;
  if (x.kind === DependencyVersionValueKind.Npm) {
    const npm = x.value;
    return isTarget || !npm.isAlias;
  }
  if (x.kind === DependencyVersionValueKind.Catalog) return isTarget;
  return false;
}

function lockfileRange(
  name: SemverStringString,
  nameHash: u64,
  range: Bytes,
  isTarget: boolean,
  buf: Pinned<SemverStringBuf>,
  log: Log,
): DependencyVersion | null | ThrownInstallErrorError {
  if (range.length === 0) return DependencyVersion.default();
  const bufRange = buf.append(range);
  const sliced = stringSliced(bufRange, buf.bytes.bytes());
  const version = parse<Log, u64>(name, nameHash, sliced.slice, sliced, log, null);
  return version !== null && isSelectorRange(version, isTarget) ? version : null;
}

/** Re-parses like `Dependency.cloneIn` so a prerelease comparator does not keep pointing into the old buffer. */
function cloneRange(
  dep: Pinned<Dependency>,
  range: DependencyVersion,
  oldStringBytes: Bytes,
  newBuilder: Pinned<StringBuilder>,
): DependencyVersion {
  const literal = newBuilder.append<SemverStringString, typeof OfU642>(stringSlice(range.literal, oldStringBytes), OfU642);
  const sliced = stringSliced(literal, newBuilder.stringBytes.bytes());
  return parseWithTag(dep.name, dep.nameHash, sliced.slice, range.tag(), sliced, null, null) ?? DependencyVersion.default();
}

/** Installing with no rule applied would hide the typo. */
function notAnObject(ctx: Pinned<ParseContext>, loc: Loc): InstallErrorError {
  "use cold";
  const name = fieldJsonName(ctx.field);
  ctx.log.addErrorFmt(
    ctx.source,
    valueLocOf(ctx.source, loc),
    `"${name}" expects a map of package names to versions, e.g.\n  "${name}": {\n    "react": "18.2.0"\n  }`,
  );
  return { kind: ErrorKind.InvalidPackageJSON };
}

function warnSelectorError(ctx: Pinned<ParseContext>, key: Bytes, keyLoc: Loc, err: SelectorError): void {
  const source: Pinned<Source> | null = ctx.source;
  switch (err) {
    case SelectorError.EmptyName:
      ctx.log.addWarningFmt(source, keyLoc, fieldMissingNameMessage(ctx.field));
      return;
    case SelectorError.InvalidName:
      ctx.log.addWarningFmt(source, keyLoc, `invalid package name "${formatted(f => escapeControlCharsFmt_BStr(key, f))}"`);
      return;
    case SelectorError.TooDeep:
      ctx.log.addWarningFmt(source, keyLoc, `Bun currently only supports one level of nested "${fieldJsonName(ctx.field)}"`);
      return;
    default:
      ctx.log.addWarningFmt(source, keyLoc, `Missing version range after "${formatted(f => escapeControlCharsFmt_BStr(key, f))}"`);
      return;
  }
}

function parseParent(ctx: Pinned<ParseContext>, keyLoc: Loc, selector: PackageSelector): Pinned<Dependency> | null {
  const nameHash = builderStringHash(selector.name);
  const name = ctx.builder.append<SemverStringString, typeof OfU642>(selector.name, OfU642);
  const version = parseRange(ctx, keyLoc, name, nameHash, selector.range, false);
  if (version === null) return null;
  return new Dependency(nameHash, name, version, internalBitFlagsDefault());
}

function parseRange(
  ctx: Pinned<ParseContext>,
  keyLoc: Loc,
  name: SemverStringString,
  nameHash: u64,
  range: Bytes,
  isTarget: boolean,
): DependencyVersion | null {
  if (range.length === 0) return DependencyVersion.default();
  const appended = ctx.builder.append<SemverStringString, typeof OfU642>(range, OfU642);
  const sliced = stringSliced(appended, ctx.builder.stringBytes.bytes());
  const version = parse<Log, u64>(name, nameHash, sliced.slice, sliced, ctx.log, null);
  if (version !== null && isSelectorRange(version, isTarget)) return version;
  ctx.log.addWarningFmt(
    ctx.source,
    keyLoc,
    `Invalid version range "${formatted(f => escapeControlCharsFmt_BStr(range, f))}" for "${formatted(f => escapeControlCharsFmt_BStr(stringSlice(name, ctx.builder.stringBytes.bytes()), f))}"`,
  );
  return null;
}

/** The rule is always stored under `key`; a `$ref` value only supplies the version spec (npm/pnpm semantics). */
function parseOverrideValue(
  ctx: Pinned<ParseContext>,
  loc: Loc,
  key: Bytes,
  nameHash: u64,
  value: Bytes,
  registerAliases: boolean,
): Pinned<Dependency> | null | ThrownInstallErrorError {
  const field = fieldLabel(ctx.field);
  if (value.length === 0) {
    ctx.log.addWarningFmt(ctx.source, loc, `Missing ${field} value`);
    return null;
  }
  if (isText(value, "-")) {
    ctx.log.addWarningFmt(ctx.source, loc, `Removing "${formatted(f => escapeControlCharsFmt_BStr(key, f))}" with "-" is not supported`);
    return null;
  }
  const name = ctx.builder.append<SemverStringString, typeof OfU642>(key, OfU642);
  // https://docs.npmjs.com/cli/v9/configuring-npm/package-json#overrides
  let literal: SemverStringString;
  if (value[0] === ch("$")) {
    const refName = cut(value, 1);
    const refNameStr = stringInit(refName, refName);
    // The spec the root declares for `refName`, as written: a range `Package.parse` linked
    // to a workspace is still that range here (and in bun.lock), and the root's `workspaces`
    // entries are not declarations.
    const all = ctx.rootPackage.dependencies.get(ctx.lockfileDependencies);
    const found =
      all.find(item => !behaviorIsWorkspace(item.behavior) && stringEql(item.name, refNameStr, ctx.builder.stringBytes.bytes(), refName)) ??
      null;
    const rootRef = found !== null ? found.version.literal : null;
    if (rootRef !== null) {
      literal = rootRef;
    } else {
      const literal2 = caught(() => workspaceRefLiteral(ctx.pm, ctx.log, ctx.source, ctx.workspaceNames, refName), ThrownAmbiguous);
      if (!(literal2 instanceof ThrownAmbiguous) && literal2 !== null) {
        literal = ctx.builder.append<SemverStringString, typeof OfU642>(literal2.bytes(), OfU642);
      } else {
        if (!(literal2 instanceof ThrownAmbiguous) && literal2 === null) {
          ctx.log.addWarningFmt(
            ctx.source,
            loc,
            `Could not resolve "${formatted(f => escapeControlCharsFmt_BStr(value, f))}": "${formatted(f => escapeControlCharsFmt_BStr(refName, f))}" is not in dependencies`,
          );
          return null;
        }
        ctx.log.addWarningFmt(
          ctx.source,
          loc,
          `Could not resolve "${formatted(f => escapeControlCharsFmt_BStr(value, f))}": workspaces declare different versions of "${formatted(f => escapeControlCharsFmt_BStr(refName, f))}"`,
        );
        return null;
      }
    }
  } else {
    literal = ctx.builder.append<SemverStringString, typeof OfU642>(value, OfU642);
  }
  const sliced = stringSliced(literal, ctx.builder.stringBytes.bytes());
  const aliasRegistry = registerAliases ? ctx.pm : null;
  const version = dependencyParse(name, nameHash, sliced.slice, sliced, ctx.log, aliasRegistry);
  if (version === null) {
    ctx.log.addWarningFmt(ctx.source, loc, `Invalid ${field} value "${formatted(f => escapeControlCharsFmt_BStr(value, f))}"`);
    return null;
  }
  return new Dependency(nameHash, name, version, internalBitFlagsDefault());
}

/** First string-valued entry for `name` across the four dependency sections of a package.json object. */
function declaredDependency(root: Expr, name: Bytes): Expr | null {
  let found: Expr | null = null;
  for (const item of [DEPENDENCY_GROUP_FOUR[0], DEPENDENCY_GROUP_FOUR[1], DEPENDENCY_GROUP_FOUR[2], DEPENDENCY_GROUP_FOUR[3]] as const) {
    const expr = root.get(item.prop);
    const expr2 = expr !== null ? expr.get(name) : null;
    if (expr2 !== null && expr2.asUtf8StringLiteral() !== null) {
      found = expr2;
      break;
    }
  }
  return found;
}

function workspaceRefLiteral(
  pm: PackageManager,
  log: Log,
  source: Pinned<Source>,
  workspaceNames: Pinned<WorkspaceMap>,
  refName: Bytes,
): Pinned<Buf> | null {
  if (workspaceNames.count() === 0) return null;
  const rootDir = packageJsonDir(source);
  let found: Pinned<Buf> | null = null;
  for (const relativeDir of workspaceNames.keys()) {
    const self = pinned(GenericPath.resolve([rootDir, relativeDir, letters("package.json")]));
    const entry = pm.workspacePackageJsonCache.getWithPath(log, self.asSlice(), new GetJSONOptions(false, true));
    if (entry.kind !== GetResultKind.Entry) continue;
    const entry2 = entry.value;
    const declared = declaredDependency(entry2.root, refName);
    if (declared === null) continue;
    const literal = declared.asUtf8StringLiteral();
    if (literal === null) continue;
    const buf = found;
    if (buf === null) {
      found = Buf.of(literal);
    } else {
      if (buf === null || !isSame(buf.bytes(), literal)) throw new ThrownAmbiguous(true);
    }
  }
  return found;
}

class ThrownAmbiguous {
  constructor(readonly error: true) {}
}

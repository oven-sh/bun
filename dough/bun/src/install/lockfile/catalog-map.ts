"use on demand";
"use among threads";
import { Buf, stripPrefix } from "../../../rust/buf.ts";
import { type Bytes, isSame, isText } from "../../../rust/bytes.ts";
import { formatted } from "../../../rust/formatting.ts";
import { aim } from "../../../rust/pointers.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { ch, letters, u64 } from "dough";
import type { EObject } from "../../ast/e.ts";
import { DataKind, type Expr } from "../../ast/expr.ts";
import type { Property } from "../../ast/g.ts";
import type { Log, Source } from "../../ast/index.ts";
import { storeRefAsPtr } from "../../ast/nodes.ts";
import { escapeControlCharsFmt_BStr } from "../../bun-core/fmt.ts";
import {
  ArrayHashMap,
  AutoContext,
  arrayHashMapSemverStringStringResolverHooksDependencyAutoContextDefault_Default,
} from "../../collections/array-hash-map.ts";
import { vecSlice } from "../../collections/vec-ext.ts";
import { OfU642 } from "../../common/manuals.ts";
import {
  BEHAVIOR_OPTIONAL,
  Dependency,
  type DependencyVersion,
  DependencyVersionTag,
  DependencyVersionValueKind,
  NpmInfo,
  behaviorIsPeer,
  internalBitFlagsDefault,
} from "../../install-types/resolver-hooks.ts";
import { dependencyCloneIn, dependencyParse, dependencySplitNameAndMaybeVersion, trimLiteral, withoutNpmProtocol } from "../dependency.ts";
import { ErrorKind, ThrownInstallErrorError } from "../error.ts";
import type { Lockfile, StringBuilder } from "../lockfile.ts";
import type { Buffers } from "./buffers.ts";
import type { PackageManager } from "../package-manager/process-dependency-list.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { valueLocOfProperty } from "../../parsers/json.ts";
import {
  ArrayHashContext,
  STRING_EMPTY,
  type SemverStringBuf,
  type SemverStringString,
  SlicedString,
  builderStringHash,
  stringInit,
  stringIsEmpty,
  stringOrder,
  stringSlice,
  stringSliced,
} from "../../semver/index.ts";
import { parse } from "../../semver/semver-query.ts";

export class CatalogMap implements Value {
  constructor(
    readonly default_: Inline<Pinned<ArrayHashMap<SemverStringString, Pinned<Dependency>>>>,
    readonly groups: Inline<Pinned<ArrayHashMap<SemverStringString, Pinned<ArrayHashMap<SemverStringString, Pinned<Dependency>>>>>>,
  ) {}

  become(this: Pinned<CatalogMap>, other: CatalogMap): void {
    this.default_.become(other.default_);
    this.groups.become(other.groups);
  }

  moved(): CatalogMap {
    return new CatalogMap(this.default_.moved(), this.groups.moved());
  }

  static default(): CatalogMap {
    "use inline";
    return new CatalogMap(
      ArrayHashMap.default2<SemverStringString, Pinned<Dependency>, AutoContext, typeof AutoContext>(AutoContext),
      ArrayHashMap.default2<
        SemverStringString,
        Pinned<ArrayHashMap<SemverStringString, Pinned<Dependency>>>,
        AutoContext,
        typeof AutoContext
      >(AutoContext),
    );
  }

  hasAny(this: Pinned<CatalogMap>): boolean {
    "use inline";
    return this.default_.count() > 0 || this.groups.count() > 0;
  }

  /** `catalog:` and `catalog:default` name the same catalog. */
  static sameName(a: Bytes, b: Bytes): boolean {
    "use inline";
    return isSame(a, b) || ((a.length === 0 || isText(a, "default")) && (b.length === 0 || isText(b, "default")));
  }

  /** `(None, i)` indexes `default`, `(Some(g), i)` indexes `groups`; the default catalog is looked up under both spellings, the one matching `catalogName` first. */
  locate(this: Pinned<CatalogMap>, stringBuf: Bytes, catalogName: Bytes, depName: Bytes): [usize | null, usize] | null {
    const hasDefault = this.default_.count() > 0;
    const hasGroups = this.groups.count() > 0;
    if (!hasDefault && !hasGroups) return null;
    const depKey = stringInit(depName, depName);
    const depCtx = new ArrayHashContext(depName, stringBuf);
    const depHash = depCtx.hash(depKey);
    if (catalogName.length === 0) {
      const f = (): [usize | null, usize] | null => {
        if (!hasDefault) return null;
        const map = this.default_;
        const indexAdaptedRaw = map.getIndexAdaptedRaw(depHash, (existing, i) => depCtx.eql(depKey, existing, i));
        return indexAdaptedRaw !== null ? [null, indexAdaptedRaw] : null;
      };
      const f2 = f();
      if (f2 !== null) return f2;
      const f22 = (name: Bytes): [usize | null, usize] | null => {
        if (!hasGroups) return null;
        const ctx = new ArrayHashContext(name, stringBuf);
        const g = this.groups.getIndexAdapted(stringInit(name, name), ctx);
        if (g === null) return null;
        const map = this.groups.getValues<
          Pinned<ArrayHashMap<SemverStringString, Pinned<Dependency>>>,
          Vec<Pinned<ArrayHashMap<SemverStringString, Pinned<Dependency>>>>,
          Pinned<ArrayHashMap<SemverStringString, Pinned<Dependency>>>
        >()[g];
        const i = map.getIndexAdaptedRaw(depHash, (existing, i) => depCtx.eql(depKey, existing, i));
        if (i === null) return null;
        return [g, i];
      };
      return f22(letters("default"));
    }
    const f = (name: Bytes): [usize | null, usize] | null => {
      if (!hasGroups) return null;
      const ctx = new ArrayHashContext(name, stringBuf);
      const g = this.groups.getIndexAdapted(stringInit(name, name), ctx);
      if (g === null) return null;
      const map = this.groups.getValues<
        Pinned<ArrayHashMap<SemverStringString, Pinned<Dependency>>>,
        Vec<Pinned<ArrayHashMap<SemverStringString, Pinned<Dependency>>>>,
        Pinned<ArrayHashMap<SemverStringString, Pinned<Dependency>>>
      >()[g];
      const i = map.getIndexAdaptedRaw(depHash, (existing, i) => depCtx.eql(depKey, existing, i));
      if (i === null) return null;
      return [g, i];
    };
    const catalogNameF = f(catalogName);
    if (catalogNameF !== null) return catalogNameF;
    let x: [usize | null, usize] | null | undefined;
    if (isText(catalogName, "default")) {
      const f2 = (): [usize | null, usize] | null => {
        if (!hasDefault) return null;
        const map = this.default_;
        const i = map.getIndexAdaptedRaw(depHash, (existing, i) => depCtx.eql(depKey, existing, i));
        return i !== null ? [null, i] : null;
      };
      x = f2();
    } else {
      x = undefined;
    }
    return x !== undefined ? x : null;
  }

  find(this: Pinned<CatalogMap>, stringBuf: Bytes, catalogName: Bytes, depName: Bytes): Pinned<Dependency> | null {
    const locate = this.locate(stringBuf, catalogName, depName);
    if (locate === null) return null;
    const [group, i] = locate;
    const map =
      group !== null
        ? this.groups.getValues<
            Pinned<ArrayHashMap<SemverStringString, Pinned<Dependency>>>,
            Vec<Pinned<ArrayHashMap<SemverStringString, Pinned<Dependency>>>>,
            Pinned<ArrayHashMap<SemverStringString, Pinned<Dependency>>>
          >()[group]
        : this.default_;
    return map.getValues<Pinned<Dependency>, Vec<Pinned<Dependency>>, Pinned<Dependency>>()[i];
  }

  getRef(
    this: Pinned<CatalogMap>,
    stringBuf: Bytes,
    catalogName: SemverStringString,
    depName: SemverStringString,
  ): Pinned<Dependency> | null {
    "use inline";
    return this.find(stringBuf, stringSlice(catalogName, stringBuf), stringSlice(depName, stringBuf));
  }

  get(
    this: Pinned<CatalogMap>,
    lockfile: Lockfile,
    catalogName: SemverStringString,
    depName: SemverStringString,
  ): Pinned<Dependency> | null {
    "use inline";
    const ref = this.getRef(lockfile.buffers.stringBytes.bytes(), catalogName, depName);
    return ref !== null ? ref.clone() : null;
  }

  /**
   * For `bun update --latest`. The map is cloned by parsing the literals again, so the entry
   * gets a real literal.
   */
  steerToLatest(this: Pinned<CatalogMap>, stringBuf: Pinned<SemverStringBuf>, catalogName: Bytes, depName: Bytes): void {
    const locate = this.locate(stringBuf.bytes.bytes(), catalogName, depName);
    if (locate === null) return;
    const [group, i] = locate;
    const map = group !== null ? this.groups.valuesMut()[group] : this.default_;
    const entry = map.valuesMut()[i];
    const tag = entry.version.tag();
    if (!(tag === DependencyVersionTag.Npm || tag === DependencyVersionTag.DistTag)) return;
    const declared = trimLiteral(stringSlice(entry.version.literal, stringBuf.bytes.bytes()));
    const declared2 = withoutNpmProtocol(declared);
    const latest = pinned(new Buf());
    const target = stripPrefix(declared2, "npm:");
    if (target !== null) {
      const name = dependencySplitNameAndMaybeVersion(target)[0];
      latest.addShort(0x3a6d706en, 4);
      latest.add(name);
      latest.push(ch("@"));
    }
    latest.addShort(0x74736574616cn, 6);
    const literal = stringBuf.append(latest.bytes());
    const sliced = stringSliced(literal, stringBuf.bytes.bytes());
    const version = dependencyParse<u64, Log | null>(entry.name, entry.nameHash, sliced.slice, sliced, null, null);
    if (version !== null) entry.version = version;
  }

  resolveRange(this: Pinned<CatalogMap>, stringBuf: Bytes, dep: Pinned<Dependency>): DependencyVersion {
    const x = dep.version.value;
    if (x.kind !== DependencyVersionValueKind.Catalog) return dep.version;
    const catalog = x.value;
    const entry = this.getRef(stringBuf, catalog, dep.name);
    if (entry !== null) return entry.version;
    return dep.version;
  }

  /** Only the root and its workspaces may reference catalogs; elsewhere a `catalog:` dependency is left unresolvable and a `catalog:` peer becomes an optional `*` peer, binding to whatever the importer provides. */
  static stripReference(dep: Pinned<Dependency>): void {
    if (dep.version.tag() !== DependencyVersionTag.Catalog) return;
    if (!behaviorIsPeer(dep.behavior)) {
      dep.version = dep.version.withValue({ kind: DependencyVersionValueKind.Uninitialized });
      return;
    }
    const star = pinned(parse(letters("*"), SlicedString.init(letters("*"), letters("*"))));
    dep.behavior |= BEHAVIOR_OPTIONAL;
    dep.version = dep.version.withValue({
      kind: DependencyVersionValueKind.Npm,
      value: new NpmInfo(dep.name, star.moved(), false),
    });
  }

  getOrPutGroup(
    this: Pinned<CatalogMap>,
    buf: Bytes,
    catalogName: SemverStringString,
  ): Pinned<ArrayHashMap<SemverStringString, Pinned<Dependency>>> {
    "use inline";
    if (stringIsEmpty(catalogName)) return this.default_;
    return CatalogMap.getOrPutNamedGroup(this.groups, buf, catalogName);
  }

  static getOrPutNamedGroup(
    groups: Pinned<ArrayHashMap<SemverStringString, Pinned<ArrayHashMap<SemverStringString, Pinned<Dependency>>>>>,
    buf: Bytes,
    catalogName: SemverStringString,
  ): Pinned<ArrayHashMap<SemverStringString, Pinned<Dependency>>> {
    const entry = pinned(
      groups.getOrPutAdapted(catalogName, ctx(buf), arrayHashMapSemverStringStringResolverHooksDependencyAutoContextDefault_Default),
    );
    if (!entry.foundExisting) {
      const to = entry.keyPtr;
      aim<[u64]>(to, catalogName);
      entry.valuePtr.become(ArrayHashMap.default2<SemverStringString, Pinned<Dependency>, AutoContext, typeof AutoContext>(AutoContext));
    }
    return entry.valuePtr;
  }

  parseAppend(
    this: Pinned<CatalogMap>,
    pm: PackageManager,
    log: Log,
    source: Pinned<Source>,
    expr: Expr,
    builder: Pinned<StringBuilder>,
  ): boolean | ThrownInstallErrorError {
    let foundAny: boolean = false;
    const defaultCatalog = expr.get(letters("catalog"));
    if (defaultCatalog !== null) {
      const group = this.getOrPutGroup(builder.stringBytes.bytes(), STRING_EMPTY);
      foundAny = true;
      CatalogMap.parseAppendGroup(group, pm, log, source, defaultCatalog, builder);
    }
    const catalogs = expr.get(letters("catalogs"));
    if (catalogs !== null) {
      foundAny = true;
      catalogs.tryForEachProperty((catalogNameStr, given, catalogValue) => {
        const catalogName = builder.append<SemverStringString, typeof OfU642>(catalogNameStr, OfU642);
        const group = this.getOrPutGroup(builder.stringBytes.bytes(), catalogName);
        CatalogMap.parseAppendGroup(group, pm, log, source, catalogValue, builder);
      });
    }
    // `this.default` is only fed by the singular `catalog` object; `catalogs.default` lands in `groups`.
    if (this.default_.count() > 0) {
      const exprLetters = expr.get(letters("catalogs"));
      const defaultGroup = exprLetters !== null ? exprLetters.get(letters("default")) : null;
      if (defaultGroup !== null) {
        const buf = builder.stringBytes.bytes();
        const singular = this.default_;
        let conflict: boolean = false;
        defaultGroup.forEachProperty((depName, keyLoc, given) => {
          const ctx = new ArrayHashContext(depName, buf);
          if (singular.getIndexAdapted(stringInit(depName, depName), ctx) !== null) {
            log.addErrorFmt<Pinned<Source> | null>(
              source,
              keyLoc,
              `"${formatted(f => escapeControlCharsFmt_BStr(depName, f))}" is defined in both "catalog" and "catalogs.default"; keep one of them`,
            );
            conflict = true;
            return;
          }
        });
        if (conflict) return new ThrownInstallErrorError({ kind: ErrorKind.InstallFailed });
      }
    }
    return foundAny;
  }

  static parseAppendGroup(
    group: Pinned<ArrayHashMap<SemverStringString, Pinned<Dependency>>>,
    pm: PackageManager,
    log: Log,
    source: Pinned<Source>,
    catalog: Expr,
    builder: Pinned<StringBuilder>,
  ): void {
    catalog.tryForEachProperty((depNameStr, keyLoc, value) => {
      const depNameHash = builderStringHash(depNameStr);
      const depName = builder.append<SemverStringString, typeof OfU642>(depNameStr, OfU642);
      const versionStr = value.asUtf8StringLiteral();
      if (versionStr === null) return;
      const versionLiteral = builder.append<SemverStringString, typeof OfU642>(versionStr, OfU642);
      const buf = builder.stringBytes.bytes();
      const versionSliced = stringSliced(versionLiteral, buf);
      const version = dependencyParse(depName, depNameHash, versionSliced.slice, versionSliced, log, pm);
      if (version === null) {
        log.addError(source, valueLocOfProperty(cowDeref_U8s(source.contents), keyLoc, value), letters("Invalid dependency version"));
        return;
      }
      const buf2 = builder.stringBytes.bytes();
      const entry = pinned(group.getOrPutAdapted(depName, ctx(buf2), Dependency.default));
      if (entry.foundExisting) {
        log.addError(source, keyLoc, letters("Duplicate catalog"));
        return;
      }
      const to = entry.keyPtr;
      aim<[u64]>(to, depName);
      entry.valuePtr.become(new Dependency(depNameHash, depName, version, internalBitFlagsDefault()));
    });
  }

  static fromPnpmLockfile(catalogs: Pinned<CatalogMap>, log: Log, catalogsObj: EObject, stringBuf: Pinned<SemverStringBuf>): void {
    for (const prop of vecSlice<Vec<Pinned<Property>>, Pinned<Property>>(catalogsObj.properties)) {
      const key = prop.key!;
      const value = prop.value!;
      const groupNameStr = key.asUtf8StringLiteral();
      if (groupNameStr === null) throw new ThrownCatalogMapFromPnpmLockfileError(FromPnpmLockfileError.InvalidPnpmLockfile);
      const data = value.data;
      if (data.kind !== DataKind.EObject) continue;
      const entriesObj = data.value;
      if (isText(groupNameStr, "default")) {
        putEntriesFromPnpmLockfile(catalogs.default_, log, storeRefAsPtr<EObject>(entriesObj)!, stringBuf);
      } else {
        const groupName = stringBuf.append(groupNameStr);
        const group = catalogs.getOrPutGroup(stringBuf.bytes.bytes(), groupName);
        putEntriesFromPnpmLockfile(group, log, storeRefAsPtr<EObject>(entriesObj)!, stringBuf);
      }
    }
  }

  /** pnpm-lock.yaml has only the entries in use, and every default catalog under `default`. */
  putMissingFromPnpmWorkspace(
    this: Pinned<CatalogMap>,
    catalogObj: Expr | null,
    catalogsObj: Expr | null,
    stringBuf: Pinned<SemverStringBuf>,
  ): void {
    if (catalogObj !== null) putDeclaredEntries(this.default_, null, catalogObj, stringBuf);
    if (catalogsObj === null) return;
    const { default_, groups } = this;
    catalogsObj.tryForEachProperty((groupNameStr, given, declared) => {
      const groupName = stringBuf.append(groupNameStr);
      const group = CatalogMap.getOrPutNamedGroup(groups, stringBuf.bytes.bytes(), groupName);
      // `catalogs.default` in package.json is a named group, so the entries of `default` are
      // moved there.
      const recorded = isText(groupNameStr, "default") ? default_ : null;
      putDeclaredEntries(group, recorded, declared, stringBuf);
    });
  }

  sort(this: Pinned<CatalogMap>, buffers: Pinned<Buffers>): void {
    const buf = buffers.stringBytes.bytes();
    const depLessThan = (given: Lasting<SemverStringString[]>, deps: Lasting<Pinned<Dependency>[]>, l: usize, r: usize): boolean =>
      stringOrder(deps[l].name, deps[r].name, buf, buf) === -1;
    this.default_.sort(depLessThan);
    for (const catalog of this.groups.valuesMut()) catalog.sort(depLessThan);
    this.groups.sort(
      (
        names: Lasting<SemverStringString[]>,
        given: Lasting<Pinned<ArrayHashMap<SemverStringString, Pinned<Dependency>>>[]>,
        l: usize,
        r: usize,
      ): boolean => stringOrder(names[l], names[r], buf, buf) === -1,
    );
  }

  clone<PM>(
    this: Pinned<CatalogMap>,
    pm: PM,
    oldBuf: Bytes,
    builder: Pinned<StringBuilder>,
    cloneWithDifferentBuffers: (
      resolverHooksDependency: Pinned<Dependency>,
      packageManager: PM,
      nameBuf: Bytes,
      versionBuf: Bytes,
      builder: Pinned<StringBuilder>,
    ) => Pinned<Dependency> | ThrownInstallErrorError,
  ): Pinned<CatalogMap> | ThrownInstallErrorError {
    const newCatalog = pinned(CatalogMap.default());
    newCatalog.default_.ensureTotalCapacity(this.default_.count());
    // Per insert, finish the `&mut builder` appends FIRST, then snapshot
    // the buffer for the hash/eql closures. Snapshotting once up-front would freeze
    // the slice length pre-append and OOB-panic on any non-inline key.
    const all = this.default_.getKeys();
    const values = this.default_.getValues<Pinned<Dependency>, Vec<Pinned<Dependency>>, Pinned<Dependency>>();
    const count = Math.min(all.length, values.length);
    for (let i = 0; i < count; i++) {
      const depName = all[i];
      const dep = values[i];
      const newKey = builder.append<SemverStringString, typeof OfU642>(stringSlice(depName, oldBuf), OfU642);
      const newVal = dependencyCloneIn(dep, pm, oldBuf, builder, cloneWithDifferentBuffers);
      if (newVal instanceof ThrownInstallErrorError) return newVal;
      const buf = builder.stringBytes.bytes();
      newCatalog.default_.putAssumeCapacityContext(
        newKey,
        newVal,
        k => ctx(buf).hash(k),
        (a, b, i2) => ctx(buf).eql(a, b, i2),
      );
    }
    newCatalog.groups.ensureTotalCapacity(this.groups.count());
    const keys = this.groups.getKeys();
    const values2 = this.groups.getValues<
      Pinned<ArrayHashMap<SemverStringString, Pinned<Dependency>>>,
      Vec<Pinned<ArrayHashMap<SemverStringString, Pinned<Dependency>>>>,
      Pinned<ArrayHashMap<SemverStringString, Pinned<Dependency>>>
    >();
    const count2 = Math.min(keys.length, values2.length);
    for (let i = 0; i < count2; i++) {
      const catalogName = keys[i];
      const deps = values2[i];
      const newGroup = pinned(ArrayHashMap.default2<SemverStringString, Pinned<Dependency>, AutoContext, typeof AutoContext>(AutoContext));
      newGroup.ensureTotalCapacity(deps.count());
      const depsKeys = deps.getKeys();
      const values = deps.getValues<Pinned<Dependency>, Vec<Pinned<Dependency>>, Pinned<Dependency>>();
      const count = Math.min(depsKeys.length, values.length);
      for (let i2 = 0; i2 < count; i2++) {
        const depName = depsKeys[i2];
        const dep = values[i2];
        const newKey = builder.append<SemverStringString, typeof OfU642>(stringSlice(depName, oldBuf), OfU642);
        const newVal = dependencyCloneIn(dep, pm, oldBuf, builder, cloneWithDifferentBuffers);
        if (newVal instanceof ThrownInstallErrorError) return newVal;
        const buf = builder.stringBytes.bytes();
        newGroup.putAssumeCapacityContext(
          newKey,
          newVal,
          k => ctx(buf).hash(k),
          (a, b, i3) => ctx(buf).eql(a, b, i3),
        );
      }
      const newName = builder.append<SemverStringString, typeof OfU642>(stringSlice(catalogName, oldBuf), OfU642);
      const buf = builder.stringBytes.bytes();
      newCatalog.groups.putAssumeCapacityContext(
        newName,
        newGroup,
        k => ctx(buf).hash(k),
        (a, b, i2) => ctx(buf).eql(a, b, i2),
      );
    }
    return newCatalog;
  }
}

/** The lockfile's string buffer for both arg & existing sides. */
function ctx(buf: Bytes): ArrayHashContext {
  return new ArrayHashContext(buf, buf);
}

export const enum FromPnpmLockfileError {
  OutOfMemory,
  InvalidPnpmLockfile,
}

function putEntriesFromPnpmLockfile(
  catalogMap: Pinned<ArrayHashMap<SemverStringString, Pinned<Dependency>>>,
  log: Log,
  entriesObj: EObject,
  stringBuf: Pinned<SemverStringBuf>,
): void {
  for (const entryProp of vecSlice<Vec<Pinned<Property>>, Pinned<Property>>(entriesObj.properties)) {
    const key = entryProp.key!;
    const value = entryProp.value!;
    const depNameStr = key.asUtf8StringLiteral();
    if (depNameStr === null) throw new ThrownCatalogMapFromPnpmLockfileError(FromPnpmLockfileError.InvalidPnpmLockfile);
    const depNameHash = builderStringHash(depNameStr);
    const depName = stringBuf.appendWithHash(depNameStr, depNameHash);
    const specifier = value.get(letters("specifier"));
    if (specifier === null) throw new ThrownCatalogMapFromPnpmLockfileError(FromPnpmLockfileError.InvalidPnpmLockfile);
    const versionStr = specifier.asUtf8StringLiteral();
    if (versionStr === null) throw new ThrownCatalogMapFromPnpmLockfileError(FromPnpmLockfileError.InvalidPnpmLockfile);
    const dep = parseEntry(depName, depNameHash, versionStr, log, stringBuf);
    if (dep === null) throw new ThrownCatalogMapFromPnpmLockfileError(FromPnpmLockfileError.InvalidPnpmLockfile);
    const buf = stringBuf.bytes.bytes();
    const entry = pinned(catalogMap.getOrPutAdapted(depName, ctx(buf), Dependency.default));
    if (entry.foundExisting) throw new ThrownCatalogMapFromPnpmLockfileError(FromPnpmLockfileError.InvalidPnpmLockfile);
    const to = entry.keyPtr;
    aim<[u64]>(to, depName);
    entry.valuePtr.become(dep);
  }
}

/** Recorded entries are kept as recorded. The next install reports an entry that doesn't parse. */
function putDeclaredEntries(
  group: Pinned<ArrayHashMap<SemverStringString, Pinned<Dependency>>>,
  lockfileDefault: Pinned<ArrayHashMap<SemverStringString, Pinned<Dependency>>> | null,
  declared: Expr,
  stringBuf: Pinned<SemverStringBuf>,
): void {
  declared.tryForEachProperty((depNameStr, given, specifier) => {
    const depNameHash = builderStringHash(depNameStr);
    const depName = stringBuf.appendWithHash(depNameStr, depNameHash);
    const buf = stringBuf.bytes.bytes();
    if (group.containsAdapted(depName, ctx(buf))) return;
    let dependency: Pinned<Dependency> | null;
    if (lockfileDefault !== null) {
      const f = (lockfileDefault: Pinned<ArrayHashMap<SemverStringString, Pinned<Dependency>>>): Pinned<Dependency> | null => {
        const i = lockfileDefault.getIndexAdapted(depName, ctx(buf));
        if (i === null) return null;
        return lockfileDefault.swapRemoveAt_2(i)[1];
      };
      dependency = f(lockfileDefault);
    } else {
      dependency = null;
    }
    let dep: Pinned<Dependency>;
    if (dependency !== null) {
      dep = dependency;
    } else {
      const specifierStr = specifier.asUtf8StringLiteral();
      if (specifierStr === null) return;
      const dep2 = parseEntry(depName, depNameHash, specifierStr, null, stringBuf);
      if (dep2 === null) return;
      dep = dep2;
    }
    const buf2 = stringBuf.bytes.bytes();
    const entry = pinned(group.getOrPutAdapted(depName, ctx(buf2), Dependency.default));
    const to = entry.keyPtr;
    aim<[u64]>(to, depName);
    entry.valuePtr.become(dep);
  });
}

/** `depName` is already in `stringBuf`. Returns `null` if `specifier` isn't a dependency version. */
function parseEntry(
  depName: SemverStringString,
  depNameHash: u64,
  specifier: Bytes,
  log: Log | null,
  stringBuf: Pinned<SemverStringBuf>,
): Pinned<Dependency> | null {
  const version = stringBuf.append(specifier);
  const versionSliced = stringSliced(version, stringBuf.bytes.bytes());
  const version2 = dependencyParse(depName, depNameHash, versionSliced.slice, versionSliced, log, null);
  if (version2 === null) return null;
  return new Dependency(depNameHash, depName, version2, internalBitFlagsDefault());
}

export class ThrownCatalogMapFromPnpmLockfileError {
  constructor(readonly error: FromPnpmLockfileError) {}
}

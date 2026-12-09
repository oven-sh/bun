"use on demand";
"use among threads";
import { Buf, stripPrefix } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, cut, isAsciiDigit, isSame, isText, kept, startsWithText } from "../../../rust/bytes.ts";
import { Ref, holdsFor, isSomeAnd } from "../../../rust/core.ts";
import { Formatter, formatted } from "../../../rust/formatting.ts";
import { addAsUtf8 } from "../../../rust/highway.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { ch, letters, subarray, swap, u64 } from "dough";
import { EArray, EObject, EString } from "../../ast/e.ts";
import {
  type Data,
  DataKind,
  Expr,
  type Query,
  dataAsEObjectMut,
  dataEArrayMut,
  dataEObject,
  dataEObjectMut,
  dataEString,
} from "../../ast/expr.ts";
import { Property, PropertyKind } from "../../ast/g.ts";
import { LOC_EMPTY, PROPERTY_NONE } from "../../ast/index.ts";
import { storeRefAsPtr, storeRefEq } from "../../ast/nodes.ts";
import { MetadataKind } from "../../ast/ts.ts";
import { astAllocVec, trim } from "../../bun-alloc/index.ts";
import { escapeControlCharsFmt_RedactedBStr, forTerminal } from "../../bun-core/fmt.ts";
import { crash } from "../../bun-core/global.ts";
import { errGeneric } from "../../bun-core/output.ts";
import { WHITESPACE_CHARS, indexOfAny } from "../../bun-core/string/immutable.ts";
import { StringArrayHashMap } from "../../collections/array-hash-map.ts";
import { vecAppend2, vecFromSlice, vecLenU32, vecSlice, vecSliceMut } from "../../collections/vec-ext.ts";
import { vecUsizeDefault } from "../../common/answers.ts";
import { ownIntoDataStore } from "../../common/traits.ts";
import {
  DEPENDENCY_GROUP_DEPENDENCIES,
  DEPENDENCY_GROUP_DEV,
  DEPENDENCY_GROUP_FOUR,
  DEPENDENCY_GROUP_OPTIONAL,
  DEPENDENCY_GROUP_PEER,
  type Dependency,
  type DependencyGroup,
  DependencyVersionTag,
  DependencyVersionValueKind,
  INVALID_PACKAGE_ID,
  behaviorIsPeer,
} from "../../install-types/resolver-hooks.ts";
import {
  dependencySplitNameAndMaybeVersion,
  dependencyVersionTagInfer,
  dependencyVersionTagIsNpm,
  trimLiteral,
  withoutNpmProtocol,
} from "../dependency.ts";
import type { Lockfile } from "../lockfile.ts";
import { CatalogMap } from "../lockfile/catalog-map.ts";
import { multiArrayListItemsDependencies, multiArrayListItemsResolution, multiArrayListItemsResolutions } from "../lockfile/package.ts";
import { CatalogUpdateInfo, PackageUpdateInfo, Subcommand, logMut } from "../package-manager.ts";
import { workspacePackageJsonPath } from "./add-remove-with-filter.ts";
import { DO_UPDATE_TO_LATEST, ENABLE_MOVE_TO_GROUP, enableExactVersions, enableOnlyMissing } from "./package-manager-options.ts";
import type { PackageManager } from "./process-dependency-list.ts";
import type { UpdateRequest } from "./update-request.ts";
import { GetJSONOptions, GetResultKind } from "./workspace-package-jsoncache.ts";
import { type ResolutionType, TAG_Npm, TAG_Uninitialized, TAG_Workspace } from "../resolution.ts";
import { vecFromIter2 } from "../../model/alloc/ast-alloc.ts";
import { allocSliceCopy2 } from "../../model/alloc/mimalloc-arena.ts";
import { SemverStringBuf, type SemverStringString, stringSlice } from "../../semver/index.ts";
import { PinnedVersion, type VersionType, versionTypeWhichVersionIsPinned } from "../../semver/version.ts";

const DEPENDENCY_GROUPS: [DependencyGroup, DependencyGroup, DependencyGroup, DependencyGroup] = [
  DEPENDENCY_GROUP_OPTIONAL,
  DEPENDENCY_GROUP_DEV,
  DEPENDENCY_GROUP_DEPENDENCIES,
  DEPENDENCY_GROUP_PEER,
];

export class EditOptions implements Value {
  constructor(
    readonly exactVersions: boolean,
    readonly beforeInstall: boolean,
  ) {}
}

function arenaDup(bytes: Bytes): Bytes {
  return allocSliceCopy2(bytes);
}

/** `npm:@foo/bar@~1.2.3` -> (`npm:@foo/bar`, `~1.2.3`); `npm:foo` -> (`npm:foo`, `""`). */
function splitNpmAlias(literal: Bytes): [Bytes, Bytes] | null {
  const literal2 = trim(literal, WHITESPACE_CHARS);
  const literal3 = withoutNpmProtocol(literal2);
  const str = stripPrefix(literal3, "npm:");
  if (str === null) return null;
  const [name, version] = dependencySplitNameAndMaybeVersion(str);
  if (name.length === 0 || isText(name, "@")) return null;
  return [cut(literal3, 0, 4 + name.length), version ?? NOTHING];
}

/** `version` behind `from`'s `npm:<name>@` (if any), unless it already names a target. */
function withAliasOf(from: Bytes, version: Bytes): Bytes {
  const parts = splitNpmAlias(from);
  if (parts !== null) {
    const alias = parts[0];
    if (splitNpmAlias(version) === null) {
      const v = pinned(new Buf());
      addAsUtf8(v, alias);
      v.push(64);
      addAsUtf8(v, version);
      return arenaDup(v.bytes());
    }
  }
  return version;
}

function splitAsciiDigits(s: Bytes): [Bytes, Bytes] | null {
  "use inline";
  let count = 0;
  for (const item of s) {
    if (!isAsciiDigit(item)) break;
    count++;
  }
  return count > 0 ? [cut(s, 0, count), cut(s, count)] : null;
}

function skipAsciiDigits(s: Bytes): Bytes | null {
  const parts = splitAsciiDigits(s);
  return parts !== null ? parts[1] : null;
}

function isAllZeros(component: Bytes): boolean {
  "use inline";
  return indexOfAny(component, letters("123456789")) === null;
}

/** `~1`, `^0` and `^0.0` take their ceiling from the components they omit, so refilling them to x.y.z would narrow the range. */
function shortRangeKeepsCeiling(op: u8, tail: Bytes): boolean {
  const parts = splitAsciiDigits(tail);
  if (parts === null) return false;
  const [major, rest] = parts;
  const prefix = stripPrefix(rest, ".");
  const bytes = prefix !== null ? splitAsciiDigits(prefix) : null;
  if (bytes === null) return op === ch("^") && !isAllZeros(major);
  const [minor, bytesRest] = bytes;
  const bytesRestStripPrefix = stripPrefix(bytesRest, ".");
  if ((bytesRestStripPrefix !== null ? skipAsciiDigits(bytesRestStripPrefix) : null) !== null) return true;
  return op === ch("~") || !(isAllZeros(major) && isAllZeros(minor));
}

/** A plain `bun update` only rewrites `^x…`, `~x…` and exact versions; every other range is kept as written. */
function keepsDeclaredRange(versionLiteral: Bytes): boolean {
  let rest = trim(versionLiteral, WHITESPACE_CHARS);
  for (;;) {
    if (!(
      rest.length >= 1 &&
      (rest[0] === ch("=") ||
        rest[0] === ch("v") ||
        rest[0] === ch(" ") ||
        rest[0] === 9 ||
        rest[0] === 10 ||
        rest[0] === 13 ||
        rest[0] === 11 ||
        rest[0] === 12)
    ))
      break;
    const tail = cut(rest, 1);
    rest = tail;
  }
  if (rest.length >= 1 && (rest[0] === ch("^") || rest[0] === ch("~"))) {
    const op = rest[0];
    const tail = cut(rest, 1);
    const tail2 = trim(tail, WHITESPACE_CHARS);
    return indexOfAny(tail2, letters(" \t|<>")) !== null || !shortRangeKeepsCeiling(op, tail2);
  }
  const asciiDigits = skipAsciiDigits(rest);
  const bytes = asciiDigits !== null ? stripPrefix(asciiDigits, ".") : null;
  const bytes2 = bytes !== null ? skipAsciiDigits(bytes) : null;
  const bytes3 = bytes2 !== null ? stripPrefix(bytes2, ".") : null;
  const rest2 = bytes3 !== null ? skipAsciiDigits(bytes3) : null;
  if (rest2 === null) return true;
  if (rest2.length === 0) return false;
  if (rest2.length >= 1 && (rest2[0] === ch("-") || rest2[0] === ch("+"))) {
    const tail = cut(rest2, 1);
    return indexOfAny(tail, letters(" \t|<>")) !== null;
  }
  return true;
}

/** `resolved` in the pin style of the declared literal (None = the literal is kept as written); --latest rewrites dist-tags too. */
export function updatedVersionLiteral(
  originalVersionLiteral: Bytes,
  resolved: VersionType<u64>,
  resolvedBuf: Bytes,
  exactVersions: boolean,
  updateToLatest: boolean,
): Pinned<Buf> | null {
  const v = pinned(new Buf());
  const parts = splitNpmAlias(originalVersionLiteral);
  let versionLiteral: Bytes;
  if (parts !== null) {
    const [alias, partsVersionLiteral] = parts;
    addAsUtf8(v, alias);
    v.push(64);
    versionLiteral = partsVersionLiteral;
  } else {
    versionLiteral = withoutNpmProtocol(originalVersionLiteral);
  }
  if (!updateToLatest && keepsDeclaredRange(versionLiteral)) return null;
  // `=1.0.0` round-trips as `=2.0.0`; `which_version_is_pinned` skips the `=` and reports Patch.
  const exactPrefix = startsWithText(trim(versionLiteral, WHITESPACE_CHARS), "=") ? "=" : "";
  let rangePrefix: string;
  if (exactVersions) {
    rangePrefix = exactPrefix;
  } else {
    switch (versionTypeWhichVersionIsPinned(versionLiteral)) {
      case PinnedVersion.Patch:
        rangePrefix = exactPrefix;
        break;
      case PinnedVersion.Minor:
        rangePrefix = "~";
        break;
      default:
        rangePrefix = "^";
        break;
    }
  }
  const formatter = new Formatter();
  resolved.fmt(resolvedBuf).fmt(formatter);
  v.addText(rangePrefix);
  v.addText(formatter.text);
  return v;
}

/**
 * Shallow-copy a `G.Property` for the JSON-editing path. Only `key`/`value`
 * (both `Option<Expr>`, `Copy`) are populated by the JSON parser; the rest
 * (`tsDecorators`, `classStaticBlock`, …) are always default for parsed
 * `package.json`.
 */
function copyProperty(p: Pinned<Property>): Property {
  "use inline";
  return new Property(
    /* initializer */ null,
    PropertyKind.Normal,
    /* flags */ PROPERTY_NONE,
    /* classStaticBlock */ null,
    /* tsDecorators */ [],
    p.key,
    p.value,
    { kind: MetadataKind.MNone },
  );
}

export function editPatchedDependencies(manager: PackageManager, packageJson: Ref<Expr>, patchKey: Bytes, patchfilePath: Bytes): void {
  // const pkg_to_patch = manager.
  const patchedDependencies = EObject.default2();
  const query = packageJson.value.asProperty(letters("patchedDependencies"));
  if (query !== null) {
    const data = query.expr.data;
    if (data.kind === DataKind.EObject) {
      const obj = data.value;
      // Preserve the formatting fields so the printed
      // `patchedDependencies` keeps its original single-line / brace layout.
      patchedDependencies.isSingleLine = storeRefAsPtr<EObject>(obj)!.isSingleLine;
      patchedDependencies.closeBraceLoc = storeRefAsPtr<EObject>(obj)!.closeBraceLoc;
      patchedDependencies.commaAfterSpread = storeRefAsPtr<EObject>(obj)!.commaAfterSpread;
      patchedDependencies.isParenthesized = storeRefAsPtr<EObject>(obj)!.isParenthesized;
      patchedDependencies.wasOriginallyMacro = storeRefAsPtr<EObject>(obj)!.wasOriginallyMacro;
      for (const p of vecSlice<Vec<Pinned<Property>>, Pinned<Property>>(storeRefAsPtr<EObject>(obj)!.properties)) {
        vecAppend2(patchedDependencies.properties, pinned(copyProperty(p)));
      }
    }
  }
  const patchfileExpr = Expr.init(pinned(EString.init(arenaDup(patchfilePath))), LOC_EMPTY, ownIntoDataStore);
  patchedDependencies.put(arenaDup(patchKey), patchfileExpr);
  const ref = new Ref<Data>(packageJson.value.data);
  const result = dataEObjectMut(ref);
  packageJson.value = packageJson.value.withData(ref.value);
  result!.put(letters("patchedDependencies"), Expr.init(patchedDependencies, LOC_EMPTY, ownIntoDataStore));
}

export function editTrustedDependencies(packageJson: Expr, namesToAdd: Lasting<Bytes[]>): Expr {
  let len: usize = namesToAdd.length;
  const query = packageJson.asProperty(TRUSTED_DEPENDENCIES_STRING);
  const data: Data | null = query !== null ? query.expr.data : null;
  const exprs: Lasting<Expr[]> =
    data !== null && data.kind === DataKind.EArray ? vecSlice<Vec<Expr>, Expr>(storeRefAsPtr<EArray>(data.value)!.items) : [];
  let i: usize = len;
  while (i > 0) {
    i--;
    const name = namesToAdd[i];
    for (const trustedDependency of exprs) {
      const data = trustedDependency.data;
      if (data.kind === DataKind.EString) {
        if (storeRefAsPtr<Pinned<EString>>(data.value)!.eqlBytes(name)) {
          swap(namesToAdd, i, len - 1);
          len--;
          break;
        }
      }
    }
  }
  const newTrustedDeps = pinned(new Vec<Expr>());
  newTrustedDeps.add(exprs);
  for (let i2 = len - 1; i2 >= 0; i2--) newTrustedDeps.push(Expr.init(pinned(EString.init(namesToAdd[i2])), LOC_EMPTY, ownIntoDataStore));
  let needsNewTrustedDependenciesList: boolean = true;
  let expr: Expr;
  if (query !== null && query.expr.data.kind === DataKind.EArray) {
    needsNewTrustedDependenciesList = false;
    expr = query.expr;
  } else {
    expr = Expr.init(
      new EArray(
        /* items */ vecFromSlice(vecSlice<Vec<Expr>, Expr>(newTrustedDeps)).moved(),
        /* commaAfterSpread */ LOC_EMPTY,
        /* isSingleLine */ false,
        /* isParenthesized */ false,
        /* wasOriginallyMacro */ false,
        /* closeBracketLoc */ LOC_EMPTY,
      ),
      LOC_EMPTY,
      ownIntoDataStore,
    );
  }
  let trustedDependenciesArray = expr;
  if (len > 0 && vecLenU32(newTrustedDeps) > 0) {
    const ref = new Ref<Data>(trustedDependenciesArray.data);
    const result = dataEArrayMut(ref);
    trustedDependenciesArray = trustedDependenciesArray.withData(ref.value);
    const arr = result!;
    arr.items.become(newTrustedDeps);
    arr.alphabetizeStrings();
  }
  if (needsNewTrustedDependenciesList) {
    const obj = dataEObject(packageJson.data);
    let rootProperties: Pinned<Vec<Pinned<Property>>>;
    if (obj !== null) {
      const all = vecSlice<Vec<Pinned<Property>>, Pinned<Property>>(storeRefAsPtr<EObject>(obj)!.properties);
      const vec = pinned(new Vec<Pinned<Property>>());
      vec.reserve(all.length);
      for (const item of all) vec.push(copyProperty(item));
      rootProperties = vec;
    } else {
      rootProperties = new Vec<Pinned<Property>>();
    }
    const key = Expr.init(pinned(EString.init(TRUSTED_DEPENDENCIES_STRING)), LOC_EMPTY, ownIntoDataStore);
    rootProperties.push(
      new Property(
        /* initializer */ null,
        PropertyKind.Normal,
        /* flags */ PROPERTY_NONE,
        /* classStaticBlock */ null,
        /* tsDecorators */ [],
        key,
        trustedDependenciesArray,
        { kind: MetadataKind.MNone },
      ),
    );
    const properties = pinned(vecFromIter2(rootProperties));
    packageJson = Expr.init(
      new EObject(
        properties.moved(),
        /* commaAfterSpread */ LOC_EMPTY,
        /* isSingleLine */ false,
        /* isParenthesized */ false,
        /* wasOriginallyMacro */ false,
        /* closeBraceLoc */ LOC_EMPTY,
      ),
      LOC_EMPTY,
      ownIntoDataStore,
    );
  }
  return packageJson;
}

/**
 * When `bun update` is called without package names, all dependencies are updated.
 * This function will identify the current workspace and update all changed package
 * versions. Returns whether any entry of `currentPackageJson` was rewritten.
 */
export function editUpdateNoArgs(manager: PackageManager, currentPackageJson: Ref<Expr>, options: EditOptions): boolean {
  "use inline";
  return editUpdateEntries(
    manager.lockfile,
    manager.updatingPackages,
    manager.workspaceNameHash,
    (manager.options.do_ & DO_UPDATE_TO_LATEST) !== 0,
    currentPackageJson,
    options,
    (given, given2) => true,
  );
}

/** `bun update <name>`: entries declared as `<key>: npm:<name>@…` move like every entry of a bare update does. */
function editUpdateAliasesOfRequests(
  manager: PackageManager,
  updates: Lasting<Pinned<UpdateRequest>[]>,
  currentPackageJson: Ref<Expr>,
  options: EditOptions,
): boolean {
  const isAliasOfRequest = (key: Bytes, literal: Bytes): boolean => {
    const parts = splitNpmAlias(literal);
    let holds: boolean;
    if (parts !== null) {
      const name = cut(parts[0], 4);
      holds = updates.some(x => x.isAliased && isSame(x.name, name));
    } else {
      holds = false;
    }
    return holds && !updates.some(x => x.isAliased && isSame(x.name, key));
  };
  return editUpdateEntries(
    manager.lockfile,
    manager.updatingPackages,
    manager.workspaceNameHash,
    (manager.options.do_ & DO_UPDATE_TO_LATEST) !== 0,
    currentPackageJson,
    options,
    isAliasOfRequest,
  );
}

/** The tag of a package.json literal as `bun install` reads it (leading whitespace ignored). */
function literalTag(literal: Bytes): DependencyVersionTag {
  return dependencyVersionTagInfer(trimLiteral(literal));
}

export function stringPair(property: Pinned<Property>): [Bytes, Bytes] | null {
  const key = property.key;
  const bytes = key !== null ? key.asUtf8StringLiteral() : null;
  const expr = property.value;
  const bytes2 = expr !== null ? expr.asUtf8StringLiteral() : null;
  return bytes !== null && bytes2 !== null ? [bytes, bytes2] : null;
}

/** Split borrows, for callers holding a `&mut` to another `PackageManager` field. */
export function editUpdateEntries(
  lockfile: Lockfile,
  updatingPackages: Pinned<StringArrayHashMap<Pinned<PackageUpdateInfo>>>,
  workspaceNameHash: u64 | null,
  updateToLatest: boolean,
  currentPackageJson: Ref<Expr>,
  options: EditOptions,
  selected: (a: Bytes, b: Bytes) => boolean,
): boolean {
  // using data store is going to result in undefined memory issues as
  // the store is cleared in some workspace situations. the solution
  // is to always avoid the store
  let changed: boolean = false;
  const all: Lasting<DependencyGroup[]> = [DEPENDENCY_GROUPS[0], DEPENDENCY_GROUPS[1], DEPENDENCY_GROUPS[2], DEPENDENCY_GROUPS[3]];
  for (const group of all) {
    const property = currentPackageJson.value.asProperty(group.prop);
    const entries = property !== null ? dataEObject(property.expr.data) : null;
    if (entries === null) continue;
    if (options.beforeInstall) {
      // --latest steers the row at resolve time (`picksLatestTag`).
      for (const dep of vecSlice<Vec<Pinned<Property>>, Pinned<Property>>(storeRefAsPtr<EObject>(entries)!.properties)) {
        const pair = stringPair(dep);
        if (pair === null) continue;
        const [keyStr, versionLiteral] = pair;
        const tag = literalTag(versionLiteral);
        // `catalog:` is for `recordCatalogEntries` and `editCatalogsAfterUpdate`.
        if (
          (tag !== DependencyVersionTag.Npm && ((tag as DependencyVersionTag) !== DependencyVersionTag.DistTag || !updateToLatest)) ||
          !selected(keyStr, versionLiteral)
        )
          continue;
        const entry = pinned(updatingPackages.getOrPut(keyStr, PackageUpdateInfo.default));
        // The first of `dependencyGroups` wins, as when picking the installed version.
        if (entry.foundExisting) continue;
        entry.valuePtr.become(
          new PackageUpdateInfo(
            kept(versionLiteral),
            /* writtenBack */ false,
            /* originalVersionStringBuf */ NOTHING,
            /* originalVersion */ null,
          ),
        );
      }
      continue;
    }
    const stringBuf = lockfile.buffers.stringBytes.bytes();
    const workspace = lockfile.getWorkspacePackageId(workspaceNameHash);
    const packages = lockfile.packages;
    const resolutions = multiArrayListItemsResolution(packages);
    const workspaceDeps = multiArrayListItemsDependencies(packages)[workspace].get(lockfile.buffers.dependencies.all());
    const workspaceResolutionIds = multiArrayListItemsResolutions(packages)[workspace].get<u32>(lockfile.buffers.resolutions.all());
    for (const dep of vecSliceMut(storeRefAsPtr<EObject>(entries)!.properties)) {
      const pair = stringPair(dep);
      if (pair === null) continue;
      const [keyStr, valueLiteral] = pair;
      // `catalog:` references are never rewritten. The root's catalog entry is updated
      // instead.
      if (literalTag(valueLiteral) === DependencyVersionTag.Catalog || !selected(keyStr, valueLiteral)) continue;
      // Only the first dependency group naming the package is rewritten.
      const entry = updatingPackages.getMut(keyStr);
      if (entry === null) continue;
      if (entry.writtenBack) continue;
      entry.writtenBack = true;
      const count = Math.min(workspaceDeps.length, workspaceResolutionIds.length);
      let found: [Pinned<Dependency>, Pinned<ResolutionType<u64>>] | null = null;
      for (let i = 0; i < count; i++) {
        const workspaceDep = workspaceDeps[i];
        const workspaceResolutionId = workspaceResolutionIds[i];
        if (workspaceResolutionId === INVALID_PACKAGE_ID) continue;
        const resolution = resolutions[workspaceResolutionId];
        if (resolution.tag === TAG_Npm && isSame(stringSlice(workspaceDep.name, stringBuf), keyStr)) {
          found = [workspaceDep, resolution];
          break;
        }
      }
      if (found === null) continue;
      const [workspaceDep, resolution] = found;
      // an exact pin is not moved by a plain `bun update`
      if (!updateToLatest) {
        const npm = (lockfile.resolveCatalogDependency(workspaceDep) ?? workspaceDep.version.clone()).tryNpm();
        if (npm !== null && npm.version.isExact()) continue;
      }
      // A peer range states which versions the package works with, so `--exact` never pins
      // it, and `--latest` leaves it alone when it already allows the resolved version.
      const isPeer = isSame(group.prop, DEPENDENCY_GROUP_PEER.prop);
      const resolved = resolution.npm().version;
      // A package in both devDependencies and peerDependencies has two lockfile entries, so
      // check the peer one.
      const allowed =
        isPeer &&
        holdsFor(
          workspaceDeps.some(
            item =>
              behaviorIsPeer(item.behavior) &&
              item.nameHash === workspaceDep.nameHash &&
              item.version.tryNpm()?.version.satisfies(resolved, stringBuf, stringBuf) === true,
          ),
          it => it,
        );
      const newVersion = updatedVersionLiteral(
        entry.originalVersionLiteral,
        resolved,
        stringBuf,
        options.exactVersions && !isPeer,
        updateToLatest && !allowed,
      );
      if (!(newVersion !== null && !isSame(newVersion.bytes(), valueLiteral))) continue;
      changed = true;
      dep.value = Expr.allocate(pinned(EString.init(arenaDup(newVersion.bytes()))), LOC_EMPTY);
    }
  }
  return changed;
}

/**
 * Calls `f(catalogName, entriesObject)` for each catalog in the root
 * package.json, matching the precedence `CatalogMap.parseAppend` uses.
 */
export function forEachCatalogObject(rootPackageJson: Expr, f: (a: Bytes, b: Expr) => void): void {
  const workspaces = rootPackageJson.get(letters("workspaces"));
  if (workspaces === null) return;
  const all: Lasting<Expr[]> = [workspaces, rootPackageJson];
  for (const container of all) {
    let foundAny: boolean = false;
    const defaultCatalog = container.get(letters("catalog"));
    if (defaultCatalog !== null) {
      foundAny = true;
      f(NOTHING, defaultCatalog);
    }
    const catalogs = container.get(letters("catalogs"));
    if (catalogs !== null) {
      foundAny = true;
      const data = catalogs.data;
      if (data.kind === DataKind.EObject) {
        const groups = data.value;
        for (const group of vecSlice<Vec<Pinned<Property>>, Pinned<Property>>(storeRefAsPtr<EObject>(groups)!.properties)) {
          const key = group.key;
          if (key === null) continue;
          const catalogName = key.asUtf8StringLiteral();
          if (catalogName === null) continue;
          const value = group.value;
          if (value === null) continue;
          f(catalogName, value);
        }
      }
    }
    if (foundAny) break;
  }
}

/**
 * Returns the catalog object in the root package.json that `catalog:<catalogName>` reads
 * `depName` from. Like `CatalogMap.locate`, it prefers the exact spelling of `catalogName`.
 */
export function catalogObjectOf(rootPackageJson: Expr, catalogName: Bytes, depName: Bytes): EObject | null {
  let found: EObject | null = null as EObject | null;
  forEachCatalogObject(rootPackageJson, (name, catalog) => {
    if (CatalogMap.sameName(name, catalogName) && (found === null || isSame(name, catalogName))) {
      const entries = dataEObject(catalog.data);
      if (entries !== null && storeRefAsPtr<EObject>(entries)!.hasProperty(depName)) found = entries as EObject | null;
    }
  });
  return found;
}

/** Records the declared version of every catalog entry a bare `bun update` may rewrite. */
export function recordCatalogEntries(manager: PackageManager, rootPackageJson: Expr): void {
  // see note in `editUpdateNoArgs` — always avoid the store
  const updateToLatest = (manager.options.do_ & DO_UPDATE_TO_LATEST) !== 0;
  const updatingCatalogs = manager.updatingCatalogs;
  forEachCatalogObject(rootPackageJson, (catalogName, catalogExpr) => {
    const entries = dataEObject(catalogExpr.data);
    if (entries === null) return;
    for (const property of vecSlice<Vec<Pinned<Property>>, Pinned<Property>>(storeRefAsPtr<EObject>(entries)!.properties)) {
      const pair = stringPair(property);
      if (pair === null) continue;
      const [depName, literal] = pair;
      const tag = literalTag(literal);
      // same tag rule as direct dependencies
      if (tag !== DependencyVersionTag.Npm && ((tag as DependencyVersionTag) !== DependencyVersionTag.DistTag || !updateToLatest)) continue;
      updatingCatalogs.push(new CatalogUpdateInfo(kept(catalogName), kept(depName), kept(literal), /* newVersionLiteral */ null));
    }
  });
}

/** A bare `bun update --latest` that targets the root. */
export function steersCatalogsToLatest(manager: PackageManager): boolean {
  "use inline";
  return manager.updatingCatalogs.length !== 0 && (manager.options.do_ & DO_UPDATE_TO_LATEST) !== 0;
}

/**
 * A catalog entry that's only used through an override keeps its range, because no dependency
 * reports a version back to it.
 */
export function steerUsedCatalogsToLatest(manager: PackageManager, parsed: Lockfile | null): void {
  "use cold";
  // see note in `editUpdateNoArgs` — always avoid the store
  const log = logMut(manager);
  const packageJsonCache = manager.workspacePackageJsonCache;
  const lockfile = parsed ?? manager.lockfile;
  // The root's package.json, then each member's.
  const end = lockfile.workspacePaths.count() + 1;
  for (let workspace = 0; workspace < end; workspace++) {
    let workspacePath: Bytes;
    if (workspace >= 1) {
      const member = workspace - 1;
      workspacePath = stringSlice(
        lockfile.workspacePaths.getValues<[u64], Vec<SemverStringString>, [u64]>()[member],
        lockfile.buffers.stringBytes.bytes(),
      );
    } else {
      workspacePath = NOTHING;
    }
    const packageJsonPath = workspacePackageJsonPath(workspacePath);
    const options: GetJSONOptions = new GetJSONOptions(false, false);
    const entry = packageJsonCache.getWithPath(log, packageJsonPath, options);
    if (entry.kind !== GetResultKind.Entry) continue;
    const entry2 = entry.value;
    const packageJson = entry2.root;
    const stringBuf = pinned(new SemverStringBuf(lockfile.buffers.stringBytes, lockfile.stringPool));
    for (const group of [DEPENDENCY_GROUP_FOUR[0], DEPENDENCY_GROUP_FOUR[1], DEPENDENCY_GROUP_FOUR[2], DEPENDENCY_GROUP_FOUR[3]] as const) {
      const dependencies = packageJson.get(group.prop);
      if (dependencies === null) continue;
      dependencies.tryForEachProperty((name, given, value) => {
        const literal = value.asUtf8StringLiteral();
        const catalogName = literal !== null ? stripPrefix(trimLiteral(literal), "catalog:") : null;
        if (catalogName === null) return;
        lockfile.catalogs.steerToLatest(stringBuf, trim(catalogName, WHITESPACE_CHARS), name);
      });
    }
  }
}

/**
 * Runs on the loaded lockfile, before the differ, so that the summary can print a catalog entry's
 * change as an update.
 */
export function recordCatalogOriginals(manager: PackageManager): void {
  const infos = manager.updatingCatalogs.all();
  if (infos.length === 0) return;
  const byName = pinned(catalogInfoIndexInit(infos));
  const { lockfile, updatingPackages } = manager;
  const stringBuf = lockfile.buffers.stringBytes.bytes();
  const packageResolutions = multiArrayListItemsResolution(lockfile.packages);
  const all = lockfile.buffers.dependencies.all();
  const lockfileAll = lockfile.buffers.resolutions.all();
  const count = Math.min(all.length, lockfileAll.length);
  for (let i = 0; i < count; i++) {
    const dep = all[i];
    const packageId = lockfileAll[i];
    const x = dep.version.value;
    if (x.kind !== DependencyVersionValueKind.Catalog) continue;
    const catalog = x.value;
    const resolution = packageId < packageResolutions.length ? packageResolutions[packageId] : null;
    if (!(resolution !== null && resolution.tag === TAG_Npm)) continue;
    const depName = stringSlice(dep.name, stringBuf);
    const catalogName = stringSlice(catalog, stringBuf);
    const byNamePick = catalogInfoIndexPick(byName, infos, depName, catalogName);
    if (byNamePick === null) continue;
    const info = infos[byNamePick];
    const key = pinned(PackageUpdateInfo.catalogRowKey(depName, catalogName));
    const entry = pinned(updatingPackages.getOrPut(key.bytes(), PackageUpdateInfo.default));
    if (entry.foundExisting) continue;
    entry.valuePtr.become(
      new PackageUpdateInfo(
        kept(info.originalVersionLiteral),
        /* writtenBack */ false,
        /* originalVersionStringBuf */ NOTHING,
        /* originalVersion */ null,
      ),
    );
    entry.valuePtr.setOriginalVersion(resolution.npm().version, stringBuf);
  }
}

/**
 * Writes the literal that each recorded catalog entry resolved to into the root AST. Returns true
 * if anything changed.
 */
export function editCatalogsAfterUpdate(manager: PackageManager, rootPackageJson: Expr): boolean {
  // see note in `editUpdateNoArgs` — always avoid the store
  const infos = pinned(manager.updatingCatalogs.taken());
  if (infos.length === 0) return false;
  const index = pinned(catalogInfoIndexInit(infos.all()));
  resolveCatalogLiterals(
    manager.lockfile,
    infos.all(),
    index,
    (manager.options.do_ & DO_UPDATE_TO_LATEST) !== 0,
    enableExactVersions(manager.options.enable),
  );
  let changed: boolean = false;
  forEachCatalogObject(rootPackageJson, (catalogName, catalogExpr) => {
    const entries = dataEObject(catalogExpr.data);
    if (entries === null) return;
    for (const dep of vecSliceMut(storeRefAsPtr<EObject>(entries)!.properties)) {
      const key = dep.key;
      const depName = key !== null ? key.asUtf8StringLiteral() : null;
      const i = depName !== null ? catalogInfoIndexPick(index, infos.all(), depName, catalogName) : null;
      let bytes: Bytes | null;
      if (i !== null) {
        const info = infos.room[i];
        const newLiteral = info.newVersionLiteral;
        const bytes2 = newLiteral !== null ? (!isSame(newLiteral, info.originalVersionLiteral) ? newLiteral : null) : null;
        bytes = bytes2;
      } else {
        bytes = null;
      }
      if (bytes === null) continue;
      changed = true;
      dep.value = Expr.allocate(pinned(EString.init(arenaDup(bytes))), LOC_EMPTY);
    }
  });
  return changed;
}

function catalogInfoIndexInit(infos: Lasting<Pinned<CatalogUpdateInfo>[]>): StringArrayHashMap<Pinned<Vec<usize>>> {
  "use inline";
  const map = pinned(StringArrayHashMap.withCapacity<Pinned<Vec<usize>>>(infos.length));
  for (let i = 0; i < infos.length; i++) {
    const info = infos[i];
    pinned(map.getOrPut(info.depName, vecUsizeDefault)).valuePtr.push(i);
  }
  return map.moved();
}

/** An entry spelled exactly like `catalogName` wins over the `catalog:` / `catalog:default` equivalence. */
function catalogInfoIndexPick(
  self: Pinned<StringArrayHashMap<Pinned<Vec<usize>>>>,
  infos: Lasting<Pinned<CatalogUpdateInfo>[]>,
  depName: Bytes,
  catalogName: Bytes,
): usize | null {
  const candidates = self.get(depName);
  if (candidates === null) return null;
  return (
    candidates.all().find(item => isSame(infos[item].catalogName, catalogName)) ??
    candidates.all().find(item => CatalogMap.sameName(infos[item].catalogName, catalogName)) ??
    null
  );
}

function resolveCatalogLiterals(
  lockfile: Lockfile,
  infos: Lasting<Pinned<CatalogUpdateInfo>[]>,
  byName: Pinned<StringArrayHashMap<Pinned<Vec<usize>>>>,
  updateToLatest: boolean,
  exactVersions: boolean,
): void {
  const stringBuf = lockfile.buffers.stringBytes.bytes();
  const packageResolutions = multiArrayListItemsResolution(lockfile.packages);
  const all = lockfile.buffers.dependencies.all();
  const lockfileAll = lockfile.buffers.resolutions.all();
  const count = Math.min(all.length, lockfileAll.length);
  for (let i = 0; i < count; i++) {
    const dep = all[i];
    const packageId = lockfileAll[i];
    const x = dep.version.value;
    if (x.kind !== DependencyVersionValueKind.Catalog) continue;
    const catalog = x.value;
    if (packageId === INVALID_PACKAGE_ID) continue;
    const catalogName = stringSlice(catalog, stringBuf);
    const index = catalogInfoIndexPick(byName, infos, stringSlice(dep.name, stringBuf), catalogName);
    if (!(index !== null && infos[index].newVersionLiteral === null)) continue;
    const resolution = packageResolutions[packageId];
    if (resolution.tag !== TAG_Npm) continue;
    if (!updateToLatest) {
      // plain `bun update` does not move an exact pin (matches direct-dep behavior)
      const resolvedVersion = lockfile.resolveCatalogDependency(dep) ?? dep.version.clone();
      const npmVersion = resolvedVersion.tryNpm();
      if (npmVersion !== null) {
        if (npmVersion.version.isExact()) continue;
      }
    }
    // `--exact` does not pin a catalog entry that a `catalog:` peer dependency uses, because
    // publishing copies the entry into that peer range.
    let exactVersions2 = exactVersions;
    if (exactVersions2) {
      const dependencys = lockfile.buffers.dependencies.all();
      let found: boolean = false;
      for (const dependency of dependencys) {
        if (behaviorIsPeer(dependency.behavior)) {
          const x = dependency.version.value;
          const x2 =
            x.kind === DependencyVersionValueKind.Catalog &&
            catalogInfoIndexPick(byName, infos, stringSlice(dependency.name, stringBuf), stringSlice(x.value, stringBuf)) === index;
          if (x2) {
            found = true;
            break;
          }
        }
      }
      exactVersions2 = !found;
    }
    const newLiteral = updatedVersionLiteral(
      infos[index].originalVersionLiteral,
      resolution.npm().version,
      stringBuf,
      exactVersions2,
      updateToLatest,
    );
    if (newLiteral !== null) infos[index].newVersionLiteral = newLiteral.bytes();
  }
}

/** Also removes `list` once nothing is left in it. Returns whether `name` was there. */
export function removeEntry(packageJson: Ref<Expr>, list: Bytes, name: Bytes): boolean {
  const query = packageJson.value.asProperty(list);
  if (query === null) return false;
  const entries = dataEObject(query.expr.data);
  if (entries === null) return false;
  const before = storeRefAsPtr<EObject>(entries)!.properties.length;
  storeRefAsPtr<EObject>(entries)!.properties.retain(property => {
    const key = property.key;
    const x = key !== null ? dataEString(key.data) : null;
    return !(x !== null && storeRefAsPtr<Pinned<EString>>(x)!.eqlBytes(name));
  });
  if (storeRefAsPtr<EObject>(entries)!.properties.length === before) return false;
  if (storeRefAsPtr<EObject>(entries)!.properties.length === 0) {
    const ref = new Ref<Data>(packageJson.value.data);
    const result = dataAsEObjectMut(ref);
    packageJson.value = packageJson.value.withData(ref.value);
    result.properties.remove(query.i);
  }
  return true;
}

function stringEntry(packageJson: Expr, list: Bytes, name: Bytes): Pinned<EString> | null {
  const property = packageJson.asProperty(list);
  if (property === null) return null;
  const entry = property.expr.asProperty(name);
  if (entry === null) return null;
  return dataEString(entry.expr.data);
}

export function movesToTarget(manager: PackageManager): boolean {
  return (manager.options.enable & ENABLE_MOVE_TO_GROUP) !== 0;
}

export const enum Declared {
  Stays,
  TakesSpec,
  Removed,
}

/**
 * Decides what happens to the entry that `list` already has for a package that `bun add` puts into
 * `target`.
 */
export function fateOfDeclared(list: Bytes, target: Bytes, moveToTarget: boolean): Declared {
  const peer = DEPENDENCY_GROUP_PEER.prop;
  if (isSame(list, target)) return Declared.TakesSpec;
  if (!moveToTarget) {
    // A peer entry and an entry in another list can have the same name. Neither replaces the
    // other.
    if (isSame(list, peer) === isSame(target, peer)) return Declared.TakesSpec;
    // The entry that provides the peer during development follows the peer's range.
    return Declared.Stays;
  }
  if (isSame(list, peer)) return Declared.Stays;
  if (isSame(target, peer) && isSame(list, DEPENDENCY_GROUP_DEV.prop)) return Declared.TakesSpec;
  return Declared.Removed;
}

/** Edits the dependency lists for `updates` and returns whether anything was rewritten; `trustedDependencies` is added later by `package_json_write_back::flush`. */
export function edit(
  manager: PackageManager,
  updates: Ref<Lasting<Pinned<UpdateRequest>[]>>,
  currentPackageJson: Ref<Expr>,
  dependencyList: Bytes,
  options: EditOptions,
): boolean {
  // using data store is going to result in undefined memory issues as
  // the store is cleared in some workspace situations. the solution
  // is to always avoid the store
  // Process-lifetime arena for AST
  // nodes that must outlive `Expr.Data.Store.reset()`. See `PackageManager.ast_arena`.
  const updateToLatest = manager.subcommand === Subcommand.Update && (manager.options.do_ & DO_UPDATE_TO_LATEST) !== 0;
  if (updateToLatest && options.beforeInstall) {
    const request: Pinned<UpdateRequest> | null =
      updates.value.find(item => stringSlice(item.version.literal, item.getVersionBuf()).length !== 0) ?? null;
    if (request !== null) {
      errGeneric("--latest cannot be combined with a version: {}\n", [
        formatted(f => escapeControlCharsFmt_RedactedBStr(forTerminal(request.getVersionBuf()), f)),
      ]);
      crash();
    }
  }
  let changed: boolean =
    manager.subcommand === Subcommand.Update && editUpdateAliasesOfRequests(manager, updates.value, currentPackageJson, options);
  // `arena` is a disjoint-field borrow held across the `&mut manager.updatingPackages` accesses below.
  let remaining: usize = updates.value.length;
  let replacing: usize = 0;
  const onlyAddMissing = enableOnlyMissing(manager.options.enable);
  const moveToTarget = movesToTarget(manager);
  // `--latest` resolves every entry for a name to `latest`. Only the first match is rewritten, so
  // the groups are scanned in the order that finds the entry an install uses.
  const lists = updateToLatest ? DEPENDENCY_GROUPS : DEPENDENCY_GROUP_FOUR;
  // `package_json_write_back::foldResolvedPositionals` did this to the lockfile rows.
  const foldPositionals = !options.beforeInstall && manager.subcommand === Subcommand.Add && manager.options.addCatalog === null;
  // Pairs of (the slot of a request, another slot that gets the same value).
  const alsoDeclared = pinned(new Vec<[Pinned<EString>, Pinned<EString>]>());
  // There are three possible scenarios here
  // 1. There is no "dependencies" (or equivalent list) or it is empty
  // 2. There is a "dependencies" (or equivalent list), but the package name already exists in a separate list
  // 3. There is a "dependencies" (or equivalent list), and the package name exists in multiple lists
  // Try to use the existing spot in the dependencies list if possible
  let i: usize = 0;
  outer: while (i < updates.value.length) {
    const request = updates.value[i];
    // `"<spec>": "<spec>"` has a name now, which the file may declare already.
    if (foldPositionals && !request.isAliased && stringEntry(currentPackageJson.value, dependencyList, request.getName()) !== null) {
      const name = request.getNameInLockfile(manager.lockfile);
      const resolvedName = name !== null && name.length !== 0 && !isSame(name, request.getName()) ? arenaDup(name) : null;
      if (resolvedName !== null) {
        // An optional peer isn't updated here. The rebuild below handles it.
        const property = currentPackageJson.value.asProperty(letters("peerDependenciesMeta"));
        const query = property !== null ? property.expr.asProperty(resolvedName) : null;
        const optional = query !== null ? query.expr.asProperty(letters("optional")) : null;
        const optionalPeer = optional !== null && holdsFor(optional.expr.data, data => data.kind === DataKind.EBoolean && data.value);
        let slot: Pinned<EString> | null = null;
        const all: Lasting<Bytes[]> = [
          DEPENDENCY_GROUP_FOUR[0].prop,
          DEPENDENCY_GROUP_FOUR[1].prop,
          DEPENDENCY_GROUP_FOUR[2].prop,
          DEPENDENCY_GROUP_FOUR[3].prop,
        ];
        for (const list of all) {
          if (optionalPeer && isSame(list, DEPENDENCY_GROUP_PEER.prop)) continue;
          const declared = stringEntry(currentPackageJson.value, list, resolvedName);
          if (declared === null) continue;
          switch (fateOfDeclared(list, dependencyList, moveToTarget)) {
            case Declared.Stays:
              break;
            case Declared.Removed: {
              const more = removeEntry(currentPackageJson, list, resolvedName);
              changed ||= more;
              break;
            }
            default: {
              if (moveToTarget && !isSame(list, dependencyList)) break;
              // The dev entry beside a new peer entry follows it at the end.
              const first = slot;
              if (first === null) slot = declared as Pinned<EString> | null;
              else alsoDeclared.push([first, declared]);
              break;
            }
          }
        }
        if (slot !== null) {
          removeEntry(currentPackageJson, dependencyList, request.getName());
          request.eString = slot as Pinned<EString> | null;
          remaining--;
          changed = true;
          i++;
          continue;
        }
      }
    }
    // Unless `moveToTarget` is set, the scan stops at the first group with the name.
    const all: Lasting<Bytes[]> = [lists[0].prop, lists[1].prop, lists[2].prop, lists[3].prop];
    outer2: for (const list of all) {
      const query = currentPackageJson.value.asProperty(list);
      if (query !== null) {
        if (query.expr.data.kind === DataKind.EObject) {
          const name = request.getName();
          const value: Query | null = query.expr.asProperty(name);
          if (value !== null) {
            if (value.expr.data.kind === DataKind.EString) {
              // `bun update <pkg>` keeps a `catalog:` reference intact.
              const keepCatalogReference =
                manager.subcommand === Subcommand.Update &&
                isSomeAnd(
                  value.expr.asUtf8StringLiteral(),
                  utf8StringLiteral => literalTag(utf8StringLiteral) === DependencyVersionTag.Catalog,
                );
              const inTargetList = isSame(list, dependencyList);
              // `bun update <name>` edits the slot in place; the rebuild below re-sorts the keys.
              if (
                request.packageId !== INVALID_PACKAGE_ID &&
                manager.subcommand !== Subcommand.Update &&
                inTargetList &&
                !keepCatalogReference
              ) {
                replacing++;
              } else if (moveToTarget && !inTargetList) {
                if (fateOfDeclared(list, dependencyList, true) === Declared.Removed) {
                  const more = removeEntry(currentPackageJson, list, name);
                  changed ||= more;
                }
              } else {
                if (manager.subcommand === Subcommand.Update && options.beforeInstall) {
                  const versionLiteral = value.expr.asUtf8StringLiteral();
                  if (versionLiteral !== null) {
                    const tag = literalTag(versionLiteral);
                    if (!(tag !== DependencyVersionTag.Npm && (tag as DependencyVersionTag) !== DependencyVersionTag.DistTag)) {
                      // Capture an
                      // owned copy of the literal before borrowing
                      // `manager.updatingPackages` mutably.
                      const versionLiteralOwned = kept(versionLiteral);
                      const entry = pinned(manager.updatingPackages.getOrPut(name, PackageUpdateInfo.default));
                      // first come, first serve
                      if (!entry.foundExisting) {
                        entry.valuePtr.become(
                          new PackageUpdateInfo(
                            /* originalVersionLiteral */ versionLiteralOwned,
                            /* writtenBack */ false,
                            /* originalVersionStringBuf */ NOTHING,
                            /* originalVersion */ null,
                          ),
                        );
                      }
                    }
                  }
                }
                if (!onlyAddMissing) {
                  request.eString = dataEString(value.expr.data)!;
                  remaining--;
                } else {
                  const last = updates.value.length - 1;
                  if (i < last) swap(updates.value, i, last);
                  // Shrink the slice header.
                  const old = updates.value;
                  updates.value = [];
                  updates.value = subarray(old, 0, last);
                  remaining--;
                  continue outer;
                }
              }
            }
            if (moveToTarget) continue;
            break;
          }
          // For non-aliased positionals where `getName()` returns the
          // version literal (path/URL) rather than the resolved package
          // name — github/git/tarball URLs and local folder/tarball/link
          // paths — fall back to matching by the stored value so a
          // re-run doesn't append a duplicate `"<name>": "<literal>"`
          // key. Skipped when the user wrote `alias@url`: that form is
          // an explicit request to key by `alias`, so consolidating into
          // an existing entry under a different name would silently drop
          // the alias. `eString.isNone()` guards so a match in an
          // earlier dependency list isn't re-counted across iterations.
          let holds: boolean = request.eString === null && !request.isAliased && (!moveToTarget || isSame(list, dependencyList));
          if (holds) {
            switch (request.version.tag()) {
              case DependencyVersionTag.Github:
              case DependencyVersionTag.Git:
              case DependencyVersionTag.Tarball:
              case DependencyVersionTag.Folder:
              case DependencyVersionTag.Symlink:
                holds = true;
                break;
              default:
                holds = false;
            }
          }
          if (holds) {
            for (const property of vecSlice<Vec<Pinned<Property>>, Pinned<Property>>(
              storeRefAsPtr<EObject>(dataEObject(query.expr.data)!)!.properties,
            )) {
              const v = property.value;
              if (v !== null) {
                const url = stringSlice(request.version.literal, request.getVersionBuf());
                const data = v.data;
                if (data.kind === DataKind.EString) {
                  if (storeRefAsPtr<Pinned<EString>>(data.value)!.eqlBytes(url)) {
                    request.eString = dataEString(v.data)!;
                    remaining--;
                    break outer2;
                  }
                }
              }
            }
          }
        }
      }
    }
    i++;
  }
  // `bun update <name>` never adds `<name>`: a name this file does not declare only moves in the lockfile.
  const updateInPlace = manager.subcommand === Subcommand.Update;
  if (updateInPlace) {
    const all = updates.value;
    let count = 0;
    for (const item of all) {
      if (!(item.eString === null && item.packageId === INVALID_PACKAGE_ID)) continue;
      count++;
    }
    remaining -= count;
  }
  if (remaining !== 0) {
    changed = true;
    const dependencies = pinned(new Vec<Pinned<Property>>());
    const query = currentPackageJson.value.asProperty(dependencyList);
    if (query !== null) {
      const data = query.expr.data;
      if (data.kind === DataKind.EObject) {
        const obj = data.value;
        for (const p of vecSlice<Vec<Pinned<Property>>, Pinned<Property>>(storeRefAsPtr<EObject>(obj)!.properties)) {
          dependencies.push(copyProperty(p));
        }
      }
    }
    const target = dependencies.length + remaining - replacing;
    while (dependencies.length < target) dependencies.push(Property.default());
    for (const request of updates.value) {
      // There are no early-exit
      // paths between the top of this `for` body and here, so a plain post-loop assert
      // suffices (and avoids a `scopeguard` borrow conflict on
      // `request.eString`).
      if (request.eString !== null || (updateInPlace && request.packageId === INVALID_PACKAGE_ID)) continue;
      let k: usize = 0;
      while (k < dependencies.length) {
        const key = dependencies.room[k].key;
        if (key !== null) {
          const name = request.getName();
          if (!storeRefAsPtr<Pinned<EString>>(dataEString(key.data)!)!.eqlBytes(name)) {
            k++;
            // A range that linked a workspace member has nothing to move to.
            continue;
          }
          if (request.packageId === INVALID_PACKAGE_ID) {
            // Duplicate dependency (e.g., "react" in both "dependencies" and
            // "optionalDependencies"). Remove the old dependency.
            dependencies.room[k] = pinned(Property.default());
            // Drop the trailing slot (no shift).
            const newLen = dependencies.length - 1;
            dependencies.truncate(newLen);
          }
        }
        const next = Expr.allocate(pinned(EString.init(arenaDup(request.getResolvedName(manager.lockfile)))), LOC_EMPTY);
        dependencies.room[k].key = next;
        // Read by the `workspace:` arm of the write-back below. The other arms overwrite
        // it.
        const expr = dependencies.room[k].value;
        const literal = expr !== null ? expr.asUtf8StringLiteral() : null;
        const declared = literal !== null ? arenaDup(literal) : NOTHING;
        const nextAllocate = Expr.allocate(pinned(EString.init(declared)), LOC_EMPTY);
        dependencies.room[k].value = nextAllocate;
        request.eString = dataEString(dependencies.room[k].value!.data)!;
        break;
      }
      // For a non-aliased git/github/tarball/folder request, `getName()` is the
      // URL or path literal: the before-install edit keys its entry by that
      // literal, and the slot above was just re-keyed to the resolved package
      // name. If the list already declared this package under the resolved name
      // with a different literal (e.g. a new commit hash), that stale entry is
      // still present, so drop it or the file ends up with a duplicate key.
      if (!request.isAliased && k < dependencies.length) {
        const resolvedName = request.getResolvedName(manager.lockfile);
        let j: usize = dependencies.length;
        while (j > 0) {
          j--;
          if (j === k) continue;
          const key = dependencies.room[j].key;
          if (key !== null) {
            if (storeRefAsPtr<Pinned<EString>>(dataEString(key.data)!)!.eqlBytes(resolvedName)) {
              dependencies.remove(j);
              if (j < k) k--;
            }
          }
        }
      }
    }
    let needsNewDependencyList: boolean = true;
    const currentPackageJsonQuery = currentPackageJson.value.asProperty(dependencyList);
    let expr: Expr;
    if (currentPackageJsonQuery !== null && currentPackageJsonQuery.expr.data.kind === DataKind.EObject) {
      needsNewDependencyList = false;
      expr = currentPackageJsonQuery.expr;
    } else {
      expr = Expr.allocate(
        new EObject(
          /* properties */ astAllocVec<Pinned<Property>>(),
          /* commaAfterSpread */ LOC_EMPTY,
          /* isSingleLine */ false,
          /* isParenthesized */ false,
          /* wasOriginallyMacro */ false,
          /* closeBraceLoc */ LOC_EMPTY,
        ),
        LOC_EMPTY,
      );
    }
    let dependenciesObject = expr;
    const ref = new Ref<Data>(dependenciesObject.data);
    const result = dataEObjectMut(ref);
    dependenciesObject = dependenciesObject.withData(ref.value);
    const obj = result!;
    obj.properties.become(vecFromIter2(dependencies));
    if (vecLenU32(obj.properties) > 1) obj.alphabetizeProperties();
    if (needsNewDependencyList) {
      const obj = dataEObject(currentPackageJson.value.data);
      let rootProperties: Pinned<Vec<Pinned<Property>>>;
      if (obj !== null) {
        const all = vecSlice<Vec<Pinned<Property>>, Pinned<Property>>(storeRefAsPtr<EObject>(obj)!.properties);
        const vec2 = pinned(new Vec<Pinned<Property>>());
        vec2.reserve(all.length);
        for (const item of all) vec2.push(copyProperty(item));
        rootProperties = vec2;
      } else {
        rootProperties = new Vec<Pinned<Property>>();
      }
      const key = Expr.allocate(pinned(EString.init(arenaDup(dependencyList))), LOC_EMPTY);
      rootProperties.push(
        new Property(
          /* initializer */ null,
          PropertyKind.Normal,
          /* flags */ PROPERTY_NONE,
          /* classStaticBlock */ null,
          /* tsDecorators */ [],
          key,
          dependenciesObject,
          { kind: MetadataKind.MNone },
        ),
      );
      const properties = pinned(vecFromIter2(rootProperties));
      currentPackageJson.value = Expr.allocate(
        new EObject(
          properties.moved(),
          /* commaAfterSpread */ LOC_EMPTY,
          /* isSingleLine */ false,
          /* isParenthesized */ false,
          /* wasOriginallyMacro */ false,
          /* closeBraceLoc */ LOC_EMPTY,
        ),
        LOC_EMPTY,
      );
    }
  }
  const resolutions: Lasting<Pinned<ResolutionType<u64>>[]> = !options.beforeInstall
    ? multiArrayListItemsResolution(manager.lockfile.packages)
    : [];
  for (const request of updates.value) {
    const eString = request.eString;
    if (eString !== null) {
      // `bun update <pkg>` only moves registry entries. `bun add` replaces any entry.
      if (manager.subcommand === Subcommand.Update && !dependencyVersionTagIsNpm(literalTag(storeRefAsPtr<Pinned<EString>>(eString)!.data)))
        continue;
      if (request.packageId >= resolutions.length || resolutions[request.packageId].tag === TAG_Uninitialized) {
        // Either nothing satisfies it, or `picksLatestTag` handles it later, so it stays
        // as declared.
        if (updateToLatest || (manager.subcommand === Subcommand.Update && !options.beforeInstall)) continue;
        // The entry `bun update` is updating keeps its alias target whatever gets resolved.
        const existing: Bytes | null =
          manager.subcommand === Subcommand.Update && !storeRefAsPtr<Pinned<EString>>(eString)!.isBlank()
            ? storeRefAsPtr<Pinned<EString>>(eString)!.data
            : null;
        const requested = stringSlice(request.version.literal, request.getVersionBuf());
        // A bare `bun update <name>` parses as an empty dist-tag; `<name>@<tag>` is an explicit request.
        const explicitDistTag = request.version.tag() === DependencyVersionTag.DistTag && requested.length !== 0;
        let newLiteral: Bytes;
        if (existing !== null && request.version.tag() !== DependencyVersionTag.Npm && !explicitDistTag) {
          newLiteral = existing;
        } else {
          if (request.version.tag() === DependencyVersionTag.Uninitialized) newLiteral = letters("latest");
          else newLiteral = requested;
        }
        let versionLiteral = newLiteral;
        if (existing !== null) versionLiteral = withAliasOf(existing, versionLiteral);
        if (!isSame(storeRefAsPtr<Pinned<EString>>(eString)!.data, versionLiteral)) {
          changed = true;
          storeRefAsPtr<Pinned<EString>>(eString)!.data = arenaDup(versionLiteral);
        }
        continue;
      }
      const tag = resolutions[request.packageId].tag;
      let newLiteral: Bytes;
      if (tag === TAG_Npm) {
        block: {
          const installed = stringSlice(request.version.literal, request.getVersionBuf());
          const resolved = resolutions[request.packageId].npm().version;
          const stringBuf = manager.lockfile.buffers.stringBytes.bytes();
          // `bun update <name>` keeps a dist-tag literal as written unless --latest, like the bare path.
          if (manager.subcommand === Subcommand.Update && request.version.tag() === DependencyVersionTag.DistTag && !updateToLatest) {
            newLiteral = arenaDup(installed);
            break block;
          }
          if (manager.subcommand === Subcommand.Update) {
            const tag = request.version.tag();
            if (tag === DependencyVersionTag.DistTag || tag === DependencyVersionTag.Npm) {
              const entry = manager.updatingPackages.get(request.name);
              if (entry !== null) {
                const original = entry.originalVersionLiteral;
                const parts = splitNpmAlias(installed);
                let original2: Bytes;
                if (parts !== null) {
                  const npmAlias = splitNpmAlias(original);
                  original2 = withAliasOf(installed, npmAlias !== null ? npmAlias[1] : original);
                } else {
                  original2 = original;
                }
                // `--exact` never pins a peer range, as in `editUpdateEntries`.
                const other: Pinned<EString> | null = stringEntry(currentPackageJson.value, DEPENDENCY_GROUP_PEER.prop, request.name);
                const isPeer =
                  request.eString === null || other === null
                    ? request.eString === null && other === null
                    : storeRefEq(request.eString, other);
                const newVersion = updatedVersionLiteral(original2, resolved, stringBuf, options.exactVersions && !isPeer, updateToLatest);
                if (newVersion !== null) {
                  newLiteral = arenaDup(newVersion.bytes());
                  break block;
                }
                // no explicit `@range`: the row still spells the declared literal, which stays as written
                if (isSame(installed, entry.originalVersionLiteral)) {
                  newLiteral = arenaDup(installed);
                  break block;
                }
              }
            }
          }
          // `foo@npm:bar` (no version part) is saved like `foo` would be: `npm:bar@^<resolved>`.
          const parts = splitNpmAlias(installed);
          const bareAlias = parts !== null && parts[1].length === 0;
          const holds =
            request.version.tag() === DependencyVersionTag.DistTag ||
            bareAlias ||
            ((manager.subcommand === Subcommand.Update || options.exactVersions) &&
              isSomeAnd(request.version.tryNpm(), npm => !npm.version.isExact()));
          if (holds) {
            const newVersion = pinned(new Buf());
            const formatter = new Formatter();
            resolved.fmt(stringBuf).fmt(formatter);
            newVersion.addText(options.exactVersions ? "" : "^");
            newVersion.addText(formatter.text);
            newLiteral = withAliasOf(installed, arenaDup(newVersion.bytes()));
            break block;
          }
          newLiteral = arenaDup(installed);
        }
      } else {
        if (tag === TAG_Workspace && manager.subcommand === Subcommand.Update) continue;
        if (tag === TAG_Workspace) {
          // Don't use the bound dependency, because an unchanged resolution keeps the old
          // dependency's literal.
          if (literalTag(storeRefAsPtr<Pinned<EString>>(eString)!.data) === DependencyVersionTag.Workspace) {
            // An `npm:` alias stays as written. `workspace:*` would look the workspace up
            // by the entry's key, which is the alias and not the workspace's name.
            newLiteral = storeRefAsPtr<Pinned<EString>>(eString)!.data;
          } else if (splitNpmAlias(storeRefAsPtr<Pinned<EString>>(eString)!.data) !== null) {
            newLiteral = storeRefAsPtr<Pinned<EString>>(eString)!.data;
          } else {
            newLiteral = letters("workspace:*");
          }
        } else {
          newLiteral = arenaDup(stringSlice(request.version.literal, request.getVersionBuf()));
        }
      }
      if (!isSame(storeRefAsPtr<Pinned<EString>>(eString)!.data, newLiteral)) {
        changed = true;
        storeRefAsPtr<Pinned<EString>>(eString)!.data = newLiteral;
      }
    }
  }
  if (moveToTarget && isSame(dependencyList, DEPENDENCY_GROUP_PEER.prop)) {
    for (const request of updates.value) {
      const name = request.getResolvedName(manager.lockfile);
      const entry = stringEntry(currentPackageJson.value, dependencyList, name);
      const stringEntry2: Pinned<EString> | null = stringEntry(currentPackageJson.value, DEPENDENCY_GROUP_DEV.prop, name);
      if (entry !== null && stringEntry2 !== null) alsoDeclared.push([entry, stringEntry2]);
    }
  }
  // `bun add` without a group flag writes the new spec to every non-peer group that declares the
  // package. If this install skips one of those groups, only the entry chosen above is rewritten.
  if (!moveToTarget && manager.subcommand === Subcommand.Add) {
    const features = manager.options.localPackageFeatures;
    for (const request of updates.value) {
      const name = request.getResolvedName(manager.lockfile);
      const groups: [[DependencyGroup, boolean], [DependencyGroup, boolean], [DependencyGroup, boolean]] = [
        [DEPENDENCY_GROUP_DEPENDENCIES, true],
        [DEPENDENCY_GROUP_DEV, features.devDependencies],
        [DEPENDENCY_GROUP_OPTIONAL, features.optionalDependencies],
      ];
      const dependencyGroups: Lasting<[DependencyGroup, boolean][]> = [groups[0], groups[1], groups[2]];
      if (
        dependencyGroups.some(([group, followed]) => {
          return !followed && stringEntry(currentPackageJson.value, group.prop, name) !== null;
        })
      ) {
        continue;
      }
      const dependencyGroups2: Lasting<[DependencyGroup, boolean][]> = [groups[0], groups[1], groups[2]];
      let left = dependencyGroups2;
      let slot: Pinned<EString> | null = null;
      for (;;) {
        const left2 = left;
        if (left2.length === 0) break;
        left = subarray(left2, 1);
        const group = left2[0][0];
        const entry = stringEntry(currentPackageJson.value, group.prop, name);
        if (entry === null) continue;
        slot = entry;
        break;
      }
      if (slot !== null && request.eString !== null && storeRefEq(request.eString, slot)) {
        for (;;) {
          const left2 = left;
          if (left2.length === 0) break;
          left = subarray(left2, 1);
          const group = left2[0][0];
          const entry = stringEntry(currentPackageJson.value, group.prop, name);
          if (entry === null) continue;
          alsoDeclared.push([slot, entry]);
        }
      }
    }
  }
  for (const [slot, other] of alsoDeclared.all()) {
    if (!isSame(storeRefAsPtr<Pinned<EString>>(other)!.data, storeRefAsPtr<Pinned<EString>>(slot)!.data)) {
      changed = true;
      storeRefAsPtr<Pinned<EString>>(other)!.data = storeRefAsPtr<Pinned<EString>>(slot)!.data;
    }
  }
  return changed;
}

const TRUSTED_DEPENDENCIES_STRING: Bytes = bytesOf("trustedDependencies");

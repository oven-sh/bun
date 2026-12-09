"use on demand";
"use among threads";
import { Buf, bytesOf64 } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, cut, isSame, isText, kept } from "../../../rust/bytes.ts";
import { Ref, caught, orNull, unreachable } from "../../../rust/core.ts";
import { Formatter, formatted } from "../../../rust/formatting.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { usizeOf } from "../../../rust/integers.ts";
import { allFrom, anyFrom } from "../../../rust/lists.ts";
import { type Aim, Ptr, aim, aimed, loadedAll, storedAll } from "../../../rust/pointers.ts";
import { Records, loadedRecords, recordsOver, storedRecords } from "../../../rust/records.ts";
import { Pulled, Vec, pinned, roomy, rotate, vecOf } from "../../../rust/vec.ts";
import { addressOfBytes, bitOf, ch, int, letters, load64, store64, subarray, u64 } from "dough";
import {
  GitResolverAsResolverContext,
  NewResolverAsResolverContext,
  OnlyDependenciesAsResolverContext,
  Scripts,
  TarballResolverAsResolverContext,
  gypfileFromJson,
  loadScripts,
  scriptsParseAlloc,
} from "../../ahead.ts";
import { type EArray, type EObject, type EString, type ObjectJSON, type PropertyJSON, jsonValueAsStr } from "../../ast/e.ts";
import { type ArrayIterator, DataKind, type Expr, arrayIteratorNext } from "../../ast/expr.ts";
import type { Property } from "../../ast/g.ts";
import { Data, LOC_EMPTY, type Loc, Location, Log, RANGE_NONE, type Range, Source, locDefault, toSource } from "../../ast/index.ts";
import { storeRefAsPtr, storeRefGet2 } from "../../ast/nodes.ts";
import { trim } from "../../bun-alloc/index.ts";
import { ThrownErrorError } from "../../bun-core/error.ts";
import { escapeControlCharsFmt_BStr, quote } from "../../bun-core/fmt.ts";
import { crash, rawSliceFrom } from "../../bun-core/global.ts";
import { extendFromFn, growDefault } from "../../bun-core/index.ts";
import { Destination, ENABLE_ANSI_COLORS_STDERR, printTintedTo, printTo } from "../../bun-core/output.ts";
import { WHITESPACE_CHARS, hasPrefix, immutableLastIndexOfChar } from "../../bun-core/string/immutable.ts";
import { fdCwd, u64FromLeBytes, u64ToLeBytes, writeIntLe, zStrIsEmpty } from "../../bun-core/util.ts";
import { ArrayHashMap, StringSet } from "../../collections/array-hash-map.ts";
import { autoBitSetInitEmpty, autoBitSetIsSet, autoBitSetSet } from "../../collections/bit-set.ts";
import {
  ArrayIdentityContext,
  ArrayIdentityContextU64,
  type IdentityContext,
  type OfIdentityContextU64,
} from "../../collections/identity-context.ts";
import { MultiArrayList2 } from "../../collections/index.ts";
import { sortSliceBy } from "../../collections/index-sort.ts";
import { vecLenU32, vecSlice } from "../../collections/vec-ext.ts";
import type { HashMap } from "../../collections/zig-hash-map.ts";
import { u8s8Default } from "../../common/answers.ts";
import { OfU642 } from "../../common/manuals.ts";
import { ThrownNameTooLong } from "../../common/records.ts";
import { ownEql2, ownHash3, ownWriteAllBytes } from "../../common/traits.ts";
import {
  BEHAVIOR_BUNDLED,
  BEHAVIOR_OPTIONAL,
  type Behavior,
  DEPENDENCY_GROUP_DEPENDENCIES,
  DEPENDENCY_GROUP_DEV,
  DEPENDENCY_GROUP_OPTIONAL,
  DEPENDENCY_GROUP_PEER,
  DEPENDENCY_GROUP_WORKSPACES,
  Dependency,
  type DependencyGroup,
  DependencyVersion,
  DependencyVersionTag,
  type DependencyVersionValue,
  DependencyVersionValueKind,
  ExternalSlice,
  FEATURES_FOLDER,
  FEATURES_NPM,
  FEATURES_WORKSPACE,
  type Features,
  Repository,
  ResolutionValue,
  VersionedURLType,
  behaviorAdd,
  behaviorIsDev,
  behaviorIsEnabled,
  behaviorIsOptional,
  behaviorIsOptionalPeer,
  behaviorIsPeer,
  behaviorIsWorkspace,
  loadExternalSlice,
} from "../../install-types/resolver-hooks.ts";
import { Bin, Tag as BinTag, loadBin, valueInitDir, valueInitFile, valueInitNamedFile } from "../bin.ts";
import {
  PackageManagerAsNpmAliasRegistry,
  dependencyCloneIn_LockfileRealStringBuilderNoAliases,
  dependencyEql,
  dependencyParse,
  dependencyParseWithOptionalTag,
  dependencyRealname,
  isLinkPath,
  isSafeLockfilePackageName,
  linkPathForLockfile,
  namelessNpmAlias,
  parse as installDependencyParse,
  parseWithTag,
  trimLiteral,
} from "../dependency.ts";
import { ErrorKind, type InstallErrorError, ThrownInstallErrorError, errorFromErrorError } from "../error.ts";
import { Origin, alignerWrite, invalid_package_id } from "../index.ts";
import { Integrity } from "../integrity.ts";
import {
  type Cloner,
  type LinkedMembers,
  Lockfile,
  MAP,
  PatchedDep,
  PendingResolution,
  StringBuilder,
  hasWithHash,
  joinTopLevelDir,
  linkedWorkspacePath,
} from "../lockfile.ts";
import { mayStayUnresolved } from "./bun.lock.ts";
import type { StreamType } from "./bun.lockb.ts";
import { CatalogMap } from "./catalog-map.ts";
import { OverrideMap } from "./override-map.ts";
import { Meta, loadMeta } from "./package/meta.ts";
import { type MissingWorkspace, MissingWorkspaceKind, WorkspaceMap, namesArrayFromExpr, packageJsonDir } from "./package/workspace-map.ts";
import {
  Survivor,
  catalogEntriesMissingFromLockfile,
  exitIfSurvivorDependsOnMissing,
  keepsMissingWorkspaces,
  quotedNames,
  workspaceIsMissingOnDisk,
} from "./pruned-workspaces.ts";
import type { PackageManifest, PackageVersion } from "../npm.ts";
import { logMut, verboseInstall } from "../package-manager.ts";
import { repinsTarball } from "../package-manager/package-manager-directories.ts";
import { mayRefreshInPlace, refreshesInPlace } from "../package-manager/package-manager-enqueue.ts";
import { type LogLevel, enableFrozenLockfile, logLevelIsSilent, logLevelIsVerbose } from "../package-manager/package-manager-options.ts";
import type { GitResolver, PackageManager, TarballResolver } from "../package-manager/process-dependency-list.ts";
import { isUpdateRequest } from "../package-manager/update-request.ts";
import { GetJSONOptions, getResultUnwrap } from "../package-manager/workspace-package-jsoncache.ts";
import { postinstallOptimizerFromPackageJson } from "../postinstall-optimizer.ts";
import {
  ResolutionType,
  TAG_Folder,
  TAG_Git,
  TAG_Github,
  TAG_LocalTarball,
  TAG_Npm,
  TAG_RemoteTarball,
  TAG_Root,
  TAG_Symlink,
  TAG_Workspace,
  type TaggedValue,
  TaggedValueKind,
  loadResolutionType,
  loadResolutionTypeU64,
  tagBelongsInLockfile,
} from "../resolution.ts";
import type { NewResolver } from "../resolvers/folder-resolver.ts";
import { UpdateScope } from "../update-scope.ts";
import type { FixedBufferStreamVecU8 } from "../../io/write.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { allocSliceCopy2 } from "../../model/alloc/mimalloc-arena.ts";
import { errorWriter } from "../../model/core/output.ts";
import { initMap } from "../../model/install/bin-real.ts";
import { ThrownParsersErrorError, errorName } from "../../parsers/error.ts";
import { parsedJsonParsePackageJson, propertyValueLoc } from "../../parsers/json.ts";
import { GenericPath } from "../../paths/path.ts";
import type { HeapBackend } from "../../paths/path-backend.ts";
import { fromPortable } from "../../paths/portable.ts";
import { newParentRef, parentRefGet } from "../../ptr/index.ts";
import { FileSystem } from "../../resolver/index.ts";
import {
  ExternalString,
  type SemverStringString,
  builderStringHash,
  stringEql,
  stringFrom,
  stringIsEmpty,
  stringOrder,
  stringSlice,
  stringSliced,
} from "../../semver/index.ts";
import type { Group } from "../../semver/intersects.ts";
import { Wildcard, parse as semverSemverQueryParse } from "../../semver/semver-query.ts";
import {
  Tag as SemverVersionTag,
  VersionType,
  versionTypeIsTaggedVersionOnly,
  versionTypeParse,
  versionTypeParseUtf8,
} from "../../semver/version.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import { File } from "../../sys/file.ts";

export abstract class ResolverContext {
  abstract isVoid(): boolean;
  abstract checkBundledDependencies(): boolean;
  abstract resolve(a: Pinned<StringBuilder>, b: Expr): Pinned<ResolutionType<u64>> | ThrownInstallErrorError;
  abstract fallbackName(): Pinned<Buf> | null;
}

class ToScriptsOfPackageU64 extends Ptr<Scripts> {
  constructor(private readonly it: Pinned<Package<u64>>) {
    super();
  }

  get(): Scripts {
    return this.it.scripts;
  }

  set(x: Scripts): void {
    this.it.scripts = x;
  }
}

export class UnitAsResolverContext extends ResolverContext {
  constructor(readonly it: true) {
    super();
  }

  isVoid(): boolean {
    return unitIsVoid(true);
  }

  checkBundledDependencies(): boolean {
    return checkBundledDependencies(true);
  }

  resolve(a: Pinned<StringBuilder>, b: Expr): Pinned<ResolutionType<u64>> | ThrownInstallErrorError {
    const result = resolve(true, a, b);
    if (result instanceof ThrownInstallErrorError) return result;
    return result;
  }

  fallbackName(): Pinned<Buf> | null {
    return fallbackName_Unit(true);
  }
}

function exprAsUtf8(self: Expr): Bytes | null {
  "use inline";
  const data = self.data;
  if (data.kind === DataKind.EString) return storeRefAsPtr<Pinned<EString>>(data.value)!.string();
  return null;
}

const enum JsonObjectStringRowsKind {
  Classic,
  Json,
}
type JsonObjectStringRows =
  | { readonly kind: JsonObjectStringRowsKind.Classic; readonly first: Lasting<Pinned<Property>[]> }
  | { readonly kind: JsonObjectStringRowsKind.Json; readonly value: Lasting<PropertyJSON[]> };

function newJsonObjectStringRows(expr: Expr): JsonObjectStringRows | null {
  const data = expr.data;
  if (data.kind === DataKind.EObject) {
    const obj = data.value;
    return {
      kind: JsonObjectStringRowsKind.Classic,
      first: vecSlice<Vec<Pinned<Property>>, Pinned<Property>>(storeRefAsPtr<EObject>(obj)!.properties),
    };
  }
  if (data.kind === DataKind.EObjectJSON) {
    const obj = data.value;
    return { kind: JsonObjectStringRowsKind.Json, value: storeRefGet2<ObjectJSON>(obj).properties() };
  }
  return null;
}

function jsonObjectStringRowsLen(self: JsonObjectStringRows): usize {
  "use inline";
  if (self.kind === JsonObjectStringRowsKind.Classic) return self.first.length;
  return self.value.length;
}

function jsonObjectStringRowsNext(self: Ref<JsonObjectStringRows>): [Bytes, Bytes | null, Loc] | null {
  const x = self.value;
  if (x.kind === JsonObjectStringRowsKind.Classic) {
    let iter = x.first;
    const left = iter;
    if (left.length > 0) {
      iter = subarray(left, 1);
      self.value = { kind: JsonObjectStringRowsKind.Classic, first: iter } as JsonObjectStringRows;
    }
    if (left.length === 0) return null;
    const prop = left[0];
    const key = prop.key;
    if (key === null) return null;
    const keyBytes = exprAsUtf8(key);
    if (keyBytes === null) return null;
    const expr = prop.value;
    return [keyBytes, expr !== null ? exprAsUtf8(expr) : null, key.loc];
  }
  let iter = x.value;
  const left = iter;
  if (left.length > 0) {
    iter = subarray(left, 1);
    self.value = { kind: JsonObjectStringRowsKind.Json, value: iter } as JsonObjectStringRows;
  }
  if (left.length === 0) return null;
  const row = left[0];
  return [row.key, jsonValueAsStr(row.value), row.keyLoc];
}

export function valueLocOf(source: Pinned<Source>, keyLoc: Loc): Loc {
  "use inline";
  return propertyValueLoc(cowDeref_U8s(source.contents), keyLoc) ?? keyLoc;
}

/** Finds `"name"` in the file on disk. The cached tree can be of an edit that is not written. */
function nameRangeOnDisk(source: Pinned<Source>): Range {
  const log = Log.init();
  const json = parsedJsonParsePackageJson(source, log);
  if (!!(json instanceof ThrownParsersErrorError)) return RANGE_NONE;
  const name = json.root.asProperty(letters("name"));
  if (name !== null) return source.rangeOfString(valueLocOf(source, name.loc));
  return RANGE_NONE;
}

/**
 * Simultaneous `&mut` view of every column. Returned by
 * [`split_mut`]($trait::split_mut); columns are physically
 * disjoint (SoA layout — each occupies a distinct
 * `[COLUMN_OFFSET_PER_CAP[i]*cap ..)` byte range in the single
 * backing allocation), so holding all of them mutably at once is
 * sound. This is the safe replacement for the `items_raw` +
 * per-site `unsafe { &mut * }` pattern.
 */
class PackageColumnsMut implements Value {
  constructor(
    public name: Lasting<SemverStringString[]>,
    readonly nameHash: Lasting<u64[]>,
    readonly resolution: Lasting<Pinned<ResolutionType<u64>>[]>,
    readonly meta: Lasting<Pinned<Meta>[]>,
    readonly bin: Lasting<Bin[]>,
  ) {}
}

/**
 * Returns the path in the form that `dependency::Value.Folder` has in local packages, or `null` if it
 * is too long. `folder` is as the package.json in `pkgDir` spells it.
 */
export function folderRelativeToTopLevelDir(pkgDir: Bytes, folder: Bytes): Pinned<GenericPath<Pinned<HeapBackend>>> | null {
  const topLevelDir = FileSystem.get().topLevelDir();
  const joined = joinTopLevelDir([pkgDir, cowDeref_U8s(fromPortable(folder))]);
  if (joined === null) return null;
  const relative = pinned(GenericPath.relative(topLevelDir, joined.asSlice()).intoPortable());
  // empty when the package depends on itself
  if (zStrIsEmpty(relative.asSlice())) relative.setHeapBackend(letters("."));
  return orNull(() => relative.checkLen(), ThrownNameTooLong);
}

function invalidTrustedDependencies(log: Log, source: Pinned<Source>, loc: Loc): InstallErrorError {
  "use cold";
  if (ENABLE_ANSI_COLORS_STDERR[0]) {
    log.addErrorFmt(
      source,
      loc,
      'trustedDependencies expects an array of strings, e.g.\n  \u001b[0m\u001b[32m"trustedDependencies"\u001b[0m: [\n    \u001b[32m"package_name"\u001b[0m\n  ]',
    );
  } else {
    log.addErrorFmt(
      source,
      loc,
      'trustedDependencies expects an array of strings, e.g.\n  "trustedDependencies": [\n    "package_name"\n  ]',
    );
  }
  return { kind: ErrorKind.InvalidPackageJSON };
}

/** Warns once per file, because a workspace that changed is parsed twice into the same log. */
function warnIgnoredPatchedDependencies(log: Log, source: Pinned<Source>, keyLoc: Loc): void {
  "use cold";
  const all = log.msgs.all();
  if (
    !all.some(
      item =>
        isSame(cowDeref_U8s(item.data.text), TEXT) && item.data.location !== null && isSame(item.data.location.file, source.path.text),
    )
  ) {
    log.addRangeWarning(source, source.rangeOfString(keyLoc), TEXT);
  }
}

const TEXT: Bytes = bytesOf('ignoring "patchedDependencies" in workspace package, move it to the root package.json');

/**
 * A declared `trustedDependencies`, even `[]`, replaces the default list, so the set becomes
 * `Some`.
 */
export function parseAppendTrustedDependencies(
  trustedDependencies: Ref<Pinned<ArrayHashMap<u32, Bytes, ArrayIdentityContext>> | null>,
  log: Log,
  source: Pinned<Source>,
  json: Expr,
): true | ThrownInstallErrorError {
  const q = json.asProperty(letters("trustedDependencies"));
  if (q === null) return true;
  const data = q.expr.data;
  let count: usize;
  if (data.kind === DataKind.EArray) {
    const arr = data.value;
    count = vecLenU32(storeRefAsPtr<EArray>(arr)!.items);
  } else if (data.kind === DataKind.EArrayJSON) {
    const arr = data.value;
    count = storeRefGet2(arr).items().length;
  } else {
    return new ThrownInstallErrorError(invalidTrustedDependencies(log, source, q.loc));
  }
  if (trustedDependencies.value === null)
    trustedDependencies.value = ArrayHashMap.default2<u32, Bytes, ArrayIdentityContext, typeof ArrayIdentityContext>(ArrayIdentityContext);
  const trusted = trustedDependencies.value;
  trusted.ensureUnusedCapacity(count);
  const items = q.expr.asArray();
  if (items !== null) {
    let arrayIterator = items;
    for (;;) {
      const ref = new Ref<ArrayIterator>(arrayIterator);
      const item = arrayIteratorNext(ref);
      arrayIterator = ref.value;
      if (item === null) break;
      const name = item.asString();
      if (name === null) return new ThrownInstallErrorError(invalidTrustedDependencies(log, source, q.loc));
      trusted.putAssumeCapacityU32(int(builderStringHash(name) & 0xffffffffn), kept(name));
    }
  }
  return true;
}

export function multiArrayListSplitMut(
  self: Pinned<MultiArrayList2<Pinned<Package<u64>>, Vec<Pinned<ResolutionType<u64>>>>>,
): PackageColumnsMut {
  "use inline";
  const len = self.len;
  return new PackageColumnsMut(
    subarray(self.name.room, 0, len),
    subarray(self.nameHash.room, 0, len),
    subarray(self.resolution.room, 0, len),
    subarray(self.meta.room, 0, len),
    subarray(self.bin.room, 0, len),
  );
}

/**
 * Used by a migration, which may not have parsed the root package.json. Keeps what the migration
 * already recorded.
 */
export function appendPatchedDependencies(lockfile: Lockfile, json: Expr): void {
  const q = json.asProperty(letters("patchedDependencies"));
  if (q === null) return;
  const jsonObjectStringRows = newJsonObjectStringRows(q.expr);
  const all: Lasting<JsonObjectStringRows[]> = jsonObjectStringRows !== null ? [jsonObjectStringRows] : [];
  for (const part of all) {
    let iterator = part;
    for (;;) {
      const ref = new Ref<JsonObjectStringRows>(iterator);
      const result = jsonObjectStringRowsNext(ref);
      iterator = ref.value;
      if (result === null) break;
      const [key, value] = result;
      const hash = builderStringHash(key);
      if (value !== null && !lockfile.patchedDependencies.containsU64(hash)) {
        const path = lockfile.stringBuf().append(value);
        lockfile.patchedDependencies.put(hash, PatchedDep.getWithPath(path), ownHash3, ownEql2);
      }
    }
  }
}

export function multiArrayListItemsBin(
  self: Pinned<MultiArrayList2<Pinned<Package<u64>>, Vec<Pinned<ResolutionType<u64>>>>>,
): Lasting<Bin[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.bin.all();
}

export function multiArrayListItemsDependencies(
  self: Pinned<MultiArrayList2<Pinned<Package<u64>>, Vec<Pinned<ResolutionType<u64>>>>>,
): Lasting<ExternalSlice<Pinned<Dependency>>[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.dependencies.all();
}

export function multiArrayListItemsMeta(
  self: Pinned<MultiArrayList2<Pinned<Package<u64>>, Vec<Pinned<ResolutionType<u64>>>>>,
): Lasting<Pinned<Meta>[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.meta.all();
}

export function multiArrayListItemsName(
  self: Pinned<MultiArrayList2<Pinned<Package<u64>>, Vec<Pinned<ResolutionType<u64>>>>>,
): Lasting<SemverStringString[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.name.all();
}

export function multiArrayListItemsNameHash(
  self: Pinned<MultiArrayList2<Pinned<Package<u64>>, Vec<Pinned<ResolutionType<u64>>>>>,
): Lasting<u64[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.nameHash.all();
}

export function multiArrayListItemsResolution(
  self: Pinned<MultiArrayList2<Pinned<Package<u64>>, Vec<Pinned<ResolutionType<u64>>>>>,
): Lasting<Pinned<ResolutionType<u64>>[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.resolution.all();
}

export function multiArrayListItemsResolutions(
  self: Pinned<MultiArrayList2<Pinned<Package<u64>>, Vec<Pinned<ResolutionType<u64>>>>>,
): Lasting<ExternalSlice<u32>[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.resolutions.all();
}

export function multiArrayListItemsScripts(
  self: Pinned<MultiArrayList2<Pinned<Package<u64>>, Vec<Pinned<ResolutionType<u64>>>>>,
): Lasting<Scripts[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.scripts.all();
}

export function multiArrayListItemsBinMut(
  self: Pinned<MultiArrayList2<Pinned<Package<u64>>, Vec<Pinned<ResolutionType<u64>>>>>,
): Lasting<Bin[]> {
  return self.bin.all();
}

export function multiArrayListItemsDependenciesMut(
  self: Pinned<MultiArrayList2<Pinned<Package<u64>>, Vec<Pinned<ResolutionType<u64>>>>>,
): Lasting<ExternalSlice<Pinned<Dependency>>[]> {
  return self.dependencies.all();
}

export function multiArrayListItemsMetaMut(
  self: Pinned<MultiArrayList2<Pinned<Package<u64>>, Vec<Pinned<ResolutionType<u64>>>>>,
): Lasting<Pinned<Meta>[]> {
  return self.meta.all();
}

export function multiArrayListItemsResolutionMut(
  self: Pinned<MultiArrayList2<Pinned<Package<u64>>, Vec<Pinned<ResolutionType<u64>>>>>,
): Lasting<Pinned<ResolutionType<u64>>[]> {
  return self.resolution.all();
}

export function multiArrayListItemsResolutionsMut(
  self: Pinned<MultiArrayList2<Pinned<Package<u64>>, Vec<Pinned<ResolutionType<u64>>>>>,
): Lasting<ExternalSlice<u32>[]> {
  return self.resolutions.all();
}

export function multiArrayListItemsScriptsMut(
  self: Pinned<MultiArrayList2<Pinned<Package<u64>>, Vec<Pinned<ResolutionType<u64>>>>>,
): Lasting<Scripts[]> {
  return self.scripts.all();
}

export class Package<SemverIntType> implements Value {
  constructor(
    public name: SemverStringString,
    public nameHash: u64,
    /**
     * How this package has been resolved
     * When .tag is uninitialized, that means the package is not resolved yet.
     */
    readonly resolution: Inline<Pinned<ResolutionType<SemverIntType>>>,
    /**
     * dependencies & resolutions must be the same length
     * resolutions[i] is the resolved package ID for dependencies[i]
     * if resolutions[i] is an invalid package ID, then dependencies[i] is not resolved
     */
    public dependencies: ExternalSlice<Pinned<Dependency>>,
    /**
     * The resolved package IDs for this package's dependencies. Instead of storing this
     * on the `Dependency` struct within `.dependencies`, it is stored on the package itself
     * so we can access it faster.
     *
     * Each index in this array corresponds to the same index in dependencies.
     * Each value in this array corresponds to the resolved package ID for that dependency.
     *
     * So this is how you say "what package ID for lodash does this package actually resolve to?"
     *
     * By default, the underlying buffer is filled with "invalid_id" to indicate this package ID
     * was not resolved
     */
    public resolutions: ExternalSlice<u32>,
    readonly meta: Inline<Pinned<Meta>>,
    public bin: Bin,
    /**
     * If any of these scripts run, they will run in order:
     * 1. preinstall
     * 2. install
     * 3. postinstall
     * 4. preprepare
     * 5. prepare
     * 6. postprepare
     */
    public scripts: Scripts,
  ) {}

  copy(): Package<SemverIntType> {
    return new Package<SemverIntType>(
      this.name,
      this.nameHash,
      this.resolution.copy(),
      this.dependencies,
      this.resolutions,
      this.meta.copy(),
      this.bin,
      this.scripts,
    );
  }

  moved(): Package<SemverIntType> {
    return new Package<SemverIntType>(
      this.name,
      this.nameHash,
      this.resolution.copy(),
      this.dependencies,
      this.resolutions,
      this.meta.copy(),
      this.bin,
      this.scripts,
    );
  }

  become(this: Pinned<Package<SemverIntType>>, other: Package<SemverIntType>): void {
    this.name = other.name;
    this.nameHash = other.nameHash;
    this.resolution.become(other.resolution);
    this.dependencies = other.dependencies;
    this.resolutions = other.resolutions;
    this.meta.become(other.meta);
    this.bin = other.bin;
    this.scripts = other.scripts;
  }

  static default(): Package<u64> {
    "use inline";
    return new Package<u64>(
      /* name */ [0n],
      /* nameHash */ 0n,
      ResolutionType.default(),
      /* dependencies */ ExternalSlice.default2(),
      /* resolutions */ ExternalSlice.default2(),
      Meta.init(),
      Bin.default(),
      Scripts.default(),
    );
  }

  clone(this: Pinned<Package<u64>>, cloner: Pinned<Cloner>): u32 | ThrownInstallErrorError {
    const { old, lockfile: new_ } = cloner;
    const packageIdMapping = cloner.mapping;
    const oldStringBuf = old.buffers.stringBytes.bytes();
    const oldExternStringBuf = old.buffers.externStrings.all();
    const builder_ = pinned(StringBuilder.new(new_.buffers.stringBytes, new_.stringPool));
    const oldDependencies = this.dependencies.get(old.buffers.dependencies.all());
    const oldResolutions = this.resolutions.get<u32>(old.buffers.resolutions.all());
    // should be unnecessary, but Just In Case
    new_.buffers.dependencies.reserve(oldDependencies.length);
    new_.buffers.resolutions.reserve(oldDependencies.length);
    const prevLen = new_.buffers.dependencies.length;
    const end = prevLen + oldDependencies.length;
    const maxPackageId = old.packages.len >>> 0;
    // The zip-loops further below overwrite each slot with the real cloned value.
    extendFromFn(new_.buffers.dependencies, oldDependencies.length, given => Dependency.default2());
    extendFromFn(new_.buffers.resolutions, oldDependencies.length, given => invalid_package_id);
    const id = new_.packages.len >>> 0;
    const name = builder_.append<SemverStringString, typeof OfU642>(stringSlice(this.name, oldStringBuf), OfU642);
    const bin = this.bin.cloneWithBuffers(oldStringBuf, oldExternStringBuf, new_.buffers.externStrings, builder_);
    const nameHash = this.nameHash;
    const meta = pinned(this.meta.cloneInto(id, oldStringBuf, builder_));
    const resolution = pinned(this.resolution.cloneInto(oldStringBuf, builder_));
    const scripts = this.scripts.cloneInto(oldStringBuf, builder_);
    const dependencies = ExternalSlice.new<Pinned<Dependency>>(prevLen, (end - prevLen) >>> 0);
    const resolutions = ExternalSlice.new<u32>(prevLen, (end - prevLen) >>> 0);
    const pkgValue = pinned(new Package<u64>(name, nameHash, resolution.moved(), dependencies, resolutions, meta.moved(), bin, scripts));
    const dependencies2 = subarray(new_.buffers.dependencies.room, prevLen, end);
    const count = Math.min(oldDependencies.length, dependencies2.length);
    for (let i = 0; i < count; i++) {
      const oldDep = oldDependencies[i];
      const newDep = dependencies2[i];
      const result = dependencyCloneIn_LockfileRealStringBuilderNoAliases(oldDep, oldStringBuf, builder_);
      if (result instanceof ThrownInstallErrorError) return result;
      newDep.become(result);
    }
    const newPackage = pinned(new_.appendPackageWithId(pkgValue, id));
    packageIdMapping[this.meta.id] = newPackage.meta.id;
    if (cloner.manager.preinstallState.length > 0)
      cloner.manager.preinstallState.room[newPackage.meta.id] = cloner.oldPreinstallState.room[this.meta.id];
    const resolutions2 = subarray(new_.buffers.resolutions.room, prevLen, end);
    const count2 = Math.min(oldResolutions.length, resolutions2.length);
    for (let i = 0; i < count2; i++) {
      const oldResolution = oldResolutions[i];
      if (oldResolution >= maxPackageId) {
        resolutions2[i] = invalid_package_id;
        continue;
      }
      const pending: PendingResolution = new PendingResolution(oldResolution, (newPackage.resolutions.off + i) >>> 0);
      // A weak peer must not keep its target alive. It's bound in `Cloner.flush`.
      if (old.isWeakPeer((this.dependencies.off + i) >>> 0, oldResolution) && old.heldAtLoad.isSetAllowOutOfBound(oldResolution, true)) {
        cloner.weakPeers.push(pending);
        continue;
      }
      const mapped = packageIdMapping[oldResolution];
      if (mapped < maxPackageId) resolutions2[i] = mapped;
      else cloner.cloneQueue.push(pending);
    }
    return newPackage.meta.id;
  }

  static fromNpm(
    lockfile: Lockfile,
    log: Log,
    logLevel: LogLevel,
    manifest: Pinned<PackageManifest>,
    version: VersionType<u64>,
    packageVersionPtr: Pinned<PackageVersion>,
    features: Features,
  ): Package<u64> {
    const package_ = pinned(Package.default());
    const packageVersion = pinned(packageVersionPtr.copy());
    const out = pinned(roomy<DependencyGroup>(4));
    if (features.dependencies) out.push(DEPENDENCY_GROUP_DEPENDENCIES);
    if (features.devDependencies) out.push(DEPENDENCY_GROUP_DEV);
    if (features.optionalDependencies) out.push(DEPENDENCY_GROUP_OPTIONAL);
    if (features.peerDependencies) out.push(DEPENDENCY_GROUP_PEER);
    const dependencyGroups = out.all();
    const stringBuilder = pinned(StringBuilder.new(lockfile.buffers.stringBytes, lockfile.stringPool));
    let sum: u32 = 0;
    for (const dependencyGroup of dependencyGroups) sum += packageVersion.depGroup(dependencyGroup.field).value.len;
    let totalDependenciesCount: u32 = sum;
    const { dependencies: dependenciesList, resolutions: resolutionsList } = lockfile.buffers;
    dependenciesList.reserve(totalDependenciesCount);
    resolutionsList.reserve(totalDependenciesCount);
    const packageName = stringBuilder.append<ExternalString, typeof ExternalString>(manifest.getName(), ExternalString);
    package_.nameHash = packageName.hash;
    package_.name = packageName.value;
    const version2 = version.append(manifest.stringBuf, stringBuilder);
    const url = stringBuilder.append<SemverStringString, typeof OfU642>(manifest.str(packageVersionPtr.tarballUrl), OfU642);
    package_.resolution.become(ResolutionType.init({ kind: TaggedValueKind.Npm, value: new VersionedURLType<u64>(url, version2) }));
    const totalLen = dependenciesList.length + totalDependenciesCount;
    const depStart = dependenciesList.length;
    extendFromFn(dependenciesList, totalDependenciesCount, given => Dependency.default2());
    const dependencies = subarray(dependenciesList.room, depStart, totalLen);
    totalDependenciesCount = 0;
    for (const group of dependencyGroups) {
      const map = packageVersion.depGroup(group.field);
      const keys = map.name.get(manifest.externalStrings);
      const versionStrings = map.value.get(manifest.externalStringsForVersions);
      const isPeer = isText(group.field, "peer_dependencies");
      const count = Math.min(keys.length, versionStrings.length);
      outer2: for (let i = 0; i < count; i++) {
        const key = keys[i];
        const versionString_ = versionStrings[i];
        // The problem is in another package's manifest, so it isn't reported as this
        // project's error.
        const declared = versionString_.slice(manifest.stringBuf);
        if (key.slice(manifest.stringBuf).length === 0 || namelessNpmAlias(declared) !== null) {
          if (logLevelIsVerbose(logLevel)) {
            log.addWarningFmt(
              null,
              LOC_EMPTY,
              `skipping unnamed dependency of ${formatted(f => escapeControlCharsFmt_BStr(manifest.getName(), f))}@${formatted(f => version.fmt(manifest.stringBuf).fmt(f))} ("${formatted(f => escapeControlCharsFmt_BStr(declared, f))}" in "${asUtf8(group.prop)}")`,
            );
          }
          continue;
        }
        // Duplicate peer & dev dependencies are promoted to whichever appeared first
        // In practice, npm validates this so it shouldn't happen
        let duplicateAt: usize | null = null;
        if (behaviorIsPeer(group.behavior) || behaviorIsDev(group.behavior) || behaviorIsOptional(group.behavior)) {
          for (let j = 0; j < totalDependenciesCount; j++) {
            const dependency = dependencies[j];
            if (dependency.nameHash === key.hash) {
              if (behaviorIsOptional(group.behavior)) {
                duplicateAt = j as usize | null;
                break;
              }
              continue outer2;
            }
          }
        }
        const name = stringBuilder.append<ExternalString, typeof ExternalString>(key.slice(manifest.stringBuf), ExternalString);
        const depVersion = stringBuilder.append<SemverStringString, typeof OfU642>(versionString_.slice(manifest.stringBuf), OfU642);
        const sliced = stringSliced(depVersion, stringBuilder.stringBytes.bytes());
        let behavior: Behavior = group.behavior;
        if (isPeer) {
          // The running runtime is the `bun` a package asks for.
          if (i >>> 0 < packageVersion.nonOptionalPeerDependenciesStart || isText(key.slice(manifest.stringBuf), "bun")) {
            behavior |= BEHAVIOR_OPTIONAL;
          } else {
            behavior &= ~BEHAVIOR_OPTIONAL & 255;
          }
        }
        let allDependenciesBundled: boolean = packageVersionPtr.allDependenciesBundled();
        if (!allDependenciesBundled) {
          const hash = name.hash;
          allDependenciesBundled = packageVersion.bundledDependencies.get(manifest.bundledDepsBuf).includes(hash);
        }
        if (allDependenciesBundled) behavior |= BEHAVIOR_BUNDLED;
        // An `npm:` alias in a registry manifest applies to this dependency
        // only, so it is not registered as one of the project's aliases.
        const name2 = name.value;
        const nameHash = name.hash;
        const version2 =
          dependencyParse<u64 | null, Log | null>(name.value, name.hash, sliced.slice, sliced, log, null) ?? DependencyVersion.default();
        const dependency = pinned(new Dependency(nameHash, name2, version2, behavior));
        CatalogMap.stripReference(dependency);
        // If a dependency appears in both "dependencies" and "optionalDependencies", it is considered optional!
        if (behaviorIsOptional(group.behavior)) {
          if (duplicateAt !== null) {
            // need to shift dependencies after the duplicate to maintain sort order
            // (in-place left-rotate by 1 over `[j .. total_dependencies_count)`)
            rotate(dependencies, duplicateAt, totalDependenciesCount, 1);
            // https://docs.npmjs.com/cli/v8/configuring-npm/package-json#optionaldependencies
            // > Entries in optionalDependencies will override entries of the same name in dependencies, so it's usually best to only put in one place.
            dependencies[totalDependenciesCount - 1] = dependency;
            continue;
          }
        }
        dependencies[totalDependenciesCount] = dependency;
        totalDependenciesCount = (totalDependenciesCount + 1) >>> 0;
      }
    }
    package_.bin = packageVersion.bin.cloneWithBuffers(
      manifest.stringBuf,
      manifest.externStringsBinEntries,
      lockfile.buffers.externStrings,
      stringBuilder,
    );
    package_.meta.arch = packageVersion.cpu;
    package_.meta.os = packageVersion.os;
    package_.meta.libc = packageVersion.libc;
    package_.meta.integrity.become(packageVersion.integrity);
    package_.meta.setHasInstallScript(packageVersion.hasInstallScript);
    package_.dependencies = package_.dependencies.withOff(depStart);
    package_.dependencies = package_.dependencies.withLen(totalDependenciesCount);
    package_.resolutions = package_.resolutions.withOff(package_.dependencies.off);
    package_.resolutions = package_.resolutions.withLen(package_.dependencies.len);
    const newLength = package_.dependencies.len + depStart;
    extendFromFn(resolutionsList, package_.dependencies.len, given => invalid_package_id);
    // Shrink off the unused default-initialized tail (`new_length <= total_len`).
    dependenciesList.truncate(newLength);
    return package_.copy();
  }

  parse(
    this: Pinned<Package<u64>>,
    lockfile: Lockfile,
    pm: PackageManager,
    log: Log,
    source: Pinned<Source>,
    resolver: Pinned<GitResolver>,
    features: Features,
  ): true | ThrownInstallErrorError {
    const parsed = parsedJsonParsePackageJson(source, log);
    if (parsed instanceof ThrownParsersErrorError) {
      const err = parsed.error;
      log.print(errorWriter());
      const p2 = errorName(err);
      const sourceP = source.path.prettyDir();
      printTintedTo(Destination.Stderr, c => `${c.r}${c.red}${p2}${c.r} parsing package.json in ${c.b}"${asUtf8(sourceP)}"${c.r}\n`);
      crash();
    }
    return this.parseWithJson(lockfile, pm, log, source, parsed.root, new GitResolverAsResolverContext(resolver), features);
  }

  parse_2(
    this: Pinned<Package<u64>>,
    lockfile: Lockfile,
    pm: PackageManager,
    log: Log,
    source: Pinned<Source>,
    resolver: Pinned<NewResolver>,
    features: Features,
  ): true | ThrownInstallErrorError {
    const parsed = parsedJsonParsePackageJson(source, log);
    if (parsed instanceof ThrownParsersErrorError) {
      const err = parsed.error;
      log.print(errorWriter());
      const p2 = errorName(err);
      const sourceP = source.path.prettyDir();
      printTintedTo(Destination.Stderr, c => `${c.r}${c.red}${p2}${c.r} parsing package.json in ${c.b}"${asUtf8(sourceP)}"${c.r}\n`);
      crash();
    }
    return this.parseWithJson(lockfile, pm, log, source, parsed.root, new NewResolverAsResolverContext(resolver), features);
  }

  parseU64(
    this: Pinned<Package<u64>>,
    lockfile: Lockfile,
    pm: PackageManager,
    log: Log,
    source: Pinned<Source>,
    features: Features,
  ): true | ThrownInstallErrorError {
    const parsed = parsedJsonParsePackageJson(source, log);
    if (parsed instanceof ThrownParsersErrorError) {
      const err = parsed.error;
      log.print(errorWriter());
      const p2 = errorName(err);
      const sourceP = source.path.prettyDir();
      printTintedTo(Destination.Stderr, c => `${c.r}${c.red}${p2}${c.r} parsing package.json in ${c.b}"${asUtf8(sourceP)}"${c.r}\n`);
      crash();
    }
    return this.parseWithJson(lockfile, pm, log, source, parsed.root, new OnlyDependenciesAsResolverContext(), features);
  }

  parseTarballResolver(
    this: Pinned<Package<u64>>,
    lockfile: Lockfile,
    pm: PackageManager,
    log: Log,
    source: Pinned<Source>,
    resolver: Pinned<TarballResolver>,
    features: Features,
  ): true | ThrownInstallErrorError {
    const p = parsedJsonParsePackageJson(source, log);
    if (p instanceof ThrownParsersErrorError) {
      const err = p.error;
      log.print(errorWriter());
      const p2 = errorName(err);
      const sourceP = source.path.prettyDir();
      printTintedTo(Destination.Stderr, c => `${c.r}${c.red}${p2}${c.r} parsing package.json in ${c.b}"${asUtf8(sourceP)}"${c.r}\n`);
      crash();
    }
    const parsed = p;
    return this.parseWithJson(lockfile, pm, log, source, parsed.root, new TarballResolverAsResolverContext(resolver), features);
  }

  parse_5(
    this: Pinned<Package<u64>>,
    lockfile: Lockfile,
    pm: PackageManager,
    log: Log,
    source: Pinned<Source>,
    resolver: true,
    features: Features,
  ): true | ThrownInstallErrorError {
    const parsed = parsedJsonParsePackageJson(source, log);
    if (parsed instanceof ThrownParsersErrorError) {
      const err = parsed.error;
      log.print(errorWriter());
      const p2 = errorName(err);
      const sourceP = source.path.prettyDir();
      printTintedTo(Destination.Stderr, c => `${c.r}${c.red}${p2}${c.r} parsing package.json in ${c.b}"${asUtf8(sourceP)}"${c.r}\n`);
      crash();
    }
    return this.parseWithJson(lockfile, pm, log, source, parsed.root, new UnitAsResolverContext(resolver), features);
  }

  /**
   * Borrow-splitting bridge for `processDependencyList`, with `Features.NPM`. Borrowck
   * rejects passing `manager.lockfile`, `manager`, `manager.log` as three separate args
   * overlapping `&mut self`, so split via raw pointer here.
   */
  parseFromRealManager(
    this: Pinned<Package<u64>>,
    manager: PackageManager,
    source: Pinned<Source>,
    resolver: Pinned<GitResolver>,
  ): true | ThrownInstallErrorError {
    const log = logMut(manager);
    const lockfile: Lockfile | null = manager.lockfile;
    return this.parse(lockfile, manager, log, source, resolver, FEATURES_NPM);
  }

  /**
   * Borrow-splitting bridge for `processDependencyList`, with `Features.NPM`. Borrowck
   * rejects passing `manager.lockfile`, `manager`, `manager.log` as three separate args
   * overlapping `&mut self`, so split via raw pointer here.
   */
  parseFromRealManagerU64(
    this: Pinned<Package<u64>>,
    manager: PackageManager,
    source: Pinned<Source>,
    resolver: Pinned<TarballResolver>,
  ): true | ThrownInstallErrorError {
    const log = logMut(manager);
    const lockfile: Lockfile | null = manager.lockfile;
    return this.parseTarballResolver(lockfile, manager, log, source, resolver, FEATURES_NPM);
  }

  parseWithJson(
    this: Pinned<Package<u64>>,
    lockfile: Lockfile,
    pm: PackageManager,
    log: Log,
    source: Pinned<Source>,
    json: Expr,
    resolver: ResolverContext,
    features: Features,
  ): true | ThrownInstallErrorError {
    "use noinline";
    const stringBuilder = pinned(StringBuilder.new(lockfile.buffers.stringBytes, lockfile.stringPool));
    // Used by `asString` for transcoding. The result is only borrowed until
    // `stringBuilder.append` copies it.
    // While it's live, read `stringBytes` through `stringBuilder.stringBytes`.
    let totalDependenciesCount: u32 = 0;
    this.meta.origin = features.isMain ? Origin.Local : Origin.Npm;
    this.name = [0n];
    this.nameHash = 0n;
    let name: Bytes;
    block: {
      const nameQ = json.asProperty(letters("name"));
      if (nameQ !== null) {
        const name2 = exprAsUtf8(nameQ.expr);
        if (name2 !== null) {
          if (name2.length !== 0) {
            // Non-root names become bun.lock `packages` keys, read back only if safe.
            if (features.isMain || isSafeLockfilePackageName(name2)) {
              name = name2;
              break block;
            }
            if (resolver.fallbackName() === null) {
              log.addErrorFmt(source, valueLocOf(source, nameQ.loc), `invalid package name ${formatted(f => quote(name2).fmt2(f))}`);
              return new ThrownInstallErrorError({ kind: ErrorKind.InvalidPackageJSON });
            }
          }
        }
      }
      const fallbackName = resolver.fallbackName();
      if (fallbackName !== null) name = allocSliceCopy2(fallbackName.bytes());
      else name = NOTHING;
    }
    const out = pinned(roomy<DependencyGroup>(5));
    if (features.workspaces) out.push(DEPENDENCY_GROUP_WORKSPACES);
    if (features.dependencies) out.push(DEPENDENCY_GROUP_DEPENDENCIES);
    if (features.devDependencies) out.push(DEPENDENCY_GROUP_DEV);
    if (features.optionalDependencies) out.push(DEPENDENCY_GROUP_OPTIONAL);
    if (features.peerDependencies) out.push(DEPENDENCY_GROUP_PEER);
    const workspaceNames = pinned(WorkspaceMap.init());
    // pnpm/yarn synthesise an implicit `"*"` optional peer for entries
    // that appear in `peerDependenciesMeta` but not in
    // `peerDependencies`. Track the original key string so the
    // post-build pass can emit a real `Dependency` for any meta-only
    // names that nothing in the build loop consumed.
    const optionalPeerDependencies = pinned(
      ArrayHashMap.default2<u64, Bytes, ArrayIdentityContextU64, typeof ArrayIdentityContextU64>(ArrayIdentityContextU64),
    );
    if (features.peerDependencies) {
      const peerDependenciesMeta = json.asProperty(letters("peerDependenciesMeta"));
      if (peerDependenciesMeta !== null) {
        optionalPeerDependencies.ensureUnusedCapacity(peerDependenciesMeta.expr.propertyCount());
        peerDependenciesMeta.expr.forEachProperty((key, keyLoc, meta) => {
          const optional = meta.asProperty(letters("optional"));
          if (optional === null) return;
          const data = optional.expr.data;
          if (!(data.kind === DataKind.EBoolean && data.value)) return;
          const key2 = allocSliceCopy2(key);
          optionalPeerDependencies.putAssumeCapacity(builderStringHash(key2), key2, ownHash3, ownEql2);
          totalDependenciesCount = (totalDependenciesCount + 1) >>> 0;
        });
      }
    }
    // Only the `workspaces` group reads this. A parse without it may hold `&mut *pm.lockfile`.
    const missingWorkspace: MissingWorkspace = pm.options.runtimeAutoInstall
      ? { kind: MissingWorkspaceKind.SkipEmptyToo }
      : features.workspaces && keepsMissingWorkspaces(pm)
        ? { kind: MissingWorkspaceKind.SkipIfInLockfile, value: pm.lockfile }
        : { kind: MissingWorkspaceKind.Error };
    for (const group of out.all()) {
      const dependenciesQ = json.asProperty(group.prop);
      if (dependenciesQ !== null) {
        if (dependenciesQ.expr.isArray()) {
          if (!behaviorIsWorkspace(group.behavior)) {
            if (ENABLE_ANSI_COLORS_STDERR[0]) {
              log.addErrorFmt(
                source,
                dependenciesQ.loc,
                `${asUtf8(group.prop)} expects a map of specifiers, e.g.\n  \u001b[0m\u001b[32m"${asUtf8(group.prop)}"\u001b[0m: {\n    <green>"bun"<r>: <green>"latest"<r>\n  }`,
              );
            } else {
              log.addErrorFmt(
                source,
                dependenciesQ.loc,
                `${asUtf8(group.prop)} expects a map of specifiers, e.g.\n  "${asUtf8(group.prop)}": {\n    <green>"bun"<r>: <green>"latest"<r>\n  }`,
              );
            }
            return new ThrownInstallErrorError({ kind: ErrorKind.InvalidPackageJSON });
          }
          const arr = namesArrayFromExpr(dependenciesQ.expr, valueLocOf(source, dependenciesQ.loc))!;
          const result = workspaceNames.processNamesArray(
            pm.workspacePackageJsonCache,
            log,
            arr,
            source,
            dependenciesQ.loc,
            missingWorkspace,
          );
          if (result instanceof ThrownInstallErrorError) return result;
          totalDependenciesCount = (totalDependenciesCount + result) >>> 0;
        } else {
          const rows = newJsonObjectStringRows(dependenciesQ.expr);
          if (rows !== null) {
            if (behaviorIsWorkspace(group.behavior)) {
              // yarn workspaces expects a "workspaces" property shaped like this:
              //
              //    "workspaces": {
              //        "packages": [
              //           "path/to/package"
              //        ]
              //    }
              //
              const packagesQuery = dependenciesQ.expr.asProperty(letters("packages"));
              if (packagesQuery !== null) {
                const packagesExpr = packagesQuery.expr;
                const packagesLoc =
                  dependenciesQ.expr.data.kind === DataKind.EObject ? packagesExpr.loc : valueLocOf(source, packagesQuery.loc);
                if (!packagesExpr.isArray()) {
                  log.addErrorFmt(
                    source,
                    packagesLoc,
                    '"workspaces.packages" expects an array of strings, e.g.\n  "workspaces": {\n    "packages": [\n      "path/to/package"\n    ]\n  }',
                  );
                  return new ThrownInstallErrorError({ kind: ErrorKind.InvalidPackageJSON });
                }
                const packagesArr = namesArrayFromExpr(packagesExpr, packagesLoc)!;
                const result = workspaceNames.processNamesArray(
                  pm.workspacePackageJsonCache,
                  log,
                  packagesArr,
                  source,
                  packagesLoc,
                  missingWorkspace,
                );
                if (result instanceof ThrownInstallErrorError) return result;
                totalDependenciesCount = (totalDependenciesCount + result) >>> 0;
              }
              // "workspaces": { "selfContained": ["apps/desktop"] } — workspaces
              // (by path or name) whose node_modules must be complete and
              // physical; see docs/pm/workspaces.mdx.
              const q = dependenciesQ.expr.asProperty(letters("selfContained"));
              if (q !== null) {
                if (!q.expr.isArray()) {
                  log.addErrorFmt(source, q.expr.loc, '"workspaces.selfContained" expects an array of workspace paths or names');
                  return new ThrownInstallErrorError({ kind: ErrorKind.InvalidPackageJSON });
                }
                const owned = pinned(new Vec<Pinned<Buf>>());
                const items = q.expr.asArray();
                if (items !== null) {
                  let arrayIterator = items;
                  for (;;) {
                    const ref = new Ref<ArrayIterator>(arrayIterator);
                    const item = arrayIteratorNext(ref);
                    arrayIterator = ref.value;
                    if (item === null) break;
                    const s = item.asString();
                    if (s === null) {
                      log.addErrorFmt(source, item.loc, '"workspaces.selfContained" entries must be strings (workspace paths or names)');
                      return new ThrownInstallErrorError({ kind: ErrorKind.InvalidPackageJSON });
                    }
                    owned.push(Buf.of(s));
                  }
                }
                const bufs = owned.all();
                const list = pinned(new Vec<Bytes>());
                list.reserve(bufs.length);
                for (const buf of bufs) list.push(buf.bytes());
                for (const unmatched of workspaceNames.markSelfContained(list.all()).all()) {
                  log.addWarningFmt(
                    source,
                    q.expr.loc,
                    `"workspaces.selfContained": "${formatted(f => escapeControlCharsFmt_BStr(unmatched, f))}" does not match any workspace path or name`,
                  );
                }
              }
            } else {
              const count = jsonObjectStringRowsLen(rows) >>> 0;
              let iterator = rows;
              for (;;) {
                const ref = new Ref<JsonObjectStringRows>(iterator);
                const result = jsonObjectStringRowsNext(ref);
                iterator = ref.value;
                if (result === null) break;
                const [, value, keyLoc] = result;
                if (value === null) {
                  if (ENABLE_ANSI_COLORS_STDERR[0]) {
                    log.addErrorFmt(
                      source,
                      valueLocOf(source, keyLoc),
                      `${asUtf8(group.prop)} expects a map of specifiers, e.g.\n  \u001b[0m\u001b[32m"${asUtf8(group.prop)}"\u001b[0m: {\n    <green>"bun"<r>: <green>"latest"<r>\n  }`,
                    );
                  } else {
                    log.addErrorFmt(
                      source,
                      valueLocOf(source, keyLoc),
                      `${asUtf8(group.prop)} expects a map of specifiers, e.g.\n  "${asUtf8(group.prop)}": {\n    <green>"bun"<r>: <green>"latest"<r>\n  }`,
                    );
                  }
                  return new ThrownInstallErrorError({ kind: ErrorKind.InvalidPackageJSON });
                }
              }
              totalDependenciesCount = (totalDependenciesCount + count) >>> 0;
            }
          } else {
            if (behaviorIsWorkspace(group.behavior)) {
              if (ENABLE_ANSI_COLORS_STDERR[0]) {
                log.addErrorFmt(
                  source,
                  dependenciesQ.loc,
                  '"workspaces" expects an array of strings, e.g.\n  \u001b[0m\u001b[32m"workspaces"\u001b[0m: [\n    \u001b[32m"path/to/package"\u001b[0m\n  ]',
                );
              } else {
                log.addErrorFmt(
                  source,
                  dependenciesQ.loc,
                  '"workspaces" expects an array of strings, e.g.\n  "workspaces": [\n    "path/to/package"\n  ]',
                );
              }
            } else if (ENABLE_ANSI_COLORS_STDERR[0]) {
              log.addErrorFmt(
                source,
                dependenciesQ.loc,
                `${asUtf8(group.prop)} expects a map of specifiers, e.g.\n  \u001b[0m\u001b[32m"${asUtf8(group.prop)}"\u001b[0m: {\n    <green>"bun"<r>: <green>"latest"<r>\n  }`,
              );
            } else {
              log.addErrorFmt(
                source,
                dependenciesQ.loc,
                `${asUtf8(group.prop)} expects a map of specifiers, e.g.\n  "${asUtf8(group.prop)}": {\n    <green>"bun"<r>: <green>"latest"<r>\n  }`,
              );
            }
            return new ThrownInstallErrorError({ kind: ErrorKind.InvalidPackageJSON });
          }
        }
      }
    }
    workspaceNames.warnSkipped(log);
    if (features.trustedDependencies) {
      const ref = new Ref<Pinned<ArrayHashMap<u32, Bytes, ArrayIdentityContext>> | null>(lockfile.trustedDependencies);
      const result = parseAppendTrustedDependencies(ref, log, source, json);
      lockfile.trustedDependencies = ref.value;
      if (result instanceof ThrownInstallErrorError) return result;
    }
    if (features.isMain) {
      lockfile.packageExtensions.parse(log, source, json);
      postinstallOptimizerFromPackageJson(pm.postinstallOptimizer, json);
    }
    lockfile.buffers.dependencies.reserve(totalDependenciesCount);
    lockfile.buffers.resolutions.reserve(totalDependenciesCount);
    const off = lockfile.buffers.dependencies.length;
    // Only appended to the lockfile after the last `?`, because a caller may swallow an error
    // and call this again.
    const packageDependencies = pinned(roomy<Pinned<Dependency>>(totalDependenciesCount));
    if (name.length !== 0) {
      const externalString = stringBuilder.append<ExternalString, typeof ExternalString>(name, ExternalString);
      this.name = externalString.value;
      this.nameHash = externalString.hash;
    }
    if (!features.isMain) {
      if (!resolver.isVoid()) {
        const resolve = resolver.resolve(stringBuilder, json);
        if (resolve instanceof ThrownInstallErrorError) return resolve;
        this.resolution.become(resolve);
      }
    } else {
      this.resolution.become(ResolutionType.init({ kind: TaggedValueKind.Root }));
    }
    if (features.patchedDependencies) {
      const patchedDeps = json.asProperty(letters("patchedDependencies"));
      if (patchedDeps !== null) {
        const rows = newJsonObjectStringRows(patchedDeps.expr);
        if (rows !== null) {
          lockfile.patchedDependencies.ensureTotalCapacity(jsonObjectStringRowsLen(rows));
          let iterator = rows;
          for (;;) {
            const ref = new Ref<JsonObjectStringRows>(iterator);
            const result = jsonObjectStringRowsNext(ref);
            iterator = ref.value;
            if (result === null) break;
            const [key, value] = result;
            if (value === null) continue;
            const keyhash = builderStringHash(key);
            const patchPath = stringBuilder.append<SemverStringString, typeof OfU642>(value, OfU642);
            lockfile.patchedDependencies.put(keyhash, PatchedDep.getWithPath(patchPath), ownHash3, ownEql2);
          }
        }
      }
    } else if (features.isWorkspace) {
      const patchedDeps = json.asProperty(letters("patchedDependencies"));
      if (patchedDeps !== null) warnIgnoredPatchedDependencies(log, source, patchedDeps.loc);
    }
    block2: {
      const bin = json.asProperty(letters("bin"));
      if (bin !== null) {
        const rows = newJsonObjectStringRows(bin.expr);
        if (rows !== null) {
          // npm (normalize-package-bin) skips an entry whose value is not a string.
          let iterator = rows;
          const vec = pinned(new Vec<[Bytes, Bytes]>());
          for (;;) {
            const ref = new Ref<JsonObjectStringRows>(iterator);
            const result = jsonObjectStringRowsNext(ref);
            iterator = ref.value;
            if (result === null) break;
            const f = ([k, v]: [Bytes, Bytes | null, Loc]): [Bytes, Bytes] | null => {
              if (v === null) return null;
              return [k, v];
            };
            const f2 = f(result);
            if (f2 === null) continue;
            vec.push(f2);
          }
          let entries = vec.all();
          const n = entries.length;
          if (n !== 0) {
            if (n === 1) {
              const left = entries;
              if (left.length > 0) entries = subarray(left, 1);
              if (left.length === 0) unreachable();
              const [binName, value] = left[0];
              this.bin = new Bin(
                BinTag.NamedFile,
                valueInitNamedFile([
                  stringBuilder.append<SemverStringString, typeof OfU642>(binName, OfU642),
                  stringBuilder.append<SemverStringString, typeof OfU642>(value, OfU642),
                ]),
              );
            } else {
              const currentLen = lockfile.buffers.externStrings.length;
              const count = n * 2;
              lockfile.buffers.externStrings.reserve(count);
              const externStrings = growDefault(lockfile.buffers.externStrings, count);
              let i: usize = 0;
              for (const [k, v] of entries) {
                const next = stringBuilder.append<ExternalString, typeof ExternalString>(k, ExternalString);
                externStrings[i] = next;
                i++;
                const nextAppend = stringBuilder.append<ExternalString, typeof ExternalString>(v, ExternalString);
                externStrings[i] = nextAppend;
                i++;
              }
              this.bin = new Bin(BinTag.Map, initMap(ExternalSlice.new(currentLen, externStrings.length)));
            }
          }
          break block2;
        }
        const data = bin.expr.data;
        if (data.kind === DataKind.EString) {
          const stri = data.value;
          if (storeRefAsPtr<Pinned<EString>>(stri)!.data.length !== 0) {
            this.bin = new Bin(
              BinTag.File,
              valueInitFile(stringBuilder.append<SemverStringString, typeof OfU642>(storeRefAsPtr<Pinned<EString>>(stri)!.data, OfU642)),
            );
            break block2;
          }
        }
      }
      const dirs = json.asProperty(letters("directories"));
      if (dirs !== null) {
        // https://docs.npmjs.com/cli/v8/configuring-npm/package-json#directoriesbin
        // Because of the way the bin directive works,
        // specifying both a bin path and setting
        // directories.bin is an error. If you want to
        // specify individual files, use bin, and for all
        // the files in an existing bin directory, use
        // directories.bin.
        const binProp = dirs.expr.asProperty(letters("bin"));
        if (binProp !== null) {
          const str_ = exprAsUtf8(binProp.expr);
          if (str_ !== null) {
            if (str_.length !== 0) {
              this.bin = new Bin(BinTag.Dir, valueInitDir(stringBuilder.append<SemverStringString, typeof OfU642>(str_, OfU642)));
              break block2;
            }
          }
        }
      }
    }
    scriptsParseAlloc(new ToScriptsOfPackageU64(this), stringBuilder, json);
    this.scripts = this.scripts.withFilled(true);
    // Root packages (the void resolver) keep has_install_script unset.
    if (!resolver.isVoid()) {
      const hasScripts = this.scripts.hasAny() || this.scripts.wantsDefaultNodeGyp(packageJsonDir(source), gypfileFromJson(json));
      this.meta.setHasInstallScript(hasScripts);
    }
    // It is allowed for duplicate dependencies to exist in optionalDependencies and regular dependencies
    if (features.checkForDuplicateDependencies) {
      lockfile.scratch.duplicateCheckerMap.clear();
      lockfile.scratch.duplicateCheckerMap.reserve(totalDependenciesCount);
    }
    const bundledDeps = pinned(StringSet.init());
    let bundleAllDeps: boolean = false;
    if (!resolver.isVoid() && resolver.checkBundledDependencies()) {
      const bundledDepsExpr = json.get(letters("bundleDependencies")) ?? json.get(letters("bundledDependencies"));
      if (bundledDepsExpr !== null) {
        const data = bundledDepsExpr.data;
        if (data.kind === DataKind.EBoolean) {
          bundleAllDeps = data.value;
        } else {
          const items = bundledDepsExpr.asArray();
          if (items !== null) {
            let arrayIterator = items;
            for (;;) {
              const ref = new Ref<ArrayIterator>(arrayIterator);
              const item = arrayIteratorNext(ref);
              arrayIterator = ref.value;
              if (item === null) break;
              const s = item.asString();
              if (s === null) continue;
              bundledDeps.insert(s);
            }
          }
        }
      }
    }
    if (features.isMain as boolean) {
      pm.workspaceRootNameHash = this.nameHash;
      const expr = json.get(letters("version"));
      const version = expr !== null ? exprAsUtf8(expr) : null;
      pm.workspaceRootVersion = kept(version ?? NOTHING);
    }
    for (const group of out.all()) {
      if (behaviorIsWorkspace(group.behavior)) {
        const seenWorkspaceNames = pinned(StringSet.init());
        const values = workspaceNames.values();
        const keys = workspaceNames.keys();
        const count = Math.min(values.length, keys.length);
        for (let i = 0; i < count; i++) {
          const entry = values[i];
          const path_ = keys[i];
          // workspace names from their package jsons. duplicates not allowed
          if (pinned(seenWorkspaceNames.map.getOrPutTrue(entry.name)).foundExisting) {
            // this path does alot of extra work to format the error message
            // but this is ok because the install is going to fail anyways, so this
            // has zero effect on the happy path.
            const rootDir = packageJsonDir(source);
            let numNotes: usize = 0;
            for (const value of workspaceNames.values()) if (isSame(value.name, entry.name)) numNotes++;
            const notes = pinned(roomy<Data>(numNotes));
            let i22: usize = 0;
            const values = workspaceNames.values();
            const keys = workspaceNames.keys();
            const count = Math.min(values.length, keys.length);
            for (let i3 = 0; i3 < count; i3++) {
              const value = values[i3];
              const notePath = keys[i3];
              if (addressOfBytes(notePath) === addressOfBytes(path_)) continue;
              if (isSame(value.name, entry.name)) {
                const noteAbsPath = pinned(GenericPath.resolve([rootDir, notePath, letters("package.json")]));
                const result = caught((): Pinned<Source> => toSource(noteAbsPath.asSlice(), false), ThrownSysErrorError);
                let noteSrc: Pinned<Source>;
                if (!(result instanceof ThrownSysErrorError)) {
                  const s = result as Pinned<Source>;
                  noteSrc = s;
                } else {
                  noteSrc = Source.initEmptyFile(noteAbsPath.asSlice());
                }
                const text: Cow<Bytes, Pinned<Buf>> = {
                  kind: CowKind.Owned,
                  value: Buf.ofText("Package name is also declared here"),
                };
                const location = Location.initOrNull(noteSrc, nameRangeOnDisk(noteSrc));
                notes.push(new Data(text, location));
                i22++;
              }
            }
            notes.truncate(i22);
            const absPath = pinned(GenericPath.resolve([rootDir, path_, letters("package.json")]));
            const s = caught((): Pinned<Source> => toSource(absPath.asSlice(), false), ThrownSysErrorError);
            const src: Pinned<Source> = !(s instanceof ThrownSysErrorError) ? s : Source.initEmptyFile(absPath.asSlice());
            const nameRange = nameRangeOnDisk(src);
            log.addRangeErrorFmtWithNotes(
              src,
              nameRange,
              notes.all(),
              `Workspace name "${formatted(f => escapeControlCharsFmt_BStr(entry.name, f))}" already exists`,
            );
            return new ThrownInstallErrorError({ kind: ErrorKind.InstallFailed });
          }
          const externalName = stringBuilder.append<ExternalString, typeof ExternalString>(entry.name, ExternalString);
          // a property of the manifest, recorded whether or not the dependency
          // edge below turns out to be new
          if (entry.hoistingLimits) lockfile.selfContainedWorkspaces.putTrue(externalName.hash, true, ownHash3, ownEql2);
          lockfile.linkedMembers.see(path_, entry.isBehindLink);
          const v = entry.unsupportedHoistingLimits;
          if (v !== null) {
            log.addWarningFmt(
              source,
              LOC_EMPTY,
              `workspace "${asUtf8(entry.name)}": installConfig.hoistingLimits "${formatted(f => escapeControlCharsFmt_BStr(v, f))}" is not supported (only "workspaces" and "none" are); ignoring`,
            );
          }
          let versionType: VersionType<u64> | null;
          block3: {
            const versionString = entry.version;
            if (versionString !== null) {
              const externalVersion = stringBuilder.append<ExternalString, typeof ExternalString>(versionString, ExternalString);
              const sliced = stringSliced(externalVersion.value, stringBuilder.stringBytes.bytes());
              const result = pinned(versionTypeParse(sliced));
              if (result.valid && result.wildcard === Wildcard.None) {
                versionType = result.version.min();
                break block3;
              }
            }
            versionType = null;
          }
          const dep_ = packageParseDependency(
            lockfile.workspacePaths,
            lockfile.workspaceVersions,
            lockfile.linkedMembers,
            lockfile.scratch.duplicateCheckerMap,
            pm,
            log,
            source,
            group,
            stringBuilder,
            features,
            packageDependencies.all(),
            DependencyVersionTag.Workspace,
            versionType,
            externalName,
            path_,
            LOC_EMPTY,
          );
          if (dep_ instanceof ThrownInstallErrorError) return dep_;
          if (dep_ !== null) {
            if (behaviorIsPeer(group.behavior) && optionalPeerDependencies.swapRemove(externalName.hash, ownHash3, ownEql2))
              dep_.behavior = behaviorAdd(dep_.behavior, BEHAVIOR_OPTIONAL);
            const x = dep_.version.value;
            if (x.kind !== DependencyVersionValueKind.Workspace) unreachable();
            const wsPath = x.value;
            packageDependencies.push(dep_);
            lockfile.workspacePaths.put(externalName.hash, wsPath, ownHash3, ownEql2);
            if (versionType !== null) lockfile.workspaceVersions.put(externalName.hash, versionType, ownHash3, ownEql2);
          }
        }
      } else {
        const dependenciesQ = json.asProperty(group.prop);
        if (dependenciesQ !== null) {
          const rows = newJsonObjectStringRows(dependenciesQ.expr)!;
          let iterator = rows;
          for (;;) {
            const ref = new Ref<JsonObjectStringRows>(iterator);
            const result = jsonObjectStringRowsNext(ref);
            iterator = ref.value;
            if (result === null) break;
            const [key, version, keyLoc] = result;
            const externalName = stringBuilder.append<ExternalString, typeof ExternalString>(key, ExternalString);
            const version2 = version ?? NOTHING;
            const dependency = packageParseDependency(
              lockfile.workspacePaths,
              lockfile.workspaceVersions,
              lockfile.linkedMembers,
              lockfile.scratch.duplicateCheckerMap,
              pm,
              log,
              source,
              group,
              stringBuilder,
              features,
              packageDependencies.all(),
              null,
              null,
              externalName,
              version2,
              keyLoc,
            );
            if (dependency instanceof ThrownInstallErrorError) return dependency;
            if (dependency !== null) {
              if (
                behaviorIsPeer(group.behavior) &&
                (optionalPeerDependencies.swapRemove(externalName.hash, ownHash3, ownEql2) ||
                  (!features.isMain && !features.isWorkspace && isText(key, "bun")))
              )
                dependency.behavior |= BEHAVIOR_OPTIONAL;
              if (bundleAllDeps || bundledDeps.contains(stringSlice(dependency.name, stringBuilder.stringBytes.bytes())))
                dependency.behavior |= BEHAVIOR_BUNDLED;
              packageDependencies.push(dependency);
            }
          }
        }
      }
    }
    // Anything left in `optionalPeerDependencies` was listed only in
    // `peerDependenciesMeta`. Synthesise an optional peer dep with
    // version `"*"` so resolution can pick up a sibling install when
    // one exists (matching pnpm/yarn). Webpack relies on this for
    // `webpack-cli`, which it lists in meta but not in
    // `peerDependencies`.
    const metaOnly = pinned(optionalPeerDependencies.iterator());
    for (;;) {
      const entry = metaOnly.next<Bytes, Aim<Bytes>>();
      if (entry === null) break;
      const externalName = stringBuilder.append<ExternalString, typeof ExternalString>(aimed(entry.valuePtr), ExternalString);
      const dep_ = packageParseDependency(
        lockfile.workspacePaths,
        lockfile.workspaceVersions,
        lockfile.linkedMembers,
        lockfile.scratch.duplicateCheckerMap,
        pm,
        log,
        source,
        DEPENDENCY_GROUP_PEER,
        stringBuilder,
        features,
        packageDependencies.all(),
        null,
        null,
        externalName,
        letters("*"),
        LOC_EMPTY,
      );
      if (dep_ instanceof ThrownInstallErrorError) return dep_;
      if (dep_ !== null) {
        dep_.behavior |= BEHAVIOR_OPTIONAL;
        packageDependencies.push(dep_);
      }
    }
    const buf = stringBuilder.stringBytes.bytes();
    sortSliceBy(packageDependencies.all(), (a, b) => Dependency.cmp(buf, a, b));
    const newLen = off + packageDependencies.length;
    this.dependencies = ExternalSlice.new(off, packageDependencies.length);
    this.resolutions = ExternalSlice.new(this.dependencies.off, this.dependencies.len);
    // Capacity for both was reserved above.
    lockfile.buffers.resolutions.resize(newLen, invalid_package_id);
    lockfile.buffers.dependencies.add(packageDependencies.all());
    packageDependencies.length = 0;
    // This function depends on package.dependencies being set, so it is done at the very end.
    if (features.isMain) {
      const append = lockfile.overrides.parseAppend(
        pm,
        lockfile.buffers.dependencies.all(),
        this,
        log,
        source,
        workspaceNames,
        json,
        stringBuilder,
      );
      if (append instanceof ThrownInstallErrorError) return append;
      let foundAnyCatalogOrCatalogObject: boolean = false;
      let hasWorkspaces: boolean = false;
      const workspacesExpr = json.get(letters("workspaces"));
      if (workspacesExpr !== null) {
        const append = lockfile.catalogs.parseAppend(pm, log, source, workspacesExpr, stringBuilder);
        if (append instanceof ThrownInstallErrorError) return append;
        foundAnyCatalogOrCatalogObject = append;
        hasWorkspaces = true;
      }
      // `"workspaces"` being an object instead of an array is sometimes
      // unexpected to people. therefore if you also are using workspaces,
      // allow "catalog" and "catalogs" in top-level "package.json"
      // so it's easier to guess.
      if (!foundAnyCatalogOrCatalogObject && hasWorkspaces) {
        const append = lockfile.catalogs.parseAppend(pm, log, source, json, stringBuilder);
        if (append instanceof ThrownInstallErrorError) return append;
      }
      lockfile.overrides.warnMissingCatalogEntries(lockfile.catalogs, stringBuilder.stringBytes.bytes(), log, source, json, hasWorkspaces);
    }
    return true;
  }
}

export function ResolverContextIsVoid<Self>(self: Self): boolean {
  return false;
}

function checkBundledDependencies(self: true): boolean {
  return false;
}

/**
 * Name to store when the package.json has no name, or has one that is not safe to use as a
 * bun.lock `packages` key.
 */
export function fallbackName(): Pinned<Buf> | null {
  return null;
}

/**
 * Name to store when the package.json has no name, or has one that is not safe to use as a
 * bun.lock `packages` key.
 */
function fallbackName_Unit(self: true): Pinned<Buf> | null {
  return null;
}

function unitIsVoid(self: true): boolean {
  return true;
}

function resolve(self: true, builder: Pinned<StringBuilder>, json: Expr): Pinned<ResolutionType<u64>> | ThrownInstallErrorError {
  return ResolutionType.default();
}

/**
 * Field tags for the binary lockfile serializer (`bun.lockb`). The
 * reflection-backed `MultiArrayList` no longer needs an enum, but the
 * serializer iterates fields by tag to write column blobs in a fixed order.
 */
const enum PackageField {
  Name,
  NameHash,
  Resolution,
  Dependencies,
  Resolutions,
  Meta,
  Bin,
  Scripts,
}

const PACKAGE_FIELD_ALL: Lasting<PackageField[]> = [
  PackageField.Name,
  PackageField.NameHash,
  PackageField.Resolution,
  PackageField.Dependencies,
  PackageField.Resolutions,
  PackageField.Meta,
  PackageField.Bin,
  PackageField.Scripts,
];

export class Alphabetizer implements Value {
  constructor(
    readonly names: Lasting<SemverStringString[]>,
    readonly buf: Bytes,
    readonly resolutions: Lasting<Pinned<ResolutionType<u64>>[]>,
  ) {}

  order(lhs: u32, rhs: u32): int {
    const names = this.names;
    const buf = this.buf;
    const resolutions = this.resolutions;
    const order = stringOrder(names[lhs], names[rhs], buf, buf);
    return order !== 0 ? order : resolutions[lhs].order(resolutions[rhs], buf, buf);
  }
}

/**
 * A dependency that was removed from a package.json: `owner` no longer depends on `name`, which
 * had resolved to `package`. All three fields refer to the lockfile as it was loaded.
 */
export class DroppedRow implements Value {
  constructor(
    public owner: u32,
    public name: SemverStringString,
    public package_: u32,
  ) {}

  moved(): DroppedRow {
    return new DroppedRow(this.owner, this.name, this.package_);
  }

  become(this: Pinned<DroppedRow>, other: DroppedRow): void {
    this.owner = other.owner;
    this.name = other.name;
    this.package_ = other.package_;
  }
}

/** A dependency that differs between package.json and the lockfile. */
class ChangedDependency implements Value {
  constructor(
    public name: Bytes,
    /** Path of the workspace whose package.json changed. Empty for the root. */
    public workspace: Bytes,
    public change: DependencyChange,
  ) {}

  become(this: Pinned<ChangedDependency>, other: ChangedDependency): void {
    this.name = other.name;
    this.workspace = other.workspace;
    this.change = other.change;
  }

  fmt(this: Pinned<ChangedDependency>, f: Formatter): true | null {
    f.add(formatted(f => escapeControlCharsFmt_BStr(this.name, f)));
    const change = this.change;
    switch (change.kind) {
      case DependencyChangeKind.Added:
        f.add(" was added");
        break;
      case DependencyChangeKind.Removed:
        f.add(" was removed");
        break;
      case DependencyChangeKind.MovedGroup:
        f.add(" is in different dependency groups");
        break;
      case DependencyChangeKind.PeerMeta:
        f.add(" changed in peerDependenciesMeta");
        break;
      case DependencyChangeKind.Range: {
        const { now, before } = change;
        f.add(
          ` changed from ${formatted(f => escapeControlCharsFmt_BStr(before, f))} to ${formatted(f => escapeControlCharsFmt_BStr(now, f))}`,
        );
        break;
      }
    }
    if (this.workspace.length !== 0) {
      f.add(` in ${formatted(f => escapeControlCharsFmt_BStr(this.workspace, f))}`);
    }
    return true;
  }
}

const enum DependencyChangeKind {
  Added,
  Removed,
  /** Moved to a different group, e.g. from `dependencies` to `devDependencies`. */
  MovedGroup,
  /** Became an optional peer, or stopped being one. */
  PeerMeta,
  Range,
}
type DependencyChange =
  | { readonly kind: DependencyChangeKind.Added }
  | { readonly kind: DependencyChangeKind.Removed }
  | { readonly kind: DependencyChangeKind.MovedGroup }
  | { readonly kind: DependencyChangeKind.PeerMeta }
  | { readonly kind: DependencyChangeKind.Range; readonly now: Bytes; readonly before: Bytes };

export class DiffSummary implements Value {
  constructor(
    public add: u32,
    public remove: u32,
    /**
     * The first changed dependency, shown in the `--frozen-lockfile` error. Only set for frozen
     * installs.
     */
    public firstChange: Pinned<ChangedDependency> | null,
    /** The dependencies removed from the package.json of the root and of each workspace. */
    readonly droppedRows: Inline<Pinned<Records<DroppedRow>>>,
    public update: u32,
    /** How many of the changes counted in `update` leave every dependency unchanged. */
    public scriptOnlyUpdates: u32,
    public overridesChanged: boolean,
    /** The sorted names with a rule in bun.lock or package.json, if `overridesChanged`. */
    readonly overriddenNames: Inline<Pinned<Vec<u64>>>,
    public catalogsChanged: boolean,
    /** Set after the differ, by `Lockfile.reconcilePackageExtensions`. */
    public packageExtensionsChanged: boolean,
    /**
     * Also set by `Lockfile.reconcilePackageExtensions`: the dependencies that no
     * `packageExtensions` rule adds anymore, as `(Lockfile.packageExtensionKey, name hash)`.
     */
    readonly removedExtensionRows: Inline<Pinned<Vec<[u64, u64]>>>,
    /**
     * Packages that are trusted now but weren't when the lockfile was saved. If one is already
     * installed, its blocked scripts run.
     */
    readonly addedTrustedDependencies: Inline<Pinned<ArrayHashMap<u32, Bytes, ArrayIdentityContext>>>,
    public removedTrustedDependencies: boolean,
    public patchedDependenciesChanged: boolean,
    /**
     * A workspace's `version` changed. No edge changed with it (those count as updates), but the
     * lockfile records the version, so it is rewritten.
     */
    public workspaceVersionsChanged: boolean,
    readonly prunedWorkspaces: Inline<Pinned<Vec<u64>>>,
    /**
     * Indexes, in the new root's dependencies, of the workspaces that a lockfile from Bun 1.4 or
     * older has no entry for, because the root also depends on a registry version of that package.
     */
    readonly membersLeftOut: Inline<Pinned<Vec<u32>>>,
    /**
     * Indexes, in the old root's dependencies, of the entries that Bun 1.4 and older kept next to
     * the optional dependency of the same name. They stay until the dependencies change.
     */
    readonly secondEntries: Inline<Pinned<Vec<u32>>>,
  ) {}

  become(this: Pinned<DiffSummary>, other: DiffSummary): void {
    this.add = other.add;
    this.remove = other.remove;
    this.firstChange = other.firstChange;
    this.droppedRows.become(other.droppedRows);
    this.update = other.update;
    this.scriptOnlyUpdates = other.scriptOnlyUpdates;
    this.overridesChanged = other.overridesChanged;
    this.overriddenNames.become(other.overriddenNames);
    this.catalogsChanged = other.catalogsChanged;
    this.packageExtensionsChanged = other.packageExtensionsChanged;
    this.removedExtensionRows.become(other.removedExtensionRows);
    this.addedTrustedDependencies.become(other.addedTrustedDependencies);
    this.removedTrustedDependencies = other.removedTrustedDependencies;
    this.patchedDependenciesChanged = other.patchedDependenciesChanged;
    this.workspaceVersionsChanged = other.workspaceVersionsChanged;
    this.prunedWorkspaces.become(other.prunedWorkspaces);
    this.membersLeftOut.become(other.membersLeftOut);
    this.secondEntries.become(other.secondEntries);
  }

  static default(): DiffSummary {
    "use inline";
    return new DiffSummary(
      /* add */ 0,
      /* remove */ 0,
      /* firstChange */ null,
      new Records<DroppedRow>(),
      /* update */ 0,
      /* scriptOnlyUpdates */ 0,
      /* overridesChanged */ false,
      /* overriddenNames */ new Vec<u64>(),
      /* catalogsChanged */ false,
      /* packageExtensionsChanged */ false,
      /* removedExtensionRows */ new Vec<[u64, u64]>(),
      /* addedTrustedDependencies */ ArrayHashMap.default2<u32, Bytes, ArrayIdentityContext, typeof ArrayIdentityContext>(
        ArrayIdentityContext,
      ),
      /* removedTrustedDependencies */ false,
      /* patchedDependenciesChanged */ false,
      /* workspaceVersionsChanged */ false,
      /* prunedWorkspaces */ new Vec<u64>(),
      /* membersLeftOut */ new Vec<u32>(),
      /* secondEntries */ new Vec<u32>(),
    );
  }

  /** `buf` is the string buffer of the lockfile that `owner` belongs to. */
  recordFirstChange(this: Pinned<DiffSummary>, owner: Pinned<Package<u64>>, buf: Bytes, name: Bytes, change: DependencyChange): void {
    if (this.firstChange !== null) return;
    const workspace = owner.resolution.tag === TAG_Workspace ? stringSlice(owner.resolution.workspace(), buf) : NOTHING;
    const next = new ChangedDependency(kept(name), kept(workspace), change);
    this.firstChange = next;
  }

  changesResolutions(this: Pinned<DiffSummary>): boolean {
    "use inline";
    return (
      this.add > 0 || this.remove > 0 || this.update > 0 || this.overridesChanged || this.catalogsChanged || this.packageExtensionsChanged
    );
  }

  hasDiffs(this: Pinned<DiffSummary>): boolean {
    "use inline";
    return (
      this.changesResolutions() ||
      this.addedTrustedDependencies.count() > 0 ||
      this.removedTrustedDependencies ||
      this.patchedDependenciesChanged ||
      this.workspaceVersionsChanged
    );
  }

  changesDependencies(this: Pinned<DiffSummary>): boolean {
    "use inline";
    return (
      this.add > 0 ||
      this.remove > 0 ||
      this.overridesChanged ||
      this.catalogsChanged ||
      this.packageExtensionsChanged ||
      this.update > this.scriptOnlyUpdates
    );
  }
}

export function diffGenerate(
  pm: PackageManager,
  log: Log,
  fromLockfile: Lockfile,
  toLockfile: Lockfile,
  from: Pinned<Package<u64>>,
  to: Pinned<Package<u64>>,
  toUpdate: boolean,
  idMapping: Lasting<u32[]> | null,
): Pinned<DiffSummary> | ThrownInstallErrorError {
  "use inline";
  const removedNames = pinned(new Vec<u64>());
  const result = diffGenerateInner(pm, log, fromLockfile, toLockfile, from, to, toUpdate, idMapping, removedNames);
  if (result instanceof ThrownInstallErrorError) return result;
  return result;
}

function diffGenerateInner(
  pm: PackageManager,
  log: Log,
  fromLockfile: Lockfile,
  toLockfile: Lockfile,
  from: Pinned<Package<u64>>,
  to: Pinned<Package<u64>>,
  toUpdate: boolean,
  idMapping: Lasting<u32[]> | null,
  removedNames: Pinned<Vec<u64>>,
): Pinned<DiffSummary> | ThrownInstallErrorError {
  const summary = pinned(DiffSummary.default());
  const isRoot = idMapping !== null;
  const frozen = enableFrozenLockfile(pm.options.enable);
  const pmKeepsMissingWorkspaces = keepsMissingWorkspaces(pm);
  const noneNamed = pm.updateRequests.length === 0;
  let namedUpdateHere = noneNamed;
  if (!namedUpdateHere) {
    const room = pinned(UpdateScope.of(pm));
    namedUpdateHere = room.containsWorkspace(
      from.resolution.tag === TAG_Root,
      from.nameHash,
      stringSlice(from.name, fromLockfile.buffers.stringBytes.bytes()),
    );
  }
  // Re-derived after each package.json parse, which may grow `toLockfile`'s dependencies.
  let toDeps = rawSliceFrom(to.dependencies.get(toLockfile.buffers.dependencies.all()));
  const fromDeps = rawSliceFrom(from.dependencies.get(fromLockfile.buffers.dependencies.all()));
  const fromResolutions = rawSliceFrom(from.resolutions.get<u32>(fromLockfile.buffers.resolutions.all()));
  let toI: usize = 0;
  if (
    OverrideMap.changed(
      fromLockfile.overrides,
      fromLockfile.buffers.stringBytes.bytes(),
      toLockfile.overrides,
      toLockfile.buffers.stringBytes.bytes(),
    )
  ) {
    summary.overridesChanged = true;
    if (verboseInstall()) {
      printTo(Destination.Stderr, `Overrides changed since last install\n`);
    }
  }
  let catalogEntriesSkipped: Pinned<Vec<Bytes>> = new Vec<Bytes>();
  if (isRoot) {
    // `null` means a catalog has a different number of entries on each side.
    let sameCatalogs: boolean | null;
    block: {
      // don't sort if lengths are different
      if (
        fromLockfile.catalogs.default_.count() !== toLockfile.catalogs.default_.count() ||
        fromLockfile.catalogs.groups.count() !== toLockfile.catalogs.groups.count()
      ) {
        sameCatalogs = null;
        break block;
      }
      fromLockfile.catalogs.sort(fromLockfile.buffers);
      toLockfile.catalogs.sort(toLockfile.buffers);
      const fromLockfileFrom = fromLockfile.catalogs.default_;
      const to = toLockfile.catalogs.default_;
      const all = fromLockfileFrom.keys.all();
      const dependencys = fromLockfileFrom.values.all();
      const count = Math.min(all.length, dependencys.length);
      const toAll = to.keys.all();
      const toDependencys = to.values.all();
      const count2 = Math.min(toAll.length, toDependencys.length);
      const count3 = Math.min(count, count2);
      if (
        !allFrom(
          0,
          count3,
          i =>
            stringEql(all[i], toAll[i], fromLockfile.buffers.stringBytes.bytes(), toLockfile.buffers.stringBytes.bytes()) &&
            dependencyEql(
              dependencys[i],
              toDependencys[i],
              fromLockfile.buffers.stringBytes.bytes(),
              toLockfile.buffers.stringBytes.bytes(),
            ),
        )
      ) {
        sameCatalogs = false;
        break block;
      }
      const fromLockfileAll = fromLockfile.catalogs.groups.keys.all();
      const arrayHashMaps = fromLockfile.catalogs.groups.values.all();
      const count4 = Math.min(fromLockfileAll.length, arrayHashMaps.length);
      const toLockfileAll = toLockfile.catalogs.groups.keys.all();
      const toLockfileArrayHashMaps = toLockfile.catalogs.groups.values.all();
      const count5 = Math.min(toLockfileAll.length, toLockfileArrayHashMaps.length);
      const count6 = Math.min(count4, count5);
      for (let i = 0; i < count6; i++) {
        const fromName = fromLockfileAll[i];
        const fromCatalog = arrayHashMaps[i];
        const toName = toLockfileAll[i];
        const toCatalog = toLockfileArrayHashMaps[i];
        if (!stringEql(fromName, toName, fromLockfile.buffers.stringBytes.bytes(), toLockfile.buffers.stringBytes.bytes())) {
          sameCatalogs = false;
          break block;
        }
        if (fromCatalog.count() !== toCatalog.count()) {
          sameCatalogs = null;
          break block;
        }
        const all = fromCatalog.keys.all();
        const dependencys = fromCatalog.values.all();
        const count = Math.min(all.length, dependencys.length);
        const toCatalogAll = toCatalog.keys.all();
        const toCatalogDependencys = toCatalog.values.all();
        const count2 = Math.min(toCatalogAll.length, toCatalogDependencys.length);
        const count3 = Math.min(count, count2);
        if (
          !allFrom(
            0,
            count3,
            i2 =>
              stringEql(all[i2], toCatalogAll[i2], fromLockfile.buffers.stringBytes.bytes(), toLockfile.buffers.stringBytes.bytes()) &&
              dependencyEql(
                dependencys[i2],
                toCatalogDependencys[i2],
                fromLockfile.buffers.stringBytes.bytes(),
                toLockfile.buffers.stringBytes.bytes(),
              ),
          )
        ) {
          sameCatalogs = false;
          break block;
        }
      }
      sameCatalogs = true;
    }
    if (sameCatalogs !== null) {
      summary.catalogsChanged = !sameCatalogs;
    } else {
      const bytess = frozen ? catalogEntriesMissingFromLockfile(fromLockfile, toLockfile) : undefined;
      const skipped = bytess !== undefined ? bytess : null;
      if (skipped !== null) catalogEntriesSkipped = skipped;
      else summary.catalogsChanged = true;
    }
  }
  let patchedDependenciesChanged = fromLockfile.patchedDependencies.count() !== toLockfile.patchedDependencies.count();
  if (!patchedDependenciesChanged) {
    const all = toLockfile.patchedDependencies.keys.all();
    const patchedDeps = toLockfile.patchedDependencies.values.all();
    const count = Math.min(all.length, patchedDeps.length);
    patchedDependenciesChanged = anyFrom(0, count, i => {
      const key = all[i];
      const to = patchedDeps[i];
      const patchedDep = fromLockfile.patchedDependencies.get_2(key, ownHash3, ownEql2);
      return (
        patchedDep === null ||
        !isSame(
          stringSlice(patchedDep.path, fromLockfile.buffers.stringBytes.bytes()),
          stringSlice(to.path, toLockfile.buffers.stringBytes.bytes()),
        )
      );
    });
  }
  summary.patchedDependenciesChanged = patchedDependenciesChanged;
  if (isRoot) {
    // Compared as bun.lock prints them (`Version.eql` ignores build metadata, and an
    // empty pre-release or build is not printed), so one rewrite settles the file.
    let workspaceVersionsChanged = fromLockfile.workspaceVersions.count() !== toLockfile.workspaceVersions.count();
    if (!workspaceVersionsChanged) {
      const all = toLockfile.workspaceVersions.keys.all();
      const versionTypes = toLockfile.workspaceVersions.values.all();
      const count = Math.min(all.length, versionTypes.length);
      workspaceVersionsChanged = anyFrom(0, count, i => {
        const nameHash = all[i];
        const to = versionTypes[i];
        const fromLockfileFrom = fromLockfile.workspaceVersions.get_2(nameHash, ownHash3, ownEql2);
        return (
          fromLockfileFrom === null ||
          fromLockfileFrom.major !== to.major ||
          fromLockfileFrom.minor !== to.minor ||
          fromLockfileFrom.patch !== to.patch ||
          !isSame(
            fromLockfileFrom.tag.pre.slice(fromLockfile.buffers.stringBytes.bytes()),
            to.tag.pre.slice(toLockfile.buffers.stringBytes.bytes()),
          ) ||
          !isSame(
            fromLockfileFrom.tag.build.slice(fromLockfile.buffers.stringBytes.bytes()),
            to.tag.build.slice(toLockfile.buffers.stringBytes.bytes()),
          )
        );
      });
    }
    summary.workspaceVersionsChanged = workspaceVersionsChanged;
  }
  const missingWorkspaces = pinned(new Vec<u32>());
  const survivors = pinned(new Records<Survivor>());
  // Two `from` rows can pair with one `to` row, so the lengths do not give the added count.
  let paired = autoBitSetInitEmpty(toDeps.length);
  for (let i = 0; i < fromDeps.length; i++) {
    const fromDep = fromDeps[i];
    // Usually it's at the same position or at a constant offset. The O(n^2) case is when it
    // comes earlier.
    const end = toDeps.length;
    let found: usize | null = null;
    outer2: {
      for (let item = toI; item < end; item++) {
        const toDep = toDeps[item];
        if (fromDep.nameHash === toDep.nameHash && (fromDep.behavior & (~BEHAVIOR_BUNDLED & 255)) === toDep.behavior) {
          found = item;
          break outer2;
        }
      }
      for (let item = 0; item < toI; item++) {
        const toDep = toDeps[item];
        if (fromDep.nameHash === toDep.nameHash && (fromDep.behavior & (~BEHAVIOR_BUNDLED & 255)) === toDep.behavior) {
          found = item;
          break outer2;
        }
      }
    }
    const found2 = found;
    if (found2 === null) {
      // A name in `optionalDependencies` and in another group is one optional dependency,
      // and a peer that `peerDependenciesMeta` makes optional is one optional peer. Bun 1.4
      // and older kept both if the name is a workspace's.
      if (
        isRoot &&
        toLockfile.workspacePaths.containsU64(fromDep.nameHash) &&
        !behaviorIsWorkspace(fromDep.behavior) &&
        fromDeps.some(
          x =>
            x.nameHash === fromDep.nameHash &&
            (x.behavior & BEHAVIOR_OPTIONAL) !== 0 &&
            behaviorIsPeer(x.behavior) === behaviorIsPeer(fromDep.behavior),
        ) &&
        toDeps.some(
          x =>
            x.nameHash === fromDep.nameHash &&
            (x.behavior & BEHAVIOR_OPTIONAL) !== 0 &&
            behaviorIsPeer(x.behavior) === behaviorIsPeer(fromDep.behavior),
        ) &&
        diffIsStillInRootManifest(pm, log, fromDep, fromLockfile.buffers.stringBytes.bytes())
      ) {
        summary.secondEntries.push(i >>> 0);
        continue;
      }
      if (isRoot && behaviorIsWorkspace(fromDep.behavior) && workspaceIsMissingOnDisk(fromLockfile, fromDep.nameHash)) {
        if (fromResolutions[i] < fromLockfile.packages.len) missingWorkspaces.push(fromResolutions[i]);
        if (pmKeepsMissingWorkspaces && !summary.overridesChanged && !summary.catalogsChanged) {
          summary.prunedWorkspaces.push(fromDep.nameHash);
          continue;
        }
      }
      summary.remove = (summary.remove + 1) >>> 0;
      const nameHash = fromDep.nameHash;
      if (!removedNames.all().includes(nameHash)) removedNames.push(fromDep.nameHash);
      const isStillListed = toDeps.some(x => x.nameHash === fromDep.nameHash && !behaviorIsWorkspace(x.behavior));
      if (frozen && !behaviorIsWorkspace(fromDep.behavior)) {
        const isStillPeer =
          behaviorIsPeer(fromDep.behavior) && toDeps.some(x => x.nameHash === fromDep.nameHash && behaviorIsPeer(x.behavior));
        const change: DependencyChange = isStillPeer
          ? { kind: DependencyChangeKind.PeerMeta }
          : isStillListed && !isStillPeer
            ? { kind: DependencyChangeKind.MovedGroup }
            : { kind: DependencyChangeKind.Removed };
        const name: Bytes = stringSlice(fromDep.name, fromLockfile.buffers.stringBytes.bytes());
        summary.recordFirstChange(from, fromLockfile.buffers.stringBytes.bytes(), name, change);
      }
      // The root's implicit dependency on a workspace listed in "workspaces" is skipped:
      // the isolated linker creates no link for it, so there is none to remove.
      if (!behaviorIsWorkspace(fromDep.behavior) && !isStillListed)
        summary.droppedRows.push(new DroppedRow(from.meta.id, fromDep.name, fromResolutions[i]));
      continue;
    }
    toI = found2 + 1;
    paired = autoBitSetSet(paired, found2);
    if (
      isRoot &&
      fromDep.version.tag() !== toDeps[found2].version.tag() &&
      (fromDep.version.tag() === DependencyVersionTag.Workspace ||
        fromLockfile.workspacePaths.containsU64(fromDep.nameHash) ||
        (frozen &&
          toDeps.some(
            x => x.nameHash === fromDep.nameHash && diffIsPublishedVersionOf(x, toLockfile.buffers.stringBytes.bytes(), x.nameHash),
          )))
    ) {
      // A workspace that the lockfile doesn't have may be new, and `bun install` links it.
      // Next to a published version, a frozen install leaves it out either way.
      const row = to.dependencies.off + found2;
      diffKeepOlderLink(fromLockfile, fromDep, toLockfile, row);
      toDeps = rawSliceFrom(to.dependencies.get(toLockfile.buffers.dependencies.all()));
    }
    const toVersion = toDeps[found2].version;
    const same = dependencyEql(toDeps[found2], fromDep, toLockfile.buffers.stringBytes.bytes(), fromLockfile.buffers.stringBytes.bytes());
    // Bun 1.4 and older wrote an optional peer with a workspace's name twice. In bun.lockb, the
    // one that has the range is not optional.
    if (
      !same &&
      isRoot &&
      toLockfile.workspacePaths.containsU64(fromDep.nameHash) &&
      fromDeps.some(
        x =>
          (x.behavior & (~BEHAVIOR_OPTIONAL & 255)) === (fromDep.behavior & (~BEHAVIOR_OPTIONAL & 255)) &&
          dependencyEql(toDeps[found2], x, toLockfile.buffers.stringBytes.bytes(), fromLockfile.buffers.stringBytes.bytes()),
      )
    )
      continue;
    // A migration writes `file:x` for `file:./x`.
    let sameFolder = !same;
    if (sameFolder) {
      const x = fromDep.version.value;
      const it = toVersion.value;
      const updateMapping =
        x.kind === DependencyVersionValueKind.Folder &&
        it.kind === DependencyVersionValueKind.Folder &&
        stringEql(it.value, x.value, toLockfile.buffers.stringBytes.bytes(), fromLockfile.buffers.stringBytes.bytes());
      sameFolder = updateMapping;
    }
    // The lockfile records the literal, so this is an update that keeps its package.
    const retyped =
      same &&
      !behaviorIsWorkspace(fromDep.behavior) &&
      !stringEql(
        toVersion.literal,
        fromDep.version.literal,
        toLockfile.buffers.stringBytes.bytes(),
        fromLockfile.buffers.stringBytes.bytes(),
      );
    // Parsing package.json links a dependency to a workspace whenever its range matches.
    // The lockfile can differ for a peer or an overridden name, which is not a change.
    const rangeLink =
      !same &&
      toVersion.tag() === DependencyVersionTag.Workspace &&
      (behaviorIsPeer(fromDep.behavior) || toLockfile.overrides.hasRuleForName(fromDep.nameHash)) &&
      stringEql(
        toVersion.literal,
        fromDep.version.literal,
        toLockfile.buffers.stringBytes.bytes(),
        fromLockfile.buffers.stringBytes.bytes(),
      );
    const isExplicitUpdateTarget =
      toUpdate &&
      (noneNamed ||
        (namedUpdateHere && isUpdateRequest(pm, fromDep.nameHash, stringSlice(fromDep.name, fromLockfile.buffers.stringBytes.bytes()))));
    if ((same || sameFolder) && !retyped) {
      if (
        isExplicitUpdateTarget ||
        (fromDep.version.tag() === DependencyVersionTag.Tarball &&
          repinsTarball(pm, fromDep, fromLockfile.buffers.stringBytes.bytes(), namedUpdateHere)) ||
        diffLockedVersionIsOutOfRange(fromLockfile, fromResolutions[i], toLockfile, toDeps, found2) ||
        (!frozen &&
          from.resolution.tag === TAG_Workspace &&
          fromResolutions[i] >= fromLockfile.packages.len &&
          !mayStayUnresolved(fromDep) &&
          behaviorIsEnabled(fromDep.behavior, pm.options.dependencyFeatures(from.resolution.tag)))
      ) {
        // Bun 1.4 and older could leave out the packages that a workspace depends on.
        // These are the rows that `verifyResolutions` fails the install for.
        summary.update = (summary.update + 1) >>> 0;
        continue;
      }
      let folderDiff: Pinned<DiffSummary> | null = null;
      if (from.resolution.tag === TAG_Root || from.resolution.tag === TAG_Workspace) {
        const all = multiArrayListItemsResolution(fromLockfile.packages);
        const at = fromResolutions[i];
        if (at < all.length && all[at].tag === TAG_Folder) {
          const notCounted = pinned(new Vec<u64>());
          const result = diffGenerateFolder(pm, log, fromLockfile, toLockfile, fromResolutions[i], frozen ? notCounted : removedNames);
          if (result instanceof ThrownInstallErrorError) return result;
          folderDiff = result;
          toDeps = rawSliceFrom(to.dependencies.get(toLockfile.buffers.dependencies.all()));
          // Older versions never updated these, so a frozen install accepts what's
          // locked.
          if (frozen) {
            const old = folderDiff;
            folderDiff = null;
            if (old !== null && old.changesDependencies()) diffWarnFolderIsOutOfDate(log, fromLockfile, fromResolutions[i]);
          }
        }
      }
      let workspaceHooksOnly: boolean = false;
      const diff = folderDiff;
      let updateMapping: boolean;
      if (diff !== null) {
        workspaceHooksOnly = !diff.changesDependencies();
        updateMapping = !diff.changesResolutions();
      } else if (!isRoot || !behaviorIsWorkspace(fromDep.behavior)) {
        updateMapping = true;
      } else {
        const workspacePath = toLockfile.workspacePaths.get_2(fromDep.nameHash, ownHash3, ownEql2);
        if (workspacePath === null) {
          updateMapping = false;
        } else {
          const packageJsonPath = joinTopLevelDir([
            stringSlice(workspacePath, toLockfile.buffers.stringBytes.bytes()),
            letters("package.json"),
          ]);
          if (packageJsonPath === null) {
            updateMapping = false;
          } else {
            const workspacePkg = pinned(Package.default());
            // `parseWithJson` does not touch the storage of the map `source` lives in.
            let sourceRef: Pinned<Source>;
            const entry = getResultUnwrap(
              pm.workspacePackageJsonCache.getWithPath(log, packageJsonPath.asSlice(), GetJSONOptions.default()),
            );
            if (entry instanceof ThrownInstallErrorError) {
              updateMapping = false;
            } else {
              sourceRef = newParentRef(entry.source);
              const jsonRoot = entry.root;
              const withJson = workspacePkg.parseWithJson(
                toLockfile,
                pm,
                log,
                parentRefGet(sourceRef),
                jsonRoot,
                new UnitAsResolverContext(true),
                FEATURES_WORKSPACE,
              );
              if (withJson instanceof ThrownInstallErrorError) return withJson;
              const at = fromResolutions[i];
              const fromPkg = pinned(
                new Package<u64>(
                  fromLockfile.packages.name.room[at],
                  fromLockfile.packages.nameHash.room[at],
                  fromLockfile.packages.resolution.room[at].copy(),
                  fromLockfile.packages.dependencies.room[at],
                  fromLockfile.packages.resolutions.room[at],
                  fromLockfile.packages.meta.room[at].copy(),
                  fromLockfile.packages.bin.room[at],
                  fromLockfile.packages.scripts.room[at],
                ),
              );
              survivors.push(new Survivor(workspacePkg.name, workspacePkg.dependencies, fromPkg.dependencies));
              const diff = diffGenerateInner(pm, log, fromLockfile, toLockfile, fromPkg, workspacePkg, toUpdate, null, removedNames);
              if (diff instanceof ThrownInstallErrorError) return diff;
              summary.droppedRows.add(diff.droppedRows.all());
              diff.droppedRows.length = 0;
              if (summary.firstChange === null) {
                const old = diff.firstChange;
                diff.firstChange = null;
                summary.firstChange = old;
              }
              // Both calls may have grown `toLockfile.buffers.dependencies`.
              toDeps = rawSliceFrom(to.dependencies.get(toLockfile.buffers.dependencies.all()));
              if (logLevelIsVerbose(pm.options.logLevel) && (((diff.add + diff.remove) >>> 0) + diff.update) >>> 0 > 0) {
                const p = stringSlice(workspacePath, toLockfile.buffers.stringBytes.bytes());
                const { add: p2, remove: p3, update: p4 } = diff;
                printTintedTo(
                  Destination.Stderr,
                  c =>
                    `Workspace package "${asUtf8(p)}" has added ${c.green}${p2}${c.r} dependencies, removed ${c.red}${p3}${c.r} dependencies, and updated ${c.cyan}${p4}${c.r} dependencies\n`,
                );
              }
              workspaceHooksOnly = !diff.changesDependencies();
              // bun.lock records no scripts, and an unchanged member is not read again.
              if (!diff.changesResolutions() && !fromPkg.scripts.filled && workspacePkg.scripts.hasAny()) {
                const room = pinned(fromLockfile.stringBuilder());
                const scripts = workspacePkg.scripts.cloneInto(toLockfile.buffers.stringBytes.bytes(), room);
                const member = fromResolutions[i];
                multiArrayListItemsScriptsMut(fromLockfile.packages)[member] = scripts;
                multiArrayListItemsMetaMut(fromLockfile.packages)[member].setHasInstallScript(true);
              }
              updateMapping = !diff.changesResolutions();
            }
          }
        }
      }
      if (updateMapping) {
        if (idMapping !== null) idMapping[found2] = i >>> 0;
        continue;
      }
      if (workspaceHooksOnly) summary.scriptOnlyUpdates = (summary.scriptOnlyUpdates + 1) >>> 0;
    }
    // An older bun's pnpm migration recorded the catalog's range in place of `catalog:`.
    if (
      frozen &&
      toDeps[found2].version.tag() === DependencyVersionTag.Catalog &&
      stringEql(
        toLockfile.catalogs.resolveRange(toLockfile.buffers.stringBytes.bytes(), toDeps[found2]).literal,
        fromDep.version.literal,
        toLockfile.buffers.stringBytes.bytes(),
        fromLockfile.buffers.stringBytes.bytes(),
      )
    ) {
      if (idMapping !== null) idMapping[found2] = i >>> 0;
      continue;
    }
    // Still counted as an update so `hadAnyDiffs` triggers the rebuild path.
    if (!isExplicitUpdateTarget) {
      if (
        idMapping !== null &&
        (retyped || diffLockedVersionSatisfies(fromLockfile, fromResolutions[i], toDeps[found2], toLockfile.buffers.stringBytes.bytes()))
      )
        idMapping[found2] = i >>> 0;
    }
    summary.update = (summary.update + 1) >>> 0;
    // Up to Bun 1.1, `bun add` left its request (`""`, a tag) in the lockfile.
    const recordedRequest =
      (fromDep.version.tag() === DependencyVersionTag.DistTag || stringIsEmpty(fromDep.version.literal)) &&
      diffLockedVersionSatisfies(fromLockfile, fromResolutions[i], toDeps[found2], toLockfile.buffers.stringBytes.bytes());
    const isEquivalent = retyped || recordedRequest || rangeLink;
    summary.scriptOnlyUpdates = (summary.scriptOnlyUpdates + bitOf(isEquivalent)) >>> 0;
    if (frozen && !isEquivalent && !behaviorIsWorkspace(fromDep.behavior)) {
      const change: DependencyChange = {
        kind: DependencyChangeKind.Range,
        now: kept(stringSlice(toDeps[found2].version.literal, toLockfile.buffers.stringBytes.bytes())),
        before: kept(stringSlice(fromDep.version.literal, fromLockfile.buffers.stringBytes.bytes())),
      };
      const name = stringSlice(fromDep.name, fromLockfile.buffers.stringBytes.bytes());
      summary.recordFirstChange(from, fromLockfile.buffers.stringBytes.bytes(), name, change);
    }
  }
  if (isRoot) {
    const secondEntries = summary.secondEntries;
    // Bun 1.4 and older replaced the root's entry for a workspace with the root's
    // own dependency on that package if the workspace did not satisfy its range, or
    // if the dependency was in two groups. bun.lockb still has the workspace's path.
    // bun.lock looks the same if the workspace is new. Next to an
    // alias, `bun install` adds it either way.
    const all = pinned(new Vec<u32>());
    for (let index = 0; index < toDeps.length; index++) {
      const member = toDeps[index];
      if (!(
        behaviorIsWorkspace(member.behavior) &&
        !autoBitSetIsSet(paired, index) &&
        toLockfile.workspaceVersions.containsU64(member.nameHash)
      ))
        continue;
      let holds: boolean =
        fromLockfile.workspacePaths.containsU64(member.nameHash) ||
        anyFrom(0, toDeps.length, i => {
          const own = toDeps[i];
          return (
            (frozen || own.nameHash === member.nameHash) &&
            autoBitSetIsSet(paired, i) &&
            diffIsPublishedVersionOf(own, toLockfile.buffers.stringBytes.bytes(), member.nameHash)
          );
        });
      if (!holds) {
        holds = secondEntries
          .all()
          .some(x => diffIsPublishedVersionOf(fromDeps[x], fromLockfile.buffers.stringBytes.bytes(), member.nameHash));
      }
      if (!holds) continue;
      all.push(index >>> 0);
    }
    summary.membersLeftOut.become(all);
  }
  // An older bun.lock doesn't have the `*` optional peer for a name that's only in
  // `peerDependenciesMeta`.
  const added = pinned(new Vec<Pinned<Dependency>>());
  for (let index = 0; index < toDeps.length; index++) {
    const member = toDeps[index];
    if (!(
      !autoBitSetIsSet(paired, index) &&
      !(
        frozen &&
        behaviorIsOptionalPeer(member.behavior) &&
        isText(stringSlice(member.version.literal, toLockfile.buffers.stringBytes.bytes()), "*")
      )
    ))
      continue;
    const x = index >>> 0;
    if (!!summary.membersLeftOut.all().includes(x)) continue;
    added.push(member);
  }
  summary.add = added.length;
  if (frozen) {
    const added2 = added.all().find(item => !behaviorIsWorkspace(item.behavior)) ?? null;
    if (added2 !== null) {
      const name = stringSlice(added2.name, toLockfile.buffers.stringBytes.bytes());
      summary.recordFirstChange(from, fromLockfile.buffers.stringBytes.bytes(), name, { kind: DependencyChangeKind.Added });
    }
  }
  if (isRoot) {
    summary.remove = removedNames.length;
    // This comes after the loop, which adds each workspace's `trustedDependencies` to
    // `toLockfile`.
    if (summary.prunedWorkspaces.length !== 0 && toLockfile.trustedDependencies === null) {
      const recorded = fromLockfile.trustedDependencies;
      if (recorded !== null) toLockfile.trustedDependencies = Lockfile.recordedDefaultTrust(recorded);
    }
    // A frozen install can't record that the scripts ran, so every frozen install would run
    // them again.
    if (!frozen) {
      const dependencies = diffTrustedDependencies(summary, fromLockfile.trustedDependencies, toLockfile.trustedDependencies);
      if (dependencies instanceof ThrownInstallErrorError) return dependencies;
    }
  }
  if (missingWorkspaces.length !== 0)
    exitIfSurvivorDependsOnMissing(
      fromLockfile,
      missingWorkspaces.all(),
      toLockfile,
      new Survivor(to.name, to.dependencies, from.dependencies),
      survivors.all(),
      pmKeepsMissingWorkspaces,
      logLevelIsSilent(pm.options.logLevel),
    );
  if (summary.prunedWorkspaces.length !== 0 && !logLevelIsSilent(pm.options.logLevel)) {
    const count = summary.prunedWorkspaces.length;
    const p = count === 1 ? "" : "s";
    const p2 = quotedNames(
      new Pulled<Bytes>(
        [],
        (function* (): Generator<Bytes> {
          for (const fromDep of fromDeps) {
            if (!behaviorIsWorkspace(fromDep.behavior)) continue;
            const nameHash = fromDep.nameHash;
            if (!summary.prunedWorkspaces.all().includes(nameHash)) continue;
            yield stringSlice(fromDep.name, fromLockfile.buffers.stringBytes.bytes());
          }
        })(),
      ),
    );
    printTintedTo(
      Destination.Stderr,
      c => `${c.blue}note${c.r}${c.d}:${c.r} skipped ${count} workspace${p} listed in bun.lock but not on disk: ${p2}\n`,
    );
  }
  if (catalogEntriesSkipped.length !== 0 && !logLevelIsSilent(pm.options.logLevel)) {
    const count = catalogEntriesSkipped.length;
    const x = count === 1 ? "y" : "ies";
    const bytess = catalogEntriesSkipped.all();
    const p = quotedNames(
      new Pulled<Bytes>(
        [],
        (function* (): Generator<Bytes> {
          for (const item of bytess) yield item;
        })(),
      ),
    );
    printTintedTo(
      Destination.Stderr,
      c => `${c.blue}note${c.r}${c.d}:${c.r} skipped ${count} catalog entr${x} not in bun.lock (unused by the workspaces on disk): ${p}\n`,
    );
  }
  // bun.lock records no scripts.
  if (from.resolution.tag !== TAG_Root && from.scripts.filled) {
    const hooks = to.scripts.hooks();
    const fromHooks = from.scripts.hooks();
    for (let i = 0; i < 6; i++) {
      const toHook = hooks[i];
      const fromHook = fromHooks[i];
      if (!stringEql(toHook, fromHook, toLockfile.buffers.stringBytes.bytes(), fromLockfile.buffers.stringBytes.bytes())) {
        // We found a changed life-cycle script
        summary.update = (summary.update + 1) >>> 0;
        summary.scriptOnlyUpdates = (summary.scriptOnlyUpdates + 1) >>> 0;
      }
    }
  }
  if (
    from.resolution.tag !== TAG_Root &&
    !Bin.eql(
      to.bin,
      from.bin,
      toLockfile.buffers.stringBytes.bytes(),
      toLockfile.buffers.externStrings.all(),
      fromLockfile.buffers.stringBytes.bytes(),
      fromLockfile.buffers.externStrings.all(),
    )
  ) {
    summary.update = (summary.update + 1) >>> 0;
    summary.scriptOnlyUpdates = (summary.scriptOnlyUpdates + 1) >>> 0;
  }
  return summary;
}

/**
 * Compares the package.json of a `file:` directory with its lockfile entry. Returns `null` if
 * the file can't be read, and the entry is kept.
 */
function diffGenerateFolder(
  pm: PackageManager,
  log: Log,
  fromLockfile: Lockfile,
  toLockfile: Lockfile,
  fromPackageId: u32,
  removedNames: Pinned<Vec<u64>>,
): Pinned<DiffSummary> | null | ThrownInstallErrorError {
  "use noinline";
  const fromPkg = pinned(
    new Package<u64>(
      fromLockfile.packages.name.room[fromPackageId],
      fromLockfile.packages.nameHash.room[fromPackageId],
      fromLockfile.packages.resolution.room[fromPackageId].copy(),
      fromLockfile.packages.dependencies.room[fromPackageId],
      fromLockfile.packages.resolutions.room[fromPackageId],
      fromLockfile.packages.meta.room[fromPackageId].copy(),
      fromLockfile.packages.bin.room[fromPackageId],
      fromLockfile.packages.scripts.room[fromPackageId],
    ),
  );
  const packageJsonPath = joinTopLevelDir([
    stringSlice(fromPkg.resolution.folder(), fromLockfile.buffers.stringBytes.bytes()),
    letters("package.json"),
  ]);
  if (packageJsonPath === null) return null;
  const contents = caught((): Pinned<Buf> => File.readFromFd(fdCwd(), packageJsonPath.asSlice()), ThrownSysErrorError);
  if (!!(contents instanceof ThrownSysErrorError)) return null;
  const source = pinned(Source.initPathString(packageJsonPath.asSlice(), contents.bytes()));
  const folderPkg = pinned(Package.default());
  // Its messages point into `source`. The resolver reports them when it reads the directory.
  const parseLog = Log.init();
  if (folderPkg.parse_5(toLockfile, pm, parseLog, source, true, FEATURES_FOLDER) instanceof ThrownInstallErrorError) return null;
  const inner = diffGenerateInner(pm, log, fromLockfile, toLockfile, fromPkg, folderPkg, false, null, removedNames);
  if (inner instanceof ThrownInstallErrorError) return inner;
  return inner;
}

function diffWarnFolderIsOutOfDate(log: Log, lockfile: Lockfile, folder: u32): void {
  "use cold";
  log.addWarningFmt(
    null,
    LOC_EMPTY,
    `dependencies in ${formatted(f => escapeControlCharsFmt_BStr(stringSlice(multiArrayListItemsResolution(lockfile.packages)[folder].folder(), lockfile.buffers.stringBytes.bytes()), f))}/package.json changed since lockfile was saved (run 'bun install')`,
  );
}

/**
 * npm's sticky rule: returns true if `toDep` refers to the package `locked` and its range
 * accepts that version.
 */
export function diffLockedVersionSatisfies(fromLockfile: Lockfile, locked: u32, toDep: Pinned<Dependency>, toBuf: Bytes): boolean {
  const packages = fromLockfile.packages;
  const all = multiArrayListItemsResolution(packages);
  const npm = toDep.version.tryNpm();
  if (!(locked < all.length && npm !== null)) return false;
  const resolution = all[locked];
  const fromBuf = fromLockfile.buffers.stringBytes.bytes();
  return (
    resolution.tag === TAG_Npm &&
    stringEql(npm.name, multiArrayListItemsName(packages)[locked], toBuf, fromBuf) &&
    npm.version.satisfies(resolution.npm().version, toBuf, fromBuf)
  );
}

/**
 * The parsed root has no row for a dependency that is also in `optionalDependencies`, so this
 * reads package.json: does the group of `dep` still have it, with the same text?
 */
function diffIsStillInRootManifest(pm: PackageManager, log: Log, dep: Pinned<Dependency>, buf: Bytes): boolean {
  "use cold";
  const group = behaviorIsDev(dep.behavior)
    ? letters("devDependencies")
    : behaviorIsPeer(dep.behavior)
      ? letters("peerDependencies")
      : letters("dependencies");
  const path = joinTopLevelDir([letters("package.json")]);
  if (path === null) return false;
  const entry = getResultUnwrap(pm.workspacePackageJsonCache.getWithPath(log, path.asSlice(), GetJSONOptions.default()));
  if (!!(entry instanceof ThrownInstallErrorError)) return false;
  const expr = entry.root.get(group);
  const expr2 = expr !== null ? expr.get(stringSlice(dep.name, buf)) : null;
  const literal = expr2 !== null ? exprAsUtf8(expr2) : null;
  return literal !== null && isSame(trimLiteral(literal), trimLiteral(stringSlice(dep.version.literal, buf)));
}

/** Returns true for a range of registry versions of the package that `member` is the name of. */
function diffIsPublishedVersionOf(own: Pinned<Dependency>, buf: Bytes, member: u64): boolean {
  if (!!behaviorIsWorkspace(own.behavior)) return false;
  const npm = own.version.tryNpm();
  return npm !== null && builderStringHash(stringSlice(npm.name, buf)) === member;
}

/**
 * Bun 1.4 and older took a dist-tag of a workspace's name from the registry, and linked the
 * workspace for a `file:` path to its folder under any name. While package.json says the same,
 * the root's dependency `row` is read the way the lockfile has it.
 */
function diffKeepOlderLink(fromLockfile: Lockfile, fromDep: Pinned<Dependency>, toLockfile: Lockfile, row: usize): void {
  const fromBuf = fromLockfile.buffers.stringBytes.bytes();
  const toBuf = toLockfile.buffers.stringBytes.bytes();
  const toDep = toLockfile.buffers.dependencies.room[row];
  if (!stringEql(toDep.version.literal, fromDep.version.literal, toBuf, fromBuf)) return;
  const x = fromDep.version.value;
  const toDepX = toDep.version.value;
  if (x.kind === DependencyVersionValueKind.DistTag && toDepX.kind === DependencyVersionValueKind.Workspace) {
    const literal = stringSliced(toDep.version.literal, toBuf);
    const version = installDependencyParse<Log | null, u64>(toDep.name, toDep.nameHash, literal.slice, literal, null, null);
    if (version !== null) {
      toDep.version = version;
      return;
    }
    return;
  }
  if (x.kind === DependencyVersionValueKind.Workspace && toDepX.kind === DependencyVersionValueKind.Folder) {
    const workspace = x.value;
    const folder = toDepX.value;
    // The folder can have stopped being a workspace, or be one of another name now.
    if (stringEql(folder, workspace, toBuf, fromBuf)) {
      const all = toLockfile.workspacePaths.keys.all();
      const toLockfileAll = toLockfile.workspacePaths.values.all();
      const count = Math.min(all.length, toLockfileAll.length);
      if (anyFrom(0, count, i => stringEql(toLockfileAll[i], folder, toBuf, toBuf) && fromLockfile.workspacePaths.containsU64(all[i]))) {
        toDep.version = toDep.version.withValue({ kind: DependencyVersionValueKind.Workspace, value: folder });
      }
    }
  }
}

/** A one-sided merge can leave a pin that the unchanged range rules out. Only flags clear cases. */
function diffLockedVersionIsOutOfRange(
  fromLockfile: Lockfile,
  locked: u32,
  toLockfile: Lockfile,
  toDeps: Lasting<Pinned<Dependency>[]>,
  toI: usize,
): boolean {
  const toDep = toDeps[toI];
  const packages = fromLockfile.packages;
  const toBuf = toLockfile.buffers.stringBytes.bytes();
  const declared = toLockfile.catalogs.resolveRange(toBuf, toDep);
  const all = multiArrayListItemsResolution(packages);
  const npm = declared.tryNpm();
  if (!(locked < all.length && npm !== null)) return false;
  const resolution = all[locked];
  const fromBuf = fromLockfile.buffers.stringBytes.bytes();
  // bun.lock binds rows by name, so an optional row that never resolved can point anywhere.
  // `*` can pin the prerelease that `latest` points at, which no range "satisfies".
  // A name in two groups gets one version, which only has to fit one of the ranges.
  if (!(
    resolution.tag === TAG_Npm &&
    !behaviorIsPeer(toDep.behavior) &&
    !behaviorIsOptional(toDep.behavior) &&
    !resolution.npm().version.tag.hasPre() &&
    stringEql(npm.name, multiArrayListItemsName(packages)[locked], toBuf, fromBuf) &&
    !toLockfile.overrides.hasRuleForName(toDep.nameHash) &&
    !npm.version.satisfies(resolution.npm().version, toBuf, fromBuf)
  ))
    return false;
  let count = 0;
  for (const toDep2 of toDeps) {
    if (!(toDep2.nameHash === toDep.nameHash && !behaviorIsWorkspace(toDep2.behavior))) continue;
    count++;
  }
  return count === 1;
}

/**
 * `to` is about to replace `fromId`. Its dependencies keep the resolutions that `generate`
 * would let the root's dependencies keep.
 */
export function diffKeepResolutions(pm: PackageManager, fromId: u32, to: Pinned<Package<u64>>): void {
  if (fromId >= pm.lockfile.loadedPackageCount) return;
  const from = multiArrayListItemsDependencies(pm.lockfile.packages)[fromId];
  if (pm.toUpdate) {
    diffKeepWhileRefreshing(pm, fromId, from, to.dependencies);
    return;
  }
  const fromOff = to.dependencies.off;
  const end = to.dependencies.end();
  for (let toI = fromOff; toI < end; toI++) {
    const lockfile = pm.lockfile;
    const buf = lockfile.buffers.stringBytes.bytes();
    const toDep = lockfile.buffers.dependencies.room[toI];
    const kept = diffLockedFor(lockfile, from, toDep, (fromDep, locked) => {
      const all = multiArrayListItemsResolution(lockfile.packages);
      return (
        locked < all.length &&
        all[locked].tag !== TAG_Folder &&
        ((dependencyEql(toDep, fromDep, buf, buf) &&
          !diffLockedVersionIsOutOfRange(
            lockfile,
            locked,
            lockfile,
            to.dependencies.get(lockfile.buffers.dependencies.all()),
            toI - to.dependencies.off,
          )) ||
          diffLockedVersionSatisfies(lockfile, locked, toDep, buf))
      );
    });
    if (kept !== null) pm.lockfile.buffers.resolutions.room[toI] = kept;
  }
}

/** The package of the dependency in `from` with the name and group of `toDep`, if `keeps` it. */
function diffLockedFor(
  lockfile: Lockfile,
  from: ExternalSlice<Pinned<Dependency>>,
  toDep: Pinned<Dependency>,
  keeps: (a: Pinned<Dependency>, b: u32) => boolean,
): u32 | null {
  const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([from.off, from.end()]);
  const refFrom = ref.value[0];
  const end = ref.value[1];
  let found: u32 | null = null;
  for (let item = refFrom; item < end; item++) {
    const fromDep = lockfile.buffers.dependencies.room[item];
    const locked = lockfile.buffers.resolutions.room[item];
    const x = fromDep.nameHash === toDep.nameHash && fromDep.behavior === toDep.behavior && keeps(fromDep, locked) ? locked : null;
    if (x !== null) {
      found = x;
      break;
    }
  }
  return found;
}

/** A dependency in `to` that `refreshesInPlace` keeps the package of the same one in `from`. */
export function diffKeepWhileRefreshing(
  pm: PackageManager,
  declarer: u32,
  from: ExternalSlice<Pinned<Dependency>>,
  to: ExternalSlice<Pinned<Dependency>>,
): void {
  const fromOff = to.off;
  const end = to.end();
  for (let toI = fromOff; toI < end; toI++) {
    const lockfile = pm.lockfile;
    const buf = lockfile.buffers.stringBytes.bytes();
    const toDep = lockfile.buffers.dependencies.room[toI];
    if (lockfile.buffers.resolutions.room[toI] !== invalid_package_id || !mayRefreshInPlace(toDep)) continue;
    const kept = diffLockedFor(
      lockfile,
      from,
      toDep,
      (fromDep, locked) => dependencyEql(toDep, fromDep, buf, buf) && refreshesInPlace(pm, declarer, toDep, locked),
    );
    if (kept !== null) {
      pm.lockfile.buffers.resolutions.room[toI] = kept;
      pm.lockfile.markRefreshing(toI);
    }
  }
}

/** `null` is the default list, which the lockfile never records. */
function diffTrustedDependencies(
  summary: Pinned<DiffSummary>,
  from: Pinned<ArrayHashMap<u32, Bytes, ArrayIdentityContext>> | null,
  to: Pinned<ArrayHashMap<u32, Bytes, ArrayIdentityContext>> | null,
): true | ThrownInstallErrorError {
  // An empty name is the legacy bun.lockb hash-only sentinel.
  const added = summary.addedTrustedDependencies;
  if (!(from === null && to === null)) {
    if (from !== null && to !== null) {
      const all = to.keys.all();
      const bytess = to.values.all();
      const count = Math.min(all.length, bytess.length);
      for (let i = 0; i < count; i++) {
        const hash = all[i];
        const toName = bytess[i];
        const a = from.getArrayIdentityContext(hash);
        if (!(a !== null && (a.length === 0 || toName.length === 0 || isSame(a, toName))))
          added.putU32(hash, kept(toName), ownHash3, ownEql2);
      }
      const fromAll = from.keys.all();
      const fromBytess = from.values.all();
      const count2 = Math.min(fromAll.length, fromBytess.length);
      summary.removedTrustedDependencies = anyFrom(0, count2, i => {
        const hash = fromAll[i];
        const name = fromBytess[i];
        const b = to.getArrayIdentityContext(hash);
        return !(b !== null && (name.length === 0 || b.length === 0 || isSame(name, b)));
      });
    } else if (from !== null && to === null) {
      for (const entry of MAP.deref().entries) {
        if (entry.isEmpty()) continue;
        const hash = int(entry.hash >> 32n);
        const key = entry.key;
        if (!from.containsArrayIdentityContext(hash)) added.putU32(hash, kept(key), ownHash3, ownEql2);
      }
      summary.removedTrustedDependencies = from.getKeys().some(x => !hasWithHash(x));
    } else {
      if (!(from === null && to !== null)) unreachable();
      // This includes an entry that's on the default list, because the lockfile didn't have
      // it.
      const all = to.keys.all();
      const bytess = to.values.all();
      const count = Math.min(all.length, bytess.length);
      for (let i = 0; i < count; i++) {
        const hash = all[i];
        const toName = bytess[i];
        added.putU32(hash, kept(toName), ownHash3, ownEql2);
      }
      // `[]` adds no name and takes the default list away, which the lockfile records.
      summary.removedTrustedDependencies = to.count() === 0;
    }
  }
  return true;
}

function packageParseDependency(
  workspacePaths: Pinned<ArrayHashMap<u64, SemverStringString, ArrayIdentityContextU64>>,
  workspaceVersions: Pinned<ArrayHashMap<u64, VersionType<u64>, ArrayIdentityContextU64>>,
  linkedMembers: Pinned<LinkedMembers>,
  duplicateCheckerMap: Pinned<HashMap<u64, Loc, IdentityContext<u64>, typeof OfIdentityContextU64>>,
  pm: PackageManager,
  log: Log,
  source: Pinned<Source>,
  group: DependencyGroup,
  stringBuilder: Pinned<StringBuilder>,
  features: Features,
  packageDependencies: Lasting<Pinned<Dependency>[]>,
  tag: DependencyVersionTag | null,
  workspaceVer: VersionType<u64> | null,
  externalAlias: ExternalString,
  version: Bytes,
  keyLoc: Loc,
): Pinned<Dependency> | null | ThrownInstallErrorError {
  const namelessAlias = namelessNpmAlias(version);
  if (stringIsEmpty(externalAlias.value) || namelessAlias !== null) {
    // Packages that others publish do have these, and that is not this project's error.
    if (!(features.isMain || features.isWorkspace)) {
      log.addWarningFmtNoExcerpt(
        source,
        keyLoc,
        `skipping unnamed dependency ("${formatted(f => escapeControlCharsFmt_BStr(version, f))}" in "${asUtf8(group.prop)}")`,
      );
      return null;
    }
    if (namelessAlias !== null && !stringIsEmpty(externalAlias.value)) {
      const valueLoc = valueLocOf(source, keyLoc);
      log.addErrorFmt(
        source,
        valueLoc,
        `invalid package name "${formatted(f => escapeControlCharsFmt_BStr(namelessAlias, f))}" in dependency "${formatted(f => escapeControlCharsFmt_BStr(version, f))}"`,
      );
    } else {
      log.addErrorFmt(source, keyLoc, `empty dependency name (in "${asUtf8(group.prop)}")`);
    }
    return new ThrownInstallErrorError({ kind: ErrorKind.InstallFailed });
  }
  const externalVersion = stringBuilder.append<SemverStringString, typeof OfU642>(version, OfU642);
  const buf = stringBuilder.stringBytes.bytes();
  const sliced = stringSliced(externalVersion, buf);
  // Only the project's own `npm:` aliases are registered. An alias that another package
  // declares applies to that dependency only.
  const dependencyVersion2 = dependencyParseWithOptionalTag(
    externalAlias.value,
    externalAlias.hash,
    sliced.slice,
    tag,
    sliced,
    log,
    features.isMain || features.isWorkspace ? pm : null,
  );
  let dependencyVersion: DependencyVersion = dependencyVersion2 ?? DependencyVersion.default();
  let workspaceRange: [Pinned<Group>, Bytes] | null = null;
  const x = dependencyVersion.value;
  let nameHash: u64;
  if (x.kind === DependencyVersionValueKind.Npm) {
    const npm = x.value;
    nameHash = builderStringHash(stringSlice(npm.name, buf));
  } else if (x.kind === DependencyVersionValueKind.Workspace) {
    const literal = trimLiteral(sliced.slice);
    if (hasPrefix(literal, letters("workspace:"))) {
      block: {
        const input = cut(literal, 10);
        const trimmed = trim(input, WHITESPACE_CHARS);
        if (trimmed.length !== 1 || (trimmed[0] !== ch("*") && trimmed[0] !== ch("^") && trimmed[0] !== ch("~"))) {
          const at = immutableLastIndexOfChar(input, ch("@")) ?? 0;
          if (at > 0) {
            const range = cut(input, at + 1);
            workspaceRange = [semverSemverQueryParse(range, sliced), range];
            nameHash = builderStringHash(cut(input, 0, at));
            break block;
          }
          workspaceRange = [semverSemverQueryParse(input, sliced), input];
        }
        nameHash = externalAlias.hash;
      }
    } else {
      nameHash = externalAlias.hash;
    }
  } else {
    nameHash = externalAlias.hash;
  }
  let workspacePath: SemverStringString | null = null;
  let workspaceVersion = workspaceVer;
  if (tag === null) {
    workspacePath = workspacePaths.get_2(nameHash, ownHash3, ownEql2);
    workspaceVersion = workspaceVersions.get_2(nameHash, ownHash3, ownEql2);
  }
  const isLink = dependencyVersion.tag() === DependencyVersionTag.Symlink;
  const dependencyVersionX = dependencyVersion.value;
  switch (dependencyVersionX.kind) {
    case DependencyVersionValueKind.Folder: {
      const target = dependencyVersionX.value;
      if ((features.isMain || features.isWorkspace || features.isFolder) && (!isLink || isLinkPath(stringSlice(target, buf)))) {
        // Cache packages (`Features.NPM`) keep these package-relative, like `fromNpm`.
        const relative = folderRelativeToTopLevelDir(packageJsonDir(source), stringSlice(target, buf));
        if (relative === null) {
          log.addErrorFmt(
            source,
            valueLocOf(source, keyLoc),
            `Dependency "${formatted(f => escapeControlCharsFmt_BStr(externalAlias.slice(buf), f))}" has an unsafe folder path`,
          );
          return new ThrownInstallErrorError({ kind: ErrorKind.InstallFailed });
        }
        const relative2 = relative.asSlice();
        let dependencyVersionValue: DependencyVersionValue;
        if (isLink) {
          const path = linkPathForLockfile(relative2);
          dependencyVersionValue = {
            kind: DependencyVersionValueKind.Symlink,
            value: stringBuilder.append<SemverStringString, typeof OfU642>(cowDeref_U8s(path), OfU642),
          };
        } else {
          dependencyVersionValue = {
            kind: DependencyVersionValueKind.Folder,
            value: stringBuilder.append<SemverStringString, typeof OfU642>(relative2, OfU642),
          };
        }
        dependencyVersion = dependencyVersion.withValue(dependencyVersionValue);
        // The root only has one `node_modules/<name>`, and the workspace wins over the
        // folder.
        if (!isLink) {
          if (workspacePath !== null && packageDependencies.some(x => x.nameHash === nameHash && behaviorIsWorkspace(x.behavior))) {
            dependencyVersion = dependencyVersion.withValue({ kind: DependencyVersionValueKind.Workspace, value: workspacePath });
          }
        }
        break;
      }
      break;
    }
    case DependencyVersionValueKind.Symlink: {
      const target = dependencyVersionX.value;
      if ((features.isMain || features.isWorkspace || features.isFolder) && (!isLink || isLinkPath(stringSlice(target, buf)))) {
        const relative = folderRelativeToTopLevelDir(packageJsonDir(source), stringSlice(target, buf));
        if (relative === null) {
          log.addErrorFmt(
            source,
            valueLocOf(source, keyLoc),
            `Dependency "${formatted(f => escapeControlCharsFmt_BStr(externalAlias.slice(buf), f))}" has an unsafe folder path`,
          );
          return new ThrownInstallErrorError({ kind: ErrorKind.InstallFailed });
        }
        const relative2 = relative.asSlice();
        let dependencyVersionValue: DependencyVersionValue;
        if (isLink) {
          const path = linkPathForLockfile(relative2);
          dependencyVersionValue = {
            kind: DependencyVersionValueKind.Symlink,
            value: stringBuilder.append<SemverStringString, typeof OfU642>(cowDeref_U8s(path), OfU642),
          };
        } else {
          dependencyVersionValue = {
            kind: DependencyVersionValueKind.Folder,
            value: stringBuilder.append<SemverStringString, typeof OfU642>(relative2, OfU642),
          };
        }
        dependencyVersion = dependencyVersion.withValue(dependencyVersionValue);
        if (!isLink) {
          // The workspace also wins over a dist-tag of its own name, such as `"foo": "latest"`,
          // because only the registry knows which version a tag refers to.
          if (workspacePath !== null && packageDependencies.some(x => x.nameHash === nameHash && behaviorIsWorkspace(x.behavior))) {
            dependencyVersion = dependencyVersion.withValue({ kind: DependencyVersionValueKind.Workspace, value: workspacePath });
          }
        }
        break;
      }
      break;
    }
    case DependencyVersionValueKind.DistTag: {
      const distTag = dependencyVersionX.value;
      if (
        workspacePath !== null &&
        stringEql(distTag.name, externalAlias.value, buf, buf) &&
        packageDependencies.some(x => x.nameHash === nameHash && behaviorIsWorkspace(x.behavior))
      ) {
        dependencyVersion = dependencyVersion.withValue({ kind: DependencyVersionValueKind.Workspace, value: workspacePath });
      }
      break;
    }
    case DependencyVersionValueKind.Npm: {
      const npm = dependencyVersionX.value;
      const workspacePath = linkedWorkspacePath(
        pm.options.linkWorkspacePackages,
        workspacePaths,
        workspaceVersions,
        nameHash,
        npm.version,
        buf,
      );
      if (workspacePath !== null) {
        const path = stringSliced(workspacePath, buf);
        const dep = parseWithTag(
          externalAlias.value,
          externalAlias.hash,
          path.slice,
          DependencyVersionTag.Workspace,
          path,
          log,
          new PackageManagerAsNpmAliasRegistry(pm),
        );
        if (dep !== null) dependencyVersion = dependencyVersion.withValue(dep.value);
      }
      break;
    }
    case DependencyVersionValueKind.Workspace: {
      const workspaceStr = dependencyVersionX.value;
      block: {
        // The dependency names the root package. The root is not a workspace member, so it
        // is not added to `workspacePaths`.
        let versionBuf = buf;
        if (
          workspacePath === null &&
          (features.isMain || features.isWorkspace) &&
          tag === null &&
          nameHash !== 0n &&
          nameHash === pm.workspaceRootNameHash
        ) {
          workspacePath = stringFrom(letters("."));
          versionBuf = pm.workspaceRootVersion;
          const parsed = pinned(versionTypeParseUtf8(versionBuf));
          workspaceVersion = parsed.valid && parsed.wildcard === Wildcard.None ? parsed.version.min() : null;
        }
        const path = workspacePath;
        if (path !== null) {
          if (workspaceRange !== null) {
            const [range, rangeLiteral] = workspaceRange;
            if (workspaceVersion !== null) {
              if (range.satisfies(workspaceVersion, buf, versionBuf)) {
                dependencyVersion = dependencyVersion.withValue({ kind: DependencyVersionValueKind.Workspace, value: path });
                break block;
              }
            }
            // `foo@      `, `foo@^`, `foo@~` and `../foo` do not name a version, so
            // they link the workspace whatever its version is, like `workspace:^`.
            const versionLiteral = trim(rangeLiteral, WHITESPACE_CHARS);
            if (range.isEmpty() || range.isStar() || versionTypeIsTaggedVersionOnly(versionLiteral) || features.uncheckedWorkspaceRanges) {
              dependencyVersion = dependencyVersion.withValue({ kind: DependencyVersionValueKind.Workspace, value: path });
              break block;
            }
            // workspace is not required to have a version, but if it does
            // and this version doesn't match it, fail to install
            const formatter = new Formatter();
            escapeControlCharsFmt_BStr(stringSlice(dependencyVersion.literal, buf), formatter);
            log.addErrorFmt(
              source,
              LOC_EMPTY,
              `No matching version for workspace dependency "${asUtf8(externalAlias.slice(buf))}". Version: "${formatter.text}"`,
            );
            return new ThrownInstallErrorError({ kind: ErrorKind.InstallFailed });
          }
          dependencyVersion = dependencyVersion.withValue({ kind: DependencyVersionValueKind.Workspace, value: path });
        } else if (features.isMain || features.isWorkspace) {
          const workspace = stringSlice(workspaceStr, buf);
          let relativePath: Pinned<GenericPath<Pinned<HeapBackend>>>;
          // An empty spec names no workspace and no path, so it resolves like `*`.
          let relative: Bytes;
          if (isText(workspace, "*") || trim(workspace, WHITESPACE_CHARS).length === 0) {
            relative = letters("*");
          } else {
            const dir = packageJsonDir(source);
            // `.` for `workspace:.` in the root package.json
            let genericPath: Pinned<GenericPath<Pinned<HeapBackend>>> | null;
            if (tag !== null) {
              // The path of a directory that "workspaces" led to, not a spelling.
              const memberDir = pinned(GenericPath.resolve([dir, workspace]));
              genericPath = folderRelativeToTopLevelDir(memberDir.asSlice(), letters("."));
            } else {
              genericPath = folderRelativeToTopLevelDir(dir, workspace);
            }
            if (genericPath === null) {
              log.addErrorFmt(
                source,
                valueLocOf(source, keyLoc),
                `Dependency "${formatted(f => escapeControlCharsFmt_BStr(externalAlias.slice(buf), f))}" has an unsafe folder path`,
              );
              return new ThrownInstallErrorError({ kind: ErrorKind.InstallFailed });
            }
            relativePath = genericPath;
            relative = relativePath.asSlice();
          }
          const path = stringBuilder.append<SemverStringString, typeof OfU642>(relative, OfU642);
          const buf2 = stringBuilder.stringBytes.bytes();
          dependencyVersion = dependencyVersion.withValue({ kind: DependencyVersionValueKind.Workspace, value: path });
          // The root package again, by its path.
          if (isText(stringSlice(path, buf2), ".")) break block;
          // With a `tag`, the path comes from "workspaces", and the caller has already
          // checked whether that path goes through a symlink.
          if (tag === null && !isText(relative, "*")) linkedMembers.lookAt(relative);
          const workspaceEntry = pinned(workspacePaths.getOrPutVec(nameHash, OfU642, ownHash3, ownEql2));
          const foundMatchingWorkspace = workspaceEntry.foundExisting;
          if (workspaceVersion !== null) {
            workspaceVersions.put(nameHash, workspaceVersion, ownHash3, ownEql2);
            for (const packageDep of packageDependencies) {
              const x = packageDep.version.value;
              let holds: boolean;
              if (x.kind === DependencyVersionValueKind.Npm) {
                const npm = x.value;
                // `dependencies` & `workspaces` defined within the same `package.json`
                holds =
                  builderStringHash(stringSlice(dependencyRealname(packageDep), buf2)) === nameHash &&
                  npm.version.satisfies(workspaceVersion, buf2, buf2);
              } else if (x.kind === DependencyVersionValueKind.Workspace) {
                // `workspace:*`
                holds = foundMatchingWorkspace && builderStringHash(stringSlice(dependencyRealname(packageDep), buf2)) === nameHash;
              } else {
                holds = false;
              }
              if (holds) {
                packageDep.version = dependencyVersion;
                const to = workspaceEntry.valuePtr;
                aim<[u64]>(to, path);
                return null;
              }
            }
          } else if (workspaceEntry.foundExisting) {
            for (const packageDep of packageDependencies) {
              if (
                packageDep.version.tag() === DependencyVersionTag.Workspace &&
                builderStringHash(stringSlice(dependencyRealname(packageDep), buf2)) === nameHash
              ) {
                packageDep.version = dependencyVersion;
                return null;
              }
            }
            return new ThrownInstallErrorError({ kind: ErrorKind.InstallFailed });
          }
          const to = workspaceEntry.valuePtr;
          aim<[u64]>(to, path);
        }
      }
      break;
    }
  }
  const buf2 = stringBuilder.stringBytes.bytes();
  const thisDep = pinned(new Dependency(externalAlias.hash, /* name */ externalAlias.value, dependencyVersion, group.behavior));
  if (!((features.isMain as boolean) || features.isWorkspace)) CatalogMap.stripReference(thisDep);
  // `peerDependencies` may be specified on existing dependencies. Packages in `workspaces` are deduplicated when
  // the array is processed
  if (features.checkForDuplicateDependencies && !behaviorIsPeer(group.behavior) && !behaviorIsWorkspace(group.behavior)) {
    const entry = duplicateCheckerMap.getOrPut(externalAlias.hash, locDefault);
    if (entry.foundExisting) {
      // duplicate dependencies are allowed in optionalDependencies
      if (behaviorIsOptional(group.behavior)) {
        for (const packageDep of packageDependencies) {
          if (packageDep.nameHash === thisDep.nameHash && !behaviorIsWorkspace(packageDep.behavior)) {
            packageDep.become(thisDep);
            break;
          }
        }
        return null;
      }
      const notes = pinned(roomy<Data>(1));
      const text = pinned(new Buf());
      const formatter = new Formatter();
      escapeControlCharsFmt_BStr(externalAlias.slice(buf2), formatter);
      text.push(34);
      text.addText(formatter.text);
      text.addText('" originally specified here');
      const text2: Cow<Bytes, Pinned<Buf>> = { kind: CowKind.Owned, value: text };
      const location = Location.initOrNull(source, source.rangeOfString(valueLocOf(source, aimed(entry.valuePtr))));
      notes.push(new Data(text2, location));
      const rangeOfString = source.rangeOfString(keyLoc);
      log.addRangeWarningFmtWithNotes(
        source,
        rangeOfString,
        notes.all(),
        `Duplicate dependency: "${formatted(f => escapeControlCharsFmt_BStr(externalAlias.slice(buf2), f))}" specified in package.json`,
      );
    }
    aim<i32>(entry.valuePtr, keyLoc);
  }
  return thisDep;
}

/** Number of columns in the on-disk package table. */
const FIELD_COUNT: usize = 8;

export function save(
  list: Pinned<MultiArrayList2<Pinned<Package<u64>>, Vec<Pinned<ResolutionType<u64>>>>>,
  stream: Pinned<StreamType>,
): true | ThrownInstallErrorError {
  // The on-disk format records the alignment of the MultiArrayList
  // bytes *pointer* itself (not the pointee), which is exactly
  // `align_of::<*mut u8>()` on every supported target.
  try {
    writeIntLe(stream, u64(list.len), ownWriteAllBytes, u64ToLeBytes);
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromErrorError(e.error));
  }
  try {
    writeIntLe(stream, 8n, ownWriteAllBytes, u64ToLeBytes);
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromErrorError(e.error));
  }
  try {
    writeIntLe(stream, u64(FIELD_COUNT), ownWriteAllBytes, u64ToLeBytes);
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromErrorError(e.error));
  }
  const beginAt = stream.getPos();
  if (beginAt instanceof ThrownInstallErrorError) return beginAt;
  try {
    writeIntLe(stream, 0n, ownWriteAllBytes, u64ToLeBytes);
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromErrorError(e.error));
  }
  const endAt = stream.getPos();
  if (endAt instanceof ThrownInstallErrorError) return endAt;
  try {
    writeIntLe(stream, 0n, ownWriteAllBytes, u64ToLeBytes);
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromErrorError(e.error));
  }
  // `*mut u8` carries the pointer alignment, matching the
  // `@alignOf(@TypeOf(list.bytes))` value serialized above.
  const streamPos = stream.getPos();
  if (streamPos instanceof ThrownInstallErrorError) return streamPos;
  const pos = u64(streamPos);
  let x: usize;
  try {
    x = alignerWrite(stream, pos);
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromErrorError(e.error));
  }
  const reallyBeginAt = stream.getPos();
  if (reallyBeginAt instanceof ThrownInstallErrorError) return reallyBeginAt;
  for (const field of PACKAGE_FIELD_ALL) {
    if (field === PackageField.Resolution) {
      // copy each resolution to make sure the union is zero initialized
      const resolutions = list.resolution.all();
      for (const val of resolutions) {
        // `ResolutionType.copy` builds a fresh zero-initialised
        // `Resolution` and writes only the active union member.
        // A bare `*val` would serialise
        // garbage in the inactive union bytes (non-deterministic
        // lockfile output).
        const copy_ = pinned(val.getCopy());
        const result = stream.writeAll(
          storedAll([copy_], 72, (resolutionType, to, at) => {
            resolutionType.storeU64(to, at);
          }),
        );
        if (result instanceof ThrownInstallErrorError) return result;
      }
    } else {
      const column: usize = field;
      const bytes =
        column === 0
          ? storedAll(list.name.all(), 8, (bytes2, to, at) => {
              store64(to, at, load64(to, at) | bytes2[0]);
            })
          : column === 1
            ? storedAll(list.nameHash.all(), 8, (bytes, to, at) => {
                store64(to, at, load64(to, at) | bytes);
              })
            : column === 2
              ? storedAll(list.resolution.all(), 72, (resolutionType, to, at) => {
                  resolutionType.storeU64(to, at);
                })
              : column === 3
                ? storedAll(list.dependencies.all(), 8, (externalSlice, to, at) => {
                    externalSlice.store(to, at);
                  })
                : column === 4
                  ? storedAll(list.resolutions.all(), 8, (externalSlice, to, at) => {
                      externalSlice.store(to, at);
                    })
                  : column === 5
                    ? storedAll(list.meta.all(), 88, (meta, to, at) => {
                        meta.store(to, at);
                      })
                    : column === 6
                      ? storedAll(list.bin.all(), 20, (bin, to, at) => {
                          bin.store(to, at);
                        })
                      : column === 7
                        ? storedAll(list.scripts.all(), 49, (scripts, to, at) => {
                            scripts.store(to, at);
                          })
                        : NOTHING;
      const writeAll = stream.writeAll(bytes);
      if (writeAll instanceof ThrownInstallErrorError) return writeAll;
    }
  }
  const reallyEndAt = stream.getPos();
  if (reallyEndAt instanceof ThrownInstallErrorError) return reallyEndAt;
  stream.pwrite(bytesOf64(u64(reallyBeginAt)), beginAt);
  stream.pwrite(bytesOf64(u64(reallyEndAt)), endAt);
  return true;
}

class PackagesLoadResult implements Value {
  constructor(
    readonly list: Pinned<MultiArrayList2<Pinned<Package<u64>>, Vec<Pinned<ResolutionType<u64>>>>>,
    readonly needsUpdate: boolean,
    /** How far into `externStrings` the `Map` bins reach. */
    readonly binMapEnd: usize,
  ) {}
}

export function load(
  stream: Pinned<FixedBufferStreamVecU8>,
  end: usize,
  migrateFromV: boolean,
): PackagesLoadResult | ThrownInstallErrorError {
  let listLen: u64;
  try {
    listLen = stream.readIntLe(u8s8Default, u64FromLeBytes);
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromErrorError(e.error));
  }
  if (listLen > 0xfffffffen) return new ThrownInstallErrorError({ kind: ErrorKind.LockfileValidationFailedListIsImpossiblyLong });
  let inputAlignment: u64;
  try {
    inputAlignment = stream.readIntLe(u8s8Default, u64FromLeBytes);
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromErrorError(e.error));
  }
  const list = pinned(
    new MultiArrayList2<Pinned<Package<u64>>, Vec<Pinned<ResolutionType<u64>>>>(
      /* name */ new Vec<[u64]>(),
      /* nameHash */ new Vec<u64>(),
      new Vec<Pinned<ResolutionType<u64>>>(),
      /* dependencies */ new Vec<ExternalSlice<Pinned<Dependency>>>(),
      /* resolutions */ new Vec<ExternalSlice<u32>>(),
      new Vec<Pinned<Meta>>(),
      new Vec<Bin>(),
      new Vec<Scripts>(),
      /* len */ 0,
    ),
  );
  // The recorded alignment is that of the MultiArrayList bytes
  // *pointer* itself, i.e. pointer alignment.
  const expectedAlignment: u64 = 8n;
  if (expectedAlignment !== inputAlignment) {
    return new ThrownInstallErrorError({ kind: ErrorKind.LockfileValidationFailedAlignmentMismatch });
  }
  let x: u64;
  try {
    x = stream.readIntLe(u8s8Default, u64FromLeBytes);
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromErrorError(e.error));
  }
  const fieldCount = usizeOf(x);
  if (fieldCount !== FIELD_COUNT) {
    if (fieldCount !== FIELD_COUNT - 1) {
      // "scripts" field is absent before v0.6.8
      // we will back-fill from each package.json
      return new ThrownInstallErrorError({ kind: ErrorKind.LockfileValidationFailedUnexpectedNumberOfPackageFields });
    }
  }
  let x2: u64;
  try {
    x2 = stream.readIntLe(u8s8Default, u64FromLeBytes);
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromErrorError(e.error));
  }
  const beginAt = usizeOf(x2);
  let x3: u64;
  try {
    x3 = stream.readIntLe(u8s8Default, u64FromLeBytes);
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromErrorError(e.error));
  }
  const endAt = usizeOf(x3);
  if (beginAt > end || endAt > end || beginAt > endAt || usizeOf(listLen) > endAt - beginAt) {
    return new ThrownInstallErrorError({ kind: ErrorKind.LockfileValidationFailedInvalidPackageListRange });
  }
  stream.pos = beginAt;
  const more = Math.max(usizeOf(listLen) - list.len, 0);
  list.name.reserve(more);
  list.nameHash.reserve(more);
  list.resolution.reserve(more);
  list.dependencies.reserve(more);
  list.resolutions.reserve(more);
  list.meta.reserve(more);
  list.bin.reserve(more);
  list.scripts.reserve(more);
  let needsUpdate: boolean = false;
  let binMapEnd: usize = 0;
  if (migrateFromV) {
    const listForMigratingFromV = pinned(
      new MultiArrayList2<Pinned<Package<u32>>, Records<ResolutionType<u32>>>(
        /* name */ new Vec<[u64]>(),
        /* nameHash */ new Vec<u64>(),
        new Records<ResolutionType<u32>>(),
        /* dependencies */ new Vec<ExternalSlice<Pinned<Dependency>>>(),
        /* resolutions */ new Vec<ExternalSlice<u32>>(),
        new Vec<Pinned<Meta>>(),
        new Vec<Bin>(),
        new Vec<Scripts>(),
        /* len */ 0,
      ),
    );
    const more = Math.max(usizeOf(listLen) - listForMigratingFromV.len, 0);
    listForMigratingFromV.name.reserve(more);
    listForMigratingFromV.nameHash.reserve(more);
    listForMigratingFromV.resolution.reserve(more);
    listForMigratingFromV.dependencies.reserve(more);
    listForMigratingFromV.resolutions.reserve(more);
    listForMigratingFromV.meta.reserve(more);
    listForMigratingFromV.bin.reserve(more);
    listForMigratingFromV.scripts.reserve(more);
    const n = usizeOf(listLen);
    listForMigratingFromV.name.resizeWith(n, () => [0n]);
    listForMigratingFromV.nameHash.resizeWith(n, () => 0n);
    listForMigratingFromV.resolution.resizeWith(n, () =>
      pinned(
        new ResolutionType<u32>(
          0,
          new ResolutionValue<u32>(
            /* uninitialized */ true,
            /* npm */ new VersionedURLType<u32>(
              [0n],
              new VersionType<u32>(
                /* major */ 0,
                /* minor */ 0,
                /* patch */ 0,
                new SemverVersionTag(new ExternalString([0n], 0n), new ExternalString([0n], 0n)),
              ),
            ),
            /* folder */ [0n],
            /* github */ new Repository(
              /* owner */ [0n],
              /* repo */ [0n],
              /* committish */ [0n],
              /* resolved */ [0n],
              /* packageName */ [0n],
            ),
          ),
        ),
      ),
    );
    listForMigratingFromV.dependencies.resizeWith(n, () => new ExternalSlice<Pinned<Dependency>>(0, 0));
    listForMigratingFromV.resolutions.resizeWith(n, () => new ExternalSlice<u32>(0, 0));
    listForMigratingFromV.meta.resizeWith(n, () =>
      pinned(new Meta(0, /* arch */ 0, /* os */ 0, /* libc */ 0, /* id */ 0, /* manDir */ [0n], new Integrity(0, new Uint8Array(64)), 0)),
    );
    listForMigratingFromV.bin.resizeWith(n, () => new Bin(0, [[0n], [0n]]));
    listForMigratingFromV.scripts.resizeWith(
      n,
      () =>
        new Scripts(
          /* preinstall */ [0n],
          /* install */ [0n],
          /* postinstall */ [0n],
          /* preprepare */ [0n],
          /* prepare */ [0n],
          /* postprepare */ [0n],
          /* filled */ false,
        ),
    );
    listForMigratingFromV.len = n;
    const ref = new Ref<boolean>(needsUpdate);
    const ref2 = new Ref<usize>(binMapEnd);
    const result = loadFields(stream, u64(endAt), listForMigratingFromV, ref, ref2);
    needsUpdate = ref.value;
    binMapEnd = ref2.value;
    if (result instanceof ThrownInstallErrorError) return result;
    const end = listForMigratingFromV.len;
    for (let pkgId = 0; pkgId < end; pkgId++) {
      const old = pinned(
        new Package<u32>(
          listForMigratingFromV.name.room[pkgId],
          listForMigratingFromV.nameHash.room[pkgId],
          listForMigratingFromV.resolution.room[pkgId].copy(),
          listForMigratingFromV.dependencies.room[pkgId],
          listForMigratingFromV.resolutions.room[pkgId],
          listForMigratingFromV.meta.room[pkgId].copy(),
          listForMigratingFromV.bin.room[pkgId],
          listForMigratingFromV.scripts.room[pkgId],
        ).copy(),
      );
      const name = old.name;
      const nameHash = old.nameHash;
      const x = pinned(old.meta.copy());
      const { bin: x2, dependencies: x3, resolutions: x4, scripts: x5 } = old;
      let taggedValue: TaggedValue;
      if (old.resolution.tag === TAG_Root) {
        taggedValue = { kind: TaggedValueKind.Root };
      } else if (old.resolution.tag === TAG_Npm) {
        taggedValue = { kind: TaggedValueKind.Npm, value: old.resolution.npm().migrate() };
      } else if (old.resolution.tag === TAG_Folder) {
        taggedValue = { kind: TaggedValueKind.Folder, value: old.resolution.folder() };
      } else if (old.resolution.tag === TAG_LocalTarball) {
        taggedValue = { kind: TaggedValueKind.LocalTarball, value: old.resolution.localTarball() };
      } else if (old.resolution.tag === TAG_Github) {
        taggedValue = { kind: TaggedValueKind.Github, value: old.resolution.github() };
      } else if (old.resolution.tag === TAG_Git) {
        taggedValue = { kind: TaggedValueKind.Git, value: old.resolution.git() };
      } else if (old.resolution.tag === TAG_Symlink) {
        taggedValue = { kind: TaggedValueKind.Symlink, value: old.resolution.symlink() };
      } else if (old.resolution.tag === TAG_Workspace) {
        taggedValue = { kind: TaggedValueKind.Workspace, value: old.resolution.workspace() };
      } else if (old.resolution.tag === TAG_RemoteTarball) {
        taggedValue = { kind: TaggedValueKind.RemoteTarball, value: old.resolution.remoteTarball() };
      } else {
        return new ThrownInstallErrorError({ kind: ErrorKind.LockfileValidationFailedInvalidResolutionTag });
      }
      const new_ = pinned(
        new Package<u64>(
          name,
          nameHash,
          ResolutionType.init(taggedValue),
          /* dependencies */ x3,
          /* resolutions */ x4,
          /* meta */ x.moved(),
          /* bin */ x2,
          /* scripts */ x5,
        ),
      );
      list.name.push(new_.name);
      list.nameHash.push(new_.nameHash);
      list.resolution.push(new_.resolution.copy());
      list.dependencies.push(new_.dependencies);
      list.resolutions.push(new_.resolutions);
      list.meta.push(new_.meta.copy());
      list.bin.push(new_.bin);
      list.scripts.push(new_.scripts);
      list.len++;
    }
  } else {
    const n = usizeOf(listLen);
    list.name.resizeWith(n, () => [0n]);
    list.nameHash.resizeWith(n, () => 0n);
    list.resolution.resizeWith(n, () =>
      pinned(
        new ResolutionType<u64>(
          0,
          new ResolutionValue<u64>(
            /* uninitialized */ true,
            /* npm */ new VersionedURLType<u64>(
              [0n],
              new VersionType<u64>(
                /* major */ 0n,
                /* minor */ 0n,
                /* patch */ 0n,
                new SemverVersionTag(new ExternalString([0n], 0n), new ExternalString([0n], 0n)),
              ),
            ),
            /* folder */ [0n],
            /* github */ new Repository(
              /* owner */ [0n],
              /* repo */ [0n],
              /* committish */ [0n],
              /* resolved */ [0n],
              /* packageName */ [0n],
            ),
          ),
        ),
      ),
    );
    list.dependencies.resizeWith(n, () => new ExternalSlice<Pinned<Dependency>>(0, 0));
    list.resolutions.resizeWith(n, () => new ExternalSlice<u32>(0, 0));
    list.meta.resizeWith(n, () =>
      pinned(new Meta(0, /* arch */ 0, /* os */ 0, /* libc */ 0, /* id */ 0, /* manDir */ [0n], new Integrity(0, new Uint8Array(64)), 0)),
    );
    list.bin.resizeWith(n, () => new Bin(0, [[0n], [0n]]));
    list.scripts.resizeWith(
      n,
      () =>
        new Scripts(
          /* preinstall */ [0n],
          /* install */ [0n],
          /* postinstall */ [0n],
          /* preprepare */ [0n],
          /* prepare */ [0n],
          /* postprepare */ [0n],
          /* filled */ false,
        ),
    );
    list.len = n;
    const ref = new Ref<boolean>(needsUpdate);
    const ref2 = new Ref<usize>(binMapEnd);
    const result = loadFields_U64(stream, u64(endAt), list, ref, ref2);
    needsUpdate = ref.value;
    binMapEnd = ref2.value;
    if (result instanceof ThrownInstallErrorError) return result;
  }
  return new PackagesLoadResult(list, needsUpdate, binMapEnd);
}

function loadFields(
  stream: Pinned<FixedBufferStreamVecU8>,
  endAt: u64,
  list: Pinned<MultiArrayList2<Pinned<Package<u32>>, Records<ResolutionType<u32>>>>,
  needsUpdate: Ref<boolean>,
  binMapEnd: Ref<usize>,
): true | ThrownInstallErrorError {
  for (const field of PACKAGE_FIELD_ALL) {
    const column: usize = field;
    const bytes: Pinned<Buf> = Buf.of(
      column === 0
        ? storedAll(list.name.all(), 8, (bytes2, to, at) => {
            store64(to, at, load64(to, at) | bytes2[0]);
          })
        : column === 1
          ? storedAll(list.nameHash.all(), 8, (bytes, to, at) => {
              store64(to, at, load64(to, at) | bytes);
            })
          : column === 2
            ? storedRecords(list.resolution.all(), 64, (resolutionType, to, at) => {
                resolutionType.store(to, at);
              })
            : column === 3
              ? storedAll(list.dependencies.all(), 8, (externalSlice, to, at) => {
                  externalSlice.store(to, at);
                })
              : column === 4
                ? storedAll(list.resolutions.all(), 8, (externalSlice, to, at) => {
                    externalSlice.store(to, at);
                  })
                : column === 5
                  ? storedAll(list.meta.all(), 88, (meta, to, at) => {
                      meta.store(to, at);
                    })
                  : column === 6
                    ? storedAll(list.bin.all(), 20, (bin, to, at) => {
                        bin.store(to, at);
                      })
                    : column === 7
                      ? storedAll(list.scripts.all(), 49, (scripts, to, at) => {
                          scripts.store(to, at);
                        })
                      : NOTHING,
    );
    const endPos = stream.pos + bytes.length;
    if (u64(endPos) <= endAt) {
      const src: Bytes = cut(stream.buffer.room, stream.pos, stream.pos + bytes.length);
      if (field === PackageField.Resolution) {
        const stride = 64;
        const tagAt = 0;
        const count = Math.trunc(src.length / stride);
        for (let i = 0; i < count; i++) {
          const raw = cut(src, i * stride, i * stride + stride);
          if (!tagBelongsInLockfile(raw[tagAt])) {
            return new ThrownInstallErrorError({ kind: ErrorKind.LockfileValidationFailedInvalidResolutionTag });
          }
        }
      }
      if (field === PackageField.Meta) {
        // Same hardening as `Resolution` above: `Meta` embeds two
        // `#[repr(u8)]` enums (`Origin` = 0..=2 and
        // `HasInstallScript` = 0..=2). Copying an out-of-range byte
        // into either field and reading it back as the enum would
        // be immediate UB, so check the raw stream bytes first.
        const stride = 88;
        const originAt = 0;
        const installScriptAt = 85;
        const count = Math.trunc(src.length / stride);
        for (let i = 0; i < count; i++) {
          const raw = cut(src, i * stride, i * stride + stride);
          if (raw[originAt] > 2 || raw[installScriptAt] > 2) {
            return new ThrownInstallErrorError({ kind: ErrorKind.LockfileValidationFailedInvalidPackageMeta });
          }
        }
      }
      if (field === PackageField.Bin) {
        // `Bin.tag` is a `#[repr(u8)]` enum with discriminants
        // 0..=4; validate it the same way before the copy.
        const stride = 20;
        const tagAt = 0;
        const mapAt = 4;
        const count = Math.trunc(src.length / stride);
        for (let i = 0; i < count; i++) {
          const raw = cut(src, i * stride, i * stride + stride);
          switch (raw[tagAt]) {
            case 0:
            case 1:
            case 2:
            case 3:
            case 4:
              break;
            default:
              return new ThrownInstallErrorError({ kind: ErrorKind.LockfileValidationFailedInvalidBinTag });
          }
          if (raw[tagAt] === 4 + 0) {
            // `(off, len)` of `[name, target]` pairs in `externStrings`
            const off: u32 = (raw[mapAt] | (raw[mapAt + 1] << 8) | (raw[mapAt + 2] << 16) | (raw[mapAt + 3] << 24)) >>> 0;
            const at = mapAt + 4;
            const len: u32 = (raw[at] | (raw[at + 1] << 8) | (raw[at + 2] << 16) | (raw[at + 3] << 24)) >>> 0;
            if (len % 2 !== 0) return new ThrownInstallErrorError({ kind: ErrorKind.InvalidLockfile });
            binMapEnd.value = Math.max(binMapEnd.value, off + len);
          }
        }
      }
      if (field === PackageField.Scripts) {
        // `Scripts.filled` is a `bool`; validate the raw byte the
        // same way before the copy.
        const stride = 49;
        const filledAt = 48;
        const count = Math.trunc(src.length / stride);
        for (let i = 0; i < count; i++) {
          const raw = cut(src, i * stride, i * stride + stride);
          const item = raw[filledAt];
          if (!(item === 0 || item === 1)) {
            return new ThrownInstallErrorError({ kind: ErrorKind.LockfileValidationFailedInvalidPackageScripts });
          }
        }
      }
      const column: usize = field;
      if (column === 0) {
        const all = loadedAll(src, 8, (from: Bytes, at: usize): [u64] => [load64(from, at)]);
        list.name.become(vecOf(all));
      }
      if (column === 1) {
        const all = loadedAll(src, 8, (from, at) => load64(from, at));
        list.nameHash.become(vecOf(all));
      }
      if (column === 2) {
        const all = loadedRecords(src, 64, (from, at): Pinned<ResolutionType<u32>> => loadResolutionType(from, at));
        list.resolution.become(recordsOver(all));
      }
      if (column === 3) {
        const all = loadedAll(src, 8, (from, at): ExternalSlice<Pinned<Dependency>> => loadExternalSlice(from, at));
        list.dependencies.become(vecOf(all));
      }
      if (column === 4) {
        const all = loadedAll(src, 8, (from, at): ExternalSlice<u32> => loadExternalSlice(from, at));
        list.resolutions.become(vecOf(all));
      }
      if (column === 5) {
        const all = loadedAll(src, 88, (from: Bytes, at: usize): Pinned<Meta> => loadMeta(from, at));
        list.meta.become(vecOf(all));
      }
      if (column === 6) {
        const all = loadedAll(src, 20, (from, at) => loadBin(from, at));
        list.bin.become(vecOf(all));
      }
      if (column === 7) {
        const all = loadedAll(src, 49, (from, at) => loadScripts(from, at));
        list.scripts.become(vecOf(all));
      }
      stream.pos = endPos;
      if (field === PackageField.Meta) {
        // need to check if any values were created from an older version of bun
        // (currently just `hasInstallScript`). If any are found, the values need
        // to be updated before saving the lockfile.
        const metas = list.meta.all();
        needsUpdate.value ||= metas.some(x => x.needsUpdate());
      }
    } else {
      if (field !== PackageField.Scripts) {
        return new ThrownInstallErrorError({ kind: ErrorKind.LockfileValidationFailedInvalidPackageListRange });
      }
    }
  }
  return true;
}

function loadFields_U64(
  stream: Pinned<FixedBufferStreamVecU8>,
  endAt: u64,
  list: Pinned<MultiArrayList2<Pinned<Package<u64>>, Vec<Pinned<ResolutionType<u64>>>>>,
  needsUpdate: Ref<boolean>,
  binMapEnd: Ref<usize>,
): true | ThrownInstallErrorError {
  for (const field of PACKAGE_FIELD_ALL) {
    const column: usize = field;
    const bytes: Pinned<Buf> = Buf.of(
      column === 0
        ? storedAll(list.name.all(), 8, (bytes2, to, at) => {
            store64(to, at, load64(to, at) | bytes2[0]);
          })
        : column === 1
          ? storedAll(list.nameHash.all(), 8, (bytes, to, at) => {
              store64(to, at, load64(to, at) | bytes);
            })
          : column === 2
            ? storedAll(list.resolution.all(), 72, (resolutionType, to, at) => {
                resolutionType.storeU64(to, at);
              })
            : column === 3
              ? storedAll(list.dependencies.all(), 8, (externalSlice, to, at) => {
                  externalSlice.store(to, at);
                })
              : column === 4
                ? storedAll(list.resolutions.all(), 8, (externalSlice, to, at) => {
                    externalSlice.store(to, at);
                  })
                : column === 5
                  ? storedAll(list.meta.all(), 88, (meta, to, at) => {
                      meta.store(to, at);
                    })
                  : column === 6
                    ? storedAll(list.bin.all(), 20, (bin, to, at) => {
                        bin.store(to, at);
                      })
                    : column === 7
                      ? storedAll(list.scripts.all(), 49, (scripts, to, at) => {
                          scripts.store(to, at);
                        })
                      : NOTHING,
    );
    const endPos = stream.pos + bytes.length;
    if (u64(endPos) <= endAt) {
      const src: Bytes = cut(stream.buffer.room, stream.pos, stream.pos + bytes.length);
      if (field === PackageField.Resolution) {
        const stride = 72;
        const tagAt = 0;
        const count = Math.trunc(src.length / stride);
        for (let i = 0; i < count; i++) {
          const raw = cut(src, i * stride, i * stride + stride);
          if (!tagBelongsInLockfile(raw[tagAt])) {
            return new ThrownInstallErrorError({ kind: ErrorKind.LockfileValidationFailedInvalidResolutionTag });
          }
        }
      }
      if (field === PackageField.Meta) {
        // Same hardening as `Resolution` above: `Meta` embeds two
        // `#[repr(u8)]` enums (`Origin` = 0..=2 and
        // `HasInstallScript` = 0..=2). Copying an out-of-range byte
        // into either field and reading it back as the enum would
        // be immediate UB, so check the raw stream bytes first.
        const stride = 88;
        const originAt = 0;
        const installScriptAt = 85;
        const count = Math.trunc(src.length / stride);
        for (let i = 0; i < count; i++) {
          const raw = cut(src, i * stride, i * stride + stride);
          if (raw[originAt] > 2 || raw[installScriptAt] > 2) {
            return new ThrownInstallErrorError({ kind: ErrorKind.LockfileValidationFailedInvalidPackageMeta });
          }
        }
      }
      if (field === PackageField.Bin) {
        // `Bin.tag` is a `#[repr(u8)]` enum with discriminants
        // 0..=4; validate it the same way before the copy.
        const stride = 20;
        const tagAt = 0;
        const mapAt = 4;
        const count = Math.trunc(src.length / stride);
        for (let i = 0; i < count; i++) {
          const raw = cut(src, i * stride, i * stride + stride);
          switch (raw[tagAt]) {
            case 0:
            case 1:
            case 2:
            case 3:
            case 4:
              break;
            default:
              return new ThrownInstallErrorError({ kind: ErrorKind.LockfileValidationFailedInvalidBinTag });
          }
          if (raw[tagAt] === 4 + 0) {
            // `(off, len)` of `[name, target]` pairs in `externStrings`
            const off = (raw[mapAt] | (raw[mapAt + 1] << 8) | (raw[mapAt + 2] << 16) | (raw[mapAt + 3] << 24)) >>> 0;
            const at = mapAt + 4;
            const len = (raw[at] | (raw[at + 1] << 8) | (raw[at + 2] << 16) | (raw[at + 3] << 24)) >>> 0;
            if (len % 2 !== 0) return new ThrownInstallErrorError({ kind: ErrorKind.InvalidLockfile });
            binMapEnd.value = Math.max(binMapEnd.value, off + len);
          }
        }
      }
      if (field === PackageField.Scripts) {
        // `Scripts.filled` is a `bool`; validate the raw byte the
        // same way before the copy.
        const stride = 49;
        const filledAt = 48;
        const count = Math.trunc(src.length / stride);
        for (let i = 0; i < count; i++) {
          const raw = cut(src, i * stride, i * stride + stride);
          const item = raw[filledAt];
          if (!(item === 0 || item === 1)) {
            return new ThrownInstallErrorError({ kind: ErrorKind.LockfileValidationFailedInvalidPackageScripts });
          }
        }
      }
      const column: usize = field;
      if (column === 0) {
        const all = loadedAll(src, 8, (from: Bytes, at: usize): [u64] => [load64(from, at)]);
        list.name.become(vecOf(all));
      }
      if (column === 1) {
        const all = loadedAll(src, 8, (from, at) => load64(from, at));
        list.nameHash.become(vecOf(all));
      }
      if (column === 2) {
        const all = loadedAll(src, 72, (from: Bytes, at: usize): Pinned<ResolutionType<u64>> => loadResolutionTypeU64(from, at));
        list.resolution.become(vecOf(all));
      }
      if (column === 3) {
        const all = loadedAll(src, 8, (from, at): ExternalSlice<Pinned<Dependency>> => loadExternalSlice(from, at));
        list.dependencies.become(vecOf(all));
      }
      if (column === 4) {
        const all = loadedAll(src, 8, (from, at): ExternalSlice<u32> => loadExternalSlice(from, at));
        list.resolutions.become(vecOf(all));
      }
      if (column === 5) {
        const all = loadedAll(src, 88, (from: Bytes, at: usize): Pinned<Meta> => loadMeta(from, at));
        list.meta.become(vecOf(all));
      }
      if (column === 6) {
        const all = loadedAll(src, 20, (from, at) => loadBin(from, at));
        list.bin.become(vecOf(all));
      }
      if (column === 7) {
        const all = loadedAll(src, 49, (from, at) => loadScripts(from, at));
        list.scripts.become(vecOf(all));
      }
      stream.pos = endPos;
      if (field === PackageField.Meta) {
        // need to check if any values were created from an older version of bun
        // (currently just `hasInstallScript`). If any are found, the values need
        // to be updated before saving the lockfile.
        const metas = list.meta.all();
        needsUpdate.value ||= metas.some(x => x.needsUpdate());
      }
    } else {
      if (field !== PackageField.Scripts) {
        return new ThrownInstallErrorError({ kind: ErrorKind.LockfileValidationFailedInvalidPackageListRange });
      }
    }
  }
  return true;
}

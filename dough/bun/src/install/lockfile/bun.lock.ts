"use on demand";
"use among threads";
import { Buf, bytesOf64 } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, cut, isSame, isText, kept } from "../../../rust/bytes.ts";
import { Ref, caught, failureOf, orderOf, unreachable } from "../../../rust/core.ts";
import { displayed, formatted, numberFract, saturatingAddUsize, u32OfFloat } from "../../../rust/formatting.ts";
import { addAsUtf8, asUtf8 } from "../../../rust/highway.ts";
import { anyFrom, positionFrom } from "../../../rust/lists.ts";
import { type Aim, ToPlace, ToRef, aim, aimed } from "../../../rust/pointers.ts";
import { Vec, filled, pinned, vecCopied, vecOf } from "../../../rust/vec.ts";
import { ch, int, letters, subarray, u64 } from "dough";
import { Scripts } from "../../ahead.ts";
import {
  type ArrayJSON,
  type JsonValue,
  JsonValueKind,
  type ObjectJSON,
  type PropertyJSON,
  jsonValueAsArray,
  jsonValueAsObject,
  jsonValueAsStr,
} from "../../ast/e.ts";
import { DataKind, Expr } from "../../ast/expr.ts";
import { type Data, type Loc, Log, RANGE_NONE, Range, type Source, rangeData } from "../../ast/index.ts";
import { storeRefGet2 } from "../../ast/nodes.ts";
import { ThrownErrorError } from "../../bun-core/error.ts";
import {
  PathSep,
  escapeControlCharsFmt_BStr,
  escapeControlCharsFmt_RedactedBStr,
  forTerminal,
  formatJsonStringUtf8,
  jsonFormatterUTF8OptionsDefault,
} from "../../bun-core/fmt.ts";
import { package_json_version } from "../../bun-core/global.ts";
import { withoutTrailingSlash } from "../../bun-core/index.ts";
import { hasPrefix, immutableLastIndexOfChar, order as stringImmutableOrder } from "../../bun-core/string/immutable.ts";
import type { Write } from "../../bun-core/util.ts";
import { ArrayHashMap, StringHashMap } from "../../collections/array-hash-map.ts";
import { DynamicBitSet } from "../../collections/bit-set.ts";
import {
  ArrayIdentityContext,
  type ArrayIdentityContextU64,
  type IdentityContext,
  type OfIdentityContextU64,
  identityContextCtxEql_U64,
  identityContextCtxHash_U64,
} from "../../collections/identity-context.ts";
import type { GetOrPutResult } from "../../collections/index.ts";
import { sortIndices, sortSliceBy, sortSliceUnstableBy } from "../../collections/index-sort.ts";
import {
  type AutoHashContext,
  HashMap,
  MapEntryKind,
  OfAutoHashContext22,
  autoHashContextCtxEql_U64,
  autoHashContextCtxHash_U64,
} from "../../collections/zig-hash-map.ts";
import { atomicU32Default } from "../../common/answers.ts";
import { OfBytes3, OfU162, OfU163 } from "../../common/manuals.ts";
import { ownEql2, ownHash3 } from "../../common/traits.ts";
import {
  ARCHITECTURE_ALL,
  type Architecture,
  BEHAVIOR_BUNDLED,
  BEHAVIOR_DEV,
  BEHAVIOR_OPTIONAL,
  BEHAVIOR_PEER,
  BEHAVIOR_PROD,
  BEHAVIOR_WORKSPACE,
  type Behavior,
  Dependency,
  DependencyVersion,
  DependencyVersionTag,
  type DependencyVersionValue,
  DependencyVersionValueKind,
  ExternalSlice,
  OPERATING_SYSTEM_ALL,
  type OperatingSystem,
  architectureNameMapKvs,
  architectureNegatableEnumHas,
  behaviorAdd,
  behaviorIsBundled,
  behaviorIsOptional,
  behaviorIsOptionalPeer,
  behaviorIsPeer,
  behaviorIsWorkspace,
  internalBitFlagsDefault,
  libcSingleName,
  negatableToJson,
  operatingSystemNameMapKvs,
  operatingSystemNegatableEnumHas,
} from "../../install-types/resolver-hooks.ts";
import { Bin, Tag, ToJsonStyle } from "../bin.ts";
import { type ConfigVersion, configVersionFromExpr } from "../config-version.ts";
import { isSafeInstallFolderName, parse as dependencyParse, splitNameAndVersion } from "../dependency.ts";
import { ThrownInstallErrorError, errorFromErrorError, fromError } from "../error.ts";
import { buildUrl } from "../extract-tarball.ts";
import { Origin, invalid_package_id } from "../index.ts";
import { Integrity, tagIsSupported } from "../integrity.ts";
import {
  type Entry,
  type LoadResult,
  type Lockfile,
  PatchedDep,
  entryAsSlice,
  linkedWorkspacePath,
  loadResultLoadedFromBinaryLockfile,
  loadResultMigratedFromPnpm,
} from "../lockfile.ts";
import { CatalogMap } from "./catalog-map.ts";
import type { OverrideMap } from "./override-map.ts";
import { PackageSelector, ThrownOverrideSelectorSelectorError, parsePackageSegment } from "./override-selector.ts";
import {
  Package,
  multiArrayListItemsBin,
  multiArrayListItemsBinMut,
  multiArrayListItemsDependencies,
  multiArrayListItemsMeta,
  multiArrayListItemsName,
  multiArrayListItemsNameHash,
  multiArrayListItemsResolution,
  valueLocOf,
} from "./package.ts";
import { Meta } from "./package/meta.ts";
import { packagesReachedWithoutPeerProvider, packagesWithoutPeerProvider } from "./reachable.ts";
import { IteratorPathStyle, TreeIteratorNodeModules } from "./tree.ts";
import { DEFAULT_URL, negatableFromJsonValue, negatableFromJsonValue_ResolverHooksLibc } from "../npm.ts";
import { scopeForPackageName } from "../package-manager/package-manager-resolution.ts";
import type { PackageManager } from "../package-manager/process-dependency-list.ts";
import { ThrownSplitNameError, ThrownSubtreeError } from "../records.ts";
import { MAX_RESOLVED_TAG_LEN, isSafeResolvedTag, repositoryFmt } from "../repository.ts";
import {
  FromTextLockfileError,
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
  TaggedValueKind,
  ThrownFromTextLockfileError,
  tagBelongsInLockfile,
} from "../resolution.ts";
import { AsFmt, AsFmtAsWrite_2 } from "../../io/write.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { parse as installIntegrityParse } from "../../model/install/integrity.ts";
import { initEmpty } from "../../model/install/lockfile-real.ts";
import { arrayItemLoc } from "../../parsers/json.ts";
import { type PoolGuard, pathBufferPoolGet } from "../../paths/path-buffer-pool.ts";
import {
  ArrayHashContext,
  type ExternalString,
  SemverStringBuf,
  type SemverStringString,
  builderStringHash,
  jsonFormatterOptionsDefault,
  stringFmtJson,
  stringOrder,
  stringSlice,
  stringSliced,
} from "../../semver/index.ts";
import { type VersionType, versionTypeParse } from "../../semver/version.ts";
import { hash } from "../../wyhash/index.ts";

const MISSING_INTEGRITY_HASH: Bytes = letters(
  "Missing integrity hash for npm package resolved to a tarball URL outside the configured registry",
);

const WORKSPACE_DEPENDENCY_GROUPS: [[string, Behavior], [string, Behavior], [string, Behavior], [string, Behavior]] = [
  ["dependencies", BEHAVIOR_PROD],
  ["devDependencies", BEHAVIOR_DEV],
  ["optionalDependencies", BEHAVIOR_OPTIONAL],
  ["peerDependencies", BEHAVIOR_PEER],
];

const WRITE_WORKSPACE_DEPS_TABLE: Lasting<[string, u8][]> = [
  WORKSPACE_DEPENDENCY_GROUPS[0],
  WORKSPACE_DEPENDENCY_GROUPS[1],
  WORKSPACE_DEPENDENCY_GROUPS[2],
  WORKSPACE_DEPENDENCY_GROUPS[3],
];

/** `Bin.toJson` indent callback typed against `AsFmt`. */
function writeIndentFmt(w: Pinned<AsFmt>, indent: Ref<u32>): true | null {
  const end = indent.value;
  for (let i = 0; i < end; i++) if (w.writeStr("  ") === null) return null;
  return true;
}

/**
 * `true` if `url` points at a resource under `registry`: the registry href
 * (sans trailing slash) must be an exact prefix and the byte after it must be
 * a path separator, so `https://registry.example.com.evil.com/x.tgz` does not
 * count as being under a `https://registry.example.com` registry.
 */
export function urlIsUnderRegistry(url: Bytes, registry: Bytes): boolean {
  const registry2 = withoutTrailingSlash(registry);
  return hasPrefix(url, registry2) && (url.length === registry2.length || url[registry2.length] === ch("/"));
}

export const enum Version {
  V0,
  /** fixed unnecessary listing of workspace dependencies */
  V1,
  /**
   * Stricter parsing that rejects, rather than accepts, lockfiles the
   * earlier versions tolerated. Gated here so an already-written v0/v1
   * lockfile keeps loading:
   * - an npm package resolved to a tarball URL outside the configured
   *   registry must carry a supported integrity hash
   * - an integrity hash is a supported one or empty
   * - a git `.bun-tag` must be a safe path/checkout component (the same
   *   check on a `github` tag is enforced at every version, since its
   *   download path has no checkout-time re-validation)
   */
  V2,
  /** `overrides` values may be objects holding scoped rules (parent-scoped or `name@range` targets); stamped while such rules exist and the package walk in `Stringifier.version_to_write` is v2-clean (object rows themselves parse at every version) */
  V3,
}

const VERSION_CURRENT: Version = Version.V3;

export function versionCurrent(): Version {
  return VERSION_CURRENT;
}

function versionFromInt(n: u32): Version | null {
  "use inline";
  switch (n) {
    case 0:
      return Version.V0;
    case 1:
      return Version.V1;
    case 2:
      return Version.V2;
    case 3:
      return Version.V3;
    default:
      return null;
  }
}

/**
 * `true` when this lockfile version is at least `other`. Used to gate
 * strict parse-time checks introduced in a later version.
 */
function versionAtLeast(self: Version, other: Version): boolean {
  return self >= other;
}

/**
 * For sorting dependencies belonging to a node_modules folder. No duplicate names, so
 * only string compare
 */
function sortByName(depIds: Lasting<u32[]>, depsBuf: Lasting<Pinned<Dependency>[]>, stringBuf: Bytes): void {
  "use inline";
  sortIndices(depIds, (l, r) => stringImmutableOrder(stringSlice(depsBuf[l].name, stringBuf), stringSlice(depsBuf[r].name, stringBuf)));
}

/**
 * The slot order every existing bun.lock has its `trustedDependencies` and
 * `patchedDependencies` in (`std.AutoHashMap(u64)`'s hash).
 */
class WrittenOrderContext implements Value {
  static ctxHash(key: u64): u64 {
    return hash(bytesOf64(key));
  }

  static ctxEql(a: u64, b: u64): boolean {
    return a === b;
  }
}

/**
 * Pick the `lockfileVersion` to stamp. A lockfile loaded from disk keeps
 * the version it already carried — re-saving never silently upgrades an
 * existing `bun.lock` to a newer format. `textLockfileVersion` holds the
 * parsed version when the lockfile was loaded from text, and defaults to
 * `Version.CURRENT` otherwise (a fresh install, or a migration from
 * another lockfile format), the "no version previously" case whose stamp
 * is decided by the walk below.
 *
 * The one version that is *not* preserved is v0: v0→v1 was a content-format
 * change (v1 stopped listing a workspace package's dependencies as a
 * trailing object), and the writer only ever emits the v1+ single-element
 * `["name@workspace:path"]` form. Stamping v0 on that output would make the
 * next parse fail ("Missing dependencies object"), so a v0 lockfile is
 * floored to v1 — the lowest version whose content matches what we write.
 * v1→v2, by contrast, only added parse-time strictness on identical
 * content, so v1 is preserved as-is.
 *
 * Scoped overrides (parent-scoped or `name@range` rules) are stamped v3, but
 * only after the same walk: a lockfile the walk holds at v1 stays v1 with the
 * override objects written as-is, since the parser reads those at every
 * version while its v2+ integrity check is evaluated against the *reader's*
 * registries — stamping 3 there would make the file config-dependent again.
 * A walk-clean lockfile with scoped rules is stamped v3 whatever version was
 * loaded. Without scoped rules a lockfile keeps its loaded v1/v2, and a fresh
 * or v3-loaded one is walked down to v2, or to v1 on a v2-invariant violation
 * (off-registry npm tarball without a supported integrity, unsafe git
 * `.bun-tag`); that decision must not depend on the writer's `~/.npmrc`.
 *
 * Walks the package tree the same way the writer does — only packages that
 * are actually serialized are considered, not every entry in the in-memory
 * `pkgResolutions` buffer (migration can leave pruned/unreferenced entries
 * there that never reach the written `packages` object).
 */
function stringifierVersionToWrite(lockfile: Lockfile): Version {
  const loaded = lockfile.textLockfileVersion;
  const hasScoped = lockfile.overrides.hasScoped();
  if (!hasScoped && !versionAtLeast(loaded, Version.V3)) {
    if (versionAtLeast(loaded, Version.V1)) return loaded;
    return Version.V1;
  }
  const buf = lockfile.buffers.stringBytes.bytes();
  const depsBuf = lockfile.buffers.dependencies.all();
  const resolutionBuf = lockfile.buffers.resolutions.all();
  const pkgs = lockfile.packages;
  const pkgResolutions = multiArrayListItemsResolution(pkgs);
  const pkgMetas = multiArrayListItemsMeta(pkgs);
  const iter = pinned(
    TreeIteratorNodeModules.fromSlices(
      lockfile.buffers.trees.all(),
      lockfile.buffers.hoistedDependencies.all(),
      depsBuf,
      buf,
      IteratorPathStyle.PkgPath,
    ),
  );
  for (let node = iter.next(null); node !== null; node = iter.next(null)) {
    for (const depId of node.dependencies) {
      const pkgId = resolutionBuf[depId];
      if (pkgId === invalid_package_id) continue;
      const res = pkgResolutions[pkgId];
      if (res.tag === TAG_Npm) {
        if (tagIsSupported(pkgMetas[pkgId].integrity.tag)) continue;
        // No supported integrity: only v2-clean if the tarball
        // URL is under the *default* registry, the one case the
        // writer normalizes to `""` (see the npm URL
        // serialization in `save_from_binary`). An empty
        // URL never sets the parser's `npmUrlNeedsIntegrity`,
        // so that round-trips for any reader. A URL under a
        // configured-but-not-default scope is written verbatim,
        // and the parser's integrity check is evaluated against
        // the *reader's* scope config, so it is not
        // config-independent: a writer with a private `@scope`
        // registry could stamp v2 on a lockfile a teammate
        // without that scope then fails to parse. Stay at v1 for
        // those so the file keeps loading everywhere.
        const url = stringSlice(res.npm().url, buf);
        if (!urlIsUnderRegistry(url, bytesNear(DEFAULT_URL))) return Version.V1;
      } else if (res.tag === TAG_Git) {
        // An unsafe git `.bun-tag` is only rejected at v2, so
        // staying at v1 keeps it loading. (A `github` tag is
        // rejected at every version, so no lockfile version can
        // round-trip an unsafe one — nothing to gate here.)
        if (!isSafeResolvedTag(stringSlice(res.repository().resolved, buf))) return Version.V1;
      }
    }
  }
  if (hasScoped) return Version.V3;
  return Version.V2;
}

export function stringifierSaveFromBinary(
  lockfile: Lockfile,
  loadResult: LoadResult,
  configVersion: ConfigVersion,
  writer: Write,
): true | ThrownInstallErrorError {
  const buf = lockfile.buffers.stringBytes.bytes();
  const externStrings = lockfile.buffers.externStrings.all();
  const depsBuf = lockfile.buffers.dependencies.all();
  const resolutionBuf = lockfile.buffers.resolutions.all();
  const pkgs = lockfile.packages;
  const pkgDepLists = multiArrayListItemsDependencies(pkgs);
  const pkgResolutions = multiArrayListItemsResolution(pkgs);
  const pkgNames = multiArrayListItemsName(pkgs);
  const pkgNameHashes = multiArrayListItemsNameHash(pkgs);
  const pkgMetas = multiArrayListItemsMeta(pkgs);
  const pkgBins = multiArrayListItemsBin(pkgs);
  const tempBuf = pinned(new Buf());
  // Written out in iteration order, which the hash and the reserved capacity decide.
  const foundTrustedDependencies = pinned(
    HashMap.default2<u64, SemverStringString, WrittenOrderContext, typeof OfWrittenOrderContext>(OfWrittenOrderContext),
  );
  const trustedDependencies = lockfile.trustedDependencies;
  if (trustedDependencies !== null) foundTrustedDependencies.reserve(trustedDependencies.count());
  const foundPatchedDependencies = pinned(
    HashMap.default2<u64, [Bytes, SemverStringString], WrittenOrderContext, typeof OfWrittenOrderContext>(OfWrittenOrderContext),
  );
  foundPatchedDependencies.reserve(lockfile.patchedDependencies.count());
  const optionalPeersBuf = pinned(new Vec<[u64]>());
  // Optional dependencies that did not resolve, although the tree has a package of the same
  // name. They are written as "unresolved" so that loading does not resolve them to it.
  const placedRows = lockfile.buffers.hoistedDependencies.all();
  const count = Math.min(resolutionBuf.length, depsBuf.length);
  const anyUnresolved = anyFrom(0, count, i => resolutionBuf[i] === invalid_package_id && behaviorIsOptional(depsBuf[i].behavior));
  const unresolvedNames = (depIds: Lasting<u32[]>): Pinned<Vec<SemverStringString>> => {
    if (!anyUnresolved) return new Vec<[u64]>();
    const all = pinned(new Vec<[u64]>());
    for (const depId of depIds) {
      if (resolutionBuf[depId] !== invalid_package_id) continue;
      const dep = depsBuf[depId];
      if (!behaviorIsOptional(dep.behavior)) continue;
      if (!placedRows.some(x => depsBuf[x].nameHash === dep.nameHash)) continue;
      all.push(dep.name);
    }
    return all;
  };
  const pkgMap = pinned(PkgMap.init<true>());
  // `fromSlices` (vs `init(lockfile)`) is used so the iterator
  // borrows only `buffers.{trees,hoisted_dependencies,dependencies,string_bytes}`;
  // `overrides`/`catalogs` are mutated below while the iterator is still live.
  const pkgsIter = pinned(
    TreeIteratorNodeModules.fromSlices(
      lockfile.buffers.trees.all(),
      lockfile.buffers.hoistedDependencies.all(),
      depsBuf,
      buf,
      IteratorPathStyle.PkgPath,
    ),
  );
  using pathBuf = pinned(pathBufferPoolGet());
  // if we loaded from a binary lockfile or pnpm-lock.yaml and we're migrating it to a text lockfile, ensure
  // peer dependencies have resolutions, and mark them optional if they don't. This leaves the
  // "workspaces" section alone, because the next install compares it with package.json.
  if (loadResultLoadedFromBinaryLockfile(loadResult) || loadResultMigratedFromPnpm(loadResult)) {
    for (let node = pkgsIter.next(null); node !== null; node = pkgsIter.next(null)) {
      for (const depId of node.dependencies) {
        const dep = depsBuf[depId];
        // clobber, there isn't data
        const key = pinned(new Buf());
        addAsUtf8(key, node.relativePath);
        key.addText(node.depth === 0 ? "" : "/");
        addAsUtf8(key, stringSlice(dep.name, buf));
        pkgMap.putBuf(key, true);
      }
    }
    pkgsIter.reset();
  }
  const indent: Gc<Ref<u32>> = new Ref<u32>(0);
  try {
    writer.writeAll(letters("{\n"));
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromErrorError(e.error));
  }
  const result = stringifierIncIndent(writer, indent);
  if (result instanceof ThrownInstallErrorError) return result;
  const lockfileVersion = stringifierVersionToWrite(lockfile);
  try {
    writer.writeFmt(`"lockfileVersion": ${lockfileVersion},\n`);
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromErrorError(e.error));
  }
  const writerWriteIndent = stringifierWriteIndent(writer, indent.value);
  if (writerWriteIndent instanceof ThrownInstallErrorError) return writerWriteIndent;
  try {
    writer.writeFmt(`"configVersion": ${configVersion},\n`);
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromErrorError(e.error));
  }
  const writeIndent2 = stringifierWriteIndent(writer, indent.value);
  if (writeIndent2 instanceof ThrownInstallErrorError) return writeIndent2;
  try {
    writer.writeAll(letters('"workspaces": {\n'));
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromErrorError(e.error));
  }
  const writerIncIndent = stringifierIncIndent(writer, indent);
  if (writerIncIndent instanceof ThrownInstallErrorError) return writerIncIndent;
  const workspaceDeps = stringifierWriteWorkspaceDeps(
    writer,
    new ToRef<u32>(indent),
    0,
    [0n],
    pkgNames,
    pkgNameHashes,
    pkgBins,
    pkgDepLists,
    buf,
    externStrings,
    depsBuf,
    unresolvedNames,
    lockfile.workspaceVersions,
    optionalPeersBuf,
  );
  if (workspaceDeps instanceof ThrownInstallErrorError) return workspaceDeps;
  const end = pkgs.len >>> 0;
  const workspaceSortBuf = pinned(new Vec<u32>());
  for (let item = 0; item < end; item++) {
    if (pkgResolutions[item].tag !== TAG_Workspace) continue;
    workspaceSortBuf.push(item);
  }
  sortIndices(workspaceSortBuf.all(), (l, r) => {
    const lRes = pkgResolutions[l];
    const rRes = pkgResolutions[r];
    return stringOrder(lRes.workspace(), rRes.workspace(), buf, buf);
  });
  for (const workspacePkgId of workspaceSortBuf.all()) {
    const res = pkgResolutions[workspacePkgId];
    try {
      writer.writeAll(letters("\n"));
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromErrorError(e.error));
    }
    const writerWriteIndent = stringifierWriteIndent(writer, indent.value);
    if (writerWriteIndent instanceof ThrownInstallErrorError) return writerWriteIndent;
    const workspaceDeps = stringifierWriteWorkspaceDeps(
      writer,
      new ToRef<u32>(indent),
      workspacePkgId,
      res.workspace(),
      pkgNames,
      pkgNameHashes,
      pkgBins,
      pkgDepLists,
      buf,
      externStrings,
      depsBuf,
      unresolvedNames,
      lockfile.workspaceVersions,
      optionalPeersBuf,
    );
    if (workspaceDeps instanceof ThrownInstallErrorError) return workspaceDeps;
  }
  try {
    writer.writeByte(10);
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromErrorError(e.error));
  }
  const writerDecIndent = stringifierDecIndent(writer, indent);
  if (writerDecIndent instanceof ThrownInstallErrorError) return writerDecIndent;
  try {
    writer.writeAll(letters("},\n"));
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromErrorError(e.error));
  }
  // dependencies, relative path, depth
  const treeSortBuf = pinned(new Vec<[Lasting<u32[]>, Bytes, usize]>());
  // find trusted and patched dependencies. also overrides
  for (let node = pkgsIter.next(null); node !== null; node = pkgsIter.next(null)) {
    treeSortBuf.push([vecCopied<u32>(node.dependencies).all(), kept(node.relativePath), node.depth]);
    for (const depId of node.dependencies) {
      const pkgId = resolutionBuf[depId];
      if (pkgId === invalid_package_id) continue;
      const pkgName = pkgNames[pkgId];
      const pkgNameHash = pkgNameHashes[pkgId];
      const res = pkgResolutions[pkgId];
      const dep = depsBuf[depId];
      if (lockfile.patchedDependencies.count() > 0) {
        addAsUtf8(tempBuf, stringSlice(pkgName, buf));
        tempBuf.push(64);
        if (res.tag === TAG_Workspace) {
          const workspaceVersion = lockfile.workspaceVersions.get_2(pkgNameHash, ownHash3, ownEql2);
          if (workspaceVersion !== null) tempBuf.addText(formatted(f => workspaceVersion.fmt(buf).fmt(f)));
        } else {
          tempBuf.addText(formatted(f => res.fmt(buf, PathSep.Posix).fmt(f)));
        }
        const nameAndVersion = tempBuf.bytes();
        const nameAndVersionHash = builderStringHash(nameAndVersion);
        const patch = lockfile.patchedDependencies.get_2(nameAndVersionHash, ownHash3, ownEql2);
        if (patch !== null) foundPatchedDependencies.insert(nameAndVersionHash, [kept(nameAndVersion), patch.path]);
        tempBuf.length = 0;
      }
      // intentionally not checking default trusted dependencies
      const trustedDependencies = lockfile.trustedDependencies;
      if (trustedDependencies !== null) {
        const [name, nameHash] = res.trustedName<[SemverStringString, u64]>([dep.name, dep.nameHash], [pkgName, pkgNameHash]);
        const trustedName = trustedDependencies.getArrayIdentityContext(int(nameHash & 0xffffffffn));
        if (trustedName !== null) {
          if (isSame(trustedName, stringSlice(name, buf))) foundTrustedDependencies.insert(nameHash, name);
        }
      }
    }
  }
  pkgsIter.reset();
  sortSliceBy<[Lasting<u32[]>, Bytes, usize]>(treeSortBuf.all(), (l, r) => {
    const order = orderOf(l[2], r[2]);
    return order !== 0 ? order : stringImmutableOrder(l[1], r[1]);
  });
  if (foundTrustedDependencies.size > 0) {
    const writerWriteIndent = stringifierWriteIndent(writer, indent.value);
    if (writerWriteIndent instanceof ThrownInstallErrorError) return writerWriteIndent;
    try {
      writer.writeAll(letters('"trustedDependencies": [\n'));
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromErrorError(e.error));
    }
    indent.value = (indent.value + 1) >>> 0;
    const iterator = pinned(foundTrustedDependencies.values());
    for (let depName = iterator.next(); depName !== null; depName = iterator.next()) {
      const writerWriteIndent = stringifierWriteIndent(writer, indent.value);
      if (writerWriteIndent instanceof ThrownInstallErrorError) return writerWriteIndent;
      try {
        writer.writeFmt(`"${asUtf8(stringSlice(depName, buf))}",\n`);
      } catch (e) {
        if (!(e instanceof ThrownErrorError)) throw e;
        return new ThrownInstallErrorError(errorFromErrorError(e.error));
      }
    }
    const writerDecIndent = stringifierDecIndent(writer, indent);
    if (writerDecIndent instanceof ThrownInstallErrorError) return writerDecIndent;
    try {
      writer.writeAll(letters("],\n"));
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromErrorError(e.error));
    }
  } else {
    const trustedDependencies = lockfile.trustedDependencies;
    if (trustedDependencies !== null && trustedDependencies.count() === 0) {
      // A checkout without the workspace that declares `[]` must tell it from no list.
      const writerWriteIndent = stringifierWriteIndent(writer, indent.value);
      if (writerWriteIndent instanceof ThrownInstallErrorError) return writerWriteIndent;
      try {
        writer.writeAll(letters('"trustedDependencies": [],\n'));
      } catch (e) {
        if (!(e instanceof ThrownErrorError)) throw e;
        return new ThrownInstallErrorError(errorFromErrorError(e.error));
      }
    }
  }
  if (foundPatchedDependencies.size > 0) {
    const writerWriteIndent = stringifierWriteIndent(writer, indent.value);
    if (writerWriteIndent instanceof ThrownInstallErrorError) return writerWriteIndent;
    try {
      writer.writeAll(letters('"patchedDependencies": {\n'));
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromErrorError(e.error));
    }
    indent.value = (indent.value + 1) >>> 0;
    const iterator = pinned(foundPatchedDependencies.values());
    for (let value = iterator.next(); value !== null; value = iterator.next()) {
      const [nameAndVersion, patchPath] = value;
      const writerWriteIndent = stringifierWriteIndent(writer, indent.value);
      if (writerWriteIndent instanceof ThrownInstallErrorError) return writerWriteIndent;
      try {
        writer.writeFmt(
          `${displayed(formatJsonStringUtf8(nameAndVersion, jsonFormatterUTF8OptionsDefault()))}: ${displayed(stringFmtJson(patchPath, buf, jsonFormatterOptionsDefault()))},\n`,
        );
      } catch (e) {
        if (!(e instanceof ThrownErrorError)) throw e;
        return new ThrownInstallErrorError(errorFromErrorError(e.error));
      }
    }
    const writerDecIndent = stringifierDecIndent(writer, indent);
    if (writerDecIndent instanceof ThrownInstallErrorError) return writerDecIndent;
    try {
      writer.writeAll(letters("},\n"));
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromErrorError(e.error));
    }
  }
  if (!lockfile.overrides.isEmpty()) {
    lockfile.overrides.sort(lockfile.buffers.stringBytes.bytes());
    const writerWriteIndent = stringifierWriteIndent(writer, indent.value);
    if (writerWriteIndent instanceof ThrownInstallErrorError) return writerWriteIndent;
    try {
      writer.writeAll(letters('"overrides": {\n'));
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromErrorError(e.error));
    }
    indent.value = (indent.value + 1) >>> 0;
    if (!lockfile.overrides.hasScoped()) {
      const keyBuf = pinned(new Buf());
      for (const overrideDep of lockfile.overrides.map.getValues<Pinned<Dependency>, Vec<Pinned<Dependency>>, Pinned<Dependency>>()) {
        const overrideRule = stringifierWriteOverrideRule(
          writer,
          indent.value,
          keyBuf,
          stringSlice(overrideDep.name, buf),
          NOTHING,
          overrideDep.version.literal,
          buf,
        );
        if (overrideRule instanceof ThrownInstallErrorError) return overrideRule;
      }
    } else {
      const overrideRules = stringifierWriteOverrideRules(writer, indent.value, lockfile.overrides, buf);
      if (overrideRules instanceof ThrownInstallErrorError) return overrideRules;
    }
    const writerDecIndent = stringifierDecIndent(writer, indent);
    if (writerDecIndent instanceof ThrownInstallErrorError) return writerDecIndent;
    try {
      writer.writeAll(letters("},\n"));
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromErrorError(e.error));
    }
  }
  // this will sort the default map, and each
  // named catalog map
  if (lockfile.catalogs.hasAny()) lockfile.catalogs.sort(lockfile.buffers);
  if (lockfile.catalogs.default_.count() > 0) {
    const writerWriteIndent = stringifierWriteIndent(writer, indent.value);
    if (writerWriteIndent instanceof ThrownInstallErrorError) return writerWriteIndent;
    try {
      writer.writeAll(letters('"catalog": {\n'));
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromErrorError(e.error));
    }
    indent.value = (indent.value + 1) >>> 0;
    const catalog = stringifierWriteCatalog(writer, indent.value, lockfile.catalogs.default_, buf);
    if (catalog instanceof ThrownInstallErrorError) return catalog;
    const writerDecIndent = stringifierDecIndent(writer, indent);
    if (writerDecIndent instanceof ThrownInstallErrorError) return writerDecIndent;
    try {
      writer.writeAll(letters("},\n"));
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromErrorError(e.error));
    }
  }
  if (lockfile.catalogs.groups.count() > 0) {
    const writerWriteIndent = stringifierWriteIndent(writer, indent.value);
    if (writerWriteIndent instanceof ThrownInstallErrorError) return writerWriteIndent;
    try {
      writer.writeAll(letters('"catalogs": {\n'));
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromErrorError(e.error));
    }
    indent.value = (indent.value + 1) >>> 0;
    const all = lockfile.catalogs.groups.keys.all();
    const arrayHashMaps = lockfile.catalogs.groups.values.all();
    const count = Math.min(all.length, arrayHashMaps.length);
    for (let i = 0; i < count; i++) {
      const catalogName = all[i];
      const catalogDeps = arrayHashMaps[i];
      const writerWriteIndent = stringifierWriteIndent(writer, indent.value);
      if (writerWriteIndent instanceof ThrownInstallErrorError) return writerWriteIndent;
      try {
        writer.writeFmt(`${displayed(stringFmtJson(catalogName, buf, jsonFormatterOptionsDefault()))}: {\n`);
      } catch (e) {
        if (!(e instanceof ThrownErrorError)) throw e;
        return new ThrownInstallErrorError(errorFromErrorError(e.error));
      }
      indent.value = (indent.value + 1) >>> 0;
      const catalog = stringifierWriteCatalog(writer, indent.value, catalogDeps, buf);
      if (catalog instanceof ThrownInstallErrorError) return catalog;
      const writerDecIndent = stringifierDecIndent(writer, indent);
      if (writerDecIndent instanceof ThrownInstallErrorError) return writerDecIndent;
      try {
        writer.writeAll(letters("},\n"));
      } catch (e) {
        if (!(e instanceof ThrownErrorError)) throw e;
        return new ThrownInstallErrorError(errorFromErrorError(e.error));
      }
    }
    const writerDecIndent = stringifierDecIndent(writer, indent);
    if (writerDecIndent instanceof ThrownInstallErrorError) return writerDecIndent;
    try {
      writer.writeAll(letters("},\n"));
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromErrorError(e.error));
    }
  }
  const extensionLines =
    lockfile.packageExtensions.applied.length === 0 ? pinned(new Vec<Pinned<Buf>>()) : pinned(lockfile.packageExtensionLines());
  if (extensionLines.length !== 0) {
    const writerWriteIndent = stringifierWriteIndent(writer, indent.value);
    if (writerWriteIndent instanceof ThrownInstallErrorError) return writerWriteIndent;
    try {
      writer.writeAll(letters('"packageExtensions": {\n'));
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromErrorError(e.error));
    }
    indent.value = (indent.value + 1) >>> 0;
    for (const line of extensionLines.all()) {
      const writerWriteIndent = stringifierWriteIndent(writer, indent.value);
      if (writerWriteIndent instanceof ThrownInstallErrorError) return writerWriteIndent;
      try {
        writer.writeAll(line.bytes());
      } catch (e) {
        if (!(e instanceof ThrownErrorError)) throw e;
        return new ThrownInstallErrorError(errorFromErrorError(e.error));
      }
    }
    const writerDecIndent = stringifierDecIndent(writer, indent);
    if (writerDecIndent instanceof ThrownInstallErrorError) return writerDecIndent;
    try {
      writer.writeAll(letters("},\n"));
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromErrorError(e.error));
    }
  }
  const treeDepsSortBuf = pinned(new Vec<u32>());
  const pkgDepsSortBuf = pinned(new Vec<u32>());
  const pkgKeyBuf = pinned(new Buf());
  const writeIndent3 = stringifierWriteIndent(writer, indent.value);
  if (writeIndent3 instanceof ThrownInstallErrorError) return writeIndent3;
  try {
    writer.writeAll(letters('"packages": {'));
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromErrorError(e.error));
  }
  let first: boolean = true;
  for (const item of treeSortBuf.all()) {
    const [dependencies, relativePath, depth] = item;
    treeDepsSortBuf.length = 0;
    treeDepsSortBuf.add(dependencies);
    sortByName(treeDepsSortBuf.all(), depsBuf, buf);
    for (const depId of treeDepsSortBuf.all()) {
      const pkgId = resolutionBuf[depId];
      if (pkgId === invalid_package_id) continue;
      const res = pkgResolutions[pkgId];
      if (!tagBelongsInLockfile(res.tag)) continue;
      if (first) {
        first = false;
        try {
          writer.writeByte(10);
        } catch (e) {
          if (!(e instanceof ThrownErrorError)) throw e;
          return new ThrownInstallErrorError(errorFromErrorError(e.error));
        }
        const writerIncIndent = stringifierIncIndent(writer, indent);
        if (writerIncIndent instanceof ThrownInstallErrorError) return writerIncIndent;
      } else {
        try {
          writer.writeAll(letters(",\n\n"));
        } catch (e) {
          if (!(e instanceof ThrownErrorError)) throw e;
          return new ThrownInstallErrorError(errorFromErrorError(e.error));
        }
        const writerWriteIndent = stringifierWriteIndent(writer, indent.value);
        if (writerWriteIndent instanceof ThrownInstallErrorError) return writerWriteIndent;
      }
      // relative_path is empty string for root resolutions
      try {
        writer.writeByte(ch('"'));
      } catch (e) {
        if (!(e instanceof ThrownErrorError)) throw e;
        return new ThrownInstallErrorError(errorFromErrorError(e.error));
      }
      try {
        writer.writeFmt(displayed(formatJsonStringUtf8(relativePath, false)));
      } catch (e) {
        if (!(e instanceof ThrownErrorError)) throw e;
        return new ThrownInstallErrorError(errorFromErrorError(e.error));
      }
      if (depth !== 0) {
        try {
          writer.writeByte(ch("/"));
        } catch (e) {
          if (!(e instanceof ThrownErrorError)) throw e;
          return new ThrownInstallErrorError(errorFromErrorError(e.error));
        }
      }
      const dep = depsBuf[depId];
      const depName = stringSlice(dep.name, buf);
      pkgKeyBuf.length = 0;
      if (pkgMap.map.inner.len() > 0) {
        pkgKeyBuf.add(relativePath);
        if (depth !== 0) pkgKeyBuf.push(ch("/"));
        pkgKeyBuf.add(depName);
      }
      const pkgKey = pkgKeyBuf.bytes();
      try {
        writer.writeFmt(`${displayed(formatJsonStringUtf8(depName, false))}": `);
      } catch (e) {
        if (!(e instanceof ThrownErrorError)) throw e;
        return new ThrownInstallErrorError(errorFromErrorError(e.error));
      }
      const pkgName = pkgNames[pkgId];
      const pkgMeta = pkgMetas[pkgId];
      const pkgBin = pkgBins[pkgId];
      const pkgDepsList = pkgDepLists[pkgId];
      pkgDepsSortBuf.length = 0;
      const from = pkgDepsList.off;
      const end = pkgDepsList.end();
      for (let item = from; item < end; item++) pkgDepsSortBuf.push(item);
      // there might be duplicate names due to dependency behaviors,
      // but we print behaviors in different groups so it won't affect
      // the result
      sortByName(pkgDepsSortBuf.all(), depsBuf, buf);
      if (res.tag === TAG_Root) {
        try {
          writer.writeFmt(`["${displayed(stringFmtJson(pkgName, buf, false))}@root:", `);
        } catch (e) {
          if (!(e instanceof ThrownErrorError)) throw e;
          return new ThrownInstallErrorError(errorFromErrorError(e.error));
        }
        try {
          writer.writeByte(ch("{"));
        } catch (e) {
          if (!(e instanceof ThrownErrorError)) throw e;
          return new ThrownInstallErrorError(errorFromErrorError(e.error));
        }
        if (pkgBin.tag !== Tag.None) {
          try {
            writer.writeAll((pkgBin.tag as Tag) === Tag.Dir ? letters(' "binDir": ') : letters(' "bin": '));
          } catch (e) {
            if (!(e instanceof ThrownErrorError)) throw e;
            return new ThrownInstallErrorError(errorFromErrorError(e.error));
          }
          // TODO(dylan-conway) move this to "workspaces" object
          const x = pkgBin.toJson(
            null,
            buf,
            externStrings,
            AsFmt.new(writer),
            (a, b) => {
              const ref = new Ref<u32>(aimed<u32>(b));
              const indentFmt = writeIndentFmt(a, ref);
              aim<u32>(b, ref.value);
              return indentFmt;
            },
            ToJsonStyle.SingleLine,
          );
          if (x === null) return new ThrownInstallErrorError(fromError());
          try {
            writer.writeAll(letters(" }]"));
          } catch (e) {
            if (!(e instanceof ThrownErrorError)) throw e;
            return new ThrownInstallErrorError(errorFromErrorError(e.error));
          }
        } else {
          try {
            writer.writeAll(letters("}]"));
          } catch (e) {
            if (!(e instanceof ThrownErrorError)) throw e;
            return new ThrownInstallErrorError(errorFromErrorError(e.error));
          }
        }
      } else if (res.tag === TAG_Folder || res.tag === TAG_Symlink) {
        const tag = res.tag;
        let prefix: string;
        let path: [u64];
        if (tag === TAG_Folder) {
          prefix = "file:";
          path = res.folder();
        } else {
          prefix = "link:";
          path = res.symlink();
        }
        try {
          writer.writeFmt(`["${displayed(stringFmtJson(pkgName, buf, false))}@${prefix}${displayed(stringFmtJson(path, buf, false))}", `);
        } catch (e) {
          if (!(e instanceof ThrownErrorError)) throw e;
          return new ThrownInstallErrorError(errorFromErrorError(e.error));
        }
        // INFO = { prod/dev/optional/peer dependencies, os, cpu, libc, hasInstallScript, bin, binDir }
        // first index is resolution for each type of package
        // npm         -> [ "name@version", registry (TODO: remove if default), INFO, integrity]
        // symlink     -> [ "name@link:path", INFO ]
        // folder      -> [ "name@file:path", INFO ]
        // workspace   -> [ "name@workspace:path" ] // workspace is only path
        // tarball     -> [ "name@tarball", INFO ]
        // root        -> [ "name@root:", { bin, binDir } ]
        // git         -> [ "name@git+repo", INFO, .bun-tag string (TODO: remove this) ]
        // github      -> [ "name@github:user/repo", INFO, .bun-tag string (TODO: remove this) ]
        const packageInfoObject = stringifierWritePackageInfoObject(
          writer,
          dep.behavior,
          depsBuf,
          unresolvedNames,
          pkgDepsSortBuf.all(),
          pkgMeta,
          pkgBin,
          buf,
          optionalPeersBuf,
          externStrings,
          pkgMap,
          pkgKey,
          pathBuf.buf,
        );
        if (packageInfoObject instanceof ThrownInstallErrorError) return packageInfoObject;
        try {
          writer.writeByte(ch("]"));
        } catch (e) {
          if (!(e instanceof ThrownErrorError)) throw e;
          return new ThrownInstallErrorError(errorFromErrorError(e.error));
        }
      } else if (res.tag === TAG_LocalTarball || res.tag === TAG_RemoteTarball) {
        const tag = res.tag;
        const tarball = tag === TAG_LocalTarball ? res.localTarball() : res.remoteTarball();
        try {
          writer.writeFmt(`["${displayed(stringFmtJson(pkgName, buf, false))}@${displayed(stringFmtJson(tarball, buf, false))}", `);
        } catch (e) {
          if (!(e instanceof ThrownErrorError)) throw e;
          return new ThrownInstallErrorError(errorFromErrorError(e.error));
        }
        const packageInfoObject = stringifierWritePackageInfoObject(
          writer,
          dep.behavior,
          depsBuf,
          unresolvedNames,
          pkgDepsSortBuf.all(),
          pkgMeta,
          pkgBin,
          buf,
          optionalPeersBuf,
          externStrings,
          pkgMap,
          pkgKey,
          pathBuf.buf,
        );
        if (packageInfoObject instanceof ThrownInstallErrorError) return packageInfoObject;
        if (tagIsSupported(pkgMeta.integrity.tag)) {
          try {
            writer.writeFmt(`, "${displayed(pkgMeta.integrity)}"]`);
          } catch (e) {
            if (!(e instanceof ThrownErrorError)) throw e;
            return new ThrownInstallErrorError(errorFromErrorError(e.error));
          }
        } else {
          try {
            writer.writeByte(ch("]"));
          } catch (e) {
            if (!(e instanceof ThrownErrorError)) throw e;
            return new ThrownInstallErrorError(errorFromErrorError(e.error));
          }
        }
      } else if (res.tag === TAG_Npm) {
        // we don't read the root package version into the binary lockfile
        try {
          writer.writeFmt(`["${displayed(stringFmtJson(pkgName, buf, false))}@${formatted(f => res.npm().version.fmt(buf).fmt(f))}", `);
        } catch (e) {
          if (!(e instanceof ThrownErrorError)) throw e;
          return new ThrownInstallErrorError(errorFromErrorError(e.error));
        }
        // only write the registry if it's not the default. empty string means default registry
        const url = res.npm().url;
        const urlSlice = stringSlice(url, buf);
        try {
          writer.writeFmt(
            `"${displayed(formatJsonStringUtf8(urlIsUnderRegistry(urlSlice, bytesNear(DEFAULT_URL)) ? NOTHING : urlSlice, false))}", `,
          );
        } catch (e) {
          if (!(e instanceof ThrownErrorError)) throw e;
          return new ThrownInstallErrorError(errorFromErrorError(e.error));
        }
        const packageInfoObject = stringifierWritePackageInfoObject(
          writer,
          dep.behavior,
          depsBuf,
          unresolvedNames,
          pkgDepsSortBuf.all(),
          pkgMeta,
          pkgBin,
          buf,
          optionalPeersBuf,
          externStrings,
          pkgMap,
          pkgKey,
          pathBuf.buf,
        );
        if (packageInfoObject instanceof ThrownInstallErrorError) return packageInfoObject;
        try {
          writer.writeFmt(`, "${displayed(pkgMeta.integrity)}"]`);
        } catch (e) {
          if (!(e instanceof ThrownErrorError)) throw e;
          return new ThrownInstallErrorError(errorFromErrorError(e.error));
        }
      } else if (res.tag === TAG_Workspace) {
        try {
          writer.writeFmt(
            `["${displayed(stringFmtJson(pkgName, buf, false))}@workspace:${displayed(stringFmtJson(res.workspace(), buf, false))}"]`,
          );
        } catch (e) {
          if (!(e instanceof ThrownErrorError)) throw e;
          return new ThrownInstallErrorError(errorFromErrorError(e.error));
        }
      } else if (res.tag === TAG_Git || res.tag === TAG_Github) {
        const tag = res.tag;
        // inline .git, .github
        const repo = res.repository();
        const prefix = tag === TAG_Git ? "git+" : "github:";
        tempBuf.addText(displayed(repositoryFmt(repo, prefix, buf)));
        try {
          writer.writeFmt(
            `["${displayed(stringFmtJson(pkgName, buf, false))}@${displayed(formatJsonStringUtf8(tempBuf.bytes(), false))}", `,
          );
        } catch (e) {
          if (!(e instanceof ThrownErrorError)) throw e;
          return new ThrownInstallErrorError(errorFromErrorError(e.error));
        }
        tempBuf.length = 0;
        const packageInfoObject = stringifierWritePackageInfoObject(
          writer,
          dep.behavior,
          depsBuf,
          unresolvedNames,
          pkgDepsSortBuf.all(),
          pkgMeta,
          pkgBin,
          buf,
          optionalPeersBuf,
          externStrings,
          pkgMap,
          pkgKey,
          pathBuf.buf,
        );
        if (packageInfoObject instanceof ThrownInstallErrorError) return packageInfoObject;
        try {
          writer.writeFmt(`, ${displayed(stringFmtJson(repo.resolved, buf, jsonFormatterOptionsDefault()))}`);
        } catch (e) {
          if (!(e instanceof ThrownErrorError)) throw e;
          return new ThrownInstallErrorError(errorFromErrorError(e.error));
        }
        if (tagIsSupported(pkgMeta.integrity.tag)) {
          try {
            writer.writeFmt(`, "${displayed(pkgMeta.integrity)}"]`);
          } catch (e) {
            if (!(e instanceof ThrownErrorError)) throw e;
            return new ThrownInstallErrorError(errorFromErrorError(e.error));
          }
        } else {
          try {
            writer.writeByte(ch("]"));
          } catch (e) {
            if (!(e instanceof ThrownErrorError)) throw e;
            return new ThrownInstallErrorError(errorFromErrorError(e.error));
          }
        }
      } else {
        unreachable();
      }
    }
  }
  if (!first) {
    try {
      writer.writeAll(letters(",\n"));
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromErrorError(e.error));
    }
    const writerDecIndent = stringifierDecIndent(writer, indent);
    if (writerDecIndent instanceof ThrownInstallErrorError) return writerDecIndent;
  }
  try {
    writer.writeAll(letters("}\n"));
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromErrorError(e.error));
  }
  const decIndent2 = stringifierDecIndent(writer, indent);
  if (decIndent2 instanceof ThrownInstallErrorError) return decIndent2;
  try {
    writer.writeAll(letters("}\n"));
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromErrorError(e.error));
  }
  return true;
}

function stringifierWriteCatalog(
  writer: Write,
  indent: u32,
  catalog: Pinned<ArrayHashMap<SemverStringString, Pinned<Dependency>>>,
  buf: Bytes,
): true | ThrownInstallErrorError {
  for (const dep of catalog.getValues<Pinned<Dependency>, Vec<Pinned<Dependency>>, Pinned<Dependency>>()) {
    const result = stringifierWriteIndent(writer, indent);
    if (result instanceof ThrownInstallErrorError) return result;
    try {
      writer.writeFmt(
        `${displayed(stringFmtJson(dep.name, buf, jsonFormatterOptionsDefault()))}: ${displayed(stringFmtJson(dep.version.literal, buf, jsonFormatterOptionsDefault()))},\n`,
      );
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromErrorError(e.error));
    }
  }
  return true;
}

/**
 * Writes a single line object. Contains dependencies, os, cpu, libc, and bin
 * { "devDependencies": { "one": "1.1.1", "two": "2.2.2" }, "os": "none" }
 */
function stringifierWritePackageInfoObject(
  writer: Write,
  depBehavior: Behavior,
  depsBuf: Lasting<Pinned<Dependency>[]>,
  unresolvedNames: (a: Lasting<u32[]>) => Pinned<Vec<SemverStringString>>,
  pkgDepIds: Lasting<u32[]>,
  meta: Pinned<Meta>,
  bin: Bin,
  buf: Bytes,
  optionalPeersBuf: Pinned<Vec<SemverStringString>>,
  externStrings: Lasting<ExternalString[]>,
  pkgMap: Pinned<PkgMap<true>>,
  pkgPath: Bytes,
  pathBuf: Bytes,
): true | ThrownInstallErrorError {
  try {
    writer.writeByte(ch("{"));
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromErrorError(e.error));
  }
  let any_: boolean = false;
  for (const [groupName, groupBehavior] of WRITE_WORKSPACE_DEPS_TABLE) {
    let first: boolean = true;
    for (const depId of pkgDepIds) {
      const dep = depsBuf[depId];
      if ((dep.behavior & groupBehavior) === 0) continue;
      if (behaviorIsOptionalPeer(dep.behavior)) {
        // only write to "peerDependencies"
        if (behaviorIsOptional(groupBehavior)) continue;
        optionalPeersBuf.push(dep.name);
      }
      if (first) {
        if (any_) {
          try {
            writer.writeByte(ch(","));
          } catch (e) {
            if (!(e instanceof ThrownErrorError)) throw e;
            return new ThrownInstallErrorError(errorFromErrorError(e.error));
          }
        }
        try {
          writer.writeAll(letters(' "'));
        } catch (e) {
          if (!(e instanceof ThrownErrorError)) throw e;
          return new ThrownInstallErrorError(errorFromErrorError(e.error));
        }
        try {
          writer.writeAll(bytesNear(groupName));
        } catch (e) {
          if (!(e instanceof ThrownErrorError)) throw e;
          return new ThrownInstallErrorError(errorFromErrorError(e.error));
        }
        try {
          writer.writeAll(letters('": { '));
        } catch (e) {
          if (!(e instanceof ThrownErrorError)) throw e;
          return new ThrownInstallErrorError(errorFromErrorError(e.error));
        }
        first = false;
        any_ = true;
      } else {
        try {
          writer.writeAll(letters(", "));
        } catch (e) {
          if (!(e instanceof ThrownErrorError)) throw e;
          return new ThrownInstallErrorError(errorFromErrorError(e.error));
        }
      }
      try {
        writer.writeFmt(
          `${displayed(formatJsonStringUtf8(stringSlice(dep.name, buf), jsonFormatterUTF8OptionsDefault()))}: ${displayed(formatJsonStringUtf8(stringSlice(dep.version.literal, buf), jsonFormatterUTF8OptionsDefault()))}`,
        );
      } catch (e) {
        if (!(e instanceof ThrownErrorError)) throw e;
        return new ThrownInstallErrorError(errorFromErrorError(e.error));
      }
      if (
        (dep.behavior & BEHAVIOR_PEER) === BEHAVIOR_PEER &&
        (dep.behavior & BEHAVIOR_OPTIONAL) !== BEHAVIOR_OPTIONAL &&
        pkgMap.map.inner.len() > 0
      ) {
        if (pkgMap.findResolution_2(pkgPath, dep, buf, pathBuf, null) instanceof ThrownResolveError) optionalPeersBuf.push(dep.name);
      }
    }
    if (!first) {
      try {
        writer.writeAll(letters(" }"));
      } catch (e) {
        if (!(e instanceof ThrownErrorError)) throw e;
        return new ThrownInstallErrorError(errorFromErrorError(e.error));
      }
    }
  }
  const unresolved = unresolvedNames(pkgDepIds);
  const all: Lasting<[string, Lasting<[u64][]>][]> = [
    ["optionalPeers", optionalPeersBuf.all()],
    ["unresolved", unresolved.all()],
  ];
  for (const [key, names] of all) {
    if (names.length === 0) continue;
    try {
      writer.writeFmt(`, "${key}": [`);
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromErrorError(e.error));
    }
    for (let i = 0; i < names.length; i++) {
      const name = names[i];
      try {
        writer.writeFmt(
          `${i !== 0 ? " " : ""}${displayed(formatJsonStringUtf8(stringSlice(name, buf), jsonFormatterUTF8OptionsDefault()))}${i !== names.length - 1 ? "," : ""}`,
        );
      } catch (e) {
        if (!(e instanceof ThrownErrorError)) throw e;
        return new ThrownInstallErrorError(errorFromErrorError(e.error));
      }
    }
    try {
      writer.writeByte(ch("]"));
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromErrorError(e.error));
    }
  }
  const writeKey = (writer: Write, key: Bytes): true | ThrownInstallErrorError => {
    const old = any_;
    any_ = true;
    if (old) {
      try {
        writer.writeByte(ch(","));
      } catch (e) {
        if (!(e instanceof ThrownErrorError)) throw e;
        return new ThrownInstallErrorError(errorFromErrorError(e.error));
      }
    }
    try {
      writer.writeAll(key);
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromErrorError(e.error));
    }
    return true;
  };
  if (behaviorIsBundled(depBehavior)) {
    const key = writeKey(writer, letters(' "bundled": true'));
    if (key instanceof ThrownInstallErrorError) return key;
  }
  if (meta.os !== OPERATING_SYSTEM_ALL) {
    const key = writeKey(writer, letters(' "os": '));
    if (key instanceof ThrownInstallErrorError) return key;
    const room = AsFmt.new(writer);
    const json = negatableToJson<OperatingSystem>(
      meta.os,
      new AsFmtAsWrite_2(room),
      operatingSystemNameMapKvs,
      operatingSystemNegatableEnumHas,
    );
    if (json === null) return new ThrownInstallErrorError(fromError());
  }
  if (meta.arch !== ARCHITECTURE_ALL) {
    const key = writeKey(writer, letters(' "cpu": '));
    if (key instanceof ThrownInstallErrorError) return key;
    const room = AsFmt.new(writer);
    const json = negatableToJson<Architecture>(meta.arch, new AsFmtAsWrite_2(room), architectureNameMapKvs, architectureNegatableEnumHas);
    if (json === null) return new ThrownInstallErrorError(fromError());
  }
  // Only a restriction to a single libc matters. It's written by name instead of
  // `Negatable`'s "!musl".
  const libc = libcSingleName(meta.libc);
  if (libc !== null) {
    const key = writeKey(writer, letters(' "libc": "'));
    if (key instanceof ThrownInstallErrorError) return key;
    try {
      writer.writeAll(libc);
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromErrorError(e.error));
    }
    try {
      writer.writeByte(ch('"'));
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromErrorError(e.error));
    }
  }
  if (meta.getHasInstallScript()) {
    const key = writeKey(writer, letters(' "hasInstallScript": true'));
    if (key instanceof ThrownInstallErrorError) return key;
  }
  if (bin.tag !== Tag.None) {
    const result = writeKey(writer, (bin.tag as Tag) === Tag.Dir ? letters(' "binDir": ') : letters(' "bin": '));
    if (result instanceof ThrownInstallErrorError) return result;
    const x = bin.toJson(
      null,
      buf,
      externStrings,
      AsFmt.new(writer),
      (a, b) => {
        const ref = new Ref<u32>(aimed<u32>(b));
        const indentFmt = writeIndentFmt(a, ref);
        aim<u32>(b, ref.value);
        return indentFmt;
      },
      ToJsonStyle.SingleLine,
    );
    if (x === null) return new ThrownInstallErrorError(fromError());
  }
  if (any_) {
    try {
      writer.writeAll(letters(" }"));
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromErrorError(e.error));
    }
  } else {
    try {
      writer.writeByte(ch("}"));
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromErrorError(e.error));
    }
  }
  optionalPeersBuf.length = 0;
  return true;
}

function stringifierWriteWorkspaceDeps(
  writer: Write,
  indent: Aim<u32>,
  pkgId: u32,
  res: SemverStringString,
  pkgNames: Lasting<SemverStringString[]>,
  pkgNameHashes: Lasting<u64[]>,
  pkgBins: Lasting<Bin[]>,
  pkgDeps: Lasting<ExternalSlice<Pinned<Dependency>>[]>,
  buf: Bytes,
  externStrings: Lasting<ExternalString[]>,
  depsBuf: Lasting<Pinned<Dependency>[]>,
  unresolvedNames: (a: Lasting<u32[]>) => Pinned<Vec<SemverStringString>>,
  workspaceVersions: Pinned<ArrayHashMap<u64, VersionType<u64>, ArrayIdentityContextU64>>,
  optionalPeersBuf: Pinned<Vec<SemverStringString>>,
): true | ThrownInstallErrorError {
  // `optionalPeersBuf` is cleared at the fn tail.
  // Error path (`?` on writer) aborts the whole save in the caller, so skipping the
  // clear on early-return cannot leak stale entries into a subsequent call.
  // any - have any properties been written
  let any_: boolean = false;
  // always print the workspace key even if it doesn't have dependencies because we
  // need a way to detect new/deleted workspaces
  if (pkgId === 0) {
    try {
      writer.writeAll(letters('"": {'));
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromErrorError(e.error));
    }
    const rootName = stringSlice(pkgNames[0], buf);
    if (rootName.length !== 0) {
      try {
        writer.writeByte(10);
      } catch (e) {
        if (!(e instanceof ThrownErrorError)) throw e;
        return new ThrownInstallErrorError(errorFromErrorError(e.error));
      }
      const ref = new Ref<u32>(aimed<u32>(indent));
      const result = stringifierIncIndent(writer, ref);
      aim<u32>(indent, ref.value);
      if (result instanceof ThrownInstallErrorError) return result;
      try {
        writer.writeFmt(`"name": ${displayed(formatJsonStringUtf8(rootName, jsonFormatterUTF8OptionsDefault()))}`);
      } catch (e) {
        if (!(e instanceof ThrownErrorError)) throw e;
        return new ThrownInstallErrorError(errorFromErrorError(e.error));
      }
      // TODO(dylan-conway) should we save version?
      any_ = true;
    }
  } else {
    try {
      writer.writeFmt(`${displayed(formatJsonStringUtf8(stringSlice(res, buf), jsonFormatterUTF8OptionsDefault()))}: {`);
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromErrorError(e.error));
    }
    try {
      writer.writeByte(10);
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromErrorError(e.error));
    }
    const ref = new Ref<u32>(aimed<u32>(indent));
    const result = stringifierIncIndent(writer, ref);
    aim<u32>(indent, ref.value);
    if (result instanceof ThrownInstallErrorError) return result;
    try {
      writer.writeFmt(`"name": ${displayed(formatJsonStringUtf8(stringSlice(pkgNames[pkgId], buf), jsonFormatterUTF8OptionsDefault()))}`);
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromErrorError(e.error));
    }
    const version = workspaceVersions.get_2(pkgNameHashes[pkgId], ownHash3, ownEql2);
    if (version !== null) {
      try {
        writer.writeAll(letters(",\n"));
      } catch (e) {
        if (!(e instanceof ThrownErrorError)) throw e;
        return new ThrownInstallErrorError(errorFromErrorError(e.error));
      }
      const writerWriteIndent = stringifierWriteIndent(writer, aimed<u32>(indent));
      if (writerWriteIndent instanceof ThrownInstallErrorError) return writerWriteIndent;
      try {
        writer.writeFmt(`"version": "${formatted(f => version.fmt(buf).fmt(f))}"`);
      } catch (e) {
        if (!(e instanceof ThrownErrorError)) throw e;
        return new ThrownInstallErrorError(errorFromErrorError(e.error));
      }
    }
    if (pkgBins[pkgId].tag !== Tag.None) {
      const bin = pkgBins[pkgId];
      try {
        writer.writeAll(letters(",\n"));
      } catch (e) {
        if (!(e instanceof ThrownErrorError)) throw e;
        return new ThrownInstallErrorError(errorFromErrorError(e.error));
      }
      const writerWriteIndent = stringifierWriteIndent(writer, aimed<u32>(indent));
      if (writerWriteIndent instanceof ThrownInstallErrorError) return writerWriteIndent;
      if (bin.tag === Tag.Dir) {
        try {
          writer.writeAll(letters('"binDir": '));
        } catch (e) {
          if (!(e instanceof ThrownErrorError)) throw e;
          return new ThrownInstallErrorError(errorFromErrorError(e.error));
        }
      } else {
        try {
          writer.writeAll(letters('"bin": '));
        } catch (e) {
          if (!(e instanceof ThrownErrorError)) throw e;
          return new ThrownInstallErrorError(errorFromErrorError(e.error));
        }
      }
      const x = bin.toJson(
        indent,
        buf,
        externStrings,
        AsFmt.new(writer),
        (a, b) => {
          const ref = new Ref<u32>(aimed<u32>(b));
          const indentFmt = writeIndentFmt(a, ref);
          aim<u32>(b, ref.value);
          return indentFmt;
        },
        ToJsonStyle.MultiLine,
      );
      if (x === null) return new ThrownInstallErrorError(fromError());
    }
    any_ = true;
  }
  // Re-sort by current name: a no-alias git/tarball dep sorts under its version
  // literal at parse time, and `assignResolution` renames it without a re-sort.
  const depsList = pkgDeps[pkgId];
  const from = depsList.off;
  const end = depsList.end();
  const depsSortBuf = pinned(new Vec<u32>());
  depsSortBuf.reserve(Math.max(end - from, 0));
  for (let item = from; item < end; item++) depsSortBuf.push(item);
  sortByName(depsSortBuf.all(), depsBuf, buf);
  for (const [groupName, groupBehavior] of WRITE_WORKSPACE_DEPS_TABLE) {
    let first: boolean = true;
    for (const depId of depsSortBuf.all()) {
      const dep = depsBuf[depId];
      if ((dep.behavior & groupBehavior) === 0) continue;
      if (behaviorIsOptionalPeer(dep.behavior)) {
        if (behaviorIsOptional(groupBehavior)) continue;
        optionalPeersBuf.push(dep.name);
      }
      if (first) {
        if (any_) {
          try {
            writer.writeByte(ch(","));
          } catch (e) {
            if (!(e instanceof ThrownErrorError)) throw e;
            return new ThrownInstallErrorError(errorFromErrorError(e.error));
          }
        }
        try {
          writer.writeByte(10);
        } catch (e) {
          if (!(e instanceof ThrownErrorError)) throw e;
          return new ThrownInstallErrorError(errorFromErrorError(e.error));
        }
        if (any_) {
          const result = stringifierWriteIndent(writer, aimed<u32>(indent));
          if (result instanceof ThrownInstallErrorError) return result;
        } else {
          const ref = new Ref<u32>(aimed<u32>(indent));
          const result = stringifierIncIndent(writer, ref);
          aim<u32>(indent, ref.value);
          if (result instanceof ThrownInstallErrorError) return result;
        }
        try {
          writer.writeAll(letters('"'));
        } catch (e) {
          if (!(e instanceof ThrownErrorError)) throw e;
          return new ThrownInstallErrorError(errorFromErrorError(e.error));
        }
        try {
          writer.writeAll(bytesNear(groupName));
        } catch (e) {
          if (!(e instanceof ThrownErrorError)) throw e;
          return new ThrownInstallErrorError(errorFromErrorError(e.error));
        }
        try {
          writer.writeAll(letters('": {\n'));
        } catch (e) {
          if (!(e instanceof ThrownErrorError)) throw e;
          return new ThrownInstallErrorError(errorFromErrorError(e.error));
        }
        const ref = new Ref<u32>(aimed<u32>(indent));
        const result = stringifierIncIndent(writer, ref);
        aim<u32>(indent, ref.value);
        if (result instanceof ThrownInstallErrorError) return result;
        any_ = true;
        first = false;
      } else {
        try {
          writer.writeAll(letters(",\n"));
        } catch (e) {
          if (!(e instanceof ThrownErrorError)) throw e;
          return new ThrownInstallErrorError(errorFromErrorError(e.error));
        }
        const result = stringifierWriteIndent(writer, aimed<u32>(indent));
        if (result instanceof ThrownInstallErrorError) return result;
      }
      const name = stringSlice(dep.name, buf);
      const version = stringSlice(dep.version.literal, buf);
      try {
        writer.writeFmt(
          `${displayed(formatJsonStringUtf8(name, jsonFormatterUTF8OptionsDefault()))}: ${displayed(formatJsonStringUtf8(version, jsonFormatterUTF8OptionsDefault()))}`,
        );
      } catch (e) {
        if (!(e instanceof ThrownErrorError)) throw e;
        return new ThrownInstallErrorError(errorFromErrorError(e.error));
      }
    }
    if (!first) {
      try {
        writer.writeAll(letters(",\n"));
      } catch (e) {
        if (!(e instanceof ThrownErrorError)) throw e;
        return new ThrownInstallErrorError(errorFromErrorError(e.error));
      }
      const ref = new Ref<u32>(aimed<u32>(indent));
      const result = stringifierDecIndent(writer, ref);
      aim<u32>(indent, ref.value);
      if (result instanceof ThrownInstallErrorError) return result;
      try {
        writer.writeAll(letters("}"));
      } catch (e) {
        if (!(e instanceof ThrownErrorError)) throw e;
        return new ThrownInstallErrorError(errorFromErrorError(e.error));
      }
    }
  }
  const unresolved = unresolvedNames(depsSortBuf.all());
  const all: Lasting<[string, Lasting<[u64][]>][]> = [
    ["optionalPeers", optionalPeersBuf.all()],
    ["unresolved", unresolved.all()],
  ];
  for (const [key, names] of all) {
    if (names.length === 0) continue;
    try {
      writer.writeAll(letters(",\n"));
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromErrorError(e.error));
    }
    const result = stringifierWriteIndent(writer, aimed<u32>(indent));
    if (result instanceof ThrownInstallErrorError) return result;
    try {
      writer.writeFmt(`"${key}": [\n`);
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromErrorError(e.error));
    }
    aim<u32>(indent, (aimed<u32>(indent) + 1) >>> 0);
    for (const name of names) {
      const writerWriteIndent = stringifierWriteIndent(writer, aimed<u32>(indent));
      if (writerWriteIndent instanceof ThrownInstallErrorError) return writerWriteIndent;
      try {
        writer.writeFmt(`${displayed(formatJsonStringUtf8(stringSlice(name, buf), jsonFormatterUTF8OptionsDefault()))},\n`);
      } catch (e) {
        if (!(e instanceof ThrownErrorError)) throw e;
        return new ThrownInstallErrorError(errorFromErrorError(e.error));
      }
    }
    const ref = new Ref<u32>(aimed<u32>(indent));
    const writerDecIndent = stringifierDecIndent(writer, ref);
    aim<u32>(indent, ref.value);
    if (writerDecIndent instanceof ThrownInstallErrorError) return writerDecIndent;
    try {
      writer.writeByte(ch("]"));
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromErrorError(e.error));
    }
  }
  if (any_) {
    try {
      writer.writeAll(letters(",\n"));
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromErrorError(e.error));
    }
    const ref = new Ref<u32>(aimed<u32>(indent));
    const result = stringifierDecIndent(writer, ref);
    aim<u32>(indent, ref.value);
    if (result instanceof ThrownInstallErrorError) return result;
  }
  try {
    writer.writeAll(letters("},"));
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromErrorError(e.error));
  }
  optionalPeersBuf.length = 0;
  return true;
}

/** `name` when `range` is empty, else `name@range` built in `keyBuf`. */
function stringifierOverrideSelectorKey(keyBuf: Pinned<Buf>, name: Bytes, range: Bytes): Bytes {
  "use inline";
  if (range.length === 0) return name;
  keyBuf.length = 0;
  keyBuf.add(name);
  keyBuf.push(ch("@"));
  keyBuf.add(range);
  return keyBuf.bytes();
}

function stringifierWriteOverrideRule(
  writer: Write,
  indent: u32,
  keyBuf: Pinned<Buf>,
  name: Bytes,
  range: Bytes,
  value: SemverStringString,
  buf: Bytes,
): true | ThrownInstallErrorError {
  const result = stringifierWriteIndent(writer, indent);
  if (result instanceof ThrownInstallErrorError) return result;
  try {
    writer.writeFmt(
      `${displayed(formatJsonStringUtf8(stringifierOverrideSelectorKey(keyBuf, name, range), jsonFormatterUTF8OptionsDefault()))}: ${displayed(stringFmtJson(value, buf, jsonFormatterOptionsDefault()))},\n`,
    );
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromErrorError(e.error));
  }
  return true;
}

/** Scoped rules live in selector-keyed objects; a flat rule folds into its name's unranged group as `"."`. */
function stringifierWriteOverrideRules(
  writer: Write,
  indent: u32,
  overrides: Pinned<OverrideMap>,
  buf: Bytes,
): true | ThrownInstallErrorError {
  const flat = overrides.map.getValues<Pinned<Dependency>, Vec<Pinned<Dependency>>, Pinned<Dependency>>();
  const scoped = overrides.scoped.all();
  const soloEnd = positionFrom(0, scoped.length, i => scoped[i].parent !== null) ?? scoped.length;
  const keyBuf = pinned(new Buf());
  let f: usize = 0;
  let s: usize = 0;
  let g: usize = soloEnd;
  while (f < flat.length || s < soloEnd || g < scoped.length) {
    const soloKey =
      s < soloEnd
        ? new GroupKey(scoped[s].dep.nameHash, stringSlice(scoped[s].dep.name, buf), stringSlice(scoped[s].targetRange.literal, buf))
        : null;
    let parentedKey: GroupKey | null;
    if (g < scoped.length) {
      const parent = scoped[g].parent!;
      parentedKey = new GroupKey(parent.nameHash, stringSlice(parent.name, buf), stringSlice(parent.version.literal, buf));
    } else {
      parentedKey = null;
    }
    let group: GroupKey | null;
    if (soloKey !== null && parentedKey !== null) group = orderKeys(parentedKey, soloKey) < 0 ? parentedKey : soloKey;
    else group = soloKey ?? parentedKey;
    if (f < flat.length) {
      const flatDep = flat[f];
      let flatFirst: boolean;
      if (group === null) {
        flatFirst = true;
      } else {
        const order2 = stringImmutableOrder(stringSlice(flatDep.name, buf), group.name);
        if (order2 < 0) flatFirst = true;
        else if (order2 === 0) flatFirst = group.literal.length !== 0;
        else flatFirst = false;
      }
      if (flatFirst) {
        const result = stringifierWriteOverrideRule(
          writer,
          indent,
          keyBuf,
          stringSlice(flatDep.name, buf),
          NOTHING,
          flatDep.version.literal,
          buf,
        );
        if (result instanceof ThrownInstallErrorError) return result;
        f++;
        continue;
      }
    }
    if (group === null) break;
    const result = stringifierWriteIndent(writer, indent);
    if (result instanceof ThrownInstallErrorError) return result;
    try {
      writer.writeFmt(
        `${displayed(formatJsonStringUtf8(stringifierOverrideSelectorKey(keyBuf, group.name, group.literal), jsonFormatterUTF8OptionsDefault()))}: {\n`,
      );
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromErrorError(e.error));
    }
    let dot: SemverStringString | null;
    if (group.literal.length === 0) {
      done2: {
        if (f < flat.length) {
          const flatDep = flat[f];
          if (flatDep.nameHash === group.nameHash) {
            f++;
            dot = flatDep.version.literal;
            break done2;
          }
        }
        dot = null;
      }
    } else {
      done2: {
        if (s < soloEnd) {
          const rule = scoped[s];
          if (rule.dep.nameHash === group.nameHash && isSame(stringSlice(rule.targetRange.literal, buf), group.literal)) {
            s++;
            dot = rule.dep.version.literal;
            break done2;
          }
        }
        dot = null;
      }
    }
    if (dot !== null) {
      const result = stringifierWriteIndent(writer, (indent + 1) >>> 0);
      if (result instanceof ThrownInstallErrorError) return result;
      try {
        writer.writeFmt(`".": ${displayed(stringFmtJson(dot, buf, jsonFormatterOptionsDefault()))},\n`);
      } catch (e) {
        if (!(e instanceof ThrownErrorError)) throw e;
        return new ThrownInstallErrorError(errorFromErrorError(e.error));
      }
    }
    for (;;) {
      if (g >= scoped.length) break;
      const rule = scoped[g];
      const parent = rule.parent;
      const inGroup =
        parent !== null && parent.nameHash === group.nameHash && isSame(stringSlice(parent.version.literal, buf), group.literal);
      if (!inGroup) break;
      const result = stringifierWriteOverrideRule(
        writer,
        (indent + 1) >>> 0,
        keyBuf,
        stringSlice(rule.dep.name, buf),
        stringSlice(rule.targetRange.literal, buf),
        rule.dep.version.literal,
        buf,
      );
      if (result instanceof ThrownInstallErrorError) return result;
      g++;
    }
    const writerWriteIndent = stringifierWriteIndent(writer, indent);
    if (writerWriteIndent instanceof ThrownInstallErrorError) return writerWriteIndent;
    try {
      writer.writeAll(letters("},\n"));
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromErrorError(e.error));
    }
  }
  return true;
}

class GroupKey implements Value {
  constructor(
    readonly nameHash: u64,
    readonly name: Bytes,
    readonly literal: Bytes,
  ) {}
}

function orderKeys(lhs: GroupKey, rhs: GroupKey): int {
  "use inline";
  const order = stringImmutableOrder(lhs.name, rhs.name);
  return order !== 0 ? order : stringImmutableOrder(lhs.literal, rhs.literal);
}

function stringifierWriteIndent(writer: Write, indent: u32): true | ThrownInstallErrorError {
  for (let i = 0; i < indent; i++) {
    try {
      writer.writeAll(letters("  "));
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromErrorError(e.error));
    }
  }
  return true;
}

function stringifierIncIndent(writer: Write, indent: Ref<u32>): true | ThrownInstallErrorError {
  "use inline";
  indent.value = (indent.value + 1) >>> 0;
  return stringifierWriteIndent(writer, indent.value);
}

function stringifierDecIndent(writer: Write, indent: Ref<u32>): true | ThrownInstallErrorError {
  "use inline";
  indent.value = (indent.value - 1) >>> 0;
  return stringifierWriteIndent(writer, indent.value);
}

export const enum ParseError {
  OutOfMemory,
  InvalidLockfileVersion,
  UnknownLockfileVersion,
  InvalidConfigVersion,
  InvalidPatchedDependencies,
  InvalidWorkspaceObject,
  InvalidPackagesObject,
  InvalidPackageKey,
  InvalidPackageInfo,
  InvalidSemver,
  InvalidPackagesTree,
  InvalidTrustedDependenciesSet,
  InvalidOverridesObject,
  InvalidCatalogObject,
  InvalidCatalogsObject,
  InvalidDependencyVersion,
  InvalidPackageResolution,
  UnexpectedResolution,
}

class PkgMap<T> implements Value {
  constructor(readonly map: Inline<Pinned<StringHashMap<T, Vec<T>, typeof OfBytes3>>>) {}

  static init<T>(): PkgMap<T> {
    return new PkgMap<T>(StringHashMap.default2(OfBytes3));
  }

  getOrPut(this: Pinned<PkgMap<u32>>, name: Bytes): GetOrPutResult<u32, Aim<u32>> {
    return this.map.getOrPutVec<u32, 0>(name, atomicU32Default);
  }

  put(this: Pinned<PkgMap<u32>>, name: Bytes, value: u32): void {
    this.map.putAssumeCapacity<typeof OfBytes3>(name, value);
  }

  putTrue(this: Pinned<PkgMap<true>>, name: Bytes, value: true): void {
    this.map.putAssumeCapacityTrue(name, true);
  }

  putBuf(this: Pinned<PkgMap<true>>, name: Pinned<Buf>, value: true): void {
    this.map.putAssumeCapacityTrue(name.bytes(), true);
  }

  get(this: Pinned<PkgMap<u32>>, name: Bytes): u32 | null {
    return this.map.inner.get(name);
  }

  contains(this: Pinned<PkgMap<T>>, path: Bytes): boolean {
    return this.map.inner.containsKeyBytes(path);
  }

  /**
   * With `bundledPkgs`, the walk stops one level above a bundled package, as the hoister's.
   *
   * Only `"bundled": true` entries bound the walk: a transitive dependency
   * of a bundled package also inherits the bundle's hoist root in
   * `Tree.rs`, but its lockfile path (`a/c`, no bundled marker) is
   * indistinguishable from an ordinary conflict-nested package whose hoist
   * root is the lockfile root.
   */
  findResolution(
    this: Pinned<PkgMap<u32>>,
    pkgPath: Bytes,
    dep: Pinned<Dependency>,
    stringBuf: Bytes,
    pathBuf: Bytes,
    bundledPkgs: Pinned<PkgMap<true>> | null,
  ): [u32, RowEvidence] | ThrownResolveError {
    const depName = stringSlice(dep.name, stringBuf);
    if (pkgPath.length + 1 + depName.length > pathBuf.length) return new ThrownResolveError(ResolveError.InvalidPackageKey);
    pathBuf.set(pkgPath);
    pathBuf[pkgPath.length] = ch("/");
    let offset: usize = pkgPath.length + 1;
    let atBundleRoot: boolean = false;
    let valid: boolean = true;
    while (valid) {
      pathBuf.set(depName, offset);
      const resPath = cut(pathBuf, 0, offset + depName.length);
      const entry = this.map.inner.get(resPath);
      if (entry !== null) {
        const evidence =
          offset === pkgPath.length + 1 ? RowEvidence.OwnEntry : offset === 0 ? RowEvidence.WalkedToRoot : RowEvidence.Walked;
        return [entry, evidence];
      }
      if (offset === 0 || atBundleRoot) return new ThrownResolveError(ResolveError.Unresolvable);
      if (bundledPkgs !== null) atBundleRoot = bundledPkgs.contains(cut(pathBuf, 0, offset - 1));
      const slash = immutableLastIndexOfChar(cut(pathBuf, 0, offset - 1), ch("/"));
      if (slash === null) {
        offset = 0;
        continue;
      }
      // might be a scoped package
      const at = immutableLastIndexOfChar(cut(pathBuf, 0, offset - 1), ch("@"));
      if (at === null) {
        offset = slash + 1;
        continue;
      }
      if (at > slash) {
        valid = false;
        continue;
      }
      const nextSlash = immutableLastIndexOfChar(cut(pathBuf, 0, slash), ch("/"));
      if (nextSlash === null) {
        if (at !== 0) return new ThrownResolveError(ResolveError.InvalidPackageKey);
        offset = 0;
        continue;
      }
      if (nextSlash > at) {
        // there's a scoped package but it exists farther up
        offset = slash + 1;
        continue;
      }
      if (nextSlash + 1 !== at) {
        valid = false;
        continue;
      }
      offset = at;
    }
    return new ThrownResolveError(ResolveError.InvalidPackageKey);
  }

  /**
   * With `bundledPkgs`, the walk stops one level above a bundled package, as the hoister's.
   *
   * Only `"bundled": true` entries bound the walk: a transitive dependency
   * of a bundled package also inherits the bundle's hoist root in
   * `Tree.rs`, but its lockfile path (`a/c`, no bundled marker) is
   * indistinguishable from an ordinary conflict-nested package whose hoist
   * root is the lockfile root.
   */
  findResolution_2(
    this: Pinned<PkgMap<T>>,
    pkgPath: Bytes,
    dep: Pinned<Dependency>,
    stringBuf: Bytes,
    pathBuf: Bytes,
    bundledPkgs: Pinned<PkgMap<T>> | null,
  ): [true, RowEvidence] | ThrownResolveError {
    const depName = stringSlice(dep.name, stringBuf);
    if (pkgPath.length + 1 + depName.length > pathBuf.length) return new ThrownResolveError(ResolveError.InvalidPackageKey);
    pathBuf.set(pkgPath);
    pathBuf[pkgPath.length] = ch("/");
    let offset: usize = pkgPath.length + 1;
    let atBundleRoot: boolean = false;
    let valid: boolean = true;
    while (valid) {
      pathBuf.set(depName, offset);
      const resPath = cut(pathBuf, 0, offset + depName.length);
      const entry = this.map.inner.get_5(resPath);
      if (entry !== null) {
        const evidence =
          offset === pkgPath.length + 1 ? RowEvidence.OwnEntry : offset === 0 ? RowEvidence.WalkedToRoot : RowEvidence.Walked;
        return [true, evidence];
      }
      if (offset === 0 || atBundleRoot) return new ThrownResolveError(ResolveError.Unresolvable);
      if (bundledPkgs !== null) atBundleRoot = bundledPkgs.contains(cut(pathBuf, 0, offset - 1));
      const slash = immutableLastIndexOfChar(cut(pathBuf, 0, offset - 1), ch("/"));
      if (slash === null) {
        offset = 0;
        continue;
      }
      // might be a scoped package
      const at = immutableLastIndexOfChar(cut(pathBuf, 0, offset - 1), ch("@"));
      if (at === null) {
        offset = slash + 1;
        continue;
      }
      if (at > slash) {
        valid = false;
        continue;
      }
      const nextSlash = immutableLastIndexOfChar(cut(pathBuf, 0, slash), ch("/"));
      if (nextSlash === null) {
        if (at !== 0) return new ThrownResolveError(ResolveError.InvalidPackageKey);
        offset = 0;
        continue;
      }
      if (nextSlash > at) {
        // there's a scoped package but it exists farther up
        offset = slash + 1;
        continue;
      }
      if (nextSlash + 1 !== at) {
        valid = false;
        continue;
      }
      offset = at;
    }
    return new ThrownResolveError(ResolveError.InvalidPackageKey);
  }
}

const enum ResolveError {
  InvalidPackageKey,
  Unresolvable,
}

function rowEvidenceCmp(self: RowEvidence, other: RowEvidence): int {
  return orderOf(self, other);
}

/**
 * A package that's printed at several paths binds its dependencies once per path. Equal or better
 * evidence wins.
 */
const enum RowEvidence {
  Unbound,
  /**
   * The walk found the root's own dependency. This says little about a peer, because the hoister
   * gives a peer the root's dependency no matter which package the peer resolves to.
   */
  RootDependency,
  /** The walk found the package at a path between this row and the root. */
  Walked,
  /** The root's copy, which may be this edge's own binding, placed there from this row. */
  WalkedToRoot,
  /**
   * The walk found a copy that is outside an optional peer's range. If the peer resolved to any
   * other package, that package would be printed in this row's own path.
   */
  Refused,
  /**
   * The copy that's printed under the package's own path. It's only there for the package's own
   * dependency.
   */
  OwnEntry,
  /**
   * The walk found nothing, so the optional peer is unresolved. A resolved one has a copy above
   * every path that its package is printed at.
   */
  Unprovided,
}

export function objectRows(expr: Expr): Lasting<PropertyJSON[]> {
  const data = expr.data;
  if (data.kind === DataKind.EObjectJSON) return storeRefGet2<ObjectJSON>(data.value).properties();
  return [];
}

function arrayItems(expr: Expr): Lasting<JsonValue[]> {
  const data = expr.data;
  if (data.kind === DataKind.EArrayJSON) return storeRefGet2<ArrayJSON>(data.value).items();
  return [];
}

function itemLoc(source: Pinned<Source>, keyLoc: Loc, index: usize): Loc {
  const arrayLoc = valueLocOf(source, keyLoc);
  return arrayItemLoc(cowDeref_U8s(source.contents), arrayLoc, index) ?? arrayLoc;
}

/** bun writes a hash it can check, or nothing. Anything else must not turn the check off. */
function parseIntegrity(
  integrityStr: Bytes,
  lockfileVersion: Version,
  log: Log,
  source: Pinned<Source>,
  keyLoc: Loc,
  index: usize,
): Pinned<Integrity> | ThrownLockParseError {
  const integrity = pinned(installIntegrityParse(integrityStr));
  if (integrityStr.length === 0 || tagIsSupported(integrity.tag)) return integrity.copy();
  const loc = itemLoc(source, keyLoc, index);
  const source2: Pinned<Source> | null = source;
  if (versionAtLeast(lockfileVersion, Version.V2)) {
    log.addError(source2, loc, letters("Unsupported or malformed integrity hash"));
    return new ThrownLockParseError(ParseError.InvalidPackageInfo);
  }
  log.addWarning(source2, loc, letters("Unsupported or malformed integrity hash; ignoring"));
  return Integrity.default();
}

function parseBin(info: Expr, lockfile: Lockfile): Bin | ThrownLockParseError {
  const bin = info.get(letters("bin"));
  if (bin !== null) {
    return Bin.parseAppend(
      bin,
      pinned(new SemverStringBuf(lockfile.buffers.stringBytes, lockfile.stringPool)),
      lockfile.buffers.externStrings,
    );
  }
  const binDir = info.get(letters("binDir"));
  if (binDir !== null) {
    return Bin.parseAppendFromDirectories(binDir, pinned(new SemverStringBuf(lockfile.buffers.stringBytes, lockfile.stringPool)));
  }
  return Bin.default();
}

function parseCatalog(
  catalog: Pinned<ArrayHashMap<SemverStringString, Pinned<Dependency>>>,
  rows: Lasting<PropertyJSON[]>,
  stringBuf: Pinned<SemverStringBuf>,
  log: Log,
  source: Pinned<Source>,
  invalid: ParseError,
): true | ThrownLockParseError {
  for (const row of rows) {
    const depNameStr = row.key;
    if (depNameStr.length === 0) {
      log.addError(source, row.keyLoc, letters("Expected a non-empty string"));
      return new ThrownLockParseError(invalid);
    }
    const depNameHash = builderStringHash(depNameStr);
    const depName = stringBuf.appendWithHash(depNameStr, depNameHash);
    const versionStr = jsonValueAsStr(row.value);
    if (versionStr === null) {
      log.addError(source, valueLocOf(source, row.keyLoc), letters("Expected a string"));
      return new ThrownLockParseError(invalid);
    }
    const version = stringBuf.append(versionStr);
    const versionSliced = stringSliced(version, stringBuf.bytes.bytes());
    const version2 = dependencyParse(depName, depNameHash, versionSliced.slice, versionSliced, log, null);
    if (version2 === null) {
      log.addError(source, valueLocOf(source, row.keyLoc), letters("Invalid catalog version"));
      return new ThrownLockParseError(invalid);
    }
    const entry = pinned(
      catalog.getOrPutAdapted(depName, new ArrayHashContext(stringBuf.bytes.bytes(), stringBuf.bytes.bytes()), Dependency.default),
    );
    if (entry.foundExisting) {
      log.addError(source, row.keyLoc, letters("Duplicate catalog entry"));
      return new ThrownLockParseError(invalid);
    }
    const to = entry.keyPtr;
    aim<[u64]>(to, depName);
    entry.valuePtr.become(new Dependency(depNameHash, depName, version2, internalBitFlagsDefault()));
  }
  return true;
}

export function parseIntoBinaryLockfile(
  lockfile: Lockfile,
  root: Expr,
  source: Pinned<Source>,
  log: Log,
  manager: PackageManager | null,
): true | ThrownLockParseError {
  initEmpty(lockfile);
  const lockfileVersionExpr = root.get(letters("lockfileVersion"));
  if (lockfileVersionExpr === null) {
    log.addError(source, root.loc, letters("Missing lockfile version"));
    return new ThrownLockParseError(ParseError.InvalidLockfileVersion);
  }
  const data = lockfileVersionExpr.data;
  let lockfileVersionNum: u32;
  done: {
    if (data.kind === DataKind.ENumber) {
      const num = data.value;
      if (num >= 0 && num <= (0xffffffff as number) && numberFract(+num) === 0) {
        lockfileVersionNum = u32OfFloat(num);
        break done;
      }
    }
    log.addError(source, valueLocOf(source, lockfileVersionExpr.loc), letters("Invalid lockfile version"));
    return new ThrownLockParseError(ParseError.InvalidLockfileVersion);
  }
  const lockfileVersion = versionFromInt(lockfileVersionNum);
  if (lockfileVersion === null) {
    const loc = valueLocOf(source, lockfileVersionExpr.loc);
    const range = new Range(loc, 0);
    const all: Lasting<Data[]> = [rangeData(null, RANGE_NONE, letters("Run 'bun upgrade' to update to the latest version of Bun"))];
    log.addRangeErrorFmtWithNotes(
      source,
      range,
      all,
      `Unsupported lockfile version ${lockfileVersionNum}. This lockfile was likely created by a newer version of Bun. (This is Bun v${package_json_version}, which supports lockfile versions up to ${VERSION_CURRENT}.)`,
    );
    return new ThrownLockParseError(ParseError.UnknownLockfileVersion);
  }
  lockfile.textLockfileVersion = lockfileVersion;
  // configVersion is not required
  const configVersionExpr = root.get(letters("configVersion"));
  if (configVersionExpr !== null) {
    const v = configVersionFromExpr(configVersionExpr);
    if (v === null) {
      log.addError(source, valueLocOf(source, configVersionExpr.loc), letters('Invalid "configVersion". Expected a number'));
      return new ThrownLockParseError(ParseError.InvalidConfigVersion);
    }
    lockfile.savedConfigVersion = v;
  }
  const trustedDependenciesExpr = root.get(letters("trustedDependencies"));
  if (trustedDependenciesExpr !== null) {
    const trustedDependencies = pinned(
      ArrayHashMap.default2<u32, Bytes, ArrayIdentityContext, typeof ArrayIdentityContext>(ArrayIdentityContext),
    );
    if (!trustedDependenciesExpr.isArray()) {
      log.addError(source, valueLocOf(source, trustedDependenciesExpr.loc), letters("Expected an array"));
      return new ThrownLockParseError(ParseError.InvalidTrustedDependenciesSet);
    }
    const all = arrayItems(trustedDependenciesExpr);
    for (let i = 0; i < all.length; i++) {
      const dep = all[i];
      const nameStr = jsonValueAsStr(dep);
      if (nameStr === null) {
        log.addError(source, itemLoc(source, trustedDependenciesExpr.loc, i), letters("Expected a string"));
        return new ThrownLockParseError(ParseError.InvalidTrustedDependenciesSet);
      }
      const name = kept(nameStr);
      const nameHash = int(builderStringHash(name) & 0xffffffffn);
      trustedDependencies.insertU32(nameHash, name, ownHash3, ownEql2);
    }
    lockfile.trustedDependencies = trustedDependencies;
  }
  const patchedDependenciesExpr = root.get(letters("patchedDependencies"));
  if (patchedDependenciesExpr !== null) {
    if (!patchedDependenciesExpr.isObject()) {
      log.addError(source, valueLocOf(source, patchedDependenciesExpr.loc), letters("Expected an object"));
      return new ThrownLockParseError(ParseError.InvalidPatchedDependencies);
    }
    for (const item of objectRows(patchedDependenciesExpr)) {
      const pathStr = jsonValueAsStr(item.value);
      if (pathStr === null) {
        log.addError(source, valueLocOf(source, item.keyLoc), letters("Expected a string"));
        return new ThrownLockParseError(ParseError.InvalidPatchedDependencies);
      }
      const keyHash = builderStringHash(item.key);
      const path = new SemverStringBuf(lockfile.buffers.stringBytes, lockfile.stringPool).append(pathStr);
      lockfile.patchedDependencies.insert(keyHash, new PatchedDep(path, true, 0n), ownHash3, ownEql2);
    }
  }
  const packageExtensionsExpr = root.get(letters("packageExtensions"));
  if (packageExtensionsExpr !== null) lockfile.packageExtensions.parseApplied(packageExtensionsExpr);
  const overridesExpr = root.get(letters("overrides"));
  if (overridesExpr !== null) {
    if (!overridesExpr.isObject()) {
      log.addError(source, valueLocOf(source, overridesExpr.loc), letters("Expected an object"));
      return new ThrownLockParseError(ParseError.InvalidOverridesObject);
    }
    for (const item of objectRows(overridesExpr)) {
      const nameStr = item.key;
      if (nameStr.length === 0) {
        log.addError(source, item.keyLoc, letters("Expected a non-empty string"));
        return new ThrownLockParseError(ParseError.InvalidOverridesObject);
      }
      const versionStr = jsonValueAsStr(item.value);
      if (versionStr !== null) {
        const room = pinned(new SemverStringBuf(lockfile.buffers.stringBytes, lockfile.stringPool));
        const putLockfileRule = lockfile.overrides.putLockfileRule(null, new PackageSelector(nameStr, NOTHING), versionStr, room, log);
        if (putLockfileRule instanceof ThrownInstallErrorError) return new ThrownLockParseError(ParseError.OutOfMemory);
        if (!putLockfileRule) {
          log.addError(source, valueLocOf(source, item.keyLoc), letters("Invalid override version"));
          return new ThrownLockParseError(ParseError.InvalidOverridesObject);
        }

        // this workspace package is already in the package map, because
        // it was added as a workspaceOnly package earlier
        // The dependencies of the root and of this workspace were already resolved above.
        continue;
      }
      const groupObj = jsonValueAsObject(item.value);
      if (groupObj === null) {
        log.addError(source, valueLocOf(source, item.keyLoc), letters("Expected a string or an object"));
        return new ThrownLockParseError(ParseError.InvalidOverridesObject);
      }
      const parent = parsePackageSegment(nameStr);
      if (!!(parent instanceof ThrownOverrideSelectorSelectorError)) {
        log.addError(source, item.keyLoc, letters("Invalid override key"));
        return new ThrownLockParseError(ParseError.InvalidOverridesObject);
      }
      for (const item of groupObj.properties()) {
        const childKey = item.key;
        const versionStr = jsonValueAsStr(item.value);
        if (versionStr === null) {
          log.addError(source, valueLocOf(source, item.keyLoc), letters("Expected a string"));
          return new ThrownLockParseError(ParseError.InvalidOverridesObject);
        }
        const groupSelector: PackageSelector = new PackageSelector(parent.name, parent.range);
        let ruleParent: PackageSelector | null;
        let ruleTarget: PackageSelector;
        if (isText(childKey, ".")) {
          ruleParent = null;
          ruleTarget = groupSelector;
        } else {
          const packageSegment = parsePackageSegment(childKey);
          if (!!(packageSegment instanceof ThrownOverrideSelectorSelectorError)) {
            log.addError(source, item.keyLoc, letters("Invalid override key"));
            return new ThrownLockParseError(ParseError.InvalidOverridesObject);
          }
          ruleParent = groupSelector;
          ruleTarget = packageSegment;
        }
        const room = pinned(new SemverStringBuf(lockfile.buffers.stringBytes, lockfile.stringPool));
        const putLockfileRule = lockfile.overrides.putLockfileRule(ruleParent, ruleTarget, versionStr, room, log);
        if (putLockfileRule instanceof ThrownInstallErrorError) return new ThrownLockParseError(ParseError.OutOfMemory);
        if (!putLockfileRule) {
          log.addError(source, valueLocOf(source, item.keyLoc), letters("Invalid override version"));
          return new ThrownLockParseError(ParseError.InvalidOverridesObject);
        }
      }
    }
  }
  const catalogExpr = root.get(letters("catalog"));
  if (catalogExpr !== null) {
    if (!catalogExpr.isObject()) {
      log.addError(source, valueLocOf(source, catalogExpr.loc), letters("Expected an object"));
      return new ThrownLockParseError(ParseError.InvalidCatalogObject);
    }
    const rows = objectRows(catalogExpr);
    const room = pinned(new SemverStringBuf(lockfile.buffers.stringBytes, lockfile.stringPool));
    const catalog = parseCatalog(lockfile.catalogs.default_, rows, room, log, source, ParseError.InvalidCatalogObject);
    if (catalog instanceof ThrownLockParseError) return catalog;
  }
  const catalogsExpr = root.get(letters("catalogs"));
  if (catalogsExpr !== null) {
    if (!catalogsExpr.isObject()) {
      log.addError(source, valueLocOf(source, catalogsExpr.loc), letters("Expected an object"));
      return new ThrownLockParseError(ParseError.InvalidCatalogsObject);
    }
    for (const item of objectRows(catalogsExpr)) {
      const catalogNameStr = item.key;
      if (catalogNameStr.length === 0) {
        log.addError(source, item.keyLoc, letters("Expected a non-empty string"));
        return new ThrownLockParseError(ParseError.InvalidCatalogsObject);
      }
      const catalogObj = jsonValueAsObject(item.value);
      if (catalogObj === null) {
        log.addError(source, valueLocOf(source, item.keyLoc), letters("Expected an object"));
        return new ThrownLockParseError(ParseError.InvalidCatalogsObject);
      }
      const catalogName = new SemverStringBuf(lockfile.buffers.stringBytes, lockfile.stringPool).append(catalogNameStr);
      const group = lockfile.catalogs.getOrPutGroup(lockfile.buffers.stringBytes.bytes(), catalogName);
      const rows = catalogObj.properties();
      const room = pinned(new SemverStringBuf(lockfile.buffers.stringBytes, lockfile.stringPool));
      const catalog = parseCatalog(group, rows, room, log, source, ParseError.InvalidCatalogsObject);
      if (catalog instanceof ThrownLockParseError) return catalog;
    }
  }
  const workspacesObj = root.getObject(letters("workspaces"));
  if (workspacesObj === null) {
    log.addError(source, root.loc, letters("Missing a workspaces object property"));
    return new ThrownLockParseError(ParseError.InvalidWorkspaceObject);
  }
  let maybeRootPkg: Expr | null = null;
  // The (last) row of each name, in the order of `workspacePaths`.
  const memberRows = pinned(new Vec<Pinned<PropertyJSON>>());
  for (const item of objectRows(workspacesObj)) {
    if (jsonValueAsObject(item.value) === null) {
      log.addError(source, valueLocOf(source, item.keyLoc), letters("Expected an object"));
      return new ThrownLockParseError(ParseError.InvalidWorkspaceObject);
    }
    const value = Expr.fromJsonValue(item.value, item.keyLoc);
    const path = item.key;
    if (path.length === 0) {
      if (maybeRootPkg !== null) {
        log.addError(source, item.keyLoc, letters("Duplicate root package"));
        return new ThrownLockParseError(ParseError.InvalidWorkspaceObject);
      }
      maybeRootPkg = value;
      continue;
    }
    const nameExpr = value.get(letters("name"));
    if (nameExpr === null) {
      log.addError(source, valueLocOf(source, item.keyLoc), letters("Expected a string name property"));
      return new ThrownLockParseError(ParseError.InvalidWorkspaceObject);
    }
    const nameHash = nameExpr.asStringHashUtf8(builderStringHash);
    if (nameHash === null) {
      log.addError(source, valueLocOf(source, nameExpr.loc), letters("Expected a string name property"));
      return new ThrownLockParseError(ParseError.InvalidWorkspaceObject);
    }
    const room = pinned(new SemverStringBuf(lockfile.buffers.stringBytes, lockfile.stringPool));
    const listedBefore = lockfile.workspacePaths.insert(nameHash, room.append(path), ownHash3, ownEql2);
    const index = listedBefore !== null ? lockfile.workspacePaths.getIndex_2(nameHash, ownHash3, ownEql2) : null;
    if (index !== null) memberRows.room[index] = item;
    else memberRows.push(item);
    // versions are optional
    const versionExpr = value.get(letters("version"));
    if (versionExpr !== null) {
      if (!versionExpr.isString()) {
        log.addError(source, valueLocOf(source, versionExpr.loc), letters("Expected a string version property"));
        return new ThrownLockParseError(ParseError.InvalidWorkspaceObject);
      }
      const versionStr = new SemverStringBuf(lockfile.buffers.stringBytes, lockfile.stringPool).append(versionExpr.asUtf8StringLiteral()!);
      const parsed = pinned(versionTypeParse(stringSliced(versionStr, lockfile.buffers.stringBytes.bytes())));
      if (!parsed.valid) {
        log.addError(source, valueLocOf(source, versionExpr.loc), letters("Invalid semver version"));
        return new ThrownLockParseError(ParseError.InvalidSemver);
      }
      lockfile.workspaceVersions.insert(nameHash, parsed.version.min(), ownHash3, ownEql2);
    }
  }
  const optionalPeersBuf = pinned(HashMap.default2<u64, true, AutoHashContext, typeof OfAutoHashContext22>(OfAutoHashContext22));
  const unresolvedRows = pinned(new Vec<u32>());
  const bundledPkgs = pinned(PkgMap.init<true>());
  if (maybeRootPkg === null) {
    log.addError(source, valueLocOf(source, workspacesObj.loc), letters("Expected root package"));
    return new ThrownLockParseError(ParseError.InvalidWorkspaceObject);
  }
  // `Expr.get` returns by value and `asUtf8StringLiteral` borrows
  // from it, so keep the expr alive for the rest of the block instead
  // of letting it drop at the end of the `if let` arm.
  const nameExpr = maybeRootPkg.get(letters("name"));
  let maybeName: Bytes | null;
  if (nameExpr !== null) {
    const s = nameExpr.asUtf8StringLiteral();
    if (s !== null) {
      maybeName = s;
    } else {
      log.addError(source, valueLocOf(source, nameExpr.loc), letters("Expected a string"));
      return new ThrownLockParseError(ParseError.InvalidWorkspaceObject);
    }
  } else {
    maybeName = null;
  }
  const result = parseAppendDependencies(
    lockfile,
    maybeRootPkg,
    log,
    source,
    optionalPeersBuf,
    unresolvedRows,
    null,
    memberRows.all(),
    true,
  );
  if (result instanceof ThrownLockParseError) return result;
  const [off, len] = result;
  const rootPkg = pinned(Package.default());
  if (maybeName !== null) {
    const nameHash = builderStringHash(maybeName);
    rootPkg.name = new SemverStringBuf(lockfile.buffers.stringBytes, lockfile.stringPool).appendWithHash(maybeName, nameHash);
    rootPkg.nameHash = nameHash;
  }
  rootPkg.dependencies = ExternalSlice.new(off, len);
  rootPkg.resolutions = ExternalSlice.new(off, len);
  rootPkg.meta.id = 0;
  rootPkg.meta.origin = Origin.Local;
  // Set before the packages are read, so that a `<name>@root:` entry is recognized as this
  // package and not as a second one.
  rootPkg.resolution.become(ResolutionType.init({ kind: TaggedValueKind.Root }));
  const rootNameHash = rootPkg.nameHash;
  lockfile.packages.name.push(rootPkg.name);
  lockfile.packages.nameHash.push(rootPkg.nameHash);
  lockfile.packages.resolution.push(rootPkg.resolution.copy());
  lockfile.packages.dependencies.push(rootPkg.dependencies);
  lockfile.packages.resolutions.push(rootPkg.resolutions);
  lockfile.packages.meta.push(rootPkg.meta.copy());
  lockfile.packages.bin.push(rootPkg.bin);
  lockfile.packages.scripts.push(rootPkg.scripts);
  lockfile.packages.len++;
  lockfile.getOrPutId(0, rootNameHash);
  const pkgMap = pinned(PkgMap.init<u32>());
  const workspacePkgsOff = 1;
  let workspacePkgsLen: u32 = 0;
  if (lockfileVersion !== Version.V0) {
    // these are the `workspaceOnly` packages
    for (const row of memberRows.all()) {
      const obj = Expr.fromJsonValue(row.value, row.keyLoc);
      const resolution = pinned(
        ResolutionType.init({
          kind: TaggedValueKind.Workspace,
          value: new SemverStringBuf(lockfile.buffers.stringBytes, lockfile.stringPool).append(row.key),
        }),
      );
      const pkg = pinned(
        new Package<u64>(
          /* name */ [0n],
          /* nameHash */ 0n,
          resolution.moved(),
          /* dependencies */ ExternalSlice.default2(),
          /* resolutions */ ExternalSlice.default2(),
          Meta.init(),
          Bin.default(),
          Scripts.default(),
        ),
      );
      const nameExpr = obj.get(letters("name"))!;
      const name = nameExpr.asUtf8StringLiteral()!;
      const nameHash = builderStringHash(name);
      pkg.name = new SemverStringBuf(lockfile.buffers.stringBytes, lockfile.stringPool).appendWithHash(name, nameHash);
      pkg.nameHash = nameHash;
      const appendDependencies = parseAppendDependencies(lockfile, obj, log, source, optionalPeersBuf, unresolvedRows, null, null, true);
      if (appendDependencies instanceof ThrownLockParseError) return appendDependencies;
      const [off2, len] = appendDependencies;
      pkg.dependencies = ExternalSlice.new(off2, len);
      pkg.resolutions = ExternalSlice.new(off2, len);
      const bin = parseBin(obj, lockfile);
      if (bin instanceof ThrownLockParseError) return bin;
      pkg.bin = bin;
      // there should be no duplicates
      const pkgId = lockfile.appendPackageDedupe(pkg);
      pkgMap.put(name, pkgId);
      workspacePkgsLen = (workspacePkgsLen + 1) >>> 0;
    }
  }
  // A missing "packages" object is parsed like an empty one.
  const pkgsExpr = root.get(letters("packages"));
  if (pkgsExpr !== null) {
    if (!pkgsExpr.isObject()) {
      log.addError(source, valueLocOf(source, pkgsExpr.loc), letters("Expected an object"));
      return new ThrownLockParseError(ParseError.InvalidPackagesObject);
    }
  }
  const pkgRows: Lasting<PropertyJSON[]> = pkgsExpr !== null ? objectRows(pkgsExpr) : [];
  // find the bundle roots.
  //
  // Resolving bundled dependencies:
  // bun.lock marks package keys with { bundled: true } if they originate
  // from a bundled dependency. Transitive dependencies of bundled dependencies
  // will not have a bundled property, and `bun install` expects them to not
  // have bundled behavior set. In order to resolve these dependencies correctly,
  // first loop through each key here and add the key to a map if it's bundled.
  // Then when parsing the dependencies, lookup the package key + dep name from
  // the bundled map, and mark the dependency bundled if it exists. This works
  // because package's direct bundled dependencies can only exist at the top
  // level of it's node_modules.
  for (const pkgRow of pkgRows) {
    const pkgPath = pkgRow.key;
    const pkgInfo = jsonValueAsArray(pkgRow.value);
    if (pkgInfo === null) {
      log.addError(source, valueLocOf(source, pkgRow.keyLoc), letters("Expected an array"));
      return new ThrownLockParseError(ParseError.InvalidPackageInfo);
    }
    // Index 2 for an npm resolution (after the registry string), index 1 otherwise.
    const items = pkgInfo.items();
    let found: ObjectJSON | null = null;
    for (const item of items) {
      const objectJSON = jsonValueAsObject(item);
      if (objectJSON !== null) {
        found = objectJSON;
        break;
      }
    }
    const maybeInfoObj = found;
    if (maybeInfoObj === null) continue;
    const maybeInfoObjLetters = maybeInfoObj.get(letters("bundled"));
    if (!(maybeInfoObjLetters !== null && maybeInfoObjLetters.kind === JsonValueKind.Boolean)) continue;
    const bundled = maybeInfoObjLetters.value;
    if (!bundled) continue;
    bundledPkgs.putTrue(pkgPath, true);
  }
  outer: for (const pkgRow of pkgRows) {
    const { keyLoc, key: pkgPath } = pkgRow;
    const pkgInfo = jsonValueAsArray(pkgRow.value)!.items();
    let i: usize = 0;
    if (pkgInfo.length === 0) {
      log.addError(source, valueLocOf(source, keyLoc), letters("Missing package info"));
      return new ThrownLockParseError(ParseError.InvalidPackageInfo);
    }
    const resInfo = pkgInfo[i];
    const resInfoIdx = i;
    i++;
    const resInfoStr = jsonValueAsStr(resInfo);
    if (resInfoStr === null) {
      log.addError(source, itemLoc(source, keyLoc, resInfoIdx), letters("Expected a string"));
      return new ThrownLockParseError(ParseError.InvalidPackageResolution);
    }
    let bytes: [Bytes, Bytes];
    if (hasPrefix(resInfoStr, letters("@root:"))) {
      bytes = [NOTHING, cut(resInfoStr, 1)];
    } else {
      const result = caught(() => splitNameAndVersion(resInfoStr), ThrownSplitNameError);
      if (!(result instanceof ThrownSplitNameError)) {
        bytes = result;
      } else {
        log.addError(source, itemLoc(source, keyLoc, resInfoIdx), letters("Invalid package resolution"));
        return new ThrownLockParseError(ParseError.InvalidPackageResolution);
      }
    }
    const [nameStr, resStr] = bytes;
    if (nameStr.length !== 0 && !isSafeInstallFolderName(nameStr)) {
      log.addError(source, itemLoc(source, keyLoc, resInfoIdx), letters("invalid package name"));
      return new ThrownLockParseError(ParseError.InvalidPackageResolution);
    }
    const nameHash = builderStringHash(nameStr);
    const name = new SemverStringBuf(lockfile.buffers.stringBytes, lockfile.stringPool).append(nameStr);
    const res = caught(
      (): Pinned<ResolutionType<u64>> =>
        ResolutionType.fromTextLockfile(resStr, pinned(new SemverStringBuf(lockfile.buffers.stringBytes, lockfile.stringPool))),
      ThrownFromTextLockfileError,
    );
    if (res instanceof ThrownFromTextLockfileError) {
      if (res instanceof ThrownFromTextLockfileError && res.error === FromTextLockfileError.OutOfMemory)
        return new ThrownLockParseError(ParseError.OutOfMemory);
      log.addErrorFmt(
        source,
        itemLoc(source, keyLoc, resInfoIdx),
        `Unexpected resolution: ${formatted(f => escapeControlCharsFmt_RedactedBStr(forTerminal<Bytes>(resStr), f))}`,
      );
      return new ThrownLockParseError(ParseError.UnexpectedResolution);
    }
    let npmUrlNeedsIntegrity: boolean = false;
    if (res.tag === TAG_Npm) {
      if (i >= pkgInfo.length) {
        log.addError(source, valueLocOf(source, keyLoc), letters("Missing npm registry"));
        return new ThrownLockParseError(ParseError.InvalidPackageInfo);
      }
      const registryExpr = pkgInfo[i];
      const registryIdx = i;
      i++;
      const registryStr = jsonValueAsStr(registryExpr);
      if (registryStr === null) {
        log.addError(source, itemLoc(source, keyLoc, registryIdx), letters("Expected a string"));
        return new ThrownLockParseError(ParseError.InvalidPackageInfo);
      }
      // Use scope-specific registry if available, otherwise fall back to default
      const configuredRegistry = manager !== null ? scopeForPackageName(manager, nameStr).url.href : bytesNear(DEFAULT_URL);
      if (registryStr.length === 0) {
        const url = buildUrl(
          configuredRegistry,
          stringSlice(name, lockfile.buffers.stringBytes.bytes()),
          res.npm().version,
          lockfile.buffers.stringBytes.bytes(),
        );
        const next = new SemverStringBuf(lockfile.buffers.stringBytes, lockfile.stringPool).append(url);
        res.value.npm = res.value.npm.withUrl(next);
      } else {
        npmUrlNeedsIntegrity =
          !urlIsUnderRegistry(registryStr, configuredRegistry) && !urlIsUnderRegistry(registryStr, bytesNear(DEFAULT_URL));
        const next = new SemverStringBuf(lockfile.buffers.stringBytes, lockfile.stringPool).append(registryStr);
        res.value.npm = res.value.npm.withUrl(next);
      }
    }
    if (lockfileVersion !== Version.V0) {
      if (res.tag === TAG_Workspace) {
        const entry = pkgMap.getOrPut(pkgPath);
        if (entry.foundExisting) continue;
        const pkgs = lockfile.packages;
        const pkgResolutions = multiArrayListItemsResolution(pkgs);
        const stringBuf = lockfile.buffers.stringBytes.bytes();
        // new entry, a matching workspace MUST exist
        const end = (workspacePkgsOff + workspacePkgsLen) >>> 0;
        for (let workspacePkgId = workspacePkgsOff; workspacePkgId < end; workspacePkgId++) {
          if (res.eql(pkgResolutions[workspacePkgId], stringBuf, stringBuf)) {
            // found the workspace this key belongs to. for example both `pkg1` and `another-pkg1` should map
            // to the same package id:
            //
            // "workspaces": {
            //   "": {},
            //   "packages/pkg1": {
            //     "name": "pkg1",
            //   },
            // },
            // "overrides": {
            //   "some-pkg": "workspace:packages/pkg1",
            // },
            // "packages": {
            //   "pkg1": "workspace:packages/pkg1",
            //   "another-pkg1": "workspaces:packages/pkg1",
            // },
            aim<u32>(entry.valuePtr, workspacePkgId);
            continue outer;
          }
        }
        const loc = itemLoc(source, keyLoc, resInfoIdx);
        log.addErrorFmt(
          source,
          loc,
          `Unknown workspace: '${formatted(f => escapeControlCharsFmt_BStr(stringSlice(res.workspace(), stringBuf), f))}'`,
        );
        return new ThrownLockParseError(ParseError.InvalidPackageInfo);
      }
    }
    const pkg = pinned(Package.default());
    // dependencies, os, cpu, libc
    if (
      res.tag === TAG_Npm ||
      res.tag === TAG_Folder ||
      res.tag === TAG_Git ||
      res.tag === TAG_Github ||
      res.tag === TAG_LocalTarball ||
      res.tag === TAG_RemoteTarball ||
      res.tag === TAG_Symlink ||
      res.tag === TAG_Workspace
    ) {
      if (!(res.tag === TAG_Workspace && lockfileVersion !== Version.V0)) {
        if (i >= pkgInfo.length) {
          log.addError(source, valueLocOf(source, keyLoc), letters("Missing dependencies object"));
          return new ThrownLockParseError(ParseError.InvalidPackageInfo);
        }
        const depsIdx = i;
        i++;
        const depsOsCpuLibcBinBundleObj = jsonValueAsObject(pkgInfo[depsIdx]);
        if (depsOsCpuLibcBinBundleObj === null) {
          log.addError(source, itemLoc(source, keyLoc, depsIdx), letters("Expected an object"));
          return new ThrownLockParseError(ParseError.InvalidPackageInfo);
        }
        const depsExpr = Expr.fromJsonValue(pkgInfo[depsIdx], keyLoc);
        const appendDependencies = parseAppendDependencies(
          lockfile,
          depsExpr,
          log,
          source,
          optionalPeersBuf,
          unresolvedRows,
          [pkgPath, bundledPkgs],
          null,
          res.tag === TAG_Workspace,
        );
        if (appendDependencies instanceof ThrownLockParseError) return appendDependencies;
        const [off2, len] = appendDependencies;
        pkg.dependencies = ExternalSlice.new(off2, len);
        pkg.resolutions = ExternalSlice.new(off2, len);
        const bin = parseBin(depsExpr, lockfile);
        if (bin instanceof ThrownLockParseError) return bin;
        pkg.bin = bin;
        if (res.tag !== TAG_Workspace) {
          const os = depsOsCpuLibcBinBundleObj.get(letters("os"));
          if (os !== null) pkg.meta.os = negatableFromJsonValue<typeof OfU163, 510>(os, OfU163);
          const arch = depsOsCpuLibcBinBundleObj.get(letters("cpu"));
          if (arch !== null) pkg.meta.arch = negatableFromJsonValue<typeof OfU162, 4094>(arch, OfU162);
          const libc = depsOsCpuLibcBinBundleObj.get(letters("libc"));
          if (libc !== null) pkg.meta.libc = negatableFromJsonValue_ResolverHooksLibc(libc);
          const letters2 = depsOsCpuLibcBinBundleObj.get(letters("hasInstallScript"));
          if (letters2 !== null && letters2.kind === JsonValueKind.Boolean) {
            const hasInstallScript = letters2.value;
            pkg.meta.setHasInstallScript(hasInstallScript);
          }
        }
      }
    } else if (res.tag === TAG_Root) {
      if (i >= pkgInfo.length) {
        log.addError(source, valueLocOf(source, keyLoc), letters("Missing package binaries object"));
        return new ThrownLockParseError(ParseError.InvalidPackageInfo);
      }
      const binObjIdx = i;
      i++;
      if (jsonValueAsObject(pkgInfo[binObjIdx]) === null) {
        log.addError(source, itemLoc(source, keyLoc, binObjIdx), letters("Expected an object"));
        return new ThrownLockParseError(ParseError.InvalidPackageInfo);
      }
      const binObj = Expr.fromJsonValue(pkgInfo[binObjIdx], keyLoc);
      const bin = parseBin(binObj, lockfile);
      if (bin instanceof ThrownLockParseError) return bin;
      pkg.bin = bin;
    }
    // integrity
    if (res.tag === TAG_Npm) {
      if (i >= pkgInfo.length) {
        log.addError(source, valueLocOf(source, keyLoc), letters("Missing integrity"));
        return new ThrownLockParseError(ParseError.InvalidPackageInfo);
      }
      const integrityStr = jsonValueAsStr(pkgInfo[i]);
      if (integrityStr === null) {
        log.addError(source, itemLoc(source, keyLoc, i), letters("Expected a string"));
        return new ThrownLockParseError(ParseError.InvalidPackageInfo);
      }
      const integrity = parseIntegrity(integrityStr, lockfileVersion, log, source, keyLoc, i);
      if (integrity instanceof ThrownLockParseError) return integrity;
      pkg.meta.integrity.become(integrity);
      // Fail closed: otherwise a tampered lockfile could redirect
      // the tarball URL off-registry and install arbitrary content
      // under a trusted package name with verification disabled.
      //
      // Only enforced for v2+. Older lockfiles predate this check
      // and may legitimately omit integrity for an off-registry
      // tarball; rejecting them would break existing installs.
      if (versionAtLeast(lockfileVersion, Version.V2) && npmUrlNeedsIntegrity && !tagIsSupported(pkg.meta.integrity.tag)) {
        log.addError(source, itemLoc(source, keyLoc, i), MISSING_INTEGRITY_HASH);
        return new ThrownLockParseError(ParseError.InvalidPackageInfo);
      }
    } else if (res.tag === TAG_Git || res.tag === TAG_Github) {
      const tag = res.tag;
      // .bun-tag
      if (i >= pkgInfo.length) {
        log.addError(source, valueLocOf(source, keyLoc), letters("Missing git dependency tag"));
        return new ThrownLockParseError(ParseError.InvalidPackageInfo);
      }
      const bunTagIdx = i;
      i++;
      const bunTagStr = jsonValueAsStr(pkgInfo[bunTagIdx]);
      if (bunTagStr === null) {
        log.addError(source, itemLoc(source, keyLoc, bunTagIdx), letters("Expected a string"));
        return new ThrownLockParseError(ParseError.InvalidPackageInfo);
      }
      // Reject an unsafe `.bun-tag`. For `git`, `Repository.checkout`
      // re-validates with the same guard before building any cache
      // path or invoking `git`, so this parse-time check is gated to
      // v2+ — older git lockfiles keep loading without reopening the
      // checkout hole. For `github` there is no such re-validation
      // (the tarball-download path feeds the tag straight into the
      // cache folder name), so the check must stay unconditional to
      // keep the path-traversal guard intact at every version.
      const enforceSafeTag = tag === TAG_Github || versionAtLeast(lockfileVersion, Version.V2);
      const tooLong = bunTagStr.length > MAX_RESOLVED_TAG_LEN;
      if (tooLong || (enforceSafeTag && !isSafeResolvedTag(bunTagStr))) {
        log.addError(source, itemLoc(source, keyLoc, bunTagIdx), letters("Invalid git dependency tag"));
        return new ThrownLockParseError(ParseError.InvalidPackageInfo);
      }
      const resolved = new SemverStringBuf(lockfile.buffers.stringBytes, lockfile.stringPool).append(bunTagStr);
      if (tag === TAG_Git) res.value.github = res.value.github.withResolved(resolved);
      else res.value.github = res.value.github.withResolved(resolved);
    }
    // Optional, because older lockfiles don't have one for tarball and git dependencies.
    if (res.tag === TAG_LocalTarball || res.tag === TAG_RemoteTarball || res.tag === TAG_Git || res.tag === TAG_Github) {
      const integrityStr = i < pkgInfo.length ? jsonValueAsStr(pkgInfo[i]) : null;
      if (integrityStr !== null) {
        const integrity = parseIntegrity(integrityStr, lockfileVersion, log, source, keyLoc, i);
        if (integrity instanceof ThrownLockParseError) return integrity;
        pkg.meta.integrity.become(integrity);
      }
    }
    pkg.name = name;
    pkg.nameHash = nameHash;
    pkg.resolution.become(res);
    const pkgId = lockfile.appendPackageDedupe(pkg);
    // The root's `bin` is recorded nowhere else.
    if (pkgId === 0 && res.tag === TAG_Root) {
      const next = pkg.bin;
      multiArrayListItemsBinMut(lockfile.packages)[0] = next;
    }
    const entry = pkgMap.getOrPut(pkgPath);
    // Each workspace was registered under its name above. A root dependency of the same
    // name replaces it at that key, unless that dependency is a folder.
    if (entry.foundExisting) {
      let holds = res.tag !== TAG_Folder;
      if (holds) {
        const aimed2 = aimed<u32>(entry.valuePtr);
        holds = aimed2 >= workspacePkgsOff && aimed2 < (workspacePkgsOff + workspacePkgsLen) >>> 0;
      }
      if (!(
        holds &&
        isSame(
          stringSlice(multiArrayListItemsName(lockfile.packages)[aimed<u32>(entry.valuePtr)], lockfile.buffers.stringBytes.bytes()),
          pkgPath,
        )
      )) {
        log.addError(source, keyLoc, letters("Duplicate package path"));
        return new ThrownLockParseError(ParseError.InvalidPackageKey);
      }
    }
    aim<u32>(entry.valuePtr, pkgId);
  }
  lockfile.buffers.resolutions.become(vecOf(filled(lockfile.buffers.dependencies.length, invalid_package_id)));
  const pkgs = lockfile.packages;
  const pkgDeps = multiArrayListItemsDependencies(pkgs);
  const pkgNames = multiArrayListItemsName(pkgs);
  const pkgNameHashes = multiArrayListItemsNameHash(pkgs);
  const pkgResolutions = multiArrayListItemsResolution(pkgs);
  const to = (workspacePkgsOff + workspacePkgsLen) >>> 0;
  // Populated by `appendPackageDedupe` while the packages object was
  // parsed above; used to bind peer edges by version rather than by
  // tree path (see `resolvePeerDepVersionBased`).
  const { packageIndex, overrides, catalogs } = lockfile;
  // Disjoint-field split of `lockfile.buffers` so each loop body can hold
  // `&dependencies[i]` and `&mut resolutions[i]` together with a shared
  // `stringBytes` view.
  const buffers = lockfile.buffers;
  const stringBuf = buffers.stringBytes.bytes();
  const dependencies = buffers.dependencies.all();
  const resolutions = buffers.resolutions.all();
  const linkWorkspacePackages = manager === null || manager.options.linkWorkspacePackages;
  const { workspacePaths, workspaceVersions } = lockfile;
  // Hoisting binds the peers again once every other dependency is resolved.
  // first the root dependencies are resolved
  const from = pkgDeps[0].off;
  const end = pkgDeps[0].end();
  for (let depId = from; depId < end; depId++) {
    const dep = dependencies[depId];
    const named = pkgMap.get(stringSlice(dep.name, stringBuf));
    // The key with a workspace's name can belong to a root dependency of the same name.
    // The workspace is then found by name among the workspace packages.
    let bound: u32 | null;
    if (behaviorIsWorkspace(dep.behavior) && !(named !== null && named >= workspacePkgsOff && named < to)) {
      const [from2, end]: [u32, u32] = [workspacePkgsOff, to];
      let found: u32 | null = null;
      for (let item = from2; item < end; item++) {
        if (pkgNameHashes[item] === dep.nameHash) {
          found = item;
          break;
        }
      }
      bound = found ?? named;
    } else {
      const f = (dep: Pinned<Dependency>): u32 | null => {
        const basedPeerRange = versionBasedPeerRange(dep, catalogs, overrides, stringBuf);
        if (basedPeerRange === null) return null;
        const [range, nameHash] = basedPeerRange;
        const npm = range.tryNpm();
        if (npm === null) return null;
        if (linkedWorkspacePath(linkWorkspacePackages, workspacePaths, workspaceVersions, nameHash, npm.version, stringBuf) === null)
          return null;
        const [from2, end]: [u32, u32] = [workspacePkgsOff, to];
        let found: u32 | null = null;
        for (let item = from2; item < end; item++) {
          if (pkgNameHashes[item] === nameHash) {
            found = item;
            break;
          }
        }
        return found;
      };
      bound =
        f(dep) ??
        resolvePeerDepVersionBased(dep, catalogs, packageIndex, overrides, pkgResolutions, stringBuf, (given: u32): boolean => true) ??
        named;
    }
    if (bound === null) {
      if (mayStayUnresolved(dep)) continue;
      return new ThrownLockParseError(dependencyResolutionFailure(dep, null, stringBuf, source, log, valueLocOf(source, maybeRootPkg.loc)));
    }
    resolutions[depId] = bound;
  }
  using pathBuf = pinned(pathBufferPoolGet());
  if (lockfileVersion !== Version.V0) {
    // then workspace dependencies are resolved
    const end = (workspacePkgsOff + workspacePkgsLen) >>> 0;
    for (let pkgId = workspacePkgsOff; pkgId < end; pkgId++) {
      const workspaceName = stringSlice(pkgNames[pkgId], stringBuf);
      // If a root dependency of the same name has this workspace's key, the workspace's
      // dependencies are printed under `./<name>`. See `Tree.isUnlinkedMember`.
      const unlinked = pkgMap.get(workspaceName) !== pkgId;
      const prefix = unlinked ? letters("./") : NOTHING;
      const nameEnd = prefix.length + workspaceName.length;
      // find resolutions. iterate up to root through the pkg path.
      const deps = pkgDeps[pkgId];
      const fromOff = deps.off;
      const depsEnd = deps.end();
      for (let depId = fromOff; depId < depsEnd; depId++) {
        const dep = dependencies[depId];
        const depName = stringSlice(dep.name, stringBuf);
        const bufSlice = pathBuf.buf;
        const needed = nameEnd + 1 + depName.length;
        if (needed > bufSlice.length) {
          log.addErrorFmt(
            source,
            valueLocOf(source, maybeRootPkg.loc),
            `Workspace and dependency name too long: '${asUtf8(workspaceName)}/${asUtf8(depName)}'`,
          );
          return new ThrownLockParseError(ParseError.InvalidPackageInfo);
        }
        bufSlice.set(prefix);
        bufSlice.set(workspaceName, prefix.length);
        bufSlice[nameEnd] = ch("/");
        bufSlice.set(depName, nameEnd + 1);
        const workspaceNodeModules = cut(bufSlice, 0, needed);
        const f = (dep: Pinned<Dependency>): u32 | null => {
          // Returns the workspace that a peer's range matches. `Package.parse` turns such a peer of
          // the root or of a workspace into a workspace link, so the loader resolves it the same way.
          const basedPeerRange = versionBasedPeerRange(dep, catalogs, overrides, stringBuf);
          if (basedPeerRange === null) return null;
          const [range, nameHash] = basedPeerRange;
          const npm = range.tryNpm();
          if (npm === null) return null;
          if (linkedWorkspacePath(linkWorkspacePackages, workspacePaths, workspaceVersions, nameHash, npm.version, stringBuf) === null)
            return null;
          const [from2, end]: [u32, u32] = [workspacePkgsOff, to];
          let found: u32 | null = null;
          for (let item = from2; item < end; item++) {
            if (pkgNameHashes[item] === nameHash) {
              found = item;
              break;
            }
          }
          return found;
        };
        const peerDepVersionBased =
          f(dep) ??
          resolvePeerDepVersionBased(dep, catalogs, packageIndex, overrides, pkgResolutions, stringBuf, (given: u32): boolean => true);
        const resId = peerDepVersionBased ?? pkgMap.get(workspaceNodeModules) ?? pkgMap.get(depName) ?? null;
        if (resId === null) {
          // A bun.lock from an older Bun only has this dependency below a `packages`
          // row of the workspace. The loop over `pkgRows` below resolves it.
          if (unlinked || mayStayUnresolved(dep)) continue;
          return new ThrownLockParseError(
            dependencyResolutionFailure(dep, workspaceName, stringBuf, source, log, valueLocOf(source, maybeRootPkg.loc)),
          );
        }
        resolutions[depId] = resId;
      }
    }
  }
  const boundBy = pinned(vecOf(filled(dependencies.length, RowEvidence.Unbound)));
  // then each package dependency
  const rootDepNames = pinned(HashMap.default2<u64, true, AutoHashContext, typeof OfAutoHashContext22>(OfAutoHashContext22));
  for (const rootDep of pkgDeps[0].get(dependencies)) rootDepNames.insertTrue(rootDep.nameHash, true, autoHashContextCtxEql_U64);
  for (const pkgRow of pkgRows) {
    const pkgPath = pkgRow.key;
    const pkgId = pkgMap.get(pkgPath);
    if (pkgId === null) return new ThrownLockParseError(ParseError.InvalidPackagesObject);
    const res = pkgResolutions[pkgId];
    if (pkgId === 0 || (res.tag === TAG_Workspace && pkgMap.get(stringSlice(pkgNames[pkgId], stringBuf)) === pkgId)) continue;
    const deps = pkgDeps[pkgId];
    const fromOff = deps.off;
    const end = deps.end();
    for (let depId = fromOff; depId < end; depId++) {
      const dep = dependencies[depId];
      // A stripped `catalog:` edge (`CatalogMap.stripReference`) stays unresolved, as in a fresh install.
      if (dep.version.tag() === DependencyVersionTag.Uninitialized) continue;
      // A registry package's peer prefers a published version in range over a workspace
      // of that name, because its dependent may use the published one.
      let byVersion: u32 | null;
      if (res.tag === TAG_Workspace) {
        const f = (dep: Pinned<Dependency>): u32 | null => {
          const basedPeerRange = versionBasedPeerRange(dep, catalogs, overrides, stringBuf);
          if (basedPeerRange === null) return null;
          const [range, nameHash] = basedPeerRange;
          const npm = range.tryNpm();
          if (npm === null) return null;
          if (linkedWorkspacePath(linkWorkspacePackages, workspacePaths, workspaceVersions, nameHash, npm.version, stringBuf) === null)
            return null;
          const [from2, end]: [u32, u32] = [workspacePkgsOff, to];
          let found: u32 | null = null;
          for (let item = from2; item < end; item++) {
            if (pkgNameHashes[item] === nameHash) {
              found = item;
              break;
            }
          }
          return found;
        };
        byVersion =
          f(dep) ??
          resolvePeerDepVersionBased(dep, catalogs, packageIndex, overrides, pkgResolutions, stringBuf, (given: u32): boolean => true);
      } else {
        byVersion = resolvePeerDepVersionBased(
          dep,
          catalogs,
          packageIndex,
          overrides,
          pkgResolutions,
          stringBuf,
          (given: u32): boolean => true,
        );
      }
      let resId: u32;
      if (byVersion !== null) {
        resId = byVersion;
      } else {
        // Bounded so the loaded lockfile binds optional peers
        // exactly like the hoister that re-derives them after
        // `Package.clone` resets them.
        const rowEvidence = pkgMap.findResolution(
          pkgPath,
          dep,
          stringBuf,
          pathBuf.buf,
          behaviorIsOptionalPeer(dep.behavior) ? bundledPkgs : null,
        );
        if (!(rowEvidence instanceof ThrownResolveError)) {
          const id = rowEvidence[0];
          let evidence = rowEvidence[1];
          const ownEntry = evidence === RowEvidence.OwnEntry;
          if (evidence === RowEvidence.WalkedToRoot && behaviorIsPeer(dep.behavior) && rootDepNames.contains(dep.nameHash)) {
            evidence = RowEvidence.RootDependency;
          } else if (
            behaviorIsOptionalPeer(dep.behavior) &&
            !ownEntry &&
            !pkgResolutions[id].satisfiesDependencyVersion(catalogs.resolveRange(stringBuf, dep), stringBuf, stringBuf)
          ) {
            evidence = RowEvidence.Refused;
          }
          if (rowEvidenceCmp(boundBy.room[depId], evidence) > 0) continue;
          boundBy.room[depId] = evidence;
          resId = id;
        } else {
          if (rowEvidence instanceof ThrownResolveError && rowEvidence.error === ResolveError.InvalidPackageKey) {
            log.addError(source, pkgRow.keyLoc, letters("Invalid package path"));
            return new ThrownLockParseError(ParseError.InvalidPackageKey);
          }
          if (behaviorIsOptionalPeer(dep.behavior)) {
            boundBy.room[depId] = RowEvidence.Unprovided;
            resolutions[depId] = invalid_package_id;
          }
          if (mayStayUnresolved(dep)) continue;
          return new ThrownLockParseError(dependencyResolutionFailure(dep, pkgPath, stringBuf, source, log, pkgRow.keyLoc));
        }
      }
      resolutions[depId] = resId;
    }
  }
  // The install that wrote bun.lock did not resolve these, so they stay unresolved even if
  // the loops above found a package of the same name.
  for (const depId of unresolvedRows.all()) resolutions[depId] = invalid_package_id;
  lockfile.tagWorkspaceLinks(linkWorkspacePackages);
  // The install reports a refused name itself, after it applies package.json.
  const refusedNames = Log.init();
  const result2 = failureOf(() => lockfile.resolve(refusedNames), ThrownSubtreeError);
  if (result2 instanceof ThrownSubtreeError) return new ThrownLockParseError(ParseError.OutOfMemory);
  return true;
}

/**
 * Resolve a peer dependency edge the way the fresh resolver's
 * deferred-peer phase does (`getOrPutResolvedPackage` with
 * `installPeer`): scan the package ids recorded for the dependency's
 * name — `packageIndex` lists are kept ordered by descending
 * `Resolution.order` — and take the first whose resolution satisfies
 * the range. `null` if none does, and for optional and bundled peers: the path walk binds those.
 *
 * Peer edges cannot be resolved from the printed tree the way regular
 * edges are: a peer never materializes its own `node_modules` path when
 * the version hoisted at an enclosing path satisfies its range, so the
 * path walk rebinds the edge to the hoisted version rather than the one
 * the fresh resolve chose. That flips `buffers.resolutions` between the
 * install that wrote the lockfile and every install that loads it, which
 * re-keys isolated-linker store entries (and global-store entry hashes)
 * on warm installs.
 *
 * A peer of the root or of a workspace binds to a matching workspace without this scan. A registry
 * package's peer goes through it, and stays on the workspace if no published version is in range.
 *
 * For the hoister this result is only a starting point: `tree::bindServedPeers` prefers the
 * root's or the package's own dependency of that name if it is in range.
 * `isCandidate` restricts the scan for lockfiles holding packages a reload will not see.
 */
export function resolvePeerDepVersionBased(
  dep: Pinned<Dependency>,
  catalogs: Pinned<CatalogMap>,
  packageIndex: Pinned<HashMap<u64, Entry, IdentityContext<u64>, typeof OfIdentityContextU64>>,
  overrides: Pinned<OverrideMap>,
  pkgResolutions: Lasting<Pinned<ResolutionType<u64>>[]>,
  stringBuf: Bytes,
  isCandidate: (a: u32) => boolean,
): u32 | null {
  const basedPeerRange = versionBasedPeerRange(dep, catalogs, overrides, stringBuf);
  if (basedPeerRange === null) return null;
  const [range, nameHash] = basedPeerRange;
  return resolvePeerDepByRange(range, nameHash, packageIndex, pkgResolutions, stringBuf, isCandidate);
}

/** Finds the version that packages with a peer dependency on the same name can share. */
export class PeerRanges implements Value {
  constructor(
    readonly cache: Pinned<HashMap<u64, [Pinned<DynamicBitSet>, Lasting<u32[]>], AutoHashContext, typeof OfAutoHashContext22>>,
    readonly lockfile: Lockfile,
  ) {}

  /**
   * `peer` is a peer dependency of `owner`. If no package provides it, returns the highest
   * installed version that satisfies it and every other required peer range on that name that no
   * package provides. As in pnpm, those packages share one copy.
   */
  sharedVersion(owner: u32, peer: Pinned<Dependency>): u32 | null {
    const lockfile = this.lockfile;
    const stringBuf = lockfile.buffers.stringBytes.bytes();
    const pkgResolutions = multiArrayListItemsResolution(lockfile.packages);
    const basedPeerRange = versionBasedPeerRange(peer, lockfile.catalogs, lockfile.overrides, stringBuf);
    if (basedPeerRange === null) return null;
    const [range, nameHash] = basedPeerRange;
    const packageIndexEntry = lockfile.packageIndex.get(nameHash, identityContextCtxHash_U64, identityContextCtxEql_U64);
    if (packageIndexEntry === null) return null;
    const candidates = entryAsSlice(packageIndexEntry);
    if (candidates.length < 2) return null;
    const dependencies = lockfile.buffers.dependencies.all();
    const cache = this.cache;
    const entry = cache.entry(nameHash, autoHashContextCtxEql_U64);
    let dynamicBitSets: Aim<[Pinned<DynamicBitSet>, Lasting<u32[]>]>;
    if (entry.kind === MapEntryKind.Occupied) {
      const o = entry.value;
      const at = o.idx;
      const slot = o.map.slots.room[at];
      if (slot === null) unreachable();
      dynamicBitSets = new ToPlace<[Pinned<DynamicBitSet>, Lasting<u32[]>]>(
        () => slot[1],
        dynamicBitSets2 => {
          o.map.slots.room[at] = [slot[0], dynamicBitSets2];
        },
      );
    } else {
      const v = entry.value;
      const value = this.collect(nameHash);
      const [idx, found]: [usize, boolean] = v.map.getOrPutSlot(v.key);
      v.map.slots.room[idx] = [v.key, value];
      const slot = v.map.slots.room[idx];
      if (slot === null) unreachable();
      dynamicBitSets = new ToPlace<[Pinned<DynamicBitSet>, Lasting<u32[]>]>(
        () => slot[1],
        dynamicBitSets2 => {
          v.map.slots.room[idx] = [slot[0], dynamicBitSets2];
        },
      );
    }
    const missing = aimed<[Pinned<DynamicBitSet>, Lasting<u32[]>]>(dynamicBitSets)[0];
    if (!missing.isSet(owner)) return null;
    let found: u32 | null = null;
    for (const candidate of candidates) {
      const resolution = pkgResolutions[candidate];
      let satisfiesDependencyVersion = resolution.satisfiesDependencyVersion(range, stringBuf, stringBuf);
      if (satisfiesDependencyVersion) {
        satisfiesDependencyVersion = aimed<[Pinned<DynamicBitSet>, Lasting<u32[]>]>(dynamicBitSets)[1].every(x => {
          const range = lockfile.catalogs.resolveRange(stringBuf, dependencies[x]);
          return resolution.satisfiesDependencyVersion(range, stringBuf, stringBuf);
        });
      }
      if (satisfiesDependencyVersion) {
        found = candidate;
        break;
      }
    }
    return found;
  }

  collect(nameHash: u64): [Pinned<DynamicBitSet>, Lasting<u32[]>] {
    const lockfile = this.lockfile;
    const stringBuf = lockfile.buffers.stringBytes.bytes();
    const dependencies = lockfile.buffers.dependencies.all();
    const packages = multiArrayListItemsResolution(lockfile.packages);
    const resolutions = lockfile.buffers.resolutions.all();
    const missing = pinned(packagesWithoutPeerProvider(lockfile, resolutions, nameHash));
    const somewhere = pinned(packagesReachedWithoutPeerProvider(lockfile, resolutions, nameHash));
    const rows = pinned(new Vec<[u64, u32]>());
    const all = multiArrayListItemsDependencies(lockfile.packages);
    for (let owner = 0; owner < all.length; owner++) {
      const list = all[owner];
      if (!somewhere.isSet(owner) || packages[owner].tag !== TAG_Npm) continue;
      const from = list.off;
      const end = list.end();
      for (let id = from; id < end; id++) {
        const basedPeerRange = versionBasedPeerRange(dependencies[id], lockfile.catalogs, lockfile.overrides, stringBuf);
        if (basedPeerRange !== null) {
          const [range, asksFor] = basedPeerRange;
          if (asksFor === nameHash && range.tag() === DependencyVersionTag.Npm)
            rows.push([hash(stringSlice(range.literal, stringBuf)), id]);
        }
      }
    }
    sortSliceUnstableBy<[u64, u32]>(rows.all(), (a, b) => {
      const x = a[0];
      const x2 = b[0];
      const x3 = a[1];
      const x4 = b[1];
      return orderOf(x, x2) || orderOf(x3, x4);
    });
    rows.dedup((x, y) => x[0] === y[0]);
    const rowsAll = rows.all();
    const vec = pinned(new Vec<u32>());
    vec.reserve(rowsAll.length);
    for (const item of rowsAll) vec.push(item[1]);
    return [missing, vec.all()];
  }
}

/**
 * Returns the range and the name that the scan looks for, or `null` for a dependency that the path
 * walk binds.
 */
function versionBasedPeerRange(
  dep: Pinned<Dependency>,
  catalogs: Pinned<CatalogMap>,
  overrides: Pinned<OverrideMap>,
  stringBuf: Bytes,
): [DependencyVersion, u64] | null {
  if (!behaviorIsPeer(dep.behavior) || behaviorIsOptionalPeer(dep.behavior) || behaviorIsBundled(dep.behavior)) return null;
  const range = catalogs.resolveRange(stringBuf, dep);
  const nameHash = peerCandidateNameHash(dep, range, stringBuf);
  // The fresh resolver rewrites the name and range through
  // `lockfile.overrides` (and any catalog entry an override points at)
  // before its scan, so filtering candidates with the raw manifest range
  // here would pick a version the override replaced. The printed tree
  // already reflects the overridden resolution, so overridden edges keep
  // the path walk. The exemptions mirror
  // `enqueue_dependency_with_main_and_success_fn`: `npm:` aliases and
  // workspace-only edges are never overridden.
  const overridable = !behaviorIsWorkspace(dep.behavior) && !dep.version.isNpmAlias();
  // Overrides are applied before catalog resolution, so a catalog peer is overridden by its own name.
  const overrideNameHash = dep.version.tag() === DependencyVersionTag.Catalog ? dep.nameHash : nameHash;
  if (overridable && overrides.hasRuleForName(overrideNameHash)) return null;
  return [range, nameHash];
}

/** `packageIndex` is keyed by real package names. For an alias, `range` has the real name. */
export function peerCandidateNameHash(dep: Pinned<Dependency>, range: DependencyVersion, stringBuf: Bytes): u64 {
  const x = range.value;
  let name: SemverStringString;
  switch (x.kind) {
    case DependencyVersionValueKind.Npm:
      name = x.value.name;
      break;
    case DependencyVersionValueKind.DistTag:
      name = x.value.name;
      break;
    case DependencyVersionValueKind.Git:
      name = x.value.packageName;
      break;
    case DependencyVersionValueKind.Github:
      name = x.value.packageName;
      break;
    case DependencyVersionValueKind.Tarball:
      name = x.value.packageName;
      break;
    default:
      return dep.nameHash;
  }
  return builderStringHash(stringSlice(name, stringBuf));
}

/** The scan itself. The yarn.lock migration also uses it to bind `*` and overridden peers. */
export function resolvePeerDepByRange(
  range: DependencyVersion,
  nameHash: u64,
  packageIndex: Pinned<HashMap<u64, Entry, IdentityContext<u64>, typeof OfIdentityContextU64>>,
  pkgResolutions: Lasting<Pinned<ResolutionType<u64>>[]>,
  stringBuf: Bytes,
  isCandidate: (a: u32) => boolean,
): u32 | null {
  const packageIndexEntry = packageIndex.get(nameHash, identityContextCtxHash_U64, identityContextCtxEql_U64);
  if (packageIndexEntry === null) return null;
  const candidates = entryAsSlice(packageIndexEntry);
  return (
    candidates.find(
      item =>
        item < pkgResolutions.length && pkgResolutions[item].satisfiesDependencyVersion(range, stringBuf, stringBuf) && isCandidate(item),
    ) ?? null
  );
}

/** Call after hoisting. Binds the peers whose target isn't in any tree the way a reload would. */
export function rebindPeersToPrintedPackages(lockfile: Lockfile): void {
  const pkgResolutions = multiArrayListItemsResolution(lockfile.packages);
  const { packageIndex, catalogs, overrides } = lockfile;
  const { hoistedDependencies, resolutions, dependencies } = lockfile.buffers;
  const stringBuf = lockfile.buffers.stringBytes.bytes();
  // Root and workspaces are printed from the `workspaces` section, everything else from the tree.
  const printed = pinned(DynamicBitSet.initEmpty(pkgResolutions.length));
  for (let pkgId = 0; pkgId < pkgResolutions.length; pkgId++) {
    const res = pkgResolutions[pkgId];
    if (res.tag === TAG_Root || res.tag === TAG_Workspace) printed.set(pkgId);
  }
  for (const depId of hoistedDependencies.all()) {
    const pkgId = resolutions.room[depId];
    if (pkgId < pkgResolutions.length) printed.set(pkgId);
  }
  const dependencys = dependencies.all();
  const all = resolutions.all();
  const count = Math.min(dependencys.length, all.length);
  for (let i = 0; i < count; i++) {
    const dep = dependencys[i];
    if (all[i] >= pkgResolutions.length || printed.isSet(all[i]) || !behaviorIsPeer(dep.behavior)) continue;
    const printedTarget = resolvePeerDepVersionBased(dep, catalogs, packageIndex, overrides, pkgResolutions, stringBuf, id =>
      printed.isSet(id),
    );
    if (printedTarget !== null) all[i] = printedTarget;
  }
}

/** Edges a fresh install may itself leave unresolved, so bun.lock lists them without a package. */
export function mayStayUnresolved(dep: Pinned<Dependency>): boolean {
  "use inline";
  return (dep.behavior & (BEHAVIOR_OPTIONAL | BEHAVIOR_PEER)) !== 0;
}

function dependencyResolutionFailure(
  dep: Pinned<Dependency>,
  pkgPath: Bytes | null,
  buf: Bytes,
  source: Pinned<Source>,
  log: Log,
  loc: Loc,
): ParseError {
  const behaviorStr =
    (dep.behavior & BEHAVIOR_DEV) === BEHAVIOR_DEV
      ? "dev"
      : (dep.behavior & BEHAVIOR_OPTIONAL) === BEHAVIOR_OPTIONAL
        ? "optional"
        : (dep.behavior & BEHAVIOR_PEER) === BEHAVIOR_PEER
          ? "peer"
          : (dep.behavior & BEHAVIOR_WORKSPACE) === BEHAVIOR_WORKSPACE
            ? "workspace"
            : "prod";
  if (pkgPath !== null) {
    log.addErrorFmt(
      source,
      loc,
      `Failed to resolve ${behaviorStr} dependency '${formatted(f => escapeControlCharsFmt_BStr(stringSlice(dep.name, buf), f))}' for package '${formatted(f => escapeControlCharsFmt_BStr(pkgPath, f))}'`,
    );
  } else {
    log.addErrorFmt(
      source,
      loc,
      `Failed to resolve root ${behaviorStr} dependency '${formatted(f => escapeControlCharsFmt_BStr(stringSlice(dep.name, buf), f))}'`,
    );
  }
  return ParseError.InvalidPackageInfo;
}

function parseAppendDependencies(
  lockfile: Lockfile,
  obj: Expr,
  log: Log,
  source: Pinned<Source>,
  optionalPeersBuf: Pinned<HashMap<u64, true, AutoHashContext, typeof OfAutoHashContext22>>,
  unresolvedRows: Pinned<Vec<u32>>,
  bundled: [Bytes, Pinned<PkgMap<true>>] | null,
  memberRows: Lasting<Pinned<PropertyJSON>[]> | null,
  catalogsApply: boolean,
): [u32, u32] | ThrownLockParseError {
  optionalPeersBuf.clear();
  const unresolvedNames = pinned(new Vec<u64>());
  const all: Lasting<[Bytes, boolean][]> = [
    [letters("optionalPeers"), true],
    [letters("unresolved"), false],
  ];
  for (const [key, isOptionalPeers] of all) {
    const names = obj.get(key);
    if (names === null) continue;
    if (!names.isArray()) {
      log.addError(source, valueLocOf(source, names.loc), letters("Expected an array"));
      return new ThrownLockParseError(ParseError.InvalidPackageInfo);
    }
    const items = arrayItems(names);
    for (let i = 0; i < items.length; i++) {
      const nameStr = jsonValueAsStr(items[i]);
      if (nameStr === null) {
        log.addError(source, itemLoc(source, names.loc, i), letters("Expected a string"));
        return new ThrownLockParseError(ParseError.InvalidPackageInfo);
      }
      const nameHash = builderStringHash(nameStr);
      if (isOptionalPeers) optionalPeersBuf.insertTrue(nameHash, true, autoHashContextCtxEql_U64);
      else unresolvedNames.push(nameHash);
    }
  }
  const pathBuf: Pinned<PoolGuard> | null = bundled !== null ? pathBufferPoolGet() : null;
  try {
    const off = lockfile.buffers.dependencies.length;
    for (const [groupName, groupBehavior] of WRITE_WORKSPACE_DEPS_TABLE) {
      const deps = obj.get(bytesNear(groupName));
      if (deps !== null) {
        if (!deps.isObject()) {
          log.addError(source, valueLocOf(source, deps.loc), letters("Expected an object"));
          return new ThrownLockParseError(ParseError.InvalidPackagesTree);
        }
        for (const dep of objectRows(deps)) {
          const nameStr = dep.key;
          const nameHash = builderStringHash(nameStr);
          const name = new SemverStringBuf(lockfile.buffers.stringBytes, lockfile.stringPool).appendExternalWithHash(nameStr, nameHash);
          const versionStr = jsonValueAsStr(dep.value);
          if (versionStr === null) {
            log.addError(source, valueLocOf(source, dep.keyLoc), letters("Expected a string"));
            return new ThrownLockParseError(ParseError.InvalidDependencyVersion);
          }
          const version = new SemverStringBuf(lockfile.buffers.stringBytes, lockfile.stringPool).append(versionStr);
          const versionSliced = stringSliced(version, lockfile.buffers.stringBytes.bytes());
          const nameString = name.value;
          const hash = name.hash;
          const behavior =
            (groupBehavior & BEHAVIOR_PEER) === BEHAVIOR_PEER && optionalPeersBuf.containsKey(name.hash, autoHashContextCtxHash_U64)
              ? behaviorAdd(groupBehavior, BEHAVIOR_OPTIONAL)
              : groupBehavior;
          const v = dependencyParse(name.value, name.hash, versionSliced.slice, versionSliced, log, null);
          if (v === null) {
            log.addError(source, valueLocOf(source, dep.keyLoc), letters("Invalid dependency version"));
            return new ThrownLockParseError(ParseError.InvalidDependencyVersion);
          }
          const dep2 = pinned(new Dependency(hash, nameString, /* version */ v, behavior));
          if (!catalogsApply) CatalogMap.stripReference(dep2);
          if (bundled !== null && pathBuf !== null) {
            const [pkgPath, bundledPkgs] = bundled;
            const pathBuf3 = pathBuf.buf;
            const bundledLocationLen = saturatingAddUsize(saturatingAddUsize(pkgPath.length, 1), nameStr.length);
            if (bundledLocationLen > pathBuf3.length) {
              log.addError(source, dep.keyLoc, letters("Package path and dependency name too long"));
              return new ThrownLockParseError(ParseError.InvalidPackageKey);
            }
            pathBuf3.set(pkgPath);
            const remain = cut(pathBuf3, pkgPath.length);
            remain[0] = ch("/");
            const remain2 = cut(remain, 1);
            remain2.set(nameStr);
            const bundledLocation = cut(pathBuf3, 0, bundledLocationLen);
            if (bundledPkgs.contains(bundledLocation)) dep2.behavior |= BEHAVIOR_BUNDLED;
          }
          lockfile.buffers.dependencies.push(dep2);
        }
      }
    }
    if (memberRows !== null) {
      for (const row of memberRows) {
        const nameExpr = Expr.fromJsonValue(row.value, row.keyLoc).get(letters("name"))!;
        const name = nameExpr.asUtf8StringLiteral()!;
        const nameHash = builderStringHash(name);
        const appendWithHash = new SemverStringBuf(lockfile.buffers.stringBytes, lockfile.stringPool).appendWithHash(name, nameHash);
        const room = pinned(new SemverStringBuf(lockfile.buffers.stringBytes, lockfile.stringPool));
        const value: DependencyVersionValue = {
          kind: DependencyVersionValueKind.Workspace,
          value: room.append(row.key),
        };
        const literal: SemverStringString = [0n];
        const dep = pinned(new Dependency(nameHash, /* name */ appendWithHash, new DependencyVersion(literal, value), BEHAVIOR_WORKSPACE));
        // `resolutions` is sized and filled with invalid_package_id once every package is in.
        lockfile.buffers.dependencies.push(dep);
      }
    }
    const end = lockfile.buffers.dependencies.length;
    const bytes = lockfile.buffers.stringBytes.bytes();
    // `Dependency.cmp` is the total-order form of `isLessThan` (behavior group, then name ASC).
    sortSliceBy(subarray(lockfile.buffers.dependencies.room, off, lockfile.buffers.dependencies.length), (a, b) =>
      Dependency.cmp(bytes, a, b),
    );
    // This has to come after the sort, because the sort decides each dependency's id.
    if (unresolvedNames.length !== 0) {
      for (let item = off; item < end; item++) {
        const dep = lockfile.buffers.dependencies.room[item];
        if (!behaviorIsOptional(dep.behavior)) continue;
        const nameHash = dep.nameHash;
        if (!unresolvedNames.all().includes(nameHash)) continue;
        unresolvedRows.push(item >>> 0);
      }
    }
    return [off, end - off];
  } finally {
    if (pathBuf !== null) pathBuf.drop();
  }
}

export class ThrownLockParseError implements Value {
  constructor(readonly error: ParseError) {}
}

class ThrownResolveError implements Value {
  constructor(readonly error: ResolveError) {}
}

class OfWrittenOrderContext {
  static ctxHash(key: u64): u64 {
    "use inline";
    return WrittenOrderContext.ctxHash(key);
  }

  static ctxEql(a: u64, b: u64): boolean {
    "use inline";
    return WrittenOrderContext.ctxEql(a, b);
  }
}

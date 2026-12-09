"use on demand";
"use among threads";
import { Buf, concat, stripPrefix, trimAscii } from "../../rust/buf.ts";
import {
  type Bytes,
  NOTHING,
  bytesNear,
  cut,
  isAsciiAlphanumeric,
  isAsciiDigit,
  isAsciiLetter,
  isSame,
  isText,
  kept,
  startsWithText,
} from "../../rust/bytes.ts";
import { Ref, caught, orNull, unreachable } from "../../rust/core.ts";
import { Formatter, formatted, shownFloat64 } from "../../rust/formatting.ts";
import { aim } from "../../rust/pointers.ts";
import { Records } from "../../rust/records.ts";
import { Vec, pinned, rotate, vecCopied } from "../../rust/vec.ts";
import { ch, i64, letters, u64, wrapI64 } from "dough";
import { Scripts } from "../ahead.ts";
import { EArray, EObject, EString } from "../ast/e.ts";
import { type ArrayIterator, DataKind, EXPR_EMPTY, Expr, arrayIteratorNext, booleanIntoDataStore, dataTagName } from "../ast/expr.ts";
import { Property, PropertyKind } from "../ast/g.ts";
import { LOC_EMPTY, Log, PROPERTY_NONE, Source, dataStoreDupeStr } from "../ast/index.ts";
import { storeRefAsPtr } from "../ast/nodes.ts";
import { MetadataKind } from "../ast/ts.ts";
import { PathSep, escapeControlCharsFmt_BStr, escapeControlCharsFmt_RedactedBStr, fmtParseF64, forTerminal } from "../bun-core/fmt.ts";
import { pnpmMigrationInc } from "../bun-core/global.ts";
import { Destination, printTintedTo } from "../bun-core/output.ts";
import { indexOfAny, indexOfCharUsize, splitOnceChar, withoutPrefix } from "../bun-core/string/immutable.ts";
import { fdCwd, zStrFromSliceWithNul, zStrIsEmpty } from "../bun-core/util.ts";
import { StringArrayHashMap, stringArrayHashMapBoxU8sStringContextDefault_Default } from "../collections/array-hash-map.ts";
import { vecAppend, vecAppend2, vecInitCapacity, vecLenU32, vecSlice } from "../collections/vec-ext.ts";
import {
  type AutoHashContext,
  HashMap,
  OfAutoHashContext21,
  autoHashContextCtxEql_U32,
  autoHashContextCtxHash_U32,
} from "../collections/zig-hash-map.ts";
import { vecBoxU8sDefault, vecMigratePnpmLockfilePatchDefault } from "../common/answers.ts";
import { OfBytes2, OfU162, OfU163 } from "../common/manuals.ts";
import { ThrownNameTooLong } from "../common/records.ts";
import { ownEql2, ownHash3, ownIntoDataStore } from "../common/traits.ts";
import { SystemErrno } from "../errno/linux-errno.ts";
import {
  BEHAVIOR_DEV,
  BEHAVIOR_OPTIONAL,
  BEHAVIOR_PEER,
  BEHAVIOR_PROD,
  type Behavior,
  Dependency,
  type DependencyVersion,
  DependencyVersionTag,
  DependencyVersionValueKind,
  ExternalSlice,
  INVALID_PACKAGE_ID,
  Repository,
  behaviorIsOptionalPeer,
  behaviorIsPeer,
  behaviorIsWorkspace,
  behaviorSetOptional,
} from "../install-types/resolver-hooks.ts";
import { Bin } from "./bin.ts";
import {
  dependencyDependencyExtIsTarball,
  dependencyParse,
  dependencySplitNameAndMaybeVersion,
  isLinkPath,
  linkPathForLockfile,
  splitNameAndVersion,
} from "./dependency.ts";
import { ErrorKind, type InstallErrorError, ThrownInstallErrorError } from "./error.ts";
import { buildUrl } from "./extract-tarball.ts";
import { type LoadResult, LoadResultKind, LoadResultOk, type Lockfile, LockfileFormat, Migrated, PatchedDep } from "./lockfile.ts";
import { resolvePeerDepVersionBased, urlIsUnderRegistry } from "./lockfile/bun.lock.ts";
import { SerializerLoadResult } from "./lockfile/bun.lockb.ts";
import {
  CatalogMap,
  FromPnpmLockfileError as LockfileCatalogMapFromPnpmLockfileError,
  ThrownCatalogMapFromPnpmLockfileError,
} from "./lockfile/catalog-map.ts";
import { ThrownOverrideSelectorSelectorError, parseSelector } from "./lockfile/override-selector.ts";
import {
  Package,
  folderRelativeToTopLevelDir,
  multiArrayListItemsDependencies,
  multiArrayListItemsDependenciesMut,
  multiArrayListItemsName,
  multiArrayListItemsResolution,
  multiArrayListItemsResolutionsMut,
} from "./lockfile/package.ts";
import { Meta } from "./lockfile/package/meta.ts";
import {
  asStr,
  clearNonRegistryPlatformConstraints,
  getStr,
  parseManifestBin,
  pushWorkspaceDependency,
  recordWorkspace,
  stringHash,
  takeAppendedDependencies,
} from "./migration.ts";
import { negatableFromJson, negatableFromJson_ResolverHooksLibc } from "./npm.ts";
import { logMut } from "./package-manager.ts";
import { WorkspaceTarget } from "./package-manager/add-remove-with-filter.ts";
import { recordMigrated } from "./package-manager/package-json-write-back.ts";
import { enableFrozenLockfile, logLevelIsSilent, logLevelIsVerbose } from "./package-manager/package-manager-options.ts";
import { scopeForPackageName } from "./package-manager/package-manager-resolution.ts";
import type { PackageManager } from "./package-manager/process-dependency-list.ts";
import { saveEntry } from "./package-manager/update-package-jsonand-install.ts";
import {
  GetJSONOptions,
  type GetResult,
  GetResultKind,
  type MapEntry,
  getResultUnwrap,
} from "./package-manager/workspace-package-jsoncache.ts";
import { ThrownSplitNameError, ThrownSubtreeError } from "./records.ts";
import {
  FromPnpmLockfileError as InstallResolutionFromPnpmLockfileError,
  ResolutionType,
  TAG_Folder,
  TAG_Npm,
  TaggedValueKind,
  ThrownResolutionFromPnpmLockfileError,
} from "./resolution.ts";
import { optionalNames, scalarText } from "./yarn-berry.ts";
import { cowDeref_U8s } from "../model/alloc/borrow.ts";
import { allocSliceCopy2 } from "../model/alloc/mimalloc-arena.ts";
import { flush } from "../model/core/output.ts";
import { parse } from "../model/install/integrity.ts";
import { initEmpty } from "../model/install/lockfile-real.ts";
import { NpmRegistry } from "../options-types/schema.ts";
import { CyclicAliases, ThrownYamlParseError, YamlParseError, yamlParse } from "../parsers/yaml.ts";
import { GenericPath } from "../paths/path.ts";
import type { HeapBackend } from "../paths/path-backend.ts";
import { fromPortable } from "../paths/portable.ts";
import { type ExternalString, SemverStringBuf, type SemverStringString, stringSlice, stringSliced } from "../semver/index.ts";
import { ThrownSysErrorError } from "../sys/error.ts";
import { File } from "../sys/file.ts";
import { existsZ } from "../sys/index.ts";

function invalid(log: Log, args: string): MigratePnpmLockfileError {
  "use cold";
  log.addErrorFmt<Pinned<Source> | null>(null, LOC_EMPTY, args);
  return MigratePnpmLockfileError.InvalidPnpmLockfile;
}

/**
 * returns (peers_index, patch_hash_index)
 * https://github.com/pnpm/pnpm/blob/102d5a01ddabda1184b88119adccfbe956d30579/packages/dependency-path/src/index.ts#L9-L31
 */
function indexOfDepPathSuffix(path: Bytes): [usize | null, usize | null] {
  if (path.length < 2 || path[path.length - 1] !== ch(")")) return [null, null];
  let open: i64 = 1n;
  let i: usize = path.length - 1;
  while (i > 0) {
    i--;
    if (path[i] === ch("(")) {
      open = wrapI64(open - 1n);
    } else if (path[i] === ch(")")) {
      open = wrapI64(open + 1n);
    } else if (open === 0n) {
      if (startsWithText(cut(path, i + 1), "(patch_hash=")) {
        const x = indexOfCharUsize(cut(path, i + 2), ch("("));
        const peersIdx = x !== null ? x + i + 2 : null;
        return [peersIdx, i + 1];
      }
      return [i + 1, null];
    }
  }
  return [null, null];
}

/**
 * name@version(hash) -> name@version
 * version(hash) -> version
 * https://github.com/pnpm/pnpm/blob/102d5a01ddabda1184b88119adccfbe956d30579/packages/dependency-path/src/index.ts#L52-L61
 */
function removeSuffix(path: Bytes): Bytes {
  const [peersIdx, patchHashIdx] = indexOfDepPathSuffix(path);
  const x = patchHashIdx ?? peersIdx;
  return x !== null ? cut(path, 0, x) : path;
}

/** pnpm dependency-path refToRelative */
function pnpmReferenceIsDepPath(reference: Bytes): boolean {
  if (reference.length > 0 && reference[0] === ch("@")) return true;
  const at = indexOfCharUsize(reference, ch("@"));
  if (at === null) return false;
  const index = indexOfAny(reference, letters(":("));
  return index === null || index > at;
}

function writePnpmDepPath(out: Pinned<Buf>, depName: Bytes, reference: Bytes): void {
  "use inline";
  out.length = 0;
  if (!pnpmReferenceIsDepPath(reference)) {
    out.add(depName);
    out.push(ch("@"));
  }
  out.add(reference);
}

/** Binds a peer edge the way bun.lock's reader does, so the migrated tree matches the reloaded one. */
function resolvePeerLikeBunLock(lockfile: Lockfile, dep: Pinned<Dependency>): u32 | null {
  if (!behaviorIsPeer(dep.behavior)) return null;
  return resolvePeerDepVersionBased(
    dep,
    lockfile.catalogs,
    lockfile.packageIndex,
    lockfile.overrides,
    multiArrayListItemsResolution(lockfile.packages),
    lockfile.buffers.stringBytes.bytes(),
    given => true,
  );
}

function missingPackageEntry(log: Log, depPath: Bytes, depName: Bytes, parent: string): MigratePnpmLockfileError {
  return invalid(
    log,
    `pnpm-lock.yaml has no package entry '${formatted(f => escapeControlCharsFmt_RedactedBStr(forTerminal<Bytes>(depPath), f))}' for dependency '${formatted(f => escapeControlCharsFmt_BStr(depName, f))}' of ${parent}`,
  );
}

function collectStrings(obj: Expr, out: Pinned<StringArrayHashMap<Bytes>>): void {
  const data = obj.data;
  const properties: Lasting<Pinned<Property>[]> =
    data.kind === DataKind.EObject ? storeRefAsPtr<EObject>(data.value)!.properties.all() : [];
  for (const property of properties) {
    const f = (p: Pinned<Property>): [Expr, Expr] | null => {
      const key = p.key;
      if (key === null) return null;
      const expr = p.value;
      if (expr === null) return null;
      return [key, expr];
    };
    const expr = f(property);
    if (expr === null) continue;
    const [key, value] = expr;
    const key2 = asStr(key);
    const str = asStr(value);
    if (key2 !== null && str !== null) out.put(key2, kept(str));
  }
}

/** `collectStrings` of the mapping `field` of pnpm-workspace.yaml. */
function collectWorkspaceYamlStrings(log: Log, field: Bytes, out: Pinned<StringArrayHashMap<Bytes>>): void {
  const contents = caught((): Pinned<Buf> => File.readFromFd(fdCwd(), letters("pnpm-workspace.yaml")), ThrownSysErrorError);
  if (!!(contents instanceof ThrownSysErrorError)) return;
  const contents2 = dataStoreDupeStr(contents.bytes());
  const source = pinned(Source.initPathString(letters("pnpm-workspace.yaml"), contents2));
  const root = caught(() => yamlParse(source, log, CyclicAliases.Reject), ThrownYamlParseError);
  if (!(root instanceof ThrownYamlParseError)) collectStrings(root.get(field) ?? Expr.default2(), out);
}

function rootPackageJson(manager: PackageManager, log: Log): Pinned<MapEntry> | null {
  const pkgJsonPath = joinTopLevelDir([letters("package.json")]);
  if (pkgJsonPath === null) return null;
  const options = new GetJSONOptions(true, true);
  const cache = manager.workspacePackageJsonCache;
  const result = getResultUnwrap(cache.getWithPath(log, pkgJsonPath.asSlice(), options));
  if (result instanceof ThrownInstallErrorError) return null;
  return result;
}

/** Current pnpm records only the patch hash in the lockfile; the patch file path lives in the config. */
function readConfigPatchPaths(manager: PackageManager, log: Log): StringArrayHashMap<Bytes> {
  const paths = pinned(StringArrayHashMap.default2<Bytes>());
  const packageJson = rootPackageJson(manager, log);
  const expr = packageJson !== null ? packageJson.root.get(letters("pnpm")) : null;
  const patched = expr !== null ? expr.get(letters("patchedDependencies")) : null;
  if (patched !== null) collectStrings(patched, paths);
  collectWorkspaceYamlStrings(log, letters("patchedDependencies"), paths);
  return paths.moved();
}

/** pnpm 11's built-in named registries; `namedRegistries` in pnpm-workspace.yaml overrides them. */
const BUILTIN_NAMED_REGISTRIES: [[Bytes, Bytes], [Bytes, Bytes]] = [
  [letters("gh"), letters("https://npm.pkg.github.com/")],
  [letters("npmjs"), letters("https://registry.npmjs.org/")],
];

function readNamedRegistries(log: Log): StringArrayHashMap<Bytes> {
  const declared = pinned(StringArrayHashMap.default2<Bytes>());
  collectWorkspaceYamlStrings(log, letters("namedRegistries"), declared);
  const registries = pinned(StringArrayHashMap.default2<Bytes>());
  const all = declared.inner.keys.all();
  const bytess = declared.inner.values.all();
  const count = Math.min(all.length, bytess.length);
  for (let i = 0; i < count; i++) {
    const name = all[i];
    const url = bytess[i];
    // Stored without its credentials, because this URL is recorded in bun.lock as the base of
    // tarball URLs.
    registries.put(name, NpmRegistry.fromUrl(url).url);
  }
  for (const [name, url] of [BUILTIN_NAMED_REGISTRIES[0], BUILTIN_NAMED_REGISTRIES[1]] as const) {
    if (!registries.contains(name)) registries.put(name, kept(url));
  }
  return registries.moved();
}

/** `work:1.0.0` -> `1.0.0` for pnpm's registry-qualified dep paths (pnpm11/deps/path parseRegistryQualifiedVersion). */
function splitRegistryQualifiedVersion(resStr: Bytes): [Bytes, Bytes] | null {
  const parts = splitOnceChar(resStr, ch(":"));
  if (parts === null) return null;
  const [registry, version] = parts;
  if (
    registry.length === 0 ||
    !isAsciiLetter(registry[0]) ||
    !registry.every(x => isAsciiAlphanumeric(x) || x === 95 || x === 46 || x === 45) ||
    !(version.length > 0 && isAsciiDigit(version[0])) ||
    isText(registry, "file") ||
    isText(registry, "link") ||
    isText(registry, "npm") ||
    isText(registry, "runtime") ||
    isText(registry, "workspace") ||
    isText(registry, "catalog") ||
    isText(registry, "git")
  )
    return null;
  return [registry, version];
}

function resolutionFromPackageEntry(resStr: Bytes, resolutionExpr: Expr | null, stringBuf: Pinned<SemverStringBuf>): ResolutionType<u64> {
  const tarball = resolutionExpr !== null ? getStr(resolutionExpr, letters("tarball")) : null;
  if (resolutionExpr !== null) {
    const ty = getStr(resolutionExpr, letters("type")) ?? NOTHING;
    // `path:` is pnpm's `repo#commit&path:sub/dir` on git and git-hosted tarball resolutions.
    if (getStr(resolutionExpr, letters("path")) !== null)
      throw new ThrownMigratePnpmLockfileError(MigratePnpmLockfileError.PnpmLockfileGitSubdirectory);
    if (isText(ty, "git")) {
      const repo = getStr(resolutionExpr, letters("repo"));
      if (repo !== null) {
        const commit = stringBuf.append(getStr(resolutionExpr, letters("commit")) ?? NOTHING);
        // `resolved` is the commit that gets checked out, and it names the cache folder.
        const stringBufRepo = stringBuf.append(withoutPrefix(repo, letters("git+")));
        return ResolutionType.init({
          kind: TaggedValueKind.Git,
          value: new Repository(/* owner */ [0n], stringBufRepo, commit, /* resolved */ commit, /* packageName */ [0n]),
        });
      }
    }
    if (isText(ty, "directory")) {
      const dir = getStr(resolutionExpr, letters("directory"));
      if (dir !== null) {
        return ResolutionType.init({ kind: TaggedValueKind.Folder, value: stringBuf.append(cowDeref_U8s(fromPortable(dir))) });
      }
    }
    const path = tarball !== null ? stripPrefix(tarball, "file:") : null;
    if (path !== null) return ResolutionType.init({ kind: TaggedValueKind.LocalTarball, value: stringBuf.append(path) });
  }
  // Registry packages: the caller decides whether a recorded `tarball:` is trusted.
  if (resStr.length > 0 && isAsciiDigit(resStr[0])) {
    return viaResolutionFromPnpmLockfileError(() => ResolutionType.fromPnpmLockfile(resStr, stringBuf)).moved();
  }
  if (tarball !== null) {
    if (startsWithText(tarball, "https://codeload.github.com/")) {
      return viaResolutionFromPnpmLockfileError(() => ResolutionType.fromPnpmLockfile(tarball, stringBuf)).moved();
    }
    return ResolutionType.init({ kind: TaggedValueKind.RemoteTarball, value: stringBuf.append(tarball) });
  }
  const path = stripPrefix(resStr, "file:");
  if (path !== null && dependencyDependencyExtIsTarball(path)) {
    return ResolutionType.init({ kind: TaggedValueKind.LocalTarball, value: stringBuf.append(path) });
  }
  return viaResolutionFromPnpmLockfileError(() => ResolutionType.fromPnpmLockfile(resStr, stringBuf)).moved();
}

export const enum MigratePnpmLockfileError {
  OutOfMemory,
  PnpmLockfileTooOld,
  InvalidPnpmLockfile,
  YamlParseError,
  NonExistentWorkspaceDependency,
  PnpmLockfileGitSubdirectory,
}

function migratePnpmLockfileErrorFromInstallErrorError(e: InstallErrorError): MigratePnpmLockfileError {
  "use inline";
  if (e.kind === ErrorKind.Alloc) return MigratePnpmLockfileError.OutOfMemory;
  return MigratePnpmLockfileError.InvalidPnpmLockfile;
}

function migratePnpmLockfileErrorFrom(): MigratePnpmLockfileError {
  return MigratePnpmLockfileError.OutOfMemory;
}

function migratePnpmLockfileErrorFromResolutionFromPnpmLockfileError(e: InstallResolutionFromPnpmLockfileError): MigratePnpmLockfileError {
  "use inline";
  if (e === InstallResolutionFromPnpmLockfileError.OutOfMemory) return MigratePnpmLockfileError.OutOfMemory;
  return MigratePnpmLockfileError.InvalidPnpmLockfile;
}

function migratePnpmLockfileErrorFromCatalogMapFromPnpmLockfileError(e: LockfileCatalogMapFromPnpmLockfileError): MigratePnpmLockfileError {
  "use inline";
  if (e === LockfileCatalogMapFromPnpmLockfileError.OutOfMemory) return MigratePnpmLockfileError.OutOfMemory;
  return MigratePnpmLockfileError.InvalidPnpmLockfile;
}

export function eObjectMut(expr: Ref<Expr>): EObject {
  "use inline";
  const data = expr.value.data;
  if (data.kind === DataKind.EObject) {
    const o = data.value;
    return storeRefAsPtr<EObject>(o)!;
  }
  unreachable();
}

/** Resolves `parts`, as pnpm-lock.yaml spells them, against the project root. */
function joinTopLevelDir(parts: Lasting<Bytes[]>): Pinned<GenericPath<Pinned<HeapBackend>>> | null {
  const path = pinned(GenericPath.fromTopLevelDir());
  for (const part of parts) path.resolveInPlace([cowDeref_U8s(fromPortable(part))]);
  return orNull(() => path.checkLen(), ThrownNameTooLong);
}

/** The package.json of the importer at `path`, relative to the project. */
function importerPackageJson(manager: PackageManager, log: Log, path: Bytes): Expr {
  const jsonPath = joinTopLevelDir([path, letters("package.json")]);
  if (jsonPath === null) throw new ThrownMigratePnpmLockfileError(MigratePnpmLockfileError.InvalidPnpmLockfile);
  const cache = manager.workspacePackageJsonCache;
  const entry = cache.getWithPath(log, jsonPath.asSlice(), GetJSONOptions.default());
  if (entry.kind === GetResultKind.Entry) return entry.value.root;
  throw new ThrownMigratePnpmLockfileError(MigratePnpmLockfileError.InvalidPnpmLockfile);
}

export function migratePnpmLockfile(lockfile: Lockfile, manager: PackageManager, log: Log, data: Bytes): LoadResult {
  initEmpty(lockfile);
  pnpmMigrationInc(1);
  // The nodes are allocated in `yaml_arena`, because later package.json reads reset the
  // thread-local `Store`.
  const yamlSource = pinned(Source.initPathString(letters("pnpm-lock.yaml"), data));
  const parsed = caught(() => yamlParse(yamlSource, log, CyclicAliases.Reject), ThrownYamlParseError);
  if (!!(parsed instanceof ThrownYamlParseError)) throw new ThrownMigratePnpmLockfileError(MigratePnpmLockfileError.YamlParseError);
  let root = parsed;
  // pnpm 11 writes `---<env lockfile>---<lockfile>`; the last document is the lockfile.
  const documents = root.asArray();
  if (documents !== null) {
    let documents2 = documents;
    for (;;) {
      const ref = new Ref<ArrayIterator>(documents2);
      const document = arrayIteratorNext(ref);
      documents2 = ref.value;
      if (document === null) break;
      root = document;
    }
  }
  if (!root.isObject()) {
    throw new ThrownMigratePnpmLockfileError(invalid(log, `pnpm-lock.yaml root must be an object, got ${dataTagName(root.data)}`));
  }
  const lockfileVersionExpr = root.get(letters("lockfileVersion"));
  if (lockfileVersionExpr === null)
    throw new ThrownMigratePnpmLockfileError(invalid(log, "pnpm-lock.yaml missing 'lockfileVersion' field"));
  const lockfileVersionExprData = lockfileVersionExpr.data;
  let lockfileVersionNum: number | null;
  switch (lockfileVersionExprData.kind) {
    case DataKind.ENumber: {
      const num = lockfileVersionExprData.value;
      if (num < 0) {
        lockfileVersionNum = null;
        break;
      }
      lockfileVersionNum = lockfileVersionExprData.value;
      break;
    }
    case DataKind.EString: {
      const versionStr = lockfileVersionExprData.value;
      const str = storeRefAsPtr<Pinned<EString>>(versionStr)!.data;
      const parts = splitOnceChar(str, ch("."));
      const major = parts !== null ? parts[0] : str;
      lockfileVersionNum = fmtParseF64(major);
      break;
    }
    default:
      lockfileVersionNum = null;
  }
  if (lockfileVersionNum === null) {
    throw new ThrownMigratePnpmLockfileError(
      invalid(log, `pnpm-lock.yaml 'lockfileVersion' must be a number or string, got ${dataTagName(lockfileVersionExpr.data)}`),
    );
  }
  const lockfileVersionNum2 = lockfileVersionNum;
  if (lockfileVersionNum2 < 7) throw new ThrownMigratePnpmLockfileError(MigratePnpmLockfileError.PnpmLockfileTooOld);
  const silent = logLevelIsSilent(manager.options.logLevel);
  if (lockfileVersionNum2 >= 10 && !silent) {
    printTintedTo(
      Destination.Stderr,
      c =>
        `${c.yellow}warn${c.r}${c.d}:${c.r} pnpm-lock.yaml is lockfileVersion ${shownFloat64(lockfileVersionNum2, null)}; migrating it as 9.0\n`,
    );
    flush();
  }
  const rootLetters = root.get(letters("settings"));
  const expr = rootLetters !== null ? rootLetters.get(letters("excludeLinksFromLockfile")) : null;
  const excludeLinks = (expr !== null ? expr.asBool() : null) === true;
  const foundPatches = pinned(StringArrayHashMap.default2<Pinned<Vec<Bytes>>>());
  const snapshotDepPaths = pinned(HashMap.new<u32, Bytes, typeof OfAutoHashContext21>(OfAutoHashContext21));
  const packagesWithUnboundPeers = pinned(HashMap.new<u32, true, typeof OfAutoHashContext21>(OfAutoHashContext21));
  let namedRegistries: Pinned<StringArrayHashMap<Bytes>> | null = null;
  const warnedRegistries = pinned(StringArrayHashMap.default2<true>());
  const catalogsExpr = root.getObject(letters("catalogs"));
  if (catalogsExpr !== null) {
    let catalogsExpr2 = catalogsExpr;
    try {
      const ref = new Ref<Expr>(catalogsExpr2);
      const objectMut = eObjectMut(ref);
      catalogsExpr2 = ref.value;
      const room = pinned(new SemverStringBuf(lockfile.buffers.stringBytes, lockfile.stringPool));
      CatalogMap.fromPnpmLockfile(lockfile.catalogs, log, objectMut, room);
    } catch (e) {
      if (!(e instanceof ThrownCatalogMapFromPnpmLockfileError)) throw e;
      throw new ThrownMigratePnpmLockfileError(migratePnpmLockfileErrorFromCatalogMapFromPnpmLockfileError(e.error));
    }
  }
  const rootData = (root.get(letters("overrides")) ?? Expr.default2()).data;
  const properties: Lasting<Pinned<Property>[]> =
    rootData.kind === DataKind.EObject ? storeRefAsPtr<EObject>(rootData.value)!.properties.all() : [];
  for (const property of properties) {
    const f = (p: Pinned<Property>): [Expr, Expr] | null => {
      const key = p.key;
      if (key === null) return null;
      const expr = p.value;
      if (expr === null) return null;
      return [key, expr];
    };
    const expr = f(property);
    if (expr === null) continue;
    const [key, value] = expr;
    const nameStr = asStr(key);
    if (nameStr === null) throw new ThrownMigratePnpmLockfileError(MigratePnpmLockfileError.InvalidPnpmLockfile);
    const versionStr = asStr(value);
    if (versionStr === null) {
      throw new ThrownMigratePnpmLockfileError(
        invalid(log, `pnpm-lock.yaml override '${formatted(f => escapeControlCharsFmt_BStr(nameStr, f))}' must be a string`),
      );
    }
    // OverrideMap warns about unsupported rules when it parses the migrated package.json.
    if (isText(versionStr, "-")) continue;
    const selector = parseSelector(nameStr);
    if (!!(selector instanceof ThrownOverrideSelectorSelectorError)) continue;
    const room = pinned(new SemverStringBuf(lockfile.buffers.stringBytes, lockfile.stringPool));
    const putLockfileRule = lockfile.overrides.putLockfileRule(selector.parent, selector.target, versionStr, room, log);
    let e: ThrownInstallErrorError;
    if (putLockfileRule instanceof ThrownInstallErrorError) {
      e = putLockfileRule;
      throw new ThrownMigratePnpmLockfileError(migratePnpmLockfileErrorFromInstallErrorError(e.error));
    }
    if (!putLockfileRule) {
      throw new ThrownMigratePnpmLockfileError(
        invalid(
          log,
          `pnpm-lock.yaml override '${formatted(f => escapeControlCharsFmt_BStr(nameStr, f))}' has an invalid value '${formatted(f => escapeControlCharsFmt_RedactedBStr(forTerminal<Bytes>(versionStr), f))}'`,
        ),
      );
    }
  }
  // patch hash -> every configured patchedDependencies key using that patch file
  const patches = pinned(StringArrayHashMap.default2<Pinned<Records<Patch>>>());
  let configPatchPaths: Pinned<StringArrayHashMap<Bytes>> | null = null;
  const data2 = (root.get(letters("patchedDependencies")) ?? Expr.default2()).data;
  const properties2: Lasting<Pinned<Property>[]> =
    data2.kind === DataKind.EObject ? storeRefAsPtr<EObject>(data2.value)!.properties.all() : [];
  for (const item of properties2) {
    const f = (p: Pinned<Property>): [Expr, Expr] | null => {
      const key = p.key;
      if (key === null) return null;
      const expr = p.value;
      if (expr === null) return null;
      return [key, expr];
    };
    const expr = f(item);
    if (expr === null) continue;
    const [key, value] = expr;
    const keyStr = asStr(key);
    if (keyStr === null) throw new ThrownMigratePnpmLockfileError(MigratePnpmLockfileError.InvalidPnpmLockfile);
    const hashStr2 = asStr(value);
    let hashStr: Bytes;
    let pathStr: Bytes;
    let configKey: Bytes;
    if (hashStr2 !== null) {
      if (configPatchPaths === null) configPatchPaths = readConfigPatchPaths(manager, log);
      const bytes = configPatchPaths.get(keyStr);
      let found: [Bytes, Bytes] | null;
      if (bytes !== null) {
        found = [bytes, keyStr];
      } else {
        const bare = dependencySplitNameAndMaybeVersion(keyStr)[0];
        const bytes = configPatchPaths.get(bare);
        found = bytes !== null ? [bytes, bare] : null;
      }
      if (found === null) {
        if (!silent) {
          const p = forTerminal(keyStr);
          printTintedTo(
            Destination.Stderr,
            c =>
              `${c.yellow}warn${c.r}${c.d}:${c.r} skipping patch "${formatted(f => escapeControlCharsFmt_RedactedBStr(p, f))}" from pnpm-lock.yaml: not in patchedDependencies of package.json or pnpm-workspace.yaml\n`,
          );
          flush();
        }
        continue;
      }
      const [path, foundConfigKey] = found;
      hashStr = hashStr2;
      pathStr = path;
      configKey = foundConfigKey;
    } else {
      const pathStr2 = getStr(value, letters("path"));
      if (pathStr2 === null) throw new ThrownMigratePnpmLockfileError(MigratePnpmLockfileError.InvalidPnpmLockfile);
      const hashStr2 = getStr(value, letters("hash"));
      if (hashStr2 === null) throw new ThrownMigratePnpmLockfileError(MigratePnpmLockfileError.InvalidPnpmLockfile);
      hashStr = hashStr2;
      pathStr = pathStr2;
      configKey = keyStr;
    }
    const path = new SemverStringBuf(lockfile.buffers.stringBytes, lockfile.stringPool).append(pathStr);
    pinned(patches.getOrPut(hashStr, vecMigratePnpmLockfilePatchDefault)).valuePtr.push(new Patch(path, kept(configKey)));
  }
  const importersObj = root.getObject(letters("importers"));
  if (importersObj === null) throw new ThrownMigratePnpmLockfileError(invalid(log, "pnpm-lock.yaml missing 'importers' field"));
  let hasRootPkgExpr: Expr | null = null;
  const importersObjData = importersObj.data;
  const importersObjDataProperties: Lasting<Pinned<Property>[]> =
    importersObjData.kind === DataKind.EObject ? storeRefAsPtr<EObject>(importersObjData.value)!.properties.all() : [];
  for (const importersObjDataProperty of importersObjDataProperties) {
    const f = (p: Pinned<Property>): [Expr, Expr] | null => {
      const key = p.key;
      if (key === null) return null;
      const expr = p.value;
      if (expr === null) return null;
      return [key, expr];
    };
    const expr = f(importersObjDataProperty);
    if (expr === null) continue;
    const [key, value] = expr;
    const importerPath2 = asStr(key);
    if (importerPath2 === null) throw new ThrownMigratePnpmLockfileError(MigratePnpmLockfileError.InvalidPnpmLockfile);
    if (isText(importerPath2, ".")) {
      if (hasRootPkgExpr !== null) throw new ThrownMigratePnpmLockfileError(MigratePnpmLockfileError.InvalidPnpmLockfile);
      hasRootPkgExpr = value;
      continue;
    }
    const pkgJsonPath = joinTopLevelDir([importerPath2, letters("package.json")]);
    const j: GetResult =
      pkgJsonPath !== null
        ? manager.workspacePackageJsonCache.getWithPath(log, pkgJsonPath.asSlice(), GetJSONOptions.default())
        : { kind: GetResultKind.ReadErr, value: { kind: ErrorKind.Sys, value: SystemErrno.ENAMETOOLONG } };
    let importerPkgJson: Pinned<MapEntry>;
    switch (j.kind) {
      case GetResultKind.Entry:
        importerPkgJson = j.value;
        break;
      case GetResultKind.ReadErr:
        throw new ThrownMigratePnpmLockfileError(
          invalid(
            log,
            `pnpm-lock.yaml lists importer '${formatted(f => escapeControlCharsFmt_BStr(importerPath2, f))}' but '${formatted(f => escapeControlCharsFmt_BStr(importerPath2, f))}/package.json' does not exist`,
          ),
        );
      case GetResultKind.ParseErr:
        throw new ThrownMigratePnpmLockfileError(MigratePnpmLockfileError.InvalidPnpmLockfile);
    }
    const workspaceRoot = importerPkgJson.root;
    // Nameless importers are skipped like `WorkspaceMap.processWorkspaceName` skips them.
    const name = getStr(workspaceRoot, letters("name"));
    if (name !== null && name.length !== 0) {
      const version = getStr(workspaceRoot, letters("version"));
      recordWorkspace(lockfile, name, importerPath2, version);
    }
  }
  if (hasRootPkgExpr === null)
    throw new ThrownMigratePnpmLockfileError(invalid(log, "pnpm-lock.yaml missing root package entry (importers['.'])"));
  const importerDepResVersions = pinned(StringArrayHashMap.default2<Pinned<StringArrayHashMap<Bytes>>>());
  const rootManifest = importerPackageJson(manager, log, letters("."));
  const rootPkg = pinned(Package.default());
  const name = getStr(rootManifest, letters("name"));
  if (name !== null) {
    rootPkg.nameHash = stringHash(name);
    rootPkg.name = new SemverStringBuf(lockfile.buffers.stringBytes, lockfile.stringPool).appendWithHash(name, rootPkg.nameHash);
  }
  const importerVersions = pinned(importerDepResVersions.getOrPut(letters("."), stringArrayHashMapBoxU8sStringContextDefault_Default));
  importerVersions.valuePtr.become(StringArrayHashMap.default2<Bytes>());
  parseAppendImporterDependencies(
    lockfile,
    manager,
    rootPkg,
    hasRootPkgExpr,
    rootManifest,
    letters("."),
    excludeLinks,
    log,
    importerVersions.valuePtr,
  );
  rootPkg.meta.id = 0;
  rootPkg.resolution.become(ResolutionType.initRoot());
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
  const pkgMap = pinned(StringArrayHashMap.default2<u32>());
  const root2 = joinTopLevelDir([letters(".")]);
  if (root2 !== null) pkgMap.putU32(root2.asSlice(), 0);
  for (const workspacePath of vecCopied(lockfile.workspacePaths.getValues<[u64], Vec<SemverStringString>, [u64]>()).all()) {
    // Every workspace path is the key of an importer with a named package.json.
    const data = importersObj.data;
    const properties: Lasting<Pinned<Property>[]> =
      data.kind === DataKind.EObject ? storeRefAsPtr<EObject>(data.value)!.properties.all() : [];
    let found: [Bytes, Expr] | null = null;
    for (const property of properties) {
      const f = (p: Pinned<Property>): [Expr, Expr] | null => {
        const key = p.key;
        if (key === null) return null;
        const expr = p.value;
        if (expr === null) return null;
        return [key, expr];
      };
      const expr = f(property);
      if (expr === null) continue;
      const f2 = ([key, value]: [Expr, Expr]): [Bytes, Expr] | null => {
        const keyStr = asStr(key);
        if (keyStr === null) return null;
        return [keyStr, value];
      };
      const f22 = f2(expr);
      if (f22 === null) continue;
      const path = f22[0];
      if (isSame(path, stringSlice(workspacePath, lockfile.buffers.stringBytes.bytes()))) {
        found = f22;
        break;
      }
    }
    if (found === null) continue;
    const [path, pkgExpr] = found;
    const absPath = joinTopLevelDir([path]);
    if (absPath === null) throw new ThrownMigratePnpmLockfileError(MigratePnpmLockfileError.InvalidPnpmLockfile);
    const workspaceRoot = importerPackageJson(manager, log, path);
    const name = getStr(workspaceRoot, letters("name"))!;
    const nameHash = stringHash(name);
    const init = pinned(
      ResolutionType.init({
        kind: TaggedValueKind.Workspace,
        value: new SemverStringBuf(lockfile.buffers.stringBytes, lockfile.stringPool).append(path),
      }),
    );
    const name2 = new SemverStringBuf(lockfile.buffers.stringBytes, lockfile.stringPool).appendWithHash(name, nameHash);
    const pkg = pinned(
      new Package<u64>(
        name2,
        nameHash,
        /* resolution */ init.moved(),
        /* dependencies */ ExternalSlice.default2(),
        /* resolutions */ ExternalSlice.default2(),
        Meta.init(),
        Bin.default(),
        Scripts.default(),
      ),
    );
    const importerVersions = pinned(importerDepResVersions.getOrPut(path, stringArrayHashMapBoxU8sStringContextDefault_Default));
    if (importerVersions.foundExisting) throw new ThrownMigratePnpmLockfileError(MigratePnpmLockfileError.InvalidPnpmLockfile);
    importerVersions.valuePtr.become(StringArrayHashMap.default2<Bytes>());
    parseAppendImporterDependencies(lockfile, manager, pkg, pkgExpr, workspaceRoot, path, excludeLinks, log, importerVersions.valuePtr);
    parseManifestBin(lockfile, pkg, workspaceRoot);
    const pkgId = lockfile.appendPackageDedupe(pkg);
    // Pruned lockfiles (`turbo prune`) can leave peer-suffixed keys in `packages:`.
    const entry = pinned(pkgMap.getOrPutVecU32(absPath.asSlice()));
    if (entry.foundExisting) throw new ThrownMigratePnpmLockfileError(MigratePnpmLockfileError.InvalidPnpmLockfile);
    aim<u32>(entry.valuePtr, pkgId);
  }
  const workspacePkgsEnd = lockfile.packages.len;
  // add packages for symlink dependencies. pnpm-lock has no packages/snapshots entry for them
  for (let pkgId = 0; pkgId < workspacePkgsEnd; pkgId++) {
    const workspacePath = pinned(importerPath(lockfile, pkgId));
    const workspacePath2 = workspacePath.bytes();
    const importerVersions = importerDepResVersions.get(workspacePath2);
    if (importerVersions === null) throw new ThrownMigratePnpmLockfileError(MigratePnpmLockfileError.InvalidPnpmLockfile);
    const deps = multiArrayListItemsDependencies(lockfile.packages)[pkgId];
    const from = deps.off;
    const end = deps.end();
    outer2: for (let depId = from; depId < end; depId++) {
      const dep = pinned(lockfile.buffers.dependencies.room[depId].clone());
      if (behaviorIsWorkspace(dep.behavior)) continue;
      const x = dep.version.value;
      const isLocal =
        x.kind === DependencyVersionValueKind.Folder || x.kind === DependencyVersionValueKind.Workspace
          ? true
          : x.kind === DependencyVersionValueKind.Symlink
            ? isLinkPath(stringSlice(x.value, lockfile.buffers.stringBytes.bytes()))
            : false;
      if (!isLocal) continue;
      const versionStr = importerVersions.get(stringSlice(dep.name, lockfile.buffers.stringBytes.bytes()));
      if (versionStr === null) {
        if (behaviorIsPeer(dep.behavior)) continue;
        throw new ThrownMigratePnpmLockfileError(MigratePnpmLockfileError.InvalidPnpmLockfile);
      }
      const linkPath = stripPrefix(removeSuffix(versionStr), "link:");
      if (linkPath === null) continue;
      // create a link package for the workspace dependency only if it doesn't already exist
      if (dep.version.tag() === DependencyVersionTag.Workspace) {
        // A link that does not fit a path buffer names no workspace.
        const linkPathBuf = joinTopLevelDir([workspacePath2, linkPath]);
        if (linkPathBuf === null) throw new ThrownMigratePnpmLockfileError(MigratePnpmLockfileError.NonExistentWorkspaceDependency);
        for (const existingWorkspacePath of lockfile.workspacePaths.getValues<[u64], Vec<SemverStringString>, [u64]>()) {
          const topLevelDir = joinTopLevelDir([stringSlice(existingWorkspacePath, lockfile.buffers.stringBytes.bytes())]);
          if (topLevelDir !== null && isSame(topLevelDir.asSlice(), linkPathBuf.asSlice())) continue outer2;
        }
        throw new ThrownMigratePnpmLockfileError(MigratePnpmLockfileError.NonExistentWorkspaceDependency);
      }
      // pnpm's value is relative to the importer, the stored one to the project.
      const absLinkPath = joinTopLevelDir([workspacePath2, linkPath]);
      const folder = folderRelativeToTopLevelDir(cowDeref_U8s(fromPortable(workspacePath2)), linkPath);
      if (!(absLinkPath !== null && folder !== null)) {
        throw new ThrownMigratePnpmLockfileError(
          invalid(
            log,
            `pnpm-lock.yaml dependency '${formatted(f => escapeControlCharsFmt_BStr(stringSlice(dep.name, lockfile.buffers.stringBytes.bytes()), f))}' of importer '${formatted(f => escapeControlCharsFmt_BStr(workspacePath2, f))}': link path too long`,
          ),
        );
      }
      const pkgEntry = pinned(pkgMap.getOrPutVecU32(absLinkPath.asSlice()));
      if (pkgEntry.foundExisting) continue;
      const room = pinned(new SemverStringBuf(lockfile.buffers.stringBytes, lockfile.stringPool));
      const name = dep.name;
      const nameHash = dep.nameHash;
      const resolution = pinned(ResolutionType.initSymlink(room.append(cowDeref_U8s(linkPathForLockfile(folder.asSlice())))));
      const pkg = pinned(
        new Package<u64>(
          name,
          nameHash,
          resolution.moved(),
          /* dependencies */ ExternalSlice.default2(),
          /* resolutions */ ExternalSlice.default2(),
          Meta.init(),
          Bin.default(),
          Scripts.default(),
        ),
      );
      const next = lockfile.appendPackageDedupe(pkg);
      aim<u32>(pkgEntry.valuePtr, next);
    }
  }
  const packagesObj = root.getObject(letters("packages"));
  const snapshotsObj = root.getObject(letters("snapshots"));
  if (packagesObj !== null && snapshotsObj === null)
    throw new ThrownMigratePnpmLockfileError(invalid(log, "pnpm-lock.yaml has 'packages' but missing 'snapshots' field"));
  const packagesByKey = pinned(StringArrayHashMap.default2<Expr>());
  const data3 = (packagesObj ?? Expr.default2()).data;
  const properties3: Lasting<Pinned<Property>[]> =
    data3.kind === DataKind.EObject ? storeRefAsPtr<EObject>(data3.value)!.properties.all() : [];
  for (const item of properties3) {
    const f = (p: Pinned<Property>): [Expr, Expr] | null => {
      const key = p.key;
      if (key === null) return null;
      const expr = p.value;
      if (expr === null) return null;
      return [key, expr];
    };
    const expr = f(item);
    if (expr === null) continue;
    const [key, packageObj] = expr;
    const keyStr = asStr(key);
    if (keyStr === null) throw new ThrownMigratePnpmLockfileError(MigratePnpmLockfileError.InvalidPnpmLockfile);
    if (!packageObj.isObject()) throw new ThrownMigratePnpmLockfileError(MigratePnpmLockfileError.InvalidPnpmLockfile);
    const entry = pinned(packagesByKey.getOrPutVec(removeSuffix(keyStr), Expr));
    if (!entry.foundExisting) aim<Expr>(entry.valuePtr, packageObj);
  }
  const data4 = (snapshotsObj ?? Expr.default2()).data;
  const properties4: Lasting<Pinned<Property>[]> =
    data4.kind === DataKind.EObject ? storeRefAsPtr<EObject>(data4.value)!.properties.all() : [];
  for (const item of properties4) {
    const f = (p: Pinned<Property>): [Expr, Expr] | null => {
      const key = p.key;
      if (key === null) return null;
      const expr = p.value;
      if (expr === null) return null;
      return [key, expr];
    };
    const expr = f(item);
    if (expr === null) continue;
    const [key, snapshotObj] = expr;
    const keyStr2 = asStr(key);
    if (keyStr2 === null) throw new ThrownMigratePnpmLockfileError(MigratePnpmLockfileError.InvalidPnpmLockfile);
    if (!snapshotObj.isObject()) throw new ThrownMigratePnpmLockfileError(MigratePnpmLockfileError.InvalidPnpmLockfile);
    const [peerHashIdx, patchHashIdx] = indexOfDepPathSuffix(keyStr2);
    let patchHash: Bytes | null;
    if (patchHashIdx !== null) {
      const patchHashStr = cut(keyStr2, patchHashIdx + 12);
      const parts = splitOnceChar(patchHashStr, ch(")"));
      if (parts === null) throw new ThrownMigratePnpmLockfileError(MigratePnpmLockfileError.InvalidPnpmLockfile);
      const hash = parts[0];
      patchHash = hash;
    } else {
      patchHash = null;
    }
    const idx = patchHashIdx ?? peerHashIdx;
    const keyStr = idx !== null ? cut(keyStr2, 0, idx) : keyStr2;
    const existingId = pkgMap.getU32(keyStr);
    if (existingId !== null) {
      if (packagesWithUnboundPeers.contains(existingId) && bindPeersFromVariant(lockfile, existingId, snapshotObj, snapshotDepPaths))
        packagesWithUnboundPeers.remove_2(existingId);
      // they point to the same package
      continue;
    }
    const result = caught(() => splitNameAndVersion(keyStr), ThrownSplitNameError);
    if (!!(result instanceof ThrownSplitNameError)) throw new ThrownMigratePnpmLockfileError(MigratePnpmLockfileError.InvalidPnpmLockfile);
    const [nameStr, resStr] = result;
    if (startsWithText(resStr, "runtime:")) continue;
    const obj = packagesByKey.get(keyStr);
    let packageObj: Expr;
    if (obj !== null) {
      packageObj = obj;
    } else {
      if (obj !== null) continue;
      const dependency = stripPrefix(resStr, "file:");
      if (dependency === null || dependencyDependencyExtIsTarball(dependency)) continue;
      // Like pnpm, only a `file:` directory is rebuilt when its `packages:` entry was pruned.
      packageObj = EXPR_EMPTY;
    }
    const parts = splitRegistryQualifiedVersion(resStr);
    let resStr2: Bytes;
    let registryName: Bytes | null;
    if (parts !== null) {
      const [registry, version] = parts;
      resStr2 = version;
      registryName = registry;
    } else {
      resStr2 = resStr;
      registryName = null;
    }
    const resolutionExpr = packageObj.get(letters("resolution"));
    if (resolutionExpr !== null && !resolutionExpr.isObject())
      throw new ThrownMigratePnpmLockfileError(MigratePnpmLockfileError.InvalidPnpmLockfile);
    let resolutionType: Pinned<ResolutionType<u64>> | ThrownMigratePnpmLockfileError;
    try {
      const room = pinned(new SemverStringBuf(lockfile.buffers.stringBytes, lockfile.stringPool));
      resolutionType = resolutionFromPackageEntry(resStr2, resolutionExpr, room);
    } catch (e) {
      if (!(e instanceof ThrownMigratePnpmLockfileError)) throw e;
      resolutionType = e;
    }
    if (resolutionType instanceof ThrownMigratePnpmLockfileError) {
      if (
        resolutionType instanceof ThrownMigratePnpmLockfileError &&
        resolutionType.error === MigratePnpmLockfileError.InvalidPnpmLockfile
      ) {
        throw new ThrownMigratePnpmLockfileError(
          invalid(
            log,
            `pnpm-lock.yaml package '${formatted(f => escapeControlCharsFmt_RedactedBStr(forTerminal<Bytes>(keyStr), f))}' has an unsupported resolution`,
          ),
        );
      }
      if (
        resolutionType instanceof ThrownMigratePnpmLockfileError &&
        resolutionType.error === MigratePnpmLockfileError.PnpmLockfileGitSubdirectory
      ) {
        throw new ThrownMigratePnpmLockfileError(
          invalid(
            log,
            `pnpm-lock.yaml package '${formatted(f => escapeControlCharsFmt_RedactedBStr(forTerminal<Bytes>(keyStr), f))}' is a git sub-directory dependency (resolution.path), which bun does not support`,
          ),
        );
      }
      if (!(resolutionType instanceof ThrownMigratePnpmLockfileError)) unreachable();
      const err = resolutionType.error;
      throw new ThrownMigratePnpmLockfileError(err);
    }
    const res = resolutionType;
    // pnpm records injected workspace packages as `name@file:<workspace dir>`.
    if (res.tag === TAG_Folder) {
      const folderPath = joinTopLevelDir([stringSlice(res.folder(), lockfile.buffers.stringBytes.bytes())]);
      if (folderPath === null) {
        throw new ThrownMigratePnpmLockfileError(
          invalid(log, `pnpm-lock.yaml package '${formatted(f => escapeControlCharsFmt_BStr(nameStr, f))}': directory path too long`),
        );
      }
      const workspacePkgId = pkgMap.getU32(folderPath.asSlice());
      if (workspacePkgId !== null && workspacePkgId < workspacePkgsEnd) {
        pkgMap.putU32(keyStr, workspacePkgId);
        continue;
      }
    }
    const nameHash = stringHash(nameStr);
    const name = new SemverStringBuf(lockfile.buffers.stringBytes, lockfile.stringPool).appendWithHash(nameStr, nameHash);
    const patchList = patchHash !== null ? patches.get(patchHash) : null;
    const patch =
      patchList !== null
        ? (patchList.all().find(item => isSame(dependencySplitNameAndMaybeVersion(item.configKey)[0], nameStr)) ?? null)
        : null;
    if (patch !== null) {
      const resolved = formatted(f => res.fmt(lockfile.buffers.stringBytes.bytes(), PathSep.Posix).fmt(f));
      const key = pinned(concat(nameStr, letters("@"), bytesNear(resolved)));
      lockfile.patchedDependencies.put(stringHash(key.bytes()), PatchedDep.getWithPath(patch.path), ownHash3, ownEql2);
      pinned(foundPatches.getOrPut(patch.configKey, vecBoxU8sDefault)).valuePtr.push(key.bytes());
    }
    if (res.tag === TAG_Npm) {
      const scopeRegistry = scopeForPackageName(manager, nameStr).url.href;
      let registry: Bytes;
      if (registryName === null) {
        registry = scopeRegistry;
      } else {
        if (namedRegistries === null) namedRegistries = readNamedRegistries(log);
        const url = namedRegistries.get(registryName);
        const isScopeRegistry = url !== null && urlIsUnderRegistry(url, scopeRegistry) && urlIsUnderRegistry(scopeRegistry, url);
        if (!isScopeRegistry && !pinned(warnedRegistries.getOrPutTrue(registryName)).foundExisting && !silent) {
          if (url !== null) {
            const p = registryName;
            const p2 = forTerminal(url);
            printTintedTo(
              Destination.Stderr,
              c =>
                `${c.yellow}warn${c.r}${c.d}:${c.r} fetching pnpm registry "${formatted(f => escapeControlCharsFmt_BStr(p, f))}" packages from ${formatted(f => escapeControlCharsFmt_RedactedBStr(p2, f))}; add it to bunfig.toml or .npmrc if it needs authentication\n`,
            );
            flush();
          } else {
            const p = registryName;
            printTintedTo(
              Destination.Stderr,
              c =>
                `${c.yellow}warn${c.r}${c.d}:${c.r} skipping pnpm registry "${formatted(f => escapeControlCharsFmt_BStr(p, f))}" from pnpm-lock.yaml: not in namedRegistries of pnpm-workspace.yaml (resolving its packages from the configured registry)\n`,
            );
            flush();
          }
        }
        registry = url !== null && !isScopeRegistry ? url : scopeRegistry;
      }
      // Registries like GitHub Packages serve tarballs off the canonical `/-/` path.
      const url = resolutionExpr !== null ? getStr(resolutionExpr, letters("tarball")) : null;
      const recorded = url !== null && urlIsUnderRegistry(url, registry) ? url : null;
      let string2: SemverStringString;
      if (recorded !== null) {
        string2 = new SemverStringBuf(lockfile.buffers.stringBytes, lockfile.stringPool).append(recorded);
      } else {
        const url = buildUrl(
          registry,
          stringSlice(name, lockfile.buffers.stringBytes.bytes()),
          res.npm().version,
          lockfile.buffers.stringBytes.bytes(),
        );
        string2 = new SemverStringBuf(lockfile.buffers.stringBytes, lockfile.stringPool).append(url);
      }
      res.value.npm = res.value.npm.withUrl(string2);
    }
    const pkg = pinned(
      new Package<u64>(
        name,
        nameHash,
        ResolutionType.default(),
        /* dependencies */ ExternalSlice.default2(),
        /* resolutions */ ExternalSlice.default2(),
        Meta.init(),
        Bin.default(),
        Scripts.default(),
      ),
    );
    const integrityExpr = resolutionExpr !== null ? resolutionExpr.get(letters("integrity")) : null;
    if (integrityExpr !== null) {
      const integrityStr = asStr(integrityExpr);
      if (integrityStr === null) throw new ThrownMigratePnpmLockfileError(MigratePnpmLockfileError.InvalidPnpmLockfile);
      pkg.meta.integrity.become(parse(integrityStr));
    }
    const osExpr = packageObj.get(letters("os"));
    if (osExpr !== null) pkg.meta.os = negatableFromJson<typeof OfU163, 510>(osExpr, OfU163);
    const cpuExpr = packageObj.get(letters("cpu"));
    if (cpuExpr !== null) pkg.meta.arch = negatableFromJson<typeof OfU162, 4094>(cpuExpr, OfU162);
    const libcExpr = packageObj.get(letters("libc"));
    if (libcExpr !== null) pkg.meta.libc = negatableFromJson_ResolverHooksLibc(libcExpr);
    const hasUnboundPeers = parseAppendPackageDependencies(lockfile, pkg, packageObj, snapshotObj, log, snapshotDepPaths);
    pkg.resolution.become(res.getCopy());
    const pkgId = lockfile.appendPackageDedupe(pkg);
    if (hasUnboundPeers) packagesWithUnboundPeers.putTrue(pkgId, true);
    pkgMap.putU32(keyStr, pkgId);
  }
  const resBuf = pinned(new Buf());
  const depLen = lockfile.buffers.dependencies.length;
  lockfile.buffers.resolutions.resize(depLen, INVALID_PACKAGE_ID);
  // the root's dependencies first, then the workspaces'
  for (let pkgId = 0; pkgId < workspacePkgsEnd; pkgId++) {
    const workspacePath = pinned(importerPath(lockfile, pkgId));
    const workspacePath2 = workspacePath.bytes();
    const importerVersions = importerDepResVersions.get(workspacePath2);
    if (importerVersions === null) throw new ThrownMigratePnpmLockfileError(MigratePnpmLockfileError.InvalidPnpmLockfile);
    const deps = multiArrayListItemsDependencies(lockfile.packages)[pkgId];
    const unlockedPeers = pinned(new Vec<usize>());
    const from = deps.off;
    const end = deps.end();
    for (let depId = from; depId < end; depId++) {
      const dep = pinned(lockfile.buffers.dependencies.room[depId].clone());
      const stringBuf = lockfile.buffers.stringBytes.bytes();
      // implicit workspace dependencies
      if (behaviorIsWorkspace(dep.behavior)) {
        const x = dep.version.value;
        if (x.kind === DependencyVersionValueKind.Workspace) {
          const path = x.value;
          const path2 = joinTopLevelDir([stringSlice(path, stringBuf)]);
          if (path2 !== null) {
            const workspacePkgId = pkgMap.getU32(path2.asSlice());
            if (workspacePkgId !== null) {
              lockfile.buffers.resolutions.room[depId] = workspacePkgId;
              continue;
            }
          }
        }
      }
      const depName = stringSlice(dep.name, stringBuf);
      const peerPkgId = resolvePeerLikeBunLock(lockfile, dep);
      if (peerPkgId !== null) {
        lockfile.buffers.resolutions.room[depId] = peerPkgId;
        continue;
      }
      const versionMaybeAlias = importerVersions.get(depName);
      if (versionMaybeAlias === null) {
        if (behaviorIsPeer(dep.behavior)) {
          // `--frozen-lockfile` must not resolve anything that pnpm-lock.yaml left out.
          if (
            !behaviorIsOptionalPeer(dep.behavior) &&
            !enableFrozenLockfile(manager.options.enable) &&
            lockfile.packagesNamed(dep.nameHash).length === 0
          )
            unlockedPeers.push(depId);
          continue;
        }
        if (pkgId === 0) {
          throw new ThrownMigratePnpmLockfileError(
            invalid(
              log,
              `pnpm-lock.yaml cannot resolve root dependency '${formatted(f => escapeControlCharsFmt_BStr(depName, f))}' - missing version in importer`,
            ),
          );
        }
        throw new ThrownMigratePnpmLockfileError(
          invalid(
            log,
            `pnpm-lock.yaml cannot resolve workspace dependency '${formatted(f => escapeControlCharsFmt_BStr(depName, f))}' in '${formatted(f => escapeControlCharsFmt_BStr(workspacePath2, f))}' - missing version`,
          ),
        );
      }
      const reference = removeSuffix(withoutPrefix(versionMaybeAlias, letters("npm:")));
      const rest = stripPrefix(reference, "link:");
      const genericPath = rest !== null ? joinTopLevelDir([workspacePath2, rest]) : null;
      const linkPkgId = genericPath !== null ? pkgMap.getU32(genericPath.asSlice()) : null;
      if (linkPkgId !== null) {
        lockfile.buffers.resolutions.room[depId] = linkPkgId;
        continue;
      }
      writePnpmDepPath(resBuf, depName, reference);
      const resPkgId = pkgMap.getU32(resBuf.bytes());
      if (resPkgId === null) {
        throw new ThrownMigratePnpmLockfileError(
          missingPackageEntry(log, resBuf.bytes(), depName, `importer '${formatted(f => escapeControlCharsFmt_BStr(workspacePath2, f))}'`),
        );
      }
      lockfile.buffers.resolutions.room[depId] = resPkgId;
    }
    // Drop these peers from the lockfile so that `bun install` resolves them, the same way it
    // resolves dependencies that were added to package.json after pnpm-lock.yaml was written.
    const all = unlockedPeers.all();
    for (let i = all.length - 1; i >= 0; i--) {
      const row = all[i];
      const to = deps.end();
      rotate(lockfile.buffers.dependencies.room, row, to, 1);
      const toEnd = deps.end();
      rotate(lockfile.buffers.resolutions.room, row, toEnd, 1);
    }
    const len = (deps.len - unlockedPeers.length) >>> 0;
    const dependenciesMut = multiArrayListItemsDependenciesMut(lockfile.packages);
    dependenciesMut[pkgId] = dependenciesMut[pkgId].withLen(len);
    const resolutionsMut = multiArrayListItemsResolutionsMut(lockfile.packages);
    resolutionsMut[pkgId] = resolutionsMut[pkgId].withLen(len);
  }
  const end = lockfile.packages.len;
  for (let pkgId = workspacePkgsEnd; pkgId < end; pkgId++) {
    const deps = multiArrayListItemsDependencies(lockfile.packages)[pkgId];
    const from = deps.off;
    const depsEnd = deps.end();
    for (let depId = from; depId < depsEnd; depId++) {
      const dep = pinned(lockfile.buffers.dependencies.room[depId].clone());
      const stringBuf = lockfile.buffers.stringBytes.bytes();
      const depName = stringSlice(dep.name, stringBuf);
      const peerPkgId = resolvePeerLikeBunLock(lockfile, dep);
      if (peerPkgId !== null) {
        lockfile.buffers.resolutions.room[depId] = peerPkgId;
        continue;
      }
      const literal = stringSlice(dep.version.literal, stringBuf);
      const reference = removeSuffix(withoutPrefix(literal, letters("npm:")));
      const snapshotReference = snapshotDepPaths.get(depId, autoHashContextCtxHash_U32, autoHashContextCtxEql_U32);
      if (snapshotReference !== null) {
        writePnpmDepPath(resBuf, depName, snapshotReference);
      } else {
        if (behaviorIsPeer(dep.behavior)) continue;
        const tag = dep.version.tag();
        if (tag === DependencyVersionTag.Folder || tag === DependencyVersionTag.Symlink || tag === DependencyVersionTag.Workspace) {
          const topLevelDir = joinTopLevelDir([withoutPrefix(reference, letters("link:"))]);
          const linkPkgId = topLevelDir !== null ? pkgMap.getU32(topLevelDir.asSlice()) : null;
          if (linkPkgId !== null) {
            lockfile.buffers.resolutions.room[depId] = linkPkgId;
            continue;
          }
        }
        writePnpmDepPath(resBuf, depName, reference);
      }
      const resPkgId = pkgMap.getU32(resBuf.bytes());
      if (resPkgId === null) {
        const pkgName = stringSlice(multiArrayListItemsName(lockfile.packages)[pkgId], stringBuf);
        throw new ThrownMigratePnpmLockfileError(
          missingPackageEntry(log, resBuf.bytes(), depName, `package '${formatted(f => escapeControlCharsFmt_BStr(pkgName, f))}'`),
        );
      }
      lockfile.buffers.resolutions.room[depId] = resPkgId;
    }
  }
  // pnpm records `os`/`cpu` for every `packages:` entry whose manifest
  // declares them, including `file:` folders, tarballs, and git packages.
  clearNonRegistryPlatformConstraints(lockfile);
  declareFolderDependenciesRelativeToTheirPackage(lockfile);
  lockfile.tagWorkspaceLinks(manager.options.linkWorkspacePackages);
  try {
    lockfile.resolve(log);
  } catch (e) {
    if (!(e instanceof ThrownSubtreeError)) throw e;
    throw new ThrownMigratePnpmLockfileError(migratePnpmLockfileErrorFrom());
  }
  updatePackageJsonAfterMigration(lockfile, manager, log, foundPatches);
  // Parse the `packageExtensions` that were just copied into package.json. Warnings are dropped
  // here because the install that follows reports them.
  const root3 = rootPackageJson(manager, log);
  if (root3 !== null) lockfile.packageExtensions.parse(Log.init(), root3.source, root3.root);
  // update_os_cpu
  // fill_integrity
  lockfile.fetchNecessaryPackageMetadataAfterYarnOrPnpmMigration(manager, false, false, null);
  return { kind: LoadResultKind.Ok, value: new LoadResultOk(Migrated.Pnpm, SerializerLoadResult.default(), LockfileFormat.Text) };
}

export class Patch implements Value {
  constructor(
    public path: SemverStringString,
    public configKey: Bytes,
  ) {}

  moved(): Patch {
    return new Patch(this.path, this.configKey);
  }

  become(this: Pinned<Patch>, other: Patch): void {
    this.path = other.path;
    this.configKey = other.configKey;
  }
}

/**
 * Returns `.` for the root, or else the workspace's path. Owned, because the callers change
 * `lockfile`.
 */
function importerPath(lockfile: Lockfile, pkgId: usize): Buf {
  "use inline";
  if (pkgId === 0) return Buf.ofText(".");
  return Buf.of(stringSlice(multiArrayListItemsResolution(lockfile.packages)[pkgId].workspace(), lockfile.buffers.stringBytes.bytes()));
}

function appendSnapshotDependencyVersion(
  lockfile: Lockfile,
  reference: Bytes,
  referencesByName: Pinned<StringArrayHashMap<Bytes>>,
  depName: Bytes,
): [SemverStringString, ExternalString | null] {
  if (pnpmReferenceIsDepPath(reference)) {
    const result = caught(() => splitNameAndVersion(reference), ThrownSplitNameError);
    if (!(result instanceof ThrownSplitNameError)) {
      const [aliasStr, versionStr] = result;
      const registryQualified = splitRegistryQualifiedVersion(versionStr);
      if (registryQualified === null && !(versionStr.length > 0 && isAsciiDigit(versionStr[0]))) {
        referencesByName.put(depName, kept(reference));
        return [new SemverStringBuf(lockfile.buffers.stringBytes, lockfile.stringPool).append(versionStr), null];
      }
      const alias = new SemverStringBuf(lockfile.buffers.stringBytes, lockfile.stringPool).appendExternal(aliasStr);
      let versionStr2: Bytes;
      if (registryQualified !== null) {
        const version = registryQualified[1];
        referencesByName.put(depName, kept(reference));
        versionStr2 = version;
      } else {
        versionStr2 = versionStr;
      }
      const version = pinned(concat(letters("npm:"), aliasStr, letters("@"), versionStr2));
      return [new SemverStringBuf(lockfile.buffers.stringBytes, lockfile.stringPool).append(version.bytes()), alias];
    }
  } else {
    const parts = splitRegistryQualifiedVersion(reference);
    if (parts !== null) {
      const versionStr = parts[1];
      referencesByName.put(depName, kept(reference));
      return [new SemverStringBuf(lockfile.buffers.stringBytes, lockfile.stringPool).append(versionStr), null];
    }
  }
  return [new SemverStringBuf(lockfile.buffers.stringBytes, lockfile.stringPool).append(reference), null];
}

export class PeerDecl implements Value {
  constructor(
    public range: Bytes,
    public optional: boolean,
    public seen: boolean,
  ) {}

  become(this: Pinned<PeerDecl>, other: PeerDecl): void {
    this.range = other.range;
    this.optional = other.optional;
    this.seen = other.seen;
  }

  moved(): PeerDecl {
    return new PeerDecl(this.range, this.optional, this.seen);
  }

  static new(range: Bytes, optional: boolean): PeerDecl {
    return new PeerDecl(range, optional, false);
  }

  behavior(this: Pinned<PeerDecl>): Behavior {
    let behavior: Behavior = BEHAVIOR_PEER;
    behavior = behaviorSetOptional(behavior, this.optional);
    return behavior;
  }
}

/**
 * With `strict` (for a `packages:` entry), anything malformed is an error. In a package.json it's
 * skipped.
 */
function declaredPeers(obj: Expr, strict: boolean): StringArrayHashMap<Pinned<PeerDecl>, Records<PeerDecl>> {
  const peers = pinned(StringArrayHashMap.new<Pinned<PeerDecl>, Records<PeerDecl>>(StringArrayHashMap.default2_3));
  const declared = obj.get(letters("peerDependencies"));
  const meta = obj.get(letters("peerDependenciesMeta"));
  if (strict) {
    let found: boolean = false;
    for (const item of [declared, meta] as const) {
      if (item === null) continue;
      if (!item.isObject()) {
        found = true;
        break;
      }
    }
    if (found) throw new ThrownMigratePnpmLockfileError(MigratePnpmLockfileError.InvalidPnpmLockfile);
  }
  const data = (declared ?? Expr.default2()).data;
  const properties: Lasting<Pinned<Property>[]> =
    data.kind === DataKind.EObject ? storeRefAsPtr<EObject>(data.value)!.properties.all() : [];
  for (const property of properties) {
    const f = (p: Pinned<Property>): [Expr, Expr] | null => {
      const key = p.key;
      if (key === null) return null;
      const expr = p.value;
      if (expr === null) return null;
      return [key, expr];
    };
    const expr = f(property);
    if (expr === null) continue;
    const [key, value] = expr;
    const nameStr = asStr(key);
    const range = asStr(value);
    if (!(nameStr !== null && range !== null)) {
      if (strict) throw new ThrownMigratePnpmLockfileError(MigratePnpmLockfileError.InvalidPnpmLockfile);
      continue;
    }
    peers.put_2(nameStr, pinned(PeerDecl.new(range, false)));
  }
  const data2 = (meta ?? Expr.default2()).data;
  const properties2: Lasting<Pinned<Property>[]> =
    data2.kind === DataKind.EObject ? storeRefAsPtr<EObject>(data2.value)!.properties.all() : [];
  for (const item of properties2) {
    const f = (p: Pinned<Property>): [Expr, Expr] | null => {
      const key = p.key;
      if (key === null) return null;
      const expr = p.value;
      if (expr === null) return null;
      return [key, expr];
    };
    const expr = f(item);
    if (expr === null) continue;
    const [key, value] = expr;
    const nameStr = asStr(key);
    if (nameStr === null) {
      if (strict) throw new ThrownMigratePnpmLockfileError(MigratePnpmLockfileError.InvalidPnpmLockfile);
      continue;
    }
    const letters2 = value.get(letters("optional"));
    if ((letters2 !== null ? letters2.asBool() : null) !== true) continue;
    const decl = peers.getMut(nameStr);
    if (decl !== null) decl.optional = true;
    else peers.put_2(nameStr, pinned(PeerDecl.new(letters("*"), true)));
  }
  return peers.moved();
}

/** pnpm records a folder package's `file:` dependencies relative to the lockfile instead. */
function declareFolderDependenciesRelativeToTheirPackage(lockfile: Lockfile): void {
  const literal = pinned(new Buf());
  const end = lockfile.packages.len;
  for (let pkgId = 0; pkgId < end; pkgId++) {
    const pkgResolution = pinned(multiArrayListItemsResolution(lockfile.packages)[pkgId].copy());
    if (pkgResolution.tag !== TAG_Folder) continue;
    const pkgDir = pkgResolution.folder();
    const rows = multiArrayListItemsDependencies(lockfile.packages)[pkgId];
    const from = rows.off;
    const rowsEnd = rows.end();
    for (let depId = from; depId < rowsEnd; depId++) {
      const dep = lockfile.buffers.dependencies.room[depId];
      const x = dep.version.value;
      if (x.kind !== DependencyVersionValueKind.Folder) continue;
      const folder = x.value;
      literal.length = 0;
      literal.addShort(0x3a656c6966n, 5);
      const relative = pinned(
        GenericPath.relative(
          stringSlice(pkgDir, lockfile.buffers.stringBytes.bytes()),
          cowDeref_U8s(fromPortable(stringSlice(folder, lockfile.buffers.stringBytes.bytes()))),
        ).intoPortable(),
      );
      const all = zStrIsEmpty(relative.asSlice()) ? letters(".") : relative.asSlice();
      literal.add(all);
      const appended = new SemverStringBuf(lockfile.buffers.stringBytes, lockfile.stringPool).append(literal.bytes());
      lockfile.buffers.dependencies.room[depId].version = lockfile.buffers.dependencies.room[depId].version.withLiteral(appended);
    }
  }
}

/** Appends the dependency `name@spec`. Returns false if `spec` doesn't parse. */
function appendDependency(lockfile: Lockfile, log: Log | null, nameStr: Bytes, spec: Bytes, behavior: Behavior): boolean {
  const name = new SemverStringBuf(lockfile.buffers.stringBytes, lockfile.stringPool).appendExternalWithHash(nameStr, stringHash(nameStr));
  const spec2 = new SemverStringBuf(lockfile.buffers.stringBytes, lockfile.stringPool).append(spec);
  const sliced = stringSliced(spec2, lockfile.buffers.stringBytes.bytes());
  const version = dependencyParse(name.value, name.hash, sliced.slice, sliced, log, null);
  if (version === null) return false;
  lockfile.buffers.dependencies.push(new Dependency(name.hash, name.value, version, behavior));
  return true;
}

/** Returns whether a declared peer has no resolution in this snapshot. */
function parseAppendPackageDependencies(
  lockfile: Lockfile,
  pkg: Pinned<Package<u64>>,
  packageObj: Expr,
  snapshotObj: Expr,
  log: Log,
  snapshotDepPaths: Pinned<HashMap<u32, Bytes, AutoHashContext, typeof OfAutoHashContext21>>,
): boolean {
  const referencesByName = pinned(StringArrayHashMap.default2<Bytes>());
  const peers = pinned(declaredPeers(packageObj, true));
  const off = lockfile.buffers.dependencies.length;
  // pnpm records resolved required peers under `dependencies` and resolved optional peers under `optionalDependencies`.
  const all: Lasting<[Bytes, u8][]> = [DEPENDENCY_GROUPS[0], DEPENDENCY_GROUPS[1], DEPENDENCY_GROUPS[2]];
  for (const [groupName, groupBehavior] of all) {
    const deps = snapshotObj.get(groupName);
    if (deps === null) continue;
    if (!deps.isObject()) throw new ThrownMigratePnpmLockfileError(MigratePnpmLockfileError.InvalidPnpmLockfile);
    const data = deps.data;
    const properties: Lasting<Pinned<Property>[]> =
      data.kind === DataKind.EObject ? storeRefAsPtr<EObject>(data.value)!.properties.all() : [];
    for (const property of properties) {
      const f = (p: Pinned<Property>): [Expr, Expr] | null => {
        const key = p.key;
        if (key === null) return null;
        const expr = p.value;
        if (expr === null) return null;
        return [key, expr];
      };
      const expr = f(property);
      if (expr === null) continue;
      const [key, value] = expr;
      const nameStr = asStr(key);
      if (nameStr === null) throw new ThrownMigratePnpmLockfileError(MigratePnpmLockfileError.InvalidPnpmLockfile);
      const name = new SemverStringBuf(lockfile.buffers.stringBytes, lockfile.stringPool).appendExternalWithHash(
        nameStr,
        stringHash(nameStr),
      );
      const path = asStr(value);
      if (path === null) throw new ThrownMigratePnpmLockfileError(MigratePnpmLockfileError.InvalidPnpmLockfile);
      const reference = removeSuffix(path);
      let behavior: Behavior = groupBehavior;
      const decl = peers.getMut(nameStr);
      if (decl !== null && !decl.seen) {
        decl.seen = true;
        if (!startsWithText(reference, "link:")) {
          behavior = decl.behavior();
          referencesByName.put(nameStr, kept(reference));
          if (appendDependency(lockfile, null, nameStr, decl.range, behavior)) continue;
        }
      }
      const [version, alias] = appendSnapshotDependencyVersion(lockfile, reference, referencesByName, nameStr);
      const versionSliced = stringSliced(version, lockfile.buffers.stringBytes.bytes());
      const alias2 = alias ?? name;
      const version2: DependencyVersion | null = dependencyParse<u64, Log | null>(
        alias2.value,
        alias2.hash,
        versionSliced.slice,
        versionSliced,
        log,
        null,
      );
      if (version2 === null) throw new ThrownMigratePnpmLockfileError(MigratePnpmLockfileError.InvalidPnpmLockfile);
      lockfile.buffers.dependencies.push(new Dependency(name.hash, name.value, version2, behavior));
    }
  }
  let hasUnboundPeers: boolean = false;
  const bytess = peers.inner.keys.all();
  const peerDecls = peers.inner.values.all();
  const count = Math.min(bytess.length, peerDecls.length);
  for (let i = 0; i < count; i++) {
    const peerName = bytess[i];
    const decl = peerDecls[i];
    if (decl.seen) continue;
    const more = appendDependency(lockfile, null, peerName, decl.range, decl.behavior());
    hasUnboundPeers ||= more;
  }
  takeAppendedDependencies(lockfile, pkg, off);
  if (referencesByName.inner.count() > 0) {
    const bytes = lockfile.buffers.stringBytes.bytes();
    const count = lockfile.buffers.dependencies.length - off;
    for (let i = 0; i < count; i++) {
      const dep = lockfile.buffers.dependencies.room[off + i];
      const reference = referencesByName.get(stringSlice(dep.name, bytes));
      if (reference !== null) {
        const depId = off + i;
        snapshotDepPaths.putU32(depId, kept(reference));
      }
    }
  }
  return hasUnboundPeers;
}

function bindPeersFromVariant(
  lockfile: Lockfile,
  pkgId: u32,
  snapshotObj: Expr,
  snapshotDepPaths: Pinned<HashMap<u32, Bytes, AutoHashContext, typeof OfAutoHashContext21>>,
): boolean {
  const deps = multiArrayListItemsDependencies(lockfile.packages)[pkgId];
  const groups = snapshotObj.get(letters("dependencies"));
  const snapshotObjGroups = snapshotObj.get(letters("optionalDependencies"));
  let allBound: boolean = true;
  const from = deps.off;
  const end = deps.end();
  for (let depId = from; depId < end; depId++) {
    const dep = lockfile.buffers.dependencies.room[depId];
    if (!behaviorIsPeer(dep.behavior) || snapshotDepPaths.contains(depId)) continue;
    const name = stringSlice(dep.name, lockfile.buffers.stringBytes.bytes());
    let found: Expr | null = null;
    for (const item of [groups, snapshotObjGroups] as const) {
      if (item === null) continue;
      const expr = item.get(name);
      if (expr !== null) {
        found = expr;
        break;
      }
    }
    const path = found !== null ? asStr(found) : null;
    const bytes = path !== null ? removeSuffix(path) : null;
    const reference = bytes !== null && !startsWithText(bytes, "link:") ? bytes : null;
    if (reference !== null) snapshotDepPaths.putU32(depId, kept(reference));
    else allBound = false;
  }
  return allBound;
}

const DEPENDENCY_GROUPS: [[Bytes, Behavior], [Bytes, Behavior], [Bytes, Behavior]] = [
  [letters("dependencies"), BEHAVIOR_PROD],
  [letters("devDependencies"), BEHAVIOR_DEV],
  [letters("optionalDependencies"), BEHAVIOR_OPTIONAL],
];

function importerNameFmt(self: Bytes, f: Formatter): true | null {
  if (isText(self, ".")) {
    f.add("the root package");
    return true;
  }
  f.add(`workspace "${formatted(f => escapeControlCharsFmt_BStr(self, f))}"`);
  return true;
}

function parseAppendImporterDependencies(
  lockfile: Lockfile,
  manager: PackageManager,
  pkg: Pinned<Package<u64>>,
  pkgExpr: Expr,
  manifest: Expr,
  importerPath: Bytes,
  excludeLinksFromLockfile: boolean,
  log: Log,
  importerVersions: Pinned<StringArrayHashMap<Bytes>>,
): void {
  const manifestPeers = pinned(declaredPeers(manifest, false));
  const silent = logLevelIsSilent(manager.options.logLevel);
  const verbose = logLevelIsVerbose(manager.options.logLevel);
  const off = lockfile.buffers.dependencies.length;
  const all: Lasting<[Bytes, u8][]> = [DEPENDENCY_GROUPS[0], DEPENDENCY_GROUPS[1], DEPENDENCY_GROUPS[2]];
  for (const [groupName, groupBehavior] of all) {
    const deps = pkgExpr.get(groupName);
    if (deps === null) continue;
    if (!deps.isObject()) throw new ThrownMigratePnpmLockfileError(MigratePnpmLockfileError.InvalidPnpmLockfile);
    const data = deps.data;
    const properties: Lasting<Pinned<Property>[]> =
      data.kind === DataKind.EObject ? storeRefAsPtr<EObject>(data.value)!.properties.all() : [];
    for (const property of properties) {
      const f = (p: Pinned<Property>): [Expr, Expr] | null => {
        const key = p.key;
        if (key === null) return null;
        const expr = p.value;
        if (expr === null) return null;
        return [key, expr];
      };
      const expr = f(property);
      if (expr === null) continue;
      const [key, value] = expr;
      const nameStr = asStr(key);
      if (nameStr === null) throw new ThrownMigratePnpmLockfileError(MigratePnpmLockfileError.InvalidPnpmLockfile);
      const specifierExpr = value.get(letters("specifier"));
      if (specifierExpr === null) {
        throw new ThrownMigratePnpmLockfileError(
          invalid(log, `pnpm-lock.yaml dependency '${formatted(f => escapeControlCharsFmt_BStr(nameStr, f))}' missing 'specifier' field`),
        );
      }
      const versionExpr = value.get(letters("version"));
      if (versionExpr === null) {
        throw new ThrownMigratePnpmLockfileError(
          invalid(log, `pnpm-lock.yaml dependency '${formatted(f => escapeControlCharsFmt_BStr(nameStr, f))}' missing 'version' field`),
        );
      }
      const versionStr = asStr(versionExpr);
      if (versionStr === null) throw new ThrownMigratePnpmLockfileError(MigratePnpmLockfileError.InvalidPnpmLockfile);
      if (startsWithText(versionStr, "runtime:")) {
        if (!silent) {
          const p = nameStr;
          const p2 = versionStr;
          printTintedTo(
            Destination.Stderr,
            c =>
              `${c.yellow}warn${c.r}${c.d}:${c.r} skipping "${formatted(f => escapeControlCharsFmt_BStr(p, f))}@${formatted(f => escapeControlCharsFmt_BStr(p2, f))}" from pnpm-lock.yaml: runtime dependencies are not supported\n`,
          );
          flush();
        }
        continue;
      }
      const entry = pinned(importerVersions.getOrPutVec(nameStr, OfBytes2));
      if (entry.foundExisting) continue;
      const suffix = removeSuffix(versionStr);
      aim<Bytes>(entry.valuePtr, kept(suffix));
      // pnpm records an importer's auto-installed peers under `dependencies`.
      if (manifestPeers.contains(nameStr)) {
        const expr = manifest.get(groupName);
        if (expr === null || expr.get(nameStr) === null) continue;
      }
      const specifierStr = asStr(specifierExpr);
      if (specifierStr === null) throw new ThrownMigratePnpmLockfileError(MigratePnpmLockfileError.InvalidPnpmLockfile);
      // The dependency keeps its `catalog:` reference. This only checks that the entry
      // exists.
      const catalogName = stripPrefix(specifierStr, "catalog:");
      if (catalogName !== null) {
        const catalogName2 = trimAscii(catalogName);
        if (lockfile.catalogs.find(lockfile.buffers.stringBytes.bytes(), catalogName2, nameStr) === null) {
          throw new ThrownMigratePnpmLockfileError(
            invalid(
              log,
              `pnpm-lock.yaml catalog '${formatted(f => escapeControlCharsFmt_BStr(catalogName2, f))}' missing entry for dependency '${formatted(f => escapeControlCharsFmt_BStr(nameStr, f))}'`,
            ),
          );
        }
      }
      const log2: Log | null = log;
      if (!appendDependency(lockfile, log2, nameStr, specifierStr, groupBehavior))
        throw new ThrownMigratePnpmLockfileError(MigratePnpmLockfileError.InvalidPnpmLockfile);
    }
  }
  const bytess = manifestPeers.inner.keys.all();
  const peerDecls = manifestPeers.inner.values.all();
  const count = Math.min(bytess.length, peerDecls.length);
  for (let i = 0; i < count; i++) {
    const peerName = bytess[i];
    const decl = peerDecls[i];
    if (!decl.optional && !importerVersions.contains(peerName) && verbose) {
      const p = peerName;
      printTintedTo(
        Destination.Stderr,
        c =>
          `${c.yellow}warn${c.r}${c.d}:${c.r} skipping peer "${formatted(f => escapeControlCharsFmt_BStr(p, f))}" of ${formatted(f => importerNameFmt(importerPath, f))}: not in pnpm-lock.yaml, resolving it\n`,
      );
      flush();
    }
    const log2: Log | null = log;
    if (!appendDependency(lockfile, log2, peerName, decl.range, decl.behavior()))
      throw new ThrownMigratePnpmLockfileError(MigratePnpmLockfileError.InvalidPnpmLockfile);
  }
  if (excludeLinksFromLockfile && verbose) {
    const bytess: Lasting<[Bytes, u8][]> = [DEPENDENCY_GROUPS[0], DEPENDENCY_GROUPS[1], DEPENDENCY_GROUPS[2]];
    for (const [groupName] of bytess) {
      const data = (manifest.get(groupName) ?? Expr.default2()).data;
      const properties: Lasting<Pinned<Property>[]> =
        data.kind === DataKind.EObject ? storeRefAsPtr<EObject>(data.value)!.properties.all() : [];
      for (const property of properties) {
        const f = (p: Pinned<Property>): [Expr, Expr] | null => {
          const key = p.key;
          if (key === null) return null;
          const expr = p.value;
          if (expr === null) return null;
          return [key, expr];
        };
        const expr = f(property);
        if (expr === null) continue;
        const [key, value] = expr;
        const nameStr = asStr(key);
        const spec = asStr(value);
        if (nameStr !== null && spec !== null && startsWithText(spec, "link:") && !importerVersions.contains(nameStr)) {
          const p = nameStr;
          printTintedTo(
            Destination.Stderr,
            c =>
              `${c.yellow}warn${c.r}${c.d}:${c.r} skipping "${formatted(f => escapeControlCharsFmt_BStr(p, f))}" from ${formatted(f => importerNameFmt(importerPath, f))}: excluded from pnpm-lock.yaml by excludeLinksFromLockfile\n`,
          );
          flush();
        }
      }
    }
  }
  if (isText(importerPath, ".")) {
    for (const workspacePath of vecCopied(lockfile.workspacePaths.getValues<[u64], Vec<SemverStringString>, [u64]>()).all()) {
      const path = pinned(Buf.of(stringSlice(workspacePath, lockfile.buffers.stringBytes.bytes())));
      const workspaceRoot = importerPackageJson(manager, log, path.bytes());
      const name = getStr(workspaceRoot, letters("name"));
      if (name === null) throw new ThrownMigratePnpmLockfileError(MigratePnpmLockfileError.InvalidPnpmLockfile);
      pushWorkspaceDependency(lockfile, name, path.bytes());
    }
  }
  takeAppendedDependencies(lockfile, pkg, off);
}

/**
 * pnpm's allow-list of packages that may run lifecycle scripts, i.e. bun's `trustedDependencies`.
 * Returns whether `list` is an array. An empty array counts, because it means that no package may
 * run scripts, even though `asArray` returns `null` for it.
 */
function collectOnlyBuiltDependencies(list: Expr, out: Pinned<Vec<Bytes>>): boolean {
  const items = list.asArray();
  if (items === null) return list.isArray();
  let arrayIterator = items;
  for (;;) {
    const ref = new Ref<ArrayIterator>(arrayIterator);
    const item = arrayIteratorNext(ref);
    arrayIterator = ref.value;
    if (item === null) break;
    const name = asStr(item);
    if (!(name !== null && name.length !== 0)) continue;
    if (!out.all().some(other => isSame(other, name))) out.push(name);
  }
  return true;
}

function addTrustedDependencies(json: Ref<Expr>, names: Lasting<Bytes[]>): boolean {
  const existing = json.value.get(letters("trustedDependencies"));
  if (existing !== null && existing.data.kind !== DataKind.EArray) return false;
  const items = pinned(vecInitCapacity<Expr>(names.length));
  const existingItems = existing !== null ? existing.asArray() : null;
  if (existingItems !== null) {
    let existingItems2 = existingItems;
    for (;;) {
      const ref = new Ref<ArrayIterator>(existingItems2);
      const item = arrayIteratorNext(ref);
      existingItems2 = ref.value;
      if (item === null) break;
      vecAppend(items, item);
    }
  }
  const existingLen = vecLenU32(items);
  for (const name of names) {
    if (
      !vecSlice<Vec<Expr>, Expr>(items).some(x => {
        const str = asStr(x);
        return str !== null && isSame(str, name);
      })
    ) {
      vecAppend(items, Expr.init(pinned(EString.init(name)), LOC_EMPTY, ownIntoDataStore));
    }
  }
  if (existing !== null && vecLenU32(items) === existingLen) return false;
  eObjectMut(json).put(letters("trustedDependencies"), arrayExpr(items));
  return true;
}

function arrayExpr(items: Pinned<Vec<Expr>>): Expr {
  "use inline";
  const isSingleLine = vecLenU32(items) === 1;
  return Expr.init(
    new EArray(
      items.moved(),
      /* commaAfterSpread */ LOC_EMPTY,
      isSingleLine,
      /* isParenthesized */ false,
      /* wasOriginallyMacro */ false,
      /* closeBracketLoc */ LOC_EMPTY,
    ),
    LOC_EMPTY,
    ownIntoDataStore,
  );
}

/**
 * Used when no pnpm-lock.yaml was migrated. A `workspaces` field in the root means the config was
 * already migrated.
 */
export function migratePnpmWorkspaceConfig(manager: PackageManager): void {
  if (!existsZ(zStrFromSliceWithNul(letters("pnpm-workspace.yaml\u0000")))) return;
  const log = logMut(manager);
  const rootPkgJson = rootPackageJson(manager, log);
  if (rootPkgJson === null) return;
  if (rootPkgJson.root.get(letters("workspaces")) !== null) return;
  updatePackageJsonAfterMigration(null, manager, log, StringArrayHashMap.default2<Pinned<Vec<Bytes>>>());
}

/** Edits the cached root package.json. `writeMigrated` writes it if the lockfile is saved. */
function updatePackageJsonAfterMigration(
  lockfile: Lockfile | null,
  manager: PackageManager,
  log: Log,
  patches: Pinned<StringArrayHashMap<Pinned<Vec<Bytes>>>>,
): void {
  const silent = logLevelIsSilent(manager.options.logLevel);
  const rootPkgJson = rootPackageJson(manager, log);
  if (rootPkgJson === null) return;
  let json = rootPkgJson.root;
  if (!json.isObject()) return;
  const copied = pinned(new Vec<string>());
  const trustedNames = pinned(new Vec<Bytes>());
  let pnpmOnlyBuiltDeps: boolean = false;
  let workspaceOnlyBuiltDeps: boolean = false;
  // Copied instead of moved, because pnpm keeps reading this block and Bun only reads the
  // root-level fields.
  const pnpmObj = json.getObject(letters("pnpm"));
  if (pnpmObj !== null) {
    const overrides = pnpmObj.get(letters("overrides"));
    if (overrides !== null && isNonEmptyObject(overrides)) {
      const ref = new Ref<Expr>(json);
      const result = copyIntoRoot(ref, letters("overrides"), overrides, null);
      json = ref.value;
      if (result) copied.push("copied pnpm.overrides to overrides");
    }
    const patched = pnpmObj.get(letters("patchedDependencies"));
    if (patched !== null && isNonEmptyObject(patched)) {
      const ref = new Ref<Expr>(json);
      const result = copyIntoRoot(ref, letters("patchedDependencies"), patched, patches);
      json = ref.value;
      if (result) copied.push("copied pnpm.patchedDependencies to patchedDependencies");
    }
    const extensions = pnpmObj.get(letters("packageExtensions"));
    if (extensions !== null && isNonEmptyObject(extensions)) {
      const ref = new Ref<Expr>(json);
      const result = copyIntoRoot(ref, letters("packageExtensions"), extensions, null);
      json = ref.value;
      if (result) copied.push("copied pnpm.packageExtensions to packageExtensions");
    }
    const onlyBuilt = pnpmObj.get(letters("onlyBuiltDependencies"));
    if (onlyBuilt !== null) pnpmOnlyBuiltDeps = collectOnlyBuiltDependencies(onlyBuilt, trustedNames);
  }
  let workspacePaths: Pinned<Vec<Bytes>> | null = null;
  let catalogObj: Expr | null = null;
  let catalogsObj: Expr | null = null;
  let workspaceOverridesObj: Expr | null = null;
  let workspacePatchedDepsObj: Expr | null = null;
  let workspaceExtensionsObj: Expr | null = null;
  const contents = caught((): Pinned<Buf> => File.readFromFd(fdCwd(), letters("pnpm-workspace.yaml")), ThrownSysErrorError);
  if (!(contents instanceof ThrownSysErrorError)) {
    // Quoted and block scalars are copied into the parse arena, which outlives the print.
    const contents2 = allocSliceCopy2(contents.bytes());
    const yamlSource = pinned(Source.initPathString(letters("pnpm-workspace.yaml"), contents2));
    const wsRoot = caught(() => yamlParse(yamlSource, log, CyclicAliases.Reject), ThrownYamlParseError);
    if (wsRoot instanceof ThrownYamlParseError) {
      const err = wsRoot.error;
      // A syntax error is in `log` already.
      if (err === YamlParseError.StackOverflow) log.addError(null, LOC_EMPTY, letters("pnpm-workspace.yaml is nested too deeply"));
    } else {
      const letters2 = wsRoot.get(letters("packages"));
      const packages = letters2 !== null ? letters2.asArray() : null;
      if (packages !== null) {
        let packages2 = packages;
        const paths = pinned(new Vec<Bytes>());
        for (;;) {
          const ref = new Ref<ArrayIterator>(packages2);
          const packagePath = arrayIteratorNext(ref);
          packages2 = ref.value;
          if (packagePath === null) break;
          const str = asStr(packagePath);
          if (str !== null) paths.push(str);
        }
        workspacePaths = paths;
      }
      const stringsOf2 = (field: string): Expr | null => {
        const map = wsRoot.getObject(bytesNear(field));
        if (map === null) return null;
        let skipped: usize = 0;
        const ref = new Ref<usize>(skipped);
        const strings = stringEntries(contents2, map, field === "catalogs", ref);
        skipped = ref.value;
        if (skipped > 0 && !silent) {
          const p = skipped;
          printTintedTo(
            Destination.Stderr,
            c => `${c.yellow}warn${c.r}${c.d}:${c.r} skipping non-string entries of "${field}" in pnpm-workspace.yaml (${p})\n`,
          );
          flush();
        }
        return isNonEmptyObject(strings) ? strings : null;
      };
      catalogObj = stringsOf2("catalog");
      catalogsObj = stringsOf2("catalogs");
      // The migrated root skips `Package.parse`, which would record these catalogs.
      if (lockfile !== null) {
        const catalogs = lockfile.catalogs;
        const room = pinned(new SemverStringBuf(lockfile.buffers.stringBytes, lockfile.stringPool));
        catalogs.putMissingFromPnpmWorkspace(catalogObj, catalogsObj, room);
      }
      workspaceOverridesObj = stringsOf2("overrides");
      workspacePatchedDepsObj = stringsOf2("patchedDependencies");
      const extensions = wsRoot.getObject(letters("packageExtensions"));
      if (extensions !== null) {
        const expr = extensionEntries(contents2, extensions);
        workspaceExtensionsObj = isNonEmptyObject(expr) ? expr : null;
      }
      const onlyBuilt = wsRoot.get(letters("onlyBuiltDependencies"));
      if (onlyBuilt !== null) workspaceOnlyBuiltDeps = collectOnlyBuiltDependencies(onlyBuilt, trustedNames);
    }
  }
  if (catalogObj === null && catalogsObj === null) {
    if (workspacePaths !== null) {
      const ref = new Ref<Expr>(json);
      const workspacesObj = eObjectMut(ref);
      json = ref.value;
      workspacesObj.put(letters("workspaces"), pathsArray(workspacePaths.all()));
      copied.push("copied pnpm-workspace.yaml to workspaces");
    }
  } else {
    // An existing `workspaces` array is replaced by the object form.
    const existing = json.getObject(letters("workspaces"));
    let workspaces: Expr = existing ?? emptyObject();
    const ref = new Ref<Expr>(workspaces);
    const workspacesObj = eObjectMut(ref);
    workspaces = ref.value;
    if (workspacePaths !== null && workspacePaths.length !== 0) workspacesObj.put(letters("packages"), pathsArray(workspacePaths.all()));
    if (catalogObj !== null) workspacesObj.put(letters("catalog"), catalogObj);
    if (catalogsObj !== null) workspacesObj.put(letters("catalogs"), catalogsObj);
    if (existing === null) {
      const ref = new Ref<Expr>(json);
      const objectMut = eObjectMut(ref);
      json = ref.value;
      objectMut.put(letters("workspaces"), workspaces);
    }
    copied.push("copied pnpm-workspace.yaml to workspaces");
  }
  if (workspaceOverridesObj !== null) {
    const ref = new Ref<Expr>(json);
    const intoRoot = copyIntoRoot(ref, letters("overrides"), workspaceOverridesObj, null);
    json = ref.value;
    if (intoRoot) copied.push("copied pnpm-workspace.yaml overrides to overrides");
  }
  if (workspacePatchedDepsObj !== null) {
    const ref = new Ref<Expr>(json);
    const intoRoot = copyIntoRoot(ref, letters("patchedDependencies"), workspacePatchedDepsObj, patches);
    json = ref.value;
    if (intoRoot) copied.push("copied pnpm-workspace.yaml patchedDependencies to patchedDependencies");
  }
  if (workspaceExtensionsObj !== null) {
    const ref = new Ref<Expr>(json);
    const intoRoot = copyIntoRoot(ref, letters("packageExtensions"), workspaceExtensionsObj, null);
    json = ref.value;
    if (intoRoot) copied.push("copied pnpm-workspace.yaml packageExtensions to packageExtensions");
  }
  if (pnpmOnlyBuiltDeps || workspaceOnlyBuiltDeps) {
    const ref = new Ref<Expr>(json);
    const trustedDependencies = addTrustedDependencies(ref, trustedNames.all());
    json = ref.value;
    if (trustedDependencies) {
      if (pnpmOnlyBuiltDeps) copied.push("copied pnpm.onlyBuiltDependencies to trustedDependencies");
      if (workspaceOnlyBuiltDeps) copied.push("copied pnpm-workspace.yaml onlyBuiltDependencies to trustedDependencies");
    }
  }
  if (copied.length === 0) return;
  // The spliced-in nodes live in `bump` and the AST store: the cache entry must own its tree.
  saveEntry(rootPkgJson, json, log);
  recordMigrated(manager, WorkspaceTarget.root(), copied);
}

function emptyObject(): Expr {
  return Expr.init(EObject.default2(), LOC_EMPTY, ownIntoDataStore);
}

/**
 * Returns the entries of the YAML `map` that package.json can represent: scalar keys and values,
 * as written.
 */
function stringEntries(source: Bytes, map: Expr, named: boolean, skipped: Ref<usize>): Expr {
  const properties = pinned(vecInitCapacity<Pinned<Property>>(map.propertyCount()));
  const data = map.data;
  const properties2: Lasting<Pinned<Property>[]> =
    data.kind === DataKind.EObject ? storeRefAsPtr<EObject>(data.value)!.properties.all() : [];
  for (const item of properties2) {
    const f = (p: Pinned<Property>): [Expr, Expr] | null => {
      const key = p.key;
      if (key === null) return null;
      const expr = p.value;
      if (expr === null) return null;
      return [key, expr];
    };
    const expr = f(item);
    if (expr === null) continue;
    const [key, map] = expr;
    const f2 = (scalar: Expr): Expr | null => {
      const text = scalarText(source, scalar);
      const bytes = text !== null ? (scalar.data.kind !== DataKind.ENull ? text : null) : null;
      if (bytes === null) return null;
      return Expr.init(pinned(EString.init(bytes)), scalar.loc, ownIntoDataStore);
    };
    const key2 = f2(key);
    const data = map.data;
    let value: Expr | null;
    if (data.kind === DataKind.EObject && named) {
      value = stringEntries(source, map, false, skipped);
    } else if (named) {
      value = null;
    } else {
      const f3 = (scalar: Expr): Expr | null => {
        const text = scalarText(source, scalar);
        const bytes = text !== null ? (scalar.data.kind !== DataKind.ENull ? text : null) : null;
        if (bytes === null) return null;
        return Expr.init(pinned(EString.init(bytes)), scalar.loc, ownIntoDataStore);
      };
      value = f3(map);
    }
    if (key2 === null || value === null) {
      skipped.value++;
      continue;
    }
    vecAppend2(
      properties,
      pinned(
        new Property(
          /* initializer */ null,
          PropertyKind.Normal,
          /* flags */ PROPERTY_NONE,
          /* classStaticBlock */ null,
          /* tsDecorators */ [],
          key2,
          value,
          { kind: MetadataKind.MNone },
        ),
      ),
    );
  }
  return Expr.init(
    new EObject(
      properties.moved(),
      /* commaAfterSpread */ LOC_EMPTY,
      /* isSingleLine */ false,
      /* isParenthesized */ false,
      /* wasOriginallyMacro */ false,
      /* closeBraceLoc */ LOC_EMPTY,
    ),
    map.loc,
    ownIntoDataStore,
  );
}

/**
 * Like `stringEntries`, but for `packageExtensions`: rule -> group -> name -> range, plus
 * optional peers.
 */
function extensionEntries(source: Bytes, map: Expr): Expr {
  let rules = emptyObject();
  const data = map.data;
  const properties: Lasting<Pinned<Property>[]> =
    data.kind === DataKind.EObject ? storeRefAsPtr<EObject>(data.value)!.properties.all() : [];
  for (const property of properties) {
    const f = (p: Pinned<Property>): [Expr, Expr] | null => {
      const key = p.key;
      if (key === null) return null;
      const expr = p.value;
      if (expr === null) return null;
      return [key, expr];
    };
    const expr = f(property);
    if (expr === null) continue;
    const [key, value] = expr;
    const key2 = scalarText(source, key);
    if (!(key2 !== null && isNonEmptyObject(value))) continue;
    let rule = emptyObject();
    for (const group of [letters("dependencies"), letters("optionalDependencies"), letters("peerDependencies")] as const) {
      const ranges = value.getObject(group);
      if (ranges !== null) {
        const ranges2 = stringEntries(source, ranges, false, new Ref<usize>(0));
        const ref = new Ref<Expr>(rule);
        const result = eObjectMut(ref);
        rule = ref.value;
        result.put(group, ranges2);
      }
    }
    let meta = emptyObject();
    for (const peer of optionalNames(source, value, letters("peerDependenciesMeta")).all()) {
      let optional = emptyObject();
      const yes = Expr.init<boolean>(true, LOC_EMPTY, booleanIntoDataStore);
      const ref = new Ref<Expr>(optional);
      const result = eObjectMut(ref);
      optional = ref.value;
      result.put(letters("optional"), yes);
      const ref2 = new Ref<Expr>(meta);
      const objectMut = eObjectMut(ref2);
      meta = ref2.value;
      objectMut.put(peer, optional);
    }
    if (isNonEmptyObject(meta)) {
      const ref = new Ref<Expr>(rule);
      const result = eObjectMut(ref);
      rule = ref.value;
      result.put(letters("peerDependenciesMeta"), meta);
    }
    const ref = new Ref<Expr>(rules);
    const result = eObjectMut(ref);
    rules = ref.value;
    result.put(key2, rule);
  }
  return rules;
}

function isNonEmptyObject(expr: Expr): boolean {
  "use inline";
  const data = expr.data;
  if (data.kind === DataKind.EObject && storeRefAsPtr<EObject>(data.value)!.properties.length !== 0) return true;
  return false;
}

/** `false` if `field` is not an object. With `patches`, a bare `name` key becomes `name@version`. */
function copyIntoRoot(json: Ref<Expr>, field: Bytes, src: Expr, patches: Pinned<StringArrayHashMap<Pinned<Vec<Bytes>>>> | null): boolean {
  const dest = json.value.get(field);
  if (dest !== null && !dest.isObject()) return false;
  let expr: Expr;
  if (dest !== null) {
    expr = dest;
  } else {
    const dest = emptyObject();
    eObjectMut(json).put(field, dest);
    expr = dest;
  }
  let dest2 = expr;
  const data = src.data;
  const properties: Lasting<Pinned<Property>[]> =
    data.kind === DataKind.EObject ? storeRefAsPtr<EObject>(data.value)!.properties.all() : [];
  for (const property of properties) {
    const f = (p: Pinned<Property>): [Expr, Expr] | null => {
      const key = p.key;
      if (key === null) return null;
      const expr = p.value;
      if (expr === null) return null;
      return [key, expr];
    };
    const expr = f(property);
    if (expr === null) continue;
    const [key, value] = expr;
    const key2 = asStr(key);
    if (key2 === null) continue;
    const found = patches !== null ? patches.get(key2) : null;
    if (found === null) {
      const ref = new Ref<Expr>(dest2);
      const result = eObjectMut(ref);
      dest2 = ref.value;
      result.put(key2, value);
      continue;
    }
    for (const key of found.all()) {
      const ref = new Ref<Expr>(dest2);
      const result = eObjectMut(ref);
      dest2 = ref.value;
      result.put(dataStoreDupeStr(key), value);
    }
  }
  return true;
}

function pathsArray(paths: Lasting<Bytes[]>): Expr {
  const items = pinned(vecInitCapacity<Expr>(paths.length));
  for (const path of paths) vecAppend(items, Expr.init(pinned(EString.init(path)), LOC_EMPTY, ownIntoDataStore));
  return arrayExpr(items);
}

export class ThrownMigratePnpmLockfileError {
  constructor(readonly error: MigratePnpmLockfileError) {}
}

function viaResolutionFromPnpmLockfileError<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownResolutionFromPnpmLockfileError)) throw e;
    throw new ThrownMigratePnpmLockfileError(migratePnpmLockfileErrorFromResolutionFromPnpmLockfileError(e.error));
  }
}

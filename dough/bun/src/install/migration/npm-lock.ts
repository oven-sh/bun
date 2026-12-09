"use on demand";
"use among threads";
import { Buf, stripPrefix, stripPrefixBytes, stripSuffix } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, cut, isSame, startsWithText } from "../../../rust/bytes.ts";
import { Ref, caught, orderOf, unreachable } from "../../../rust/core.ts";
import { formatted } from "../../../rust/formatting.ts";
import { positionFrom } from "../../../rust/lists.ts";
import { Vec, filled, pinned, vecOf } from "../../../rust/vec.ts";
import { ch, letters, subarray, u64 } from "dough";
import { Scripts } from "../../ahead.ts";
import {
  type JsonValue,
  JsonValueKind,
  type ObjectJSON,
  type PropertyJSON,
  jsonValueAsArray,
  jsonValueAsObject,
  jsonValueAsStr,
} from "../../ast/e.ts";
import { LOC_EMPTY, type Log, Source } from "../../ast/index.ts";
import { escapeControlCharsFmt_BStr, escapeControlCharsFmt_RedactedBStr, forTerminal } from "../../bun-core/fmt.ts";
import { withoutTrailingSlash } from "../../bun-core/index.ts";
import { Destination, printTintedTo } from "../../bun-core/output.ts";
import { immutableLastIndexOfChar, indexOf, indexOfCharUsize, lastIndexOf } from "../../bun-core/string/immutable.ts";
import type { Fd } from "../../bun-core/util.ts";
import { StringArrayHashMap, StringHashMap } from "../../collections/array-hash-map.ts";
import { DynamicBitSet } from "../../collections/bit-set.ts";
import { sortSliceUnstableBy } from "../../collections/index-sort.ts";
import { OfBytes3, OfU162, OfU163 } from "../../common/manuals.ts";
import {
  ARCHITECTURE_ALL,
  BEHAVIOR_BUNDLED,
  BEHAVIOR_OPTIONAL,
  BEHAVIOR_PEER,
  BEHAVIOR_WORKSPACE,
  type Behavior,
  DEPENDENCY_GROUP_DEPENDENCIES,
  DEPENDENCY_GROUP_DEV,
  DEPENDENCY_GROUP_OPTIONAL,
  DEPENDENCY_GROUP_PEER,
  Dependency,
  type DependencyGroup,
  DependencyVersion,
  DependencyVersionTag,
  DependencyVersionValueKind,
  ExternalSlice,
  INVALID_PACKAGE_ID,
  LIBC_NONE,
  type Libc,
  type NegatableResolverHooksLibc,
  OPERATING_SYSTEM_ALL,
  type Repository,
  VersionedURLType,
  architectureNONE,
  behaviorIsOptionalPeer,
  behaviorIsPeer,
  libcNONE,
  negatable,
  negatableApply,
  negatable_ResolverHooksLibc,
} from "../../install-types/resolver-hooks.ts";
import { Bin, Tag, binTargetEscapesPackageDir, valueInitFile, valueInitNamedFile } from "../bin.ts";
import { dependencyParse, dependencyVersionTagInfer, parseWithTag } from "../dependency.ts";
import { ErrorKind, ThrownInstallErrorError } from "../error.ts";
import { HostProvider, HostedGitInfo, ThrownHostedGitInfoError } from "../hosted-git-info.ts";
import { Origin } from "../index.ts";
import { Integrity, tagIsSupported } from "../integrity.ts";
import type { Lockfile } from "../lockfile.ts";
import { urlIsUnderRegistry } from "../lockfile/bun.lock.ts";
import {
  Package,
  multiArrayListItemsDependenciesMut,
  multiArrayListItemsMeta,
  multiArrayListItemsMetaMut,
  multiArrayListItemsResolution,
  multiArrayListItemsResolutionMut,
  multiArrayListItemsResolutionsMut,
} from "../lockfile/package.ts";
import { HasInstallScript, Meta } from "../lockfile/package/meta.ts";
import { WorkspaceMap } from "../lockfile/package/workspace-map.ts";
import { packageNameFromPath, parseRootOverrides, pkgFlagIsTrue, stringHash } from "../migration.ts";
import { DEFAULT_URL } from "../npm.ts";
import { enableFrozenLockfile, logLevelIsSilent, logLevelIsVerbose } from "../package-manager/package-manager-options.ts";
import { scopeForPackageName } from "../package-manager/package-manager-resolution.ts";
import type { PackageManager } from "../package-manager/process-dependency-list.ts";
import { isSafeResolvedTag, repositoryParseAppendGit } from "../repository.ts";
import { ResolutionType, TAG_Folder, TAG_Npm, TAG_Root, TAG_Workspace, TaggedValueKind, tagCanEnqueueInstallTask } from "../resolution.ts";
import { flush } from "../../model/core/output.ts";
import { initMap } from "../../model/install/bin-real.ts";
import { parse } from "../../model/install/integrity.ts";
import { ThrownParsersErrorError } from "../../parsers/error.ts";
import { JSONOptions, type JsonResult, PACKAGE_JSON_OPTS, parsePackageJsonUtf8WithOpts } from "../../parsers/json.ts";
import { dirnameOrRoot } from "../../paths/index.ts";
import { GenericPath } from "../../paths/path.ts";
import { SemverStringBuf, type SemverStringString, stringIsEmpty, stringSlice, stringSliced } from "../../semver/index.ts";
import { versionTypeParse } from "../../semver/version.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import { File } from "../../sys/file.ts";
import { RDONLY } from "../../sys/index.ts";

const DEPENDENCY_GROUPS: [DependencyGroup, DependencyGroup, DependencyGroup, DependencyGroup] = [
  DEPENDENCY_GROUP_DEPENDENCIES,
  DEPENDENCY_GROUP_DEV,
  DEPENDENCY_GROUP_OPTIONAL,
  DEPENDENCY_GROUP_PEER,
];

const enum BundleKind {
  None,
  All,
  Names,
}
type Bundle =
  | { readonly kind: BundleKind.None }
  | { readonly kind: BundleKind.All }
  | { readonly kind: BundleKind.Names; readonly value: Pinned<StringArrayHashMap<true>> };

function bundleContains(self: Bundle, name: Bytes): boolean {
  switch (self.kind) {
    case BundleKind.None:
      return false;
    case BundleKind.All:
      return true;
    case BundleKind.Names:
      return self.value.containsKey(name);
  }
}

function parseBundle(pkg: ObjectJSON): Bundle | ThrownInstallErrorError {
  const expr = pkg.get(letters("bundleDependencies")) ?? pkg.get(letters("bundledDependencies"));
  if (expr === null) return { kind: BundleKind.None };
  if (expr.kind === JsonValueKind.Boolean && expr.value) return { kind: BundleKind.All };
  if (expr.kind === JsonValueKind.Boolean && !expr.value) return { kind: BundleKind.None };
  const arr = jsonValueAsArray(expr);
  if (arr === null) return new ThrownInstallErrorError({ kind: ErrorKind.InvalidNPMLockfile });
  const items = arr.items();
  const names = pinned(StringArrayHashMap.withCapacity<true>(items.length));
  for (const item of items) {
    const name = jsonValueAsStr(item);
    if (name === null) return new ThrownInstallErrorError({ kind: ErrorKind.InvalidNPMLockfile });
    names.putAssumeCapacityTrue(name, true);
  }
  return { kind: BundleKind.Names, value: names };
}

/** npm copies `os`, `cpu` and `libc` from package.json as they are, so each can be a single string. */
function parsePlatformList<OfT extends { lookupName(key: Bytes): u16 | null; ALL_VALUE(): U; ALL(): U }, U extends number>(
  value: JsonValue | null,
  absent: u16,
  ofT: OfT,
): u16 | ThrownInstallErrorError {
  if (value === null) return absent;
  const list = pinned(negatable(architectureNONE()));
  const s = jsonValueAsStr(value);
  if (s !== null) {
    list.withApply(s, ofT.lookupName);
    return list.combine<U>(ofT.ALL_VALUE, ofT.ALL);
  }
  const arr = jsonValueAsArray(value);
  if (arr === null) return new ThrownInstallErrorError({ kind: ErrorKind.InvalidNPMLockfile });
  for (const item of arr.items()) {
    const s = jsonValueAsStr(item);
    if (s === null) return new ThrownInstallErrorError({ kind: ErrorKind.InvalidNPMLockfile });
    list.withApply(s, ofT.lookupName);
  }
  return list.combine<U>(ofT.ALL_VALUE, ofT.ALL);
}

/** npm copies `os`, `cpu` and `libc` from package.json as they are, so each can be a single string. */
function parsePlatformList_ResolverHooksLibc(value: JsonValue | null, absent: Libc): Libc | ThrownInstallErrorError {
  if (value === null) return absent;
  let list = negatable_ResolverHooksLibc(libcNONE());
  const s = jsonValueAsStr(value);
  if (s !== null) {
    const ref = new Ref<NegatableResolverHooksLibc>(list);
    negatableApply(ref, s);
    list = ref.value;
    return list.combine();
  }
  const arr = jsonValueAsArray(value);
  if (arr === null) return new ThrownInstallErrorError({ kind: ErrorKind.InvalidNPMLockfile });
  for (const item of arr.items()) {
    const s = jsonValueAsStr(item);
    if (s === null) return new ThrownInstallErrorError({ kind: ErrorKind.InvalidNPMLockfile });
    const ref = new Ref<NegatableResolverHooksLibc>(list);
    negatableApply(ref, s);
    list = ref.value;
  }
  return list.combine();
}

function entryObject(entry: Pinned<PropertyJSON>): ObjectJSON {
  "use inline";
  const pkg = jsonValueAsObject(entry.value);
  if (pkg === null) unreachable();
  return pkg;
}

function parentDir(dir: Bytes): Bytes {
  const i = lastIndexOf(dir, letters("node_modules/"));
  if (i !== null) {
    const enclosing = cut(dir, 0, i);
    return stripSuffix(enclosing, "/") ?? enclosing;
  }
  const i2 = immutableLastIndexOfChar(dir, ch("/"));
  if (i2 !== null) return cut(dir, 0, i2);
  return NOTHING;
}

/** The part of package-lock key `path` below key `dir`, if it is strictly inside it. */
function pathInside(dir: Bytes, path: Bytes): Bytes | null {
  "use inline";
  const rest = stripPrefixBytes(path, dir);
  if (rest === null) return null;
  const rest2 = stripPrefix(rest, "/");
  return rest2 !== null && rest2.length !== 0 && !binTargetEscapesPackageDir(rest2) ? rest2 : null;
}

/**
 * A folder inside a dependent that's installed from the cache. The installer reads its path
 * relative to the package.
 */
class FolderInDependent implements Value {
  constructor(
    readonly path: Bytes,
    /** The fallback name, like in a fresh resolve. npm writes these entries without a name. */
    readonly alias: Bytes,
  ) {}
}

class Migrator implements Value {
  constructor(
    readonly this_: Lockfile,
    readonly manager: PackageManager,
    readonly entries: Lasting<PropertyJSON[]>,
    readonly workspaceMap: Pinned<WorkspaceMap> | null,
    readonly index: Inline<Pinned<StringHashMap<u32, Vec<u32>, typeof OfBytes3>>>,
    readonly linkEntries: Inline<Pinned<DynamicBitSet>>,
    readonly shadowed: Inline<Pinned<DynamicBitSet>>,
    readonly skippedExternal: Inline<Pinned<DynamicBitSet>>,
    /** Targets the root or a workspace depends on directly. */
    readonly localDeclared: Inline<Pinned<DynamicBitSet>>,
    readonly entryPackageIds: Inline<Pinned<Vec<u32>>>,
    readonly queue: Inline<Pinned<Vec<[u32, u32]>>>,
    readonly probe: Inline<Pinned<Buf>>,
    readonly url: Inline<Pinned<Buf>>,
    public patched: string,
    /**
     * Indexes of the entries that have no integrity and whose tarball URL is under neither the
     * configured registry nor the default one.
     */
    readonly unverifiable: Inline<Pinned<Vec<u32>>>,
    readonly silent: boolean,
    readonly verbose: boolean,
    /** `npm-shrinkwrap.json` or `package-lock.json`, for warnings. */
    readonly lockfileName: string,
  ) {}

  buildIndex(this: Pinned<Migrator>): true | ThrownInstallErrorError {
    const entries = this.entries;
    for (let j = 0; j < entries.length; j++) {
      const entry = entries[j];
      const pkg = jsonValueAsObject(entry.value);
      if (pkg === null) return new ThrownInstallErrorError({ kind: ErrorKind.InvalidNPMLockfile });
      const key = entry.key;
      if (pkg.get(letters("link")) !== null) {
        this.linkEntries.set(j);
        this.index.put<typeof OfBytes3>(key, j >>> 0);
        continue;
      }
      if (pkgFlagIsTrue(pkg, letters("extraneous"))) continue;
      this.index.put<typeof OfBytes3>(key, j >>> 0);
    }
    let isSet = this.linkEntries.isSet(0);
    if (!isSet) {
      const x = this.index.inner.get(NOTHING);
      isSet = !(x !== null && x === 0);
    }
    if (isSet) return new ThrownInstallErrorError({ kind: ErrorKind.InvalidNPMLockfile });
    return true;
  }

  buildOrGet(this: Pinned<Migrator>, j: u32, viaLink: boolean, hint: DependencyVersionTag): u32 | ThrownInstallErrorError {
    "use inline";
    const existing = this.entryPackageIds.room[j];
    if (existing !== INVALID_PACKAGE_ID) return existing;
    const result = this.buildPackage(j, viaLink, hint, null);
    if (result instanceof ThrownInstallErrorError) return result;
    return result;
  }

  buildPackage(
    this: Pinned<Migrator>,
    j: u32,
    viaLink: boolean,
    hint: DependencyVersionTag,
    folderInDependent: FolderInDependent | null,
  ): u32 | ThrownInstallErrorError {
    const entries = this.entries;
    const entry = entries[j];
    const pkg = entryObject(entry);
    const key = entry.key;
    const workspaceEntry = j === 0 ? null : this.workspaceMap !== null ? this.workspaceMap.get(key) : null;
    let name: Bytes;
    if (workspaceEntry !== null) {
      name = workspaceEntry.name;
    } else {
      const jsonValue = pkg.get(letters("name"));
      const setName = jsonValue !== null ? jsonValueAsStr(jsonValue) : null;
      if (setName !== null) name = setName;
      else if (folderInDependent !== null) name = folderInDependent.alias;
      else name = packageNameFromPath(key);
    }
    const nameHash = stringHash(name);
    const nameString = this.this_.stringBuf().appendWithHash(name, nameHash);
    if (!this.silent) {
      const p = pkg.get(letters("patched"));
      if (p !== null && !(p.kind === JsonValueKind.Boolean && !p.value)) {
        if (this.patched !== "") this.patched += ", ";
        const name2 = name;
        this.patched = this.patched + `"${formatted(f => escapeControlCharsFmt_BStr(name2, f))}"`;
      }
    }
    const origin = j === 0 ? Origin.Local : Origin.Npm;
    const arch = parsePlatformList<typeof OfU162, 4094>(pkg.get(letters("cpu")), ARCHITECTURE_ALL, OfU162);
    if (arch instanceof ThrownInstallErrorError) return arch;
    const os = parsePlatformList<typeof OfU163, 510>(pkg.get(letters("os")), OPERATING_SYSTEM_ALL, OfU163);
    if (os instanceof ThrownInstallErrorError) return os;
    const libc = parsePlatformList_ResolverHooksLibc(pkg.get(letters("libc")), LIBC_NONE);
    if (libc instanceof ThrownInstallErrorError) return libc;
    const manDir: SemverStringString = [0n];
    const h = pkg.get(letters("hasInstallScript"));
    let hasInstallScript: HasInstallScript;
    if (h !== null) {
      if (h.kind !== JsonValueKind.Boolean) return new ThrownInstallErrorError({ kind: ErrorKind.InvalidNPMLockfile });
      if (h.value) hasInstallScript = HasInstallScript.True;
      else hasInstallScript = HasInstallScript.False;
    } else {
      hasInstallScript = HasInstallScript.False;
    }
    const integrity = pkg.get(letters("integrity"));
    let integrity2: Pinned<Integrity>;
    if (integrity !== null) {
      const buf = jsonValueAsStr(integrity);
      if (buf === null) return new ThrownInstallErrorError({ kind: ErrorKind.InvalidNPMLockfile });
      integrity2 = parse(buf);
    } else {
      integrity2 = Integrity.default();
    }
    const meta = pinned(new Meta(origin, arch, os, libc, INVALID_PACKAGE_ID, manDir, integrity2.moved(), hasInstallScript));
    const res = this.entryResolution(
      j,
      pkg,
      key,
      name,
      nameString,
      nameHash,
      workspaceEntry !== null,
      viaLink,
      hint,
      folderInDependent !== null ? folderInDependent.path : null,
    );
    if (res instanceof ThrownInstallErrorError) return res;
    if (res.tag === TAG_Npm) {
      const buf = this.this_.buffers.stringBytes.bytes();
      const url = stringSlice(res.npm().url, buf);
      const configuredRegistry = scopeForPackageName(this.manager, name).url.href;
      if (
        !urlIsUnderRegistry(url, configuredRegistry) &&
        !urlIsUnderRegistry(url, bytesNear(DEFAULT_URL)) &&
        !tagIsSupported(meta.integrity.tag)
      ) {
        // A tarball from that host could not be verified. With an empty URL, the package is
        // downloaded from the configured registry instead.
        res.value.npm = res.value.npm.withUrl([0n]);
        this.unverifiable.push(j);
      }
    }
    if (j !== 0) {
      const existing = this.this_.getPackageId(nameHash, null, res);
      if (existing !== null) {
        // A bundled copy carries no `resolved`/`integrity`; a registry copy of the same version does.
        if (res.tag === TAG_Npm && tagIsSupported(meta.integrity.tag)) {
          const existingMeta = multiArrayListItemsMetaMut(this.this_.packages)[existing];
          if (!tagIsSupported(existingMeta.integrity.tag)) {
            existingMeta.integrity.become(meta.integrity);
            const next = pinned(res.copy());
            multiArrayListItemsResolutionMut(this.this_.packages)[existing] = next;
          }
        }
        if (folderInDependent === null) this.entryPackageIds.room[j] = existing;
        this.shadow(j);
        return existing;
      }
    }
    const id = this.this_.packages.len >>> 0;
    meta.id = id;
    const binValue = Migrator.parseBin(this.this_, pkg, name);
    if (binValue instanceof ThrownInstallErrorError) return binValue;
    const row = pinned(
      new Package<u64>(
        nameString,
        nameHash,
        res.copy(),
        /* dependencies */ ExternalSlice.default2(),
        /* resolutions */ ExternalSlice.default2(),
        meta.copy(),
        binValue,
        Scripts.default(),
      ),
    );
    this.this_.packages.name.push(row.name);
    this.this_.packages.nameHash.push(row.nameHash);
    this.this_.packages.resolution.push(row.resolution.copy());
    this.this_.packages.dependencies.push(row.dependencies);
    this.this_.packages.resolutions.push(row.resolutions);
    this.this_.packages.meta.push(row.meta.copy());
    this.this_.packages.bin.push(row.bin);
    this.this_.packages.scripts.push(row.scripts);
    this.this_.packages.len++;
    this.this_.getOrPutId(id, nameHash);
    this.queue.push([j, id]);
    // `buildOrGet` must keep handing other dependents the entry-key build.
    if (folderInDependent === null) this.entryPackageIds.room[j] = id;
    else this.shadowed.set(j);
    return id;
  }

  static parseBin(this_: Lockfile, pkg: ObjectJSON, name: Bytes): Bin | ThrownInstallErrorError {
    const bin = pkg.get(letters("bin"));
    if (bin === null) return Bin.init();
    const binObj = jsonValueAsObject(bin);
    if (binObj === null) return new ThrownInstallErrorError({ kind: ErrorKind.InvalidNPMLockfile });
    const binProps = binObj.properties();
    const sb = pinned(new SemverStringBuf(this_.buffers.stringBytes, this_.stringPool));
    if (binProps.length === 0) return Bin.init();
    if (binProps.length === 1) {
      const prop = binProps[0];
      const key = prop.key;
      const scriptValue = jsonValueAsStr(prop.value);
      if (scriptValue === null) return new ThrownInstallErrorError({ kind: ErrorKind.InvalidNPMLockfile });
      if (isSame(key, name)) return new Bin(Tag.File, valueInitFile(sb.append(scriptValue)));
      return new Bin(Tag.NamedFile, valueInitNamedFile([sb.append(key), sb.append(scriptValue)]));
    }
    const off = this_.buffers.externStrings.length;
    const len = binProps.length * 2;
    this_.buffers.externStrings.reserve(len);
    for (const binProp of binProps) {
      const key = binProp.key;
      const scriptValue = jsonValueAsStr(binProp.value);
      if (scriptValue === null) return new ThrownInstallErrorError({ kind: ErrorKind.InvalidNPMLockfile });
      const ek = sb.appendExternal(key);
      const ev = sb.appendExternal(scriptValue);
      this_.buffers.externStrings.push(ek);
      this_.buffers.externStrings.push(ev);
    }
    return new Bin(Tag.Map, initMap(ExternalSlice.new(off, len)));
  }

  entryResolution(
    this: Pinned<Migrator>,
    j: u32,
    pkg: ObjectJSON,
    key: Bytes,
    name: Bytes,
    nameString: SemverStringString,
    nameHash: u64,
    isWorkspace: boolean,
    viaLink: boolean,
    hint: DependencyVersionTag,
    pathInDependent: Bytes | null,
  ): Pinned<ResolutionType<u64>> | ThrownInstallErrorError {
    if (j === 0) return ResolutionType.init({ kind: TaggedValueKind.Root });
    if (isWorkspace) {
      const path = this.this_.stringBuf().append(key);
      return ResolutionType.init({ kind: TaggedValueKind.Workspace, value: path });
    }
    const resolved = pkg.get(letters("resolved"));
    if (resolved !== null) {
      const r = jsonValueAsStr(resolved);
      if (r === null) return new ThrownInstallErrorError({ kind: ErrorKind.InvalidNPMLockfile });
      const tag = dependencyVersionTagInfer(r);
      if (tag === DependencyVersionTag.Git || (tag as DependencyVersionTag) === DependencyVersionTag.Github) {
        const result = this.gitResolution(r, tag, nameString, nameHash, hint);
        if (result instanceof ThrownInstallErrorError) return result;
        return result;
      }
      const local = stripPrefix(r, "file:");
      if (local !== null) {
        const path = this.this_.stringBuf().append(local);
        return ResolutionType.init({ kind: TaggedValueKind.LocalTarball, value: path });
      }
      let version: Bytes | null;
      if (hint === DependencyVersionTag.Tarball) {
        version = null;
      } else {
        const v = pkg.get(letters("version"));
        if (v === null) {
          version = null;
        } else {
          const str = jsonValueAsStr(v);
          if (str === null) return new ThrownInstallErrorError({ kind: ErrorKind.InvalidNPMLockfile });
          version = str;
        }
      }
      if (version === null) {
        const url = this.this_.stringBuf().append(r);
        return ResolutionType.init({ kind: TaggedValueKind.RemoteTarball, value: url });
      }
      const result = Migrator.npmResolution(this.this_, r, version);
      if (result instanceof ThrownInstallErrorError) return result;
      return result;
    }
    if (!viaLink && indexOf(key, letters("node_modules/")) !== null && name.length !== 0) {
      const jsonValue = pkg.get(letters("version"));
      const version = jsonValue !== null ? jsonValueAsStr(jsonValue) : null;
      if (version !== null) {
        const result = this.synthesizeRegistryUrl(name, version);
        if (result instanceof ThrownInstallErrorError) return result;
        const npmResolution = Migrator.npmResolution(this.this_, this.url.bytes(), version);
        if (npmResolution instanceof ThrownInstallErrorError) return npmResolution;
        return npmResolution;
      }
    }
    const path = this.this_.stringBuf().append(pathInDependent ?? key);
    return ResolutionType.init({ kind: TaggedValueKind.Folder, value: path });
  }

  static npmResolution(this_: Lockfile, url: Bytes, version: Bytes): Pinned<ResolutionType<u64>> | ThrownInstallErrorError {
    const sb = pinned(this_.stringBuf());
    const versionString = sb.append(version);
    const sbUrl = sb.append(url);
    const version2 = pinned(versionTypeParse(stringSliced(versionString, sb.bytes.bytes()))).version.min();
    return ResolutionType.init({ kind: TaggedValueKind.Npm, value: new VersionedURLType<u64>(sbUrl, version2) });
  }

  synthesizeRegistryUrl(this: Pinned<Migrator>, name: Bytes, version: Bytes): true | ThrownInstallErrorError {
    let unscoped: Bytes;
    if (name[0] === ch("@")) {
      const slash = indexOfCharUsize(name, ch("/"));
      if (slash === null) return new ThrownInstallErrorError({ kind: ErrorKind.InvalidNPMLockfile });
      if (slash >= name.length - 1) return new ThrownInstallErrorError({ kind: ErrorKind.InvalidNPMLockfile });
      unscoped = cut(name, slash + 1);
    } else {
      unscoped = name;
    }
    const href = withoutTrailingSlash(scopeForPackageName(this.manager, name).url.href);
    const url = this.url;
    url.length = 0;
    url.reserve(href.length + 1 + name.length + 3 + unscoped.length + 1 + version.length + 4);
    url.add(href);
    url.push(ch("/"));
    url.add(name);
    url.addShort(0x2f2d2fn, 3);
    url.add(unscoped);
    url.push(ch("-"));
    url.add(version);
    url.addShort(0x7a67742en, 4);
    return true;
  }

  gitResolution(
    this: Pinned<Migrator>,
    r: Bytes,
    tag: DependencyVersionTag,
    nameString: SemverStringString,
    nameHash: u64,
    hint: DependencyVersionTag,
  ): Pinned<ResolutionType<u64>> | ThrownInstallErrorError {
    let useGithub = tag === DependencyVersionTag.Github;
    if (!useGithub) {
      let holds = hint === DependencyVersionTag.Github;
      if (holds) {
        const info = HostedGitInfo.fromUrl(r);
        if (!(info instanceof ThrownHostedGitInfoError) && info !== null && info.hostProvider === HostProvider.Github) holds = true;
        else holds = false;
      }
      useGithub = holds;
    }
    let githubRepo: Repository | null;
    if (useGithub) {
      const sb = pinned(this.this_.stringBuf());
      const appended = sb.append(r);
      const sliced = stringSliced(appended, sb.bytes.bytes());
      const version = parseWithTag(nameString, nameHash, sliced.slice, DependencyVersionTag.Github, sliced, null, null);
      if (version !== null) {
        const x = version.value;
        const repository = x.kind === DependencyVersionValueKind.Github ? x.value : null;
        githubRepo = repository;
      } else {
        githubRepo = null;
      }
    } else {
      githubRepo = null;
    }
    const isGithub = githubRepo !== null;
    const repository: Repository = githubRepo !== null ? githubRepo : repositoryParseAppendGit(r, pinned(this.this_.stringBuf()));
    let repo = repository;
    const buf = this.this_.buffers.stringBytes.bytes();
    const committish = stringSlice(repo.committish, buf);
    if (committish.length === 0 || !isSafeResolvedTag(committish)) {
      return new ThrownInstallErrorError({ kind: ErrorKind.InvalidNPMLockfile });
    }
    repo = repo.withResolved(repo.committish);
    repo = repo.withPackageName(nameString);
    return ResolutionType.init(isGithub ? { kind: TaggedValueKind.Github, value: repo } : { kind: TaggedValueKind.Git, value: repo });
  }

  linkPackage(this: Pinned<Migrator>, j: u32, id: u32): true | ThrownInstallErrorError {
    const entries = this.entries;
    const entry = entries[j];
    const pkg = entryObject(entry);
    const key = entry.key;
    const start = this.this_.buffers.dependencies.length;
    const resTag = multiArrayListItemsResolution(this.this_.packages)[id].tag;
    const isLocal = resTag === TAG_Root || resTag === TAG_Workspace;
    let bundle: Bundle;
    if (isLocal) {
      bundle = { kind: BundleKind.None };
    } else {
      const result = parseBundle(pkg);
      if (result instanceof ThrownInstallErrorError) return result;
      bundle = result;
    }
    const replaceOptionalDups = resTag === TAG_Root || resTag === TAG_Npm;
    const skipPeerDups = resTag === TAG_Npm;
    const installedFromCache = tagCanEnqueueInstallTask(resTag);
    if (j === 0) {
      const result = this.linkWorkspaces();
      if (result instanceof ThrownInstallErrorError) return result;
    }
    const jsonValue = pkg.get(letters("peerDependenciesMeta"));
    const peerMeta = jsonValue !== null ? jsonValueAsObject(jsonValue) : null;
    const all: Lasting<DependencyGroup[]> = [DEPENDENCY_GROUPS[0], DEPENDENCY_GROUPS[1], DEPENDENCY_GROUPS[2], DEPENDENCY_GROUPS[3]];
    for (const group of all) {
      const deps = pkg.get(group.prop);
      if (deps === null) continue;
      const depsObj = jsonValueAsObject(deps);
      if (depsObj === null) return new ThrownInstallErrorError({ kind: ErrorKind.InvalidNPMLockfile });
      const isPeerGroup = group.behavior === BEHAVIOR_PEER;
      const isOptionalGroup = group.behavior === BEHAVIOR_OPTIONAL;
      for (const item of depsObj.properties()) {
        const name = item.key;
        const spec = jsonValueAsStr(item.value);
        if (spec === null) return new ThrownInstallErrorError({ kind: ErrorKind.InvalidNPMLockfile });
        const nameHash = stringHash(name);
        const sb = pinned(this.this_.stringBuf());
        const depName = sb.appendWithHash(name, nameHash);
        const depVersion = sb.append(spec);
        const sliced = stringSliced(depVersion, sb.bytes.bytes());
        const dependencyVersion = dependencyParse<u64 | null, Log | null>(depName, nameHash, sliced.slice, sliced, null, null);
        const version: [SemverStringString, DependencyVersion] | null = dependencyVersion !== null ? [depName, dependencyVersion] : null;
        const string2 = version !== null ? (version[1].tag() !== DependencyVersionTag.Catalog ? version : null) : null;
        if (string2 === null) {
          if (!this.silent) {
            const p = name;
            const p2 = forTerminal(spec);
            const p3 = this.lockfileName;
            printTintedTo(
              Destination.Stderr,
              c =>
                `${c.yellow}warn${c.r}${c.d}:${c.r} skipping "${formatted(f => escapeControlCharsFmt_BStr(p, f))}@${formatted(f => escapeControlCharsFmt_RedactedBStr(p2, f))}" from ${p3}: unsupported version specifier\n`,
            );
            flush();
          }
          continue;
        }
        const [depName2, version2] = string2;
        let behavior: Behavior = group.behavior;
        if (isPeerGroup) {
          const jsonValue = peerMeta !== null ? peerMeta.get(name) : null;
          const pkg = jsonValue !== null ? jsonValueAsObject(jsonValue) : null;
          if (pkg !== null && pkgFlagIsTrue(pkg, letters("optional"))) behavior |= BEHAVIOR_OPTIONAL;
        }
        if (bundleContains(bundle, name)) behavior |= BEHAVIOR_BUNDLED;
        let duplicateOf: usize | null;
        if ((isPeerGroup && skipPeerDups) || (isOptionalGroup && replaceOptionalDups)) {
          const position = positionFrom(
            start,
            this.this_.buffers.dependencies.length,
            i => this.this_.buffers.dependencies.room[i].nameHash === nameHash,
          );
          duplicateOf = position !== null ? start + position : null;
        } else {
          duplicateOf = null;
        }
        if (isPeerGroup && duplicateOf !== null) continue;
        const versionTag = version2.tag();
        // Trust a `file:` spec only in a `file:` package the root or a workspace
        // declares, not in a folder a registry package ships (`isTrustedFolderDependency`).
        const declaresFolder = resTag === TAG_Folder && versionTag === DependencyVersionTag.Folder && this.localDeclared.isSet(j);
        let found = this.findTarget(key, name);
        if (found !== null && !found[1]) {
          const t = found[0];
          if (this.isCopiedFolder(t)) {
            this.skipCopiedFolder(t, name);
            continue;
          }
        }
        if (found !== null) {
          const t = found[0];
          if (isLocal) this.localDeclared.set(t);
        }
        const hasEntry = found !== null;
        let folderInDependent: FolderInDependent | null = null;
        if (found !== null) {
          const [t, throughLink] = found;
          if (!isLocal && !declaresFolder) {
            if (throughLink && installedFromCache) {
              const path = pathInside(key, entries[t].key);
              folderInDependent = path !== null ? new FolderInDependent(path, name) : null;
            }
            if (folderInDependent === null && this.isExternalFolder(t, throughLink)) {
              this.skipExternal(t, name);
              found = null;
            }
          }
        }
        let target: u32;
        if (found !== null) {
          const [t, throughLink] = found;
          if (folderInDependent !== null) {
            const result = this.buildPackage(t, throughLink, versionTag, folderInDependent);
            if (result instanceof ThrownInstallErrorError) return result;
            target = result;
          } else {
            const result = this.buildOrGet(t, throughLink, versionTag);
            if (result instanceof ThrownInstallErrorError) return result;
            target = result;
          }
        } else {
          if (
            found === null &&
            isLocal &&
            behaviorIsPeer(behavior) &&
            !behaviorIsOptionalPeer(behavior) &&
            !enableFrozenLockfile(this.manager.options.enable)
          )
            continue;
          if (found === null && (behaviorIsPeer(behavior) || (behavior & BEHAVIOR_OPTIONAL) !== 0)) {
            target = INVALID_PACKAGE_ID;
          } else {
            if (!hasEntry && this.verbose) {
              const p = forTerminal(name);
              const p2 = forTerminal(spec);
              const p3 = forTerminal(key.length === 0 ? letters(".") : key);
              printTintedTo(
                Destination.Stderr,
                c =>
                  `${c.yellow}warn${c.r}${c.d}:${c.r} skipping "${formatted(f => escapeControlCharsFmt_RedactedBStr(p, f))}@${formatted(f => escapeControlCharsFmt_RedactedBStr(p2, f))}" from package-lock.json: no entry for this dependency of "${formatted(f => escapeControlCharsFmt_RedactedBStr(p3, f))}"\n`,
              );
              flush();
            }
            // Left out of the lockfile, so `bun install` resolves it like a newly added
            // dependency. `--frozen-lockfile` resolves nothing new, so it keeps the edge.
            continue;
          }
        }
        const edge = pinned(new Dependency(nameHash, depName2, version2, behavior));
        const buffers = this.this_.buffers;
        if (duplicateOf !== null) {
          buffers.dependencies.room[duplicateOf] = edge;
          buffers.resolutions.room[duplicateOf] = target;
        } else {
          buffers.dependencies.push(edge);
          buffers.resolutions.push(target);
        }
      }
    }
    const len = this.this_.buffers.dependencies.length - start;
    let depsSlice: ExternalSlice<Pinned<Dependency>>;
    let resSlice: ExternalSlice<u32>;
    if (len === 0) {
      depsSlice = ExternalSlice.default2();
      resSlice = ExternalSlice.default2();
    } else {
      depsSlice = ExternalSlice.new(start, len);
      resSlice = ExternalSlice.new(start, len);
    }
    multiArrayListItemsDependenciesMut(this.this_.packages)[id] = depsSlice;
    multiArrayListItemsResolutionsMut(this.this_.packages)[id] = resSlice;
    return true;
  }

  linkWorkspaces(this: Pinned<Migrator>): true | ThrownInstallErrorError {
    const wksp = this.workspaceMap;
    if (wksp === null) return true;
    const all = wksp.keys();
    const values = wksp.values();
    const count = Math.min(all.length, values.length);
    for (let i = 0; i < count; i++) {
      const path = all[i];
      const ws = values[i];
      const x = this.index.inner.get(path);
      const target = x !== null && !this.linkEntries.isSet(x) ? x : null;
      if (target === null) {
        if (this.verbose) {
          const p = ws.name;
          const p2 = path;
          const p3 = this.lockfileName;
          printTintedTo(
            Destination.Stderr,
            c =>
              `${c.yellow}warn${c.r}${c.d}:${c.r} workspace "${formatted(f => escapeControlCharsFmt_BStr(p, f))}" (${formatted(f => escapeControlCharsFmt_BStr(p2, f))}) not in ${p3}, resolving from package.json\n`,
          );
          flush();
        }
        continue;
      }
      const wid = this.buildOrGet(target, false, DependencyVersionTag.Workspace);
      if (wid instanceof ThrownInstallErrorError) return wid;
      const nameHash = stringHash(ws.name);
      const sb = pinned(this.this_.stringBuf());
      const wkspName = sb.append(ws.name);
      const wkspPath = sb.append(path);
      this.this_.buffers.dependencies.push(
        new Dependency(
          nameHash,
          wkspName,
          new DependencyVersion(wkspPath, { kind: DependencyVersionValueKind.Workspace, value: wkspPath }),
          BEHAVIOR_WORKSPACE,
        ),
      );
      this.this_.buffers.resolutions.push(wid);
    }
    return true;
  }

  findTarget(this: Pinned<Migrator>, fromKey: Bytes, name: Bytes): [u32, boolean] | null {
    let dir = fromKey;
    for (;;) {
      this.probe.length = 0;
      if (dir.length !== 0) {
        this.probe.add(dir);
        this.probe.push(ch("/"));
      }
      this.probe.addText("node_modules/");
      this.probe.add(name);
      const t = this.index.inner.get(this.probe.bytes());
      if (t !== null) {
        if (this.linkEntries.isSet(t)) {
          const linkTarget = this.linkTarget(t);
          return linkTarget !== null ? [linkTarget, true] : null;
        }
        return [t, false];
      }
      if (dir.length === 0) return null;
      dir = parentDir(dir);
    }
  }

  linkTarget(this: Pinned<Migrator>, t: u32): u32 | null {
    const entry = this.entries[t];
    const jsonValue = entryObject(entry).get(letters("resolved"));
    const resolved = jsonValue !== null ? jsonValueAsStr(jsonValue) : null;
    if (resolved === null) return null;
    const x = this.index.inner.get(resolved);
    return x !== null && !this.linkEntries.isSet(x) ? x : null;
  }

  isExternalFolder(this: Pinned<Migrator>, t: u32, throughLink: boolean): boolean {
    const entry = this.entries[t];
    const key = entry.key;
    if (!binTargetEscapesPackageDir(key)) return false;
    const id = this.entryPackageIds.room[t];
    if (id !== INVALID_PACKAGE_ID) return multiArrayListItemsResolution(this.this_.packages)[id].tag === TAG_Folder;
    const pkg = entryObject(entry);
    if (pkg.get(letters("resolved")) !== null || (this.workspaceMap !== null && this.workspaceMap.get(key) !== null)) return false;
    return throughLink || pkg.get(letters("version")) === null || indexOf(key, letters("node_modules/")) === null;
  }

  skipExternal(this: Pinned<Migrator>, t: u32, name: Bytes): void {
    if (this.skippedExternal.isSet(t)) return;
    this.skippedExternal.set(t);
    if (!this.silent) {
      const p = name;
      const p2 = this.entries[t].key;
      const p3 = this.lockfileName;
      printTintedTo(
        Destination.Stderr,
        c =>
          `${c.yellow}warn${c.r}${c.d}:${c.r} skipping "${formatted(f => escapeControlCharsFmt_BStr(p, f))}" from ${p3}: transitive folder dependency "${formatted(f => escapeControlCharsFmt_BStr(p2, f))}" is outside the project\n`,
      );
      flush();
    }
    this.shadow(t);
  }

  /**
   * Returns true for an entry from `npm install --install-links`: an ordinary entry whose
   * `resolved` is `file:<dir>`.
   */
  isCopiedFolder(this: Pinned<Migrator>, t: u32): boolean {
    const jsonValue = entryObject(this.entries[t]).get(letters("resolved"));
    const dependency = jsonValue !== null ? jsonValueAsStr(jsonValue) : null;
    return (
      dependency !== null && startsWithText(dependency, "file:") && dependencyVersionTagInfer(dependency) === DependencyVersionTag.Folder
    );
  }

  /**
   * Drops the dependency, so that the install resolves it from the `file:` specifier of the
   * package that declares it.
   */
  skipCopiedFolder(this: Pinned<Migrator>, t: u32, name: Bytes): void {
    if (this.verbose && !this.shadowed.isSet(t)) {
      const p = name;
      const p2 = this.lockfileName;
      printTintedTo(
        Destination.Stderr,
        c =>
          `${c.yellow}warn${c.r}${c.d}:${c.r} skipping "${formatted(f => escapeControlCharsFmt_BStr(p, f))}" from ${p2}: folder copied by npm (--install-links)\n`,
      );
      flush();
    }
    this.shadow(t);
  }

  shadow(this: Pinned<Migrator>, j: u32): void {
    if (this.shadowed.isSet(j)) return;
    this.shadowed.set(j);
    this.queue.push([j, INVALID_PACKAGE_ID]);
  }

  shadowDependencies(this: Pinned<Migrator>, j: u32): void {
    const entries = this.entries;
    const entry = entries[j];
    const pkg = entryObject(entry);
    const key = entry.key;
    const all: Lasting<DependencyGroup[]> = [DEPENDENCY_GROUPS[0], DEPENDENCY_GROUPS[1], DEPENDENCY_GROUPS[2], DEPENDENCY_GROUPS[3]];
    for (const group of all) {
      const jsonValue = pkg.get(group.prop);
      const deps = jsonValue !== null ? jsonValueAsObject(jsonValue) : null;
      if (deps === null) continue;
      for (const item of deps.properties()) {
        const target = this.findTarget(key, item.key);
        if (target !== null) {
          const t = target[0];
          if (this.entryPackageIds.room[t] === INVALID_PACKAGE_ID) this.shadow(t);
        }
      }
    }
  }

  warnUnreachable(this: Pinned<Migrator>): void {
    if (!this.verbose) return;
    let count: usize = 0;
    let list: string = "";
    for (let j = 0; j < this.entries.length; j++) {
      const entry = this.entries[j];
      if (
        this.linkEntries.isSet(j) ||
        this.entryPackageIds.room[j] !== INVALID_PACKAGE_ID ||
        this.shadowed.isSet(j) ||
        pkgFlagIsTrue(entryObject(entry), letters("extraneous"))
      )
        continue;
      count++;
      if (count <= 5) {
        if (count > 1) list += ", ";
        const key = entry.key;
        list = list + `"${formatted(f => escapeControlCharsFmt_BStr(key, f))}"`;
      }
    }
    if (count === 0) return;
    if (count > 5) {
      list = list + ` and ${count - 5} more`;
    }
    const p = count === 1 ? "entry" : "entries";
    const p2 = count;
    const p3 = this.lockfileName;
    const p4 = list;
    printTintedTo(Destination.Stderr, c => `${c.yellow}warn${c.r}${c.d}:${c.r} skipping ${p2} unused ${p3} ${p}: ${p4}\n`);
    flush();
  }
}

/**
 * Returns the packages that still have no integrity. An empty URL does not find them all, because
 * an `unverifiable` entry that was merged into a bundled copy's package has that copy's URL.
 */
function unverifiedPackages(migrator: Pinned<Migrator>): Vec<u32> {
  const packages = migrator.this_.packages;
  const resolutions = multiArrayListItemsResolution(packages);
  const metas = multiArrayListItemsMeta(packages);
  const end = resolutions.length;
  const all = migrator.unverifiable.all();
  const ids = pinned(new Vec<u32>());
  for (const item of all) {
    const entryPackageId = migrator.entryPackageIds.room[item];
    if (entryPackageId === INVALID_PACKAGE_ID) continue;
    if (tagIsSupported(metas[entryPackageId].integrity.tag)) continue;
    ids.push(entryPackageId);
  }
  for (let item = 0; item < end; item++) {
    const res = resolutions[item];
    if (!(res.tag === TAG_Npm && stringIsEmpty(res.npm().url))) continue;
    if (tagIsSupported(metas[item].integrity.tag)) continue;
    ids.push(item);
  }
  sortSliceUnstableBy<u32>(ids.all(), (a, b) => orderOf(a, b));
  ids.dedup((x, y) => x === y);
  return ids.moved();
}

export function migratePackages(
  this_: Lockfile,
  manager: PackageManager,
  log: Log,
  source: Pinned<Source>,
  packagesProperties: Lasting<PropertyJSON[]>,
  workspaceMap: Pinned<WorkspaceMap> | null,
  lockfileName: string,
): true | ThrownInstallErrorError {
  const entryCount = packagesProperties.length;
  const more = Math.max(entryCount - this_.packages.len, 0);
  this_.packages.name.reserve(more);
  this_.packages.nameHash.reserve(more);
  this_.packages.resolution.reserve(more);
  this_.packages.dependencies.reserve(more);
  this_.packages.resolutions.reserve(more);
  this_.packages.meta.reserve(more);
  this_.packages.bin.reserve(more);
  this_.packages.scripts.reserve(more);
  this_.packageIndex.reserve(entryCount);
  const index = pinned(StringHashMap.default2<u32, typeof OfBytes3>(OfBytes3));
  const silent = logLevelIsSilent(manager.options.logLevel);
  const verbose = logLevelIsVerbose(manager.options.logLevel);
  const migrator = pinned(
    new Migrator(
      this_,
      manager,
      /* entries */ packagesProperties,
      workspaceMap,
      index.moved(),
      /* linkEntries */ DynamicBitSet.initEmpty(entryCount),
      /* shadowed */ DynamicBitSet.initEmpty(entryCount),
      /* skippedExternal */ DynamicBitSet.initEmpty(entryCount),
      /* localDeclared */ DynamicBitSet.initEmpty(entryCount),
      /* entryPackageIds */ vecOf<u32>(filled<u32>(entryCount, INVALID_PACKAGE_ID)),
      /* queue */ new Vec<[u32, u32]>(),
      /* probe */ new Buf(),
      /* url */ new Buf(),
      /* patched */ "",
      /* unverifiable */ new Vec<u32>(),
      silent,
      verbose,
      lockfileName,
    ),
  );
  const result = migrator.buildIndex();
  if (result instanceof ThrownInstallErrorError) return result;
  const rootId = migrator.buildPackage(0, false, DependencyVersionTag.Npm, null);
  if (rootId instanceof ThrownInstallErrorError) return rootId;
  let cursor: usize = 0;
  while (cursor < migrator.queue.length) {
    const [j, id] = migrator.queue.room[cursor];
    cursor++;
    if (id === INVALID_PACKAGE_ID) {
      migrator.shadowDependencies(j);
    } else {
      const linkPackage = migrator.linkPackage(j, id);
      if (linkPackage instanceof ThrownInstallErrorError) return linkPackage;
    }
  }
  migrator.warnUnreachable();
  // These packages now come from the configured registry, so use the integrity in its manifests.
  const unverified = pinned(unverifiedPackages(migrator));
  if (unverified.length !== 0) {
    // update_os_cpu
    // fill_integrity
    migrator.this_.fetchNecessaryPackageMetadataAfterYarnOrPnpmMigration(migrator.manager, false, true, unverified.all());
    const list = pinned(unverifiedPackages(migrator));
    if (list.length > 0) {
      const refused = list.room[0];
      const entry = migrator.unverifiable.all().find(item => migrator.entryPackageIds.room[item] === refused) ?? null;
      log.addErrorFmt<Pinned<Source> | null>(
        source,
        entry !== null ? packagesProperties[entry].keyLoc : LOC_EMPTY,
        "missing integrity, and configured registry has none for this version",
      );
      return new ThrownInstallErrorError({ kind: ErrorKind.InvalidNPMLockfile });
    }
  }
  if (migrator.unverifiable.length > 0) {
    const first = migrator.unverifiable.room[0];
    const more = subarray(migrator.unverifiable.room, 1, migrator.unverifiable.length);
    const entry = packagesProperties[first];
    const resolved = entryObject(entry).get(letters("resolved"));
    const bytes = resolved !== null ? jsonValueAsStr(resolved) : null;
    const url = bytes ?? NOTHING;
    const count = more.length;
    const more2 = count === 0 ? "" : `, and ${count} more`;
    const keyLoc = entry.keyLoc;
    log.addWarningFmt(
      source,
      keyLoc,
      `missing integrity, downloading from configured registry instead of ${formatted(f => escapeControlCharsFmt_RedactedBStr(forTerminal<Bytes>(url), f))}${more2}`,
    );
  }
  if (migrator.patched !== "") {
    const p = migrator.patched;
    printTintedTo(Destination.Stderr, c => `${c.yellow}warn${c.r}${c.d}:${c.r} skipping npm patches for ${p} from ${lockfileName}\n`);
    flush();
    printTintedTo(Destination.Stderr, c => `${c.blue}note${c.r}${c.d}:${c.r} recreate them with bun patch <pkg>\n`);
  }
  return true;
}

export function applyRootOverrides(
  this_: Lockfile,
  manager: PackageManager,
  log: Log,
  dir: Fd,
  workspaceMap: Pinned<WorkspaceMap> | null,
  absLockfilePath: Bytes,
): true | ThrownInstallErrorError {
  const file = caught((): Pinned<File> => File.openat(dir, letters("package.json"), RDONLY, 0), ThrownSysErrorError);
  if (!!(file instanceof ThrownSysErrorError)) return true;
  let fileLives = true;
  try {
    const contents = caught((): Pinned<Buf> => file.readToEnd(), ThrownSysErrorError);
    if (!!(contents instanceof ThrownSysErrorError)) return true;
    fileLives = false;
    file.drop();
    const self = pinned(GenericPath.join([dirnameOrRoot(absLockfilePath), letters("package.json")]));
    const packageJsonPath = self.asSlice();
    const source = pinned(Source.initPathString(packageJsonPath, contents.bytes()));
    let jsonResult: JsonResult | ThrownParsersErrorError;
    const packageJsonUtf8WithOpts = parsePackageJsonUtf8WithOpts(
      new JSONOptions(
        PACKAGE_JSON_OPTS.allowComments,
        PACKAGE_JSON_OPTS.allowTrailingCommas,
        PACKAGE_JSON_OPTS.ignoreLeadingEscapeSequences,
        /* jsonWarnDuplicateKeys */ false,
        PACKAGE_JSON_OPTS.wasOriginallyMacro,
        /* guessIndentation */ true,
        PACKAGE_JSON_OPTS.recordValueLocs,
      ),
      source,
      log,
    );
    jsonResult = packageJsonUtf8WithOpts;
    if (!!(jsonResult instanceof ThrownParsersErrorError)) return new ThrownInstallErrorError({ kind: ErrorKind.InvalidPackageJSON });
    const empty = pinned(WorkspaceMap.init());
    const names = workspaceMap ?? empty;
    const rootOverrides = parseRootOverrides(this_, manager, log, source, jsonResult.root, names);
    if (rootOverrides instanceof ThrownInstallErrorError) return rootOverrides;
    return true;
  } finally {
    if (fileLives) file.drop();
  }
}

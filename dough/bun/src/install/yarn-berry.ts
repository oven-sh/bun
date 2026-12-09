"use on demand";
"use among threads";
import { Buf, concat, orderOfBytes, stripPrefix, stripPrefixBytes } from "../../rust/buf.ts";
import {
  type Bytes,
  NOTHING,
  bytesNear,
  cut,
  endsWithText,
  isAsciiAlphanumeric,
  isAsciiHexDigit,
  isAsciiLetter,
  isSame,
  isText,
  kept,
  startsWith,
  startsWithText,
} from "../../rust/bytes.ts";
import { Ref, caught, failureOf, holdsFor, isSomeAnd } from "../../rust/core.ts";
import { Formatter, displayed, formatted } from "../../rust/formatting.ts";
import { asUtf8 } from "../../rust/highway.ts";
import { allFrom, anyFrom } from "../../rust/lists.ts";
import { aim, aimed } from "../../rust/pointers.ts";
import { Records, roomyRecords } from "../../rust/records.ts";
import { Pulled, Vec, mappedList, pinned, sortPart, vecOf } from "../../rust/vec.ts";
import { bitOf, ch, letters, subarray, u64 } from "dough";
import { Scripts } from "../ahead.ts";
import { EObject, EString } from "../ast/e.ts";
import { type Data, DataKind, Expr, booleanIntoDataStore } from "../ast/expr.ts";
import { Property, PropertyKind } from "../ast/g.ts";
import { LOC_EMPTY, type Loc, Log, PROPERTY_NONE, Source, dataStoreDupeStr } from "../ast/index.ts";
import { storeRefAsPtr } from "../ast/nodes.ts";
import { MetadataKind } from "../ast/ts.ts";
import { astAllocVec, trim, trimLeft, trimRight } from "../bun-alloc/index.ts";
import { HOME } from "../bun-core/env-var.ts";
import { PathSep, escapeControlCharsFmt_RedactedBStr, forTerminal, hexDigitValue, redactedNpmUrl } from "../bun-core/fmt.ts";
import { yarnMigrationInc } from "../bun-core/global.ts";
import { Destination, printTintedTo } from "../bun-core/output.ts";
import {
  contains,
  containsChar,
  indexOfAny,
  indexOfCharUsize,
  isNpmPackageName,
  percentEncodeUriComponent,
  split,
  splitAny,
  splitOnce,
  splitOnceChar,
} from "../bun-core/string/immutable.ts";
import { fdCwd } from "../bun-core/util.ts";
import { StringArrayHashMap, stringArrayHashMapBoxU8sStringContextDefault_Default } from "../collections/array-hash-map.ts";
import { vecAppend2, vecSliceMut } from "../collections/vec-ext.ts";
import {
  type AutoHashContext,
  HashMap,
  OfAutoHashContext21,
  autoHashContextCtxEql_U32,
  autoHashContextCtxHash_U32,
} from "../collections/zig-hash-map.ts";
import { ownEql2, ownHash3, ownIntoDataStore } from "../common/traits.ts";
import type { Loader } from "../dotenv/env-loader.ts";
import { SystemErrno } from "../errno/linux-errno.ts";
import {
  type Architecture,
  BEHAVIOR_DEV,
  BEHAVIOR_OPTIONAL,
  BEHAVIOR_PEER,
  BEHAVIOR_PROD,
  type Behavior,
  Dependency,
  DependencyVersion,
  DependencyVersionTag,
  type DependencyVersionValue,
  DependencyVersionValueKind,
  ExternalSlice,
  INVALID_PACKAGE_ID,
  LIBC_NONE,
  type Libc,
  Negatable,
  NegatableResolverHooksLibc,
  type OperatingSystem,
  Repository,
  VersionedURLType,
  architectureALL,
  architectureALLVALUE,
  architectureLookupName,
  behaviorIsDev,
  behaviorIsOptional,
  behaviorIsPeer,
  behaviorIsWorkspace,
  internalBitFlagsDefault,
  negatableApply,
  operatingSystemALL,
  operatingSystemALLVALUE,
  operatingSystemLookupName,
} from "../install-types/resolver-hooks.ts";
import { Bin } from "./bin.ts";
import {
  dependencyDependencyExtIsTarball,
  dependencyParse,
  dependencySplitNameAndMaybeVersion,
  linkPathForLockfile,
} from "./dependency.ts";
import { ErrorKind, type InstallErrorError, ThrownInstallErrorError } from "./error.ts";
import { buildUrl } from "./extract-tarball.ts";
import { tagIsSupported } from "./integrity.ts";
import {
  type LoadResult,
  LoadResultKind,
  LoadResultOk,
  type Lockfile,
  LockfileFormat,
  Migrated,
  PatchedDep,
  linkedWorkspacePath,
} from "./lockfile.ts";
import { urlIsUnderRegistry } from "./lockfile/bun.lock.ts";
import { SerializerLoadResult } from "./lockfile/bun.lockb.ts";
import {
  Package,
  multiArrayListItemsDependencies,
  multiArrayListItemsMeta,
  multiArrayListItemsName,
  multiArrayListItemsResolution,
} from "./lockfile/package.ts";
import { Kind, keyMatches, ruleProblem } from "./lockfile/package-extensions.ts";
import { Meta } from "./lockfile/package/meta.ts";
import { MissingWorkspaceKind, WorkspaceMap } from "./lockfile/package/workspace-map.ts";
import { Options, packages } from "./lockfile/reachable.ts";
import {
  asStr,
  clearNonRegistryPlatformConstraints,
  getStr,
  parseManifestBin,
  parseRootOverrides,
  pushWorkspaceDependency,
  recordWorkspace,
  stringHash,
  takeAppendedDependencies,
} from "./migration.ts";
import { DEFAULT_URL, Scope } from "./npm.ts";
import { WorkspaceTarget, rootPackageJsonPath, workspacePackageJsonPath } from "./package-manager/add-remove-with-filter.ts";
import { recordMigrated } from "./package-manager/package-json-write-back.ts";
import { logLevelIsSilent } from "./package-manager/package-manager-options.ts";
import { scopeForPackageName } from "./package-manager/package-manager-resolution.ts";
import type { PackageManager } from "./package-manager/process-dependency-list.ts";
import { saveEntry } from "./package-manager/update-package-jsonand-install.ts";
import { GetJSONOptions, type MapEntry, getResultUnwrap } from "./package-manager/workspace-package-jsoncache.ts";
import { eObjectMut } from "./pnpm.ts";
import { ThrownSubtreeError } from "./records.ts";
import { ResolutionType, TAG_Folder, TAG_Npm, TAG_Root, TAG_Symlink, TAG_Workspace, TaggedValueKind } from "./resolution.ts";
import { BUILTIN } from "./yarn-berry/builtin-extensions.ts";
import { cowDeref_U8s } from "../model/alloc/borrow.ts";
import { flush } from "../model/core/output.ts";
import { initEmpty } from "../model/install/lockfile-real.ts";
import { CyclicAliases, ThrownYamlParseError, yamlParse } from "../parsers/yaml.ts";
import { ancestors, isAbsolute as pathsIsAbsolute, withoutTrailingSep } from "../paths/index.ts";
import { GenericPath } from "../paths/path.ts";
import { fromPortable, hasDotDot, isAbsolute as pathsPortableIsAbsolute } from "../paths/portable.ts";
import { FileSystem } from "../resolver/index.ts";
import { ArrayHashContext, SemverStringBuf, type SemverStringString, SlicedString, stringSlice, stringSliced } from "../semver/index.ts";
import { Wildcard } from "../semver/semver-query.ts";
import { versionTypeParse } from "../semver/version.ts";
import { ThrownSysErrorError } from "../sys/error.ts";
import { File } from "../sys/file.ts";
import { ThrownDecodeError, URL, percentEncodingDecodeAlloc } from "../url/index.ts";

const EXTENSIONS_OF_TABLE: Lasting<Bytes[]> = [letters("@npm:"), letters("@")];

const IS_GIT_REFERENCE_TABLE: Lasting<Bytes[]> = [
  letters("git+"),
  letters("git://"),
  letters("github:"),
  letters("ssh://"),
  letters("git@"),
];

const MIGRATE_YARN_BERRY_LOCKFILE_TABLE: Lasting<Bytes[]> = [letters("@"), letters("@npm:")];

function invalidLockfile(log: Log, args: string): InstallErrorError {
  "use cold";
  log.addErrorFmt<Pinned<Source> | null>(null, LOC_EMPTY, args);
  return { kind: ErrorKind.InvalidYarnBerryLockfile };
}

function shown(text: Bytes): Bytes {
  return forTerminal<Bytes>(text);
}

/**
 * Yarn reads every scalar as a string, but Bun's parser gives plain scalars a type (`2.10` becomes
 * the number 2.1). This returns the original text.
 */
export function scalarText(source: Bytes, expr: Expr): Bytes | null {
  const s = asStr(expr);
  if (s !== null) return s;
  const data = expr.data;
  if (!(data.kind === DataKind.ENumber || data.kind === DataKind.EBoolean || data.kind === DataKind.ENull)) return null;
  if (expr.loc < 0) return null;
  if (expr.loc > source.length) return null;
  const rest = cut(source, expr.loc);
  const text = cut(rest, 0, indexOfAny(rest, letters(" \t\r\n:,]}")) ?? rest.length);
  // an alias (`*a`), a tagged scalar (`!!int 1`) and an empty value have no scalar text at `loc`
  const plain = text.length !== 0 && text.every(x => isAsciiAlphanumeric(x) || x === 43 || x === 45 || x === 46 || x === 126);
  return plain ? dataStoreDupeStr(text) : null;
}

/**
 * Returns a key that appears twice in a mapping. Yarn keeps the last value, and `Expr.get`
 * returns the first.
 */
function duplicateKey(source: Bytes, expr: Expr, depth: u8): Bytes | null {
  const seen = pinned(StringArrayHashMap.default2<true>());
  const data = expr.data;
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
    if (key2 !== null && pinned(seen.getOrPutTrue(key2)).foundExisting) return key2;
    if (depth > 0) {
      const key = duplicateKey(source, value, (depth - 1) & 255);
      if (key !== null) return key;
    }
  }
  return null;
}

/**
 * Bun's YAML parser expands `<<` merge keys. Yarn reads them as ordinary keys and never writes
 * them.
 */
function mayHoldMergeKey(data: Bytes): boolean {
  if (contains(data, letters("<<"))) return true;
  let rest = data;
  for (;;) {
    const i = indexOfCharUsize(rest, ch("\\"));
    if (i === null) break;
    rest = cut(rest, i + 1);
    let hexLen: usize;
    if (rest.length > 0 && rest[0] === ch("x")) {
      hexLen = 2;
    } else if (rest.length > 0 && rest[0] === ch("u")) {
      hexLen = 4;
    } else if (rest.length > 0 && rest[0] === ch("U")) {
      hexLen = 8;
    } else {
      if (rest.length > 0 && (rest[0] === 10 || rest[0] === 13)) return true;
      continue;
    }
    const to = 1 + hexLen;
    if (!(1 <= to && to <= rest.length)) continue;
    const hex = cut(rest, 1, to);
    let sum: u32 | null = 0;
    for (const item of hex) {
      if (sum === null) break;
      const digitValue = hexDigitValue(item);
      sum = digitValue !== null ? ((Math.imul(sum, 16) >>> 0) + digitValue) >>> 0 : null;
    }
    if (sum === 60) return true;
  }
  return false;
}

/** Text with a malformed escape is returned as written. It won't match anything in the lockfile. */
function decodedOrAsWritten(s: Bytes): Buf {
  let result: Pinned<Buf>;
  try {
    result = Buf.of(percentEncodingDecodeAlloc(s));
  } catch (e) {
    if (!(e instanceof ThrownDecodeError)) throw e;
    result = Buf.of(s);
  }
  return result.moved();
}

/** `name@rest`, keeping a leading scope `@`. */
function splitLocator(spec: Bytes): [Bytes, Bytes] | null {
  const from = bitOf(spec.length > 0 && spec[0] === ch("@"));
  const index = indexOfCharUsize(cut(spec, from), ch("@"));
  if (index === null) return null;
  const i = index + from;
  return [cut(spec, 0, i), cut(spec, i + 1)];
}

/** `npm:1.2.3::__archiveUrl=...` -> (`npm:1.2.3`, params) */
function splitReferenceParams(reference: Bytes): [Bytes, Pinned<Vec<[Bytes, Pinned<Buf>]>>] {
  const parts = splitOnce(reference, letters("::"));
  if (parts === null) return [reference, new Vec<[Bytes, Pinned<Buf>]>()];
  const [head, tail] = parts;
  const iterator = split(tail, letters("&"));
  const params = pinned(new Vec<[Bytes, Pinned<Buf>]>());
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
    const parts = splitOnceChar(next, ch("="));
    if (parts === null) continue;
    params.push([parts[0], decodedOrAsWritten(parts[1])]);
  }
  return [head, params];
}

function param(params: Lasting<[Bytes, Pinned<Buf>][]>, key: Bytes): Bytes | null {
  const found =
    params.find(([k]) => {
      return isSame(k, key);
    }) ?? null;
  const bytes = found !== null ? found[1].bytes() : null;
  return bytes;
}

/** An RFC 3986 `scheme:` prefix (`npm:`, `workspace:`, `git+ssh:`, ...), not `@scope/x` or `1.2.3`. */
function hasProtocol(spec: Bytes): boolean {
  const i = indexOfCharUsize(spec, ch(":"));
  if (i !== null && i > 0) {
    return (
      isAsciiLetter(spec[0]) &&
      allFrom(0, i, i2 => {
        const c = spec[i2];
        return isAsciiAlphanumeric(c) || c === 43 || c === 45 || c === 46;
      })
    );
  }
  return false;
}

/**
 * Turns `npm:^1.2.3` into `^1.2.3`. The alias `npm:other@^1` is returned unchanged. A range never
 * contains `@`.
 */
function stripNpmProtocol(spec: Bytes): Bytes {
  const rest = stripPrefix(spec, "npm:");
  if (rest === null) return spec;
  const parts = splitLocator(rest);
  const isAlias = parts !== null && parts[0].length !== 0;
  if (isAlias) return spec;
  return rest;
}

/** `os=darwin & cpu=arm64`, `(os=linux | os=win32) & cpu=x64`, `... & libc=glibc` */
function parseConditions(cond: Bytes): [OperatingSystem, Architecture, Libc] {
  const os = pinned(Negatable.default());
  const cpu = pinned(Negatable.default());
  let libc: NegatableResolverHooksLibc | null = null as NegatableResolverHooksLibc | null;
  const iterator = splitAny(cond, letters("&|"));
  for (let alt = iterator.next(); alt !== null; alt = iterator.next()) {
    const alt2 = trim(alt, letters(" ()\t"));
    const v = stripPrefix(alt2, "os=");
    if (v !== null) {
      os.withApply(v, operatingSystemLookupName);
    } else {
      const v = stripPrefix(alt2, "cpu=");
      if (v !== null) {
        cpu.withApply(v, architectureLookupName);
      } else {
        const v = stripPrefix(alt2, "libc=");
        if (v !== null) {
          if (libc === null) libc = NegatableResolverHooksLibc.default();
          const ref = new Ref<NegatableResolverHooksLibc>(libc);
          negatableApply(ref, v);
          libc = ref.value;
        }
      }
    }
  }
  const libc2 = libc !== null ? libc.combine() : LIBC_NONE;
  return [os.combine<510>(operatingSystemALLVALUE, operatingSystemALL), cpu.combine<4094>(architectureALLVALUE, architectureALL), libc2];
}

/**
 * Returns `name@<resolution>`, or `null` for a package that Bun installs from a project folder and
 * can't patch.
 */
function patchedDependencyKey(lockfile: Lockfile, name: Bytes, packageId: u32): Pinned<Buf> | null {
  const res = pinned(multiArrayListItemsResolution(lockfile.packages)[packageId].copy());
  if (res.tag === TAG_Root || res.tag === TAG_Workspace || res.tag === TAG_Folder || res.tag === TAG_Symlink) return null;
  const res2 = res.fmt(lockfile.buffers.stringBytes.bytes(), PathSep.Posix);
  return Buf.ofText(`${asUtf8(name)}@${displayed(res2)}`);
}

class YarnRc implements Value {
  constructor(
    /** catalog group ("" for the default `catalog:`) -> name -> range */
    readonly catalogs: Inline<Pinned<StringArrayHashMap<Pinned<StringArrayHashMap<Bytes>>>>>,
    /** `npmRegistryServer` */
    public registry: Bytes | null,
    /** `npmScopes.<scope>.npmRegistryServer`, keyed without the `@` */
    readonly scopeRegistries: Inline<Pinned<StringArrayHashMap<Bytes>>>,
    /** yarn.lock has entries for what `packageExtensions` name, but not the edges. */
    readonly extensions: Inline<Pinned<Records<PackageExtension>>>,
    /**
     * `enableTransparentWorkspaces`. Unless it's false, a range that a workspace's version
     * satisfies resolves to that workspace.
     */
    public transparentWorkspaces: boolean | null,
  ) {}
}

/** A boolean setting as yarn reads it from the environment or a quoted value. */
function yarnBool(value: Bytes): boolean | null {
  "use inline";
  if (isText(value, "true") || (value.length === 1 && value[0] === ch("1"))) return true;
  if (isText(value, "false") || (value.length === 1 && value[0] === ch("0"))) return false;
  return null;
}

class PackageExtension implements Value {
  constructor(
    /** `name@range`, as written */
    public key: Bytes,
    readonly dependencies: Inline<Pinned<Vec<[Bytes, Bytes]>>>,
    readonly peerDependencies: Inline<Pinned<Vec<[Bytes, Bytes]>>>,
    /** The names with `peerDependenciesMeta.<name>.optional: true`. */
    readonly optionalPeers: Inline<Pinned<Vec<Bytes>>>,
  ) {}

  moved(): PackageExtension {
    return new PackageExtension(this.key, this.dependencies.moved(), this.peerDependencies.moved(), this.optionalPeers.moved());
  }

  become(this: Pinned<PackageExtension>, other: PackageExtension): void {
    this.key = other.key;
    this.dependencies.become(other.dependencies);
    this.peerDependencies.become(other.peerDependencies);
    this.optionalPeers.become(other.optionalPeers);
  }
}

/**
 * The first value found wins: `YARN_*` variables, then the rc file of the project, of each parent
 * folder, and of the home folder.
 */
function readYarnrc(log: Log, manager: PackageManager): Pinned<YarnRc> | ThrownInstallErrorError {
  const env = manager.env;
  const bytes = env !== null ? env.get<Pinned<Loader>>().get(letters("YARN_NPM_REGISTRY_SERVER")) : null;
  const registry = bytes !== null && bytes.length !== 0 ? kept(bytes) : null;
  const managerEnv = manager.env;
  const bytes2 = managerEnv !== null ? managerEnv.get<Pinned<Loader>>().get(letters("YARN_ENABLE_TRANSPARENT_WORKSPACES")) : null;
  const out = pinned(
    new YarnRc(
      /* catalogs */ StringArrayHashMap.default2(),
      registry,
      /* scopeRegistries */ StringArrayHashMap.default2(),
      /* extensions */ new Records<PackageExtension>(),
      /* transparentWorkspaces */ bytes2 !== null && bytes2.length !== 0 ? yarnBool(bytes2) : null,
    ),
  );
  const env2 = manager.env;
  const bytes3 = env2 !== null ? env2.get<Pinned<Loader>>().get(letters("YARN_RC_FILENAME")) : null;
  const rcName = bytes3 !== null && bytes3.length !== 0 ? bytes3 : letters(".yarnrc.yml");
  const path = HOME.getNotEmpty();
  const home = path !== null ? withoutTrailingSep(path) : null;
  let inProject: boolean = true;
  let readHome: boolean = false;
  const iterator = pinned(ancestors(FileSystem.get().topLevelDir()));
  for (let folder = iterator.iteratorNext(); folder !== null; folder = iterator.iteratorNext()) {
    const result = readYarnrcFile(log, out, folder, rcName, inProject);
    if (result instanceof ThrownInstallErrorError) return result;
    inProject = false;
    readHome ||= home !== null && isSame(home, folder);
  }
  if (home !== null && !readHome) {
    const result = readYarnrcFile(log, out, home, rcName, false);
    if (result instanceof ThrownInstallErrorError) return result;
  }
  // Every rule is copied to package.json, so the next install has to parse it the same way.
  const { extensions, catalogs } = out;
  for (const extension of extensions.all()) {
    const bytess = extension.dependencies.all();
    const extensionBytess = extension.peerDependencies.all();
    for (let i = 0; i < bytess.length; i++) {
      const item = bytess[i];
      const group = stripPrefix(bytess[i][1], "catalog:");
      if (group !== null) {
        const stringArrayHashMap = catalogs.get(group);
        const inCatalog = stringArrayHashMap !== null ? stringArrayHashMap.get(bytess[i][0]) : null;
        if (inCatalog === null) {
          const formatter = new Formatter();
          escapeControlCharsFmt_RedactedBStr(shown(extension.key), formatter);
          const formatter2 = new Formatter();
          escapeControlCharsFmt_RedactedBStr(shown(bytess[i][0]), formatter2);
          const formatter3 = new Formatter();
          escapeControlCharsFmt_RedactedBStr(shown(bytess[i][1]), formatter3);
          const formatter4 = new Formatter();
          escapeControlCharsFmt_RedactedBStr(shown(bytess[i][0]), formatter4);
          return new ThrownInstallErrorError(
            invalidLockfile(
              log,
              `packageExtensions "${formatter.text}" in .yarnrc.yml adds "${formatter2.text}@${formatter3.text}", but the catalog has no "${formatter4.text}"`,
            ),
          );
        }
        bytess[i] = [bytess[i][0], kept(inCatalog)];
      }
      const rest = stripNpmProtocol(bytess[i][1]);
      bytess[i] = [bytess[i][0], kept(rest)];
    }
    for (let i = 0; i < extensionBytess.length; i++) {
      const item = extensionBytess[i];
      const group = stripPrefix(extensionBytess[i][1], "catalog:");
      if (group !== null) {
        // a package of the registry has no catalog to read it from
        const stringArrayHashMap = catalogs.get(group);
        const inCatalog = stringArrayHashMap !== null ? stringArrayHashMap.get(extensionBytess[i][0]) : null;
        if (inCatalog === null) {
          const formatter = new Formatter();
          escapeControlCharsFmt_RedactedBStr(shown(extension.key), formatter);
          const formatter2 = new Formatter();
          escapeControlCharsFmt_RedactedBStr(shown(extensionBytess[i][0]), formatter2);
          const formatter3 = new Formatter();
          escapeControlCharsFmt_RedactedBStr(shown(extensionBytess[i][1]), formatter3);
          const formatter4 = new Formatter();
          escapeControlCharsFmt_RedactedBStr(shown(extensionBytess[i][0]), formatter4);
          return new ThrownInstallErrorError(
            invalidLockfile(
              log,
              `packageExtensions "${formatter.text}" in .yarnrc.yml adds "${formatter2.text}@${formatter3.text}", but the catalog has no "${formatter4.text}"`,
            ),
          );
        }
        extensionBytess[i] = [extensionBytess[i][0], kept(inCatalog)];
      }
      // package.json would parse `npm:^1` as an alias for a package named `^1`
      const rest = stripNpmProtocol(extensionBytess[i][1]);
      extensionBytess[i] = [extensionBytess[i][0], kept(rest)];
    }
  }
  const data = extensionsObject(out.extensions.all()).data;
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
    const [key, rule] = expr;
    const key2 = asStr(key) ?? NOTHING;
    const problem = ruleProblem(key2, rule);
    if (problem !== null) {
      return new ThrownInstallErrorError(
        invalidLockfile(
          log,
          `packageExtensions "${formatted(f => escapeControlCharsFmt_RedactedBStr(shown(key2), f))}" in .yarnrc.yml: ${problem}`,
        ),
      );
    }
  }
  return out;
}

function readYarnrcFile(log: Log, out: Pinned<YarnRc>, folder: Bytes, rcName: Bytes, inProject: boolean): true | ThrownInstallErrorError {
  const self = pinned(GenericPath.fromParts([folder, rcName]));
  const path = self.asSlice();
  const data2 = caught((): Pinned<Buf> => File.readFromFd(fdCwd(), path), ThrownSysErrorError);
  if (data2 instanceof ThrownSysErrorError) {
    if (data2 instanceof ThrownSysErrorError) {
      const err = data2.error;
      const errno = err.getErrno();
      if (errno === SystemErrno.ENOENT || errno === SystemErrno.ENOTDIR) return true;
    }
    return new ThrownInstallErrorError(
      invalidLockfile(log, `could not read ${formatted(f => escapeControlCharsFmt_RedactedBStr(shown(path), f))}`),
    );
  }
  const data = data2;
  const data3 = data;
  const source = pinned(Source.initPathString(path, data3.bytes()));
  // The parser's messages point into `path` and `data`, which `log` outlives.
  const parseLog = Log.init();
  const root = caught((): Expr => yamlParse(source, parseLog, CyclicAliases.Reject), ThrownYamlParseError);
  if (!!(root instanceof ThrownYamlParseError)) {
    return new ThrownInstallErrorError(
      invalidLockfile(log, `${formatted(f => escapeControlCharsFmt_RedactedBStr(shown(path), f))} is not valid YAML`),
    );
  }
  if (inProject) {
    const catalog = root.get(letters("catalog"));
    if (catalog !== null) {
      const f = (group: Bytes, obj: Expr): void => {
        if (!obj.isObject()) return;
        const entry = pinned(out.catalogs.getOrPut(group, stringArrayHashMapBoxU8sStringContextDefault_Default));
        if (!entry.foundExisting) entry.valuePtr.become(StringArrayHashMap.default2<Bytes>());
        const map = entry.valuePtr;
        obj.tryForEachProperty((name, given, value) => {
          const range = scalarText(data3.bytes(), value);
          if (range !== null) {
            // Yarn allows `npm:^1.0.0` here. In a Bun catalog that would be an alias.
            map.put(name, kept(stripNpmProtocol(range)));
          }
        });
      };
      f(NOTHING, catalog);
    }
    const catalogs = root.get(letters("catalogs"));
    if (catalogs !== null) {
      catalogs.tryForEachProperty((group: Bytes, given: Loc, value: Expr): void => {
        const f = (group: Bytes, obj: Expr): void => {
          if (!obj.isObject()) return;
          const entry = pinned(out.catalogs.getOrPut(group, stringArrayHashMapBoxU8sStringContextDefault_Default));
          if (!entry.foundExisting) entry.valuePtr.become(StringArrayHashMap.default2<Bytes>());
          const map = entry.valuePtr;
          obj.tryForEachProperty((name, given, value) => {
            const range = scalarText(data3.bytes(), value);
            if (range !== null) map.put(name, kept(stripNpmProtocol(range)));
          });
        };
        f(group, value);
      });
    }
  }
  const rootData = (root.get(letters("packageExtensions")) ?? Expr.default2()).data;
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
    const [key, entry] = expr;
    const key2 = scalarText(data3.bytes(), key);
    if (key2 === null) continue;
    if (out.extensions.all().some(x => isSame(x.key, key2))) continue;
    const bytes = kept(key2);
    const data = (entry.get(letters("dependencies")) ?? Expr.default2()).data;
    const properties2: Lasting<Pinned<Property>[]> =
      data.kind === DataKind.EObject ? storeRefAsPtr<EObject>(data.value)!.properties.all() : [];
    const vec = pinned(new Vec<[Bytes, Bytes]>());
    for (const item of properties2) {
      const f2 = (p: Pinned<Property>): [Expr, Expr] | null => {
        const key = p.key;
        if (key === null) return null;
        const expr = p.value;
        if (expr === null) return null;
        return [key, expr];
      };
      const expr = f2(item);
      if (expr === null) continue;
      const f3 = ([name, range]: [Expr, Expr]): [Bytes, Bytes] | null => {
        const name2 = scalarText(data3.bytes(), name);
        if (name2 === null) return null;
        const range2 = scalarText(data3.bytes(), range);
        if (range2 === null) return null;
        return [kept(name2), kept(range2)];
      };
      const f33 = f3(expr);
      if (f33 === null) continue;
      vec.push(f33);
    }
    const entryData = (entry.get(letters("peerDependencies")) ?? Expr.default2()).data;
    const entryDataProperties: Lasting<Pinned<Property>[]> =
      entryData.kind === DataKind.EObject ? storeRefAsPtr<EObject>(entryData.value)!.properties.all() : [];
    const vec2 = pinned(new Vec<[Bytes, Bytes]>());
    for (const entryDataProperty of entryDataProperties) {
      const f2 = (p: Pinned<Property>): [Expr, Expr] | null => {
        const key = p.key;
        if (key === null) return null;
        const expr = p.value;
        if (expr === null) return null;
        return [key, expr];
      };
      const expr = f2(entryDataProperty);
      if (expr === null) continue;
      const f3 = ([name, range]: [Expr, Expr]): [Bytes, Bytes] | null => {
        const name2 = scalarText(data3.bytes(), name);
        if (name2 === null) return null;
        const range2 = scalarText(data3.bytes(), range);
        if (range2 === null) return null;
        return [kept(name2), kept(range2)];
      };
      const f33 = f3(expr);
      if (f33 === null) continue;
      vec2.push(f33);
    }
    const list = mappedList<Bytes, Bytes>(optionalNames(data3.bytes(), entry, letters("peerDependenciesMeta")).all(), item => kept(item));
    out.extensions.push(
      new PackageExtension(
        /* key */ bytes,
        /* dependencies */ vec.moved(),
        /* peerDependencies */ vec2.moved(),
        /* optionalPeers */ list.moved(),
      ),
    );
  }
  if (out.transparentWorkspaces === null) {
    const expr = root.get(letters("enableTransparentWorkspaces"));
    let x: boolean | null;
    if (expr !== null) {
      const bool = expr.asBool();
      if (bool !== null) {
        x = bool;
      } else {
        const text = scalarText(data3.bytes(), expr);
        x = text !== null ? yarnBool(text) : null;
      }
    } else {
      x = null;
    }
    out.transparentWorkspaces = x;
  }
  if (out.registry === null) {
    const str = getStr(root, letters("npmRegistryServer"));
    out.registry = str !== null && str.length !== 0 ? kept(str) : null;
  }
  const data4 = (root.get(letters("npmScopes")) ?? Expr.default2()).data;
  const properties2: Lasting<Pinned<Property>[]> =
    data4.kind === DataKind.EObject ? storeRefAsPtr<EObject>(data4.value)!.properties.all() : [];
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
    const [scope, value] = expr;
    const scope2 = asStr(scope);
    const str = getStr(value, letters("npmRegistryServer"));
    if (scope2 !== null && str !== null && str.length !== 0) {
      const url = kept(str);
      if (!out.scopeRegistries.contains(scope2)) out.scopeRegistries.put(scope2, url);
    }
  }
  return true;
}

/**
 * `source` is a `&`-separated list of `~/x.patch` (relative to the project) and `./x.patch`
 * (relative to `locator`). Builtin patches are skipped.
 */
function projectPatchPaths(source: Bytes, params: Lasting<[Bytes, Pinned<Buf>][]>): Pinned<Vec<Pinned<Buf>>> | null {
  const paths = pinned(new Vec<Pinned<Buf>>());
  const iterator = split(source, letters("&"));
  for (let one = iterator.iteratorNext(); one !== null; one = iterator.iteratorNext()) {
    const one2 = stripPrefix(one, "optional!") ?? one;
    if (one2.length === 0 || contains(one2, letters("builtin<"))) continue;
    const rest = stripPrefix(one2, "~/");
    if (rest !== null) {
      paths.push(Buf.of(rest));
    } else if (pathsPortableIsAbsolute(one2)) {
      paths.push(Buf.of(one2));
    } else {
      const dir = ownerDir(params);
      if (dir === null) return null;
      paths.push(joinFolder(dir.bytes(), one2));
    }
  }
  return paths;
}

/**
 * Splits `<percent-encoded locator>#<source>::params` into the decoded locator, the decoded
 * source, and the params.
 */
function decodePatchSpec(rest: Bytes): [Pinned<Buf>, Pinned<Buf>, Pinned<Vec<[Bytes, Pinned<Buf>]>>] {
  const [spec, params] = splitReferenceParams(rest);
  const [inner, source] = splitOnceChar(spec, ch("#")) ?? [spec, NOTHING];
  return [decodedOrAsWritten(inner), decodedOrAsWritten(source), params];
}

/**
 * Returns the key for `locatorToEntry`: the locator without `::params`, percent-decoded. A
 * nested `patch:` is encoded twice.
 */
function locatorKey(name: Bytes, reference: Bytes): Buf {
  "use inline";
  const head = splitReferenceParams(reference)[0];
  return concat(name, letters("@"), decodedOrAsWritten(head).bytes());
}

/** `file:./x#./x` -> (`file:`, `./x`), also for `portal:` and `link:` */
function splitFolderProtocol(head: Bytes): [Bytes, Bytes] | null {
  let found: [Bytes, Bytes] | null = null;
  for (const item of [letters("file:"), letters("portal:"), letters("link:")] as const) {
    const rest = stripPrefixBytes(head, item);
    if (rest !== null) {
      found = [item, rest];
      break;
    }
  }
  if (found === null) return null;
  const [protocol, path] = found;
  const parts = splitOnceChar(path, ch("#"));
  return [protocol, parts !== null ? parts[0] : path];
}

/**
 * Returns the folder of a decoded `::locator=` value. `name@workspace:path` gives `path`, and
 * `name@portal:./p::locator=<owner>` gives `<owner dir>/p`.
 */
function locatorDir(locator: Bytes, depth: u8): Pinned<Buf> | null {
  const parts = splitLocator(locator);
  if (parts === null) return null;
  const reference = parts[1];
  const path = stripPrefix(reference, "workspace:");
  if (path !== null) return Buf.of(path);
  const [head, params] = splitReferenceParams(reference);
  const folderProtocol = splitFolderProtocol(head);
  if (folderProtocol === null) return null;
  const folderProtocolPath = folderProtocol[1];
  if (dependencyDependencyExtIsTarball(folderProtocolPath)) return null;
  const owner = param(params.all(), letters("locator"));
  let base: Pinned<Buf>;
  if (owner !== null && depth < 16) {
    const buf = locatorDir(owner, (depth + 1) & 255);
    if (buf === null) return null;
    base = buf;
  } else {
    if (owner !== null) return null;
    base = new Buf();
  }
  return joinFolder(base.bytes(), folderProtocolPath);
}

/**
 * Returns the folder that a reference's relative paths start from: its `::locator=` package, or
 * else the project root.
 */
function ownerDir(params: Lasting<[Bytes, Pinned<Buf>][]>): Pinned<Buf> | null {
  "use inline";
  const locator = param(params, letters("locator"));
  return locator !== null ? locatorDir(locator, 0) : new Buf();
}

/**
 * Joins the paths the way the folder resolver stores them: `.` and `..` resolved, with `/`
 * separators on every platform.
 */
function joinFolder(base: Bytes, path: Bytes): Buf {
  return joinTarball(cowDeref_U8s(fromPortable(base)), cowDeref_U8s(fromPortable(path)));
}

/** The row of a tarball keeps the `\` that package.json has. */
function joinTarball(base: Bytes, path: Bytes): Buf {
  if (pathsIsAbsolute(path)) return Buf.of(path);
  const self = pinned(GenericPath.join([base, path]).intoPortable());
  return Buf.of(self.asSlice());
}

const enum EntryKind {
  Workspace,
  Package,
  /** A `patch:` locator. It shares the package id of the locator that it patches. */
  Patch,
}

class Entry implements Value {
  constructor(
    public kind: EntryKind,
    public expr: Expr,
    public name: Bytes,
    /** text after `name@` in `resolution` */
    public reference: Bytes,
    public packageId: u32,
  ) {}

  moved(): Entry {
    return new Entry(this.kind, this.expr, this.name, this.reference, this.packageId);
  }

  become(this: Pinned<Entry>, other: Entry): void {
    this.kind = other.kind;
    this.expr = other.expr;
    this.name = other.name;
    this.reference = other.reference;
    this.packageId = other.packageId;
  }
}

function addRewrite(rewrites: Pinned<Vec<[Bytes, Bytes, Bytes]>>, name: Bytes, spec: Bytes, newSpec: Bytes): void {
  if (
    !rewrites.all().some(([of, from]) => {
      return isSame(of, name) && isSame(from, spec);
    })
  ) {
    rewrites.push([kept(name), kept(spec), kept(newSpec)]);
  }
}

/** Yarn's descriptor range of a manifest dependency, where bun reads another one. */
class OriginalSpecs implements Value {
  constructor(
    readonly byDependency: Inline<Pinned<HashMap<u32, Bytes, AutoHashContext, typeof OfAutoHashContext21>>>,
    /**
     * Dependencies that are in several groups with different ranges. Yarn installs one range for
     * the name, and Bun reads each group.
     */
    readonly inSeveralGroups: Inline<Pinned<Vec<u32>>>,
  ) {}

  static default(): OriginalSpecs {
    "use inline";
    return new OriginalSpecs(HashMap.default2(OfAutoHashContext21), new Vec<u32>());
  }
}

class Workspace implements Value {
  constructor(
    /** relative to the project root, posix separators */
    public path: Bytes,
    public name: Bytes,
    public packageId: u32,
    readonly rewrites: Inline<Pinned<Vec<[Bytes, Bytes, Bytes]>>>,
  ) {}

  moved(): Workspace {
    return new Workspace(this.path, this.name, this.packageId, this.rewrites.moved());
  }

  become(this: Pinned<Workspace>, other: Workspace): void {
    this.path = other.path;
    this.name = other.name;
    this.packageId = other.packageId;
    this.rewrites.become(other.rewrites);
  }
}

function packageJson(
  manager: PackageManager,
  log: Log,
  absPath: Bytes,
  options: GetJSONOptions,
): Pinned<MapEntry> | ThrownInstallErrorError {
  const result = getResultUnwrap(manager.workspacePackageJsonCache.getWithPath(log, absPath, options));
  if (result instanceof ThrownInstallErrorError) return new ThrownInstallErrorError({ kind: ErrorKind.InvalidPackageJSON });
  return result;
}

export function migrateYarnBerryLockfile(
  this_: Lockfile,
  manager: PackageManager,
  log: Log,
  data: Bytes,
): LoadResult | ThrownInstallErrorError {
  initEmpty(this_);
  yarnMigrationInc(1);
  const silent = logLevelIsSilent(manager.options.logLevel);
  if (mayHoldMergeKey(data))
    return new ThrownInstallErrorError(invalidLockfile(log, 'yarn.lock has a "<<" merge key, which yarn and bun read differently'));
  // The nodes are allocated in `arena`, because later package.json reads reset the thread-local
  // `Store`.
  const source = pinned(Source.initPathString(letters("yarn.lock"), data));
  const parsed = caught(() => yamlParse(source, log, CyclicAliases.Reject), ThrownYamlParseError);
  if (!!(parsed instanceof ThrownYamlParseError)) return new ThrownInstallErrorError(invalidLockfile(log, "yarn.lock is not valid YAML"));
  const root = parsed;
  if (root.data.kind !== DataKind.EObject) return new ThrownInstallErrorError(invalidLockfile(log, "yarn.lock must be a YAML mapping"));
  const rootLetters = root.get(letters("__metadata"));
  const expr = rootLetters !== null ? rootLetters.get(letters("version")) : null;
  const version = expr !== null ? scalarText(data, expr) : null;
  if (version === null) return new ThrownInstallErrorError(invalidLockfile(log, "yarn.lock is missing __metadata.version"));
  // 4 is yarn 2.0's lockfile and 10 is the newest (yarn 4)
  if (!(
    (version.length === 1 && version[0] === ch("4")) ||
    (version.length === 1 && version[0] === ch("5")) ||
    (version.length === 1 && version[0] === ch("6")) ||
    (version.length === 1 && version[0] === ch("7")) ||
    (version.length === 1 && version[0] === ch("8")) ||
    (version.length === 1 && version[0] === ch("9")) ||
    isText(version, "10")
  )) {
    return new ThrownInstallErrorError(
      invalidLockfile(log, `yarn.lock version ${formatted(f => escapeControlCharsFmt_RedactedBStr(shown(version), f))} is not supported`),
    );
  }
  const key = duplicateKey(data, root, 3);
  if (key !== null) {
    return new ThrownInstallErrorError(
      invalidLockfile(
        log,
        `yarn.lock has the key "${formatted(f => escapeControlCharsFmt_RedactedBStr(shown(key), f))}" more than once in one mapping`,
      ),
    );
  }
  const yarnrc = readYarnrc(log, manager);
  if (yarnrc instanceof ThrownInstallErrorError) return yarnrc;
  // `catalog:` ranges must resolve while this install parses package.json.
  const all = yarnrc.catalogs.inner.keys.all();
  const stringArrayHashMaps = yarnrc.catalogs.inner.values.all();
  const count = Math.min(all.length, stringArrayHashMaps.length);
  for (let i = 0; i < count; i++) {
    const group = all[i];
    const names = stringArrayHashMaps[i];
    const bytess = names.inner.keys.all();
    const namesBytess = names.inner.values.all();
    const count2 = Math.min(bytess.length, namesBytess.length);
    for (let i2 = 0; i2 < count2; i2++) {
      const depNameStr = bytess[i2];
      const range = namesBytess[i2];
      const depName = new SemverStringBuf(this_.buffers.stringBytes, this_.stringPool).appendExternal(depNameStr);
      const version = new SemverStringBuf(this_.buffers.stringBytes, this_.stringPool).append(range);
      const sliced = stringSliced(version, this_.buffers.stringBytes.bytes());
      const parsed = dependencyParse<u64, Log | null>(depName.value, depName.hash, sliced.slice, sliced, log, null);
      if (parsed === null) continue;
      const dep = pinned(new Dependency(depName.hash, depName.value, /* version */ parsed, internalBitFlagsDefault()));
      const groupStr = new SemverStringBuf(this_.buffers.stringBytes, this_.stringPool).append(group);
      const buf = this_.buffers.stringBytes.bytes();
      const map = this_.catalogs.getOrPutGroup(buf, groupStr);
      const ctx: ArrayHashContext = new ArrayHashContext(buf, buf);
      const entry = pinned(map.getOrPutAdapted(depName.value, ctx, Dependency.default));
      const to = entry.keyPtr;
      aim<[u64]>(to, depName.value);
      entry.valuePtr.become(dep);
    }
  }
  // -- 1. index the lockfile entries -------------------------------------
  const entries = pinned(roomyRecords<Entry>(root.propertyCount()));
  // descriptor as yarn writes it ("name@npm:^1") -> entry
  const descriptorToEntry = pinned(StringArrayHashMap.default2<usize>());
  // locator without `::params` ("name@npm:1.2.3") -> entry
  const locatorToEntry = pinned(StringArrayHashMap.default2<usize>());
  // workspace path in the lockfile -> entry
  const lockfileWorkspaces = pinned(StringArrayHashMap.default2<usize>());
  const rootData = root.data as Data;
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
    const key2 = scalarText(data, key);
    if (key2 === null) return new ThrownInstallErrorError(invalidLockfile(log, "yarn.lock has a key that is not a string"));
    if (isText(key2, "__metadata")) continue;
    if (!value.isObject()) {
      return new ThrownInstallErrorError(
        invalidLockfile(log, `yarn.lock entry "${formatted(f => escapeControlCharsFmt_RedactedBStr(shown(key2), f))}" is not a mapping`),
      );
    }
    const resolution = getStr(value, letters("resolution"));
    if (resolution === null) {
      return new ThrownInstallErrorError(
        invalidLockfile(log, `yarn.lock entry "${formatted(f => escapeControlCharsFmt_RedactedBStr(shown(key2), f))}" has no resolution`),
      );
    }
    const parts = splitLocator(resolution);
    const bytes = parts !== null ? (parts[0].length !== 0 ? parts : null) : null;
    if (bytes === null) {
      return new ThrownInstallErrorError(
        invalidLockfile(
          log,
          `yarn.lock entry "${formatted(f => escapeControlCharsFmt_RedactedBStr(shown(key2), f))}" has an invalid resolution "${formatted(f => escapeControlCharsFmt_RedactedBStr(shown(resolution), f))}"`,
        ),
      );
    }
    const [name, reference] = bytes;
    const idx = entries.length;
    const path = stripPrefix(reference, "workspace:");
    let kind: EntryKind;
    if (path !== null) {
      lockfileWorkspaces.putUsize(path, idx);
      kind = EntryKind.Workspace;
    } else if (startsWithText(reference, "patch:")) {
      kind = EntryKind.Patch;
    } else {
      kind = EntryKind.Package;
    }
    entries.push(new Entry(kind, /* expr */ value, name, reference, INVALID_PACKAGE_ID));
    // Yarn splits on `,` and the spaces around it, so a space at the end of the key is kept.
    const iterator = split(key2, letters(","));
    const descriptors = pinned(new Vec<Bytes>());
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) descriptors.push(next);
    const bytess = descriptors.all();
    for (let n = 0; n < bytess.length; n++) {
      const desc = bytess[n];
      let desc2 = desc;
      if (n > 0) desc2 = trimLeft(desc2, letters(" "));
      if (n + 1 < descriptors.length) desc2 = trimRight(desc2, letters(" "));
      if (desc2.length === 0) continue;
      const e = pinned(descriptorToEntry.getOrPutUsize(desc2));
      if (e.foundExisting) {
        const formatter = new Formatter();
        escapeControlCharsFmt_RedactedBStr(shown(desc2), formatter);
        return new ThrownInstallErrorError(invalidLockfile(log, `yarn.lock has more than one entry for "${formatter.text}"`));
      }
      aim<usize>(e.valuePtr, idx);
    }
    locatorToEntry.putUsize(locatorKey(name, reference).bytes(), idx);
  }
  const rootEntry = lockfileWorkspaces.get(letters("."));
  if (rootEntry === null)
    return new ThrownInstallErrorError(invalidLockfile(log, 'yarn.lock has no root workspace entry ("@workspace:.")'));
  // -- 2. root + workspaces from disk ---------------------------------------
  const rootJsonPath = rootPackageJsonPath();
  const rootJson = packageJson(manager, log, rootJsonPath, GetJSONOptions.default());
  if (rootJson instanceof ThrownInstallErrorError) return rootJson;
  // `processNamesArray` resolves globs relative to the source's directory.
  const rootSource = pinned(rootJson.source.clone());
  const rootManifest = rootJson.root;
  const workspaceMap = pinned(WorkspaceMap.init());
  const processManifest = workspaceMap.processManifest(manager.workspacePackageJsonCache, log, rootManifest, rootSource, {
    kind: MissingWorkspaceKind.Skip,
  });
  if (processManifest instanceof ThrownInstallErrorError) return processManifest;
  const workspaces = pinned(roomyRecords<Workspace>(workspaceMap.count()));
  const keys = workspaceMap.keys();
  const values = workspaceMap.values();
  const count2 = Math.min(keys.length, values.length);
  for (let i = 0; i < count2; i++) {
    const path = keys[i];
    const ws = values[i];
    const version = ws.version;
    recordWorkspace(this_, ws.name, path, version);
    workspaces.push(new Workspace(kept(path), kept(ws.name), INVALID_PACKAGE_ID, /* rewrites */ new Vec<[Bytes, Bytes, Bytes]>()));
  }
  const bytess = lockfileWorkspaces.inner.keys.all();
  const lockfileWorkspacesAll = lockfileWorkspaces.inner.values.all();
  const count3 = Math.min(bytess.length, lockfileWorkspacesAll.length);
  for (let i = 0; i < count3; i++) {
    const path = bytess[i];
    if (!isText(path, ".") && workspaceMap.get(path) === null) {
      return new ThrownInstallErrorError(
        invalidLockfile(
          log,
          `yarn.lock workspace "${formatted(f => escapeControlCharsFmt_RedactedBStr(shown(path), f))}" is not one of the package.json "workspaces"`,
        ),
      );
    }
  }
  // The rules in file order, as (parent, `name[@range]`, target). Yarn skips the ones it can't
  // parse.
  const resolutions = pinned(new Vec<[Parent | null, Bytes, Bytes]>());
  const rootManifestData = (rootManifest.get(letters("resolutions")) ?? Expr.default2()).data;
  const rootManifestDataProperties: Lasting<Pinned<Property>[]> =
    rootManifestData.kind === DataKind.EObject ? storeRefAsPtr<EObject>(rootManifestData.value)!.properties.all() : [];
  for (const rootManifestDataProperty of rootManifestDataProperties) {
    const f = (p: Pinned<Property>): [Expr, Expr] | null => {
      const key = p.key;
      if (key === null) return null;
      const expr = p.value;
      if (expr === null) return null;
      return [key, expr];
    };
    const expr = f(rootManifestDataProperty);
    if (expr === null) continue;
    const [k, v] = expr;
    const k2 = asStr(k);
    const v2 = asStr(v);
    if (k2 !== null && v2 !== null) {
      const keyParts = resolutionKeyParts(k2);
      if (keyParts !== null) {
        const [parent, pattern] = keyParts;
        resolutions.push([parent, pattern, v2]);
      }
    }
  }
  // package.json already has what `bun add` or `bun update` asks for. These are skipped here so
  // that they get resolved.
  const updateRequests = manager.updateRequests;
  const requested = pinned(new Vec<[Bytes, Pinned<Buf>]>());
  requested.reserve(updateRequests.length);
  for (const updateRequest of updateRequests) {
    requested.push([updateRequest.name, Buf.of(stringSlice(updateRequest.version.literal, updateRequest.getVersionBuf()))]);
  }
  const beingAdded = (name: Bytes, spec: Bytes): boolean => {
    return (
      requested.all().some(([requestedName, literal]) => {
        return requestedName.length === 0 ? isSame(literal.bytes(), name) || isSame(literal.bytes(), spec) : isSame(requestedName, name);
      }) && MIGRATE_YARN_BERRY_LOCKFILE_TABLE.every(x => !descriptorToEntry.contains(concat(name, x, spec).bytes()))
    );
  };
  const rootRewrites = pinned(new Vec<[Bytes, Bytes, Bytes]>());
  const originalSpecs = pinned(OriginalSpecs.default());
  // bun gets a patch through `patchedDependencies` and the pinned range as the override
  const parents = resolutions.all();
  for (const [, pattern, target] of parents) {
    const name = dependencySplitNameAndMaybeVersion(pattern)[0];
    const newSpec = yarnOnlyRangeForBun(name, target);
    if (newSpec !== null) addRewrite(rootRewrites, name, target, newSpec.bytes());
  }
  const pkg = pinned(Package.default());
  const name = getStr(rootManifest, letters("name"));
  if (name !== null) {
    pkg.nameHash = stringHash(name);
    pkg.name = new SemverStringBuf(this_.buffers.stringBytes, this_.stringPool).appendWithHash(name, pkg.nameHash);
  }
  const manifestDependencies = appendManifestDependencies(
    this_,
    log,
    pkg,
    rootManifest,
    workspaces,
    rootRewrites,
    originalSpecs,
    beingAdded,
  );
  if (manifestDependencies instanceof ThrownInstallErrorError) return manifestDependencies;
  pkg.meta.id = 0;
  pkg.resolution.become(ResolutionType.initRoot());
  const bin = rootManifest.get(letters("bin"));
  if (bin !== null) {
    pkg.bin = Bin.parseAppend(bin, pinned(new SemverStringBuf(this_.buffers.stringBytes, this_.stringPool)), this_.buffers.externStrings);
  }
  const hash = pkg.nameHash;
  this_.packages.name.push(pkg.name);
  this_.packages.nameHash.push(pkg.nameHash);
  this_.packages.resolution.push(pkg.resolution.copy());
  this_.packages.dependencies.push(pkg.dependencies);
  this_.packages.resolutions.push(pkg.resolutions);
  this_.packages.meta.push(pkg.meta.copy());
  this_.packages.bin.push(pkg.bin);
  this_.packages.scripts.push(pkg.scripts);
  this_.packages.len++;
  this_.getOrPutId(0, hash);
  entries.room[rootEntry].packageId = 0;
  for (const workspace of workspaces.all()) {
    const jsonPath = workspacePackageJsonPath(workspace.path);
    const json = packageJson(manager, log, jsonPath, GetJSONOptions.default());
    if (json instanceof ThrownInstallErrorError) return json;
    const manifest = json.root;
    const nameHash = stringHash(workspace.name);
    const appendWithHash = new SemverStringBuf(this_.buffers.stringBytes, this_.stringPool).appendWithHash(workspace.name, nameHash);
    const resolution = pinned(
      ResolutionType.init({
        kind: TaggedValueKind.Workspace,
        value: new SemverStringBuf(this_.buffers.stringBytes, this_.stringPool).append(workspace.path),
      }),
    );
    const pkg = pinned(
      new Package<u64>(
        /* name */ appendWithHash,
        nameHash,
        resolution.moved(),
        /* dependencies */ ExternalSlice.default2(),
        /* resolutions */ ExternalSlice.default2(),
        Meta.init(),
        Bin.default(),
        Scripts.default(),
      ),
    );
    const manifestDependencies = appendManifestDependencies(this_, log, pkg, manifest, null, workspace.rewrites, originalSpecs, beingAdded);
    if (manifestDependencies instanceof ThrownInstallErrorError) return manifestDependencies;
    parseManifestBin(this_, pkg, manifest);
    workspace.packageId = this_.appendPackageDedupe(pkg);
    const idx = lockfileWorkspaces.get(workspace.path);
    if (idx !== null) entries.room[idx].packageId = workspace.packageId;
  }
  // -- 3. third-party packages -----------------------------------------------
  const entryOfPackage = pinned(new Vec<usize | null>());
  const end = entries.length;
  for (let i = 0; i < end; i++) {
    if (entries.room[i].kind !== EntryKind.Package) continue;
    const entryExpr = entries.room[i].expr;
    const name = entries.room[i].name;
    const reference = entries.room[i].reference;
    const nameHash = stringHash(name);
    const parts = splitReferenceParams(reference);
    const [head, params] = parts;
    // exec:, custom protocols from plugins, ...
    const version = stripPrefix(head, "npm:");
    let resolution: Pinned<ResolutionType<u64>>;
    if (version !== null) {
      // `resolution` always has the real package's name, never an alias.
      const versionStr = new SemverStringBuf(this_.buffers.stringBytes, this_.stringPool).append(version);
      const parsed = pinned(versionTypeParse(stringSliced(versionStr, this_.buffers.stringBytes.bytes())));
      if (!parsed.valid || parsed.wildcard !== Wildcard.None) {
        return new ThrownInstallErrorError(
          invalidLockfile(
            log,
            `yarn.lock entry "${formatted(f => escapeControlCharsFmt_RedactedBStr(shown(reference), f))}" has an invalid version`,
          ),
        );
      }
      const parsedVersion = parsed.version.min();
      const url2 = param(params.all(), letters("__archiveUrl"));
      let url: SemverStringString;
      if (url2 !== null) {
        const configured = pinned(registryWithoutAuth(scopeForPackageName(manager, name).url.href));
        // The integrity comes from the registry Bun is configured with. If Yarn uses a
        // different one, report that.
        if (!urlIsUnderRegistry(url2, configured.bytes())) {
          const registry = registryFor(manager, log, yarnrc, name);
          if (registry instanceof ThrownInstallErrorError) return registry;
        }
        url = new SemverStringBuf(this_.buffers.stringBytes, this_.stringPool).append(url2);
      } else {
        const registry = registryFor(manager, log, yarnrc, name);
        if (registry instanceof ThrownInstallErrorError) return registry;
        const url2 = buildUrl(registry.bytes(), name, parsedVersion, this_.buffers.stringBytes.bytes());
        url = new SemverStringBuf(this_.buffers.stringBytes, this_.stringPool).append(url2);
      }
      resolution = ResolutionType.init({ kind: TaggedValueKind.Npm, value: new VersionedURLType<u64>(url, parsedVersion) });
    } else {
      const parts = splitFolderProtocol(head);
      if (parts !== null) {
        const [protocol, path] = parts;
        // relative to the package that declared it (`::locator=name@workspace:path`)
        const base = ownerDir(params.all());
        if (base === null) {
          return new ThrownInstallErrorError(
            invalidLockfile(
              log,
              `yarn.lock entry "${formatted(f => escapeControlCharsFmt_RedactedBStr(shown(name), f))}@${formatted(f => escapeControlCharsFmt_RedactedBStr(shown(reference), f))}" is a path inside a package that is not a folder of the project`,
            ),
          );
        }
        const joined = pinned(joinFolder(base.bytes(), path));
        if (isText(protocol, "link:")) {
          resolution = ResolutionType.initSymlink(
            new SemverStringBuf(this_.buffers.stringBytes, this_.stringPool).append(cowDeref_U8s(linkPathForLockfile(joined.bytes()))),
          );
        } else if (dependencyDependencyExtIsTarball(joined.bytes())) {
          const tarball = pinned(joinTarball(base.bytes(), path));
          resolution = ResolutionType.init({
            kind: TaggedValueKind.LocalTarball,
            value: new SemverStringBuf(this_.buffers.stringBytes, this_.stringPool).append(tarball.bytes()),
          });
        } else {
          if (isText(protocol, "portal:") && !silent) {
            const p = shown(name);
            const p2 = shown(path);
            const p3 = shown(joined.bytes());
            printTintedTo(
              Destination.Stderr,
              c =>
                `${c.yellow}warn${c.r}${c.d}:${c.r} migrating "${formatted(f => escapeControlCharsFmt_RedactedBStr(p, f))}@portal:${formatted(f => escapeControlCharsFmt_RedactedBStr(p2, f))}" as "file:${formatted(f => escapeControlCharsFmt_RedactedBStr(p3, f))}": folder is copied, not linked (make it a workspace to keep it linked)\n`,
            );
            flush();
          }
          resolution = ResolutionType.init({
            kind: TaggedValueKind.Folder,
            value: new SemverStringBuf(this_.buffers.stringBytes, this_.stringPool).append(joined.bytes()),
          });
        }
      } else if (isGitReference(head)) {
        const gitResolution2 = gitResolution(this_, log, name, head);
        if (gitResolution2 instanceof ThrownInstallErrorError) return gitResolution2;
        resolution = gitResolution2;
      } else if (startsWithText(head, "https://") || startsWithText(head, "http://")) {
        resolution = ResolutionType.init({
          kind: TaggedValueKind.RemoteTarball,
          value: new SemverStringBuf(this_.buffers.stringBytes, this_.stringPool).append(head),
        });
      } else {
        return new ThrownInstallErrorError(
          invalidLockfile(
            log,
            `yarn.lock entry "${formatted(f => escapeControlCharsFmt_RedactedBStr(shown(name), f))}@${formatted(f => escapeControlCharsFmt_RedactedBStr(shown(reference), f))}" uses a protocol bun does not support`,
          ),
        );
      }
    }
    const name2 = new SemverStringBuf(this_.buffers.stringBytes, this_.stringPool).appendWithHash(name, nameHash);
    const resolution2 = pinned(resolution.copy());
    const pkg = pinned(
      new Package<u64>(
        name2,
        nameHash,
        resolution2.moved(),
        /* dependencies */ ExternalSlice.default2(),
        /* resolutions */ ExternalSlice.default2(),
        Meta.init(),
        Bin.default(),
        Scripts.default(),
      ),
    );
    const extended = extensionsOf(yarnrc, descriptorToEntry, data, name, entryExpr);
    const added = appendEntryDependencies(this_, log, pkg, data, name, entryExpr, extended);
    if (added instanceof ThrownInstallErrorError) return added;
    const bin2 = entryExpr.get(letters("bin"));
    if (bin2 !== null) {
      pkg.bin = Bin.parseAppend(
        bin2,
        pinned(new SemverStringBuf(this_.buffers.stringBytes, this_.stringPool)),
        this_.buffers.externStrings,
      );
    }
    const cond = getStr(entryExpr, letters("conditions"));
    if (cond !== null) {
      const [lhs, lhs2, lhs3]: [OperatingSystem, Architecture, Libc] = parseConditions(cond);
      pkg.meta.os = lhs;
      pkg.meta.arch = lhs2;
      pkg.meta.libc = lhs3;
    }
    const pid = this_.appendPackageDedupe(pkg);
    entries.room[i].packageId = pid;
    this_.recordPackageExtensions(pid, added.all());
    if (entryOfPackage.length <= pid) entryOfPackage.resize(pid + 1, null);
    entryOfPackage.room[pid] = i as usize | null;
  }
  // A patch can wrap another patch, so repeat until every chain has reached a package.
  // ("name@version", patch path)
  const patched = pinned(new Vec<[Pinned<Buf>, Pinned<Buf>]>());
  // ("name@version", files, the first)
  const stacked = pinned(new Vec<[Pinned<Buf>, usize, Pinned<Buf>]>());
  const patchedPackages = pinned(HashMap.default2<u32, true, AutoHashContext, typeof OfAutoHashContext21>(OfAutoHashContext21));
  const entriesEnd = entries.length;
  const vec = pinned(new Vec<usize>());
  for (let item = 0; item < entriesEnd; item++) {
    if (entries.room[item].kind !== EntryKind.Patch) continue;
    vec.push(item);
  }
  let pending = vec;
  for (;;) {
    const before = pending.length;
    const stillPending = pinned(new Vec<usize>());
    for (const item of pending.all()) {
      const name = entries.room[item].name;
      const [inner, source, params]: [Pinned<Buf>, Pinned<Buf>, Pinned<Vec<[Bytes, Pinned<Buf>]>>] = decodePatchSpec(
        cut(entries.room[item].reference, 6),
      );
      // the inner locator may itself carry ::params
      const [innerName, innerReference] = splitLocator(inner.bytes()) ?? [name, inner.bytes()];
      const innerKey = pinned(locatorKey(innerName, innerReference));
      const innerIdx = locatorToEntry.get(innerKey.bytes());
      if (innerIdx === null) {
        return new ThrownInstallErrorError(
          invalidLockfile(
            log,
            `yarn.lock patch "${formatted(f => escapeControlCharsFmt_RedactedBStr(shown(entries.room[item].reference), f))}" patches "${formatted(f => escapeControlCharsFmt_RedactedBStr(shown(innerKey.bytes()), f))}", which is not in the lockfile`,
          ),
        );
      }
      const pid = entries.room[innerIdx].packageId;
      if (pid === INVALID_PACKAGE_ID) {
        if (entries.room[innerIdx].kind === EntryKind.Patch) stillPending.push(item);
        continue;
      }
      entries.room[item].packageId = pid;
      patchedPackages.insert_12(pid, true);
      const paths = projectPatchPaths(source.bytes(), params.all());
      let outside: Pinned<Buf> | null;
      if (paths === null) {
        outside = source;
      } else {
        const bufs = paths.all();
        const found =
          bufs.find(
            item =>
              item.length === 0 ||
              isText(item.bytes(), ".") ||
              containsChar(item.bytes(), 0) ||
              pathsPortableIsAbsolute(item.bytes()) ||
              hasDotDot(item.bytes()),
          ) ?? null;
        outside = found;
      }
      if (outside !== null) {
        const path = outside;
        return new ThrownInstallErrorError(
          invalidLockfile(
            log,
            `yarn.lock patch file "${formatted(f => escapeControlCharsFmt_RedactedBStr(shown(path.bytes()), f))}" is not a file inside the project`,
          ),
        );
      }
      const paths2 = paths ?? pinned(new Vec<Pinned<Buf>>());
      if (paths2.length === 0) continue;
      const key = patchedDependencyKey(this_, entries.room[innerIdx].name, pid);
      if (key === null) {
        return new ThrownInstallErrorError(
          invalidLockfile(
            log,
            `yarn.lock patches "${formatted(f => escapeControlCharsFmt_RedactedBStr(shown(entries.room[innerIdx].name), f))}" with "${formatted(f => escapeControlCharsFmt_RedactedBStr(shown(paths2.room[0].bytes()), f))}"; bun does not patch packages installed from a project folder`,
          ),
        );
      }
      if (paths2.length > 1) {
        if (
          !stacked.all().some(([k]) => {
            return isSame(k.bytes(), key.bytes());
          })
        ) {
          stacked.push([key, paths2.length, paths2.swapRemove(0)]);
        }
        continue;
      }
      // several descriptors / `resolutions` selectors can point at one patch entry
      const path = paths2.swapRemove(0);
      const found =
        patched.all().find(([k]) => {
          return isSame(k.bytes(), key.bytes());
        }) ?? null;
      if (found === null) {
        patched.push([key, path]);
      } else if (found !== null) {
        const existing = found[1];
        if (!isSame(existing.bytes(), path.bytes())) {
          return new ThrownInstallErrorError(
            invalidLockfile(
              log,
              `yarn.lock patches "${formatted(f => escapeControlCharsFmt_RedactedBStr(shown(key.bytes()), f))}" with both "${formatted(f => escapeControlCharsFmt_RedactedBStr(shown(existing.bytes()), f))}" and "${formatted(f => escapeControlCharsFmt_RedactedBStr(shown(path.bytes()), f))}"; bun applies one patch per package`,
            ),
          );
        }
      }
    }
    if (stillPending.length === 0 || stillPending.length === before) break;
    pending = stillPending;
  }
  if (stacked.length !== 0) {
    if (stacked.length === 1) {
      const key = stacked.room[0][0];
      const count = stacked.room[0][1];
      const first = stacked.room[0][2];
      return new ThrownInstallErrorError(
        invalidLockfile(
          log,
          `yarn.lock patches "${formatted(f => escapeControlCharsFmt_RedactedBStr(shown(key.bytes()), f))}" with ${count} files ("${formatted(f => escapeControlCharsFmt_RedactedBStr(shown(first.bytes()), f))}", ...); bun applies one patch per package \xe2\x80\x94 merge them into one file`,
        ),
      );
    }
    const several = stacked.all();
    const names = pinned(new Vec<string>());
    names.reserve(several.length);
    for (const [key, count] of several) {
      names.push(`"${formatted(f => escapeControlCharsFmt_RedactedBStr(shown(key.bytes()), f))}" with ${count}`);
    }
    return new ThrownInstallErrorError(
      invalidLockfile(
        log,
        `yarn.lock applies several patch files to ${several.length} packages (${names.all().join(", ")}). bun supports one per package, merge them`,
      ),
    );
  }
  // -- 4. bind dependency edges ---------------------------------------------
  const depCount = this_.buffers.dependencies.length;
  this_.buffers.resolutions.length = 0;
  this_.buffers.resolutions.resize(depCount, INVALID_PACKAGE_ID);
  const key2 = pinned(new Buf(128));
  // yarn binds the target of a `resolutions` rule to the root workspace
  const rootLocator = pinned(new Buf());
  const bytess2: Lasting<Bytes[]> = [entries.room[rootEntry].name, letters("@workspace:.")];
  for (const part of bytess2) percentEncodeUriComponent(part, rootLocator);
  const end2 = this_.packages.len;
  for (let pkgId = 0; pkgId < end2; pkgId++) {
    // this package's yarn locator, as (name, reference)
    const res = pinned(multiArrayListItemsResolution(this_.packages)[pkgId].copy());
    const wsPath: Bytes | null =
      res.tag === TAG_Root
        ? letters(".")
        : res.tag === TAG_Workspace
          ? stringSlice(res.workspace(), this_.buffers.stringBytes.bytes())
          : null;
    let owner: [Pinned<Buf>, Pinned<Buf>] | null;
    if (wsPath !== null) {
      // yarn names an unnamed workspace itself (`root-workspace-0b6124`)
      const idx = lockfileWorkspaces.get(wsPath);
      const wsName =
        idx !== null
          ? entries.room[idx].name
          : stringSlice(multiArrayListItemsName(this_.packages)[pkgId], this_.buffers.stringBytes.bytes());
      owner = [Buf.of(wsName), concat(letters("workspace:"), wsPath)];
    } else {
      const idx: usize | null = pkgId < entryOfPackage.length ? entryOfPackage.room[pkgId] : null;
      owner = idx !== null ? [Buf.of(entries.room[idx].name), Buf.of(entries.room[idx].reference)] : null;
    }
    let ownerName: Bytes;
    if (owner !== null) {
      const n = owner[0];
      ownerName = n.bytes();
    } else {
      ownerName = NOTHING;
    }
    // relative protocols (`file:`, `portal:`, `link:`) are keyed by the declaring package
    let ownerLocator: Pinned<Buf> | null;
    if (owner !== null) {
      const [name, reference] = owner;
      const locator = pinned(new Buf());
      const bytess: Lasting<Bytes[]> = [name.bytes(), letters("@"), reference.bytes()];
      for (const part of bytess) percentEncodeUriComponent(part, locator);
      ownerLocator = locator;
    } else {
      ownerLocator = null;
    }
    const isPatched = patchedPackages.containsKey(pkgId >>> 0, autoHashContextCtxHash_U32);
    const deps = multiArrayListItemsDependencies(this_.packages)[pkgId];
    const from = deps.off;
    const end = deps.end();
    for (let depId = from; depId < end; depId++) {
      const dep = pinned(this_.buffers.dependencies.room[depId].clone());
      // The range yarn installs for the name can be the `catalog:` of another group.
      const yarnRange = originalSpecs.byDependency.get(depId, autoHashContextCtxHash_U32, autoHashContextCtxEql_U32);
      const group: Bytes | null = yarnRange !== null ? stripPrefix(yarnRange, "catalog:") : null;
      let catalog: SemverStringString | null;
      if (group !== null) {
        catalog = new SemverStringBuf(this_.buffers.stringBytes, this_.stringPool).append(group);
      } else {
        if (group === null && yarnRange === null && dep.version.value.kind === DependencyVersionValueKind.Catalog) {
          catalog = dep.version.value.value;
        } else {
          catalog = null;
        }
      }
      const name = stringSlice(dep.name, this_.buffers.stringBytes.bytes());
      const originalLiteral = stringSlice(dep.version.literal, this_.buffers.stringBytes.bytes());
      // `catalog:` -> the catalog's range, which is what yarn keyed the entry by
      let catalogRange: Pinned<Buf> | null;
      if (catalog !== null) {
        const dependency = this_.catalogs.get(this_, catalog, dep.name);
        catalogRange = dependency !== null ? Buf.of(stringSlice(dependency.version.literal, this_.buffers.stringBytes.bytes())) : null;
      } else {
        catalogRange = null;
      }
      const bytes: Bytes | null = catalogRange !== null ? catalogRange.bytes() : yarnRange;
      const literal = bytes ?? originalLiteral;
      // Like in Yarn, the first matching rule in file order wins, before any descriptor
      // lookup.
      let rule: [Parent | null, Bytes, Bytes] | null;
      if (behaviorIsPeer(dep.behavior) || behaviorIsWorkspace(dep.behavior)) {
        rule = null;
      } else {
        const parents = resolutions.all();
        let found: [Parent | null, Bytes, Bytes] | null = null;
        for (const parent of parents) {
          const [parent2, pattern] = parent;
          let holds: boolean;
          if (parent2 !== null) {
            if (owner !== null) {
              const [ownerName, reference] = owner;
              const it =
                isSame(parent2.name, ownerName.bytes()) &&
                holdsFor(
                  parent2.range.length === 0 ||
                    (!isPatched &&
                      (hasProtocol(parent2.range)
                        ? isSame(parent2.range, reference.bytes())
                        : isSomeAnd(stripPrefix(reference.bytes(), "npm:"), stripPrefix2 => isSame(stripPrefix2, parent2.range)))),
                  it => it,
                );
              holds = it;
            } else {
              holds = false;
            }
          } else {
            holds = true;
          }
          if (holds && resolutionPatternMatches(pattern, name, originalLiteral, literal)) {
            found = parent;
            break;
          }
        }
        rule = found;
      }
      let found: usize | null;
      if (rule !== null) {
        const target = rule[2];
        found = resolutionTargetEntry(name, target, rootLocator.bytes(), descriptorToEntry);
      } else {
        // 1. exactly as written (workspace:, patch:, npm: aliases, URLs)
        key2.length = 0;
        key2.add(name);
        key2.push(ch("@"));
        key2.add(literal);
        const key = key2.bytes();
        found = descriptorToEntry.get(key);
        // 2. how yarn normalizes a bare range / tag
        if (found === null && !hasProtocol(literal)) {
          key2.truncate(name.length + 1);
          if (dep.version.tag() === DependencyVersionTag.Github && !startsWithText(literal, "github:")) {
            key2.addShort(0x3a627568746967n, 7);
            key2.add(literal);
          } else {
            key2.addShort(0x3a6d706en, 4);
            key2.add(literal.length === 0 ? letters("*") : literal);
          }
          const key = key2.bytes();
          found = descriptorToEntry.get(key);
        }
        // 3. relative protocols (file:, portal:, link:) are keyed per declaring package
        if (found === null && ownerLocator !== null) {
          const rewrittenFrom = rangeBeforeRewrite(literal);
          const bytess: Lasting<Bytes[]> = [literal];
          const bytess2: Lasting<Bytes[]> = rewrittenFrom !== null ? [rewrittenFrom.bytes()] : [];
          let found2: usize | null = null;
          outer3: {
            for (const item of [literal] as const) {
              const key = concat(name, letters("@"), item, letters("::locator="), ownerLocator.bytes()).bytes();
              const x = descriptorToEntry.get(key);
              if (x !== null) {
                found2 = x;
                break outer3;
              }
            }
            for (const item of bytess2) {
              const key = concat(name, letters("@"), item, letters("::locator="), ownerLocator.bytes()).bytes();
              const x = descriptorToEntry.get(key);
              if (x !== null) {
                found2 = x;
                break outer3;
              }
            }
          }
          found = found2;
        }
        // 4. workspaces by name (root -> workspace edges, any `workspace:` range)
        if (found === null && (behaviorIsWorkspace(dep.behavior) || dep.version.tag() === DependencyVersionTag.Workspace)) {
          const wsPath = this_.workspacePaths.get_2(dep.nameHash, ownHash3, ownEql2);
          if (wsPath !== null) {
            const wsPath2 = stringSlice(wsPath, this_.buffers.stringBytes.bytes());
            const ws: Pinned<Workspace> | null = workspaces.all().find(item => isSame(item.path, wsPath2)) ?? null;
            if (ws !== null) {
              this_.buffers.resolutions.room[depId] = ws.packageId;
              continue;
            }
          }
        }
        // 5. a range without a key that a workspace's version satisfies, as yarn without asking the registry
        if (found === null) {
          const x = dep.version.value;
          if (x.kind === DependencyVersionValueKind.Npm) {
            const npm = x.value;
            if (!behaviorIsPeer(dep.behavior) && yarnrc.transparentWorkspaces !== false) {
              const linked = linkedWorkspacePath(
                manager.options.linkWorkspacePackages,
                this_.workspacePaths,
                this_.workspaceVersions,
                stringHash(stringSlice(npm.name, this_.buffers.stringBytes.bytes())),
                npm.version,
                this_.buffers.stringBytes.bytes(),
              );
              if (linked !== null) {
                const wsPath = stringSlice(linked, this_.buffers.stringBytes.bytes());
                const ws: Pinned<Workspace> | null = workspaces.all().find(item => isSame(item.path, wsPath)) ?? null;
                if (ws !== null) {
                  this_.buffers.resolutions.room[depId] = ws.packageId;
                  continue;
                }
              }
            }
          }
        }
      }
      const x = found;
      done: {
        if (x !== null) {
          const pid = entries.room[x].packageId;
          if (pid !== INVALID_PACKAGE_ID) {
            let pid2: u32 = pid;
            let bound: Pinned<ResolutionType<u64>> = multiArrayListItemsResolution(this_.packages)[pid2].copy();
            // Bun links every workspace into the root's node_modules under its name.
            if (pkgId === 0 && !behaviorIsWorkspace(dep.behavior) && !behaviorIsPeer(dep.behavior) && bound.tag !== TAG_Workspace) {
              const wsPath = this_.workspacePaths.get_2(dep.nameHash, ownHash3, ownEql2);
              if (wsPath !== null) {
                const wsPath2 = stringSlice(wsPath, this_.buffers.stringBytes.bytes());
                // a path to the workspace's own folder is the workspace
                const sameFolder =
                  bound.tag === TAG_Folder
                    ? isSame(stringSlice(bound.folder(), this_.buffers.stringBytes.bytes()), wsPath2)
                    : bound.tag === TAG_Symlink &&
                      isSame(stringSlice(bound.symlink(), this_.buffers.stringBytes.bytes()), cowDeref_U8s(linkPathForLockfile(wsPath2)));
                const ws: Pinned<Workspace> | null = workspaces.all().find(item => isSame(item.path, wsPath2)) ?? null;
                if (ws !== null && sameFolder) {
                  pid2 = ws.packageId;
                  bound = multiArrayListItemsResolution(this_.packages)[pid2].copy();
                } else {
                  return new ThrownInstallErrorError(
                    invalidLockfile(
                      log,
                      `"${formatted(f => escapeControlCharsFmt_RedactedBStr(shown(name), f))}" is a workspace, and yarn.lock pins the root package's "${formatted(f => escapeControlCharsFmt_RedactedBStr(shown(name), f))}@${formatted(f => escapeControlCharsFmt_RedactedBStr(shown(originalLiteral), f))}" to a package that is not that workspace; bun installs the workspace in its place`,
                    ),
                  );
                }
              }
            }
            if (originalSpecs.inSeveralGroups.all().includes(depId)) {
              // this edge's own range, which bun reads (of its catalog), has to accept what yarn locked
              const x = dep.version.value;
              let own: DependencyVersion | null;
              if (x.kind === DependencyVersionValueKind.Catalog) {
                const catalog = x.value;
                const dependency = this_.catalogs.get(this_, catalog, dep.name);
                own = dependency !== null ? dependency.version : null;
              } else {
                own = dep.version.clone();
              }
              const dependencyVersionValue: DependencyVersionValue | null = own !== null ? own.value : null;
              let accepted: boolean;
              if (
                dependencyVersionValue !== null &&
                dependencyVersionValue.kind === DependencyVersionValueKind.Npm &&
                bound.tag === TAG_Npm
              ) {
                const range = dependencyVersionValue.value;
                accepted = range.version.satisfies(
                  bound.npm().version,
                  this_.buffers.stringBytes.bytes(),
                  this_.buffers.stringBytes.bytes(),
                );
              } else if (
                (dependencyVersionValue !== null &&
                  dependencyVersionValue.kind === DependencyVersionValueKind.Workspace &&
                  bound.tag === TAG_Workspace) ||
                (dependencyVersionValue !== null &&
                  dependencyVersionValue.kind === DependencyVersionValueKind.DistTag &&
                  bound.tag === TAG_Npm)
              ) {
                accepted = true;
              } else {
                accepted = false;
              }
              if (!accepted) {
                const formatter = new Formatter();
                escapeControlCharsFmt_RedactedBStr(shown(name), formatter);
                const formatter2 = new Formatter();
                escapeControlCharsFmt_RedactedBStr(shown(ownerName), formatter2);
                return new ThrownInstallErrorError(
                  invalidLockfile(
                    log,
                    `"${formatter.text}" is in several dependency groups of "${formatter2.text}": yarn uses "${formatted(f => escapeControlCharsFmt_RedactedBStr(shown(literal), f))}" for all, but yarn.lock version does not satisfy "${formatted(f => escapeControlCharsFmt_RedactedBStr(shown(originalLiteral), f))}"`,
                  ),
                );
              }
            }
            this_.buffers.resolutions.room[depId] = pid2;
            break done;
          }
        }
        if (!(behaviorIsPeer(dep.behavior) || behaviorIsWorkspace(dep.behavior))) {
          // a peer is bound at install time, to a package another edge brought in
          const formatter = new Formatter();
          escapeControlCharsFmt_RedactedBStr(shown(name), formatter);
          const formatter2 = new Formatter();
          escapeControlCharsFmt_RedactedBStr(shown(originalLiteral), formatter2);
          const formatter3 = new Formatter();
          escapeControlCharsFmt_RedactedBStr(shown(ownerName), formatter3);
          return new ThrownInstallErrorError(
            invalidLockfile(log, `yarn.lock missing "${formatter.text}@${formatter2.text}", a dependency of "${formatter3.text}"`),
          );
        }
      }
    }
  }
  clearNonRegistryPlatformConstraints(this_);
  this_.tagWorkspaceLinks(manager.options.linkWorkspacePackages);
  const result = failureOf(() => this_.resolve(log), ThrownSubtreeError);
  if (result instanceof ThrownSubtreeError) return new ThrownInstallErrorError({ kind: ErrorKind.LockfileResolveFailed });
  // bins and os/cpu that older lockfiles did not record, and tarball integrity
  // update_os_cpu
  // fill_integrity
  this_.fetchNecessaryPackageMetadataAfterYarnOrPnpmMigration(manager, true, true, null);
  // Without an integrity, a tarball that an edge reaches would be installed unverified.
  const reached = pinned(packages(this_, this_.buffers.resolutions.all(), Options.all(0)));
  const resolution = multiArrayListItemsResolution(this_.packages);
  for (let pid = 0; pid < resolution.length; pid++) {
    const res = resolution[pid];
    if (reached.isSet(pid) && res.tag === TAG_Npm && !tagIsSupported(multiArrayListItemsMeta(this_.packages)[pid].integrity.tag)) {
      const name = stringSlice(multiArrayListItemsName(this_.packages)[pid], this_.buffers.stringBytes.bytes());
      const url = stringSlice(res.npm().url, this_.buffers.stringBytes.bytes());
      const configured = pinned(registryWithoutAuth(scopeForPackageName(manager, name).url.href));
      if (url.length !== 0 && !urlIsUnderRegistry(url, configured.bytes())) {
        return new ThrownInstallErrorError(
          invalidLockfile(
            log,
            `yarn.lock fetches "${formatted(f => escapeControlCharsFmt_RedactedBStr(shown(name), f))}@${formatted(f => res.fmt(this_.buffers.stringBytes.bytes(), PathSep.Posix).fmt(f))}" from ${formatted(f => escapeControlCharsFmt_RedactedBStr(shown(url), f))}, outside the configured registry (${displayed(redactedNpmUrl(configured.bytes()))}): cannot get integrity`,
          ),
        );
      }
      return new ThrownInstallErrorError(
        invalidLockfile(
          log,
          `could not get the integrity of "${formatted(f => escapeControlCharsFmt_RedactedBStr(shown(name), f))}@${formatted(f => res.fmt(this_.buffers.stringBytes.bytes(), PathSep.Posix).fmt(f))}" from the registry`,
        ),
      );
    }
  }
  // -- 5. package.json edits ----------------------------------------------------
  const bufs = patched.all();
  for (const [key, path] of bufs) {
    const path2 = new SemverStringBuf(this_.buffers.stringBytes, this_.stringPool).append(path.bytes());
    this_.patchedDependencies.put(stringHash(key.bytes()), PatchedDep.getWithPath(path2), ownHash3, ownEql2);
  }
  // The edits are made to the cached package.json trees, root first, which is also the order
  // they're written in.
  const edited = pinned(new Vec<[WorkspaceTarget, Pinned<Vec<string>>]>());
  const changed = editPackageJson(manager, log, rootJsonPath, rootRewrites, patched.all(), yarnrc);
  if (changed instanceof ThrownInstallErrorError) return changed;
  if (changed !== null) edited.push([WorkspaceTarget.root(), changed]);
  for (const workspace of workspaces.all()) {
    const jsonPath = workspacePackageJsonPath(workspace.path);
    const changed = editPackageJson(manager, log, jsonPath, workspace.rewrites, [], null);
    if (changed instanceof ThrownInstallErrorError) return changed;
    if (changed !== null) {
      const target: WorkspaceTarget = new WorkspaceTarget(kept(workspace.name), stringHash(workspace.name), jsonPath);
      edited.push([target, changed]);
    }
  }
  // This comes after the `patch:` values are rewritten, so that the next install doesn't see them
  // as changed.
  const keepStore = new GetJSONOptions(false, false);
  const json = packageJson(manager, log, rootJsonPath, keepStore);
  if (!(json instanceof ThrownInstallErrorError)) {
    const source = pinned(json.source.clone());
    const rootJsonJson = json.root;
    const rootOverrides = parseRootOverrides(this_, manager, log, source, rootJsonJson, workspaceMap);
    if (rootOverrides instanceof ThrownInstallErrorError) return rootOverrides;
  }
  const workspaceTargets = edited.all();
  for (const [target, changed] of workspaceTargets) recordMigrated(manager, target, changed);
  return { kind: LoadResultKind.Ok, value: new LoadResultOk(Migrated.Yarn, SerializerLoadResult.default(), LockfileFormat.Text) };
}

/** A registry that yarn's configuration names for the package has to be the one bun uses. */
function registryFor(manager: PackageManager, log: Log, yarnrc: Pinned<YarnRc>, name: Bytes): Pinned<Buf> | ThrownInstallErrorError {
  const configured = pinned(registryWithoutAuth(scopeForPackageName(manager, name).url.href));
  const scope = name.length > 0 && name[0] === ch("@") ? Scope.getName(name) : null;
  const url = scope !== null ? yarnrc.scopeRegistries.get(scope) : null;
  let fromYarn: Bytes | null;
  if (url !== null) {
    fromYarn = url;
  } else if (url === null && scope !== null && isText(scope, "jsr")) {
    // yarn's builtin default for the `@jsr` scope
    fromYarn = letters("https://npm.jsr.io");
  } else {
    fromYarn = yarnrc.registry;
  }
  if (fromYarn === null) return configured;
  // yarn substitutes `${VAR}` in rc values
  if (contains(fromYarn, letters("${"))) {
    return new ThrownInstallErrorError(
      invalidLockfile(
        log,
        `yarn's registry for "${formatted(f => escapeControlCharsFmt_RedactedBStr(shown(name), f))}" uses an environment variable ("${displayed(redactedNpmUrl(fromYarn))}"); bun cannot tell if it is the registry bun is configured with`,
      ),
    );
  }
  const url3 = pinned(registryWithoutAuth(fromYarn));
  const a = url3.bytes();
  const all =
    urlIsUnderRegistry(a, letters("https://registry.yarnpkg.com")) && urlIsUnderRegistry(letters("https://registry.yarnpkg.com"), a)
      ? pinned(Buf.ofText(DEFAULT_URL))
      : url3;
  const configuredUrl = configured.bytes();
  // yarn's default registry serves the same packages as the npm registry
  const url4 = pinned(registryWithoutAuth(configuredUrl));
  const a2 = url4.bytes();
  const allA = all.bytes();
  const b = (
    urlIsUnderRegistry(a2, letters("https://registry.yarnpkg.com")) && urlIsUnderRegistry(letters("https://registry.yarnpkg.com"), a2)
      ? pinned(Buf.ofText(DEFAULT_URL))
      : url4
  ).bytes();
  if (urlIsUnderRegistry(allA, b) && urlIsUnderRegistry(b, allA)) return configured;
  return new ThrownInstallErrorError(
    invalidLockfile(
      log,
      `yarn fetches "${formatted(f => escapeControlCharsFmt_RedactedBStr(shown(name), f))}" from ${displayed(redactedNpmUrl(fromYarn))} and bun is configured to fetch it from ${displayed(redactedNpmUrl(configured.bytes()))}; add the registry to bunfig.toml or .npmrc`,
    ),
  );
}

/**
 * Returns the URL without `user:password@`, because the tarball URLs built from it are written to
 * bun.lock.
 */
export function registryWithoutAuth(href: Bytes): Buf {
  const url = pinned(URL.parse(href));
  if (url.username.length === 0 && url.password.length === 0) return Buf.of(href);
  return Buf.of(url.hrefWithoutAuth());
}

/** Yarn always locks git dependencies with `#commit=<sha>`. The prefixes cover hand-edited files. */
function isGitReference(head: Bytes): boolean {
  const parts = splitOnceChar(head, ch("#"));
  const url = parts !== null ? parts[0] : head;
  return (
    contains(head, letters("#commit=")) ||
    IS_GIT_REFERENCE_TABLE.some(x => startsWith(head, x)) ||
    ((startsWithText(url, "https://") || startsWithText(url, "http://")) && endsWithText(url, ".git"))
  );
}

/**
 * Handles `github:o/r#commit=sha` and `[git+]<url>#commit=sha`, pinned to the commit that Yarn
 * locked.
 */
function gitResolution(this_: Lockfile, log: Log, name: Bytes, head: Bytes): Pinned<ResolutionType<u64>> | ThrownInstallErrorError {
  const [url, fragment] = splitOnceChar(head, ch("#")) ?? [head, NOTHING];
  let commit = fragment;
  const iterator = split(fragment, letters("&"));
  for (let kv = iterator.iteratorNext(); kv !== null; kv = iterator.iteratorNext()) {
    const c = stripPrefix(kv, "commit=");
    if (c !== null) {
      commit = c;
    } else if (startsWithText(kv, "workspace=") || startsWithText(kv, "cwd=")) {
      return new ThrownInstallErrorError(
        invalidLockfile(
          log,
          `yarn.lock entry "${formatted(f => escapeControlCharsFmt_RedactedBStr(shown(name), f))}@${formatted(f => escapeControlCharsFmt_RedactedBStr(shown(head), f))}" is a package inside a git repository, which bun does not support`,
        ),
      );
    }
  }
  const gh = stripPrefix(url, "github:");
  let repo: SemverStringString;
  if (gh !== null) {
    repo = new SemverStringBuf(this_.buffers.stringBytes, this_.stringPool).append(
      concat(letters("https://github.com/"), gh, letters(".git")).bytes(),
    );
  } else {
    repo = new SemverStringBuf(this_.buffers.stringBytes, this_.stringPool).append(stripPrefix(url, "git+") ?? url);
  }
  // `resolved` is the checked-out commit. A branch or tag is left for the install to resolve.
  const isSha = commit.length === 40 && commit.every(x => isAsciiHexDigit(x));
  const owner: SemverStringString = [0n];
  const committish = new SemverStringBuf(this_.buffers.stringBytes, this_.stringPool).append(commit);
  const resolved: SemverStringString = isSha ? new SemverStringBuf(this_.buffers.stringBytes, this_.stringPool).append(commit) : [0n];
  const room = pinned(new SemverStringBuf(this_.buffers.stringBytes, this_.stringPool));
  return ResolutionType.init({ kind: TaggedValueKind.Git, value: new Repository(owner, repo, committish, resolved, room.append(name)) });
}

class Parent implements Value {
  constructor(
    readonly name: Bytes,
    readonly range: Bytes,
  ) {}
}

/**
 * Parses `[parent[@range]/]name[@range]`. Returns `null` for keys that Yarn ignores: globs, and
 * keys with more than one parent.
 */
function resolutionKeyParts(key: Bytes): [Parent | null, Bytes] | null {
  if (startsWithText(key, "*/") || startsWithText(key, "**/")) return null;
  const [first, rest] = nextSegment(key);
  if (rest.length === 0) return first.length !== 0 ? [null, first] : null;
  const [descriptor, extra] = nextSegment(rest);
  if (first.length === 0 || descriptor.length === 0 || extra.length !== 0) return null;
  const [name, range] = splitLocator(first) ?? [first, NOTHING];
  return [new Parent(name, range), descriptor];
}

function nextSegment(rest: Bytes): [Bytes, Bytes] {
  let scope: usize;
  if (rest.length > 0 && rest[0] === ch("@")) {
    const index = indexOfCharUsize(rest, ch("/"));
    scope = index !== null ? index + 1 : rest.length;
  } else {
    scope = 0;
  }
  const i = indexOfCharUsize(cut(rest, scope), ch("/"));
  if (i !== null) return [cut(rest, 0, scope + i), cut(rest, scope + i + 1)];
  return [rest, NOTHING];
}

/**
 * Matches `name`, `name@<literal>` and `name@npm:<literal>`. The literal is compared as written
 * and as its catalog's range.
 */
function resolutionPatternMatches(pattern: Bytes, name: Bytes, originalLiteral: Bytes, literal: Bytes): boolean {
  const rest = stripPrefixBytes(pattern, name);
  if (rest === null) return false;
  if (rest.length === 0) return true;
  const range = stripPrefix(rest, "@");
  if (range === null) return false;
  // `name@npm:other@^1` refers to an alias as written. `name@npm:^1` and `name@^1` are the same
  // range.
  const plain = stripPrefix(range, "npm:") ?? range;
  let found: boolean = false;
  for (const item of [originalLiteral, literal] as const) {
    if (isSame(range, item) || isSame(plain, stripNpmProtocol(item))) {
      found = true;
      break;
    }
  }
  return found;
}

/**
 * Yarn normalizes a rule's value and binds it to the root workspace. The resulting descriptor is a
 * key in yarn.lock.
 */
function resolutionTargetEntry(
  name: Bytes,
  target: Bytes,
  rootLocator: Bytes,
  descriptorToEntry: Pinned<StringArrayHashMap<usize>>,
): usize | null {
  const rewrittenFrom = rangeBeforeRewrite(target);
  const bytes: [Bytes, Bytes] | null = !hasProtocol(target) ? [letters("npm:"), target] : null;
  let bytes2: [Bytes, Bytes] | null;
  if (rewrittenFrom !== null) {
    const range = rewrittenFrom.bytes();
    bytes2 = [NOTHING, range];
  } else {
    bytes2 = null;
  }
  const all: Lasting<([Bytes, Bytes] | null)[]> = [[NOTHING, target], bytes, bytes2];
  let found: usize | null = null;
  for (const item of all) {
    if (item === null) continue;
    const f = ([prefix, rest]: [Bytes, Bytes]): usize | null => {
      const key = pinned(concat(name, letters("@"), prefix, rest));
      const i = descriptorToEntry.get(key.bytes());
      if (i !== null) return i;
      // relative protocols carry the workspace they are bound to
      key.addText("::locator=");
      key.add(rootLocator);
      return descriptorToEntry.get(key.bytes());
    };
    const f2 = f(item);
    if (f2 !== null) {
      found = f2;
      break;
    }
  }
  return found;
}

/** Returns the names under `dependenciesMeta` or `peerDependenciesMeta` that have `optional: true`. */
export function optionalNames(source: Bytes, entry: Expr, metaKey: Bytes): Vec<Bytes> {
  const data = (entry.get(metaKey) ?? Expr.default2()).data;
  const properties: Lasting<Pinned<Property>[]> =
    data.kind === DataKind.EObject ? storeRefAsPtr<EObject>(data.value)!.properties.all() : [];
  const all = pinned(new Vec<Bytes>());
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
    const v = expr[1];
    const letters2 = v.get(letters("optional"));
    if ((letters2 !== null ? letters2.asBool() : null) !== true) continue;
    const text = scalarText(source, expr[0]);
    if (text === null) continue;
    all.push(text);
  }
  return all.moved();
}

/** The dependencies that `packageExtensions` add to one entry. */
class Extended implements Value {
  constructor(
    readonly dependencies: Pinned<Vec<[Bytes, Bytes]>>,
    readonly peerDependencies: Pinned<Vec<[Bytes, Bytes]>>,
    readonly optionalPeers: Pinned<Vec<Bytes>>,
    /**
     * From Yarn's builtin list. Nothing in package.json corresponds to these, so they're kept as
     * the package's own dependencies.
     */
    readonly builtinDependencies: Pinned<Vec<[Bytes, Bytes]>>,
    readonly builtinOptionalPeers: Pinned<Vec<Bytes>>,
  ) {}

  static default(): Extended {
    "use inline";
    return new Extended(
      /* dependencies */ new Vec<[Bytes, Bytes]>(),
      /* peerDependencies */ new Vec<[Bytes, Bytes]>(),
      /* optionalPeers */ new Vec<Bytes>(),
      /* builtinDependencies */ new Vec<[Bytes, Bytes]>(),
      /* builtinOptionalPeers */ new Vec<Bytes>(),
    );
  }
}

/** Returns the dependencies that were added because of `extended`. */
function appendEntryDependencies(
  this_: Lockfile,
  log: Log,
  pkg: Pinned<Package<u64>>,
  source: Bytes,
  entryName: Bytes,
  entry: Expr,
  extended: Extended,
): Pinned<Vec<[u64, Kind]>> | ThrownInstallErrorError {
  const added = pinned(new Vec<[u64, Kind]>());
  const off = this_.buffers.dependencies.length;
  const optionalDeps = pinned(optionalNames(source, entry, letters("dependenciesMeta")));
  const optionalPeers = pinned(optionalNames(source, entry, letters("peerDependenciesMeta")));
  for (const name of extended.builtinOptionalPeers.all()) {
    if (!optionalPeers.all().some(other => isSame(other, name))) optionalPeers.push(name);
  }
  const ownOptionalPeers = optionalPeers.length;
  for (const name of extended.optionalPeers.all()) if (!optionalPeers.all().some(other => isSame(other, name))) optionalPeers.push(name);
  const bytess: Lasting<[Bytes, u8, Pinned<Vec<Bytes>>][]> = [
    [letters("dependencies"), BEHAVIOR_PROD, optionalDeps],
    [letters("peerDependencies"), BEHAVIOR_PEER, optionalPeers],
  ];
  for (const [group, behavior, optional] of bytess) {
    const data = (entry.get(group) ?? Expr.default2()).data;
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
      const [k, v] = expr;
      const name = scalarText(source, k);
      const spec = scalarText(source, v);
      if (!(name !== null && spec !== null)) {
        return new ThrownInstallErrorError(
          invalidLockfile(
            log,
            `yarn.lock entry "${formatted(f => escapeControlCharsFmt_RedactedBStr(shown(entryName), f))}" has a dependency that is not a string`,
          ),
        );
      }
      let behavior2: Behavior = behavior;
      if (optional.all().some(other => isSame(other, name))) {
        if (behaviorIsPeer(behavior2)) {
          behavior2 |= BEHAVIOR_OPTIONAL;
          if (subarray(optionalPeers.room, ownOptionalPeers, optionalPeers.length).some(other => isSame(other, name))) {
            added.push([stringHash(name), Kind.OptionalPeer]);
          }
        } else {
          behavior2 = BEHAVIOR_OPTIONAL;
        }
      }
      const result = appendDependency(this_, log, name, spec, behavior2);
      if (result instanceof ThrownInstallErrorError) return result;
    }
  }
  // An extension only adds what the package doesn't declare itself.
  const extendedBytess = extended.dependencies.all();
  for (const [name, range] of extendedBytess) {
    const entryLetters = entry.get(letters("dependencies"));
    if (!(entryLetters !== null && entryLetters.get(name) !== null)) {
      const result = appendDependency(this_, log, name, range, BEHAVIOR_PROD);
      if (result instanceof ThrownInstallErrorError) return result;
      added.push([stringHash(name), Kind.Dependency]);
    }
  }
  const bytess2 = extended.builtinDependencies.all();
  for (const [name, range] of bytess2) {
    const entryLetters = entry.get(letters("dependencies"));
    if (!(entryLetters !== null && entryLetters.get(name) !== null)) {
      const result = appendDependency(this_, log, name, range, BEHAVIOR_PROD);
      if (result instanceof ThrownInstallErrorError) return result;
    }
  }
  const bytess3 = extended.peerDependencies.all();
  for (const [name, range] of bytess3) {
    const entryLetters = entry.get(letters("peerDependencies"));
    if (!(entryLetters !== null && entryLetters.get(name) !== null)) {
      let behavior: Behavior = BEHAVIOR_PEER;
      if (optionalPeers.all().some(other => isSame(other, name))) behavior |= BEHAVIOR_OPTIONAL;
      const result = appendDependency(this_, log, name, range, behavior);
      if (result instanceof ThrownInstallErrorError) return result;
      added.push([stringHash(name), Kind.Peer]);
    }
  }
  // peers listed only in peerDependenciesMeta
  const optionalPeersBytess = optionalPeers.all();
  for (let i = 0; i < optionalPeersBytess.length; i++) {
    const name = optionalPeersBytess[i];
    const entryLetters = entry.get(letters("peerDependencies"));
    let holds = !(entryLetters !== null && entryLetters.get(name) !== null);
    if (holds) {
      holds = !extended.peerDependencies.all().some(([n]) => {
        return isSame(n, name);
      });
    }
    if (holds) {
      const result = appendDependency(this_, log, name, letters("*"), BEHAVIOR_PEER | BEHAVIOR_OPTIONAL);
      if (result instanceof ThrownInstallErrorError) return result;
      if (i >= ownOptionalPeers) added.push([stringHash(name), Kind.Peer]);
    }
  }
  takeAppendedDependencies(this_, pkg, off);
  return added;
}

/**
 * Returns the extensions of every `name@range` that matches the entry's version. Prereleases match
 * too, like in Yarn.
 */
function extensionsOf(
  yarnrc: Pinned<YarnRc>,
  descriptorToEntry: Pinned<StringArrayHashMap<usize>>,
  source: Bytes,
  name: Bytes,
  entry: Expr,
): Extended {
  const extended = Extended.default();
  const expr = entry.get(letters("version"));
  const version = expr !== null ? scalarText(source, expr) : null;
  if (version === null) return extended;
  const parsed = pinned(versionTypeParse(SlicedString.init(version, version)));
  if (!parsed.valid) return extended;
  // Yarn registers its own list before those of `.yarnrc.yml`, and the first to add a name wins.
  for (const [key, dependencies, optionalPeers] of BUILTIN) {
    if (!keyMatches(bytesNear(key), name, parsed.version.min(), version)) continue;
    for (const [depName, depRange] of dependencies) {
      // The list differs by release, and yarn.lock does not name the release that wrote it.
      const isLocked = EXTENSIONS_OF_TABLE.some(x =>
        descriptorToEntry.contains(concat(bytesNear(depName), x, bytesNear(depRange)).bytes()),
      );
      const isAdded = extended.builtinDependencies.all().some(([n]) => {
        return isText(n, depName);
      });
      if (isLocked && !isAdded) extended.builtinDependencies.push([bytesNear(depName), bytesNear(depRange)]);
    }
    for (const optionalPeer of optionalPeers) extended.builtinOptionalPeers.push(bytesNear(optionalPeer));
  }
  for (const extension of yarnrc.extensions.all()) {
    if (!keyMatches(extension.key, name, parsed.version.min(), version)) continue;
    const bytess: Lasting<[Pinned<Vec<[Bytes, Bytes]>>, Pinned<Vec<[Bytes, Bytes]>>, Lasting<[Bytes, Bytes][]>][]> = [
      [extension.dependencies, extended.dependencies, extended.builtinDependencies.all()],
      [extension.peerDependencies, extended.peerDependencies, []],
    ];
    for (const [from, to, before] of bytess) {
      const fromBytess = from.all();
      for (const [depName, depRange] of fromBytess) {
        const bytess = to.all();
        let found: boolean = false;
        outer4: {
          for (const [n] of bytess) {
            if (isSame(n, depName)) {
              found = true;
              break outer4;
            }
          }
          for (const [n] of before) {
            if (isSame(n, depName)) {
              found = true;
              break outer4;
            }
          }
        }
        if (found) continue;
        to.push([depName, depRange]);
      }
    }
    for (const optionalPeer of extension.optionalPeers.all()) extended.optionalPeers.push(optionalPeer);
  }
  return extended;
}

/** From a package.json, with the same groups and duplicate handling as `Package.parse`. */
function appendManifestDependencies(
  this_: Lockfile,
  log: Log,
  pkg: Pinned<Package<u64>>,
  manifest: Expr,
  rootWorkspaces: Pinned<Records<Workspace>> | null,
  rewrites: Pinned<Vec<[Bytes, Bytes, Bytes]>>,
  originalSpecs: Pinned<OriginalSpecs>,
  beingAdded: (a: Bytes, b: Bytes) => boolean,
): true | ThrownInstallErrorError {
  const off = this_.buffers.dependencies.length;
  const optionalPeers = pinned(optionalNames(NOTHING, manifest, letters("peerDependenciesMeta")));
  const seen = pinned(StringArrayHashMap.default2<usize>());
  // `Package.parse` merges a name that several groups list only for the root package.json.
  const isRoot = rootWorkspaces !== null;
  // Maps each name to the range that Yarn installs for it, as Yarn writes it: the one in
  // devDependencies, or else optionalDependencies, or else dependencies.
  const yarnRanges = pinned(StringArrayHashMap.default2<Bytes>());
  const inDev = pinned(StringArrayHashMap.default2<true>());
  // name -> its range in the first group that lists it
  const declared = pinned(StringArrayHashMap.default2<Bytes>());
  // names with another range in a later group
  const severalRanges = pinned(StringArrayHashMap.default2<true>());
  const all: Lasting<[Bytes, u8][]> = [
    [letters("dependencies"), BEHAVIOR_PROD],
    [letters("devDependencies"), BEHAVIOR_DEV],
    [letters("optionalDependencies"), BEHAVIOR_OPTIONAL],
    [letters("peerDependencies"), BEHAVIOR_PEER],
  ];
  for (const [group, behavior] of all) {
    const data: Data = (manifest.get(group) ?? Expr.default2()).data;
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
      const [k, v] = expr;
      const name = asStr(k);
      if (name === null) continue;
      let spec: Bytes = asStr(v) ?? NOTHING;
      if (beingAdded(name, spec)) continue;
      let behavior2: Behavior = behavior;
      let replaces: usize | null = null;
      if (behaviorIsPeer(behavior2)) {
        if (optionalPeers.all().some(other => isSame(other, name))) behavior2 |= BEHAVIOR_OPTIONAL;
      } else {
        const e = pinned(seen.getOrPutUsize(name));
        if (e.foundExisting) {
          // As in `Package.parse`: in the root, an optional dependency replaces the
          // first entry. In any other package it's a separate dependency.
          if (isRoot && behaviorIsOptional(behavior2)) replaces = aimed<usize>(e.valuePtr);
          const bytes = declared.get(name);
          if (bytes !== null && !isSame(bytes, spec)) severalRanges.putTrue(name, true);
        } else {
          aim<usize>(e.valuePtr, this_.buffers.dependencies.length);
          declared.put(name, spec);
        }
        if (behaviorIsDev(behavior2)) {
          inDev.putTrue(name, true);
          yarnRanges.put(name, spec);
        } else if (!inDev.contains(name)) {
          yarnRanges.put(name, spec);
        }
      }
      // package.json is rewritten to match after migration.
      const newSpec = yarnOnlyRangeForBun(name, spec);
      if (newSpec !== null) {
        addRewrite(rewrites, name, spec, newSpec.bytes());
        // Interned, because the dependency's literal points at it.
        spec = dataStoreDupeStr(newSpec.bytes());
      }
      const result = appendDependency(this_, log, name, spec, behavior2);
      if (result instanceof ThrownInstallErrorError) return result;
      if (replaces !== null) {
        const dep = (this_.buffers.dependencies.length > 0 ? this_.buffers.dependencies.pop() : null)!;
        this_.buffers.dependencies.room[replaces] = dep;
      }
    }
  }
  // peers listed only in peerDependenciesMeta
  for (const name of optionalPeers.all()) {
    const manifestLetters = manifest.get(letters("peerDependencies"));
    if (manifestLetters === null || manifestLetters.get(name) === null) {
      const result = appendDependency(this_, log, name, letters("*"), BEHAVIOR_PEER | BEHAVIOR_OPTIONAL);
      if (result instanceof ThrownInstallErrorError) return result;
    }
  }
  const workspaces: Lasting<Pinned<Records<Workspace>>[]> = rootWorkspaces !== null ? [rootWorkspaces] : [];
  for (const part of workspaces) {
    for (const item of part.all()) pushWorkspaceDependency(this_, item.name, item.path);
  }
  takeAppendedDependencies(this_, pkg, off);
  const bytes = this_.buffers.stringBytes.bytes();
  const count = this_.buffers.dependencies.length - off;
  for (let i = 0; i < count; i++) {
    const dep = this_.buffers.dependencies.room[off + i];
    if (behaviorIsPeer(dep.behavior) || behaviorIsWorkspace(dep.behavior)) continue;
    const id = (off + i) >>> 0;
    const name = stringSlice(dep.name, bytes);
    const yarnRange = yarnRanges.get(name);
    if (yarnRange === null) continue;
    if (!isSame(yarnRange, stringSlice(dep.version.literal, bytes)))
      originalSpecs.byDependency.insert_2(id, kept(yarnRange), autoHashContextCtxEql_U32);
    if (severalRanges.contains(name)) originalSpecs.inSeveralGroups.push(id);
  }
  return true;
}

/**
 * Rewrites a range that only yarn understands into what a dependency called `name` would write for
 * Bun, for example `portal:p` into `file:p`. Returns `null` if `spec` needs no rewrite.
 */
function yarnOnlyRangeForBun(name: Bytes, spec: Bytes): Pinned<Buf> | null {
  // the patched range may itself be a patch, or yarn-only (`patch:` of a `portal:` package)
  let patched: Pinned<Buf> | null = null;
  for (;;) {
    const rest = stripPrefix(patched !== null ? patched.bytes() : spec, "patch:");
    if (rest === null) break;
    // `ms@npm%3A2.1.3#~/.yarn/patches/ms.patch` -> `2.1.3`, under another name `npm:ms@2.1.3`
    const inner = decodePatchSpec(rest)[0];
    const [innerName, innerRef] = splitLocator(inner.bytes()) ?? [name, inner.bytes()];
    const range = splitReferenceParams(innerRef)[0];
    const plain = stripNpmProtocol(range);
    patched = !isSame(innerName, name) && !hasProtocol(plain) ? concat(letters("npm:"), innerName, letters("@"), plain) : Buf.of(plain);
  }
  const range = patched !== null ? patched.bytes() : spec;
  const path = stripPrefix(range, "portal:");
  if (path !== null && path.length !== 0) return concat(letters("file:"), path);
  const target = stripPrefix(range, "link:");
  const buf2: Pinned<Buf> | null = target !== null && isNpmPackageName(target) ? concat(letters("link:./"), target) : patched;
  if (buf2 !== null) return buf2;
  const plain = stripNpmProtocol(spec);
  return plain.length !== spec.length ? Buf.of(plain) : null;
}

/**
 * package.json is written before bun.lock is saved, so a migration that's run again can find
 * ranges that it already rewrote.
 */
function rangeBeforeRewrite(range: Bytes): Pinned<Buf> | null {
  "use inline";
  const path = stripPrefix(range, "file:");
  if (path !== null) return concat(letters("portal:"), path);
  const rest = stripPrefix(range, "link:./");
  return rest !== null ? concat(letters("link:"), rest) : null;
}

function appendDependency(this_: Lockfile, log: Log, name: Bytes, spec: Bytes, behavior: Behavior): true | ThrownInstallErrorError {
  const name2 = new SemverStringBuf(this_.buffers.stringBytes, this_.stringPool).appendExternalWithHash(name, stringHash(name));
  const spec2 = new SemverStringBuf(this_.buffers.stringBytes, this_.stringPool).append(stripNpmProtocol(spec));
  const sliced = stringSliced(spec2, this_.buffers.stringBytes.bytes());
  let version: DependencyVersion =
    dependencyParse<u64, Log | null>(name2.value, name2.hash, sliced.slice, sliced, log, null) ?? DependencyVersion.default();
  version = version.withLiteral(spec2);
  this_.buffers.dependencies.push(new Dependency(name2.hash, name2.value, version, behavior));
  return true;
}

/** Interned into the store that backs the cached package.json tree. */
function stringExpr(s: Bytes): Expr {
  "use noinline";
  return Expr.init(pinned(EString.init(dataStoreDupeStr(s))), LOC_EMPTY, ownIntoDataStore);
}

function objectExpr(entries: Lasting<[Bytes, Expr][]>): Expr {
  "use inline";
  return objectExprFrom(new Pulled<[Bytes, Expr]>(entries));
}

function objectExpr_OptionU8sAndExpr(entries: [Bytes, Expr] | null): Expr {
  "use inline";
  const all: Lasting<[Bytes, Expr][]> = entries !== null ? [entries] : [];
  return objectExprFrom(
    new Pulled<[Bytes, Expr]>(
      [],
      (function* (): Generator<[Bytes, Expr]> {
        for (const item of all) yield item;
      })(),
    ),
  );
}

function objectExpr_U8sAndExprs0(entries: Lasting<[Bytes, Expr][]>): Expr {
  "use inline";
  return objectExprFrom(
    new Pulled<[Bytes, Expr]>(
      [],
      (function* (): Generator<[Bytes, Expr]> {
        for (const entry of entries) yield entry;
      })(),
    ),
  );
}

function objectExpr_U8sAndExprs1(entries: [[Bytes, Expr]]): Expr {
  "use inline";
  return objectExprFrom(
    new Pulled<[Bytes, Expr]>(
      [],
      (function* (): Generator<[Bytes, Expr]> {
        for (const item of [entries[0]] as const) yield item;
      })(),
    ),
  );
}

function objectExpr_VecU8sAndExpr(entries: Pinned<Vec<[Bytes, Expr]>>): Expr {
  "use inline";
  const all = entries.all();
  const list = pinned(vecOf(all));
  return objectExprFrom(new Pulled<[Bytes, Expr]>(list.all()));
}

function objectExprFrom(entries: Pulled<[Bytes, Expr]>): Expr {
  const properties = pinned(astAllocVec<Pinned<Property>>());
  while (!!entries.has()) {
    const [key, value] = entries.take();
    vecAppend2(
      properties,
      pinned(
        new Property(
          /* initializer */ null,
          PropertyKind.Normal,
          /* flags */ PROPERTY_NONE,
          /* classStaticBlock */ null,
          /* tsDecorators */ [],
          stringExpr(key),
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
    LOC_EMPTY,
    ownIntoDataStore,
  );
}

function sortedObject(map: Pinned<StringArrayHashMap<Bytes>>): Expr {
  const all = map.inner.keys.all();
  const bytess = map.inner.values.all();
  const count = Math.min(all.length, bytess.length);
  const pairs = pinned(new Vec<[Bytes, Bytes]>());
  pairs.reserve(count);
  for (let i = 0; i < count; i++) pairs.push([all[i], bytess[i]]);
  sortPart(pairs.room, 0, pairs.length, (x, y) => orderOfBytes(x[0], y[0]) || orderOfBytes(x[1], y[1]));
  const pairsBytess = pairs.all();
  return objectExprFrom(
    new Pulled<[Bytes, Expr]>(
      [],
      (function* (): Generator<[Bytes, Expr]> {
        for (const item of pairsBytess) yield [item[0], stringExpr(item[1])];
      })(),
    ),
  );
}

/** `packageExtensions`, in the shape .yarnrc.yml has them. */
function extensionsObject(extensions: Lasting<PackageExtension[]>): Expr {
  return objectExprFrom(
    new Pulled<[Bytes, Expr]>(
      [],
      (function* (): Generator<[Bytes, Expr]> {
        for (const extension of extensions) {
          const fields = pinned(new Vec<[Bytes, Expr]>());
          const all: Lasting<[Bytes, Pinned<Vec<[Bytes, Bytes]>>][]> = [
            [letters("dependencies"), extension.dependencies],
            [letters("peerDependencies"), extension.peerDependencies],
          ];
          for (const [group, ranges] of all) {
            if (ranges.length !== 0) {
              const bytess = ranges.all();
              const vec = pinned(new Vec<[Bytes, Expr]>());
              vec.reserve(bytess.length);
              for (const [name, range] of bytess) vec.push([name, stringExpr(range)]);
              fields.push([group, objectExpr(vec.all())]);
            }
          }
          if (extension.optionalPeers.length !== 0) {
            const bytess = extension.optionalPeers.all();
            const vec = pinned(new Vec<[Bytes, Expr]>());
            vec.reserve(bytess.length);
            for (const item of bytess) {
              const optional = Expr.init<boolean>(true, LOC_EMPTY, booleanIntoDataStore);
              vec.push([item, objectExpr_U8sAndExprs1([[letters("optional"), optional]])]);
            }
            const meta = objectExpr(vec.all());
            fields.push([letters("peerDependenciesMeta"), meta]);
          }
          yield [extension.key, objectExpr_VecU8sAndExpr(fields)];
        }
      })(),
    ),
  );
}

/** Leaves existing keys alone. Edits the cached tree and returns what changed. */
function editPackageJson(
  manager: PackageManager,
  log: Log,
  absPath: Bytes,
  rewrites: Pinned<Vec<[Bytes, Bytes, Bytes]>>,
  patched: Lasting<[Pinned<Buf>, Pinned<Buf>][]>,
  yarnrc: Pinned<YarnRc> | null,
): Pinned<Vec<string>> | null | ThrownInstallErrorError {
  let catalogs: Pinned<StringArrayHashMap<Pinned<StringArrayHashMap<Bytes>>>> | null;
  if (yarnrc !== null) {
    const c = yarnrc.catalogs;
    const all = c.inner.keys.all();
    const stringArrayHashMaps = c.inner.values.all();
    const count = Math.min(all.length, stringArrayHashMaps.length);
    catalogs = anyFrom(0, count, i => stringArrayHashMaps[i].inner.count() > 0) ? yarnrc.catalogs : null;
  } else {
    catalogs = null;
  }
  const extensions: Lasting<PackageExtension[]> = yarnrc !== null ? yarnrc.extensions.all() : [];
  if (rewrites.length === 0 && patched.length === 0 && catalogs === null && extensions.length === 0) return null;
  const options = new GetJSONOptions(false, true);
  const entry = packageJson(manager, log, absPath, options);
  if (!!(entry instanceof ThrownInstallErrorError)) return null;
  let json = entry.root;
  if (!json.isObject()) return null;
  const changed = pinned(new Vec<string>());
  let any_: boolean = false;
  const all: Lasting<Bytes[]> = [
    letters("dependencies"),
    letters("devDependencies"),
    letters("optionalDependencies"),
    letters("peerDependencies"),
    letters("resolutions"),
  ];
  for (const group of all) {
    const obj = json.getObject(group);
    if (obj === null) continue;
    let obj2 = obj;
    const ref = new Ref<Expr>(obj2);
    const wsObj = eObjectMut(ref);
    obj2 = ref.value;
    for (const prop of vecSliceMut(wsObj.properties)) {
      const expr = prop.key;
      const key = expr !== null ? asStr(expr) : null;
      const propExpr = prop.value;
      const value = propExpr !== null ? asStr(propExpr) : null;
      if (!(key !== null && value !== null)) continue;
      // the dependency that a `resolutions` key names is its last `name[@range]`
      let name: Bytes;
      if (isText(group, "resolutions")) {
        const keyParts = resolutionKeyParts(key);
        name = keyParts !== null ? dependencySplitNameAndMaybeVersion(keyParts[1])[0] : key;
      } else {
        name = key;
      }
      const bytess = rewrites.all();
      let bytes: [Bytes, Bytes, Bytes] | null = null;
      for (const item of bytess) {
        const [of, from] = item;
        if (isSame(of, name) && isSame(from, value)) {
          bytes = item;
          break;
        }
      }
      if (bytes !== null) {
        const newSpec = bytes[2];
        prop.value = stringExpr(newSpec);
        any_ = true;
      }
    }
  }
  if (any_) changed.push("rewrote patch:/portal:/link:/npm: ranges");
  if (patched.length !== 0) {
    // Keep what the user already declared for Bun, and add Yarn's entries to it.
    const existing = json.get(letters("patchedDependencies"));
    let patches: Expr = existing ?? objectExpr_U8sAndExprs0([]);
    if (patches.isObject()) {
      const ref = new Ref<Expr>(patches);
      const wsObj = eObjectMut(ref);
      patches = ref.value;
      let any2: boolean = false;
      for (const [key, path] of patched) {
        if (wsObj.get(key.bytes()) === null) {
          wsObj.put(dataStoreDupeStr(key.bytes()), stringExpr(path.bytes()));
          any2 = true;
        }
      }
      if (existing === null) {
        const ref = new Ref<Expr>(json);
        const objectMut = eObjectMut(ref);
        json = ref.value;
        objectMut.put(letters("patchedDependencies"), patches);
      }
      if (any2) changed.push("added patchedDependencies");
    }
  }
  if (catalogs !== null) {
    const catalogs2 = catalogs;
    const stringArrayHashMap = catalogs2.get(NOTHING);
    const default_ = stringArrayHashMap !== null && stringArrayHashMap.inner.count() > 0 ? stringArrayHashMap : null;
    const bytess = catalogs2.inner.keys.all();
    const stringArrayHashMaps = catalogs2.inner.values.all();
    const count = Math.min(bytess.length, stringArrayHashMaps.length);
    const named = pinned(new Vec<Bytes>());
    for (let i = 0; i < count; i++) {
      const k = bytess[i];
      const m = stringArrayHashMaps[i];
      if (!(k.length !== 0 && m.inner.count() > 0)) continue;
      named.push(k);
    }
    sortPart(named.room, 0, named.length, (x, y) => orderOfBytes(x, y));
    const wantDefault =
      default_ !== null &&
      holdsFor(
        json,
        json2 =>
          !(
            json2.get(letters("catalog")) !== null ||
            isSomeAnd(json2.getObject(letters("workspaces")), object2 => object2.get(letters("catalog")) !== null)
          ),
      );
    const wantNamed =
      named.length !== 0 &&
      holdsFor(
        json,
        json2 =>
          !(
            json2.get(letters("catalogs")) !== null ||
            isSomeAnd(json2.getObject(letters("workspaces")), object2 => object2.get(letters("catalogs")) !== null)
          ),
      );
    if (wantDefault || wantNamed) {
      // Bun reads catalogs from the `workspaces` object, so an array becomes `{ packages }`.
      const existing = json.get(letters("workspaces"));
      let workspaces: Expr =
        existing !== null && existing.isObject()
          ? existing
          : objectExpr_OptionU8sAndExpr(existing !== null && existing.isArray() ? [letters("packages"), existing] : null);
      const ref = new Ref<Expr>(workspaces);
      const wsObj = eObjectMut(ref);
      workspaces = ref.value;
      if (wantDefault && default_ !== null) wsObj.put(letters("catalog"), sortedObject(default_));
      if (wantNamed) {
        const bytess = named.all();
        wsObj.put(
          letters("catalogs"),
          objectExprFrom(
            new Pulled<[Bytes, Expr]>(
              [],
              (function* (): Generator<[Bytes, Expr]> {
                for (const item of bytess) {
                  const ranges = catalogs2.get(item)!;
                  yield [item, sortedObject(ranges)];
                }
              })(),
            ),
          ),
        );
      }
      const ref2 = new Ref<Expr>(json);
      const objectMut = eObjectMut(ref2);
      json = ref2.value;
      objectMut.put(letters("workspaces"), workspaces);
      changed.push("copied .yarnrc.yml catalogs to workspaces");
    }
  }
  if (extensions.length !== 0 && json.get(letters("packageExtensions")) === null) {
    const ref = new Ref<Expr>(json);
    const wsObj = eObjectMut(ref);
    json = ref.value;
    wsObj.put(letters("packageExtensions"), extensionsObject(extensions));
    changed.push("copied .yarnrc.yml packageExtensions to packageExtensions");
  }
  if (changed.length === 0) return null;
  // The spliced-in nodes live in `bump` and the AST store: the cache entry must own its tree.
  saveEntry(entry, json, log);
  return changed;
}

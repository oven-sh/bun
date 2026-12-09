"use on demand";
"use among threads";
import { Buf, bytesOf64, concat, stripPrefix, zeros } from "../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isAsciiLetter, isSame, isText, kept, startsWithText } from "../../rust/bytes.ts";
import { caught, holdsFor, orderOf } from "../../rust/core.ts";
import { eqIgnoreAsciiCase, formatted, isAsciiControl, saturatingAddUsize } from "../../rust/formatting.ts";
import { pinned } from "../../rust/vec.ts";
import { bitOf, ch, int, letters, load64, u64 } from "dough";
import { NoAliasesAsNpmAliasRegistry, ThrownInstallErrorError } from "../ahead.ts";
import { LOC_EMPTY, type Log, type Source } from "../ast/index.ts";
import { trim, trimLeft } from "../bun-alloc/index.ts";
import { escapeControlCharsFmt_RedactedBStr, forTerminal } from "../bun-core/fmt.ts";
import {
  WHITESPACE_CHARS,
  contains,
  containsChar,
  immutableIndexOfChar,
  immutableLastIndexOfChar,
  indexOf,
  indexOfAny,
  indexOfCharUsize,
  isNpmPackageName,
  split,
  splitOnceChar,
  withoutSuffixComptime,
} from "../bun-core/string/immutable.ts";
import {
  type AutoHashContext,
  type HashMap,
  type OfAutoHashContext22,
  autoHashContextCtxEql_U64,
  autoHashContextCtxHash_U64,
} from "../collections/zig-hash-map.ts";
import { pack8, unpack8 } from "../common/members.ts";
import { ThrownPackageNameError } from "../common/records.ts";
import {
  Dependency,
  DependencyVersion,
  DependencyVersionTag,
  type DependencyVersionValue,
  DependencyVersionValueKind,
  NpmInfo,
  Repository,
  TagInfo,
  TarballInfo,
  URIKind,
} from "../install-types/resolver-hooks.ts";
import { HostProvider, HostedGitInfo, Representation, ThrownHostedGitInfoError, isGithubShorthand } from "./hosted-git-info.ts";
import type { StringBuilder } from "./lockfile.ts";
import type { PackageManager } from "./package-manager/process-dependency-list.ts";
import { ThrownSplitNameError } from "./records.ts";
import { type Cow, CowKind } from "../model/alloc/borrow.ts";
import { basename as pathsBasename, isAbsolute, isSep } from "../paths/index.ts";
import {
  type SemverStringString,
  SlicedString,
  appendString,
  builderStringHash,
  stringEql,
  stringFrom,
  stringIsEmpty,
  stringIsInline,
  stringLen,
  stringPtr,
  stringSlice,
  stringSliced,
} from "../semver/index.ts";
import { Wildcard, parse as semverSemverQueryParse } from "../semver/semver-query.ts";
import { VersionType, versionTypeParseUtf8 } from "../semver/version.ts";

export abstract class NpmAliasRegistry {
  abstract recordNpmAlias(a: u64, b: Bytes): void;
}

export class PackageManagerAsNpmAliasRegistry extends NpmAliasRegistry {
  constructor(readonly it: PackageManager) {
    super();
  }

  recordNpmAlias(a: u64, b: Bytes): void {
    packageManagerRecordNpmAlias(this.it, a, b);
  }
}

class HashMapU64BoxU8sAutoHashContextAsNpmAliasRegistry extends NpmAliasRegistry {
  constructor(readonly it: Pinned<HashMap<u64, Bytes, AutoHashContext, typeof OfAutoHashContext22>>) {
    super();
  }

  recordNpmAlias(a: u64, b: Bytes): void {
    hashMapRecordNpmAlias(this.it, a, b);
  }
}

function packageManagerRecordNpmAlias(self: PackageManager, hash: u64, specifier: Bytes): void {
  "use inline";
  hashMapRecordNpmAlias(self.knownNpmAliases, hash, specifier);
}

function hashMapRecordNpmAlias(
  self: Pinned<HashMap<u64, Bytes, AutoHashContext, typeof OfAutoHashContext22>>,
  hash: u64,
  specifier: Bytes,
): void {
  "use inline";
  // An install parses the same alias several times. Skip the allocation if it is unchanged.
  const bytes = self.get(hash, autoHashContextCtxHash_U64, autoHashContextCtxEql_U64);
  if (bytes !== null && isSame(bytes, specifier)) return;
  self.insert(hash, kept(specifier));
}

/** Forwards to the module-level `isTarball`. */
export function dependencyDependencyExtIsTarball(dependency: Bytes): boolean {
  return isTarball(dependency);
}

/** Forwards to the module-level `splitNameAndMaybeVersion`. */
export function dependencySplitNameAndMaybeVersion(str: Bytes): [Bytes, Bytes | null] {
  return splitNameAndMaybeVersion(str);
}

/** Strips a leading `@scope/` if present. */
export function dependencyUnscopedPackageName(name: Bytes): Bytes {
  if (name.length === 0 || name[0] !== ch("@")) return name;
  const name_ = cut(name, 1);
  const i = indexOfCharUsize(name_, ch("/"));
  if (i !== null) return cut(name_, i + 1);
  return name;
}

/**
 * Forwards to the module-level `parseWithOptionalTag`.
 *
 * `aliasHash`, `log`, and `packageManager` accept either the bare value
 * (`u64` / `&mut Log` / `&mut PackageManager`) or `Option<_>` via
 * `impl Into<Option<_>>`.
 */
export function dependencyParseWithOptionalTag(
  alias: SemverStringString,
  aliasHash: u64 | null,
  dependency: Bytes,
  tag: DependencyVersionTag | null,
  sliced: SlicedString,
  log: Log | null,
  packageManager: PackageManager | null,
): DependencyVersion | null {
  return parseWithOptionalTag(alias, aliasHash, dependency, tag, sliced, log, packageManager);
}

/**
 * Named `cloneIn` so it doesn't shadow
 * `std::clone::Clone::clone` (callers in `migration.rs` / `PackageManager.rs`
 * rely on the trait method for shallow copy).
 */
export function dependencyCloneIn_LockfileRealStringBuilderNoAliases(
  self: Pinned<Dependency>,
  buf: Bytes,
  builder: Pinned<StringBuilder>,
): Pinned<Dependency> | ThrownInstallErrorError {
  "use inline";
  const result = dependencyCloneWithDifferentBuffers(self, buf, buf, builder);
  if (result instanceof ThrownInstallErrorError) return result;
  return result;
}

/**
 * Named `cloneIn` so it doesn't shadow
 * `std::clone::Clone::clone` (callers in `migration.rs` / `PackageManager.rs`
 * rely on the trait method for shallow copy).
 */
export function dependencyCloneIn<PM>(
  self: Pinned<Dependency>,
  packageManager: PM,
  buf: Bytes,
  builder: Pinned<StringBuilder>,
  cloneWithDifferentBuffers: (
    resolverHooksDependency: Pinned<Dependency>,
    packageManager: PM,
    nameBuf: Bytes,
    versionBuf: Bytes,
    builder: Pinned<StringBuilder>,
  ) => Pinned<Dependency> | ThrownInstallErrorError,
): Pinned<Dependency> | ThrownInstallErrorError {
  "use inline";
  const result = cloneWithDifferentBuffers(self, packageManager, buf, buf, builder);
  if (result instanceof ThrownInstallErrorError) return result;
  return result;
}

export function dependencyCloneWithDifferentBuffers(
  self: Pinned<Dependency>,
  nameBuf: Bytes,
  versionBuf: Bytes,
  builder: Pinned<StringBuilder>,
): Pinned<Dependency> | ThrownInstallErrorError {
  // `appendString` may reallocate `stringBytes`, invalidating any
  // prior slice. Append first, then borrow the (now-stable) buffer.
  const newLiteral = appendString(builder, stringSlice(self.version.literal, versionBuf));
  const newName = appendString(builder, stringSlice(self.name, nameBuf));
  const unlikeLiteral: [SemverStringString, (a: SemverStringString) => DependencyVersionValue] | null = pathUnlikeLiteral(
    self.version,
    versionBuf,
  );
  let version: DependencyVersion;
  if (unlikeLiteral !== null) {
    const path = unlikeLiteral[0];
    version = new DependencyVersion(newLiteral, unlikeLiteral[1](appendString(builder, stringSlice(path, versionBuf))));
  } else {
    const outSlice = builder.stringBuilderLikeStringBytes();
    const sliced = stringSliced(newLiteral, outSlice);
    version =
      parseWithTag(
        newName,
        builderStringHash(stringSlice(newName, outSlice)),
        stringSlice(newLiteral, outSlice),
        self.version.tag(),
        sliced,
        null,
        new NoAliasesAsNpmAliasRegistry(),
      ) ?? DependencyVersion.default();
  }
  return new Dependency(self.nameHash, newName, version, self.behavior);
}

export function dependencyCloneWithDifferentBuffers_LockfileRealStringBuilderPackageManager(
  self: Pinned<Dependency>,
  packageManager: PackageManager,
  nameBuf: Bytes,
  versionBuf: Bytes,
  builder: Pinned<StringBuilder>,
): Pinned<Dependency> | ThrownInstallErrorError {
  // `appendString` may reallocate `stringBytes`, invalidating any
  // prior slice. Append first, then borrow the (now-stable) buffer.
  const newLiteral = appendString(builder, stringSlice(self.version.literal, versionBuf));
  const newName = appendString(builder, stringSlice(self.name, nameBuf));
  const unlikeLiteral: [SemverStringString, (a: SemverStringString) => DependencyVersionValue] | null = pathUnlikeLiteral(
    self.version,
    versionBuf,
  );
  let version: DependencyVersion;
  if (unlikeLiteral !== null) {
    const path = unlikeLiteral[0];
    version = new DependencyVersion(newLiteral, unlikeLiteral[1](appendString(builder, stringSlice(path, versionBuf))));
  } else {
    const outSlice = builder.stringBuilderLikeStringBytes();
    const sliced = stringSliced(newLiteral, outSlice);
    version =
      parseWithTag(
        newName,
        builderStringHash(stringSlice(newName, outSlice)),
        stringSlice(newLiteral, outSlice),
        self.version.tag(),
        sliced,
        null,
        new PackageManagerAsNpmAliasRegistry(packageManager),
      ) ?? DependencyVersion.default();
  }
  return new Dependency(self.nameHash, newName, version, self.behavior);
}

export function dependencyCloneWithDifferentBuffers_LockfileRealStringBuilderZigHashMapHashMapU61i646l(
  self: Pinned<Dependency>,
  packageManager: Pinned<HashMap<u64, Bytes, AutoHashContext, typeof OfAutoHashContext22>>,
  nameBuf: Bytes,
  versionBuf: Bytes,
  builder: Pinned<StringBuilder>,
): Pinned<Dependency> | ThrownInstallErrorError {
  // `appendString` may reallocate `stringBytes`, invalidating any
  // prior slice. Append first, then borrow the (now-stable) buffer.
  const newLiteral = appendString(builder, stringSlice(self.version.literal, versionBuf));
  const newName = appendString(builder, stringSlice(self.name, nameBuf));
  const unlikeLiteral: [SemverStringString, (a: SemverStringString) => DependencyVersionValue] | null = pathUnlikeLiteral(
    self.version,
    versionBuf,
  );
  let version: DependencyVersion;
  if (unlikeLiteral !== null) {
    const path = unlikeLiteral[0];
    version = new DependencyVersion(newLiteral, unlikeLiteral[1](appendString(builder, stringSlice(path, versionBuf))));
  } else {
    const outSlice = builder.stringBuilderLikeStringBytes();
    const sliced = stringSliced(newLiteral, outSlice);
    version =
      parseWithTag(
        newName,
        builderStringHash(stringSlice(newName, outSlice)),
        stringSlice(newLiteral, outSlice),
        self.version.tag(),
        sliced,
        null,
        new HashMapU64BoxU8sAutoHashContextAsNpmAliasRegistry(packageManager),
      ) ?? DependencyVersion.default();
  }
  return new Dependency(self.nameHash, newName, version, self.behavior);
}

/** Get the name of the package as it should appear in a remote registry. */
export function dependencyRealname(self: Pinned<Dependency>): SemverStringString {
  const x = self.version.value;
  switch (x.kind) {
    case DependencyVersionValueKind.DistTag:
      return x.value.name;
    case DependencyVersionValueKind.Git:
      return x.value.packageName;
    case DependencyVersionValueKind.Github:
      return x.value.packageName;
    case DependencyVersionValueKind.Npm:
      return x.value.name;
    case DependencyVersionValueKind.Tarball:
      return x.value.packageName;
    default:
      return self.name;
  }
}

export function dependencyEql(self: Pinned<Dependency>, b: Pinned<Dependency>, lhsBuf: Bytes, rhsBuf: Bytes): boolean {
  "use inline";
  return (
    self.nameHash === b.nameHash &&
    stringLen(self.name) === stringLen(b.name) &&
    dependencyVersionEql(self.version, b.version, lhsBuf, rhsBuf)
  );
}

export function dependencyIsRemoteTarball(dep: Bytes): boolean {
  return isRemoteTarball(dep);
}

/**
 * Compat: dependents call `Dependency.parse` as an associated fn;
 * the actual implementation is a free fn. Delegate so downstream callers
 * (`bun_install_jsc`) keep type-checking.
 *
 * `aliasHash`, `log`, and `manager` accept either bare values or
 * `Option<_>`.
 */
export function dependencyParse<U extends u64 | null, V extends Log | null>(
  alias: SemverStringString,
  aliasHash: U,
  dependency: Bytes,
  sliced: SlicedString,
  log: V,
  manager: PackageManager | null,
): DependencyVersion | null {
  "use inline";
  return parse<V, U>(alias, aliasHash, dependency, sliced, log, manager);
}

const SIZE: usize = 26;

export class Context implements Value {
  constructor(
    readonly log: Log,
    public buffer: Bytes,
  ) {}
}

export function toDependency(this_: Bytes, ctx: Pinned<Context>): Dependency {
  const name = pack8(cut(this_, 0, 8));
  const nameHash = load64(this_, 8);
  const behavior = this_[16];
  const version = dependencyVersionToVersion(name, nameHash, kept(cut(this_, 17, SIZE)), ctx);
  return new Dependency(nameHash, name, version, behavior);
}

export function toExternal(this_: Pinned<Dependency>): Bytes {
  const bytes = zeros(26);
  bytes.set(unpack8(this_.name));
  bytes.set(bytesOf64(this_.nameHash), 8);
  bytes[16] = this_.behavior;
  bytes.set(dependencyVersionToExternal(this_.version), 17);
  return kept(bytes);
}

export function isScpLikePath(dependency: Bytes): boolean {
  // Shortest valid expression: h:p
  if (dependency.length < 3) return false;
  let atIndex: usize | null = null;
  for (let i = 0; i < dependency.length; i++) {
    const c = dependency[i];
    switch (c) {
      case ch("@"):
        if (atIndex === null) atIndex = i as usize | null;
        break;
      case ch(":"):
        if (startsWithText(cut(dependency, i), "://")) return false;
        return i > (atIndex !== null ? atIndex + 1 : 0);
      case ch("/"):
        if (atIndex !== null) return i > atIndex + 1;
        return false;
    }
  }
  return false;
}

/**
 * Github allows for the following format of URL:
 * https://github.com/<org>/<repo>/tarball/<ref>
 * This is a legacy (but still supported) method of retrieving a tarball of an
 * entire source tree at some git reference. (ref = branch, tag, etc. Note: branch
 * can have arbitrary number of slashes)
 *
 * This also checks for a github url that ends with ".tar.gz"
 */
export function isGithubTarballPath(dependency: Bytes): boolean {
  if (isTarball(dependency)) return true;
  const parts = split(dependency, letters("/"));
  let nParts: usize = 0;
  for (let part = parts.next(); part !== null; part = parts.next()) {
    nParts++;
    if (nParts === 3) return isText(part, "tarball");
  }
  return false;
}

function isTarball(dependency: Bytes): boolean {
  "use inline";
  return (
    hasSuffixIgnoreAsciiCase(dependency, letters(".tgz")) ||
    hasSuffixIgnoreAsciiCase(dependency, letters(".tar.gz")) ||
    hasSuffixIgnoreAsciiCase(dependency, letters(".tar"))
  );
}

function hasSuffixIgnoreAsciiCase(s: Bytes, suffix: Bytes): boolean {
  "use inline";
  return s.length >= suffix.length && eqIgnoreAsciiCase(cut(s, s.length - suffix.length), suffix);
}

/** the input is assumed to be either a remote or local tarball */
export function isRemoteTarball(dependency: Bytes): boolean {
  "use inline";
  return startsWithText(dependency, "https://") || startsWithText(dependency, "http://");
}

/**
 * Matches `2x`, `1beta` and `v2x`. Like in npm-package-arg, a word that only starts like a version
 * is a tag.
 */
function isDistTagWithLeadingDigit(dependency: Bytes): boolean {
  // The usual case is `1.2.3`. Three numbers leave no room for a wildcard, and the caller parses
  // it again.
  if (dependency.length <= 17) {
    let dots: i32 = 0;
    let afterDigit: boolean = false;
    let found: boolean = true;
    for (const item of dependency) {
      let holds: boolean;
      switch (item) {
        case ch("0"):
        case ch("1"):
        case ch("2"):
        case ch("3"):
        case ch("4"):
        case ch("5"):
        case ch("6"):
        case ch("7"):
        case ch("8"):
        case ch("9"):
          afterDigit = true;
          holds = true;
          break;
        case ch("."):
          if (afterDigit) {
            afterDigit = false;
            dots = (dots + 1) | 0;
            holds = true;
            break;
          }
          holds = false;
          break;
        default:
          holds = false;
      }
      if (!holds) {
        found = false;
        break;
      }
    }
    if (found && afterDigit && dots === 2) return false;
  }
  if (indexOfAny(dependency, letters("|+ \t\n\r\u000b\f")) !== null) return false;
  const parsed = pinned(versionTypeParseUtf8(dependency));
  return !parsed.valid && parsed.wildcard !== Wildcard.None;
}

/** Turns `foo@1.1.1` into `foo`, `1.1.1`, or `@foo/bar@1.1.1` into `@foo/bar`, `1.1.1`, or `foo` into `foo`, `null`. */
function splitNameAndMaybeVersion(str: Bytes): [Bytes, Bytes | null] {
  const atIndex = immutableIndexOfChar(str, ch("@"));
  if (atIndex !== null) {
    if (atIndex !== 0) return [cut(str, 0, atIndex), atIndex + 1 < str.length ? cut(str, atIndex + 1) : null];
    const second = immutableIndexOfChar(cut(str, 1), ch("@"));
    if (second === null) return [str, null];
    const secondAtIndex = second + 1;
    return [cut(str, 0, secondAtIndex), secondAtIndex + 1 < str.length ? cut(str, secondAtIndex + 1) : null];
  }
  return [str, null];
}

export function splitNameAndVersionOrLatest(str: Bytes): [Bytes, Bytes] {
  "use inline";
  const [name, version] = splitNameAndMaybeVersion(str);
  return [name, version ?? letters("latest")];
}

export function splitNameAndVersion(str: Bytes): [Bytes, Bytes] {
  "use inline";
  const [name, version] = splitNameAndMaybeVersion(str);
  if (version === null) throw new ThrownSplitNameError(true);
  return [name, version];
}

export function unscopedPackageName(name: Bytes): Bytes {
  if (name[0] !== ch("@")) return name;
  const name_ = cut(name, 1);
  const slash = immutableIndexOfChar(name_, ch("/"));
  if (slash === null) return name;
  return cut(name_, slash + 1);
}

export function isScopedPackageName(name: Bytes): boolean {
  if (name.length === 0) throw new ThrownPackageNameError(true);
  if (name[0] !== ch("@")) return false;
  const slash = immutableIndexOfChar(name, ch("/"));
  if (slash !== null) {
    if (slash !== 1 && slash !== name.length - 1) return true;
  }
  throw new ThrownPackageNameError(true);
}

/** An untrusted name or alias becomes a directory under `node_modules/` and is printed. */
export function isSafeInstallFolderName(name: Bytes): boolean {
  if (name.length === 0 || name.length > 0x1ff) return false;
  // A single pass, because this runs for every dependency in a lockfile, on names of about a
  // dozen bytes.
  let componentStart: usize = 0;
  for (let i = 0; i < name.length; i++) {
    const byte = name[i];
    switch (byte) {
      case ch("/"): {
        const component = cut(name, componentStart, i);
        if (!(
          component.length <= 255 &&
          !(component.length === 0 || (component.length === 1 && component[0] === ch(".")) || isText(component, ".."))
        ))
          return false;
        componentStart = i + 1;
        continue;
      }
      case ch("\\"):
      case ch(":"):
        return false;
      case 194: {
        const at = i + 1;
        if (at < name.length && name[at] >= 128 && name[at] <= 159) return false;
        break;
      }
    }
    if (isAsciiControl(byte)) return false;
  }
  const component = cut(name, componentStart);
  return (
    component.length <= 255 && !(component.length === 0 || (component.length === 1 && component[0] === ch(".")) || isText(component, ".."))
  );
}

/**
 * Matches C0 controls, DEL and UTF-8 encoded C1 controls (`C2 80`..`C2 9F`), which terminals
 * interpret.
 */
export function containsControlCharacter(name: Bytes): boolean {
  let found: boolean = false;
  for (let item = 0; item < name.length; item++) {
    const byte = name[item];
    if (
      isAsciiControl(byte) ||
      (byte === 194 && holdsFor(item + 1, at => at < name.length && holdsFor(name[at], c => c >= 128 && c <= 159)))
    ) {
      found = true;
      break;
    }
  }
  return found;
}

/** A name that bun.lock's `"<name>@<resolution>"` keys can round-trip. */
export function isSafeLockfilePackageName(name: Bytes): boolean {
  "use inline";
  return isSafeInstallFolderName(name) && !containsChar(cut(name, 1), ch("@"));
}

/**
 * For a package whose package.json has no name. For example, `https://host/foo.tgz?token=x` gives
 * `foo`.
 */
export function fallbackPackageName(location: Bytes): Bytes {
  const end = indexOfAny(location, letters("?#"));
  const path = end !== null && contains(location, letters("://")) ? cut(location, 0, end) : location;
  const basename = pathsBasename(path);
  const name = withoutSuffixComptime(withoutSuffixComptime(basename, letters(".tgz")), letters(".tar.gz"));
  if (isSafeLockfilePackageName(name)) return name;
  return letters("unnamed-package");
}

/** `Package.parse` links a range to a workspace and reads `\` as `/`, and keeps the literal. */
function pathUnlikeLiteral(
  version: DependencyVersion,
  buf: Bytes,
): [SemverStringString, (a: SemverStringString) => DependencyVersionValue] | null {
  const x = version.value;
  switch (x.kind) {
    case DependencyVersionValueKind.Workspace: {
      const path = x.value;
      return [
        path,
        a => {
          return { kind: DependencyVersionValueKind.Workspace, value: a };
        },
      ];
    }
    case DependencyVersionValueKind.Folder: {
      const path = x.value;
      const literal = stringSlice(version.literal, buf);
      const path2 = stringSlice(path, buf);
      if (containsChar(literal, ch("\\")) && !(containsChar(path2, ch("\\")) && contains(literal, path2))) {
        return [
          path,
          a => {
            return { kind: DependencyVersionValueKind.Folder, value: a };
          },
        ];
      }
      break;
    }
    case DependencyVersionValueKind.Symlink: {
      const path = x.value;
      const literal = stringSlice(version.literal, buf);
      const path2 = stringSlice(path, buf);
      if (containsChar(literal, ch("\\")) && !(containsChar(path2, ch("\\")) && contains(literal, path2))) {
        return [
          path,
          a => {
            return { kind: DependencyVersionValueKind.Symlink, value: a };
          },
        ];
      }
      break;
    }
  }
  return null;
}

/** A `link:` target names a directory unless it is a package name (a `bun link` registration). */
export function isLinkPath(target: Bytes): boolean {
  "use inline";
  return target.length !== 0 && !isNpmPackageName(target);
}

/** Why the resolver and both linkers refuse one (`Lockfile.isTrustedFolderDependency`). */
export const LINK_PATH_RULE: string = "only the root package.json, a workspace, or a top-level override may link to a path";

/** The `./` keeps `isLinkPath` true when the directory is read back. */
export function linkPathForLockfile(folder: Bytes): Cow<Bytes, Pinned<Buf>> {
  if (folder.length === 0) return { kind: CowKind.Borrowed, value: letters(".") };
  if (
    (folder.length === 1 && folder[0] === ch(".")) ||
    isText(folder, "..") ||
    startsWithText(folder, "./") ||
    startsWithText(folder, "../") ||
    isAbsolute(folder)
  ) {
    return { kind: CowKind.Borrowed, value: folder };
  }
  return { kind: CowKind.Owned, value: pinned(concat(letters("./"), folder)) };
}

/** assumes version is valid */
export function withoutBuildTag(version: Bytes): Bytes {
  const plus = immutableIndexOfChar(version, ch("+"));
  if (plus !== null) return cut(version, 0, plus);
  return version;
}

function dependencyVersionToVersion(alias: SemverStringString, aliasHash: u64, bytes: Bytes, ctx: Pinned<Context>): DependencyVersion {
  const slice = pack8(cut(bytes, 1, 9));
  if (!stringIsInline(slice)) {
    const ptr = stringPtr(slice);
    if (saturatingAddUsize(ptr.off, ptr.len) > ctx.buffer.length) return DependencyVersion.default();
  }
  // bytes[0] was written by `toExternal` from a valid `Tag`; decode by
  // exhaustive match so a corrupt lockfile byte degrades to an
  // uninitialized version (and a logged error) instead of aborting.
  const n = bytes[0];
  let tag: DependencyVersionTag;
  switch (n) {
    case 0:
      tag = DependencyVersionTag.Uninitialized;
      break;
    case 1:
      tag = DependencyVersionTag.Npm;
      break;
    case 2:
      tag = DependencyVersionTag.DistTag;
      break;
    case 3:
      tag = DependencyVersionTag.Tarball;
      break;
    case 4:
      tag = DependencyVersionTag.Folder;
      break;
    case 5:
      tag = DependencyVersionTag.Symlink;
      break;
    case 6:
      tag = DependencyVersionTag.Workspace;
      break;
    case 7:
      tag = DependencyVersionTag.Git;
      break;
    case 8:
      tag = DependencyVersionTag.Github;
      break;
    case 9:
      tag = DependencyVersionTag.Catalog;
      break;
    default:
      ctx.log.addErrorFmt<Pinned<Source> | null>(null, LOC_EMPTY, `Corrupt lockfile: invalid dependency version tag ${n}`);
      tag = DependencyVersionTag.Uninitialized;
  }
  const sliced = stringSliced(slice, ctx.buffer);
  return parseWithTag(alias, aliasHash, sliced.slice, tag, sliced, ctx.log, null) ?? DependencyVersion.default();
}

function dependencyVersionToExternal(self: DependencyVersion): Bytes {
  "use inline";
  const bytes = zeros(9);
  bytes[0] = self.tag();
  bytes.set(unpack8(self.literal), 1);
  return kept(bytes);
}

export function dependencyVersionEql(self: DependencyVersion, rhs: DependencyVersion, lhsBuf: Bytes, rhsBuf: Bytes): boolean {
  const x = self.value;
  const rhsX = rhs.value;
  let l: Repository;
  let r: Repository;
  let l2: SemverStringString;
  let r2: SemverStringString;
  arm3: {
    arm2: {
      arm: {
        switch (x.kind) {
          case DependencyVersionValueKind.Npm:
            if (rhsX.kind === DependencyVersionValueKind.Npm) {
              const l = x.value;
              const r = rhsX.value;
              // if the two versions are identical as strings, it should often be faster to compare that than the actual semver version
              // semver ranges involve a ton of pointer chasing
              return isSame(stringSlice(self.literal, lhsBuf), stringSlice(rhs.literal, rhsBuf)) || l.eql(r, lhsBuf, rhsBuf);
            }
            break;
          case DependencyVersionValueKind.Folder:
            if (rhsX.kind === DependencyVersionValueKind.Folder) break arm;
            break;
          case DependencyVersionValueKind.DistTag:
            if (rhsX.kind === DependencyVersionValueKind.DistTag) break arm;
            break;
          case DependencyVersionValueKind.Symlink:
            if (rhsX.kind === DependencyVersionValueKind.Symlink) break arm;
            break;
          case DependencyVersionValueKind.Git:
            if (rhsX.kind === DependencyVersionValueKind.Git) {
              const l2 = x.value;
              const rhsXR = rhsX.value;
              l = l2;
              r = rhsXR;
              break arm2;
            }
            break;
          case DependencyVersionValueKind.Github:
            if (rhsX.kind === DependencyVersionValueKind.Github) {
              const l2 = x.value;
              const rhsXR = rhsX.value;
              l = l2;
              r = rhsXR;
              break arm2;
            }
            break;
          case DependencyVersionValueKind.Tarball:
            if (rhsX.kind === DependencyVersionValueKind.Tarball) return x.value.eql(rhsX.value, lhsBuf, rhsBuf);
            break;
          case DependencyVersionValueKind.Workspace:
            if (rhsX.kind === DependencyVersionValueKind.Workspace) {
              const l = x.value;
              const r = rhsX.value;
              l2 = l;
              r2 = r;
              break arm3;
            }
            break;
          case DependencyVersionValueKind.Catalog:
            if (rhsX.kind === DependencyVersionValueKind.Catalog) {
              const l = x.value;
              const r = rhsX.value;
              l2 = l;
              r2 = r;
              break arm3;
            }
            break;
          case DependencyVersionValueKind.Uninitialized:
            if (rhsX.kind === DependencyVersionValueKind.Uninitialized) return true;
            break;
        }
        return false;
      }
      return stringEql(self.literal, rhs.literal, lhsBuf, rhsBuf);
    }
    return l.eql(r, lhsBuf, rhsBuf);
  }
  return stringEql(l2, r2, lhsBuf, rhsBuf);
}

export function dependencyVersionTagCmp(self: DependencyVersionTag, other: DependencyVersionTag): int {
  "use inline";
  // TODO: align with yarn
  return orderOf(self, other);
}

export function dependencyVersionTagIsNpm(self: DependencyVersionTag): boolean {
  return self < 3;
}

export function dependencyVersionTagInfer(dependency: Bytes): DependencyVersionTag {
  // empty string means `latest`
  if (dependency.length === 0) return DependencyVersionTag.DistTag;
  if (startsWithDriveLetter(dependency) && isSep(dependency[2])) {
    // foo.tgz
    // bar.tar.gz
    if (isTarball(dependency)) return DependencyVersionTag.Tarball;
    return DependencyVersionTag.Folder;
  }
  switch (dependency[0]) {
    case ch("="):
    case ch(">"):
    case ch("<"):
    case ch("^"):
    case ch("*"):
    case ch("|"):
      // =1
      // >1.2
      // >=1.2.3
      // <1
      // <=1.2
      // ^1.2.3
      // *
      // || 1.x
      return DependencyVersionTag.Npm;
    case ch("."):
      // ./foo.tgz
      // ./path/to/foo
      // ../path/to/bar
      // /path/to/foo
      // /path/to/foo.tgz
      // 1.2.3
      // 123.tar.gz
      // 2x
      if (isTarball(dependency)) return DependencyVersionTag.Tarball;
      return DependencyVersionTag.Folder;
    case ch("~"):
      // ~1.2.3
      // ~/foo.tgz
      // ~/path/to/foo
      // https://docs.npmjs.com/cli/v8/configuring-npm/package-json#local-paths
      if (dependency.length > 1 && dependency[1] === ch("/")) {
        if (isTarball(dependency)) return DependencyVersionTag.Tarball;
        return DependencyVersionTag.Folder;
      }
      return DependencyVersionTag.Npm;
    case ch("/"):
      if (isTarball(dependency)) return DependencyVersionTag.Tarball;
      return DependencyVersionTag.Folder;
    case ch("0"):
    case ch("1"):
    case ch("2"):
    case ch("3"):
    case ch("4"):
    case ch("5"):
    case ch("6"):
    case ch("7"):
    case ch("8"):
    case ch("9"):
      if (isTarball(dependency)) return DependencyVersionTag.Tarball;
      if (isDistTagWithLeadingDigit(dependency)) return DependencyVersionTag.DistTag;
      return DependencyVersionTag.Npm;
    case ch("f"):
      // foo.tgz
      // foo/repo
      // file:path/to/foo
      // file:path/to/foo.tar.gz
      if (startsWithText(dependency, "file:")) {
        if (isTarball(dependency)) return DependencyVersionTag.Tarball;
        return DependencyVersionTag.Folder;
      }
      break;
    case ch("c"):
      if (startsWithText(dependency, "catalog:")) return DependencyVersionTag.Catalog;
      break;
    case ch("g"):
      // git_user/repo
      // git_tarball.tgz
      // github:user/repo
      // git@example.com/repo.git
      // git://user@example.com/repo.git
      if (startsWithText(dependency, "git")) {
        let url = cut(dependency, 3);
        if (url.length > 2) {
          switch (url[0]) {
            case ch(":"):
              // TODO(markovejnovic): This check for testing whether the URL
              // is a Git URL shall be moved to npm_package_arg when that
              // is implemented.
              if (startsWithText(url, "://")) {
                url = cut(url, 3);
                if (startsWithText(url, "github.com/")) {
                  if (isGithubShorthand(cut(url, 11))) return DependencyVersionTag.Github;
                }
                const info = HostedGitInfo.fromUrl(dependency);
                if (!(info instanceof ThrownHostedGitInfoError) && info !== null) return hgiToTag(info);
                return DependencyVersionTag.Git;
              }
              break;
            case ch("+"):
              // bun.lock writes a `git://` dependency's resolution as `git+git:`.
              if (startsWithText(url, "+ssh:") || startsWithText(url, "+file:") || startsWithText(url, "+git:"))
                return DependencyVersionTag.Git;
              if (startsWithText(url, "+http")) {
                url = cut(url, 5);
                let advanced: boolean = url.length > 2;
                if (advanced) {
                  const x = url[0];
                  if (x === ch(":")) {
                    if (startsWithText(url, "://")) {
                      url = cut(url, 3);
                      advanced = true;
                    } else {
                      advanced = false;
                    }
                  } else if (x === ch("s")) {
                    if (startsWithText(url, "s://")) {
                      url = cut(url, 4);
                      advanced = true;
                    } else {
                      advanced = false;
                    }
                  } else {
                    advanced = false;
                  }
                }
                if (advanced) {
                  if (startsWithText(url, "github.com/")) {
                    if (isGithubShorthand(cut(url, 11))) return DependencyVersionTag.Github;
                  }
                  const info = HostedGitInfo.fromUrl(dependency);
                  if (!(info instanceof ThrownHostedGitInfoError) && info !== null) return hgiToTag(info);
                  return DependencyVersionTag.Git;
                }
              }
              break;
            case ch("h"):
              if (startsWithText(url, "hub:")) {
                if (isGithubShorthand(cut(url, 4))) return DependencyVersionTag.Github;
              }
              break;
          }
        }
      }
      break;
    case ch("h"):
      // hello/world
      // hello.tar.gz
      // https://github.com/user/repo
      // httplatest
      if (startsWithText(dependency, "http:") || startsWithText(dependency, "https:")) {
        let url = cut(dependency, 4);
        if (startsWithText(url, "://")) url = cut(url, 3);
        else if (startsWithText(url, "s://")) url = cut(url, 4);
        if (startsWithText(url, "github.com/")) {
          const path = cut(url, 11);
          if (isGithubTarballPath(path)) return DependencyVersionTag.Tarball;
          if (isGithubShorthand(path)) return DependencyVersionTag.Github;
        }
        const info = HostedGitInfo.fromUrl(dependency);
        if (!(info instanceof ThrownHostedGitInfoError) && info !== null) return hgiToTag(info);
        return DependencyVersionTag.Tarball;
      }
      break;
    case ch("s"):
      // ssh://git@example.com/repo.git, but not sshlatest
      // never a github shortcut (`hgiToTag`)
      if (startsWithText(dependency, "ssh:")) return DependencyVersionTag.Git;
      break;
    case ch("l"):
      // lisp.tgz
      // lisp/repo
      // link:path/to/foo
      if (startsWithText(dependency, "link:")) return DependencyVersionTag.Symlink;
      break;
    case ch("n"): {
      // newspeak.tgz
      // newspeak/repo
      // npm:package@1.2.3
      const target = stripPrefix(dependency, "npm:");
      if (target !== null) {
        const parts = splitNpmAlias(target);
        if (parts[1] !== null) {
          const version = parts[1];
          return dependencyVersionTagInfer(version);
        }
        return DependencyVersionTag.Npm;
      }
      break;
    }
    case ch("v"):
      // v1.2.3
      // verilog
      // verilog.tar.gz
      // verilog/repo
      // virt@example.com:repo.git
      if (isTarball(dependency)) return DependencyVersionTag.Tarball;
      // user/repo
      // user/repo#main
      if (isGithubShorthand(dependency)) return DependencyVersionTag.Github;
      // git@example.com:path/to/repo.git
      if (isScpLikePath(dependency)) return DependencyVersionTag.Git;
      if (dependency.length === 1) return DependencyVersionTag.DistTag;
      switch (dependency[1]) {
        case ch("0"):
        case ch("1"):
        case ch("2"):
        case ch("3"):
        case ch("4"):
        case ch("5"):
        case ch("6"):
        case ch("7"):
        case ch("8"):
        case ch("9"):
          if (!isDistTagWithLeadingDigit(dependency)) return DependencyVersionTag.Npm;
          break;
      }
      return DependencyVersionTag.DistTag;
    case ch("w"):
      // workspace:*
      // w00t
      // w00t.tar.gz
      // w00t/repo
      if (startsWithText(dependency, "workspace:")) return DependencyVersionTag.Workspace;
      break;
    case ch("x"):
    case ch("X"):
      // x
      // xyz.tar.gz
      // xyz/repo#main
      if (dependency.length === 1) return DependencyVersionTag.Npm;
      if (dependency[1] === ch(".")) return DependencyVersionTag.Npm;
      break;
    case ch("p"):
      // TODO(dylan-conway): apply .patch files on packages. In the future this could
      // return `Tag.git` or `Tag.npm`.
      if (startsWithText(dependency, "patch:")) return DependencyVersionTag.Npm;
      break;
  }
  if (isTarball(dependency)) return DependencyVersionTag.Tarball;
  if (isGithubShorthand(dependency)) return DependencyVersionTag.Github;
  if (isScpLikePath(dependency)) {
    const info = HostedGitInfo.fromUrl(dependency);
    if (!(info instanceof ThrownHostedGitInfoError) && info !== null) return hgiToTag(info);
    return DependencyVersionTag.Git;
  }
  // beta
  if (immutableIndexOfChar(dependency, ch("|")) === null) return DependencyVersionTag.DistTag;
  return DependencyVersionTag.Npm;
}

/**
 * A literal can have leading whitespace, so classify and parse these bytes instead of the raw
 * literal.
 */
export function trimLiteral(literal: Bytes): Bytes {
  "use inline";
  return trimLeft(literal, letters(" \t\n\r"));
}

export function parse<U extends Log | null, V extends u64 | null>(
  alias: SemverStringString,
  aliasHash: V,
  dependency: Bytes,
  sliced: SlicedString,
  log: U,
  manager: PackageManager | null,
): DependencyVersion | null {
  "use inline";
  const dep = trimLiteral(dependency);
  return parseWithTag(
    alias,
    aliasHash,
    dep,
    dependencyVersionTagInfer(dep),
    sliced,
    log,
    manager !== null ? new PackageManagerAsNpmAliasRegistry(manager) : null,
  );
}

function parseWithOptionalTag(
  alias: SemverStringString,
  aliasHash: u64 | null,
  dependency: Bytes,
  tag: DependencyVersionTag | null,
  sliced: SlicedString,
  log: Log | null,
  packageManager: PackageManager | null,
): DependencyVersion | null {
  const dep = trimLiteral(dependency);
  return parseWithTag(
    alias,
    aliasHash,
    dep,
    tag ?? dependencyVersionTagInfer(dep),
    sliced,
    log,
    packageManager !== null ? new PackageManagerAsNpmAliasRegistry(packageManager) : null,
  );
}

/**
 * Splits the text after `npm:`. For example, `@scope/name@version` gives (`@scope/name`,
 * `version`).
 */
function splitNpmAlias(target: Bytes): [Bytes, Bytes | null] {
  const scope = bitOf(startsWithText(target, "@"));
  const at = indexOfCharUsize(cut(target, scope), ch("@"));
  if (at !== null) return [cut(target, 0, scope + at), cut(target, scope + at + 1)];
  return [target, null];
}

/**
 * As in Yarn, `npm:^1.0.0` and `npm:1.0.0` are ranges for the dependency's own name. As in npm,
 * `npm:x`, `npm:1` and `npm:1.x` are aliases, because `x`, `1` and `1.x` are valid package names.
 */
function isRangeAfterNpmProtocol(target: Bytes): boolean {
  "use cold";
  return (
    (indexOfAny(target, letters("^~><=*| ")) !== null || VersionType.parseExact(SlicedString.init(target, target)) !== null) &&
    dependencyVersionTagInfer(target) === DependencyVersionTag.Npm
  );
}

/** `npm:^1.0.0` -> `^1.0.0`. An alias such as `npm:name@^1.0.0` is returned unchanged. */
export function withoutNpmProtocol(literal: Bytes): Bytes {
  "use inline";
  const target = stripPrefix(literal, "npm:");
  if (target !== null && splitNpmAlias(target)[1] === null && isRangeAfterNpmProtocol(target)) return target;
  return literal;
}

/**
 * Matches `npm:`, `npm:@1.0.0` and `npm:@scope/@1`. These still parse, because a lockfile may have
 * one.
 */
export function namelessNpmAlias(literal: Bytes): Bytes | null {
  const target = stripPrefix(trimLiteral(literal), "npm:");
  if (target === null) return null;
  const name = splitNpmAlias(target)[0];
  return caught(() => isScopedPackageName(name), ThrownPackageNameError) instanceof ThrownPackageNameError ? name : null;
}

export function parseWithTag(
  alias: SemverStringString,
  aliasHash: u64 | null,
  dependency: Bytes,
  tag: DependencyVersionTag,
  sliced: SlicedString,
  log_: Log | null,
  packageManager: NpmAliasRegistry | null,
): DependencyVersion | null {
  // `toVersion` (bun.lockb) and `cloneWithDifferentBuffers` pass the literal untrimmed.
  const dependency2 = trimLiteral(dependency);
  switch (tag) {
    case DependencyVersionTag.Npm: {
      let input = dependency2;
      let isAlias: boolean = false;
      const target = stripPrefix(input, "npm:");
      let name: SemverStringString;
      if (target !== null) {
        const [partsName, version] = splitNpmAlias(target);
        if (version === null && isRangeAfterNpmProtocol(target)) {
          input = target;
          name = alias;
        } else {
          isAlias = true;
          input = version ?? cut(target, target.length);
          name = sliced.sub(partsName).value();
        }
      } else {
        name = alias;
      }
      isAlias = isAlias && aliasHash !== null;
      // Strip single leading v
      // v1.0.0 -> 1.0.0
      // note: "vx" is valid, it becomes "x". "yarn add react@vx" -> "yarn add react@x" -> "yarn add react@17.0.2"
      if (input.length > 1 && input[0] === ch("v")) input = cut(input, 1);
      // error.OutOfMemory => bun.outOfMemory()
      const v = pinned(semverSemverQueryParse(input, sliced.sub(input)));
      const result = new DependencyVersion(sliced.value(), {
        kind: DependencyVersionValueKind.Npm,
        value: new NpmInfo(name, v.moved(), isAlias),
      });
      if (isAlias && namelessNpmAlias(dependency2) === null) {
        if (packageManager !== null) packageManager.recordNpmAlias(aliasHash!, dependency2);
      }
      return result;
    }
    case DependencyVersionTag.DistTag: {
      let tagToUse = sliced.sub(dependency2).value();
      const target = stripPrefix(dependency2, "npm:");
      let actual: SemverStringString;
      if (target !== null) {
        // npm:@foo/bar@latest
        const parts = splitNpmAlias(target);
        const name = parts[0];
        tagToUse = sliced.sub(parts[1] ?? cut(target, target.length)).value();
        actual = sliced.sub(name).value();
      } else {
        actual = alias;
      }
      return new DependencyVersion(sliced.value(), {
        kind: DependencyVersionValueKind.DistTag,
        value: new TagInfo(actual, stringIsEmpty(tagToUse) ? stringFrom(letters("latest")) : tagToUse),
      });
    }
    case DependencyVersionTag.Git: {
      let input = dependency2;
      if (startsWithText(input, "git+")) input = cut(input, 4);
      const hashIndex = immutableLastIndexOfChar(input, ch("#"));
      const literal = sliced.value();
      const owner = stringFrom(NOTHING);
      const repo = sliced.sub(hashIndex !== null ? cut(input, 0, hashIndex) : input).value();
      const committish = hashIndex !== null ? sliced.sub(cut(input, hashIndex + 1)).value() : stringFrom(NOTHING);
      return new DependencyVersion(literal, {
        kind: DependencyVersionValueKind.Git,
        value: new Repository(owner, repo, committish, /* resolved */ [0n], /* packageName */ [0n]),
      });
    }
    case DependencyVersionTag.Github: {
      const result = HostedGitInfo.fromUrl(dependency2);
      if (!(!(result instanceof ThrownHostedGitInfoError) && result !== null)) return null;
      const info = result as Pinned<HostedGitInfo>;
      // `info` is percent-decoded, and a `String` can only point into `dependency`.
      const [beforeFragment, fragment] = splitOnceChar(dependency2, ch("#")) ?? [dependency2, NOTHING];
      const inPath = info.getCommittish();
      let committish: SemverStringString;
      if (inPath === null) {
        committish = [0n];
      } else if (inPath !== null && fragment.length === 0) {
        // `/tree/<committish>`
        const f = (part: Bytes): SemverStringString | null => {
          if (part.length === 0) return [0n];
          const at = indexOf(beforeFragment, part);
          if (at === null) return null;
          return sliced.sub(cut(beforeFragment, at, at + part.length)).value();
        };
        const inPathF = f(inPath);
        if (inPathF === null) return null;
        committish = inPathF;
      } else {
        if (inPath !== null && containsControlCharacter(fragment)) return null;
        // The fragment goes into the request as written, and GitHub decodes it.
        committish = sliced.sub(fragment).value();
      }
      const literal = sliced.value();
      const f = (part: Bytes): SemverStringString | null => {
        if (part.length === 0) return [0n];
        const at = indexOf(beforeFragment, part);
        if (at === null) return null;
        return sliced.sub(cut(beforeFragment, at, at + part.length)).value();
      };
      const owner = f(info.getUser() ?? NOTHING);
      if (owner === null) return null;
      const f2 = (part: Bytes): SemverStringString | null => {
        if (part.length === 0) return [0n];
        const at = indexOf(beforeFragment, part);
        if (at === null) return null;
        return sliced.sub(cut(beforeFragment, at, at + part.length)).value();
      };
      const repo = f2(info.getProject());
      if (repo === null) return null;
      return new DependencyVersion(literal, {
        kind: DependencyVersionValueKind.Github,
        value: new Repository(owner, repo, committish, /* resolved */ [0n], /* packageName */ [0n]),
      });
    }
    case DependencyVersionTag.Tarball:
      if (isRemoteTarball(dependency2)) {
        return new DependencyVersion(sliced.value(), {
          kind: DependencyVersionValueKind.Tarball,
          value: new TarballInfo({ kind: URIKind.Remote, value: sliced.sub(dependency2).value() }, [0n]),
        });
      }
      if (startsWithText(dependency2, "file://")) {
        return new DependencyVersion(sliced.value(), {
          kind: DependencyVersionValueKind.Tarball,
          value: new TarballInfo({ kind: URIKind.Local, value: sliced.sub(cut(dependency2, 7)).value() }, [0n]),
        });
      }
      if (startsWithText(dependency2, "file:")) {
        return new DependencyVersion(sliced.value(), {
          kind: DependencyVersionValueKind.Tarball,
          value: new TarballInfo({ kind: URIKind.Local, value: sliced.sub(cut(dependency2, 5)).value() }, [0n]),
        });
      }
      if (indexOf(dependency2, letters("://")) !== null) {
        if (log_ !== null) {
          log_.addErrorFmt<Pinned<Source> | null>(
            null,
            LOC_EMPTY,
            `invalid or unsupported dependency "${formatted(f => escapeControlCharsFmt_RedactedBStr(forTerminal<Bytes>(dependency2), f))}"`,
          );
        }
        // The URL parser drops these, and they must not end up in the request either.
        return null;
      }
      return new DependencyVersion(sliced.value(), {
        kind: DependencyVersionValueKind.Tarball,
        value: new TarballInfo({ kind: URIKind.Local, value: sliced.sub(dependency2).value() }, [0n]),
      });
    case DependencyVersionTag.Folder: {
      const protocol = immutableIndexOfChar(dependency2, ch(":"));
      if (protocol !== null) {
        if (isText(cut(dependency2, 0, protocol), "file")) {
          let folder: Bytes;
          // from npm:
          //
          // turn file://../foo into file:../foo
          // https://github.com/npm/cli/blob/fc6e291e9c2154c2e76636cb7ebf0a17be307585/node_modules/npm-package-arg/lib/npa.js#L269
          //
          // something like this won't behave the same
          // file://bar/../../foo
          let maybeDotDot: Bytes;
          if (dependency2.length > protocol + 1 && dependency2[protocol + 1] === ch("/")) {
            if (dependency2.length > protocol + 2 && dependency2[protocol + 2] === ch("/")) {
              if (dependency2.length > protocol + 3 && dependency2[protocol + 3] === ch("/")) maybeDotDot = cut(dependency2, protocol + 4);
              else maybeDotDot = cut(dependency2, protocol + 3);
            } else {
              maybeDotDot = cut(dependency2, protocol + 2);
            }
            if (maybeDotDot.length > 1 && maybeDotDot[0] === ch(".") && maybeDotDot[1] === ch(".")) {
              return new DependencyVersion(sliced.value(), {
                kind: DependencyVersionValueKind.Folder,
                value: sliced.sub(maybeDotDot).value(),
              });
            }
            folder = cut(dependency2, protocol + 1);
          } else {
            folder = cut(dependency2, protocol + 1);
          }
          // from npm:
          //
          // turn /C:/blah info just C:/blah on windows
          // https://github.com/npm/cli/blob/fc6e291e9c2154c2e76636cb7ebf0a17be307585/node_modules/npm-package-arg/lib/npa.js#L277
          return new DependencyVersion(sliced.value(), { kind: DependencyVersionValueKind.Folder, value: sliced.sub(folder).value() });
        }
        // check for absolute windows paths
        // from npm:
        //
        // turn /C:/blah info just C:/blah on windows
        // https://github.com/npm/cli/blob/fc6e291e9c2154c2e76636cb7ebf0a17be307585/node_modules/npm-package-arg/lib/npa.js#L277
        if (log_ !== null) {
          log_.addErrorFmt<Pinned<Source> | null>(
            null,
            LOC_EMPTY,
            `Unsupported protocol ${formatted(f => escapeControlCharsFmt_RedactedBStr(forTerminal<Bytes>(dependency2), f))}`,
          );
        }
        return null;
      }
      const value: DependencyVersionValue = {
        kind: DependencyVersionValueKind.Folder,
        value: sliced.sub(dependency2).value(),
      };
      const literal = sliced.value();
      return new DependencyVersion(literal, value);
    }
    case DependencyVersionTag.Uninitialized:
      return new DependencyVersion(sliced.value(), { kind: DependencyVersionValueKind.Uninitialized });
    case DependencyVersionTag.Symlink: {
      const colon = immutableIndexOfChar(dependency2, ch(":"));
      if (colon !== null) {
        const value: DependencyVersionValue = {
          kind: DependencyVersionValueKind.Symlink,
          value: sliced.sub(cut(dependency2, colon + 1)).value(),
        };
        const literal = sliced.value();
        return new DependencyVersion(literal, value);
      }
      const value: DependencyVersionValue = {
        kind: DependencyVersionValueKind.Symlink,
        value: sliced.sub(dependency2).value(),
      };
      const literal = sliced.value();
      return new DependencyVersion(literal, value);
    }
    case DependencyVersionTag.Workspace: {
      let input = dependency2;
      if (startsWithText(input, "workspace:")) input = cut(input, 10);
      const value: DependencyVersionValue = {
        kind: DependencyVersionValueKind.Workspace,
        value: sliced.sub(input).value(),
      };
      const literal = sliced.value();
      return new DependencyVersion(literal, value);
    }
    default: {
      // bun.lockb stores the tag beside the literal.
      const group = stripPrefix(dependency2, "catalog:");
      if (group === null) return null;
      const trimmed = trim(group, WHITESPACE_CHARS);
      const value: DependencyVersionValue = {
        kind: DependencyVersionValueKind.Catalog,
        value: sliced.sub(trimmed).value(),
      };
      const literal = sliced.value();
      return new DependencyVersion(literal, value);
    }
  }
}

function hgiToTag(info: Pinned<HostedGitInfo>): DependencyVersionTag {
  "use inline";
  if (info.hostProvider === HostProvider.Github) {
    if (info.defaultRepresentation === Representation.Shortcut) return DependencyVersionTag.Github;
    return DependencyVersionTag.Git;
  }
  return DependencyVersionTag.Git;
}

/** `C:` and at least one more byte. */
function startsWithDriveLetter(text: Bytes): boolean {
  "use inline";
  if (text.length >= 3 && text[1] === ch(":")) {
    const letter = text[0];
    if (isAsciiLetter(letter)) return true;
  }
  return false;
}

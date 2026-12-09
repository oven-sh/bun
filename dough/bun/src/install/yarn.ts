"use on demand";
"use among threads";
import { Buf, concat, stripPrefix, stripSuffix } from "../../rust/buf.ts";
import { type Bytes, NOTHING, cut, endsWithText, isSame, isText, kept, startsWith, startsWithText } from "../../rust/bytes.ts";
import { failureOf } from "../../rust/core.ts";
import { Formatter, formatted } from "../../rust/formatting.ts";
import { asUtf8 } from "../../rust/highway.ts";
import { positionFrom } from "../../rust/lists.ts";
import { type Aim, aimed, oneOf } from "../../rust/pointers.ts";
import { Vec, filled, pinned, vecOf } from "../../rust/vec.ts";
import { bitOf, ch, letters, subarray, u64 } from "dough";
import { Scripts } from "../ahead.ts";
import type { Expr } from "../ast/expr.ts";
import { LOC_EMPTY, type Log, type Source } from "../ast/index.ts";
import { trim, trimRight } from "../bun-alloc/index.ts";
import { describedFmt } from "../bun-core/comptime-string-map.ts";
import { escapeControlCharsFmt_BStr, escapeControlCharsFmt_RedactedBStr, forTerminal } from "../bun-core/fmt.ts";
import { yarnMigrationInc } from "../bun-core/global.ts";
import { withoutTrailingSlash } from "../bun-core/index.ts";
import { Destination, printTintedTo } from "../bun-core/output.ts";
import { contains, indexOf, indexOfCharUsize, split, splitOnceChar } from "../bun-core/string/immutable.ts";
import { StringHashMap, ownedKey } from "../collections/array-hash-map.ts";
import { identityContextCtxEql_U64, identityContextCtxHash_U64 } from "../collections/identity-context.ts";
import { OfBytes2, OfBytes3 } from "../common/manuals.ts";
import {
  type Architecture,
  BEHAVIOR_DEV,
  BEHAVIOR_OPTIONAL,
  BEHAVIOR_PEER,
  BEHAVIOR_PROD,
  type Behavior,
  Dependency,
  DependencyVersion,
  DependencyVersionValueKind,
  ExternalSlice,
  FEATURES_WORKSPACE,
  Features,
  INVALID_PACKAGE_ID,
  LIBC_NONE,
  Negatable,
  type OperatingSystem,
  Repository,
  VersionedURLType,
  architectureALL,
  architectureALLVALUE,
  architectureLookupName,
  behaviorIsOptionalPeer,
  behaviorIsPeer,
  behaviorIsWorkspace,
  operatingSystemALL,
  operatingSystemALLVALUE,
  operatingSystemLookupName,
} from "../install-types/resolver-hooks.ts";
import { Bin } from "./bin.ts";
import {
  dependencyParse,
  dependencyVersionTagInfer,
  dependencyVersionTagIsNpm,
  isGithubTarballPath,
  isSafeInstallFolderName,
  linkPathForLockfile,
  withoutNpmProtocol,
} from "./dependency.ts";
import { ErrorKind, ThrownInstallErrorError, errorName } from "./error.ts";
import { Origin } from "./index.ts";
import { Integrity, tagIsSupported } from "./integrity.ts";
import {
  type LoadResult,
  LoadResultKind,
  LoadResultOk,
  type Lockfile,
  LockfileFormat,
  Migrated,
  entryAsSlice,
  joinTopLevelDir,
  linkedWorkspacePath,
} from "./lockfile.ts";
import { peerCandidateNameHash, resolvePeerDepByRange } from "./lockfile/bun.lock.ts";
import { SerializerLoadResult } from "./lockfile/bun.lockb.ts";
import {
  Package,
  UnitAsResolverContext,
  multiArrayListItemsDependencies,
  multiArrayListItemsDependenciesMut,
  multiArrayListItemsResolution,
  multiArrayListItemsResolutionsMut,
} from "./lockfile/package.ts";
import { HasInstallScript, Meta } from "./lockfile/package/meta.ts";
import { parseManifestBin, stringHash, warnUnlockedDependencies } from "./migration.ts";
import { enableFrozenLockfile, logLevelIsVerbose } from "./package-manager/package-manager-options.ts";
import type { PackageManager } from "./package-manager/process-dependency-list.ts";
import { GetJSONOptions, GetResultKind } from "./package-manager/workspace-package-jsoncache.ts";
import { ThrownSubtreeError } from "./records.ts";
import { githubTarballTag } from "./repository.ts";
import { ResolutionType, TAG_Folder, TAG_Symlink, TAG_Uninitialized, type TaggedValue, TaggedValueKind } from "./resolution.ts";
import { migrateYarnBerryLockfile } from "./yarn-berry.ts";
import { type Cow, CowKind, cowDeref2, cowDeref_U8s } from "../model/alloc/borrow.ts";
import { join } from "../model/bstr/ext-vec.ts";
import { flush } from "../model/core/output.ts";
import { RawEntryMutKind } from "../model/hashbrown/raw-entry.ts";
import { parse } from "../model/install/integrity.ts";
import { initEmpty } from "../model/install/lockfile-real.ts";
import { withoutTrailingSep } from "../paths/index.ts";
import { GenericPath } from "../paths/path.ts";
import { fromPortable } from "../paths/portable.ts";
import { SemverStringBuf, type SemverStringString, stringSlice, stringSliced } from "../semver/index.ts";
import { versionTypeParse, versionTypeParseUtf8 } from "../semver/version.ts";

const DEPENDENCY_SECTIONS: [[Bytes, Behavior], [Bytes, Behavior], [Bytes, Behavior], [Bytes, Behavior]] = [
  [letters("dependencies:"), BEHAVIOR_PROD],
  [letters("optionalDependencies:"), BEHAVIOR_OPTIONAL],
  [letters("peerDependencies:"), BEHAVIOR_PEER],
  [letters("devDependencies:"), BEHAVIOR_DEV],
];

const PARSE_TABLE_8: Lasting<[Bytes, u8][]> = [
  DEPENDENCY_SECTIONS[0],
  DEPENDENCY_SECTIONS[1],
  DEPENDENCY_SECTIONS[2],
  DEPENDENCY_SECTIONS[3],
];

function isTarball(file: Bytes): boolean {
  "use inline";
  return endsWithText(file, ".tgz") || endsWithText(file, ".tar.gz");
}

class YarnLock implements Value {
  constructor(
    readonly entries: Inline<Pinned<Vec<Pinned<Entry>>>>,
    /** Maps the key that `consolidateAndAppendEntry` builds to an index in `entries`. */
    readonly entryByNameVersion: Inline<Pinned<StringHashMap<usize, Vec<usize>, typeof OfBytes3>>>,
  ) {}

  static default(): YarnLock {
    "use inline";
    return new YarnLock(new Vec<Pinned<Entry>>(), StringHashMap.default2(OfBytes3));
  }

  parse(this: Pinned<YarnLock>, content: Bytes): true | ThrownInstallErrorError {
    const lines = split(content, letters("\n"));
    let currentEntry: Pinned<Entry> | null = null;
    const currentSpecs = pinned(new Vec<Bytes>());
    let currentDepType: usize | null = null;
    for (let line_ = lines.next(); line_ !== null; line_ = lines.next()) {
      const line = trimRight(line_, letters(" \r\t"));
      if (line.length === 0 || line[0] === ch("#")) continue;
      let indent: usize = 0;
      while (indent < line.length && line[indent] === ch(" ")) indent++;
      const trimmed = trim(cut(line, indent), letters(" \r\t"));
      if (trimmed.length === 0) continue;
      if (indent === 0 && endsWithText(trimmed, ":")) {
        const entry = currentEntry;
        currentEntry = null;
        if (entry !== null) {
          const result = this.consolidateAndAppendEntry(entry);
          if (result instanceof ThrownInstallErrorError) return result;
        }
        currentSpecs.length = 0;
        const specsStr = cut(trimmed, 0, trimmed.length - 1);
        const specsIt = split(specsStr, letters(","));
        for (let spec = specsIt.next(); spec !== null; spec = specsIt.next()) {
          const specTrimmed = trim(spec, letters(' "'));
          if (specTrimmed.length === 0) continue;
          currentSpecs.push(specTrimmed);
        }
        // assigned below when "version" key is parsed
        const specs = pinned(currentSpecs.clone());
        const name = Entry.packageNameOf(currentSpecs.all());
        const stringHashMaps: [
          Pinned<StringHashMap<Bytes, Vec<Bytes>, typeof OfBytes2>> | null,
          Pinned<StringHashMap<Bytes, Vec<Bytes>, typeof OfBytes2>> | null,
          Pinned<StringHashMap<Bytes, Vec<Bytes>, typeof OfBytes2>> | null,
          Pinned<StringHashMap<Bytes, Vec<Bytes>, typeof OfBytes2>> | null,
        ] = [null, null, null, null];
        const newEntry = pinned(
          new Entry(
            specs.moved(),
            name,
            /* version */ NOTHING,
            /* resolved */ null,
            /* integrity */ null,
            /* dependencies */ [stringHashMaps[0], stringHashMaps[1], stringHashMaps[2], stringHashMaps[3]],
            /* commit */ null,
            /* workspace */ false,
            /* file */ null,
            /* link */ null,
            /* os */ Negatable.default(),
            /* cpu */ Negatable.default(),
            /* gitRepoName */ null,
          ),
        );
        for (const spec of currentSpecs.all()) {
          const name = Entry.getNameFromSpec(spec);
          const from = name.length + 1;
          const range = from <= spec.length ? cut(spec, from) : NOTHING;
          const path = stripPrefix(range, "link:");
          if (path !== null) {
            // `link:./ui/` and `link:./ui` are the same package.
            const path2 = fromPortable(path);
            const path3 = withoutTrailingSep(cowDeref_U8s(path2));
            const linkPath = linkPathForLockfile(path3);
            const buf: Pinned<Buf> = linkPath.kind === CowKind.Borrowed ? Buf.of(linkPath.value) : linkPath.value;
            newEntry.link = buf.bytes();
            break;
          }
          // yarn treats a bare relative path the same as a `file:` path.
          if (startsWithText(range, "file:") || startsWithText(range, "./") || startsWithText(range, "../")) {
            newEntry.file = Entry.filePathFromSpec(range);
            break;
          }
        }
        currentEntry = newEntry;
        currentDepType = null;
        continue;
      }
      if (currentEntry === null) continue;
      if (indent > 0) {
        const i = positionFrom(0, 4, i => isSame(PARSE_TABLE_8[i][0], trimmed));
        if (i !== null) {
          currentDepType = i as usize | null;
          currentEntry.dependencies[i] = StringHashMap.new<Bytes, typeof OfBytes2>(OfBytes2);
          continue;
        }
        if (currentDepType !== null) {
          const spaceIdx = indexOf(trimmed, letters(" "));
          if (spaceIdx !== null) {
            const key = trim(cut(trimmed, 0, spaceIdx), letters(' "'));
            const value = trim(cut(trimmed, spaceIdx + 1), letters(' "'));
            if (currentEntry.dependencies[currentDepType] === null)
              currentEntry.dependencies[currentDepType] = StringHashMap.default2<Bytes, typeof OfBytes2>(OfBytes2);
            const map = currentEntry.dependencies[currentDepType]!;
            map.put<typeof OfBytes2>(key, value);
          }
          continue;
        }
        const spaceIdx = indexOf(trimmed, letters(" "));
        if (spaceIdx !== null) {
          const key = trim(cut(trimmed, 0, spaceIdx), letters(" "));
          const version = trim(cut(trimmed, spaceIdx + 1), letters(' "'));
          if (isText(key, "version")) {
            currentEntry.version = version;
            if (startsWithText(version, "workspace:") || isText(version, "*")) {
              currentEntry.workspace = true;
            } else if (startsWithText(version, "file:") || startsWithText(version, "./") || startsWithText(version, "../")) {
              currentEntry.file = Entry.filePathFromSpec(version);
            } else if (Entry.isGitDependency(version)) {
              currentEntry.setGitSource(version);
            } else if (startsWithText(version, "npm:")) {
              currentEntry.version = Entry.parseNpmAlias(version)[1];
            } else if (Entry.isRemoteTarball(version)) {
              currentEntry.resolved = { kind: CowKind.Borrowed, value: version } as Cow<Bytes, Pinned<Buf>> | null;
            }
          } else if (isText(key, "resolved")) {
            currentEntry.resolved = { kind: CowKind.Borrowed, value: version } as Cow<Bytes, Pinned<Buf>> | null;
            if (Entry.isGitDependency(version)) currentEntry.setGitSource(version);
          } else if (isText(key, "integrity")) {
            currentEntry.integrity = version;
          } else if ((isText(key, "os") || isText(key, "cpu")) && startsWithText(version, "[") && endsWithText(version, "]")) {
            const iterator = split(cut(version, 1, version.length - 1), letters(","));
            for (let item = iterator.iteratorNext(); item !== null; item = iterator.iteratorNext()) {
              const rest = trim(item, letters(' "'));
              if (isText(key, "os")) currentEntry.os.withApply(rest, operatingSystemLookupName);
              else currentEntry.cpu.withApply(rest, architectureLookupName);
            }
          }
        }
      }
    }
    const entry = currentEntry;
    currentEntry = null;
    if (entry !== null) {
      const result = this.consolidateAndAppendEntry(entry);
      if (result instanceof ThrownInstallErrorError) return result;
    }
    return true;
  }

  consolidateAndAppendEntry(this: Pinned<YarnLock>, newEntry: Pinned<Entry>): true | ThrownInstallErrorError {
    if (newEntry.specs.length === 0) return true;
    // Every `link:` entry has version 0.0.0, so the key needs the path to tell them apart.
    const link = newEntry.link ?? NOTHING;
    // A name and a version only identify a package when it comes from a registry.
    let file: Bytes;
    let resolved: Bytes;
    let commit: Bytes;
    if (newEntry.isRegistryEntry()) {
      const bytes: [Bytes, Bytes, Bytes] = [NOTHING, NOTHING, NOTHING];
      file = bytes[0];
      resolved = bytes[1];
      commit = bytes[2];
    } else {
      const newEntryFile = newEntry.file;
      const cow = newEntry.resolved;
      file = newEntryFile ?? NOTHING;
      resolved = cow !== null ? cowDeref_U8s(cow) : NOTHING;
      commit = newEntry.commit ?? NOTHING;
    }
    const key = pinned(
      concat(
        newEntry.dedupeName(),
        letters("\n"),
        newEntry.version,
        letters("\n"),
        link,
        letters("\n"),
        file,
        letters("\n"),
        resolved,
        letters("\n"),
        commit,
      ),
    );
    const value = this.entries.length;
    const hash = this.entryByNameVersion.hashKey(key.bytes());
    const fromKeyHashedNocheck = this.entryByNameVersion.inner.rawEntryMut().fromKeyHashedNocheck(hash, key.bytes());
    let x: Aim<usize>;
    if (fromKeyHashedNocheck.kind === RawEntryMutKind.Occupied) {
      const e = fromKeyHashedNocheck.value;
      const at = e.at;
      x = oneOf(e.map.values.room, at);
    } else {
      const e = fromKeyHashedNocheck.value;
      const at = e.map.add(hash, ownedKey(key.bytes()), value);
      x = oneOf(e.map.values.room, at);
    }
    const index = aimed<usize>(x);
    if (index < this.entries.length) {
      const existingEntry = this.entries.room[index];
      existingEntry.specs.add(newEntry.specs.all());
    } else {
      this.entries.push(newEntry);
    }
    return true;
  }
}

class Entry implements Value {
  constructor(
    readonly specs: Inline<Pinned<Vec<Bytes>>>,
    /** The name of the package that the entry resolves to. See `packageNameOf`. */
    readonly name: Bytes,
    public version: Bytes,
    public resolved: Cow<Bytes, Pinned<Buf>> | null,
    public integrity: Bytes | null,
    /** In `DEPENDENCY_SECTIONS` order. */
    readonly dependencies: Inline<Lasting<(Pinned<StringHashMap<Bytes, Vec<Bytes>, typeof OfBytes2>> | null)[]>, 4>,
    public commit: Bytes | null,
    public workspace: boolean,
    public file: Bytes | null,
    /**
     * The directory that a `link:` spec points to. yarn writes it relative to yarn.lock, even when
     * the dependency is declared in a workspace.
     */
    public link: Bytes | null,
    readonly os: Inline<Pinned<Negatable<OperatingSystem>>>,
    readonly cpu: Inline<Pinned<Negatable<Architecture>>>,
    public gitRepoName: Bytes | null,
  ) {}

  /** The alias spec may follow plain specs of the same package on yarn's shared key line. */
  static packageNameOf(specs: Lasting<Bytes[]>): Bytes {
    const first = specs.length > 0 ? Entry.getNameFromSpec(specs[0]) : NOTHING;
    let found: Bytes | null = null;
    for (const spec of specs) {
      const npmAliasTarget = Entry.npmAliasTarget(spec);
      if (npmAliasTarget !== null) {
        found = npmAliasTarget;
        break;
      }
    }
    return found ?? first;
  }

  /**
   * Returns `<name>` for `alias@npm:<name>@<range>`, and `null` for every other kind of
   * specifier.
   */
  static npmAliasTarget(spec: Bytes): Bytes | null {
    const aliasEnd = indexOf(spec, letters("@npm:"));
    if (aliasEnd === null) return null;
    const range = withoutNpmProtocol(cut(spec, aliasEnd + 1));
    const rest = stripPrefix(range, "npm:");
    if (rest === null) return null;
    const name = Entry.parseNpmAlias(rest)[0];
    return name.length !== 0 ? name : null;
  }

  hasDirectUrlSpec(this: Pinned<Entry>): boolean {
    "use inline";
    return this.specs.all().some(x => indexOf(x, letters("@https://")) !== null || indexOf(x, letters("@http://")) !== null);
  }

  /**
   * The identity that consolidation and the package-id pass both use. Git entries are identified
   * by repository.
   */
  dedupeName(this: Pinned<Entry>): Bytes {
    const repoName = this.gitRepoName;
    if (repoName !== null && !this.hasDirectUrlSpec()) return repoName;
    return this.name;
  }

  static getNameFromSpec(spec: Bytes): Bytes {
    const unquoted = spec[0] === ch('"') && spec[spec.length - 1] === ch('"') ? cut(spec, 1, spec.length - 1) : spec;
    if (unquoted[0] === ch("@")) {
      const secondAt = indexOf(cut(unquoted, 1), letters("@"));
      if (secondAt !== null) {
        const endIdx = secondAt + 1;
        return cut(unquoted, 0, endIdx);
      }
      return unquoted;
    }
    const npmIdx = indexOf(unquoted, letters("@npm:"));
    if (npmIdx !== null) return cut(unquoted, 0, npmIdx);
    const urlIdx = indexOf(unquoted, letters("@https://"));
    if (urlIdx !== null) return cut(unquoted, 0, urlIdx);
    const gitIdx = indexOf(unquoted, letters("@git+"));
    if (gitIdx !== null) return cut(unquoted, 0, gitIdx);
    const ghIdx = indexOf(unquoted, letters("@github:"));
    if (ghIdx !== null) return cut(unquoted, 0, ghIdx);
    const fileIdx = indexOf(unquoted, letters("@file:"));
    if (fileIdx !== null) return cut(unquoted, 0, fileIdx);
    const idx = indexOf(unquoted, letters("@"));
    if (idx !== null) return cut(unquoted, 0, idx);
    return unquoted;
  }

  static isGitDependency(version: Bytes): boolean {
    "use inline";
    // An archive download's `#` is yarn's tarball hash, not a commit.
    const githubPath = stripPrefix(version, "https://github.com/");
    if (githubPath !== null) return !isGithubTarballPath(Entry.urlWithoutHash(githubPath));
    return startsWithText(version, "git+") || startsWithText(version, "git://") || startsWithText(version, "github:");
  }

  /** Did a spec (a semver range, a dist-tag, or an `npm:` alias of one) ask a registry for it? */
  isRegistryEntry(this: Pinned<Entry>): boolean {
    return this.specs.all().some(x => {
      const name = Entry.getNameFromSpec(x);
      const from = name.length + 1;
      const range = from <= x.length ? cut(x, from) : NOTHING;
      const alias = stripPrefix(range, "npm:");
      return dependencyVersionTagIsNpm(dependencyVersionTagInfer(alias !== null ? Entry.parseNpmAlias(alias)[1] : range));
    });
  }

  static isRemoteTarball(version: Bytes): boolean {
    "use inline";
    return startsWithText(version, "https://") && endsWithText(version, ".tgz");
  }

  /** yarn v1 writes tarball `resolved` fields as `<url>#<sha1 of the tarball>`. */
  static urlWithoutHash(resolved: Bytes): Bytes {
    const parts = splitOnceChar(resolved, ch("#"));
    return parts !== null ? parts[0] : resolved;
  }

  /** The `integrity` line or, without one, the sha1 after the `#` in a tarball's `resolved`. */
  tarballIntegrity(this: Pinned<Entry>): Integrity {
    const buf = this.integrity;
    const integrity = buf !== null ? pinned(parse(buf)) : pinned(Integrity.default());
    // In a git entry, the `#` in `resolved` is followed by a commit, not by the tarball's sha1.
    if (tagIsSupported(integrity.tag) || this.commit !== null) return integrity.copy();
    const cow = this.resolved;
    const resolved = cow !== null ? cowDeref_U8s(cow) : NOTHING;
    const parts = splitOnceChar(resolved, ch("#"));
    if (parts !== null) {
      const sha1 = parts[1];
      if (sha1.length === 40) {
        const x = pinned(integrity.copy());
        const shaSum = Integrity.parseShaSum(sha1);
        const result = shaSum instanceof ThrownInstallErrorError ? x : shaSum;
        return result.moved();
      }
    }
    return integrity.copy();
  }

  static filePathFromSpec(spec: Bytes): Bytes {
    const written = stripPrefix(spec, "file:") ?? spec;
    const converted = fromPortable(written);
    // A tarball is stored as package.json spells it.
    let path: Bytes = isTarball(written) ? written : cowDeref_U8s(converted);
    for (;;) {
      const rest = stripPrefix(path, "./");
      if (rest === null) break;
      path = rest;
    }
    return kept(withoutTrailingSep(path));
  }

  /** `https://registry.npmjs.org/@scope/name/-/name-1.0.0.tgz` -> `@scope/name` */
  static getPackageNameFromDefaultRegistryUrl(url: Bytes): Bytes | null {
    const hostAndPath = stripPrefix(url, "https://") ?? stripPrefix(url, "http://");
    if (hostAndPath === null) return null;
    const path = stripPrefix(hostAndPath, "registry.npmjs.org/") ?? stripPrefix(hostAndPath, "registry.yarnpkg.com/");
    if (path === null) return null;
    // `-` is a valid package name, so the first "/-/" can be inside `@scope/-`.
    let scopeLen: usize;
    if (startsWithText(path, "@")) {
      const scopeEnd = indexOfCharUsize(path, ch("/"));
      if (scopeEnd === null) return null;
      if (scopeEnd === 1) return null;
      scopeLen = scopeEnd + 1;
    } else {
      scopeLen = 0;
    }
    const index = indexOfCharUsize(cut(path, scopeLen), ch("/"));
    if (index === null) return null;
    const nameLen = scopeLen + index;
    const name = cut(path, 0, nameLen);
    const rest = cut(path, nameLen);
    return startsWithText(rest, "/-/") && isSafeInstallFolderName(name) ? name : null;
  }

  /** A `github:` shorthand resolves to its `https://github.com/` URL. */
  setGitSource(this: Pinned<Entry>, version: Bytes): void {
    const url = stripPrefix(version, "git+") ?? version;
    const parts = splitOnceChar(url, ch("#"));
    this.commit = parts !== null ? parts[1] : null;
    const url2 = Entry.urlWithoutHash(url);
    const githubPath = stripPrefix(version, "github:");
    if (githubPath !== null) {
      const path = Entry.urlWithoutHash(githubPath);
      const parts = splitOnceChar(path, ch("/"));
      if (parts !== null) {
        const repo = parts[1];
        this.gitRepoName = kept(repo);
      }
      this.resolved = { kind: CowKind.Owned, value: pinned(concat(letters("https://github.com/"), path)) } as Cow<
        Bytes,
        Pinned<Buf>
      > | null;
      return;
    }
    if (indexOf(url2, letters("github.com")) !== null) {
      const idx = indexOf(url2, letters("github.com/"));
      const remaining = idx !== null ? cut(url2, idx + 11) : url2;
      const parts = splitOnceChar(remaining, ch("/"));
      if (parts !== null) {
        const repo = parts[1];
        this.gitRepoName = kept(stripSuffix(repo, ".git") ?? repo);
      }
    }
    this.resolved = { kind: CowKind.Borrowed, value: url2 } as Cow<Bytes, Pinned<Buf>> | null;
  }

  /**
   * Splits `npm:<name>@<range>` into (name, range). The `@` of a scoped `<name>` isn't the
   * separator.
   */
  static parseNpmAlias(version: Bytes): [Bytes, Bytes] {
    const target = stripPrefix(version, "npm:") ?? version;
    const scopeLen = bitOf(startsWithText(target, "@"));
    const atIdx = indexOfCharUsize(cut(target, scopeLen), ch("@"));
    if (atIdx === null) return [target, letters("*")];
    const at = scopeLen + atIdx;
    const name = cut(target, 0, at);
    const range = cut(target, at);
    const range2 = cut(range, 1);
    return [name, range2.length === 0 ? letters("*") : range2];
  }
}

/** Parses `<workspace_path>/package.json` (the root's for `null`) the way `bun install` does. */
function appendPackageJson(
  this_: Lockfile,
  manager: PackageManager,
  log: Log,
  workspacePath: SemverStringString | null,
): Pinned<Package<u64>> | ThrownInstallErrorError {
  const path = pinned(GenericPath.fromTopLevelDir());
  if (workspacePath !== null) path.push(stringSlice(workspacePath, this_.buffers.stringBytes.bytes()));
  path.push(letters("package.json"));
  const cache = manager.workspacePackageJsonCache;
  const entry = cache.getWithPath(log, path.asSlice(), GetJSONOptions.default());
  let source: Pinned<Source>;
  let json: Expr;
  switch (entry.kind) {
    case GetResultKind.Entry: {
      const entry2 = entry.value;
      // Cloned because parsing the root's `workspaces` grows the cache holding this entry.
      source = entry2.source.clone();
      json = entry2.root;
      break;
    }
    case GetResultKind.ReadErr: {
      const err = entry.value;
      const path2 = path.asSlice();
      const loc = LOC_EMPTY;
      log.addErrorFmt<Pinned<Source> | null>(
        null,
        loc,
        `Could not read "${asUtf8(path2)}": ${formatted(f => describedFmt(errorName(err), f))}`,
      );
      return new ThrownInstallErrorError(err);
    }
    case GetResultKind.ParseErr:
      // The parse diagnostics are already in `log`.
      return new ThrownInstallErrorError({ kind: ErrorKind.InvalidPackageJSON });
  }
  const package_ = pinned(Package.default());
  const features = workspacePath !== null ? FEATURES_WORKSPACE : Features.main();
  const result = package_.parseWithJson(this_, manager, log, source, json, new UnitAsResolverContext(true), features);
  if (result instanceof ThrownInstallErrorError) return result;
  if (workspacePath !== null) package_.resolution.become(ResolutionType.init({ kind: TaggedValueKind.Workspace, value: workspacePath }));
  return this_.appendPackage(package_);
}

/**
 * Only the exact `name@range` key binds. An entry that merely satisfies the range is a different
 * resolution.
 */
function bindImporterDependency(
  this_: Lockfile,
  dep: Pinned<Dependency>,
  specToPackageId: Pinned<StringHashMap<u32, Vec<u32>, typeof OfBytes3>>,
  workspaceIdByPath: Pinned<StringHashMap<u32, Vec<u32>, typeof OfBytes3>>,
  spec: Pinned<Buf>,
): u32 | null {
  const stringBytes = this_.buffers.stringBytes.bytes();
  const x = dep.version.value;
  if (x.kind === DependencyVersionValueKind.Workspace) {
    const workspace = x.value;
    const path = stringSlice(workspace, stringBytes);
    return workspaceIdByPath.inner.get(path);
  }
  // Yarn never locked these peers, so bind them the way loading a bun.lock does.
  if (behaviorIsPeer(dep.behavior)) {
    // Bound by the hoister, as after a fresh resolve.
    if (behaviorIsOptionalPeer(dep.behavior)) return INVALID_PACKAGE_ID;
    // Overrides aren't consulted, because Yarn already applied them to the entries that the
    // candidates come from.
    const range = this_.catalogs.resolveRange(stringBytes, dep);
    const nameHash = peerCandidateNameHash(dep, range, stringBytes);
    const resolutions = multiArrayListItemsResolution(this_.packages);
    const index = this_.packageIndex;
    // Nothing satisfies it, so use the highest version there is, like the peer pass of a fresh
    // install.
    const peerDepByRange = resolvePeerDepByRange(range, nameHash, index, resolutions, stringBytes, given => true);
    if (peerDepByRange !== null) return peerDepByRange;
    const f = (): u32 | null => {
      const packageIndexEntry = index.get(nameHash, identityContextCtxHash_U64, identityContextCtxEql_U64);
      if (packageIndexEntry === null) return null;
      const all = entryAsSlice(packageIndexEntry);
      return all.length > 0 ? all[0] : null;
    };
    return f();
  }
  // yarn.lock spells a `file:` or `link:` path relative to yarn.lock. The parsed path matches
  // that; the literal in a workspace's package.json is relative to the workspace.
  let protocol: Bytes;
  const depX = dep.version.value;
  let range: [u64];
  if (depX.kind === DependencyVersionValueKind.Folder) {
    const folder = depX.value;
    protocol = letters("file:");
    range = folder;
  } else if (depX.kind === DependencyVersionValueKind.Symlink) {
    const symlink = depX.value;
    protocol = letters("link:");
    range = symlink;
  } else {
    protocol = NOTHING;
    range = dep.version.literal;
  }
  spec.length = 0;
  spec.add(stringSlice(dep.name, stringBytes));
  spec.push(ch("@"));
  spec.add(protocol);
  spec.add(stringSlice(range, stringBytes));
  return specToPackageId.inner.get(spec.bytes());
}

/** Packages `0..importerCount` (root, then workspaces) own every row in the buffers so far. Returns those without an entry. */
function bindImporterDependencies(
  this_: Lockfile,
  importerCount: usize,
  specToPackageId: Pinned<StringHashMap<u32, Vec<u32>, typeof OfBytes3>>,
  workspaceIdByPath: Pinned<StringHashMap<u32, Vec<u32>, typeof OfBytes3>>,
  frozen: boolean,
): Vec<Pinned<Dependency>> {
  let declared = vecOf(this_.buffers.dependencies.taken().all()).all();
  this_.buffers.resolutions.length = 0;
  const spec = pinned(new Buf());
  const unlocked = pinned(new Vec<Pinned<Dependency>>());
  let consumed: u32 = 0;
  for (let packageId = 0; packageId < importerCount; packageId++) {
    const declaredSlice = multiArrayListItemsDependencies(this_.packages)[packageId];
    consumed = (consumed + declaredSlice.len) >>> 0;
    const off = this_.buffers.dependencies.length;
    const most = declaredSlice.len;
    let count = 0;
    while (count < most) {
      const left = declared;
      if (left.length === 0) break;
      declared = subarray(left, 1);
      const dep = left[0];
      count++;
      const bound = bindImporterDependency(this_, dep, specToPackageId, workspaceIdByPath, spec);
      // yarn.lock never lists the project's own peer dependencies, so a frozen install leaves
      // this one unresolved.
      const unbound = frozen && behaviorIsPeer(dep.behavior) ? INVALID_PACKAGE_ID : null;
      const resolution = bound ?? unbound;
      if (resolution === null) {
        // `bun install` resolves it, like a dependency added after yarn.lock was written.
        unlocked.push(dep);
        continue;
      }
      this_.buffers.dependencies.push(dep);
      this_.buffers.resolutions.push(resolution);
    }
    const len = (this_.buffers.dependencies.length - off) >>> 0;
    const next = ExternalSlice.new<Pinned<Dependency>>(off, len);
    multiArrayListItemsDependenciesMut(this_.packages)[packageId] = next;
    const next2 = ExternalSlice.new<u32>(off, len);
    multiArrayListItemsResolutionsMut(this_.packages)[packageId] = next2;
  }
  return unlocked.moved();
}

export function migrateYarnLockfile(this_: Lockfile, manager: PackageManager, log: Log, data: Bytes): LoadResult | ThrownInstallErrorError {
  // Yarn reads a file as v1 only when the marker is in the comment lines at its top.
  const isBerry = contains(data, letters("\n__metadata:")) || startsWithText(data, "__metadata:");
  const at = indexOf(data, letters("# yarn lockfile v1"));
  let hasV1Marker: boolean;
  if (at !== null && isBerry) {
    const iterator = split(cut(data, 0, at), letters("\n"));
    let found: boolean = true;
    for (let line = iterator.iteratorNext(); line !== null; line = iterator.iteratorNext()) {
      if (!(line.length === 0 || startsWithText(line, "#") || isText(line, "\r"))) {
        found = false;
        break;
      }
    }
    hasV1Marker = found;
  } else if (at !== null) {
    hasV1Marker = true;
  } else {
    hasV1Marker = false;
  }
  if (!hasV1Marker) {
    if (isBerry) {
      const result = migrateYarnBerryLockfile(this_, manager, log, data);
      if (result instanceof ThrownInstallErrorError) return result;
      return result;
    }
    return new ThrownInstallErrorError({ kind: ErrorKind.UnsupportedYarnLockfileVersion });
  }
  const yarnLock = pinned(YarnLock.default());
  const result = yarnLock.parse(data);
  if (result instanceof ThrownInstallErrorError) return result;
  initEmpty(this_);
  yarnMigrationInc(1);
  const root = appendPackageJson(this_, manager, log, null);
  if (root instanceof ThrownInstallErrorError) return root;
  const workspaceIdByPath = pinned(StringHashMap.new<u32, typeof OfBytes3>(OfBytes3));
  const from = root.dependencies.off;
  const end = root.dependencies.end();
  for (let depId = from; depId < end; depId++) {
    const dep = this_.buffers.dependencies.room[depId];
    if (!behaviorIsWorkspace(dep.behavior)) continue;
    const x = dep.version.value;
    if (x.kind !== DependencyVersionValueKind.Workspace) continue;
    const workspacePath = x.value;
    const workspace = appendPackageJson(this_, manager, log, workspacePath);
    if (workspace instanceof ThrownInstallErrorError) return workspace;
    workspaceIdByPath.put<typeof OfBytes3>(stringSlice(workspacePath, this_.buffers.stringBytes.bytes()), workspace.meta.id);
  }
  const importerCount = this_.packages.len;
  const yarnEntryToPackageId = pinned(vecOf<u32>(filled<u32>(yarnLock.entries.length, INVALID_PACKAGE_ID)));
  // An entry whose resolution cannot be built keeps `INVALID_PACKAGE_ID`. Its specs are then
  // treated as if yarn.lock had no entry for them.
  const verbose = logLevelIsVerbose(manager.options.logLevel);
  const all = yarnLock.entries.all();
  const yarnEntryToPackageIdAll = yarnEntryToPackageId.all();
  const count = Math.min(all.length, yarnEntryToPackageIdAll.length);
  for (let i = 0; i < count; i++) {
    const entry = all[i];
    const isDirectUrlDep = entry.hasDirectUrlSpec();
    const baseName = entry.name;
    const cow = entry.resolved;
    const resolvedUrl = cow !== null ? Entry.urlWithoutHash(cowDeref_U8s(cow)) : null;
    const repoName = entry.gitRepoName;
    const commit = entry.commit;
    let nameToUse: Bytes;
    if (commit !== null && repoName !== null) {
      nameToUse = repoName;
    } else {
      const bytes = resolvedUrl !== null && isDirectUrlDep ? Entry.getPackageNameFromDefaultRegistryUrl(resolvedUrl) : null;
      nameToUse = bytes ?? baseName;
    }
    const nameHash = stringHash(nameToUse);
    const pkgName = new SemverStringBuf(this_.buffers.stringBytes, this_.stringPool).appendWithHash(nameToUse, nameHash);
    let resolution: Pinned<ResolutionType<u64>>;
    if (entry.workspace) {
      resolution = ResolutionType.init({
        kind: TaggedValueKind.Workspace,
        value: new SemverStringBuf(this_.buffers.stringBytes, this_.stringPool).append(baseName),
      });
    } else {
      const file = entry.file;
      if (file !== null) {
        if (isTarball(file)) {
          resolution = ResolutionType.init({
            kind: TaggedValueKind.LocalTarball,
            value: new SemverStringBuf(this_.buffers.stringBytes, this_.stringPool).append(file),
          });
        } else {
          resolution = ResolutionType.init({
            kind: TaggedValueKind.Folder,
            value: new SemverStringBuf(this_.buffers.stringBytes, this_.stringPool).append(file),
          });
        }
      } else {
        const link = entry.link;
        if (link !== null) {
          resolution = ResolutionType.init({
            kind: TaggedValueKind.Symlink,
            value: new SemverStringBuf(this_.buffers.stringBytes, this_.stringPool).append(link),
          });
        } else {
          const commit = entry.commit;
          if (commit !== null) {
            const cow = entry.resolved;
            if (cow === null) {
              resolution = ResolutionType.default();
            } else {
              const resolved = cowDeref_U8s(cow);
              let ownerStr = NOTHING;
              let repoStr = resolved;
              const idx = indexOf(resolved, letters("github.com/"));
              if (idx !== null) {
                const afterGithub = cut(resolved, idx + 11);
                const parts = splitOnceChar(afterGithub, ch("/"));
                if (parts !== null) {
                  const [owner, repo] = parts;
                  ownerStr = owner;
                  repoStr = stripSuffix(repo, ".git") ?? repo;
                }
              }
              const isGithub = ownerStr.length !== 0 && repoStr.length !== 0;
              const committish = isGithub ? cut(commit, 0, Math.min(7, commit.length)) : commit;
              const packageName = entry.gitRepoName ?? repoStr;
              const owner = new SemverStringBuf(this_.buffers.stringBytes, this_.stringPool).append(ownerStr);
              const repo = new SemverStringBuf(this_.buffers.stringBytes, this_.stringPool).append(repoStr);
              const append = new SemverStringBuf(this_.buffers.stringBytes, this_.stringPool).append(committish);
              const room = pinned(new SemverStringBuf(this_.buffers.stringBytes, this_.stringPool));
              let repository: Repository = new Repository(
                owner,
                repo,
                /* committish */ append,
                /* resolved */ [0n],
                room.append(packageName),
              );
              // `resolved` names the cache folder, and is the commit that a git checkout uses.
              let value: (a: Repository) => TaggedValue;
              if (isGithub) {
                const tag = githubTarballTag(ownerStr, repoStr, commit);
                if (tag !== null) {
                  const next = new SemverStringBuf(this_.buffers.stringBytes, this_.stringPool).append(tag.bytes());
                  repository = repository.withResolved(next);
                }
                value = (a: Repository): TaggedValue => {
                  return { kind: TaggedValueKind.Github, value: a };
                };
              } else {
                repository = repository.withResolved(repository.committish);
                value = (a: Repository): TaggedValue => {
                  return { kind: TaggedValueKind.Git, value: a };
                };
              }
              resolution = ResolutionType.init(value(repository));
            }
          } else {
            // yarn locks a spec like `owner/repo` to the host's tarball URL for the commit.
            const isRegistryEntry = entry.isRegistryEntry();
            if (resolvedUrl !== null && (isDirectUrlDep || !isRegistryEntry)) {
              resolution = ResolutionType.init({
                kind: TaggedValueKind.RemoteTarball,
                value: new SemverStringBuf(this_.buffers.stringBytes, this_.stringPool).append(resolvedUrl),
              });
            } else if (resolvedUrl === null && !isRegistryEntry) {
              resolution = ResolutionType.default();
            } else {
              const version = new SemverStringBuf(this_.buffers.stringBytes, this_.stringPool).append(entry.version);
              const parse2 = pinned(versionTypeParse(stringSliced(version, this_.buffers.stringBytes.bytes())));
              if (!parse2.valid) {
                // An off-registry tarball (codeload and the like) installs from its URL.
                if (
                  resolvedUrl !== null &&
                  Entry.isRemoteTarball(resolvedUrl) &&
                  Entry.getPackageNameFromDefaultRegistryUrl(resolvedUrl) === null &&
                  !startsWith(resolvedUrl, withoutTrailingSlash(manager.options.scope.url.href))
                ) {
                  resolution = ResolutionType.init({
                    kind: TaggedValueKind.RemoteTarball,
                    value: new SemverStringBuf(this_.buffers.stringBytes, this_.stringPool).append(resolvedUrl),
                  });
                } else {
                  resolution = ResolutionType.default();
                }
              } else {
                // The bare URL that a fresh install records. Empty means the configured registry.
                const url: SemverStringString =
                  resolvedUrl !== null &&
                  !(
                    startsWithText(resolvedUrl, "https://registry.yarnpkg.com/") ||
                    startsWithText(resolvedUrl, "https://registry.npmjs.org/")
                  )
                    ? new SemverStringBuf(this_.buffers.stringBytes, this_.stringPool).append(resolvedUrl)
                    : [0n];
                resolution = ResolutionType.init({
                  kind: TaggedValueKind.Npm,
                  value: new VersionedURLType<u64>(url, parse2.version.min()),
                });
              }
            }
          }
        }
      }
    }
    if (resolution.tag === TAG_Uninitialized) {
      if (verbose) {
        let reason: Cow<string, string>;
        if (entry.version.length === 0) {
          reason = { kind: CowKind.Borrowed, value: 'missing "version" field' };
        } else if (!pinned(versionTypeParseUtf8(entry.version)).valid) {
          reason = {
            kind: CowKind.Owned,
            value: `invalid version "${formatted(f => escapeControlCharsFmt_BStr(entry.version, f))}"`,
          };
        } else {
          reason = { kind: CowKind.Borrowed, value: 'missing "resolved" field' };
        }
        const specs = pinned(join(", ", entry.specs));
        const p = forTerminal(specs.bytes());
        const formatter = new Formatter();
        escapeControlCharsFmt_RedactedBStr(p, formatter);
        const formatter2 = new Formatter();
        formatter2.pad(cowDeref2(reason));
        printTintedTo(
          Destination.Stderr,
          c => `${c.yellow}warn${c.r}${c.d}:${c.r} skipping "${formatter.text}" from yarn.lock: ${formatter2.text}\n`,
        );
        flush();
      }
      continue;
    }
    const appendedId = this_.packages.len;
    yarnEntryToPackageIdAll[i] = appendedId;
    const x = pinned(resolution.copy());
    const default2 = ExternalSlice.default2<Pinned<Dependency>>();
    const default22 = ExternalSlice.default2<u32>();
    const arch = entry.cpu.combine<4094>(architectureALLVALUE, architectureALL);
    const os = entry.os.combine<510>(operatingSystemALLVALUE, operatingSystemALL);
    const manDir: SemverStringString = [0n];
    const integrity = pinned(entry.tarballIntegrity());
    const package_ = pinned(
      new Package<u64>(
        pkgName,
        nameHash,
        /* resolution */ x.moved(),
        /* dependencies */ default2,
        /* resolutions */ default22,
        new Meta(Origin.Npm, arch, os, LIBC_NONE, appendedId, manDir, integrity.moved(), HasInstallScript.False),
        Bin.init(),
        Scripts.default(),
      ),
    );
    // yarn.lock does not record bins. For a `file:` folder or a `link:`, they are read from the
    // package.json on disk.
    if (resolution.tag === TAG_Folder || resolution.tag === TAG_Symlink) {
      const file = entry.file;
      const link = entry.link;
      const folder = file ?? link ?? null;
      if (folder !== null) {
        const path = joinTopLevelDir([folder, letters("package.json")]);
        if (path !== null) {
          const json = manager.workspacePackageJsonCache.getWithPath(log, path.asSlice(), GetJSONOptions.default());
          if (json.kind === GetResultKind.Entry) {
            const json2 = json.value;
            const manifest = json2.root;
            parseManifestBin(this_, package_, manifest);
          }
        }
      }
    }
    this_.packages.name.push(package_.name);
    this_.packages.nameHash.push(package_.nameHash);
    this_.packages.resolution.push(package_.resolution.copy());
    this_.packages.dependencies.push(package_.dependencies);
    this_.packages.resolutions.push(package_.resolutions);
    this_.packages.meta.push(package_.meta.copy());
    this_.packages.bin.push(package_.bin);
    this_.packages.scripts.push(package_.scripts);
    this_.packages.len++;
    this_.getOrPutId(appendedId, nameHash);
  }
  const specToPackageId = pinned(StringHashMap.new<u32, typeof OfBytes3>(OfBytes3));
  const entrys = yarnLock.entries.all();
  const all2 = yarnEntryToPackageId.all();
  const count2 = Math.min(entrys.length, all2.length);
  for (let i = 0; i < count2; i++) {
    const entry = entrys[i];
    const packageId = all2[i];
    if (packageId === INVALID_PACKAGE_ID) continue;
    for (const spec of entry.specs.all()) specToPackageId.put<typeof OfBytes3>(spec, packageId);
    // yarn.lock spells the path as package.json does, with or without `./`.
    // `bindImporterDependency` looks it up in normalized form, so that form is added too.
    const file = entry.file;
    if (file !== null) {
      const file2 = file;
      specToPackageId.put<typeof OfBytes3>(concat(entry.name, letters("@file:"), file2).bytes(), packageId);
    } else {
      const link = entry.link;
      if (link !== null) specToPackageId.put<typeof OfBytes3>(concat(entry.name, letters("@link:"), link).bytes(), packageId);
    }
  }
  const unlocked = pinned(
    bindImporterDependencies(this_, importerCount, specToPackageId, workspaceIdByPath, enableFrozenLockfile(manager.options.enable)),
  );
  const key = pinned(new Buf());
  const yarnLockEntrys = yarnLock.entries.all();
  for (let yarnIdx = 0; yarnIdx < yarnLockEntrys.length; yarnIdx++) {
    const entry = yarnLockEntrys[yarnIdx];
    const packageId = yarnEntryToPackageId.room[yarnIdx];
    if (packageId === INVALID_PACKAGE_ID) continue;
    const depsOff = this_.buffers.dependencies.length;
    const dependencies = entry.dependencies;
    const bytess: Lasting<[Bytes, u8][]> = [DEPENDENCY_SECTIONS[0], DEPENDENCY_SECTIONS[1], DEPENDENCY_SECTIONS[2], DEPENDENCY_SECTIONS[3]];
    for (let i = 0; i < 4; i++) {
      const item = bytess[i];
      const deps = dependencies[i];
      const behavior = item[1];
      if (deps === null) continue;
      const iterator = pinned(deps.inner.iter());
      for (let next = iterator.next(); next !== null; next = iterator.next()) {
        const [depNameKey, depVersionRef] = next;
        const nameHash = stringHash(depNameKey);
        const depNameString = new SemverStringBuf(this_.buffers.stringBytes, this_.stringPool).appendWithHash(depNameKey, nameHash);
        const depVersionString = new SemverStringBuf(this_.buffers.stringBytes, this_.stringPool).append(depVersionRef);
        const stringBytes = this_.buffers.stringBytes.bytes();
        const slicedString = stringSliced(depVersionString, stringBytes);
        let parsedVersion: DependencyVersion =
          dependencyParse<u64 | null, Log | null>(depNameString, nameHash, slicedString.slice, slicedString, log, null) ??
          DependencyVersion.default();
        parsedVersion = parsedVersion.withLiteral(depVersionString);
        key.length = 0;
        key.add(depNameKey);
        key.push(ch("@"));
        key.add(depVersionRef);
        const locked = specToPackageId.inner.get(key.bytes());
        // When a workspace's version satisfies the range, yarn links the workspace and
        // writes no yarn.lock entry for it.
        let resolution: u32 | null;
        if (locked !== null) {
          resolution = locked;
        } else {
          const f = (): u32 | null => {
            const npm = parsedVersion.tryNpm();
            if (!(npm !== null && !behaviorIsPeer(behavior))) return null;
            const path = linkedWorkspacePath(
              manager.options.linkWorkspacePackages,
              this_.workspacePaths,
              this_.workspaceVersions,
              stringHash(stringSlice(npm.name, stringBytes)),
              npm.version,
              stringBytes,
            );
            if (path === null) return null;
            return workspaceIdByPath.inner.get(stringSlice(path, stringBytes));
          };
          resolution = f();
        }
        this_.buffers.dependencies.push(new Dependency(nameHash, depNameString, parsedVersion, behavior));
        this_.buffers.resolutions.push(resolution ?? INVALID_PACKAGE_ID);
      }
    }
    const depCount = (this_.buffers.dependencies.length - depsOff) >>> 0;
    const next = ExternalSlice.new<Pinned<Dependency>>(depsOff, depCount);
    multiArrayListItemsDependenciesMut(this_.packages)[packageId] = next;
    const next2 = ExternalSlice.new<u32>(depsOff, depCount);
    multiArrayListItemsResolutionsMut(this_.packages)[packageId] = next2;
  }
  warnUnlockedDependencies(this_, manager, "yarn.lock", unlocked.all());
  this_.tagWorkspaceLinks(manager.options.linkWorkspacePackages);
  const result2 = failureOf(() => this_.resolve(log), ThrownSubtreeError);
  if (result2 instanceof ThrownSubtreeError) return new ThrownInstallErrorError({ kind: ErrorKind.LockfileResolveFailed });
  // update_os_cpu
  // fill_integrity
  this_.fetchNecessaryPackageMetadataAfterYarnOrPnpmMigration(manager, true, false, null);
  return { kind: LoadResultKind.Ok, value: new LoadResultOk(Migrated.Yarn, SerializerLoadResult.default(), LockfileFormat.Binary) };
}

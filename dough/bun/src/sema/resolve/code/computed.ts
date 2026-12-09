"use on demand";
"use among threads";
import { Buf, concat, orderOfBytes, stripPrefixBytes } from "../../../../rust/buf.ts";
import {
  type Bytes,
  NOTHING,
  bytesOf,
  cut,
  endsWith,
  endsWithText,
  isSame,
  isText,
  startsWith,
  startsWithText,
} from "../../../../rust/bytes.ts";
import { holdsFor, unreachable } from "../../../../rust/core.ts";
import { orderOfOptions } from "../../../../rust/formatting.ts";
import { ThrownUsize, anyFrom } from "../../../../rust/lists.ts";
import { Vec, pinned, searchBy, vecOf } from "../../../../rust/vec.ts";
import { bitOf, ch, int, letters } from "dough";
import { replaceOwned, withoutTrailingSlash } from "../../../bun-core/index.ts";
import {
  containsChar,
  immutableCountChar,
  immutableLastIndexOfChar,
  indexOfAny,
  indexOfCharUsize,
  lastIndexOf,
  split,
} from "../../../bun-core/string/immutable.ts";
import { OfBuf } from "../../../common/manuals.ts";
import { OF_TEXT_TABLE, REWRITTEN_FILE_EXTENSIONS_TABLE } from "../../../common/tables.ts";
import { maxByKey } from "../../../model/core/cmp.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import { isAbsolute } from "../../../paths/index.ts";
import { sliceIn, sliceIn_U8 } from "../../fold.ts";
import { hostModuleIdCmp } from "../../program/code-graph.ts";
import { type Resolver, ancestors, inside, join, parentDirectory, rootLength } from "../../resolve.ts";
import {
  type CodeFile,
  CodeRequest,
  CodeResolutionKind,
  type ComputedCandidate,
  ComputedCandidateKind,
  type ComputedCodeRequest,
  type ComputedResolution,
  ComputedResolutionKind,
  ComputedSpelling,
  ComputedUnknown,
  ExternalKind,
  ThrownComputedUnknown,
  equalsComputedCandidate,
  resolverCodeHost,
  resolverCodeOptions,
} from "../code.ts";
import { HostResolutionKind } from "../code-host.ts";
import { ConfiguredNameKind, resolverEnclosingCodeConfig } from "./config.ts";
import {
  type CodeManifest,
  type ExportsEntry,
  ExportsEntryKind,
  exportsEntryTargets,
  resolverCodeManifest,
  resolverNearestCodeManifest,
} from "./manifest.ts";
import { isInNodeModules, joinUnrooted, resolverCodeFile, resolverFindNodeModules, resolverResolveCode } from "./search.ts";
import "../../session.ts";
import { sharedSortUnstableBy } from "../../util.ts";

const URL_PREFIXES: [Bytes, Bytes, Bytes, Bytes] = [letters("http://"), letters("https://"), letters("//"), letters("data:")];

const CLASSIFY_PREFIX_TABLE: Lasting<Bytes[]> = [URL_PREFIXES[0], URL_PREFIXES[1], URL_PREFIXES[2], URL_PREFIXES[3]];

const HOST_SCHEMES: [Bytes, Bytes] = [letters("node:"), letters("bun:")];

const CLASSIFY_PREFIX_TABLE_2: Lasting<Bytes[]> = [HOST_SCHEMES[0], HOST_SCHEMES[1]];

const REWRITABLE_EXTENSIONS: [Bytes, Bytes, Bytes, Bytes] = [letters(".js"), letters(".jsx"), letters(".mjs"), letters(".cjs")];

const PLACEHOLDER_SUBPATH: Bytes = bytesOf("_");

const enum PrefixKindTag {
  Empty,
  Path,
  HostScheme,
  Package,
  IncompletePackageName,
  PackageImports,
  Url,
  NeverResolves,
  Unclear,
}
type PrefixKind =
  | { readonly kind: PrefixKindTag.Empty }
  | { readonly kind: PrefixKindTag.Path }
  | { readonly kind: PrefixKindTag.HostScheme }
  | { readonly kind: PrefixKindTag.Package; readonly name: Bytes }
  | { readonly kind: PrefixKindTag.IncompletePackageName }
  | { readonly kind: PrefixKindTag.PackageImports }
  | { readonly kind: PrefixKindTag.Url }
  | { readonly kind: PrefixKindTag.NeverResolves }
  | { readonly kind: PrefixKindTag.Unclear };

const enum SpecifierForm {
  Path,
  ExportedSubpath,
}

const enum WalkStepKind {
  Enter,
  Leave,
}
type WalkStep =
  | { readonly kind: WalkStepKind.Enter; readonly directory: Pinned<Buf>; readonly relative: Pinned<Buf> }
  | { readonly kind: WalkStepKind.Leave };

const enum WalkedEntryKind {
  File,
  Directory,
}
type WalkedEntry =
  | { readonly kind: WalkedEntryKind.File; readonly value: Pinned<Buf> }
  | { readonly kind: WalkedEntryKind.Directory; readonly value: Pinned<Buf> };

class CandidateSearch implements Value {
  constructor(
    readonly resolver: Pinned<Resolver>,
    readonly request: Inline<Pinned<ComputedCodeRequest>>,
    readonly directory: Bytes,
    readonly extensions: Inline<Pinned<Vec<Pinned<Buf>>>>,
    public staysOutOfOtherPackages: boolean,
    public leavesInstalledPackagesOnDisk: boolean,
    public startNamesNothing: boolean,
    public isWholeAlternative: boolean,
    readonly tried: Inline<Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>>,
    readonly runtimeModules: Inline<Pinned<Vec<ComputedCandidate>>>,
    readonly candidates: Inline<Pinned<Vec<ComputedCandidate>>>,
    readonly spellings: Inline<Pinned<Vec<[Pinned<Buf>, ComputedCandidate]>>>,
  ) {}

  static new(resolver: Pinned<Resolver>, request: Pinned<ComputedCodeRequest>): CandidateSearch {
    const options = resolverCodeOptions(resolver);
    const directory = startsWithText(request.directory, "/") ? request.directory : options.workingDirectory.bytes();
    const orders = options.extensionOrders;
    const extensions = orders.forKind(request.kind, false);
    const all = orders.forKind(request.kind, true);
    const x = pinned(request.copy());
    const rest = withoutTrailingSlash(directory);
    const vec = pinned(new Vec<Pinned<Buf>>());
    for (const item of [extensions, all] as const) {
      for (const item2 of item) vec.push(item2.clone());
    }
    return new CandidateSearch(
      resolver,
      /* request */ x.moved(),
      /* directory */ rest,
      /* extensions */ vec.moved(),
      /* staysOutOfOtherPackages */ false,
      /* leavesInstalledPackagesOnDisk */ false,
      /* startNamesNothing */ false,
      /* isWholeAlternative */ false,
      /* tried */ HashSet.default2(OfBuf),
      /* runtimeModules */ new Vec<ComputedCandidate>(),
      /* candidates */ new Vec<ComputedCandidate>(),
      /* spellings */ new Vec<[Pinned<Buf>, ComputedCandidate]>(),
    );
  }

  findCandidates(this: Pinned<CandidateSearch>): true | ThrownComputedUnknown {
    const result = this.addRuntimeModules();
    if (result instanceof ThrownComputedUnknown) return result;
    const prefix = classifyPrefix(this.request.prefix, this.request.suffix);
    switch (prefix.kind) {
      case PrefixKindTag.NeverResolves:
      case PrefixKindTag.HostScheme:
        return true;
      case PrefixKindTag.Empty:
      case PrefixKindTag.Unclear:
        return new ThrownComputedUnknown(ComputedUnknown.NoConstantPrefix);
      case PrefixKindTag.IncompletePackageName:
        return this.addCandidatesByStartOfName();
      case PrefixKindTag.PackageImports:
        return new ThrownComputedUnknown(ComputedUnknown.PackageImports);
      case PrefixKindTag.Url:
        return new ThrownComputedUnknown(ComputedUnknown.ExternalCandidate);
      case PrefixKindTag.Path:
        return this.addPathCandidates();
      case PrefixKindTag.Package: {
        const name = prefix.name;
        return this.addPackageCandidates(name);
      }
    }
  }

  finish(this: Pinned<CandidateSearch>, outcome: true | ThrownComputedUnknown): ComputedResolution {
    const session = this.resolver.session;
    if (!(outcome instanceof ThrownComputedUnknown)) {
      this.candidates.add(this.runtimeModules.all());
      this.runtimeModules.length = 0;
      const candidates = sortedCandidatesIn(this.candidates.moved());
      return { kind: ComputedResolutionKind.Candidates, candidates, spellings: sortedSpellingsIn(this.spellings.moved(), candidates) };
    }
    const cause = outcome.error;
    return { kind: ComputedResolutionKind.All, cause, hostModules: sortedCandidatesIn(this.runtimeModules.moved()) };
  }

  addRuntimeModules(this: Pinned<CandidateSearch>): true | ThrownComputedUnknown {
    const resolver = this.resolver;
    const { prefix, suffix } = this.request;
    let outcome: true | ThrownComputedUnknown = true;
    for (const answer of resolverCodeHost(resolver).findRuntimeModules(prefix, suffix).all()) {
      switch (answer.kind) {
        case HostResolutionKind.Module: {
          const module = answer.value;
          const candidate: ComputedCandidate = { kind: ComputedCandidateKind.HostModule, value: module };
          this.runtimeModules.push(candidate);
          break;
        }
        case HostResolutionKind.ModuleSource: {
          const module = answer.module;
          const file = resolverCodeFile(resolver, answer.path.bytes(), module);
          this.runtimeModules.push({ kind: ComputedCandidateKind.File, value: file });
          break;
        }
        case HostResolutionKind.External:
          if (answer.what === ExternalKind.UncompiledCode) {
            outcome = new ThrownComputedUnknown(ComputedUnknown.ExternalCandidate);
            break;
          }
          if (answer.what === ExternalKind.HostValue) break;
          unreachable();
        case HostResolutionKind.Path:
        case HostResolutionKind.Erased:
        case HostResolutionKind.Unclaimed:
          break;
      }
    }
    if (outcome instanceof ThrownComputedUnknown) return outcome;
    return true;
  }

  addPathCandidates(this: Pinned<CandidateSearch>): true | ThrownComputedUnknown {
    const prefix = this.request.prefix;
    const [writtenDirectory, namePrefix] = splitAfterLastSlash(prefix);
    const root = pinned(join(this.directory, writtenDirectory));
    if (isAbsolute(prefix)) {
      const config = resolverEnclosingCodeConfig(this.resolver, this.directory);
      if (config !== null && (config.canMatchPrefix(prefix) || config.canMatchPrefix(inside(root.bytes(), namePrefix).bytes())))
        return new ThrownComputedUnknown(ComputedUnknown.ConfigPaths);
    }
    const isRootOfDisk = withoutTrailingSlash(root.bytes()).length <= rootLength(root.bytes());
    if (isRootOfDisk || (!namesFolder(writtenDirectory) && !this.liesInOwnPackage(root.bytes())))
      return new ThrownComputedUnknown(ComputedUnknown.NoConstantPrefix);
    this.staysOutOfOtherPackages = true;
    const namesNothing = this.namesNothing(root.bytes(), writtenDirectory, namePrefix);
    this.startNamesNothing = namesNothing;
    const outcome = this.tryEmptyMiddle();
    this.startNamesNothing = false;
    let e: ThrownComputedUnknown;
    let outcome2: true | ThrownComputedUnknown;
    tried2: {
      if (outcome instanceof ThrownComputedUnknown) {
        e = outcome;
      } else {
        const walkDirectory = this.walkDirectory(root.bytes(), writtenDirectory, namePrefix, SpecifierForm.Path, namesNothing);
        if (walkDirectory instanceof ThrownComputedUnknown) {
          e = walkDirectory;
        } else {
          outcome2 = walkDirectory;
          break tried2;
        }
      }
      outcome2 = e;
    }
    this.staysOutOfOtherPackages = false;
    if (outcome2 instanceof ThrownComputedUnknown) return outcome2;
    return true;
  }

  namesNothing(this: Pinned<CandidateSearch>, root: Bytes, written: Bytes, namePrefix: Bytes): boolean {
    const folder = this.request.site.folder;
    const folderOfText = folder.length === 0 ? this.directory : withoutTrailingSlash(folder);
    return (
      this.staysOutOfOtherPackages &&
      namePrefix.length === 0 &&
      (isAbsolute(written) || !namesFolder(written)) &&
      isInside(folderOfText, withoutTrailingSlash(root)) &&
      !isInNodeModules(this.resolver.host.realpath(folderOfText).bytes())
    );
  }

  liesInOwnPackage(this: Pinned<CandidateSearch>, root: Bytes): boolean {
    const resolver = this.resolver;
    const above = pinned(ancestors(this.directory));
    let package_: Pinned<CodeManifest> | null = null;
    for (let next = above.iteratorNext(); next !== null; next = above.iteratorNext()) {
      const manifest = resolverCodeManifest(resolver, next);
      if (manifest !== null && manifest.name.length !== 0) {
        package_ = manifest;
        break;
      }
    }
    const workingDirectory = withoutTrailingSlash(resolverCodeOptions(resolver).workingDirectory.bytes());
    const own =
      package_ !== null
        ? withoutTrailingSlash(package_.directory)
        : package_ === null && isInside(this.directory, workingDirectory)
          ? workingDirectory
          : this.directory;
    return isInside(withoutTrailingSlash(root), own);
  }

  addPackageCandidates(this: Pinned<CandidateSearch>, name: Bytes): true | ThrownComputedUnknown {
    const resolver = this.resolver;
    const result = this.addConfiguredCandidates();
    if (result instanceof ThrownComputedUnknown) return result;
    const emptyMiddle = this.tryEmptyMiddle();
    if (emptyMiddle instanceof ThrownComputedUnknown) return emptyMiddle;
    const iterator = pinned(ancestors(this.directory));
    let start: Bytes | null = null;
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
      if (resolver.isDir(next)) {
        start = next;
        break;
      }
    }
    if (start === null) return true;
    const manifest = resolverNearestCodeManifest(resolver, start);
    if (manifest !== null) {
      const exports = manifest.exports;
      if (exports !== null && isSame(manifest.name, name)) {
        const addExportedCandidates = this.addExportedCandidates(manifest, exports, name);
        if (addExportedCandidates instanceof ThrownComputedUnknown) return addExportedCandidates;
      }
    }
    const iterator2 = pinned(ancestors(start));
    for (let ancestor = iterator2.iteratorNext(); ancestor !== null; ancestor = iterator2.iteratorNext()) {
      const nodeModules = resolverFindNodeModules(resolver, ancestor);
      if (nodeModules !== null) {
        const addInstalledCandidates = this.addInstalledCandidates(nodeModules.bytes(), name);
        if (addInstalledCandidates instanceof ThrownComputedUnknown) return addInstalledCandidates;
      }
    }
    for (const nodePath of resolverCodeOptions(resolver).nodePaths.all()) {
      const walkBelow = this.walkBelow(nodePath.bytes(), NOTHING, SpecifierForm.Path);
      if (walkBelow instanceof ThrownComputedUnknown) return walkBelow;
    }
    return true;
  }

  addConfiguredCandidates(this: Pinned<CandidateSearch>): true | ThrownComputedUnknown {
    const config = resolverEnclosingCodeConfig(this.resolver, this.directory);
    if (config === null) return true;
    const names = config.findNamesThatBeginWith(this.request.prefix);
    if (names === null) return new ThrownComputedUnknown(ComputedUnknown.ConfigPaths);
    this.leavesInstalledPackagesOnDisk = names.length !== 0 && resolverCodeOptions(this.resolver).buildsExecutable;
    this.staysOutOfOtherPackages = true;
    let e: ThrownComputedUnknown;
    let outcome: true | ThrownComputedUnknown;
    tried: {
      failed: {
        for (const name of names.all()) {
          if (name.kind === ConfiguredNameKind.Whole) {
            const name2 = name.value;
            const specifier = this.trySpecifier(name2);
            if (specifier instanceof ThrownComputedUnknown) {
              e = specifier;
              break failed;
            }
          } else {
            const written = name.written;
            const walkBelow = this.walkBelow(name.directory, written, SpecifierForm.Path);
            if (walkBelow instanceof ThrownComputedUnknown) {
              e = walkBelow;
              break failed;
            }
          }
        }
        outcome = true;
        break tried;
      }
      outcome = e;
    }
    this.staysOutOfOtherPackages = false;
    if (outcome instanceof ThrownComputedUnknown) return outcome;
    return true;
  }

  addCandidatesByStartOfName(this: Pinned<CandidateSearch>): true | ThrownComputedUnknown {
    const resolver = this.resolver;
    const prefix = this.request.prefix;
    const result = this.addConfiguredCandidates();
    if (result instanceof ThrownComputedUnknown) return result;
    const emptyMiddle = this.tryEmptyMiddle();
    if (emptyMiddle instanceof ThrownComputedUnknown) return emptyMiddle;
    const iterator = pinned(ancestors(this.directory));
    let start: Bytes | null = null;
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
      if (resolver.isDir(next)) {
        start = next;
        break;
      }
    }
    if (start === null) return true;
    const manifest = resolverNearestCodeManifest(resolver, start);
    if (manifest !== null) {
      const exports = manifest.exports;
      if (exports !== null && startsWith(manifest.name, prefix)) {
        const specifier = this.trySpecifier(manifest.name);
        if (specifier instanceof ThrownComputedUnknown) return specifier;
        const addExportedCandidates = this.addExportedCandidates(manifest, exports, manifest.name);
        if (addExportedCandidates instanceof ThrownComputedUnknown) return addExportedCandidates;
      }
    }
    const iterator2 = pinned(ancestors(start));
    for (let ancestor = iterator2.iteratorNext(); ancestor !== null; ancestor = iterator2.iteratorNext()) {
      const nodeModules = resolverFindNodeModules(resolver, ancestor);
      if (nodeModules === null) continue;
      for (const name of this.listInstalledNames(nodeModules.bytes()).all()) {
        const manifest = resolverCodeManifest(resolver, joinUnrooted(nodeModules.bytes(), name.bytes()).bytes());
        if (manifest !== null) {
          const exports = manifest.exports;
          if (exports !== null) {
            const specifier = this.trySpecifier(name.bytes());
            if (specifier instanceof ThrownComputedUnknown) return specifier;
            const addExportedCandidates = this.addExportedCandidates(manifest, exports, name.bytes());
            if (addExportedCandidates instanceof ThrownComputedUnknown) return addExportedCandidates;
          }
        }
      }
      const walkBelow = this.walkBelow(nodeModules.bytes(), NOTHING, SpecifierForm.Path);
      if (walkBelow instanceof ThrownComputedUnknown) return walkBelow;
    }
    for (const nodePath of resolverCodeOptions(resolver).nodePaths.all()) {
      const walkBelow = this.walkBelow(nodePath.bytes(), NOTHING, SpecifierForm.Path);
      if (walkBelow instanceof ThrownComputedUnknown) return walkBelow;
    }
    return true;
  }

  listInstalledNames(this: Pinned<CandidateSearch>, nodeModules: Bytes): Vec<Pinned<Buf>> {
    const host = this.resolver.host;
    const [scope, startOfName] = splitAfterLastSlash(this.request.prefix);
    const names = pinned(new Vec<Pinned<Buf>>());
    for (const name of host.entries(joinUnrooted(nodeModules, scope).bytes())[1].all()) {
      if (!startsWith(name.bytes(), startOfName) || startsWithText(name.bytes(), ".")) continue;
      if (scope.length !== 0 || !startsWithText(name.bytes(), "@")) {
        names.push(concat(scope, name.bytes()));
        continue;
      }
      const inner = host.entries(inside(nodeModules, name.bytes()).bytes())[1];
      for (const item of inner.all()) names.push(concat(name.bytes(), letters("/"), item.bytes()));
    }
    return names.moved();
  }

  addInstalledCandidates(this: Pinned<CandidateSearch>, nodeModules: Bytes, name: Bytes): true | ThrownComputedUnknown {
    const resolver = this.resolver;
    const rest = installedName(name);
    const buf: Pinned<Buf> | null = rest !== null ? joinUnrooted(nodeModules, rest) : null;
    const buf2: Pinned<Buf> | null = buf !== null && resolver.isDir(buf.bytes()) ? buf : null;
    const manifest: Pinned<CodeManifest> | null = buf2 !== null ? resolverCodeManifest(resolver, buf2.bytes()) : null;
    if (manifest !== null) {
      const f = (manifest: Pinned<CodeManifest>): [Pinned<CodeManifest>, ExportsEntry] | null => {
        const exports = manifest.exports;
        if (exports === null) return null;
        return [manifest, exports];
      };
      const manifestF = f(manifest);
      if (manifestF !== null) {
        const [manifest, exports] = manifestF;
        return this.addExportedCandidates(manifest, exports, name);
      }
    }
    return this.walkBelow(nodeModules, NOTHING, SpecifierForm.Path);
  }

  addExportedCandidates(
    this: Pinned<CandidateSearch>,
    manifest: Pinned<CodeManifest>,
    exports: ExportsEntry,
    name: Bytes,
  ): true | ThrownComputedUnknown {
    const result = this.trySpecifier(concat(name, letters("/package.json")).bytes());
    if (result instanceof ThrownComputedUnknown) return result;
    if (exports.kind !== ExportsEntryKind.Map) return true;
    const map = exports.value;
    for (const entry of map.entries) {
      if (!startsWithText(entry[0], "./")) continue;
      const [key, entry2] = entry;
      const written = pinned(concat(name, cut(key, 1)));
      const star = indexOfCharUsize(cut(key, 1), ch("*"));
      if (star !== null) {
        const at = name.length + star;
        const base = cut(written.room, 0, at);
        const trailer = cut(written.room, at, written.length);
        for (const target of exportsEntryTargets(entry2).all()) {
          const addPatternCandidates = this.addPatternCandidates(manifest.directory, target, base, cut(trailer, 1));
          if (addPatternCandidates instanceof ThrownComputedUnknown) return addPatternCandidates;
        }
      } else if (endsWithText(key, "/")) {
        const exportedSpecifier = this.tryExportedSpecifier(written.bytes());
        if (exportedSpecifier instanceof ThrownComputedUnknown) return exportedSpecifier;
        for (const target of exportsEntryTargets(entry2).all()) {
          if (!(startsWithText(target, "./") && endsWithText(target, "/"))) continue;
          const directory = pinned(joinUnrooted(manifest.directory, target));
          const walkBelow = this.walkBelow(directory.bytes(), written.bytes(), SpecifierForm.ExportedSubpath);
          if (walkBelow instanceof ThrownComputedUnknown) return walkBelow;
        }
      } else {
        const exportedSpecifier = this.tryExportedSpecifier(written.bytes());
        if (exportedSpecifier instanceof ThrownComputedUnknown) return exportedSpecifier;
      }
    }
    return true;
  }

  addPatternCandidates(
    this: Pinned<CandidateSearch>,
    packageDirectory: Bytes,
    target: Bytes,
    writtenBase: Bytes,
    writtenTrailer: Bytes,
  ): true | ThrownComputedUnknown {
    const { prefix, suffix } = this.request;
    const canMatchPrefix = startsWith(writtenBase, prefix) || startsWith(prefix, writtenBase);
    if (!canMatchPrefix || !startsWithText(target, "./")) return true;
    const star = indexOfCharUsize(target, ch("*"));
    if (star === null) {
      const start = maxByKey(prefix, writtenBase, it => it.length);
      const end = maxByKey(suffix, writtenTrailer, it => it.length);
      return this.tryExportedSpecifier(concat(start, PLACEHOLDER_SUBPATH, end).bytes());
    }
    const [targetDirectory, namePrefix] = splitAfterLastSlash(cut(target, 0, star));
    const root = pinned(joinUnrooted(packageDirectory, targetDirectory));
    const result = this.listEntries(root.bytes(), namePrefix);
    if (result instanceof ThrownComputedUnknown) return result;
    for (const entry of result.all()) {
      if (entry.kind !== WalkedEntryKind.File) continue;
      const relative = entry.value;
      const path = pinned(concat(targetDirectory, relative.bytes()));
      for (const spelling of specifierSpellings(path.bytes(), this.extensions.all()).all()) {
        const matched = matchTarget(target, spelling.bytes());
        if (matched !== null) {
          const written = pinned(concat(writtenBase, matched, writtenTrailer));
          const exportedSpecifier = this.tryExportedSpecifier(written.bytes());
          if (exportedSpecifier instanceof ThrownComputedUnknown) return exportedSpecifier;
        }
      }
    }
    return true;
  }

  walkBelow(this: Pinned<CandidateSearch>, directory: Bytes, written: Bytes, form: SpecifierForm): true | ThrownComputedUnknown {
    const prefix = this.request.prefix;
    const remaining = stripPrefixBytes(prefix, written);
    let remaining2: Bytes;
    if (remaining !== null) remaining2 = remaining;
    else if (remaining === null && startsWith(written, prefix)) remaining2 = OF_TEXT_TABLE;
    else return true;
    const [subdirectory, namePrefix] = splitAfterLastSlash(remaining2);
    const root = pinned(joinUnrooted(directory, subdirectory));
    const writtenRoot = pinned(concat(written, subdirectory));
    const namesNothing = this.namesNothing(root.bytes(), subdirectory, namePrefix);
    return this.walkDirectory(root.bytes(), writtenRoot.bytes(), namePrefix, form, namesNothing);
  }

  walkDirectory(
    this: Pinned<CandidateSearch>,
    root: Bytes,
    writtenRoot: Bytes,
    namePrefix: Bytes,
    form: SpecifierForm,
    namesNothing: boolean,
  ): true | ThrownComputedUnknown {
    const entries = this.listEntries(root, namePrefix);
    if (entries instanceof ThrownComputedUnknown) return entries;
    this.startNamesNothing = namesNothing;
    let e: ThrownComputedUnknown;
    let outcome: true | ThrownComputedUnknown;
    tried: {
      failed: {
        for (const entry of entries.all()) {
          if (entry.kind === WalkedEntryKind.File) {
            const relative = entry.value;
            const file = this.tryFile(concat(writtenRoot, relative.bytes()).bytes(), form);
            if (file instanceof ThrownComputedUnknown) {
              e = file;
              break failed;
            }
          } else {
            const relative = entry.value;
            const written = pinned(concat(writtenRoot, relative.bytes()));
            const spelling = this.trySpelling(written.bytes(), form);
            if (spelling instanceof ThrownComputedUnknown) {
              e = spelling;
              break failed;
            }
            const spelling2 = this.trySpelling(withoutTrailingSlash(written.bytes()), form);
            if (spelling2 instanceof ThrownComputedUnknown) {
              e = spelling2;
              break failed;
            }
          }
        }
        outcome = true;
        break tried;
      }
      outcome = e;
    }
    this.startNamesNothing = false;
    if (outcome instanceof ThrownComputedUnknown) return outcome;
    return true;
  }

  listEntries(this: Pinned<CandidateSearch>, root: Bytes, namePrefix: Bytes): Pinned<Vec<WalkedEntry>> | ThrownComputedUnknown {
    const { resolver, extensions } = this;
    const entries = pinned(new Vec<WalkedEntry>());
    if (!resolver.isDir(root)) return entries;
    const openDirectories = pinned(new Vec<Pinned<Buf>>());
    const steps = pinned(
      vecOf<WalkStep>([{ kind: WalkStepKind.Enter, directory: pinned(Buf.of(withoutTrailingSlash(root))), relative: new Buf() }]),
    );
    while (steps.length > 0) {
      const step = steps.pop();
      if (step.kind !== WalkStepKind.Enter) {
        if (openDirectories.length > 0) openDirectories.pop();
        continue;
      }
      const { directory: directory2, relative: relative2 } = step;
      const realDirectory = resolver.host.realpath(directory2.bytes());
      if (openDirectories.all().some(other => isSame(other.bytes(), realDirectory.bytes()))) continue;
      const isRoot = relative2.length === 0;
      if (this.staysOutOfOtherPackages && !isRoot) {
        const manifest = resolverCodeManifest(resolver, directory2.bytes());
        if (manifest !== null && manifest.name.length !== 0) continue;
      }
      openDirectories.push(realDirectory);
      steps.push({ kind: WalkStepKind.Leave });
      const [files, directories]: [Pinned<Vec<Pinned<Buf>>>, Pinned<Vec<Pinned<Buf>>>] = resolver.host.entries(directory2.bytes());
      for (const name of files.all()) {
        if (isRoot && !startsWith(name.bytes(), namePrefix)) {
          const name2 = name.bytes();
          const spellings = pinned(specifierSpellings(name2, extensions.all()));
          if (!spellings.all().some(x => startsWith(x.bytes(), namePrefix))) continue;
        }
        if (isRoot && startsWithText(namePrefix, ".")) {
          const spellings = pinned(specifierSpellings(name.bytes(), extensions.all()));
          if (spellings.all().some(x => matchesPattern(x.bytes(), namePrefix, this.request.suffix))) {
            const path = pinned(inside(directory2.bytes(), name.bytes()));
            resolverCodeHost(resolver).noteFileLeftOut(this.request, path.bytes(), false);
          }
        }
        if (!hasExtension(name.bytes()) || startsWithText(name.bytes(), ".")) continue;
        entries.push({ kind: WalkedEntryKind.File, value: pinned(concat(relative2.bytes(), name.bytes())) });
      }
      for (const name of directories.all()) {
        if (isLeftOutOfWalks(name.bytes()) || (isRoot && !startsWith(name.bytes(), namePrefix))) continue;
        steps.push({
          kind: WalkStepKind.Enter,
          directory: inside(directory2.bytes(), name.bytes()),
          relative: pinned(concat(relative2.bytes(), name.bytes(), letters("/"))),
        });
      }
      entries.push({ kind: WalkedEntryKind.Directory, value: relative2 });
    }
    return entries;
  }

  tryFile(this: Pinned<CandidateSearch>, written: Bytes, form: SpecifierForm): true | ThrownComputedUnknown {
    const endsWithSeparator = endsWithText(this.request.suffix, "/");
    for (const spelling of specifierSpellings(written, this.extensions.all()).all()) {
      if (endsWithSeparator) spelling.push(ch("/"));
      const result = this.trySpelling(spelling.bytes(), form);
      if (result instanceof ThrownComputedUnknown) return result;
    }
    return true;
  }

  tryEmptyMiddle(this: Pinned<CandidateSearch>): true | ThrownComputedUnknown {
    "use inline";
    return this.trySpecifier(concat(this.request.prefix, this.request.suffix).bytes());
  }

  trySpelling(this: Pinned<CandidateSearch>, text: Bytes, form: SpecifierForm): true | ThrownComputedUnknown {
    if (form === SpecifierForm.Path) return this.trySpecifier(text);
    return this.tryExportedSpecifier(text);
  }

  tryExportedSpecifier(this: Pinned<CandidateSearch>, text: Bytes): true | ThrownComputedUnknown {
    "use inline";
    const result = this.trySpecifier(text);
    if (result instanceof ThrownComputedUnknown) return result;
    return this.trySpecifier(concat(text, letters(".js")).bytes());
  }

  findModuleOfDataUrl(this: Pinned<CandidateSearch>, url: Bytes): CodeFile | null {
    const site = this.request.site;
    if (!this.isWholeAlternative || !site.isWrittenInLoad || site.typeAttribute !== null) return null;
    const path = resolverCodeHost(this.resolver).createModuleFromDataUrl(url);
    if (path === null) return null;
    return resolverCodeFile(this.resolver, path.bytes(), null);
  }

  trySpecifier(this: Pinned<CandidateSearch>, text: Bytes): true | ThrownComputedUnknown {
    const request = pinned(this.request.copy());
    if (!matchesPattern(text, request.prefix, request.suffix) || !this.tried.insert(Buf.of(text))) return true;
    if (request.site.opensDatabase && (startsWithText(text, "./") || startsWithText(text, "../"))) {
      const path = resolverCodeHost(this.resolver).createFileOfDatabase(text);
      if (path !== null) {
        const candidate: ComputedCandidate = {
          kind: ComputedCandidateKind.File,
          value: resolverCodeFile(this.resolver, path.bytes(), null),
        };
        this.candidates.push(candidate);
        this.spellings.push([Buf.of(text), candidate]);
        return true;
      }
    }
    const request2 = new CodeRequest(/* specifier */ text, request.importer, request.directory, request.kind, request.form);
    const isWrittenOut = this.request.suffix.length === 0 && isSame(text, this.request.prefix);
    const code = resolverResolveCode(this.resolver, request2);
    let candidate: ComputedCandidate;
    switch (code.kind) {
      case CodeResolutionKind.File: {
        const file = code.value;
        if (
          !hasExtension(splitAfterLastSlash(file.path)[1]) &&
          !(this.isWholeAlternative && resolverCodeHost(this.resolver).isCode(file.path)) &&
          !(isWrittenOut && this.request.site.typeAttribute !== null)
        ) {
          this.tried.removeBuf(text);
          return true;
        }
        const file2 = code.value;
        if (resolverLeadsIntoPackageLeftOutside(this.resolver, request2, file2.path)) return true;
        const file3 = code.value;
        if (this.leavesInstalledPackagesOnDisk && isInNodeModules(file3.path))
          return new ThrownComputedUnknown(ComputedUnknown.ConfigPaths);
        const file4 = code.value;
        if (
          this.startNamesNothing &&
          !endsInExtension(this.request.suffix) &&
          file4.hostModule === null &&
          resolverCodeHost(this.resolver).isDataFile(file4.path, request2.kind, this.request.site.typeAttribute)
        ) {
          this.tried.removeBuf(text);
          const needsExtension = !this.extensions.all().some(x => endsWith(file4.path, x.bytes()));
          const host = resolverCodeHost(this.resolver);
          host.noteFileLeftOut(this.request, file4.path, needsExtension);
          return true;
        }
        const file5 = code.value;
        const host = resolverCodeHost(this.resolver);
        if (
          this.startNamesNothing &&
          !endsInExtension(this.request.suffix) &&
          file5.hostModule === null &&
          this.request.site.typeAttribute !== null
        )
          host.noteTypedFile(this.request, file5.path);
        candidate = { kind: ComputedCandidateKind.File, value: file5 };
        break;
      }
      case CodeResolutionKind.HostModule: {
        const module = code.value;
        candidate = { kind: ComputedCandidateKind.HostModule, value: module };
        break;
      }
      case CodeResolutionKind.External:
        if (code.what === ExternalKind.UncompiledCode) {
          const specifier = code.specifier;
          const file = this.findModuleOfDataUrl(specifier);
          if (file !== null) candidate = { kind: ComputedCandidateKind.File, value: file };
          else return new ThrownComputedUnknown(ComputedUnknown.ExternalCandidate);
          break;
        }
        if (code.what === ExternalKind.HostValue) return true;
        unreachable();
      case CodeResolutionKind.Erased:
      case CodeResolutionKind.NotFound:
        return true;
    }
    this.candidates.push(candidate);
    this.spellings.push([Buf.of(text), candidate]);
    return true;
  }
}

export function resolverResolveComputedCode(self: Pinned<Resolver>, request: Pinned<ComputedCodeRequest>): ComputedResolution {
  "use inline";
  const search = pinned(CandidateSearch.new(self, request.copy()));
  const outcome = search.findCandidates();
  return search.finish(outcome);
}

export function resolverResolveAlternativeCode(
  self: Pinned<Resolver>,
  request: Pinned<ComputedCodeRequest>,
  alternatives: Lasting<[Bytes, Bytes | null][]>,
): ComputedResolution {
  const search = pinned(CandidateSearch.new(self, request.copy()));
  let e: ThrownComputedUnknown;
  let outcome: true | ThrownComputedUnknown;
  tried: {
    failed: {
      for (const [start, end] of alternatives) {
        search.request.prefix = start;
        search.request.suffix = end ?? NOTHING;
        search.isWholeAlternative = end === null;
        const tried2 = end !== null ? search.findCandidates() : search.trySpecifier(start);
        if (!(
          tried2 instanceof ThrownComputedUnknown &&
          tried2.error === ComputedUnknown.ExternalCandidate &&
          end === null &&
          !isPath(start)
        )) {
          if (tried2 instanceof ThrownComputedUnknown) {
            e = tried2;
            break failed;
          }
        }
      }
      outcome = true;
      break tried;
    }
    outcome = e;
  }
  return search.finish(outcome);
}

export function resolverLeadsIntoPackageLeftOutside(self: Pinned<Resolver>, request: CodeRequest, path: Bytes): boolean {
  const ownFolder = startsWithText(request.directory, "/") ? request.directory : resolverCodeOptions(self).workingDirectory.bytes();
  return isPath(request.specifier) && resolverIsInPackageLeftOutside(self, request, ownFolder, parentDirectory(path));
}

function resolverIsInPackageLeftOutside(self: Pinned<Resolver>, request: CodeRequest, ownFolder: Bytes, folder: Bytes): boolean {
  const host = resolverCodeHost(self);
  if (!host.leavesPackagesOutside()) return false;
  const name = resolverFindNameOfOtherPackage(self, ownFolder, folder);
  if (name === null) return false;
  const claim = host.resolveCode(
    new CodeRequest(/* specifier */ name.bytes(), request.importer, request.directory, request.kind, request.form),
  );
  if (claim.kind === HostResolutionKind.External && claim.what === ExternalKind.UncompiledCode) return true;
  return false;
}

function resolverFindNameOfOtherPackage(self: Pinned<Resolver>, ownFolder: Bytes, folder: Bytes): Pinned<Buf> | null {
  const folder2 = pinned(concat(withoutTrailingSlash(folder), letters("/")));
  const at = lastIndexOf(folder2.bytes(), INSTALLED_IN);
  if (at !== null) {
    const start = at + INSTALLED_IN.length;
    const name = writtenPackageName(cut(folder2.room, start, folder2.length));
    if (!(name !== null && name.length !== 0)) return null;
    const isOwn = isInside(ownFolder, cut(folder2.room, 0, start + name.length));
    return !isOwn ? Buf.of(name) : null;
  }
  const package_ = resolverFindNamedManifestAbove(self, folder2.bytes());
  if (package_ === null) return null;
  const own = resolverFindNamedManifestAbove(self, ownFolder);
  const isOwn = own !== null && isSame(own.directory, package_.directory);
  return !isOwn ? Buf.of(package_.name) : null;
}

const INSTALLED_IN: Bytes = bytesOf("/node_modules/");

function resolverFindNamedManifestAbove(self: Pinned<Resolver>, folder: Bytes): Pinned<CodeManifest> | null {
  const iterator = pinned(ancestors(withoutTrailingSlash(folder)));
  let found: Pinned<CodeManifest> | null = null;
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
    const manifest = resolverCodeManifest(self, next);
    if (manifest !== null && manifest.name.length !== 0) {
      found = manifest;
      break;
    }
  }
  return found;
}

export function isInside(path: Bytes, folder: Bytes): boolean {
  "use inline";
  const rest = stripPrefixBytes(path, folder);
  if (rest !== null) return rest.length === 0 || startsWithText(rest, "/") || endsWithText(folder, "/");
  return false;
}

function isLeftOutOfWalks(folder: Bytes): boolean {
  "use inline";
  return isText(folder, "node_modules") || (startsWithText(folder, ".") && !isDotSegment(folder));
}

function isPath(specifier: Bytes): boolean {
  "use inline";
  return isAbsolute(specifier) || startsWithText(specifier, "./") || startsWithText(specifier, "../");
}

function namesFolder(written: Bytes): boolean {
  const iterator = split(written, letters("/"));
  let found: boolean = false;
  for (let segment = iterator.iteratorNext(); segment !== null; segment = iterator.iteratorNext()) {
    if (segment.length !== 0 && !isDotSegment(segment)) {
      found = true;
      break;
    }
  }
  return found;
}

function endsInExtension(writtenEnd: Bytes): boolean {
  const name = splitAfterLastSlash(writtenEnd)[1];
  const lastIndex = immutableLastIndexOfChar(name, ch("."));
  return lastIndex !== null && lastIndex + 1 < name.length;
}

function hasExtension(name: Bytes): boolean {
  "use inline";
  return anyFrom(1, name.length, i => name[i] === ch("."));
}

function classifyPrefix(prefix: Bytes, suffix: Bytes): PrefixKind {
  if (prefix.length === 0) return { kind: PrefixKindTag.Empty };
  if (CLASSIFY_PREFIX_TABLE.some(x => startsWith(prefix, x))) return { kind: PrefixKindTag.Url };
  if (CLASSIFY_PREFIX_TABLE.some(x => startsWith(x, prefix))) return { kind: PrefixKindTag.Unclear };
  const byte = ch("?");
  if (
    containsChar(prefix, byte) ||
    containsChar(suffix, byte) ||
    holdsFor(0, byte => containsChar(prefix, byte) || containsChar(suffix, byte))
  ) {
    return { kind: PrefixKindTag.NeverResolves };
  }
  const byte2 = ch("\\");
  let holds: boolean = containsChar(prefix, byte2) || containsChar(suffix, byte2) || isDotSegment(splitAfterLastSlash(prefix)[1]);
  if (!holds) {
    const iterator = split(suffix, letters("/"));
    let found: boolean = false;
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
      if (isDotSegment(next)) {
        found = true;
        break;
      }
    }
    holds = found;
  }
  if (holds) return { kind: PrefixKindTag.Unclear };
  if (startsWithText(prefix, "#")) return { kind: PrefixKindTag.PackageImports };
  if (isPath(prefix)) return { kind: PrefixKindTag.Path };
  if (startsWithText(prefix, ".")) return { kind: PrefixKindTag.Unclear };
  if (CLASSIFY_PREFIX_TABLE_2.some(x => startsWith(prefix, x))) return { kind: PrefixKindTag.HostScheme };
  const name = writtenPackageName(prefix);
  if (name !== null && name.length < prefix.length) return { kind: PrefixKindTag.Package, name };
  return { kind: PrefixKindTag.IncompletePackageName };
}

function isDotSegment(segment: Bytes): boolean {
  "use inline";
  if ((segment.length === 1 && segment[0] === ch(".")) || isText(segment, "..")) return true;
  return false;
}

function matchesPattern(text: Bytes, prefix: Bytes, suffix: Bytes): boolean {
  "use inline";
  return text.length >= prefix.length + suffix.length && startsWith(text, prefix) && endsWith(text, suffix);
}

function specifierSpellings(written: Bytes, extensions: Lasting<Pinned<Buf>[]>): Vec<Pinned<Buf>> {
  const spellings = pinned(vecOf<Pinned<Buf>>([Buf.of(written)]));
  const [directory, name] = splitAfterLastSlash(written);
  const dot = immutableLastIndexOfChar(name, ch("."));
  if (dot === null) return spellings.moved();
  const at = directory.length + dot;
  const stem = cut(written, 0, at);
  const extension = cut(written, at);
  if (extensions.some(x => isSame(x.bytes(), extension))) spellings.push(Buf.of(stem));
  for (const item of [REWRITABLE_EXTENSIONS[0], REWRITABLE_EXTENSIONS[1], REWRITABLE_EXTENSIONS[2], REWRITABLE_EXTENSIONS[3]] as const) {
    const rewritten = rewrittenExtensions(item);
    if (!rewritten.some(other => isSame(other, extension))) continue;
    spellings.push(concat(stem, item));
  }
  return spellings.moved();
}

function matchTarget(target: Bytes, path: Bytes): Bytes | null {
  const firstStar = indexOfCharUsize(target, ch("*"));
  if (firstStar === null) return null;
  const starCount = immutableCountChar(target, ch("*"));
  const y = target.length - starCount;
  if (path.length < y) return null;
  const matchedLen = Math.trunc((path.length - y) / starCount);
  const to = firstStar + matchedLen;
  if (!(firstStar <= to && to <= path.length)) return null;
  const matched = cut(path, firstStar, to);
  const buffer = pinned(replaceOwned(target, letters("*"), matched));
  return isSame(buffer.bytes(), path) ? matched : null;
}

export function splitAfterLastSlash(text: Bytes): [Bytes, Bytes] {
  "use inline";
  const lastIndex = immutableLastIndexOfChar(text, ch("/"));
  const at = lastIndex !== null ? lastIndex + 1 : 0;
  return [cut(text, 0, at), cut(text, at)];
}

function sortedCandidatesIn(candidates: Pinned<Vec<ComputedCandidate>>): Lasting<ComputedCandidate[]> {
  sharedSortUnstableBy<ComputedCandidate>(candidates.all(), compareCandidates);
  candidates.dedup((x, y) => equalsComputedCandidate(x, y));
  return sliceIn<ComputedCandidate>(candidates.all());
}

function sortedSpellingsIn(
  spellings: Pinned<Vec<[Pinned<Buf>, ComputedCandidate]>>,
  candidates: Lasting<ComputedCandidate[]>,
): Lasting<ComputedSpelling[]> {
  sharedSortUnstableBy<[Pinned<Buf>, ComputedCandidate]>(spellings.all(), (a, b) => orderOfBytes(a[0].bytes(), b[0].bytes()));
  const all = spellings.all();
  const spellings2 = pinned(new Vec<ComputedSpelling>());
  spellings2.reserve(all.length);
  for (const [text, candidate] of all) {
    const index = searchBy(candidates, it => compareCandidates(it, candidate));
    const sliceIn2 = sliceIn_U8(text.bytes());
    if (index instanceof ThrownUsize) unreachable();
    spellings2.push(new ComputedSpelling(sliceIn2, index >>> 0));
  }
  return sliceIn(spellings2.all());
}

function compareCandidates(a: ComputedCandidate, b: ComputedCandidate): int {
  if (a.kind === ComputedCandidateKind.File && b.kind === ComputedCandidateKind.File) {
    const a2 = a.value;
    const b2 = b.value;
    return (
      orderOfBytes(a2.path, b2.path) ||
      orderOfOptions(a2.hostModule, b2.hostModule, (x, y) => hostModuleIdCmp(x, y)) ||
      orderOfOptions(a2.required, b2.required, (x, y) => orderOfBytes(x, y))
    );
  }
  if (a.kind === ComputedCandidateKind.File && b.kind === ComputedCandidateKind.HostModule) return -1;
  if (a.kind === ComputedCandidateKind.HostModule && b.kind === ComputedCandidateKind.File) return 1;
  if (!(a.kind === ComputedCandidateKind.HostModule && b.kind === ComputedCandidateKind.HostModule)) unreachable();
  return hostModuleIdCmp(a.value, b.value);
}

export function writtenPackageName(specifier: Bytes): Bytes | null {
  const slash = indexOfCharUsize(specifier, ch("/"));
  if (!startsWithText(specifier, "@")) return cut(specifier, 0, slash ?? specifier.length);
  if (slash === null) return null;
  const scopeLen = slash + 1;
  const slash2 = indexOfCharUsize(cut(specifier, scopeLen), ch("/"));
  const nameLen = slash2 !== null ? scopeLen + slash2 : specifier.length;
  return cut(specifier, 0, nameLen);
}

export function installedName(specifier: Bytes): Bytes | null {
  if (specifier.length === 0) return null;
  const name = writtenPackageName(specifier);
  if (name === null) return null;
  if (startsWithText(name, ".") || indexOfAny(name, letters("\\%")) !== null) return null;
  const scopeMarkerLen = bitOf(startsWithText(name, "@"));
  const at = indexOfCharUsize(cut(name, scopeMarkerLen), ch("@"));
  return at !== null ? cut(name, 0, scopeMarkerLen + at) : name;
}

export function rewrittenExtensions(extension: Bytes): Lasting<Bytes[]> {
  "use inline";
  if (isText(extension, ".js") || isText(extension, ".jsx")) return REWRITTEN_FILE_EXTENSIONS_TABLE;
  if (isText(extension, ".mjs")) return [letters(".mts")];
  if (isText(extension, ".cjs")) return [letters(".cts")];
  return [];
}

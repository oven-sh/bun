"use on demand";
"use among threads";
import { Buf, concat, stripPrefix, stripPrefixBytes, stripSuffix, stripSuffixBytes, zeros } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, cut, endsWithText, isSame, isText, lower, startsWithText } from "../../../../rust/bytes.ts";
import { caught, isSomeAnd, orderOf, unreachable } from "../../../../rust/core.ts";
import { eqIgnoreAsciiCase } from "../../../../rust/formatting.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { runtimeHostParsePackageJson } from "../../../ahead.ts";
import type { RuntimeHost } from "../../../aot/load/runtime-host.ts";
import { trimLeft } from "../../../bun-alloc/index.ts";
import { hexPairValue } from "../../../bun-core/fmt.ts";
import { replaceOwned, replacementSize, withoutTrailingSlash } from "../../../bun-core/index.ts";
import {
  contains,
  containsChar,
  immutableLastIndexOfChar,
  indexOfAny,
  indexOfCharUsize,
  splitAny,
} from "../../../bun-core/string/immutable.ts";
import { MAX_PATH_BYTES } from "../../../bun-core/util.ts";
import { type Cow, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { init, isSafeToRecurse } from "../../../model/core/util.ts";
import { LazyLock } from "../../../model/std/sync/lazy-lock.ts";
import { extension, isAbsolute, isPackagePath, isPackagePathNotAbsolute } from "../../../paths/index.ts";
import { type Json, jsonAsObject } from "../../json.ts";
import { DeclaredModuleType } from "../../module-format.ts";
import type { HostModuleId } from "../../program/code-graph.ts";
import {
  type Resolver,
  ancestors,
  basename,
  hasTrailingDirectorySeparator,
  inside,
  isSamePath,
  join,
  normalizeSlashes,
  parentDirectory,
} from "../../resolve.ts";
import {
  CodeFailure,
  CodeFile,
  CodeImportKind,
  CodeRequest,
  type CodeResolution,
  CodeResolutionKind,
  ExternalKind,
  ThrownCodeFailure,
  getFirst,
  resolverCodeHost,
  resolverCodeOptions,
  resolverCodeState,
} from "../code.ts";
import {
  DeclaredSideEffectsKind,
  FileSearch,
  type FoundCode,
  FoundCodeKind,
  type HostResolution,
  HostResolutionKind,
  LoaderRequest,
  ThrownFoundCode,
  foundCodeNotFound,
} from "../code-host.ts";
import { installedName, rewrittenExtensions, writtenPackageName } from "./computed.ts";
import { resolverTranspileSettings } from "./config.ts";
import {
  type ExportsEntry,
  ExportsEntryKind,
  type ExportsMap,
  buildExportsEntry,
  nonEmptyStringProperty,
  resolverDeclaredSideEffects,
  resolverModuleTypeManifest,
} from "./manifest.ts";
import { AOT_CONDITION, CodeOptions, type ExtensionOrders } from "./options.ts";

const ENCODED_SLASHES: [Bytes, Bytes, Bytes, Bytes] = [letters("%2f"), letters("%2F"), letters("%5c"), letters("%5C")];

const DECODE_PATH_TABLE: Lasting<Bytes[]> = [ENCODED_SLASHES[0], ENCODED_SLASHES[1], ENCODED_SLASHES[2], ENCODED_SLASHES[3]];

export function resolverResolveCode(self: Pinned<Resolver>, request: CodeRequest): CodeResolution {
  if (request.specifier.length === 0) return { kind: CodeResolutionKind.NotFound, value: CodeFailure.ModuleNotFound };
  const answer = resolverResolveClaim(self, resolverCodeHost(self).resolveCode(request));
  if (answer !== null) return answer;
  return resolverResolveUnclaimedCode(self, request);
}

function resolverResolveUnclaimedCode(self: Pinned<Resolver>, request: CodeRequest): CodeResolution {
  const options = resolverCodeOptions(self);
  const { specifier, kind } = request;
  const answer = resolverResolveNonPathSpecifier(self, request);
  if (answer !== null) return answer;
  const directory = startsWithText(request.directory, "/") ? request.directory : options.workingDirectory.bytes();
  const directory2 = withoutTrailingSlash(directory);
  const key = pinned(codeResolutionKey(directory2, kind, specifier));
  const resolutions = resolverCodeState(self).resolutions;
  const known = resolutions.get(key.bytes());
  if (known !== null) return known;
  const key2 = self.keep(key.bytes());
  const search = new FileSearch(directory2, specifier, kind, options.prefersModuleField);
  const found = resolverFindCodeFile(self, search);
  let other: CodeResolution;
  if (found.kind === FoundCodeKind.External) {
    const target = found.value;
    const runtimeModule = resolverResolveRuntimeModule(self, target.bytes());
    if (runtimeModule !== null) {
      other = runtimeModule;
    } else {
      const package_ = new FileSearch(search.directory, /* specifier */ self.keep(target.bytes()), search.kind, search.prefersModuleField);
      other = resolverAnswerSearch(self, search, resolverCodeHost(self).findCodeFile(package_));
    }
  } else {
    other = resolverAnswerSearch(self, search, found);
  }
  const answer3: CodeResolution =
    other.kind === CodeResolutionKind.File && kind !== CodeImportKind.EntryPoint && resolverCodeHost(self).leavesToRunTime(other.value.path)
      ? { kind: CodeResolutionKind.External, specifier: other.value.path, what: ExternalKind.HostValue }
      : other;
  return resolutions.insert(key2, answer3);
}

function resolverAnswerSearch(self: Pinned<Resolver>, search: FileSearch, found: FoundCode): CodeResolution {
  let failure: CodeFailure;
  switch (found.kind) {
    case FoundCodeKind.File: {
      const { path, required, linksFollowed, hasSideEffects } = found;
      const path2 = linksFollowed ? path : pinned(resolverModulePath(self, path.bytes()));
      const required2: Pinned<Buf> | null =
        required !== null ? (linksFollowed ? required : pinned(resolverModulePath(self, required.bytes()))) : null;
      const all: Lasting<Pinned<Buf>[]> = [path2];
      const bufs: Lasting<Pinned<Buf>[]> = required2 !== null ? [required2] : [];
      for (const file of all) {
        if (!hasSideEffects) continue;
        if (resolverDeclaredSideEffects(self, file.bytes()).kind !== DeclaredSideEffectsKind.Unspecified) {
          const state = resolverCodeState(self);
          using files = state.filesFoundWithSideEffects.lock();
          files.unsynchronizedValue.insert(self.keep(file.bytes()));
        }
      }
      for (const file of bufs) {
        if (!hasSideEffects) continue;
        if (resolverDeclaredSideEffects(self, file.bytes()).kind !== DeclaredSideEffectsKind.Unspecified) {
          const state = resolverCodeState(self);
          using files = state.filesFoundWithSideEffects.lock();
          files.unsynchronizedValue.insert(self.keep(file.bytes()));
        }
      }
      const required3 = required2 !== null && !isSame(required2.bytes(), path2.bytes()) ? required2 : null;
      const required4: Bytes | null = required3 !== null ? self.keep(required3.bytes()) : null;
      if (required4 !== null) {
        using requiredFiles = resolverCodeState(self).requiredFiles.lock();
        requiredFiles.unsynchronizedValue.insert(required4);
      }
      const base = resolverCodeFile(self, path2.bytes(), null);
      return { kind: CodeResolutionKind.File, value: new CodeFile(base.path, base.hostModule, required4) };
    }
    case FoundCodeKind.External:
      failure = CodeFailure.ModuleNotFound;
      break;
    case FoundCodeKind.NotFound:
      failure = found.value;
      break;
  }
  return { kind: CodeResolutionKind.NotFound, value: refineFailure(failure, search.specifier, search.kind) };
}

function resolverResolveRuntimeModule(self: Pinned<Resolver>, specifier: Bytes): CodeResolution | null {
  const claim = resolverCodeHost(self).resolveRuntimeModule(specifier);
  switch (claim.kind) {
    case HostResolutionKind.Unclaimed:
    case HostResolutionKind.Path:
    case HostResolutionKind.Erased:
      return null;
    case HostResolutionKind.ModuleSource:
    case HostResolutionKind.Module:
    case HostResolutionKind.External:
      return resolverResolveClaim(self, claim);
  }
}

function resolverFindCodeFile(self: Pinned<Resolver>, search: FileSearch): FoundCode {
  const host = resolverCodeHost(self);
  const found = host.findCodeFile(search);
  const isWrittenLikePackage =
    search.kind === CodeImportKind.EntryPoint && !isAbsolute(search.specifier) && isPackagePathNotAbsolute(search.specifier);
  if (!isWrittenLikePackage) return found;
  if (found.kind === FoundCodeKind.File) return found;
  const specifier = self.keep(concat(letters("./"), search.specifier).bytes());
  const file = host.findCodeFile(new FileSearch(search.directory, specifier, search.kind, search.prefersModuleField));
  if (file.kind === FoundCodeKind.File) return file;
  return found;
}

export function resolverDeclaredModuleType(self: Pinned<Resolver>, path: Bytes): DeclaredModuleType {
  return moduleTypeFromExtension(path, resolverPackageModuleType(self, path));
}

export function resolverLoaderRequest(
  self: Pinned<Resolver>,
  path: Bytes,
  kind: CodeImportKind,
  typeAttribute: Bytes | null,
  embedAttribute: Bytes | null,
): Pinned<LoaderRequest> {
  "use inline";
  resolverTranspileSettings(self, path);
  resolverDeclaredModuleType(self, path);
  return new LoaderRequest(path, kind, /* isLinkedByBundler */ true, typeAttribute, embedAttribute);
}

export function resolverIsPackageTypeModule(self: Pinned<Resolver>, path: Bytes): boolean {
  return resolverPackageModuleType(self, path) === DeclaredModuleType.Esm;
}

function resolverPackageModuleType(self: Pinned<Resolver>, path: Bytes): DeclaredModuleType {
  if (!startsWithText(path, "/")) return DeclaredModuleType.Unknown;
  const directory = parentDirectory(path);
  const byDirectory = resolverCodeState(self).packageModuleTypes;
  const known = byDirectory.get(directory);
  if (known !== null) return known;
  const manifest = resolverModuleTypeManifest(self, directory);
  const declared = manifest !== null ? manifest.moduleType : DeclaredModuleType.Unknown;
  return byDirectory.insert(directory, declared);
}

export function resolverModuleTypeWhereImported(self: Pinned<Resolver>, path: Bytes): DeclaredModuleType {
  const ofPackage = resolverPackageModuleType(self, path);
  const isContradicted =
    resolverCodeOptions(self).buildsExecutable &&
    ofPackage === DeclaredModuleType.CommonJs &&
    resolverDeclaredModuleType(self, path) === DeclaredModuleType.Esm;
  if (isContradicted) return DeclaredModuleType.Unknown;
  return ofPackage;
}

export function resolverFindNodeModules(self: Pinned<Resolver>, directory: Bytes): Pinned<Buf> | null {
  if (isText(basename(directory), "node_modules")) return null;
  const result = pinned(inside(directory, letters("node_modules")));
  return self.isDir(result.bytes()) ? result : null;
}

export function resolverModulePath(self: Pinned<Resolver>, found: Bytes): Buf {
  const real = self.host.realpath(found);
  if (!resolverCodeOptions(self).preservesSymlinks) return real.moved();
  const realDirectory = self.host.realpath(parentDirectory(found));
  const expected = pinned(inside(realDirectory.bytes(), basename(found)));
  if (isSamePath(real.bytes(), expected.bytes(), self.host.isCaseSensitive())) return Buf.of(found);
  return real.moved();
}

export function resolverCodeFile(self: Pinned<Resolver>, path: Bytes, hostModule: HostModuleId | null): CodeFile {
  return new CodeFile(self.keep(path), hostModule, null);
}

function resolverResolveClaim(self: Pinned<Resolver>, claim: HostResolution): CodeResolution | null {
  let codeResolution: CodeResolution;
  switch (claim.kind) {
    case HostResolutionKind.Unclaimed:
      return null;
    case HostResolutionKind.Path: {
      const path = claim.value;
      codeResolution = { kind: CodeResolutionKind.File, value: resolverCodeFile(self, path.bytes(), null) };
      break;
    }
    case HostResolutionKind.ModuleSource: {
      const module = claim.module;
      codeResolution = { kind: CodeResolutionKind.File, value: resolverCodeFile(self, claim.path.bytes(), module) };
      break;
    }
    case HostResolutionKind.Module: {
      const module = claim.value;
      codeResolution = { kind: CodeResolutionKind.HostModule, value: module };
      break;
    }
    case HostResolutionKind.External: {
      const { specifier, what: kind } = claim;
      codeResolution = { kind: CodeResolutionKind.External, specifier: self.keep(specifier.bytes()), what: kind };
      break;
    }
    case HostResolutionKind.Erased:
      codeResolution = { kind: CodeResolutionKind.Erased };
      break;
  }
  return codeResolution;
}

function resolverResolveNonPathSpecifier(self: Pinned<Resolver>, request: CodeRequest): CodeResolution | null {
  const specifier = request.specifier;
  const isEntryPoint = request.kind === CodeImportKind.EntryPoint;
  const isUrl = startsWithText(specifier, "http://") || startsWithText(specifier, "https://") || startsWithText(specifier, "//");
  if ((isUrl && !isEntryPoint) || startsWithText(specifier, "data:")) {
    return { kind: CodeResolutionKind.External, specifier: self.keep(specifier), what: ExternalKind.UncompiledCode };
  }
  if (!isEntryPoint) {
    const start = indexOfCharUsize(specifier, ch("?"));
    if (start !== null) return resolverResolveSpecifierWithQuery(self, request, start);
  }
  if (containsChar(specifier, 0)) return { kind: CodeResolutionKind.NotFound, value: CodeFailure.ModuleNotFound };
  return null;
}

function resolverResolveSpecifierWithQuery(self: Pinned<Resolver>, request: CodeRequest, start: usize): CodeResolution {
  const host = resolverCodeHost(self);
  if (!host.holdsModulesWithQueries()) return { kind: CodeResolutionKind.NotFound, value: CodeFailure.QueryString };
  const specifier = cut(request.specifier, 0, start);
  const query = cut(request.specifier, start);
  if (specifier.length === 0) return { kind: CodeResolutionKind.NotFound, value: CodeFailure.ModuleNotFound };
  const found = resolverResolveUnclaimedCode(
    self,
    new CodeRequest(specifier, request.importer, request.directory, request.kind, request.form),
  );
  switch (found.kind) {
    case CodeResolutionKind.File:
      if (found.value.hostModule === null) {
        const path = host.addModuleWithQuery(found.value.path, query, request.kind);
        if (path !== null) return { kind: CodeResolutionKind.File, value: resolverCodeFile(self, path.bytes(), null) };
        return { kind: CodeResolutionKind.NotFound, value: CodeFailure.QueryString };
      }
      return { kind: CodeResolutionKind.NotFound, value: CodeFailure.QueryString };
    case CodeResolutionKind.NotFound: {
      const failure = found.value;
      return { kind: CodeResolutionKind.NotFound, value: failure };
    }
    case CodeResolutionKind.HostModule:
    case CodeResolutionKind.External:
    case CodeResolutionKind.Erased:
      return { kind: CodeResolutionKind.NotFound, value: CodeFailure.QueryString };
  }
}

function namesFileFromFolder(specifier: Bytes): boolean {
  "use inline";
  return (
    (startsWithText(specifier, "./") || startsWithText(specifier, "../")) &&
    !isDirectorySpecifier(specifier) &&
    !containsChar(specifier, ch("\\"))
  );
}

function codeResolutionKey(directory: Bytes, kind: CodeImportKind, specifier: Bytes): Buf {
  if (namesFileFromFolder(specifier)) {
    const isAskedByPackage = isInNodeModules(directory) || endsWithText(directory, "/node_modules");
    const separator =
      kind === CodeImportKind.EntryPoint && !isAskedByPackage
        ? letters("//a")
        : kind === CodeImportKind.Import && !isAskedByPackage
          ? letters("//b")
          : kind === CodeImportKind.Require && !isAskedByPackage
            ? letters("//c")
            : kind === CodeImportKind.EntryPoint && isAskedByPackage
              ? letters("//d")
              : kind === CodeImportKind.Import && isAskedByPackage
                ? letters("//e")
                : letters("//f");
    const buffer = pinned(join(directory, specifier));
    return concat(buffer.bytes(), separator);
  }
  let separator: Bytes;
  switch (kind) {
    case CodeImportKind.EntryPoint:
      separator = letters("//0");
      break;
    case CodeImportKind.Import:
      separator = letters("//1");
      break;
    default:
      separator = letters("//2");
      break;
  }
  return concat(directory, separator, specifier);
}

function refineFailure(failure: CodeFailure, specifier: Bytes, kind: CodeImportKind): CodeFailure {
  if (failure !== CodeFailure.ModuleNotFound) return failure;
  if (startsWithText(specifier, "node:")) return CodeFailure.BuiltinModuleNotFound;
  const isPackageName = kind !== CodeImportKind.EntryPoint && isPackagePath(specifier) && !containsChar(specifier, ch("/"));
  if (isPackageName) return CodeFailure.PackageNotFound;
  return CodeFailure.ModuleNotFound;
}

function moduleTypeFromExtension(path: Bytes, packageModuleType: DeclaredModuleType): DeclaredModuleType {
  const name = basename(path);
  const dot = immutableLastIndexOfChar(name, ch(".")) ?? name.length;
  const x = cut(name, dot);
  if (isText(x, ".mjs") || isText(x, ".mts")) return DeclaredModuleType.Esm;
  if (isText(x, ".cjs") || isText(x, ".cts")) return DeclaredModuleType.CommonJs;
  if (isText(x, ".js") || isText(x, ".ts")) return packageModuleType;
  return DeclaredModuleType.Unknown;
}

/** `join`, but `rest` never replaces `base`, and a `/` at its end is kept. */
export function joinUnrooted(base: Bytes, rest: Bytes): Buf {
  const names = trimLeft(rest, letters("/"));
  return preserveTrailingSlash(join(letters("/"), inside(base, names).bytes()), rest);
}

function preserveTrailingSlash(joined: Pinned<Buf>, written: Bytes): Buf {
  "use inline";
  if (endsWithText(written, "/") && !endsWithText(joined.bytes(), "/")) joined.push(ch("/"));
  return joined.moved();
}

export function isInNodeModules(path: Bytes): boolean {
  return contains(path, letters("/node_modules/"));
}

function isDirectorySpecifier(specifier: Bytes): boolean {
  if (hasTrailingDirectorySeparator(specifier)) return true;
  const beforeDots = stripSuffix(specifier, "..") ?? stripSuffix(specifier, ".");
  return beforeDots !== null && (beforeDots.length === 0 || hasTrailingDirectorySeparator(beforeDots));
}

function restoreDirectorySeparator(joined: Pinned<Buf>, specifier: Bytes): Buf {
  "use inline";
  if (isDirectorySpecifier(specifier) && !endsWithText(joined.bytes(), "/")) joined.push(ch("/"));
  return joined.moved();
}

const PACKAGE_URL: Bytes = bytesOf("/");

const SEPARATORS: Bytes = bytesOf("/\\");

const JOIN_HEADROOM: usize = 8;

const SUBPATH_CAPACITY: usize = 0x200;

const MAIN_FIELDS: [Bytes, Bytes, Bytes] = [letters("module"), letters("main"), letters("jsnext:main")];

const MAIN_FIELD_EXTENSIONS: Lasting<Bytes[]> = [
  letters(".js"),
  letters(".cjs"),
  letters(".cts"),
  letters(".tsx"),
  letters(".ts"),
  letters(".jsx"),
  letters(".json"),
];

const BUN_RUN: Pinned<LazyLock<Pinned<CodeOptions>, Pinned<CodeOptions> | null, Pinned<CodeOptions>>> = new LazyLock<
  Pinned<CodeOptions>,
  Pinned<CodeOptions> | null,
  Pinned<CodeOptions>
>(null, () => pinned(CodeOptions.bunRun(NOTHING)));

export function findFilePlainly(host: Pinned<RuntimeHost>, search: FileSearch): FoundCode {
  return BUN_RUN.deref().findFile(host, runtimeHostParsePackageJson, search);
}

const enum KeyKind {
  Exact,
  Directory,
  Pattern,
}

const enum TargetKind {
  Exact,
  Wildcard,
}

class PackageWalk implements Value {
  constructor(
    readonly specifier: Bytes,
    readonly parsed: [Bytes, Pinned<Buf>] | null,
    readonly isSelfReference: boolean,
  ) {}
}

export class PlainSearch<
  H extends {
    isDir(path: Bytes): boolean;
    isFile(path: Bytes): boolean;
    read(path: Bytes): Cow<Bytes, Pinned<Buf>> | null;
    entries(path: Bytes): [Pinned<Vec<Pinned<Buf>>>, Pinned<Vec<Pinned<Buf>>>];
  },
> implements Value {
  constructor(
    public host: H,
    readonly parseManifest: (a: H, b: Bytes) => Json | null,
    readonly orders: Pinned<ExtensionOrders>,
    readonly kind: CodeImportKind,
    readonly prefersModuleField: boolean,
    readonly holds: (a: Bytes) => boolean,
    public arena: true | null,
  ) {}

  find(this: Pinned<PlainSearch<H>>, specifier: Bytes, directory: Bytes): FoundCode {
    let found: FoundCode | null;
    if (isAbsolute(specifier)) {
      const candidate = pinned(restoreDirectorySeparator(join(letters("/"), specifier), specifier));
      found = this.loadAsFileOrDirectory(candidate.bytes(), this.orders.forKind(this.kind, false));
    } else if (!isPackagePathNotAbsolute(specifier)) {
      const joined = pinned(join(directory, specifier));
      const isInNodeModules2 = isInNodeModules(joined.bytes());
      const order = this.orders.forKind(this.kind, isInNodeModules2);
      const candidate = pinned(restoreDirectorySeparator(joined, specifier));
      found = this.loadAsFileOrDirectory(candidate.bytes(), order);
    } else {
      return this.loadNodeModules(specifier, directory);
    }
    return found ?? foundCodeNotFound();
  }

  loadNodeModules(this: Pinned<PlainSearch<H>>, specifier: Bytes, directory: Bytes): FoundCode {
    const iterator = pinned(ancestors(directory));
    let start: Bytes | null = null;
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
      if (this.host.isDir(next)) {
        start = next;
        break;
      }
    }
    if (start === null) return foundCodeNotFound();
    const iterator2 = pinned(ancestors(start));
    let bytes: [Bytes, Json] | null = null;
    for (let next = iterator2.iteratorNext(); next !== null; next = iterator2.iteratorNext()) {
      const f = (ancestor: Bytes): [Bytes, Json] | null => {
        const manifest = this.readManifest(ancestor);
        if (manifest === null) return null;
        return [ancestor, manifest];
      };
      const nextF = f(next);
      if (nextF !== null) {
        bytes = nextF;
        break;
      }
    }
    let selfReference: [Bytes, Json] | null;
    if (bytes !== null) {
      const manifest = bytes[1];
      const name = nonEmptyStringProperty(manifest, letters("name")) ?? NOTHING;
      selfReference =
        this.readExports(manifest) !== null &&
        isSomeAnd(writtenPackageName(specifier), writtenPackageName2 => isSame(writtenPackageName2, name))
          ? bytes
          : null;
    } else {
      selfReference = null;
    }
    const walk = new PackageWalk(specifier, parsePackageSpecifier(specifier), selfReference !== null);
    const iterator3 = pinned(ancestors(selfReference !== null ? selfReference[0] : start));
    let foundCode: FoundCode | null = null;
    for (let next = iterator3.iteratorNext(); next !== null; next = iterator3.iteratorNext()) {
      const loadFromPackageDirectory = this.loadFromPackageDirectory(walk, next);
      if (loadFromPackageDirectory !== null) {
        foundCode = loadFromPackageDirectory;
        break;
      }
    }
    return foundCode ?? foundCodeNotFound();
  }

  loadFromPackageDirectory(this: Pinned<PlainSearch<H>>, walk: PackageWalk, directory: Bytes): FoundCode | null {
    let nodeModules: Pinned<Buf> | null;
    if (walk.isSelfReference) {
      nodeModules = null;
    } else {
      const nodeModules2 = this.findNodeModules(directory);
      if (nodeModules2 === null) return null;
      nodeModules = nodeModules2;
    }
    const parsed = walk.parsed;
    let package_: [Pinned<Buf>, Pinned<Buf>] | null;
    if (parsed !== null) {
      const [name, subpath] = parsed;
      const packageDirectory: Pinned<Buf> = nodeModules !== null ? joinUnrooted(nodeModules.bytes(), name) : Buf.of(directory);
      package_ = this.host.isDir(packageDirectory.bytes()) ? [subpath, packageDirectory] : null;
    } else {
      package_ = null;
    }
    if (package_ !== null) {
      const [subpath, packageDirectory] = package_;
      const manifest = this.readManifest(packageDirectory.bytes());
      if (manifest !== null) {
        const exports = this.readExports(manifest);
        if (exports !== null) return this.findInExports(packageDirectory.bytes(), exports, subpath.bytes());
      }
    }
    const candidate: Pinned<Buf> = nodeModules !== null ? joinUnrooted(nodeModules.bytes(), walk.specifier) : Buf.of(directory);
    const order = this.orders.forKind(this.kind, package_ !== null);
    return this.loadAsFileOrDirectory(candidate.bytes(), order);
  }

  findNodeModules(this: Pinned<PlainSearch<H>>, directory: Bytes): Pinned<Buf> | null {
    if (isText(basename(directory), "node_modules")) return null;
    const result = pinned(inside(directory, letters("node_modules")));
    return this.host.isDir(result.bytes()) ? result : null;
  }

  readManifest(this: Pinned<PlainSearch<H>>, directory: Bytes): Json | null {
    const path = pinned(inside(directory, letters("package.json")));
    if (!this.host.isFile(path.bytes())) return null;
    this.arena ??= true;
    const manifest = this.parseManifest;
    const cow = this.host.read(path.bytes());
    if (cow === null) return null;
    const json = manifest(this.host, cowDeref_U8s(cow));
    if (json === null) return null;
    return jsonAsObject(json) !== null ? json : null;
  }

  readExports(this: Pinned<PlainSearch<H>>, manifest: Json): ExportsEntry | null {
    this.arena ??= true;
    const json = getFirst(manifest, letters("exports"));
    if (json === null) return null;
    const root = buildExportsEntry(json);
    if (root.kind === ExportsEntryKind.Null) return null;
    return root;
  }

  findInExports(this: Pinned<PlainSearch<H>>, directory: Bytes, exports: ExportsEntry, subpath: Bytes): FoundCode {
    const result = caught(() => this.loadExported(directory, exports, subpath), ThrownFoundCode);
    if (!(result instanceof ThrownFoundCode)) return result;
    const failure = result.error;
    if (isText(extension(subpath), ".js") && subpath.length > 3) {
      let foundCode: FoundCode | ThrownFoundCode;
      try {
        const subpath2 = cut(subpath, 0, subpath.length - 3);
        foundCode = this.loadExported(directory, exports, subpath2);
      } catch (e) {
        if (!(e instanceof ThrownFoundCode)) throw e;
        foundCode = e;
      }
      if (!(foundCode instanceof ThrownFoundCode)) return foundCode;
    }
    if (isText(subpath, "./package.json")) return foundFile(inside(directory, letters("package.json")));
    return failure;
  }

  loadExported(this: Pinned<PlainSearch<H>>, directory: Bytes, exports: ExportsEntry, subpath: Bytes): FoundCode {
    const exports2 = resolveExports(exports, subpath, this.holds);
    let e: ThrownCodeFailure;
    if (exports2 instanceof ThrownCodeFailure) {
      e = exports2;
      throw new ThrownFoundCode({ kind: FoundCodeKind.NotFound, value: e.error });
    }
    const [key, path] = exports2;
    const relative = stripPrefixBytes(path.bytes(), PACKAGE_URL);
    if (relative === null) throw new ThrownFoundCode(foundCodeNotFound());
    const target = pinned(joinUnrooted(directory, relative));
    let kind: TargetKind;
    switch (key) {
      case KeyKind.Exact:
        kind = TargetKind.Exact;
        break;
      case KeyKind.Pattern:
        kind = TargetKind.Wildcard;
        break;
      default: {
        const order = this.orders.forKind(this.kind, true);
        const found = this.loadAsFileOrDirectory(target.bytes(), order);
        if (found === null) throw new ThrownFoundCode(foundCodeNotFound());
        return found;
      }
    }
    const loadTargetFile = this.loadTargetFile(target.bytes(), kind);
    let e2: ThrownCodeFailure;
    if (loadTargetFile instanceof ThrownCodeFailure) {
      e2 = loadTargetFile;
      throw new ThrownFoundCode({ kind: FoundCodeKind.NotFound, value: e2.error });
    }
    return foundFile(loadTargetFile);
  }

  loadTargetFile(this: Pinned<PlainSearch<H>>, target: Bytes, kind: TargetKind): Pinned<Buf> | ThrownCodeFailure {
    const directory = parentDirectory(target);
    if (!this.host.isDir(directory)) return new ThrownCodeFailure(CodeFailure.ModuleNotFound);
    if (this.host.isFile(target)) return Buf.of(target);
    const order = this.orders.forKind(this.kind, isInNodeModules(directory));
    const isDir = this.host.isDir(target);
    if (isDir && kind === TargetKind.Exact) return new ThrownCodeFailure(CodeFailure.UnsupportedDirectoryImport);
    if (isDir && kind === TargetKind.Wildcard) {
      const probeTargetExtensions = this.probeTargetExtensions(target, order, kind);
      if (probeTargetExtensions === null) return new ThrownCodeFailure(CodeFailure.UnsupportedDirectoryImport);
      return probeTargetExtensions;
    }
    const probeTargetExtensions = this.probeTargetExtensions(target, order, kind);
    if (probeTargetExtensions === null) return new ThrownCodeFailure(CodeFailure.ModuleNotFound);
    return probeTargetExtensions;
  }

  probeTargetExtensions(
    this: Pinned<PlainSearch<H>>,
    path: Bytes,
    extensions: Lasting<Pinned<Buf>[]>,
    target: TargetKind,
  ): Pinned<Buf> | null {
    const withExtension =
      target === TargetKind.Wildcard && extension(path).length === 0 ? this.findFileWithExtensionBuf(path, extensions) : null;
    return withExtension ?? this.findRewrittenFile(path);
  }

  loadAsFileOrDirectory(this: Pinned<PlainSearch<H>>, path: Bytes, extensions: Lasting<Pinned<Buf>[]>): FoundCode | null {
    const file = this.loadAsFileBuf(path, extensions);
    if (file !== null) return foundFile(file);
    const directory = withoutTrailingSlash(path);
    if (!this.host.isDir(directory)) return null;
    const manifest = this.readManifest(directory);
    const foundCode = manifest !== null ? this.loadFromMainFields(directory, manifest, extensions) : null;
    if (foundCode !== null) return foundCode;
    const loadAsIndexBuf = this.loadAsIndexBuf(directory, extensions);
    return loadAsIndexBuf !== null ? foundFile(loadAsIndexBuf) : null;
  }

  loadAsFile(this: Pinned<PlainSearch<H>>, path: Bytes, extensions: Lasting<Bytes[]>): Pinned<Buf> | null {
    const trimmed = withoutTrailingSlash(path);
    if (trimmed.length === 0 || endsWithText(trimmed, "/")) return null;
    if (!this.host.isDir(parentDirectory(trimmed))) return null;
    if (this.host.isFile(trimmed)) return Buf.of(trimmed);
    const hasTrailingSeparator = trimmed.length !== path.length;
    const withExtension = hasTrailingSeparator ? null : this.findFileWithExtension(trimmed, extensions);
    return withExtension ?? this.findRewrittenFile(trimmed) ?? this.findFileInAnotherCase(trimmed);
  }

  loadAsFileBuf(this: Pinned<PlainSearch<H>>, path: Bytes, extensions: Lasting<Pinned<Buf>[]>): Pinned<Buf> | null {
    const trimmed = withoutTrailingSlash(path);
    if (trimmed.length === 0 || endsWithText(trimmed, "/")) return null;
    if (!this.host.isDir(parentDirectory(trimmed))) return null;
    if (this.host.isFile(trimmed)) return Buf.of(trimmed);
    const hasTrailingSeparator = trimmed.length !== path.length;
    const withExtension = hasTrailingSeparator ? null : this.findFileWithExtensionBuf(trimmed, extensions);
    return withExtension ?? this.findRewrittenFile(trimmed) ?? this.findFileInAnotherCase(trimmed);
  }

  findFileInAnotherCase(this: Pinned<PlainSearch<H>>, path: Bytes): Pinned<Buf> | null {
    const directory = parentDirectory(path);
    const lastIndex = immutableLastIndexOfChar(path, ch("/"));
    if (lastIndex === null) return null;
    const name = cut(path, lastIndex + 1);
    const files = this.host.entries(directory)[0];
    const listed = files.all().find(item => eqIgnoreAsciiCase(item.bytes(), name)) ?? null;
    if (listed === null) return null;
    return inside(directory, listed.bytes());
  }

  loadAsIndex(this: Pinned<PlainSearch<H>>, directory: Bytes, extensions: Lasting<Bytes[]>): Pinned<Buf> | null {
    "use inline";
    return this.findFileWithExtension(inside(directory, letters("index")).bytes(), extensions);
  }

  loadAsIndexBuf(this: Pinned<PlainSearch<H>>, directory: Bytes, extensions: Lasting<Pinned<Buf>[]>): Pinned<Buf> | null {
    "use inline";
    return this.findFileWithExtensionBuf(inside(directory, letters("index")).bytes(), extensions);
  }

  loadFromMainFields(this: Pinned<PlainSearch<H>>, directory: Bytes, manifest: Json, extensions: Lasting<Pinned<Buf>[]>): FoundCode | null {
    const prefersMain = !(this.prefersModuleField && this.kind !== CodeImportKind.Require);
    const all: Lasting<Bytes[]> = [MAIN_FIELDS[0], MAIN_FIELDS[1], MAIN_FIELDS[2]];
    for (const field of all) {
      const value = nonEmptyStringProperty(manifest, field);
      if (value === null) continue;
      const isMain = isText(field, "main");
      const path = isMain
        ? this.loadFromMainField(directory, value, MAIN_FIELD_EXTENSIONS)
        : this.loadFromMainFieldBuf(directory, value, extensions);
      if (path === null) continue;
      if (isMain) return foundFile(path);
      const mainValue = nonEmptyStringProperty(manifest, letters("main"));
      const main =
        mainValue !== null
          ? this.loadFromMainField(directory, mainValue, MAIN_FIELD_EXTENSIONS)
          : this.loadAsIndex(directory, MAIN_FIELD_EXTENSIONS);
      return prefersMain
        ? foundFile(main ?? path)
        : { kind: FoundCodeKind.File, path, required: main, linksFollowed: false, hasSideEffects: false };
    }
    return null;
  }

  loadFromMainField(this: Pinned<PlainSearch<H>>, directory: Bytes, value: Bytes, extensions: Lasting<Bytes[]>): Pinned<Buf> | null {
    const target = pinned(preserveTrailingSlash(join(directory, value), value));
    const file = this.loadAsFile(target.bytes(), extensions);
    if (file !== null) return file;
    if (!this.host.isDir(target.bytes())) return null;
    return this.loadAsIndex(target.bytes(), extensions);
  }

  loadFromMainFieldBuf(
    this: Pinned<PlainSearch<H>>,
    directory: Bytes,
    value: Bytes,
    extensions: Lasting<Pinned<Buf>[]>,
  ): Pinned<Buf> | null {
    const target: Pinned<Buf> = preserveTrailingSlash(join(directory, value), value);
    const file = this.loadAsFileBuf(target.bytes(), extensions);
    if (file !== null) return file;
    if (!this.host.isDir(target.bytes())) return null;
    return this.loadAsIndexBuf(target.bytes(), extensions);
  }

  findRewrittenFile(this: Pinned<PlainSearch<H>>, path: Bytes): Pinned<Buf> | null {
    const lastIndex = immutableLastIndexOfChar(path, ch("/"));
    const baseStart = lastIndex !== null ? lastIndex + 1 : 0;
    const indexOfChar = immutableLastIndexOfChar(cut(path, baseStart), ch("."));
    if (indexOfChar === null) return null;
    const dot = baseStart + indexOfChar;
    const stem = cut(path, 0, dot);
    const extension = cut(path, dot);
    const keepsModuleExtensions = isInNodeModules(path) && !this.holds(AOT_CONDITION);
    if ((isText(extension, ".mjs") || isText(extension, ".cjs")) && keepsModuleExtensions) return null;
    return this.findFileWithExtension(stem, rewrittenExtensions(extension));
  }

  findFileWithExtension(this: Pinned<PlainSearch<H>>, stem: Bytes, extensions: Lasting<Bytes[]>): Pinned<Buf> | null {
    let best: usize | null = null;
    let top: usize | null = null;
    for (const extension of extensions) {
      const item = extension.length;
      if (top === null || orderOf(item, top) >= 0) {
        best = item;
        top = item;
      }
    }
    if (best === null) return null;
    const candidate = pinned(new Buf(stem.length + best));
    candidate.add(stem);
    for (const extension of extensions) {
      candidate.add(extension);
      if (this.host.isFile(candidate.bytes())) return candidate;
      candidate.truncate(stem.length);
    }
    return null;
  }

  findFileWithExtensionBuf(this: Pinned<PlainSearch<H>>, stem: Bytes, extensions: Lasting<Pinned<Buf>[]>): Pinned<Buf> | null {
    let best: usize | null = null;
    let top: usize | null = null;
    for (const extension of extensions) {
      const item = extension.length;
      if (top === null || orderOf(item, top) >= 0) {
        best = item;
        top = item;
      }
    }
    if (best === null) return null;
    const candidate = pinned(new Buf(stem.length + best));
    candidate.add(stem);
    for (const extension of extensions) {
      candidate.add(extension.bytes());
      if (this.host.isFile(candidate.bytes())) return candidate;
      candidate.truncate(stem.length);
    }
    return null;
  }
}

function foundFile(path: Pinned<Buf>): FoundCode {
  "use inline";
  return { kind: FoundCodeKind.File, path, required: null, linksFollowed: false, hasSideEffects: false };
}

function parsePackageSpecifier(specifier: Bytes): [Bytes, Pinned<Buf>] | null {
  const name = installedName(specifier);
  if (name === null) return null;
  const rest = cut(specifier, name.length);
  const versioned = stripPrefix(rest, "@");
  let rest2: Bytes;
  if (versioned === null) {
    rest2 = rest;
  } else {
    const slash = indexOfCharUsize(versioned, ch("/"));
    if ((slash !== null && slash === 0) || slash === null) rest2 = NOTHING;
    else rest2 = cut(versioned, slash);
  }
  if (rest2.length + 1 > SUBPATH_CAPACITY) return [name, new Buf()];
  return [name, concat(letters("."), rest2)];
}

function resolveExports(exports: ExportsEntry, subpath: Bytes, bytes: (a: Bytes) => boolean): [KeyKind, Pinned<Buf>] | ThrownCodeFailure {
  if (exports.kind === ExportsEntryKind.Invalid) return new ThrownCodeFailure(CodeFailure.InvalidPackageConfiguration);
  const exportsEntry = exports as ExportsEntry;
  let entry: [ExportsEntry, KeyKind, Bytes] | null;
  if (subpath.length === 1 && subpath[0] === ch(".")) {
    const exportsEntry = mainExport(exports);
    entry = exportsEntry !== null ? [exportsEntry, KeyKind.Exact, NOTHING] : null;
  } else {
    switch (exportsEntry.kind) {
      case ExportsEntryKind.Map: {
        const map = exportsEntry.value;
        if (keysStartWithDot(map)) {
          entry = findTableEntry(subpath, map);
          break;
        }
        entry = null;
        break;
      }
      case ExportsEntryKind.Target:
      case ExportsEntryKind.Array:
      case ExportsEntryKind.Null:
      case ExportsEntryKind.Invalid:
        entry = null;
        break;
    }
  }
  if (entry === null) return new ThrownCodeFailure(CodeFailure.PackagePathNotExported);
  const [value, key, matched] = entry;
  const target = pickTarget(value, bytes);
  let target2: Bytes;
  if (target !== null) {
    if (target instanceof ThrownCodeFailure) return target;
    target2 = target;
  } else {
    const result = new ThrownCodeFailure(CodeFailure.PackagePathNotExported);
    if (result instanceof ThrownCodeFailure) return result;
    target2 = result;
  }
  const path = resolveTargetText(target2, key, matched);
  if (path instanceof ThrownCodeFailure) return path;
  const path2 = decodeTargetPath(path);
  if (path2 instanceof ThrownCodeFailure) return path2;
  return [key, path2];
}

function mainExport(exports: ExportsEntry): ExportsEntry | null {
  switch (exports.kind) {
    case ExportsEntryKind.Target:
    case ExportsEntryKind.Array:
      return exports;
    case ExportsEntryKind.Map: {
      const map = exports.value;
      if (keysStartWithDot(map)) return valueForKey(map, letters("."));
      return exports;
    }
    case ExportsEntryKind.Null:
    case ExportsEntryKind.Invalid:
      return null;
  }
}

function keysStartWithDot(map: ExportsMap): boolean {
  "use inline";
  const first = map.entries.length > 0 ? map.entries[0] : null;
  return first !== null && startsWithText(first[0], ".");
}

function valueForKey(map: ExportsMap, key: Bytes): ExportsEntry | null {
  const entry = map.entries.find(item => isSame(item[0], key)) ?? null;
  if (entry === null) return null;
  return entry[1];
}

function findTableEntry(matchKey: Bytes, map: ExportsMap): [ExportsEntry, KeyKind, Bytes] | null {
  if (!endsWithText(matchKey, "/") && !containsChar(matchKey, ch("*"))) {
    const target = valueForKey(map, matchKey);
    if (target !== null) return [target, KeyKind.Exact, NOTHING];
  }
  const all = map.expansionKeys;
  let found: [ExportsEntry, KeyKind, Bytes] | null = null;
  for (const item of all) {
    const f = ([key, target]: [Bytes, ExportsEntry]): [ExportsEntry, KeyKind, Bytes] | null => {
      const expansionKey = matchExpansionKey(key, matchKey);
      if (expansionKey === null) return null;
      const [kind, subpath] = expansionKey;
      return [target, kind, subpath];
    };
    const exportsEntry = f(item);
    if (exportsEntry !== null) {
      found = exportsEntry;
      break;
    }
  }
  return found;
}

function matchExpansionKey(key: Bytes, matchKey: Bytes): [KeyKind, Bytes] | null {
  const star = indexOfCharUsize(key, ch("*"));
  if (star === null) {
    const rest = stripPrefixBytes(matchKey, key);
    if (rest === null) return null;
    return [KeyKind.Directory, rest];
  }
  const base = cut(key, 0, star);
  const trailer = cut(key, star + 1);
  const rest = stripPrefixBytes(matchKey, base);
  if (rest === null) return null;
  const subpath = stripSuffixBytes(rest, trailer);
  if (subpath === null) return null;
  return trailer.length === 0 || subpath.length !== 0 ? [KeyKind.Pattern, subpath] : null;
}

function pickTarget(value: ExportsEntry, bytes: (a: Bytes) => boolean): Bytes | ThrownCodeFailure | null {
  if (!isSafeToRecurse(init())) return new ThrownCodeFailure(CodeFailure.InvalidPackageConfiguration);
  switch (value.kind) {
    case ExportsEntryKind.Target:
      return value.value;
    case ExportsEntryKind.Null:
      return new ThrownCodeFailure(CodeFailure.PackagePathNotExported);
    case ExportsEntryKind.Array: {
      if (value.value.length === 0) return new ThrownCodeFailure(CodeFailure.PackagePathNotExported);
      const items = value.value;
      let found: Bytes | ThrownCodeFailure | null = null;
      for (const item of items) {
        const target = pickTarget(item, bytes);
        if (target !== null) {
          found = target;
          break;
        }
      }
      return found;
    }
    case ExportsEntryKind.Invalid:
      return new ThrownCodeFailure(CodeFailure.InvalidPackageTarget);
    case ExportsEntryKind.Map: {
      const map = value.value;
      const all = map.entries;
      let found: Bytes | ThrownCodeFailure | null = null;
      for (const item of all) {
        if (!bytes(item[0])) continue;
        const target = pickTarget(item[1], bytes);
        if (target !== null) {
          found = target;
          break;
        }
      }
      return found;
    }
  }
  unreachable();
}

function resolveTargetText(target: Bytes, key: KeyKind, subpath: Bytes): Pinned<Buf> | ThrownCodeFailure {
  if (PACKAGE_URL.length + target.length + subpath.length + JOIN_HEADROOM > MAX_PATH_BYTES)
    return new ThrownCodeFailure(CodeFailure.InvalidPackageTarget);
  if (key !== KeyKind.Pattern && subpath.length !== 0 && !endsWithText(target, "/"))
    return new ThrownCodeFailure(CodeFailure.InvalidModuleSpecifier);
  if (hasInvalidSubpathSegment(subpath)) return new ThrownCodeFailure(CodeFailure.InvalidModuleSpecifier);
  if (!startsWithText(target, "./") || hasInvalidSegment(target)) return new ThrownCodeFailure(CodeFailure.InvalidPackageTarget);
  const target2 = cowDeref_U8s(normalizeSlashes(target));
  const subpath2 = cowDeref_U8s(normalizeSlashes(subpath));
  const resolved = pinned(joinUnrooted(PACKAGE_URL, target2));
  if (hasInvalidSegment(resolved.bytes())) return new ThrownCodeFailure(CodeFailure.InvalidModuleSpecifier);
  if (key === KeyKind.Exact || key === KeyKind.Directory) return joinUnrooted(PACKAGE_URL, concat(target2, subpath2).bytes());
  const buf = substituteSubpath(resolved.bytes(), subpath2);
  const buf2 = buf !== null && !hasInvalidSegment(buf.bytes()) ? buf : null;
  if (buf2 === null) return new ThrownCodeFailure(CodeFailure.InvalidModuleSpecifier);
  return buf2;
}

function substituteSubpath(pattern: Bytes, subpath: Bytes): Pinned<Buf> | null {
  "use inline";
  return replacementSize(pattern, letters("*"), subpath) <= MAX_PATH_BYTES ? replaceOwned(pattern, letters("*"), subpath) : null;
}

function decodeTargetPath(path: Pinned<Buf>): Pinned<Buf> | ThrownCodeFailure {
  const char = containsChar(path.bytes(), ch("%"));
  let path2: Pinned<Buf>;
  if (char) {
    const buf = decodePath(path.bytes());
    if (buf === null) return new ThrownCodeFailure(CodeFailure.InvalidModuleSpecifier);
    path2 = buf;
  } else {
    path2 = path;
  }
  if (path2.length > 0 && (path2.room[path2.length - 1] === 47 || path2.room[path2.length - 1] === 92))
    return new ThrownCodeFailure(CodeFailure.UnsupportedDirectoryImport);
  return path2;
}

function decodePath(path: Bytes): Pinned<Buf> | null {
  "use inline";
  if (DECODE_PATH_TABLE.some(x => contains(path, x))) return null;
  return decodePercent(path);
}

function hasInvalidSegment(path: Bytes): boolean {
  "use inline";
  const separator = indexOfAny(path, SEPARATORS);
  if (separator !== null) return hasInvalidSubpathSegment(cut(path, separator + 1));
  return true;
}

function hasInvalidSubpathSegment(path: Bytes): boolean {
  const iterator = splitAny(path, SEPARATORS);
  let found: boolean = false;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (isInvalidSegment(next)) {
      found = true;
      break;
    }
  }
  return found;
}

function isInvalidSegment(segment: Bytes): boolean {
  const decoded = zeros(12);
  let len: usize = 0;
  let rest = segment;
  for (;;) {
    if (rest.length < 1) break;
    const first = rest[0];
    const after = cut(rest, 1);
    if (len === 12) return false;
    const escaped = rest.length >= 3 && rest[0] === ch("%") ? hexPairValue(rest[1], rest[2]) : null;
    decoded[len] = lower(escaped ?? first);
    len++;
    rest = escaped !== null ? cut(rest, 3) : after;
  }
  const x = cut(decoded, 0, len);
  if ((x.length === 1 && x[0] === ch(".")) || isText(x, "..") || isText(x, "node_modules")) return true;
  return false;
}

function decodePercent(text: Bytes): Pinned<Buf> | null {
  const decoded = pinned(new Buf(text.length));
  let rest = text;
  for (;;) {
    const percent = indexOfCharUsize(rest, ch("%"));
    if (percent === null) break;
    const x = cut(rest, percent + 1);
    if (x.length < 2) return null;
    const high = x[0];
    const low = x[1];
    const after = cut(x, 2);
    decoded.add(cut(rest, 0, percent));
    const pairValue = hexPairValue(high, low);
    if (pairValue === null) return null;
    decoded.push(pairValue);
    rest = after;
  }
  decoded.add(rest);
  return decoded;
}

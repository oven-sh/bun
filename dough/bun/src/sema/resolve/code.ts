"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, isSame } from "../../../rust/bytes.ts";
import { Formatter } from "../../../rust/formatting.ts";
import { Vec, isSameList, pinned } from "../../../rust/vec.ts";
import { Caches, ConfigCaches, DynCodeHostAsHost, Memo, Resolver, ScriptKind, jsonAsObject, scriptKindFromFileName } from "../../ahead.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { type FxHasher } from "../../model/rustc-hash.ts";
import { HashSet, Iter } from "../../model/std/collections/hash/set.ts";
import type { ImportSiteKind } from "../import-sites.ts";
import type { Json } from "../json.ts";
import type { DeclaredModuleType } from "../module-format.ts";
import type { HostModuleId } from "../program/code-graph.ts";
import type { Options } from "../resolve.ts";
import type { CodeHost } from "./code-host.ts";
import type { CodeManifest } from "./code/manifest.ts";
import type { CodeOptions } from "./code/options.ts";
import type { Session } from "../session.ts";
import { GuardedBy } from "../../threading/guarded.ts";
import { OfBytes4 } from "../../common/manuals.ts";

const FMT_TABLE_4: Inline<Lasting<usize[]>, 10> = [0, 15, 31, 53, 76, 100, 123, 144, 172, 199];

const FROM_SITE_TABLE: Inline<Lasting<CodeImportKind[]>, 15> = [1, 1, 1, 1, 1, 2, 1, 2, 2, 2, 1, 2, 1, 1, 2];

const FROM_SITE_TABLE_2: Inline<Lasting<CodeImportForm[]>, 15> = [0, 0, 0, 0, 0, 0, 1, 0, 2, 0, 2, 0, 2, 1, 0];

export function codeImportKindEq(self: CodeImportKind, other: CodeImportKind): boolean {
  return self === other;
}

function equalsCodeResolution(codeResolution: CodeResolution, codeResolution2: CodeResolution): boolean {
  switch (codeResolution.kind) {
    case CodeResolutionKind.File:
      return codeResolution2.kind === CodeResolutionKind.File && codeResolution.value.equals(codeResolution2.value);
    case CodeResolutionKind.HostModule:
      return codeResolution2.kind === CodeResolutionKind.HostModule && codeResolution.value === codeResolution2.value;
    case CodeResolutionKind.External:
      return (
        codeResolution2.kind === CodeResolutionKind.External &&
        isSame(codeResolution.specifier, codeResolution2.specifier) &&
        codeResolution.what === codeResolution2.what
      );
    case CodeResolutionKind.Erased:
      return codeResolution2.kind === CodeResolutionKind.Erased;
    case CodeResolutionKind.NotFound:
      return codeResolution2.kind === CodeResolutionKind.NotFound && codeResolution.value === codeResolution2.value;
  }
}

export function equalsComputedCandidate(computedCandidate: ComputedCandidate, computedCandidate2: ComputedCandidate): boolean {
  switch (computedCandidate.kind) {
    case ComputedCandidateKind.File:
      return computedCandidate2.kind === ComputedCandidateKind.File && computedCandidate.value.equals(computedCandidate2.value);
    case ComputedCandidateKind.HostModule:
      return computedCandidate2.kind === ComputedCandidateKind.HostModule && computedCandidate.value === computedCandidate2.value;
  }
}

function equalsComputedResolution(computedResolution: ComputedResolution, computedResolution2: ComputedResolution): boolean {
  switch (computedResolution.kind) {
    case ComputedResolutionKind.Candidates:
      return (
        computedResolution2.kind === ComputedResolutionKind.Candidates &&
        isSameList(computedResolution.candidates, computedResolution2.candidates, (x, y) => equalsComputedCandidate(x, y)) &&
        isSameList(computedResolution.spellings, computedResolution2.spellings, (x, y) => x.equals(y))
      );
    case ComputedResolutionKind.All:
      return (
        computedResolution2.kind === ComputedResolutionKind.All &&
        computedResolution.cause === computedResolution2.cause &&
        isSameList(computedResolution.hostModules, computedResolution2.hostModules, (x, y) => equalsComputedCandidate(x, y))
      );
  }
}

export function equalsSiteResolution(siteResolution: SiteResolution, siteResolution2: SiteResolution): boolean {
  switch (siteResolution.kind) {
    case SiteResolutionKind.Constant:
      return siteResolution2.kind === SiteResolutionKind.Constant && equalsCodeResolution(siteResolution.value, siteResolution2.value);
    case SiteResolutionKind.Computed:
      return siteResolution2.kind === SiteResolutionKind.Computed && equalsComputedResolution(siteResolution.value, siteResolution2.value);
  }
}

export function codeImportKindHash_24(self: CodeImportKind, state: Pinned<FxHasher>): void {
  state.writeIsize(self);
}

export const enum CodeImportKind {
  EntryPoint,
  Import,
  Require,
}

export function codeImportKindFromSite(kind: ImportSiteKind): CodeImportKind {
  return FROM_SITE_TABLE[kind.kind];
}

export function codeImportFormHash_45(self: CodeImportForm, state: Pinned<FxHasher>): void {
  state.writeIsize(self);
}

export const enum CodeImportForm {
  Static,
  Dynamic,
  ResolveOnly,
  Macro,
  WrittenByHost,
  /** The program doesn't load the file: a text of it may be the file's name. */
  Guess,
}

export function codeImportFormFromSite(kind: ImportSiteKind): CodeImportForm {
  return FROM_SITE_TABLE_2[kind.kind];
}

export class CodeRequest implements Value {
  constructor(
    readonly specifier: Bytes,
    readonly importer: Bytes,
    readonly directory: Bytes,
    readonly kind: CodeImportKind,
    readonly form: CodeImportForm,
  ) {}
}

export class ComputedCodeRequest implements Value {
  constructor(
    public prefix: Bytes,
    public suffix: Bytes,
    readonly importer: Bytes,
    readonly directory: Bytes,
    readonly kind: CodeImportKind,
    readonly form: CodeImportForm,
    readonly site: SiteOfComputedLoad,
  ) {}

  copy(): ComputedCodeRequest {
    return new ComputedCodeRequest(this.prefix, this.suffix, this.importer, this.directory, this.kind, this.form, this.site);
  }

  moved(): ComputedCodeRequest {
    return new ComputedCodeRequest(this.prefix, this.suffix, this.importer, this.directory, this.kind, this.form, this.site);
  }
}

export class SiteOfComputedLoad implements Value {
  constructor(
    readonly folder: Bytes,
    readonly typeAttribute: Bytes | null,
    readonly opensDatabase: boolean,
    readonly startsAtOwnFolder: boolean,
    readonly isWrittenInLoad: boolean,
  ) {}

  static default(): SiteOfComputedLoad {
    return new SiteOfComputedLoad(
      /* folder */ NOTHING,
      /* typeAttribute */ null,
      /* opensDatabase */ false,
      /* startsAtOwnFolder */ false,
      /* isWrittenInLoad */ false,
    );
  }
}

export function codeFailureFmt(self: CodeFailure, f: Formatter): true | null {
  "use inline";
  f.add(
    "ModuleNotFound PackageNotFound BuiltinModuleNotFound PackagePathNotExported PackageImportNotDefined InvalidModuleSpecifier InvalidPackageTarget InvalidPackageConfiguration UnsupportedDirectoryImport QueryString"
      .slice(FMT_TABLE_4[self])
      .split(" ")[0],
  );
  return true;
}

export const enum CodeFailure {
  ModuleNotFound,
  PackageNotFound,
  BuiltinModuleNotFound,
  PackagePathNotExported,
  PackageImportNotDefined,
  InvalidModuleSpecifier,
  InvalidPackageTarget,
  InvalidPackageConfiguration,
  UnsupportedDirectoryImport,
  QueryString,
}

export function codeFailureIsRefusalOfPackageJson(self: CodeFailure): boolean {
  "use inline";
  switch (self) {
    case CodeFailure.PackagePathNotExported:
    case CodeFailure.PackageImportNotDefined:
    case CodeFailure.InvalidModuleSpecifier:
    case CodeFailure.InvalidPackageTarget:
    case CodeFailure.InvalidPackageConfiguration:
    case CodeFailure.UnsupportedDirectoryImport:
      return true;
    default:
      return false;
  }
}

export const enum ExternalKind {
  UncompiledCode,
  HostValue,
}

export class CodeFile implements Value {
  constructor(
    readonly path: Bytes,
    readonly hostModule: HostModuleId | null,
    readonly required: Bytes | null,
  ) {}

  equals(codeFile: CodeFile): boolean {
    return (
      isSame(this.path, codeFile.path) &&
      this.hostModule === codeFile.hostModule &&
      (this.required === null || codeFile.required === null
        ? this.required === null && codeFile.required === null
        : isSame(this.required, codeFile.required))
    );
  }
}

export const enum CodeResolutionKind {
  File,
  HostModule,
  External,
  Erased,
  NotFound,
}
export type CodeResolution =
  | { readonly kind: CodeResolutionKind.File; readonly value: CodeFile }
  | { readonly kind: CodeResolutionKind.HostModule; readonly value: HostModuleId }
  | { readonly kind: CodeResolutionKind.External; readonly specifier: Bytes; readonly what: ExternalKind }
  | { readonly kind: CodeResolutionKind.Erased }
  | { readonly kind: CodeResolutionKind.NotFound; readonly value: CodeFailure };

export const enum ComputedUnknown {
  NoPattern,
  NoConstantPrefix,
  PackageImports,
  ConfigPaths,
  ExternalCandidate,
}

export const enum ComputedCandidateKind {
  File,
  HostModule,
}
export type ComputedCandidate =
  | { readonly kind: ComputedCandidateKind.File; readonly value: CodeFile }
  | { readonly kind: ComputedCandidateKind.HostModule; readonly value: HostModuleId };

export class ComputedSpelling implements Value {
  constructor(
    readonly text: Bytes,
    readonly candidate: u32,
  ) {}

  equals(computedSpelling: ComputedSpelling): boolean {
    return isSame(this.text, computedSpelling.text) && this.candidate === computedSpelling.candidate;
  }
}

export const enum ComputedResolutionKind {
  Candidates,
  All,
}
export type ComputedResolution =
  | {
      readonly kind: ComputedResolutionKind.Candidates;
      readonly candidates: Lasting<ComputedCandidate[]>;
      readonly spellings: Lasting<ComputedSpelling[]>;
    }
  | { readonly kind: ComputedResolutionKind.All; readonly cause: ComputedUnknown; readonly hostModules: Lasting<ComputedCandidate[]> };

export const enum SiteResolutionKind {
  Constant,
  Computed,
}
export type SiteResolution =
  | { readonly kind: SiteResolutionKind.Constant; readonly value: CodeResolution }
  | { readonly kind: SiteResolutionKind.Computed; readonly value: ComputedResolution };

export class CodeState implements Value {
  constructor(
    readonly host: CodeHost,
    readonly options: Pinned<CodeOptions>,
    readonly resolutions: Memo<CodeResolution>,
    readonly manifests: Memo<Pinned<CodeManifest> | null>,
    /** The nearest manifest at or above a directory that names its package. */
    readonly namedManifests: Memo<Pinned<CodeManifest> | null>,
    /** `aot_package_directory` of the files of a directory. */
    readonly aotPackageDirectories: Memo<Bytes | null>,
    /** `packageModuleType` of the files of a directory. */
    readonly packageModuleTypes: Memo<DeclaredModuleType>,
    readonly requiredFiles: Inline<Pinned<GuardedBy<Pinned<HashSet<Bytes, typeof OfBytes4>>, HashSet<Bytes, typeof OfBytes4>>>>,
    readonly filesFoundWithSideEffects: Inline<Pinned<GuardedBy<Pinned<HashSet<Bytes, typeof OfBytes4>>, HashSet<Bytes, typeof OfBytes4>>>>,
    readonly configs: Inline<Pinned<ConfigCaches>>,
  ) {}
}

export function resolverForCompile(
  session: Pinned<Session>,
  host: CodeHost,
  options: Pinned<Options>,
  code: Pinned<CodeOptions>,
): Resolver {
  const base = pinned(Caches.new(false));
  const caches = pinned(
    new Caches(base.packages, base.dirs, base.files, base.resolved, base.linkedPackages, /* manifestTexts */ Memo.new<Bytes | null>(false)),
  );
  const state = pinned(
    new CodeState(
      host,
      /* options */ code,
      /* resolutions */ Memo.new<CodeResolution>(false),
      /* manifests */ Memo.new<Pinned<CodeManifest> | null>(false),
      /* namedManifests */ Memo.new<Pinned<CodeManifest> | null>(false),
      /* aotPackageDirectories */ Memo.new<Bytes | null>(false),
      /* packageModuleTypes */ Memo.new<DeclaredModuleType>(false),
      /* requiredFiles */ GuardedBy.default<Pinned<HashSet<Bytes, typeof OfBytes4>>, HashSet<Bytes, typeof OfBytes4>>(() =>
        HashSet.default<Bytes, typeof OfBytes4>(OfBytes4),
      ).moved(),
      /* filesFoundWithSideEffects */ GuardedBy.default<Pinned<HashSet<Bytes, typeof OfBytes4>>, HashSet<Bytes, typeof OfBytes4>>(() =>
        HashSet.default<Bytes, typeof OfBytes4>(OfBytes4),
      ).moved(),
      /* configs */ ConfigCaches.new(false),
    ),
  );
  const base2 = pinned(Resolver.withTables(session, new DynCodeHostAsHost(host), options, false));
  return new Resolver(
    base2.session,
    base2.host,
    base2.options,
    caches,
    base2.ambiguousRoots.moved(),
    base2.links.moved(),
    base2.redirected.moved(),
    base2.redirect,
    /* code */ state,
  );
}

export function resolverCodeState(self: Pinned<Resolver>): Pinned<CodeState> {
  return self.code!;
}

export function resolverFilesRequiredInPlaceOfOthers(self: Pinned<Resolver>): Vec<Bytes> {
  using requiredFiles = resolverCodeState(self).requiredFiles.lock();
  const iterator: Pinned<Iter<Bytes>> = new Iter<Bytes>(requiredFiles.unsynchronizedValue.all.all(), 0);
  const all = pinned(new Vec<Bytes>());
  for (let next = iterator.next(); next !== null; next = iterator.next()) all.push(next);
  return all.moved();
}

export function resolverIsFoundWithSideEffects(self: Pinned<Resolver>, path: Bytes): boolean {
  const files = resolverCodeState(self).filesFoundWithSideEffects.lock();
  try {
    return files.unsynchronizedValue.has(path);
  } finally {
    files.drop();
  }
}

export function resolverCodeOptions(self: Pinned<Resolver>): Pinned<CodeOptions> {
  return resolverCodeState(self).options;
}

export function resolverCodeHost(self: Pinned<Resolver>): CodeHost {
  return resolverCodeState(self).host;
}

export function resolverConfigCaches(self: Pinned<Resolver>): Pinned<ConfigCaches> {
  return resolverCodeState(self).configs;
}

export function resolverReadManifestText(self: Pinned<Resolver>, path: Bytes): Cow<Bytes, Pinned<Buf>> | null {
  const texts = self.caches.manifestTexts;
  if (texts === null) return self.host.read(path);
  const known = texts.lookUp(path);
  if (known !== undefined) return known !== null ? { kind: CowKind.Borrowed, value: known } : null;
  const cow = self.host.read(path);
  const text = cow !== null ? self.keep(cowDeref_U8s(cow)) : null;
  const stored = texts.insert(path, text);
  return stored !== null ? { kind: CowKind.Borrowed, value: stored } : null;
}

export function isTypescriptFileName(path: Bytes): boolean {
  "use inline";
  const fileName = scriptKindFromFileName(path);
  if (fileName !== null && (fileName === ScriptKind.Ts || fileName === ScriptKind.Tsx)) return true;
  return false;
}

export function getFirst(json: Json, key: Bytes): Json | null {
  const bufs = jsonAsObject(json);
  if (bufs === null) return null;
  let entry: [Pinned<Buf>, Json] | null = null;
  for (const buf of bufs) {
    if (isSame(buf[0].bytes(), key)) {
      entry = buf;
      break;
    }
  }
  if (entry === null) return null;
  return entry[1];
}

export class ThrownCodeFailure implements Value {
  constructor(readonly error: CodeFailure) {}
}

export class ThrownComputedUnknown implements Value {
  constructor(readonly error: ComputedUnknown) {}
}

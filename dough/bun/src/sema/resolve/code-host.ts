"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, isSame } from "../../../rust/bytes.ts";
import { Ref } from "../../../rust/core.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import type { RuntimeHost } from "../../aot/load/runtime-host.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import type { DynAny } from "../../model/core/any.ts";
import type { DiskWithBuiltinModules } from "../../runtime/code-resolver-testing.ts";
import type { Interner } from "../atom.ts";
import type { BoundInInArena } from "../bind/index.ts";
import type { FileAnalysis } from "../file-analysis.ts";
import type { Decisions } from "../fold.ts";
import type { CallId, ExprId } from "../hir.ts";
import type { HostValue } from "../hir-from-data.ts";
import type { Json } from "../json.ts";
import type { DeclaredModuleType, ModuleFormat } from "../module-format.ts";
import type { FileInInArena } from "../node.ts";
import type { HostLoader, HostModuleId } from "../program/code-graph.ts";
import { type FileStamp, type ParseOptions, type ScriptKind, normalizeSlashes, parentDirectory } from "../resolve.ts";
import {
  CodeFailure,
  type CodeImportKind,
  type CodeRequest,
  type ComputedCodeRequest,
  type ExternalKind,
  type SiteResolution,
} from "./code.ts";
import type { TranspileSettings } from "./code/config.ts";
import { findFilePlainly, joinUnrooted } from "./code/search.ts";

export abstract class CodeHost {
  abstract parseRuntimePackageJson(b: Bytes): Json | null;
  abstract parseRuntimeTsconfig(b: Bytes): Json | null;
  abstract resolveCode(a: CodeRequest): HostResolution;
  abstract findCodeFile(a: FileSearch): FoundCode;
  abstract resolveRuntimeModule(a: Bytes): HostResolution;
  abstract isNameForTranspilerAlone(a: Bytes): boolean;
  abstract leavesToRunTime(a: Bytes): boolean;
  abstract namesFileWithSideEffects(a: Bytes, b: Bytes, c: Bytes): boolean;
  abstract leavesPackagesOutside(): boolean;
  abstract noteGuessesLeftOut(a: Bytes | null): void;
  abstract isCode(a: Bytes): boolean;
  abstract isDataFile(a: Bytes, b: CodeImportKind, c: Bytes | null): boolean;
  abstract noteFileLeftOut(a: Pinned<ComputedCodeRequest>, b: Bytes, c: boolean): void;
  abstract noteTypedFile(a: Pinned<ComputedCodeRequest>, b: Bytes): void;
  abstract standsForTextThatCannotBeRead(a: DynAny): boolean;
  abstract kindOfFileMissingAtBuild(): ExternalKind | null;
  abstract createModuleFromDataUrl(a: Bytes): Pinned<Buf> | null;
  abstract createFileOfDatabase(a: Bytes): Pinned<Buf> | null;
  abstract holdsModulesWithQueries(): boolean;
  abstract hasLoaderAtRunTime(): boolean;
  abstract typesAskedWhereOptionsAreUnread(a: Bytes): Lasting<Bytes[]>;
  abstract addModuleWithQuery(a: Bytes, b: Bytes, c: CodeImportKind): Pinned<Buf> | null;
  abstract fileOfModule(a: Bytes): Bytes;
  abstract directoryOf(a: Bytes): Cow<Bytes, Pinned<Buf>>;
  abstract isGivenInMemory(a: Bytes): boolean;
  abstract directoryOfDynamicImports(a: Bytes): Cow<Bytes, Pinned<Buf>>;
  abstract findRuntimeModules(a: Bytes, b: Bytes): Pinned<Vec<HostResolution>>;
  abstract compilerDeclarations(): Pinned<Vec<Pinned<Buf>>>;
  abstract declarationsBesideBunTypes(a: boolean): Pinned<Vec<Pinned<Buf>>>;
  abstract declarationsInPlaceOfBunTypes(): Pinned<Buf> | null;
  abstract typeRootInPlaceOfBunTypes(): Pinned<Buf> | null;
  abstract errorsWithBunTypes(): Lasting<[Pinned<Buf>, u32][]> | null;
  abstract loaderOf(a: Pinned<LoaderRequest>): u8;
  abstract loadsAsCode(a: Bytes, b: u8): boolean;
  abstract readCode(a: Bytes): CodeRead;
  abstract isReadByPlugin(a: Bytes): boolean;
  abstract finishDeferredReads(): Pinned<Vec<[Pinned<Buf>, Cow<Bytes, Pinned<Buf>>]>>;
  abstract canReadInBackground(a: Bytes, b: u8): boolean;
  abstract startBackgroundReads(a: Lasting<Bytes[]>): boolean;
  abstract readsInBackgroundAfterLoad(): boolean;
  abstract readInBackground(a: Bytes): void;
  abstract isPluginSource(a: Bytes): boolean;
  abstract loaderOfCodeInPlaceOfTypedFile(a: Bytes): u8 | null;
  abstract mayLoadFilesAgain(): boolean;
  abstract loaderOfModuleForm(a: Bytes): u8 | null;
  abstract isLibraryFile(a: Bytes): boolean;
  abstract mayAnyFileBecomeMainModule(): boolean;
  abstract mayStartWorkers(): boolean;
  abstract isSeenOnlyByName(a: Bytes): boolean;
  abstract objectPrototypeTakesNames(): boolean;
  abstract hoistsTopLevelVariables(a: Bytes): boolean;
  abstract isEvaluatedText(a: Bytes): boolean;
  abstract parseCode(b: Pinned<CodeParseRequest>, c: Bytes, d: Pinned<Interner>): Pinned<ParsedCode>;
  abstract runMacros(b: Pinned<Interner>, c: MacroRequest, d: Ref<DynAny | null>): Lasting<[u32, HostValue][]>;
  abstract transformTreeBeforeBinding(b: Pinned<Interner>, c: Pinned<EarlyTransformRequest>, d: Ref<DynAny | null>): boolean;
  abstract transformTree(b: Pinned<Interner>, c: Pinned<TransformRequest>, d: Ref<DynAny | null>): TreeChange;
  abstract findSettledEvals(a: Pinned<FileInInArena>, b: Pinned<BoundInInArena>, c: Pinned<Interner>): Pinned<Vec<u32>>;
  abstract copyFactories(
    b: Pinned<Interner>,
    c: Pinned<FileInInArena>,
    d: Pinned<BoundInInArena>,
    e: Pinned<Decisions>,
    f: Ref<DynAny | null>,
  ): TreeChange;
  abstract finishFile(a: Pinned<FinishedFile>, b: Ref<DynAny | null>): Pinned<Vec<HostResolution>>;
  abstract followsImportsOnRequest(): boolean;
  abstract chooseImportsToFollow(a: Lasting<ParsedFile[]>): Pinned<Vec<[u32, Pinned<Buf>]>>;
  abstract read(a: Bytes): Cow<Bytes, Pinned<Buf>> | null;
  abstract readSource(a: Bytes): Cow<Bytes, Pinned<Buf>>;
  abstract isSeenInPart(a: Bytes): boolean;
  abstract readPartSeenByEveryFile(a: Bytes): Cow<Bytes, Pinned<Buf>>;
  abstract isSeenByEveryFile(a: Bytes, b: u32): boolean;
  abstract origin(a: Bytes): usize;
  abstract takeUnreadable(): Pinned<Vec<Pinned<Buf>>>;
  abstract fileStamp(a: Bytes): FileStamp | null;
  abstract isFile(a: Bytes): boolean;
  abstract isDir(a: Bytes): boolean;
  abstract realpath(a: Bytes): Pinned<Buf>;
  abstract listDir(a: Bytes): Pinned<Vec<Pinned<Buf>>>;
  abstract entries(a: Bytes): [Pinned<Vec<Pinned<Buf>>>, Pinned<Vec<Pinned<Buf>>>];
  abstract isCaseSensitive(): boolean;
  abstract scriptKind(a: Bytes): ScriptKind | null;
  abstract extraFileExtensions(): Lasting<[Pinned<Buf>, ScriptKind][]>;
  abstract scriptsOfPage(a: Bytes): Pinned<Vec<Pinned<Buf>>>;
  abstract parse(b: Bytes, c: Bytes, d: Pinned<Interner>, e: ParseOptions): Pinned<FileInInArena>;
  abstract parseTopLevel(b: Bytes, c: Bytes, d: Pinned<Interner>, e: ParseOptions): Pinned<FileInInArena> | null;
  abstract parsePackageJson(b: Bytes): Json | null;
  abstract extendedConfig(a: Bytes): DynAny | null;
  abstract cacheExtendedConfig(a: Bytes, b: () => DynAny): void;
  abstract sharedPaths(a: Pinned<Vec<[Pinned<Buf>, Pinned<Vec<Pinned<Buf>>>]>>): Pinned<Vec<[Pinned<Buf>, Pinned<Vec<Pinned<Buf>>>]>>;
  abstract parallel(a: usize, b: (a: usize) => void): void;
  abstract parallelWhile(a: usize, b: (a: usize) => void, c: () => void): void;
  abstract runRegionsInline(a: () => void): void;
  abstract isSingleThreaded(): boolean;
  abstract endsTheProcess(a: boolean): boolean;
  abstract helpersNow(): usize | null;
  abstract withHelpers(a: usize, b: usize, c: (a: usize) => void): void;
  abstract loaded(): void;
  abstract threads(): usize;
  abstract logStepsOfLoad(): ((a: string) => void) | null;
  abstract ioPool(): true | null;
}

export function findCodeFile(self: Pinned<RuntimeHost>, search: FileSearch): FoundCode {
  return findFilePlainly(self, search);
}

export function isNameForTranspilerAlone<Self>(self: Self, specifier: Bytes): boolean {
  return false;
}

export function leavesToRunTime<Self>(self: Self, path: Bytes): boolean {
  return false;
}

/** True if `entry`, from the "sideEffects" list of the manifest in `directory`, names `path`. */
export function namesFileWithSideEffects<Self>(self: Self, directory: Bytes, entry: Bytes, path: Bytes): boolean {
  const buffer = pinned(joinUnrooted(directory, cowDeref_U8s(normalizeSlashes(entry))));
  return isSame(buffer.bytes(), path);
}

export function leavesPackagesOutside<Self>(self: Self): boolean {
  return false;
}

/** True if the file, which has no known extension, parses as code. */
export function isCode<Self>(self: Self, path: Bytes): boolean {
  return true;
}

export function isDataFile<Self>(self: Self, path: Bytes, kind: CodeImportKind, typeAttribute: Bytes | null): boolean {
  return false;
}

export function standsForTextThatCannotBeRead<Self>(self: Self, payload: DynAny): boolean {
  return false;
}

export function kindOfFileMissingAtBuild<Self>(self: Self): ExternalKind | null {
  return null;
}

export function createModuleFromDataUrl<Self>(self: Self, url: Bytes): Pinned<Buf> | null {
  return null;
}

export function createFileOfDatabase<Self>(self: Self, specifier: Bytes): Pinned<Buf> | null {
  return null;
}

export function holdsModulesWithQueries<Self>(self: Self): boolean {
  return false;
}

export function hasLoaderAtRunTime<Self>(self: Self): boolean {
  return false;
}

export function typesAskedWhereOptionsAreUnread<Self>(self: Self, path: Bytes): Lasting<Bytes[]> {
  return [];
}

export function addModuleWithQuery<Self>(self: Self, path: Bytes, query: Bytes, kind: CodeImportKind): Pinned<Buf> | null {
  return null;
}

export function fileOfModule<Self>(self: Self, path: Bytes): Bytes {
  return path;
}

export function directoryOf<Self>(self: Self, path: Bytes): Cow<Bytes, Pinned<Buf>> {
  return { kind: CowKind.Borrowed, value: parentDirectory(path) };
}

export function isGivenInMemory<Self>(self: Self, path: Bytes): boolean {
  return false;
}

export function directoryOfDynamicImports<Self>(self: Self, path: Bytes): Cow<Bytes, Pinned<Buf>> {
  return directoryOf(self, path);
}

export function findRuntimeModules(self: Pinned<RuntimeHost>, prefix: Bytes, suffix: Bytes): Vec<HostResolution> {
  return new Vec<HostResolution>();
}

export function compilerDeclarations<Self>(self: Self): Vec<Pinned<Buf>> {
  return new Vec<Pinned<Buf>>();
}

export function declarationsBesideBunTypes<Self>(self: Self, areInstalled: boolean): Vec<Pinned<Buf>> {
  return new Vec<Pinned<Buf>>();
}

export function declarationsInPlaceOfBunTypes<Self>(self: Self): Pinned<Buf> | null {
  return null;
}

export function typeRootInPlaceOfBunTypes<Self>(self: Self): Pinned<Buf> | null {
  return null;
}

export function errorsWithBunTypes<Self>(self: Self): Lasting<[Pinned<Buf>, u32][]> | null {
  return null;
}

export function loaderOf<Self>(self: Self, request: Pinned<LoaderRequest>): HostLoader {
  return 0;
}

export function loadsAsCode<Self>(self: Self, path: Bytes, loader: HostLoader): boolean {
  return true;
}

export function readCode<Self extends { readSource(path: Bytes): Cow<Bytes, Pinned<Buf>> }>(self: Self, path: Bytes): CodeRead {
  return { kind: CodeReadKind.Text, value: self.readSource(path) };
}

export function isReadByPlugin<Self>(self: Self, path: Bytes): boolean {
  return false;
}

export function finishDeferredReads<Self>(self: Self): Vec<[Pinned<Buf>, Cow<Bytes, Pinned<Buf>>]> {
  return new Vec<[Pinned<Buf>, Cow<Bytes, Pinned<Buf>>]>();
}

export function canReadInBackground<Self>(self: Self, path: Bytes, loader: HostLoader): boolean {
  return false;
}

export function startBackgroundReads<Self>(self: Self, paths: Lasting<Bytes[]>): boolean {
  return false;
}

export function readsInBackgroundAfterLoad<Self>(self: Self): boolean {
  return false;
}

export function isPluginSource<Self>(self: Self, path: Bytes): boolean {
  return false;
}

export function loaderOfCodeInPlaceOfTypedFile<Self>(self: Self, path: Bytes): HostLoader | null {
  return null;
}

/** A file that has run may be read from disk and run again. The host knows once every file is finished. */
export function mayLoadFilesAgain<Self>(self: Self): boolean {
  return false;
}

/** The loader under which the file is an ES module beside the CommonJS file at its path. */
export function loaderOfModuleForm<Self>(self: Self, path: Bytes): HostLoader | null {
  return null;
}

export function isLibraryFile<Self>(self: Self, path: Bytes): boolean {
  return false;
}

export function mayAnyFileBecomeMainModule<Self>(self: Self): boolean {
  return false;
}

export function mayStartWorkers<Self>(self: Self): boolean {
  return false;
}

export function isSeenOnlyByName<Self>(self: Self, path: Bytes): boolean {
  return false;
}

export function objectPrototypeTakesNames<Self>(self: Self): boolean {
  return false;
}

export function hoistsTopLevelVariables<Self>(self: Self, path: Bytes): boolean {
  return false;
}

export function isEvaluatedText<Self>(self: Self, path: Bytes): boolean {
  return false;
}

export function runMacros<Self>(
  self: Self,
  atoms: Pinned<Interner>,
  request: MacroRequest,
  payload: Ref<DynAny | null>,
): Lasting<[ExprId, HostValue][]> {
  return [];
}

export function transformTreeBeforeBinding<Self>(
  self: Self,
  atoms: Pinned<Interner>,
  request: Pinned<EarlyTransformRequest>,
  payload: Ref<DynAny | null>,
): boolean {
  return false;
}

export function transformTree<Self>(
  self: Self,
  atoms: Pinned<Interner>,
  request: Pinned<TransformRequest>,
  payload: Ref<DynAny | null>,
): TreeChange {
  return TreeChange.Unchanged;
}

export function findSettledEvals<Self>(
  self: Self,
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  atoms: Pinned<Interner>,
): Vec<CallId> {
  return new Vec<u32>();
}

/** Writes the copies of factories into a tree. See `hir::CopiedFactory`. */
export function copyFactories<Self>(
  self: Self,
  atoms: Pinned<Interner>,
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  decisions: Pinned<Decisions>,
  payload: Ref<DynAny | null>,
): TreeChange {
  return TreeChange.Unchanged;
}

export function finishFile(self: DiskWithBuiltinModules, request: Pinned<FinishedFile>, payload: Ref<DynAny | null>): Vec<HostResolution> {
  return new Vec<HostResolution>();
}

export function followsImportsOnRequest<Self>(self: Self): boolean {
  return false;
}

export function chooseImportsToFollow<Self>(self: Self, files: Lasting<ParsedFile[]>): Vec<[u32, Pinned<Buf>]> {
  return new Vec<[u32, Pinned<Buf>]>();
}

export class EnclosingPackage implements Value {
  constructor(readonly directory: Bytes) {}
}

export const enum DeclaredSideEffectsKind {
  Unspecified,
  None,
  Listed,
}
export type DeclaredSideEffects =
  | { readonly kind: DeclaredSideEffectsKind.Unspecified }
  | { readonly kind: DeclaredSideEffectsKind.None }
  | { readonly kind: DeclaredSideEffectsKind.Listed; readonly directory: Bytes; readonly entries: Lasting<Bytes[]> };

export const enum CodeReadKind {
  Text,
  Deferred,
}
export type CodeRead =
  { readonly kind: CodeReadKind.Text; readonly value: Cow<Bytes, Pinned<Buf>> } | { readonly kind: CodeReadKind.Deferred };

export class FileSearch implements Value {
  constructor(
    readonly directory: Bytes,
    readonly specifier: Bytes,
    readonly kind: CodeImportKind,
    readonly prefersModuleField: boolean,
  ) {}
}

export const enum FoundCodeKind {
  File,
  External,
  NotFound,
}
export type FoundCode =
  | {
      readonly kind: FoundCodeKind.File;
      readonly path: Pinned<Buf>;
      readonly required: Pinned<Buf> | null;
      readonly linksFollowed: boolean;
      readonly hasSideEffects: boolean;
    }
  | { readonly kind: FoundCodeKind.External; readonly value: Pinned<Buf> }
  | { readonly kind: FoundCodeKind.NotFound; readonly value: CodeFailure };

export function foundCodeNotFound(): FoundCode {
  return { kind: FoundCodeKind.NotFound, value: CodeFailure.ModuleNotFound };
}

export const enum HostResolutionKind {
  Unclaimed,
  Path,
  ModuleSource,
  Module,
  External,
  Erased,
}
export type HostResolution =
  | { readonly kind: HostResolutionKind.Unclaimed }
  | { readonly kind: HostResolutionKind.Path; readonly value: Pinned<Buf> }
  | { readonly kind: HostResolutionKind.ModuleSource; readonly module: HostModuleId; readonly path: Pinned<Buf> }
  | { readonly kind: HostResolutionKind.Module; readonly value: HostModuleId }
  | { readonly kind: HostResolutionKind.External; readonly specifier: Pinned<Buf>; readonly what: ExternalKind }
  | { readonly kind: HostResolutionKind.Erased };

export class LoaderRequest implements Value {
  constructor(
    public path: Bytes,
    readonly kind: CodeImportKind,
    readonly isLinkedByBundler: boolean,
    readonly typeAttribute: Bytes | null,
    readonly embedAttribute: Bytes | null,
  ) {}
}

export class CodeParseRequest implements Value {
  constructor(
    public path: Bytes,
    readonly loader: HostLoader,
    readonly options: ParseOptions,
    readonly readsJsdoc: boolean,
    readonly settings: Pinned<TranspileSettings>,
    readonly declaredModuleType: DeclaredModuleType,
  ) {}
}

export class ParsedCode implements Value {
  constructor(
    readonly hir: Pinned<FileInInArena>,
    readonly hostValues: Lasting<[ExprId, HostValue][]>,
    public payload: DynAny | null,
  ) {}
}

export class MacroRequest implements Value {
  constructor(
    readonly hir: Pinned<FileInInArena>,
    readonly analysis: Pinned<FileAnalysis>,
  ) {}
}

export class EarlyTransformRequest implements Value {
  constructor(
    public path: Bytes,
    readonly hir: Pinned<FileInInArena>,
    readonly moduleFormat: ModuleFormat,
    readonly takesImportStatements: boolean,
    readonly settings: Pinned<TranspileSettings>,
    readonly importMetaMain: boolean | null,
  ) {}
}

export class TransformRequest implements Value {
  constructor(
    public path: Bytes,
    readonly hir: Pinned<FileInInArena>,
    readonly bound: Pinned<BoundInInArena>,
    readonly analysis: Pinned<FileAnalysis>,
    readonly settings: Pinned<TranspileSettings>,
    readonly importMetaMain: boolean | null,
  ) {}
}

export const enum TreeChange {
  Unchanged,
  Changed,
  ChangedAndUnfinished,
}

export class FinishedFile implements Value {
  constructor(
    public path: Bytes,
    readonly hir: Pinned<FileInInArena>,
    readonly bound: Pinned<BoundInInArena>,
    readonly analysis: Pinned<FileAnalysis>,
    readonly atoms: Pinned<Interner>,
    readonly resolutions: Lasting<SiteResolution[]>,
  ) {}
}

export class ParsedFile implements Value {
  constructor(
    readonly file: Pinned<FinishedFile>,
    readonly payload: DynAny | null,
    readonly version: u32,
  ) {}
}

export class ThrownFoundCode {
  constructor(readonly error: FoundCode) {}
}

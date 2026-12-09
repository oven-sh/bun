"use on demand";
import { Buf, concat } from "../../rust/buf.ts";
import { type Bytes, NOTHING, endsWith, endsWithText, isSame, isText, startsWith } from "../../rust/bytes.ts";
import { Ref, caught, unreachable } from "../../rust/core.ts";
import { formatted } from "../../rust/formatting.ts";
import { asUtf8 } from "../../rust/highway.ts";
import { positionFrom } from "../../rust/lists.ts";
import { boxed } from "../../rust/pointers.ts";
import { Vec, mappedList, pinned, vecOf } from "../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { Target } from "../ast/target.ts";
import { ThrownJsError } from "../bun-core/global.ts";
import { isNonEmptyField, split, splitOnceChar } from "../bun-core/string/immutable.ts";
import { fileFinderFind, newFileFinder } from "../bundler/aot/services.ts";
import { OfBuf } from "../common/manuals.ts";
import { dropDisk } from "../common/members.ts";
import { jsGlobalObjectThrow } from "../jsc/jsglobal-object.ts";
import type { VirtualMachine } from "../jsc/virtual-machine.ts";
import type { Cow } from "../model/alloc/borrow.ts";
import { allocSliceCopy } from "../model/alloc/mimalloc-arena.ts";
import type { DynAny } from "../model/core/any.ts";
import { Debug } from "../model/core/fmt.ts";
import { getThreadCount } from "../model/core/util.ts";
import { bunVm } from "../model/jsc/js-global-object.ts";
import { HashMap } from "../model/std/collections/hash/map.ts";
import { toNativeInPlace, withoutTrailingSep } from "../paths/index.ts";
import { Alias, BUN_ALIASES } from "../resolve-builtins/hardcoded-module.ts";
import type { Resolver } from "../resolver/resolver.ts";
import { BUNDLED } from "./cli/typescript-libs.ts";
import { dropDiskWithBuiltinModules } from "./members.ts";
import { Interner, type SemaAtom } from "../sema/atom.ts";
import type { BoundInInArena } from "../sema/bind/index.ts";
import { FileOrigin } from "../sema/check/aot/diagnostic-effect.ts";
import {
  type BuildDiagnostic,
  CompileRequest,
  type EntryPointFailure,
  EntryPointFailureKind,
  type EntryPoints,
  EntryPointsKind,
  type LoadFailure,
  type LoadedProgram,
  ThrownLoadFailure,
} from "../sema/driver/compile.ts";
import { loadProgram } from "../sema/driver/compile/load.ts";
import { Disk, fromArgument, fromNative, toNative } from "../sema/driver/host.ts";
import { LibsKind } from "../sema/driver/index.ts";
import { type Constant, ConstantKind, type Decisions } from "../sema/fold.ts";
import { FoldInputs } from "../sema/fold/define-trie.ts";
import { Define, DefinePath, type DefineRoot, DefineRootKind, DefineValueKind, FoldOptions } from "../sema/fold/inputs.ts";
import type { HostValue } from "../sema/hir-from-data.ts";
import { type ImportSite, ImportSpecifierKind } from "../sema/import-sites.ts";
import { type Json, JsonKind, jsonStringify } from "../sema/json.ts";
import type { ModuleFormat } from "../sema/module-format.ts";
import type { FileInInArena } from "../sema/node.ts";
import type { FileId, Files } from "../sema/program.ts";
import {
  type CodeAnswer,
  CodeAnswerKind,
  type CompiledModule,
  ComputedTargetsKind,
  type FileRole,
  type HostModuleId,
  filesCompiled,
  filesIsCompiled,
} from "../sema/program/code-graph.ts";
import {
  DynHost,
  type FileStamp,
  Options,
  type ParseOptions,
  ScriptKind,
  basename,
  fileStamp,
  helpersNow,
  inside,
  isSeenByEveryFile,
  isSeenInPart,
  isSingleThreaded,
  logStepsOfLoad,
  origin,
  parentDirectory,
  parseTopLevel,
  readPartSeenByEveryFile,
  scriptKindFromFileName,
} from "../sema/resolve.ts";
import {
  type CodeFailure,
  CodeImportForm,
  CodeImportKind,
  type CodeRequest,
  type ComputedCandidate,
  ComputedCandidateKind,
  ComputedCodeRequest,
  type ComputedResolution,
  ComputedResolutionKind,
  type ComputedUnknown,
  type ExternalKind,
  SiteOfComputedLoad,
  codeFailureFmt,
  codeImportKindFromSite,
  resolverForCompile,
} from "../sema/resolve/code.ts";
import {
  CodeHost,
  type CodeParseRequest,
  type CodeRead,
  type EarlyTransformRequest,
  type FileSearch,
  type FinishedFile,
  type FoundCode,
  type HostResolution,
  HostResolutionKind,
  type LoaderRequest,
  type MacroRequest,
  type ParsedCode,
  type ParsedFile,
  type TransformRequest,
  type TreeChange,
  addModuleWithQuery,
  canReadInBackground,
  chooseImportsToFollow,
  compilerDeclarations,
  copyFactories,
  createFileOfDatabase,
  createModuleFromDataUrl,
  declarationsBesideBunTypes,
  declarationsInPlaceOfBunTypes,
  directoryOf,
  directoryOfDynamicImports,
  errorsWithBunTypes,
  fileOfModule,
  findSettledEvals,
  finishDeferredReads,
  finishFile,
  followsImportsOnRequest,
  hasLoaderAtRunTime,
  hoistsTopLevelVariables,
  holdsModulesWithQueries,
  isCode,
  isDataFile,
  isEvaluatedText,
  isGivenInMemory,
  isLibraryFile,
  isNameForTranspilerAlone,
  isPluginSource,
  isReadByPlugin,
  isSeenOnlyByName,
  kindOfFileMissingAtBuild,
  leavesPackagesOutside,
  leavesToRunTime,
  loaderOf,
  loaderOfCodeInPlaceOfTypedFile,
  loaderOfModuleForm,
  loadsAsCode,
  mayAnyFileBecomeMainModule,
  mayLoadFilesAgain,
  mayStartWorkers,
  namesFileWithSideEffects,
  objectPrototypeTakesNames,
  readCode,
  readsInBackgroundAfterLoad,
  runMacros,
  standsForTextThatCannotBeRead,
  startBackgroundReads,
  transformTree,
  transformTreeBeforeBinding,
  typeRootInPlaceOfBunTypes,
  typesAskedWhereOptionsAreUnread,
} from "../sema/resolve/code-host.ts";
import { resolverResolveComputedCode } from "../sema/resolve/code/computed.ts";
import { AOT_CONDITION, CodeOptions } from "../sema/resolve/code/options.ts";
import { Session } from "../sema/session.ts";
import { GuardedBy2 } from "../threading/guarded.ts";

class CodeExternalKindAsDebug extends Debug {
  constructor(readonly it: Gc<Ref<ExternalKind>>) {
    super();
  }
}

class CodeFailureAsDebug extends Debug {
  constructor(readonly it: Gc<Ref<CodeFailure>>) {
    super();
  }
}

class CompileEntryPointFailureAsDebug extends Debug {
  constructor(readonly it: Gc<Ref<EntryPointFailure>>) {
    super();
  }
}

class ComputedUnknownAsDebug extends Debug {
  constructor(readonly it: Gc<Ref<ComputedUnknown>>) {
    super();
  }
}

export class DiskWithBuiltinModulesAsCodeHost extends CodeHost {
  constructor(readonly it: Gc<Ref<DiskWithBuiltinModules>>) {
    super();
  }

  parseRuntimePackageJson(b: Bytes): Json | null {
    return this.it.value.parseRuntimePackageJson(b);
  }

  parseRuntimeTsconfig(b: Bytes): Json | null {
    return this.it.value.parseRuntimeTsconfig(b);
  }

  resolveCode(a: CodeRequest): HostResolution {
    return this.it.value.resolveCode(a);
  }

  findCodeFile(a: FileSearch): FoundCode {
    return this.it.value.findCodeFile(a);
  }

  resolveRuntimeModule(a: Bytes): HostResolution {
    return this.it.value.resolveRuntimeModule(a);
  }

  isNameForTranspilerAlone(a: Bytes): boolean {
    return isNameForTranspilerAlone<DiskWithBuiltinModules>(this.it.value, a);
  }

  leavesToRunTime(a: Bytes): boolean {
    return leavesToRunTime<DiskWithBuiltinModules>(this.it.value, a);
  }

  namesFileWithSideEffects(a: Bytes, b: Bytes, c: Bytes): boolean {
    return namesFileWithSideEffects<DiskWithBuiltinModules>(this.it.value, a, b, c);
  }

  leavesPackagesOutside(): boolean {
    return leavesPackagesOutside<DiskWithBuiltinModules>(this.it.value);
  }

  noteGuessesLeftOut(a: Bytes | null): void {}

  isCode(a: Bytes): boolean {
    return isCode<DiskWithBuiltinModules>(this.it.value, a);
  }

  isDataFile(a: Bytes, b: CodeImportKind, c: Bytes | null): boolean {
    return isDataFile<DiskWithBuiltinModules>(this.it.value, a, b, c);
  }

  noteFileLeftOut(a: Pinned<ComputedCodeRequest>, b: Bytes, c: boolean): void {}

  noteTypedFile(a: Pinned<ComputedCodeRequest>, b: Bytes): void {}

  standsForTextThatCannotBeRead(a: DynAny): boolean {
    return standsForTextThatCannotBeRead<DiskWithBuiltinModules>(this.it.value, a);
  }

  kindOfFileMissingAtBuild(): ExternalKind | null {
    return kindOfFileMissingAtBuild<DiskWithBuiltinModules>(this.it.value);
  }

  createModuleFromDataUrl(a: Bytes): Pinned<Buf> | null {
    return createModuleFromDataUrl<DiskWithBuiltinModules>(this.it.value, a);
  }

  createFileOfDatabase(a: Bytes): Pinned<Buf> | null {
    return createFileOfDatabase<DiskWithBuiltinModules>(this.it.value, a);
  }

  holdsModulesWithQueries(): boolean {
    return holdsModulesWithQueries<DiskWithBuiltinModules>(this.it.value);
  }

  hasLoaderAtRunTime(): boolean {
    return hasLoaderAtRunTime<DiskWithBuiltinModules>(this.it.value);
  }

  typesAskedWhereOptionsAreUnread(a: Bytes): Lasting<Bytes[]> {
    return typesAskedWhereOptionsAreUnread<DiskWithBuiltinModules>(this.it.value, a);
  }

  addModuleWithQuery(a: Bytes, b: Bytes, c: CodeImportKind): Pinned<Buf> | null {
    return addModuleWithQuery<DiskWithBuiltinModules>(this.it.value, a, b, c);
  }

  fileOfModule(a: Bytes): Bytes {
    return fileOfModule<DiskWithBuiltinModules>(this.it.value, a);
  }

  directoryOf(a: Bytes): Cow<Bytes, Pinned<Buf>> {
    return directoryOf<DiskWithBuiltinModules>(this.it.value, a);
  }

  isGivenInMemory(a: Bytes): boolean {
    return isGivenInMemory<DiskWithBuiltinModules>(this.it.value, a);
  }

  directoryOfDynamicImports(a: Bytes): Cow<Bytes, Pinned<Buf>> {
    return directoryOfDynamicImports<DiskWithBuiltinModules>(this.it.value, a);
  }

  findRuntimeModules(a: Bytes, b: Bytes): Pinned<Vec<HostResolution>> {
    return this.it.value.findRuntimeModules(a, b);
  }

  compilerDeclarations(): Pinned<Vec<Pinned<Buf>>> {
    return pinned(compilerDeclarations(this.it.value));
  }

  declarationsBesideBunTypes(a: boolean): Pinned<Vec<Pinned<Buf>>> {
    return pinned(declarationsBesideBunTypes(this.it.value, a));
  }

  declarationsInPlaceOfBunTypes(): Pinned<Buf> | null {
    return declarationsInPlaceOfBunTypes<DiskWithBuiltinModules>(this.it.value);
  }

  typeRootInPlaceOfBunTypes(): Pinned<Buf> | null {
    return typeRootInPlaceOfBunTypes<DiskWithBuiltinModules>(this.it.value);
  }

  errorsWithBunTypes(): Lasting<[Pinned<Buf>, u32][]> | null {
    return errorsWithBunTypes<DiskWithBuiltinModules>(this.it.value);
  }

  loaderOf(a: Pinned<LoaderRequest>): u8 {
    return loaderOf<DiskWithBuiltinModules>(this.it.value, a);
  }

  loadsAsCode(a: Bytes, b: u8): boolean {
    return loadsAsCode<DiskWithBuiltinModules>(this.it.value, a, b);
  }

  readCode(a: Bytes): CodeRead {
    return readCode<DiskWithBuiltinModules>(this.it.value, a);
  }

  isReadByPlugin(a: Bytes): boolean {
    return isReadByPlugin<DiskWithBuiltinModules>(this.it.value, a);
  }

  finishDeferredReads(): Pinned<Vec<[Pinned<Buf>, Cow<Bytes, Pinned<Buf>>]>> {
    return pinned(finishDeferredReads(this.it.value));
  }

  canReadInBackground(a: Bytes, b: u8): boolean {
    return canReadInBackground<DiskWithBuiltinModules>(this.it.value, a, b);
  }

  startBackgroundReads(a: Lasting<Bytes[]>): boolean {
    return startBackgroundReads<DiskWithBuiltinModules>(this.it.value, a);
  }

  readsInBackgroundAfterLoad(): boolean {
    return readsInBackgroundAfterLoad<DiskWithBuiltinModules>(this.it.value);
  }

  readInBackground(a: Bytes): void {}

  isPluginSource(a: Bytes): boolean {
    return isPluginSource<DiskWithBuiltinModules>(this.it.value, a);
  }

  loaderOfCodeInPlaceOfTypedFile(a: Bytes): u8 | null {
    return loaderOfCodeInPlaceOfTypedFile<DiskWithBuiltinModules>(this.it.value, a);
  }

  mayLoadFilesAgain(): boolean {
    return mayLoadFilesAgain<DiskWithBuiltinModules>(this.it.value);
  }

  loaderOfModuleForm(a: Bytes): u8 | null {
    return loaderOfModuleForm<DiskWithBuiltinModules>(this.it.value, a);
  }

  isLibraryFile(a: Bytes): boolean {
    return isLibraryFile<DiskWithBuiltinModules>(this.it.value, a);
  }

  mayAnyFileBecomeMainModule(): boolean {
    return mayAnyFileBecomeMainModule<DiskWithBuiltinModules>(this.it.value);
  }

  mayStartWorkers(): boolean {
    return mayStartWorkers<DiskWithBuiltinModules>(this.it.value);
  }

  isSeenOnlyByName(a: Bytes): boolean {
    return isSeenOnlyByName<DiskWithBuiltinModules>(this.it.value, a);
  }

  objectPrototypeTakesNames(): boolean {
    return objectPrototypeTakesNames<DiskWithBuiltinModules>(this.it.value);
  }

  hoistsTopLevelVariables(a: Bytes): boolean {
    return hoistsTopLevelVariables<DiskWithBuiltinModules>(this.it.value, a);
  }

  isEvaluatedText(a: Bytes): boolean {
    return isEvaluatedText<DiskWithBuiltinModules>(this.it.value, a);
  }

  parseCode(b: Pinned<CodeParseRequest>, c: Bytes, d: Pinned<Interner>): Pinned<ParsedCode> {
    return this.it.value.parseCode(b, c, d);
  }

  runMacros(b: Pinned<Interner>, c: MacroRequest, d: Ref<DynAny | null>): Lasting<[u32, HostValue][]> {
    return runMacros<DiskWithBuiltinModules>(this.it.value, b, c, d);
  }

  transformTreeBeforeBinding(b: Pinned<Interner>, c: Pinned<EarlyTransformRequest>, d: Ref<DynAny | null>): boolean {
    return transformTreeBeforeBinding<DiskWithBuiltinModules>(this.it.value, b, c, d);
  }

  transformTree(b: Pinned<Interner>, c: Pinned<TransformRequest>, d: Ref<DynAny | null>): TreeChange {
    return transformTree<DiskWithBuiltinModules>(this.it.value, b, c, d);
  }

  findSettledEvals(a: Pinned<FileInInArena>, b: Pinned<BoundInInArena>, c: Pinned<Interner>): Pinned<Vec<u32>> {
    return pinned(findSettledEvals(this.it.value, a, b, c));
  }

  copyFactories(
    b: Pinned<Interner>,
    c: Pinned<FileInInArena>,
    d: Pinned<BoundInInArena>,
    e: Pinned<Decisions>,
    f: Ref<DynAny | null>,
  ): TreeChange {
    return copyFactories<DiskWithBuiltinModules>(this.it.value, b, c, d, e, f);
  }

  finishFile(a: Pinned<FinishedFile>, b: Ref<DynAny | null>): Pinned<Vec<HostResolution>> {
    return finishFile(this.it.value, a, b);
  }

  followsImportsOnRequest(): boolean {
    return followsImportsOnRequest<DiskWithBuiltinModules>(this.it.value);
  }

  chooseImportsToFollow(a: Lasting<ParsedFile[]>): Pinned<Vec<[u32, Pinned<Buf>]>> {
    return pinned(chooseImportsToFollow(this.it.value, a));
  }

  read(a: Bytes): Cow<Bytes, Pinned<Buf>> | null {
    return this.it.value.read(a);
  }

  readSource(a: Bytes): Cow<Bytes, Pinned<Buf>> {
    return this.it.value.readSource(a);
  }

  isSeenInPart(a: Bytes): boolean {
    return isSeenInPart<DiskWithBuiltinModules>(this.it.value, a);
  }

  readPartSeenByEveryFile(a: Bytes): Cow<Bytes, Pinned<Buf>> {
    return readPartSeenByEveryFile<DiskWithBuiltinModules>(this.it.value, a);
  }

  isSeenByEveryFile(a: Bytes, b: u32): boolean {
    return isSeenByEveryFile<DiskWithBuiltinModules>(this.it.value, a, b);
  }

  origin(a: Bytes): usize {
    return this.it.value.origin(a);
  }

  takeUnreadable(): Pinned<Vec<Pinned<Buf>>> {
    return pinned(this.it.value.takeUnreadable());
  }

  fileStamp(a: Bytes): FileStamp | null {
    return fileStamp<DiskWithBuiltinModules>(this.it.value, a);
  }

  isFile(a: Bytes): boolean {
    return this.it.value.isFile(a);
  }

  isDir(a: Bytes): boolean {
    return this.it.value.isDir(a);
  }

  realpath(a: Bytes): Pinned<Buf> {
    return this.it.value.realpath(a);
  }

  listDir(a: Bytes): Pinned<Vec<Pinned<Buf>>> {
    return this.it.value.listDir(a);
  }

  entries(a: Bytes): [Pinned<Vec<Pinned<Buf>>>, Pinned<Vec<Pinned<Buf>>>] {
    return this.it.value.entries(a);
  }

  isCaseSensitive(): boolean {
    return this.it.value.isCaseSensitive();
  }

  scriptKind(a: Bytes): ScriptKind | null {
    return this.it.value.scriptKind(a);
  }

  extraFileExtensions(): Lasting<[Pinned<Buf>, ScriptKind][]> {
    return this.it.value.extraFileExtensions();
  }

  scriptsOfPage(a: Bytes): Pinned<Vec<Pinned<Buf>>> {
    return this.it.value.scriptsOfPage(a);
  }

  parse(b: Bytes, c: Bytes, d: Pinned<Interner>, e: ParseOptions): Pinned<FileInInArena> {
    return this.it.value.parse(b, c, d, e);
  }

  parseTopLevel(b: Bytes, c: Bytes, d: Pinned<Interner>, e: ParseOptions): Pinned<FileInInArena> | null {
    return parseTopLevel<DiskWithBuiltinModules>(this.it.value, b, c, d, e);
  }

  parsePackageJson(b: Bytes): Json | null {
    return this.it.value.parsePackageJson(b);
  }

  extendedConfig(a: Bytes): DynAny | null {
    return this.it.value.extendedConfig(a);
  }

  cacheExtendedConfig(a: Bytes, b: () => DynAny): void {
    this.it.value.cacheExtendedConfig(a, b);
  }

  sharedPaths(a: Pinned<Vec<[Pinned<Buf>, Pinned<Vec<Pinned<Buf>>>]>>): Pinned<Vec<[Pinned<Buf>, Pinned<Vec<Pinned<Buf>>>]>> {
    return this.it.value.sharedPaths(a);
  }

  parallel(a: usize, b: (a: usize) => void): void {
    this.it.value.parallel(a, b);
  }

  parallelWhile(a: usize, b: (a: usize) => void, c: () => void): void {
    this.it.value.parallelWhile(a, b, c);
  }

  runRegionsInline(a: () => void): void {
    this.it.value.runRegionsInline(a);
  }

  isSingleThreaded(): boolean {
    return this.it.value.isSingleThreaded();
  }

  endsTheProcess(a: boolean): boolean {
    return this.it.value.endsTheProcess(a);
  }

  helpersNow(): usize | null {
    return this.it.value.helpersNow();
  }

  withHelpers(a: usize, b: usize, c: (a: usize) => void): void {
    this.it.value.withHelpers(a, b, c);
  }

  loaded(): void {
    this.it.value.loaded();
  }

  threads(): usize {
    return this.it.value.threads();
  }

  logStepsOfLoad(): ((a: string) => void) | null {
    return logStepsOfLoad<DiskWithBuiltinModules>(this.it.value);
  }

  ioPool(): true | null {
    return this.it.value.ioPool();
  }
}

export class DiskWithBuiltinModulesAsHost extends DynHost {
  constructor(readonly it: Gc<Ref<DiskWithBuiltinModules>>) {
    super();
  }

  read(a: Bytes): Cow<Bytes, Pinned<Buf>> | null {
    return this.it.value.read(a);
  }

  readSource(a: Bytes): Cow<Bytes, Pinned<Buf>> {
    return this.it.value.readSource(a);
  }

  isSeenInPart(a: Bytes): boolean {
    return isSeenInPart<DiskWithBuiltinModules>(this.it.value, a);
  }

  readPartSeenByEveryFile(a: Bytes): Cow<Bytes, Pinned<Buf>> {
    return readPartSeenByEveryFile<DiskWithBuiltinModules>(this.it.value, a);
  }

  isSeenByEveryFile(a: Bytes, b: u32): boolean {
    return isSeenByEveryFile<DiskWithBuiltinModules>(this.it.value, a, b);
  }

  origin(a: Bytes): usize {
    return this.it.value.origin(a);
  }

  takeUnreadable(): Pinned<Vec<Pinned<Buf>>> {
    return pinned(this.it.value.takeUnreadable());
  }

  fileStamp(a: Bytes): FileStamp | null {
    return fileStamp<DiskWithBuiltinModules>(this.it.value, a);
  }

  isFile(a: Bytes): boolean {
    return this.it.value.isFile(a);
  }

  isDir(a: Bytes): boolean {
    return this.it.value.isDir(a);
  }

  realpath(a: Bytes): Pinned<Buf> {
    return this.it.value.realpath(a);
  }

  listDir(a: Bytes): Pinned<Vec<Pinned<Buf>>> {
    return this.it.value.listDir(a);
  }

  entries(a: Bytes): [Pinned<Vec<Pinned<Buf>>>, Pinned<Vec<Pinned<Buf>>>] {
    return this.it.value.entries(a);
  }

  isCaseSensitive(): boolean {
    return this.it.value.isCaseSensitive();
  }

  scriptKind(a: Bytes): ScriptKind | null {
    return this.it.value.scriptKind(a);
  }

  extraFileExtensions(): Lasting<[Pinned<Buf>, ScriptKind][]> {
    return this.it.value.extraFileExtensions();
  }

  scriptsOfPage(a: Bytes): Pinned<Vec<Pinned<Buf>>> {
    return this.it.value.scriptsOfPage(a);
  }

  parse(b: Bytes, c: Bytes, d: Pinned<Interner>, e: ParseOptions): Pinned<FileInInArena> {
    return this.it.value.parse(b, c, d, e);
  }

  parseTopLevel(b: Bytes, c: Bytes, d: Pinned<Interner>, e: ParseOptions): Pinned<FileInInArena> | null {
    return parseTopLevel<DiskWithBuiltinModules>(this.it.value, b, c, d, e);
  }

  parsePackageJson(b: Bytes): Json | null {
    return this.it.value.parsePackageJson(b);
  }

  extendedConfig(a: Bytes): DynAny | null {
    return this.it.value.extendedConfig(a);
  }

  cacheExtendedConfig(a: Bytes, b: () => DynAny): void {
    this.it.value.cacheExtendedConfig(a, b);
  }

  sharedPaths(a: Pinned<Vec<[Pinned<Buf>, Pinned<Vec<Pinned<Buf>>>]>>): Pinned<Vec<[Pinned<Buf>, Pinned<Vec<Pinned<Buf>>>]>> {
    return this.it.value.sharedPaths(a);
  }

  parallel(a: usize, b: (a: usize) => void): void {
    this.it.value.parallel(a, b);
  }

  parallelWhile(a: usize, b: (a: usize) => void, c: () => void): void {
    this.it.value.parallelWhile(a, b, c);
  }

  runRegionsInline(a: () => void): void {
    this.it.value.runRegionsInline(a);
  }

  isSingleThreaded(): boolean {
    return this.it.value.isSingleThreaded();
  }

  endsTheProcess(a: boolean): boolean {
    return this.it.value.endsTheProcess(a);
  }

  helpersNow(): usize | null {
    return this.it.value.helpersNow();
  }

  withHelpers(a: usize, b: usize, c: (a: usize) => void): void {
    this.it.value.withHelpers(a, b, c);
  }

  loaded(): void {
    this.it.value.loaded();
  }

  threads(): usize {
    return this.it.value.threads();
  }

  logStepsOfLoad(): ((a: string) => void) | null {
    return logStepsOfLoad<DiskWithBuiltinModules>(this.it.value);
  }

  ioPool(): true | null {
    return this.it.value.ioPool();
  }
}

class FileRoleAsDebug extends Debug {
  constructor(readonly it: Gc<Ref<FileRole>>) {
    super();
  }
}

class ModuleFormatModuleFormatAsDebug extends Debug {
  constructor(readonly it: Gc<Ref<ModuleFormat>>) {
    super();
  }
}

export class DiskWithBuiltinModules implements Value {
  constructor(
    readonly disk: Pinned<Disk>,
    readonly modules: Pinned<Vec<Bytes>>,
    readonly fileFinder: Pinned<GuardedBy2<Resolver>>,
  ) {}

  /** `conditions`: those of "exports" and "imports" that hold beside the ones of `bun run`. */
  static new(vm: VirtualMachine, threads: usize, workingDirectory: Bytes, conditions: Lasting<Pinned<Buf>[]>): DiskWithBuiltinModules {
    const threads2 = threads === 0 ? getThreadCount() : threads;
    const workingDirectory2 = withoutTrailingSep(workingDirectory);
    const disk = pinned(Disk.withAlreadyRead(threads2, HashMap.default2(OfBuf), workingDirectory2).startedIn(workingDirectory2));
    let diskLives = true;
    try {
      disk.bundledLibs = BUNDLED;
      const modules = pinned(new Vec<Bytes>());
      for (const part of BUN_ALIASES) {
        for (const [, alias] of part) {
          const name = alias.path;
          if (!modules.all().some(other => isSame(other, name))) modules.push(name);
        }
      }
      const fileFinder = newFileFinder(vm.transpiler, conditions);
      diskLives = false;
      return new DiskWithBuiltinModules(disk, modules, GuardedBy2.new(fileFinder));
    } finally {
      if (diskLives) dropDisk(disk);
    }
  }

  moduleName(module: HostModuleId): Bytes {
    return this.modules.room[module];
  }

  cacheExtendedConfig(path: Bytes, parsed: () => DynAny): void {
    this.disk.cacheExtendedConfig(path, parsed);
  }

  endsTheProcess(hasARun: boolean): boolean {
    return this.disk.endsTheProcessBoolean(hasARun);
  }

  entries(path: Bytes): [Pinned<Vec<Pinned<Buf>>>, Pinned<Vec<Pinned<Buf>>>] {
    return this.disk.entries(path);
  }

  extendedConfig(path: Bytes): DynAny | null {
    return this.disk.extendedConfig(path);
  }

  extraFileExtensions(): Lasting<[Pinned<Buf>, ScriptKind][]> {
    return this.disk.extraFileExtensions();
  }

  helpersNow(): usize | null {
    return helpersNow(this.disk);
  }

  ioPool(): true | null {
    return this.disk.hostIoPool();
  }

  isCaseSensitive(): boolean {
    return this.disk.caseSensitive;
  }

  isDir(path: Bytes): boolean {
    return this.disk.isDir(path);
  }

  isFile(path: Bytes): boolean {
    return this.disk.isFile(path);
  }

  isSingleThreaded(): boolean {
    return isSingleThreaded(this.disk);
  }

  listDir(path: Bytes): Vec<Pinned<Buf>> {
    return this.disk.listDir(path);
  }

  loaded(): void {
    this.disk.loaded();
  }

  origin(path: Bytes): usize {
    return origin(this.disk, path);
  }

  parallel(count: usize, work: (a: usize) => void): void {
    this.disk.parallel(count, work);
  }

  parsePackageJson(text: Bytes): Json | null {
    return this.disk.parsePackageJson(text);
  }

  parseRuntimePackageJson(text: Bytes): Json | null {
    "use inline";
    return this.disk.parseRuntimePackageJson(text);
  }

  parseRuntimeTsconfig(text: Bytes): Json | null {
    "use inline";
    return this.disk.parseRuntimeTsconfig(text);
  }

  read(path: Bytes): Cow<Bytes, Pinned<Buf>> | null {
    return this.disk.read(path);
  }

  readSource(path: Bytes): Cow<Bytes, Pinned<Buf>> {
    return this.disk.readSource(path);
  }

  realpath(path: Bytes): Buf {
    return this.disk.realpath(path);
  }

  scriptsOfPage(page: Bytes): Vec<Pinned<Buf>> {
    return this.disk.scriptsOfPageBytes(page);
  }

  sharedPaths(paths: Pinned<Vec<[Pinned<Buf>, Pinned<Vec<Pinned<Buf>>>]>>): Pinned<Vec<[Pinned<Buf>, Pinned<Vec<Pinned<Buf>>>]>> {
    return this.disk.sharedPaths(paths);
  }

  takeUnreadable(): Vec<Pinned<Buf>> {
    return this.disk.takeUnreadable();
  }

  threads(): usize {
    return this.disk.threads;
  }

  withHelpers(helpers: usize, count: usize, work: (a: usize) => void): void {
    this.disk.withHelpers(helpers, count, work);
  }

  scriptKind(path: Bytes): ScriptKind | null {
    "use inline";
    const kind = this.disk.scriptKind(path);
    if (kind !== null) return kind;
    const isKnown = scriptKindFromFileName(path) !== null || endsWithText(path, ".json");
    return !isKnown ? ScriptKind.Jsx : null;
  }

  parse(path: Bytes, text: Bytes, atoms: Pinned<Interner>, options: ParseOptions): Pinned<FileInInArena> {
    return this.disk.parse(path, text, atoms, options);
  }

  parallelWhile(count: usize, work: (a: usize) => void, meanwhile: () => void): void {
    this.disk.parallelWhile(count, work, meanwhile);
  }

  runRegionsInline(work: () => void): void {
    this.disk.runRegionsInline(work);
  }

  resolveCode(request: CodeRequest): HostResolution {
    "use inline";
    if (request.kind === CodeImportKind.EntryPoint) return { kind: HostResolutionKind.Unclaimed };
    return this.resolveRuntimeModule(request.specifier);
  }

  findCodeFile(search: FileSearch): FoundCode {
    using made = this.fileFinder.lock();
    return fileFinderFind(made.unsynchronizedValue, search);
  }

  resolveRuntimeModule(specifier: Bytes): HostResolution {
    const name = builtinModuleName(specifier);
    let index: usize | null;
    if (name !== null) {
      const all = this.modules.all();
      index = positionFrom(0, all.length, i => isSame(all[i], name));
    } else {
      index = null;
    }
    return index !== null ? { kind: HostResolutionKind.Module, value: index >>> 0 } : { kind: HostResolutionKind.Unclaimed };
  }

  findRuntimeModules(prefix: Bytes, suffix: Bytes): Vec<HostResolution> {
    const all = pinned(new Vec<HostResolution>());
    for (const part of BUN_ALIASES) {
      for (const [specifier] of part) {
        if (!(specifier.length >= prefix.length + suffix.length && startsWith(specifier, prefix) && endsWith(specifier, suffix))) continue;
        const runtimeModule = this.resolveRuntimeModule(specifier);
        if (runtimeModule.kind === HostResolutionKind.Unclaimed) continue;
        all.push(runtimeModule);
      }
    }
    return all.moved();
  }

  parseCode(request: Pinned<CodeParseRequest>, text: Bytes, atoms: Pinned<Interner>): Pinned<ParsedCode> {
    const scriptKind = this.scriptKind(request.path);
    return this.disk.parseCodeAs(scriptKind, request, text, atoms);
  }
}

function builtinModuleName(specifier: Bytes): Bytes | null {
  "use inline";
  const alias = Alias.get(specifier, Target.Bun, false);
  if (alias === null) return null;
  return alias.path;
}

const enum AnswerKind {
  File,
  Builtin,
  External,
  Erased,
  ComputedAll,
  ComputedSet,
  NotFound,
}
type Answer =
  | { readonly kind: AnswerKind.File; readonly value: Pinned<Buf> }
  | { readonly kind: AnswerKind.Builtin; readonly value: Bytes }
  | { readonly kind: AnswerKind.External }
  | { readonly kind: AnswerKind.Erased }
  | { readonly kind: AnswerKind.ComputedAll }
  | { readonly kind: AnswerKind.ComputedSet; readonly value: Pinned<Vec<Answer>> }
  | { readonly kind: AnswerKind.NotFound; readonly value: CodeFailure };

function answerFromCandidate(host: DiskWithBuiltinModules, candidate: ComputedCandidate): Answer {
  if (candidate.kind === ComputedCandidateKind.File) {
    const file = candidate.value;
    return { kind: AnswerKind.File, value: pinned(Buf.of(file.path)) };
  }
  const module = candidate.value;
  return { kind: AnswerKind.Builtin, value: host.moduleName(module) };
}

function answerFromCodeAnswer(host: DiskWithBuiltinModules, files: Files, answer: CodeAnswer): Answer {
  const fileAnswer = (file: FileId): Answer => ({ kind: AnswerKind.File, value: pinned(Buf.of(files.module(file).path.pretty)) });
  const moduleAnswer = (module: HostModuleId): Answer => ({ kind: AnswerKind.Builtin, value: host.moduleName(module) });
  switch (answer.kind) {
    case CodeAnswerKind.File: {
      const file = answer.value;
      return fileAnswer(file);
    }
    case CodeAnswerKind.HostModule: {
      const module = answer.value;
      return moduleAnswer(module);
    }
    case CodeAnswerKind.External:
      return { kind: AnswerKind.External };
    case CodeAnswerKind.Erased:
      return { kind: AnswerKind.Erased };
    case CodeAnswerKind.Computed:
      if (answer.value.kind === ComputedTargetsKind.All) return { kind: AnswerKind.ComputedAll };
      if (answer.value.kind === ComputedTargetsKind.Modules) {
        const targets = answer.value.files;
        const hostModules = answer.value.hostModules;
        const all = pinned(new Vec<Answer>());
        for (const target of targets) all.push(fileAnswer(target));
        for (const hostModule of hostModules) all.push(moduleAnswer(hostModule));
        return { kind: AnswerKind.ComputedSet, value: all };
      }
      unreachable();
    case CodeAnswerKind.NotFound: {
      const failure = answer.value;
      return { kind: AnswerKind.NotFound, value: failure };
    }
  }
}

function answerText(self: Answer): Buf {
  switch (self.kind) {
    case AnswerKind.File: {
      const path = self.value;
      return nativeText(path.bytes());
    }
    case AnswerKind.Builtin: {
      const name = self.value;
      return concat(letters("builtin:"), name);
    }
    case AnswerKind.External:
      return Buf.ofText("external");
    case AnswerKind.Erased:
      return Buf.ofText("erased");
    case AnswerKind.ComputedAll:
      return Buf.ofText("computed");
    case AnswerKind.ComputedSet: {
      const members = self.value;
      const texts = mappedList<Answer, Pinned<Buf>>(members.all(), item => answerText(item));
      const list = pinned(new Buf());
      let isFirst = true;
      for (const text2 of texts.all()) {
        if (!isFirst) list.addShort(0x202cn, 2);
        isFirst = false;
        list.add(text2.bytes());
      }
      return concat(letters("computed: "), list.bytes());
    }
    case AnswerKind.NotFound: {
      const failure = self.value;
      return Buf.ofText(`not found (${formatted(f => codeFailureFmt(failure, f))})`);
    }
  }
}

function nativeText(path: Bytes): Buf {
  const text = pinned(Buf.of(toNative(path)));
  toNativeInPlace(text.bytes());
  return text.moved();
}

function jsonObject_StrAndJsons12(entries: Lasting<[string, Json][]>): Json {
  const all = pinned(new Vec<[Pinned<Buf>, Json]>());
  all.reserve(12);
  for (const entry of entries) all.push([Buf.ofText(entry[0]), entry[1]]);
  return { kind: JsonKind.Object, value: all };
}

function jsonObject(entries: [[string, Json], [string, Json]]): Json {
  const vec = pinned(new Vec<[Pinned<Buf>, Json]>());
  vec.reserve(2);
  for (const item of [entries[0], entries[1]] as const) vec.push([Buf.ofText(item[0]), item[1]]);
  return { kind: JsonKind.Object, value: vec };
}

function jsonObject_StrAndJsons6(entries: Lasting<[string, Json][]>): Json {
  const all = pinned(new Vec<[Pinned<Buf>, Json]>());
  all.reserve(6);
  for (const entry of entries) all.push([Buf.ofText(entry[0]), entry[1]]);
  return { kind: JsonKind.Object, value: all };
}

function jsonObject_VecStrAndJson(entries: Pinned<Vec<[string, Json]>>): Json {
  const all = entries.all();
  const vec = pinned(new Vec<[Pinned<Buf>, Json]>());
  vec.reserve(all.length);
  for (const item of all) vec.push([Buf.ofText(item[0]), item[1]]);
  return { kind: JsonKind.Object, value: vec };
}

function pathJson(path: Bytes): Json {
  return { kind: JsonKind.String, value: nativeText(path) };
}

function debugName(value: Debug): Json {
  return { kind: JsonKind.String, value: Buf.ofText("?") };
}

function kindJson(kind: CodeImportKind): Json {
  "use inline";
  let name: Bytes;
  switch (kind) {
    case CodeImportKind.Import:
      name = letters("import");
      break;
    case CodeImportKind.Require:
      name = letters("require");
      break;
    default:
      unreachable();
  }
  return { kind: JsonKind.String, value: pinned(Buf.of(name)) };
}

function jsonText(json: Json): Buf {
  "use inline";
  const text = pinned(new Buf());
  jsonStringify(json, text);
  return text.moved();
}

/** Must equal `MAX_FOLDED_STRING_BYTES` in `src/aot/load/fold_inputs.rs`, which is private to the compiler crate. */
const MAX_FOLDED_STRING_BYTES: usize = 1 << 16;

export function foldOptionsForCompile(): Pinned<FoldOptions> {
  return new FoldOptions(
    /* defines */ [],
    /* userDefined */ [],
    /* droppedCalls */ [],
    /* features */ [],
    /* featuresAreUnknown */ false,
    /* preservesUnusedImports */ false,
    /* minifiesSyntax */ false,
    /* isReadLeftOutWhereUnused */ null,
    /* maxStringBytes */ MAX_FOLDED_STRING_BYTES,
    /* maxPatternBytes */ 0,
  );
}

function vmCodeOptions(vm: VirtualMachine, root: Bytes): Pinned<CodeOptions> {
  const topLevelDirectory = pinned(fromNative(vm.topLevelDir()));
  const nodePath = vm.envLoader().get(letters("NODE_PATH")) ?? NOTHING;
  const separator = letters(":");
  const tsconfigOverride = vm.transpiler.resolver.opts.tsconfigOverride;
  const code = pinned(CodeOptions.bunRun(root));
  code.removeCondition(AOT_CONDITION);
  code.preservesSymlinks = vm.transpiler.resolver.opts.preserveSymlinks;
  const iterator = split(nodePath, separator);
  const all = pinned(new Vec<Pinned<Buf>>());
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
    if (!isNonEmptyField(next)) continue;
    all.push(fromArgument(topLevelDirectory.bytes(), next));
  }
  code.nodePaths.become(all);
  code.tsconfigOverride = tsconfigOverride !== null ? fromNative(tsconfigOverride) : null;
  return code;
}

function computedResolutionJson(host: DiskWithBuiltinModules, resolution: ComputedResolution): Json {
  const kind = (name: Bytes): [string, Json] => ["kind", { kind: JsonKind.String, value: pinned(Buf.of(name)) }];
  if (resolution.kind === ComputedResolutionKind.All) {
    const cause = resolution.cause;
    return jsonObject([kind(letters("all")), ["cause", debugName(new ComputedUnknownAsDebug(boxed<ComputedUnknown>(cause)))]]);
  }
  const candidates = resolution.candidates;
  const candidates2 = mappedList<ComputedCandidate, Json>(candidates, item => ({
    kind: JsonKind.String,
    value: answerText(answerFromCandidate(host, item)),
  }));
  return jsonObject([kind(letters("computed")), ["candidates", { kind: JsonKind.Array, value: candidates2 }]]);
}

export function resolveComputedSpecifier(
  importerArgument: Bytes,
  prefixArgument: Bytes,
  suffixArgument: Bytes,
  kindArgument: Bytes,
): Pinned<Buf> | null {
  "use tool";
  let kind: CodeImportKind;
  if (isText(kindArgument, "import")) {
    kind = CodeImportKind.Import;
  } else if (isText(kindArgument, "require")) {
    kind = CodeImportKind.Require;
  } else {
    throw new ThrownJsError(jsGlobalObjectThrow(`${asUtf8(kindArgument)} is not "import" or "require"`));
  }
  const vm = bunVm();
  const requestedImporter = pinned(fromNative(importerArgument));
  const requestedDirectory: Bytes = parentDirectory(requestedImporter.bytes());
  const host = DiskWithBuiltinModules.new(vm, 0, requestedDirectory, []);
  try {
    const directory = pinned(host.realpath(requestedDirectory));
    if (!host.isDir(directory.bytes())) {
      const importer = importerArgument;
      throw new ThrownJsError(jsGlobalObjectThrow(`${asUtf8(importer)} is not in a directory`));
    }
    const code = vmCodeOptions(vm, directory.bytes());
    using session = pinned(Session.new());
    const typeOptions = pinned(Options.default());
    const resolver = pinned(
      resolverForCompile(session, new DiskWithBuiltinModulesAsCodeHost(boxed<DiskWithBuiltinModules>(host)), typeOptions, code),
    );
    const resolution = resolverResolveComputedCode(
      resolver,
      new ComputedCodeRequest(
        prefixArgument,
        suffixArgument,
        inside(directory.bytes(), basename(requestedImporter.bytes())).bytes(),
        directory.bytes(),
        kind,
        CodeImportForm.Static,
        SiteOfComputedLoad.default(),
      ),
    );
    return jsonText(computedResolutionJson(host, resolution));
  } finally {
    dropDiskWithBuiltinModules(host);
  }
}

function parseDefine(line: Bytes, atoms: Pinned<Interner>): Define {
  const [name, value] = splitOnceChar(line, ch("=")) ?? [line, NOTHING];
  const iterator = split(name, letters("."));
  const parts2 = pinned(new Vec<Bytes>());
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) parts2.push(next);
  let root: DefineRoot;
  let members: Lasting<Bytes[]>;
  if (parts2.length >= 2 && isText(parts2.room[0], "import") && isText(parts2.room[1], "meta")) {
    const members2 = subarray(parts2.room, 2, parts2.length);
    root = { kind: DefineRootKind.ImportMeta };
    members = members2;
  } else if (parts2.length >= 1) {
    const global = parts2.room[0];
    const members2 = subarray(parts2.room, 1, parts2.length);
    root = { kind: DefineRootKind.Global, value: atoms.intern(global) };
    members = members2;
  } else {
    unreachable();
  }
  const members2 = mappedList<Bytes, u32>(members, item => atoms.intern(item));
  const value2: Constant = isText(value, "true")
    ? { kind: ConstantKind.Boolean, value: true }
    : isText(value, "false")
      ? { kind: ConstantKind.Boolean, value: false }
      : { kind: ConstantKind.String, value: atoms.intern(value) };
  return new Define(new DefinePath(root, allocSliceCopy(members2.all())), { kind: DefineValueKind.Constant, value: value2 });
}

function diagnosticJson(reported: Pinned<BuildDiagnostic>): Json {
  "use inline";
  const diagnostic = reported.diagnostic;
  const text = pinned(Buf.ofText(`TS${diagnostic.code}: `));
  text.add(diagnostic.text.bytes());
  return { kind: JsonKind.String, value: text };
}

class GraphDescription implements Value {
  constructor(
    readonly files: Pinned<Vec<Json>>,
    readonly entryPoints: Pinned<Vec<Json>>,
    readonly compiledFiles: Pinned<Vec<Json>>,
    readonly hostModules: Pinned<Vec<Json>>,
    readonly unresolvedEntryPoints: Pinned<Vec<Json>>,
    readonly diagnostics: Pinned<Vec<Json>>,
  ) {}

  intoJson(): Json {
    return jsonObject_StrAndJsons6([
      ["files", { kind: JsonKind.Array, value: this.files }],
      ["entryPoints", { kind: JsonKind.Array, value: this.entryPoints }],
      ["compiledFiles", { kind: JsonKind.Array, value: this.compiledFiles }],
      ["hostModules", { kind: JsonKind.Array, value: this.hostModules }],
      ["unresolvedEntryPoints", { kind: JsonKind.Array, value: this.unresolvedEntryPoints }],
      ["diagnostics", { kind: JsonKind.Array, value: this.diagnostics }],
    ]);
  }
}

class GraphDescriber implements Value {
  constructor(
    readonly host: DiskWithBuiltinModules,
    readonly files: Files,
  ) {}

  path(file: FileId): Json {
    return pathJson(this.files.module(file).path.pretty);
  }

  paths(files: Lasting<FileId[]>): Vec<Json> {
    return mappedList<FileId, Json>(files, item => this.path(item)).moved();
  }

  text(atom: SemaAtom): Json {
    "use inline";
    return { kind: JsonKind.String, value: pinned(Buf.of(this.files.atoms.bytes(atom))) };
  }

  answer(answer: CodeAnswer): Json {
    "use inline";
    return { kind: JsonKind.String, value: answerText(answerFromCodeAnswer(this.host, this.files, answer)) };
  }

  answers(answers: Lasting<CodeAnswer[]>): Vec<Json> {
    return mappedList<CodeAnswer, Json>(answers, item => this.answer(item)).moved();
  }

  describeSite(site: ImportSite, answer: CodeAnswer): Json {
    const specifier = site.specifier;
    let description: Pinned<Vec<[string, Json]>>;
    switch (specifier.kind) {
      case ImportSpecifierKind.Constant: {
        const specifier2 = specifier.value;
        description = vecOf([["specifier", this.text(specifier2)]]);
        break;
      }
      case ImportSpecifierKind.Pattern: {
        const { prefix, suffix } = specifier;
        description = vecOf([
          ["specifier", { kind: JsonKind.Null }],
          ["prefix", this.text(prefix)],
          ["suffix", this.text(suffix)],
        ]);
        break;
      }
      case ImportSpecifierKind.OneOf:
      case ImportSpecifierKind.Unknown:
        description = vecOf([["specifier", { kind: JsonKind.Null }]]);
        break;
    }
    let externalKind: Json;
    switch (answer.kind) {
      case CodeAnswerKind.External: {
        const kind = answer.what;
        externalKind = debugName(new CodeExternalKindAsDebug(boxed(kind)));
        break;
      }
      case CodeAnswerKind.File:
      case CodeAnswerKind.HostModule:
      case CodeAnswerKind.Erased:
      case CodeAnswerKind.Computed:
      case CodeAnswerKind.NotFound:
        externalKind = { kind: JsonKind.Null };
        break;
    }
    description.push(["kind", kindJson(codeImportKindFromSite(site.kind))]);
    description.push(["answer", this.answer(answer)]);
    description.push(["externalKind", externalKind]);
    return jsonObject_VecStrAndJson(description);
  }

  describeSites(compiled: Pinned<CompiledModule>): Vec<Json> {
    const all = compiled.analysis.importSites;
    const codeAnswers = compiled.codeAnswers;
    const count = Math.min(all.length, codeAnswers.length);
    const vec = pinned(new Vec<Json>());
    vec.reserve(count);
    for (let i = 0; i < count; i++) vec.push(this.describeSite(all[i], codeAnswers[i]));
    return vec.moved();
  }

  describeModule(file: FileId): Json {
    const module = this.files.module(file);
    const compiled = filesCompiled(this.files, file);
    const loader = compiled !== null ? compiled.loader : 0;
    const moduleFormat = compiled !== null ? debugName(new ModuleFormatModuleFormatAsDebug(boxed(compiled.analysis.moduleFormat))) : null;
    const sites: Pinned<Vec<Json>> | null = compiled !== null ? this.describeSites(compiled) : null;
    const impliedAnswers: Pinned<Vec<Json>> | null = compiled !== null ? this.answers(compiled.impliedAnswers) : null;
    return jsonObject_StrAndJsons12([
      ["path", this.path(file)],
      ["role", debugName(new FileRoleAsDebug(boxed<FileRole>(module.role)))],
      ["isLibrary", { kind: JsonKind.Bool, value: module.isLib }],
      ["isCompiled", { kind: JsonKind.Bool, value: filesIsCompiled(this.files, file) }],
      ["isInTypesProgram", { kind: JsonKind.Bool, value: module.isInTypesProgram }],
      ["typeEdges", { kind: JsonKind.Array, value: this.paths(module.edges) }],
      ["codeEdges", { kind: JsonKind.Array, value: this.paths(module.codeEdges) }],
      ["loader", { kind: JsonKind.Number, value: loader }],
      ["moduleFormat", moduleFormat ?? { kind: JsonKind.Null }],
      ["sites", { kind: JsonKind.Array, value: sites ?? pinned(new Vec<Json>()) }],
      ["impliedAnswers", { kind: JsonKind.Array, value: impliedAnswers ?? pinned(new Vec<Json>()) }],
      ["isAotSource", { kind: JsonKind.Bool, value: compiled !== null && compiled.isAotSource }],
    ]);
  }

  describeFiles(diagnostics: Lasting<BuildDiagnostic[]>): GraphDescription {
    const end = this.files.modules.length;
    const all = this.files.codeGraph.hostModules;
    const files = pinned(new Vec<Json>());
    files.reserve(end);
    for (let i = 0; i < end; i++) files.push(this.describeModule(i));
    const entryPoints = pinned(this.paths(this.files.codeGraph.entryPoints));
    const compiledFiles = pinned(this.paths(this.files.codeGraph.compiledFiles));
    const hostModules = mappedList<u32, Json>(all, item => ({ kind: JsonKind.String, value: pinned(Buf.of(this.host.moduleName(item))) }));
    const vec = pinned(new Vec<Json>());
    vec.reserve(diagnostics.length);
    for (const diagnostic of diagnostics) vec.push(diagnosticJson(diagnostic));
    return new GraphDescription(
      files,
      entryPoints,
      compiledFiles,
      hostModules,
      /* unresolvedEntryPoints */ new Vec<Json>(),
      /* diagnostics */ vec,
    );
  }
}

function entryPointFailureJson(failure: EntryPointFailure): Json {
  if (failure.kind === EntryPointFailureKind.NotFound) {
    const failure2 = failure.value;
    return debugName(new CodeFailureAsDebug(boxed(failure2)));
  }
  return debugName(new CompileEntryPointFailureAsDebug(boxed(failure)));
}

function describeFailure(failure: LoadFailure): GraphDescription {
  const all = failure.unresolvedEntryPoints.all();
  const unresolvedEntryPoints = pinned(new Vec<Json>());
  unresolvedEntryPoints.reserve(all.length);
  for (const item of all) {
    unresolvedEntryPoints.push(
      jsonObject([
        ["index", { kind: JsonKind.Number, value: item[0] }],
        ["failure", entryPointFailureJson(item[1])],
      ]),
    );
  }
  const buildDiagnostics = failure.diagnostics.all();
  const diagnostics = pinned(new Vec<Json>());
  diagnostics.reserve(buildDiagnostics.length);
  for (const buildDiagnostic of buildDiagnostics) diagnostics.push(diagnosticJson(buildDiagnostic));
  return new GraphDescription(
    /* files */ new Vec<Json>(),
    /* entryPoints */ new Vec<Json>(),
    /* compiledFiles */ new Vec<Json>(),
    /* hostModules */ new Vec<Json>(),
    unresolvedEntryPoints,
    diagnostics,
  );
}

export function describeCodeGraph(
  entryPointsArgument: Bytes,
  conditionsArgument: Bytes,
  threads: i32,
  definesArgument: Bytes,
  featuresArgument: Bytes,
  workingDirectoryArgument: Bytes,
): Pinned<Buf> | null {
  "use tool";
  const session = pinned(Session.new());
  try {
    const threads2 = threads >= 0 ? threads : 0;
    const workingDirectory = pinned(fromNative(workingDirectoryArgument.length === 0 ? bunVm().topLevelDir() : workingDirectoryArgument));
    const code = pinned(CodeOptions.bunRun(workingDirectory.bytes()));
    const iterator = split(conditionsArgument, letters("\n"));
    for (let condition: Bytes | null = iterator.iteratorNext(); condition !== null; condition = iterator.iteratorNext()) {
      if (!isNonEmptyField(condition)) continue;
      code.addCustomCondition(condition);
    }
    const vm = bunVm();
    code.preservesSymlinks = vm.transpiler.resolver.opts.preserveSymlinks;
    const host = DiskWithBuiltinModules.new(vm, threads2, workingDirectory.bytes(), code.customConditions.all());
    try {
      const atoms = Interner.newIn(session);
      const iterator = split(definesArgument, letters("\n"));
      const defines = pinned(new Vec<Define>());
      for (let next: Bytes | null = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
        if (!isNonEmptyField(next)) continue;
        defines.push(parseDefine(next, atoms));
      }
      const iterator2 = split(featuresArgument, letters("\n"));
      const features = pinned(new Vec<u32>());
      for (let next: Bytes | null = iterator2.iteratorNext(); next !== null; next = iterator2.iteratorNext()) {
        if (!isNonEmptyField(next)) continue;
        features.push(atoms.intern(next));
      }
      const base = foldOptionsForCompile();
      const foldOptions = pinned(
        new FoldOptions(
          allocSliceCopy(defines.all()),
          base.userDefined,
          base.droppedCalls,
          allocSliceCopy(features.all()),
          base.featuresAreUnknown,
          base.preservesUnusedImports,
          base.minifiesSyntax,
          base.isReadLeftOutWhereUnused,
          base.maxStringBytes,
          base.maxPatternBytes,
        ),
      );
      const fold = pinned(FoldInputs.new(foldOptions));
      const iterator3 = split(entryPointsArgument, letters("\n"));
      const entryPoints = pinned(new Vec<Pinned<Buf>>());
      for (let next: Bytes | null = iterator3.iteratorNext(); next !== null; next = iterator3.iteratorNext()) {
        if (!isNonEmptyField(next)) continue;
        entryPoints.push(Buf.of(next));
      }
      const entryPoints2: EntryPoints = { kind: EntryPointsKind.Written, value: entryPoints.all() };
      const threads = host.threads();
      const request = pinned(
        new CompileRequest(
          entryPoints2,
          code,
          fold,
          atoms,
          { kind: LibsKind.Bundled, value: BUNDLED },
          /* projectOrigin */ FileOrigin.NoFile,
          threads !== 0 ? threads : 1,
          /* progress */ null,
          /* leftOutBodies */ null,
          /* discardsFirstVisits */ false,
          /* order */ 1,
        ),
      );
      const result = caught(
        (): Pinned<LoadedProgram> => loadProgram(session, new DiskWithBuiltinModulesAsCodeHost(boxed(host)), request),
        ThrownLoadFailure,
      );
      let description: GraphDescription;
      if (!(result instanceof ThrownLoadFailure)) {
        using loaded = result as Pinned<LoadedProgram>;
        const describer = new GraphDescriber(host, loaded.files);
        description = describer.describeFiles(loaded.diagnostics.all());
      } else {
        const failure = result.error;
        description = describeFailure(failure);
      }
      return jsonText(description.intoJson());
    } finally {
      dropDiskWithBuiltinModules(host);
    }
  } finally {
    session.drop();
  }
}

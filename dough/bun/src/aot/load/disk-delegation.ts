"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { Ref } from "../../../rust/core.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { type LoadHost, loadHostParseRuntimePackageJson } from "./host.ts";
import { type RuntimeHost, runtimeHostParsePackageJson } from "./runtime-host.ts";
import type { Cow } from "../../model/alloc/borrow.ts";
import type { DynAny } from "../../model/core/any.ts";
import type { Interner } from "../../sema/atom.ts";
import type { BoundInInArena } from "../../sema/bind/index.ts";
import type { Decisions } from "../../sema/fold.ts";
import type { HostValue } from "../../sema/hir-from-data.ts";
import type { Json } from "../../sema/json.ts";
import type { FileInInArena } from "../../sema/node.ts";
import {
  type FileStamp,
  type ParseOptions,
  type ScriptKind,
  endsTheProcess,
  fileStamp,
  isSeenByEveryFile,
  isSeenInPart,
  readPartSeenByEveryFile,
} from "../../sema/resolve.ts";
import type { CodeImportKind, CodeRequest, ComputedCodeRequest, ExternalKind } from "../../sema/resolve/code.ts";
import {
  CodeHost,
  type CodeParseRequest,
  type CodeRead,
  type EarlyTransformRequest,
  type FileSearch,
  type FinishedFile,
  type FoundCode,
  type HostResolution,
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
  findCodeFile,
  findRuntimeModules,
  findSettledEvals,
  finishDeferredReads,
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
} from "../../sema/resolve/code-host.ts";

export class LoadHostAsCodeHost extends CodeHost {
  constructor(readonly it: Pinned<LoadHost>) {
    super();
  }

  parseRuntimePackageJson(b: Bytes): Json | null {
    return loadHostParseRuntimePackageJson(this.it, b);
  }

  parseRuntimeTsconfig(b: Bytes): Json | null {
    return this.it.parseRuntimeTsconfig(b);
  }

  resolveCode(a: CodeRequest): HostResolution {
    return this.it.resolveCode(a);
  }

  findCodeFile(a: FileSearch): FoundCode {
    return this.it.findCodeFile(a);
  }

  resolveRuntimeModule(a: Bytes): HostResolution {
    return this.it.resolveRuntimeModule(a);
  }

  isNameForTranspilerAlone(a: Bytes): boolean {
    return this.it.isNameForTranspilerAlone(a);
  }

  leavesToRunTime(a: Bytes): boolean {
    return this.it.leavesToRunTime(a);
  }

  namesFileWithSideEffects(a: Bytes, b: Bytes, c: Bytes): boolean {
    return this.it.namesFileWithSideEffects(a, b, c);
  }

  leavesPackagesOutside(): boolean {
    return this.it.leavesPackagesOutside();
  }

  noteGuessesLeftOut(a: Bytes | null): void {
    this.it.noteGuessesLeftOut(a);
  }

  isCode(a: Bytes): boolean {
    return this.it.isCode(a);
  }

  isDataFile(a: Bytes, b: CodeImportKind, c: Bytes | null): boolean {
    return this.it.isDataFile(a, b, c);
  }

  noteFileLeftOut(a: Pinned<ComputedCodeRequest>, b: Bytes, c: boolean): void {
    this.it.noteFileLeftOut(a, b, c);
  }

  noteTypedFile(a: Pinned<ComputedCodeRequest>, b: Bytes): void {
    this.it.noteTypedFile(a, b);
  }

  standsForTextThatCannotBeRead(a: DynAny): boolean {
    return this.it.standsForTextThatCannotBeRead(a);
  }

  kindOfFileMissingAtBuild(): ExternalKind | null {
    return this.it.kindOfFileMissingAtBuild();
  }

  createModuleFromDataUrl(a: Bytes): Pinned<Buf> | null {
    return this.it.createModuleFromDataUrl(a);
  }

  createFileOfDatabase(a: Bytes): Pinned<Buf> | null {
    return this.it.createFileOfDatabase(a);
  }

  holdsModulesWithQueries(): boolean {
    return this.it.holdsModulesWithQueries();
  }

  hasLoaderAtRunTime(): boolean {
    return this.it.input.options.load.runsTests;
  }

  typesAskedWhereOptionsAreUnread(a: Bytes): Lasting<Bytes[]> {
    return this.it.typesAskedWhereOptionsAreUnread(a);
  }

  addModuleWithQuery(a: Bytes, b: Bytes, c: CodeImportKind): Pinned<Buf> | null {
    return this.it.addModuleWithQuery(a, b, c);
  }

  fileOfModule(a: Bytes): Bytes {
    return this.it.fileOfModule(a);
  }

  directoryOf(a: Bytes): Cow<Bytes, Pinned<Buf>> {
    return this.it.directoryOfBytes(a);
  }

  isGivenInMemory(a: Bytes): boolean {
    return this.it.isGivenInMemory(a);
  }

  directoryOfDynamicImports(a: Bytes): Cow<Bytes, Pinned<Buf>> {
    return this.it.directoryOfDynamicImports(a);
  }

  findRuntimeModules(a: Bytes, b: Bytes): Pinned<Vec<HostResolution>> {
    return this.it.findRuntimeModules(a, b);
  }

  compilerDeclarations(): Pinned<Vec<Pinned<Buf>>> {
    return pinned(this.it.compilerDeclarations());
  }

  declarationsBesideBunTypes(a: boolean): Pinned<Vec<Pinned<Buf>>> {
    return pinned(this.it.declarationsBesideBunTypes(a));
  }

  declarationsInPlaceOfBunTypes(): Pinned<Buf> | null {
    return this.it.declarationsInPlaceOfBunTypes();
  }

  typeRootInPlaceOfBunTypes(): Pinned<Buf> | null {
    return this.it.typeRootInPlaceOfBunTypes();
  }

  errorsWithBunTypes(): Lasting<[Pinned<Buf>, u32][]> | null {
    return errorsWithBunTypes<Pinned<LoadHost>>(this.it);
  }

  loaderOf(a: Pinned<LoaderRequest>): u8 {
    return this.it.loaderOf(a);
  }

  loadsAsCode(a: Bytes, b: u8): boolean {
    return this.it.loadsAsCode(a, b);
  }

  readCode(a: Bytes): CodeRead {
    return this.it.readCode(a);
  }

  isReadByPlugin(a: Bytes): boolean {
    return this.it.isReadByPlugin(a);
  }

  finishDeferredReads(): Pinned<Vec<[Pinned<Buf>, Cow<Bytes, Pinned<Buf>>]>> {
    return pinned(this.it.finishDeferredReads());
  }

  canReadInBackground(a: Bytes, b: u8): boolean {
    return this.it.canReadInBackground(a, b);
  }

  startBackgroundReads(a: Lasting<Bytes[]>): boolean {
    return this.it.startBackgroundReads(a);
  }

  readsInBackgroundAfterLoad(): boolean {
    return this.it.readsInBackgroundAfterLoad;
  }

  readInBackground(a: Bytes): void {
    this.it.readInBackground(a);
  }

  isPluginSource(a: Bytes): boolean {
    return this.it.isPluginSource(a);
  }

  loaderOfCodeInPlaceOfTypedFile(a: Bytes): u8 | null {
    return this.it.loaderOfCodeInPlaceOfTypedFile(a);
  }

  mayLoadFilesAgain(): boolean {
    return this.it.codeHostMayLoadFilesAgain();
  }

  loaderOfModuleForm(a: Bytes): u8 | null {
    return this.it.loaderOfModuleForm(a);
  }

  isLibraryFile(a: Bytes): boolean {
    return isLibraryFile<Pinned<LoadHost>>(this.it, a);
  }

  mayAnyFileBecomeMainModule(): boolean {
    return this.it.mayAnyFileBecomeMainModule();
  }

  mayStartWorkers(): boolean {
    return this.it.codeHostMayStartWorkers();
  }

  isSeenOnlyByName(a: Bytes): boolean {
    return isSeenOnlyByName<Pinned<LoadHost>>(this.it, a);
  }

  objectPrototypeTakesNames(): boolean {
    return this.it.input.options.load.runsTests;
  }

  hoistsTopLevelVariables(a: Bytes): boolean {
    return hoistsTopLevelVariables<Pinned<LoadHost>>(this.it, a);
  }

  isEvaluatedText(a: Bytes): boolean {
    return this.it.isEvaluatedText(a);
  }

  parseCode(b: Pinned<CodeParseRequest>, c: Bytes, d: Pinned<Interner>): Pinned<ParsedCode> {
    return this.it.parseCode(b, c, d);
  }

  runMacros(b: Pinned<Interner>, c: MacroRequest, d: Ref<DynAny | null>): Lasting<[u32, HostValue][]> {
    return this.it.runMacros(b, c, d);
  }

  transformTreeBeforeBinding(b: Pinned<Interner>, c: Pinned<EarlyTransformRequest>, d: Ref<DynAny | null>): boolean {
    return this.it.transformTreeBeforeBinding(b, c, d);
  }

  transformTree(b: Pinned<Interner>, c: Pinned<TransformRequest>, d: Ref<DynAny | null>): TreeChange {
    return this.it.transformTree(b, c, d);
  }

  findSettledEvals(a: Pinned<FileInInArena>, b: Pinned<BoundInInArena>, c: Pinned<Interner>): Pinned<Vec<u32>> {
    return pinned(this.it.findSettledEvals(a, b, c));
  }

  copyFactories(
    b: Pinned<Interner>,
    c: Pinned<FileInInArena>,
    d: Pinned<BoundInInArena>,
    e: Pinned<Decisions>,
    f: Ref<DynAny | null>,
  ): TreeChange {
    return this.it.copyFactories(b, c, d, e, f);
  }

  finishFile(a: Pinned<FinishedFile>, b: Ref<DynAny | null>): Pinned<Vec<HostResolution>> {
    return this.it.finishFile(a, b);
  }

  followsImportsOnRequest(): boolean {
    return followsImportsOnRequest<Pinned<LoadHost>>(this.it);
  }

  chooseImportsToFollow(a: Lasting<ParsedFile[]>): Pinned<Vec<[u32, Pinned<Buf>]>> {
    return pinned(chooseImportsToFollow(this.it, a));
  }

  read(a: Bytes): Cow<Bytes, Pinned<Buf>> | null {
    return this.it.read(a);
  }

  readSource(a: Bytes): Cow<Bytes, Pinned<Buf>> {
    return this.it.readSource(a);
  }

  isSeenInPart(a: Bytes): boolean {
    return isSeenInPart<Pinned<LoadHost>>(this.it, a);
  }

  readPartSeenByEveryFile(a: Bytes): Cow<Bytes, Pinned<Buf>> {
    return readPartSeenByEveryFile<Pinned<LoadHost>>(this.it, a);
  }

  isSeenByEveryFile(a: Bytes, b: u32): boolean {
    return isSeenByEveryFile<Pinned<LoadHost>>(this.it, a, b);
  }

  origin(a: Bytes): usize {
    return this.it.origin(a);
  }

  takeUnreadable(): Pinned<Vec<Pinned<Buf>>> {
    return pinned(this.it.takeUnreadable());
  }

  fileStamp(a: Bytes): FileStamp | null {
    return this.it.fileStamp(a);
  }

  isFile(a: Bytes): boolean {
    return this.it.isFile(a);
  }

  isDir(a: Bytes): boolean {
    return this.it.isDir(a);
  }

  realpath(a: Bytes): Pinned<Buf> {
    return this.it.realpath(a);
  }

  listDir(a: Bytes): Pinned<Vec<Pinned<Buf>>> {
    return this.it.listDir(a);
  }

  entries(a: Bytes): [Pinned<Vec<Pinned<Buf>>>, Pinned<Vec<Pinned<Buf>>>] {
    return this.it.entries(a);
  }

  isCaseSensitive(): boolean {
    return this.it.isCaseSensitive();
  }

  scriptKind(a: Bytes): ScriptKind | null {
    return this.it.scriptKind(a);
  }

  extraFileExtensions(): Lasting<[Pinned<Buf>, ScriptKind][]> {
    return this.it.extraFileExtensions();
  }

  scriptsOfPage(a: Bytes): Pinned<Vec<Pinned<Buf>>> {
    return this.it.scriptsOfPage(a);
  }

  parse(b: Bytes, c: Bytes, d: Pinned<Interner>, e: ParseOptions): Pinned<FileInInArena> {
    return this.it.parse(b, c, d, e);
  }

  parseTopLevel(b: Bytes, c: Bytes, d: Pinned<Interner>, e: ParseOptions): Pinned<FileInInArena> | null {
    return this.it.parseTopLevel(b, c, d, e);
  }

  parsePackageJson(b: Bytes): Json | null {
    return this.it.parsePackageJson(b);
  }

  extendedConfig(a: Bytes): DynAny | null {
    return this.it.extendedConfig(a);
  }

  cacheExtendedConfig(a: Bytes, b: () => DynAny): void {
    this.it.cacheExtendedConfig(a, b);
  }

  sharedPaths(a: Pinned<Vec<[Pinned<Buf>, Pinned<Vec<Pinned<Buf>>>]>>): Pinned<Vec<[Pinned<Buf>, Pinned<Vec<Pinned<Buf>>>]>> {
    return this.it.sharedPaths(a);
  }

  parallel(a: usize, b: (a: usize) => void): void {
    this.it.parallel(a, b);
  }

  parallelWhile(a: usize, b: (a: usize) => void, c: () => void): void {
    this.it.parallelWhile(a, b, c);
  }

  runRegionsInline(a: () => void): void {
    this.it.runRegionsInline(a);
  }

  isSingleThreaded(): boolean {
    return this.it.isSingleThreaded();
  }

  endsTheProcess(a: boolean): boolean {
    return endsTheProcess<Pinned<LoadHost>>(this.it, a);
  }

  helpersNow(): usize | null {
    return this.it.helpersNow();
  }

  withHelpers(a: usize, b: usize, c: (a: usize) => void): void {
    this.it.withHelpers(a, b, c);
  }

  loaded(): void {
    this.it.loaded();
  }

  threads(): usize {
    return this.it.threads();
  }

  logStepsOfLoad(): ((a: string) => void) | null {
    return this.it.logStepsOfLoad();
  }

  ioPool(): true | null {
    return this.it.ioPool();
  }
}

export class RuntimeHostAsCodeHost extends CodeHost {
  constructor(readonly it: Pinned<RuntimeHost>) {
    super();
  }

  parseRuntimePackageJson(b: Bytes): Json | null {
    return this.it.parseRuntimePackageJson(b);
  }

  parseRuntimeTsconfig(b: Bytes): Json | null {
    return this.it.parseRuntimeTsconfig(b);
  }

  resolveCode(a: CodeRequest): HostResolution {
    return this.it.resolveCode(a);
  }

  findCodeFile(a: FileSearch): FoundCode {
    return findCodeFile(this.it, a);
  }

  resolveRuntimeModule(a: Bytes): HostResolution {
    return this.it.resolveRuntimeModule(a);
  }

  isNameForTranspilerAlone(a: Bytes): boolean {
    return isNameForTranspilerAlone<Pinned<RuntimeHost>>(this.it, a);
  }

  leavesToRunTime(a: Bytes): boolean {
    return leavesToRunTime<Pinned<RuntimeHost>>(this.it, a);
  }

  namesFileWithSideEffects(a: Bytes, b: Bytes, c: Bytes): boolean {
    return namesFileWithSideEffects<Pinned<RuntimeHost>>(this.it, a, b, c);
  }

  leavesPackagesOutside(): boolean {
    return leavesPackagesOutside<Pinned<RuntimeHost>>(this.it);
  }

  noteGuessesLeftOut(a: Bytes | null): void {}

  isCode(a: Bytes): boolean {
    return isCode<Pinned<RuntimeHost>>(this.it, a);
  }

  isDataFile(a: Bytes, b: CodeImportKind, c: Bytes | null): boolean {
    return isDataFile<Pinned<RuntimeHost>>(this.it, a, b, c);
  }

  noteFileLeftOut(a: Pinned<ComputedCodeRequest>, b: Bytes, c: boolean): void {}

  noteTypedFile(a: Pinned<ComputedCodeRequest>, b: Bytes): void {}

  standsForTextThatCannotBeRead(a: DynAny): boolean {
    return standsForTextThatCannotBeRead<Pinned<RuntimeHost>>(this.it, a);
  }

  kindOfFileMissingAtBuild(): ExternalKind | null {
    return kindOfFileMissingAtBuild<Pinned<RuntimeHost>>(this.it);
  }

  createModuleFromDataUrl(a: Bytes): Pinned<Buf> | null {
    return createModuleFromDataUrl<Pinned<RuntimeHost>>(this.it, a);
  }

  createFileOfDatabase(a: Bytes): Pinned<Buf> | null {
    return createFileOfDatabase<Pinned<RuntimeHost>>(this.it, a);
  }

  holdsModulesWithQueries(): boolean {
    return holdsModulesWithQueries<Pinned<RuntimeHost>>(this.it);
  }

  hasLoaderAtRunTime(): boolean {
    return hasLoaderAtRunTime<Pinned<RuntimeHost>>(this.it);
  }

  typesAskedWhereOptionsAreUnread(a: Bytes): Lasting<Bytes[]> {
    return typesAskedWhereOptionsAreUnread<Pinned<RuntimeHost>>(this.it, a);
  }

  addModuleWithQuery(a: Bytes, b: Bytes, c: CodeImportKind): Pinned<Buf> | null {
    return addModuleWithQuery<Pinned<RuntimeHost>>(this.it, a, b, c);
  }

  fileOfModule(a: Bytes): Bytes {
    return fileOfModule<Pinned<RuntimeHost>>(this.it, a);
  }

  directoryOf(a: Bytes): Cow<Bytes, Pinned<Buf>> {
    return directoryOf<Pinned<RuntimeHost>>(this.it, a);
  }

  isGivenInMemory(a: Bytes): boolean {
    return isGivenInMemory<Pinned<RuntimeHost>>(this.it, a);
  }

  directoryOfDynamicImports(a: Bytes): Cow<Bytes, Pinned<Buf>> {
    return directoryOfDynamicImports<Pinned<RuntimeHost>>(this.it, a);
  }

  findRuntimeModules(a: Bytes, b: Bytes): Pinned<Vec<HostResolution>> {
    return findRuntimeModules(this.it, a, b);
  }

  compilerDeclarations(): Pinned<Vec<Pinned<Buf>>> {
    return pinned(compilerDeclarations(this.it));
  }

  declarationsBesideBunTypes(a: boolean): Pinned<Vec<Pinned<Buf>>> {
    return pinned(declarationsBesideBunTypes(this.it, a));
  }

  declarationsInPlaceOfBunTypes(): Pinned<Buf> | null {
    return declarationsInPlaceOfBunTypes<Pinned<RuntimeHost>>(this.it);
  }

  typeRootInPlaceOfBunTypes(): Pinned<Buf> | null {
    return typeRootInPlaceOfBunTypes<Pinned<RuntimeHost>>(this.it);
  }

  errorsWithBunTypes(): Lasting<[Pinned<Buf>, u32][]> | null {
    return errorsWithBunTypes<Pinned<RuntimeHost>>(this.it);
  }

  loaderOf(a: Pinned<LoaderRequest>): u8 {
    return loaderOf<Pinned<RuntimeHost>>(this.it, a);
  }

  loadsAsCode(a: Bytes, b: u8): boolean {
    return loadsAsCode<Pinned<RuntimeHost>>(this.it, a, b);
  }

  readCode(a: Bytes): CodeRead {
    return readCode<Pinned<RuntimeHost>>(this.it, a);
  }

  isReadByPlugin(a: Bytes): boolean {
    return isReadByPlugin<Pinned<RuntimeHost>>(this.it, a);
  }

  finishDeferredReads(): Pinned<Vec<[Pinned<Buf>, Cow<Bytes, Pinned<Buf>>]>> {
    return pinned(finishDeferredReads(this.it));
  }

  canReadInBackground(a: Bytes, b: u8): boolean {
    return canReadInBackground<Pinned<RuntimeHost>>(this.it, a, b);
  }

  startBackgroundReads(a: Lasting<Bytes[]>): boolean {
    return startBackgroundReads<Pinned<RuntimeHost>>(this.it, a);
  }

  readsInBackgroundAfterLoad(): boolean {
    return readsInBackgroundAfterLoad<Pinned<RuntimeHost>>(this.it);
  }

  readInBackground(a: Bytes): void {}

  isPluginSource(a: Bytes): boolean {
    return isPluginSource<Pinned<RuntimeHost>>(this.it, a);
  }

  loaderOfCodeInPlaceOfTypedFile(a: Bytes): u8 | null {
    return loaderOfCodeInPlaceOfTypedFile<Pinned<RuntimeHost>>(this.it, a);
  }

  mayLoadFilesAgain(): boolean {
    return mayLoadFilesAgain<Pinned<RuntimeHost>>(this.it);
  }

  loaderOfModuleForm(a: Bytes): u8 | null {
    return loaderOfModuleForm<Pinned<RuntimeHost>>(this.it, a);
  }

  isLibraryFile(a: Bytes): boolean {
    return this.it.isLibraryFile(a);
  }

  mayAnyFileBecomeMainModule(): boolean {
    return mayAnyFileBecomeMainModule<Pinned<RuntimeHost>>(this.it);
  }

  mayStartWorkers(): boolean {
    return mayStartWorkers<Pinned<RuntimeHost>>(this.it);
  }

  isSeenOnlyByName(a: Bytes): boolean {
    return this.it.isSeenOnlyByName(a);
  }

  objectPrototypeTakesNames(): boolean {
    return objectPrototypeTakesNames<Pinned<RuntimeHost>>(this.it);
  }

  hoistsTopLevelVariables(a: Bytes): boolean {
    return this.it.hoistsTopLevelVariables(a);
  }

  isEvaluatedText(a: Bytes): boolean {
    return isEvaluatedText<Pinned<RuntimeHost>>(this.it, a);
  }

  parseCode(b: Pinned<CodeParseRequest>, c: Bytes, d: Pinned<Interner>): Pinned<ParsedCode> {
    return this.it.parseCode(b, c, d);
  }

  runMacros(b: Pinned<Interner>, c: MacroRequest, d: Ref<DynAny | null>): Lasting<[u32, HostValue][]> {
    return runMacros<Pinned<RuntimeHost>>(this.it, b, c, d);
  }

  transformTreeBeforeBinding(b: Pinned<Interner>, c: Pinned<EarlyTransformRequest>, d: Ref<DynAny | null>): boolean {
    return transformTreeBeforeBinding<Pinned<RuntimeHost>>(this.it, b, c, d);
  }

  transformTree(b: Pinned<Interner>, c: Pinned<TransformRequest>, d: Ref<DynAny | null>): TreeChange {
    return transformTree<Pinned<RuntimeHost>>(this.it, b, c, d);
  }

  findSettledEvals(a: Pinned<FileInInArena>, b: Pinned<BoundInInArena>, c: Pinned<Interner>): Pinned<Vec<u32>> {
    return pinned(findSettledEvals(this.it, a, b, c));
  }

  copyFactories(
    b: Pinned<Interner>,
    c: Pinned<FileInInArena>,
    d: Pinned<BoundInInArena>,
    e: Pinned<Decisions>,
    f: Ref<DynAny | null>,
  ): TreeChange {
    return copyFactories<Pinned<RuntimeHost>>(this.it, b, c, d, e, f);
  }

  finishFile(a: Pinned<FinishedFile>, b: Ref<DynAny | null>): Pinned<Vec<HostResolution>> {
    return this.it.finishFile(a, b);
  }

  followsImportsOnRequest(): boolean {
    return this.it.followsImportsOnRequest();
  }

  chooseImportsToFollow(a: Lasting<ParsedFile[]>): Pinned<Vec<[u32, Pinned<Buf>]>> {
    return pinned(this.it.chooseImportsToFollow(a));
  }

  read(a: Bytes): Cow<Bytes, Pinned<Buf>> | null {
    return this.it.read(a);
  }

  readSource(a: Bytes): Cow<Bytes, Pinned<Buf>> {
    return this.it.readSource(a);
  }

  isSeenInPart(a: Bytes): boolean {
    return this.it.isSeenInPart(a);
  }

  readPartSeenByEveryFile(a: Bytes): Cow<Bytes, Pinned<Buf>> {
    return this.it.readPartSeenByEveryFile(a);
  }

  isSeenByEveryFile(a: Bytes, b: u32): boolean {
    return this.it.isSeenByEveryFile(a, b);
  }

  origin(a: Bytes): usize {
    return this.it.origin(a);
  }

  takeUnreadable(): Pinned<Vec<Pinned<Buf>>> {
    return pinned(this.it.takeUnreadable());
  }

  fileStamp(a: Bytes): FileStamp | null {
    return fileStamp<Pinned<RuntimeHost>>(this.it, a);
  }

  isFile(a: Bytes): boolean {
    return this.it.isFile(a);
  }

  isDir(a: Bytes): boolean {
    return this.it.isDir(a);
  }

  realpath(a: Bytes): Pinned<Buf> {
    return this.it.realpath(a);
  }

  listDir(a: Bytes): Pinned<Vec<Pinned<Buf>>> {
    return this.it.listDir(a);
  }

  entries(a: Bytes): [Pinned<Vec<Pinned<Buf>>>, Pinned<Vec<Pinned<Buf>>>] {
    return this.it.entries(a);
  }

  isCaseSensitive(): boolean {
    return this.it.isCaseSensitive();
  }

  scriptKind(a: Bytes): ScriptKind | null {
    return this.it.scriptKind(a);
  }

  extraFileExtensions(): Lasting<[Pinned<Buf>, ScriptKind][]> {
    return this.it.extraFileExtensions();
  }

  scriptsOfPage(a: Bytes): Pinned<Vec<Pinned<Buf>>> {
    return this.it.scriptsOfPage(a);
  }

  parse(b: Bytes, c: Bytes, d: Pinned<Interner>, e: ParseOptions): Pinned<FileInInArena> {
    return this.it.parse(b, c, d, e);
  }

  parseTopLevel(b: Bytes, c: Bytes, d: Pinned<Interner>, e: ParseOptions): Pinned<FileInInArena> | null {
    return this.it.parseTopLevel(b, c, d, e);
  }

  parsePackageJson(b: Bytes): Json | null {
    return runtimeHostParsePackageJson(this.it, b);
  }

  extendedConfig(a: Bytes): DynAny | null {
    return this.it.extendedConfig(a);
  }

  cacheExtendedConfig(a: Bytes, b: () => DynAny): void {
    this.it.cacheExtendedConfig(a, b);
  }

  sharedPaths(a: Pinned<Vec<[Pinned<Buf>, Pinned<Vec<Pinned<Buf>>>]>>): Pinned<Vec<[Pinned<Buf>, Pinned<Vec<Pinned<Buf>>>]>> {
    return this.it.sharedPaths(a);
  }

  parallel(a: usize, b: (a: usize) => void): void {
    this.it.parallel(a, b);
  }

  parallelWhile(a: usize, b: (a: usize) => void, c: () => void): void {
    this.it.parallelWhile(a, b, c);
  }

  runRegionsInline(a: () => void): void {
    this.it.runRegionsInline(a);
  }

  isSingleThreaded(): boolean {
    return this.it.isSingleThreaded();
  }

  endsTheProcess(a: boolean): boolean {
    return endsTheProcess<Pinned<RuntimeHost>>(this.it, a);
  }

  helpersNow(): usize | null {
    return this.it.helpersNow();
  }

  withHelpers(a: usize, b: usize, c: (a: usize) => void): void {
    this.it.withHelpers(a, b, c);
  }

  loaded(): void {
    this.it.loaded();
  }

  threads(): usize {
    return this.it.threads();
  }

  logStepsOfLoad(): ((a: string) => void) | null {
    return this.it.logStepsOfLoad();
  }

  ioPool(): true | null {
    return this.it.ioPool();
  }
}

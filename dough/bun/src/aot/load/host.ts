"use on demand";
"use among threads";
import { Buf, concat, orderOfBytes, stripPrefixBytes, stripSuffix } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, endsWithText, isAsciiBlank, isSame, isText, kept, startsWithText } from "../../../rust/bytes.ts";
import { Ref, holdsFor, isSomeAnd, orderOf } from "../../../rust/core.ts";
import { eqIgnoreAsciiCase } from "../../../rust/formatting.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { ThrownUsize, positionFrom } from "../../../rust/lists.ts";
import { boxed } from "../../../rust/pointers.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, mappedList, pinned, roomy, searchBy, vecOf } from "../../../rust/vec.ts";
import { isUtf8 } from "../../../simd/utf8.ts";
import { Relaxed, bitOf, ch, int, letters, subarray, u64 } from "dough";
import { ParsedSourceAsAny } from "../behind.ts";
import type { BuiltinNames } from "../builtins/names.ts";
import type { Platforms } from "../builtins/table/entries.ts";
import { FileDiagnostic, LoadMessages } from "../diagnostics.ts";
import { logDiagnostic } from "../diagnostics/sink.ts";
import { CodesCode } from "../diagnostic-codes.ts";
import { SourceFile, type SourceProvider, isShortBlankText } from "./source-provider.ts";
import { isUrlWithText, loaderByName, loaderName, loaderNamedByPath_VecU8, parsesTextAsData } from "../module-keys.ts";
import { EntryText, type Options } from "../options.ts";
import { BuiltinUseInput, asksForWhatUnseenCodeFinds, finishApplicationFile, isModuleWithSource } from "./builtin-uses.ts";
import { blankCommonjsWrapper, blankCommonjsWrapperWithTail, isBundledCommonjs } from "./bundled-commonjs.ts";
import { TEXT } from "./compiler-declarations.ts";
import { ScanInput, scanFile } from "./contents/scan.ts";
import {
  countHighestLevelOnWay,
  findFileNamedAsInExecutable,
  findFileOnWay,
  findWayNamedAsInExecutable,
} from "./contents/worker-entries.ts";
import { copyFactories } from "./copied-factories.ts";
import { parseDataModule } from "./data-modules.ts";
import { contains, isExternal } from "./externals.ts";
import { writeImportFunctions } from "./import-functions.ts";
import { expandCalls } from "./import-meta-glob.ts";
import { isHostPath } from "./index.ts";
import { CodeBeside, writeKnownEvaluations } from "./known-evaluations.ts";
import { findSettledEvals } from "./known-evaluations/settled.ts";
import {
  BY_NAME,
  HostLoaderKindTag,
  givesData,
  hostLoaderKind,
  isTakenByWrittenType,
  loaderByPath,
  readsRawBytes,
  scriptKindOf,
  toHostLoader,
  toHostLoaderOfAttribute,
} from "./loaders.ts";
import { keepOwnRequire } from "./made-own-require.ts";
import { findManualMocks } from "./manual-mocks.ts";
import { computeDisplayPath, computeProgramPath, computeRelativePath, countFolders, countLevelsAbove } from "./module-paths.ts";
import { ModulesWithQueries, findWorkerConstructor, hasViteSuffix } from "./modules-with-queries.ts";
import { constructObjectsCreatedBelow } from "./objects-created-below.ts";
import { type ModuleText, ModuleTextKind, PluginModules, type PluginResolution, PluginResolutionKind } from "./plugin-modules.ts";
import { DECLARATIONS, DECLARATIONS_PATH, ReactCompiler } from "./react-compiler.ts";
import { ThrownRangeUsize } from "./records.ts";
import { type RuntimeModules, RuntimeResolutionKind } from "./runtime-modules.ts";
import {
  GLOBALS_OF_TEST_RUNNER,
  GLOBALS_THAT_NOTHING_DECLARES_PATH,
  OTHER_NAMES_OF_TEST_RUNNER,
  OTHER_NAMES_OF_TEST_RUNNER_PATH,
  TYPE_ROOT,
  entries,
  globalsThatNothingDeclares,
  isDir,
  isFile as runtimeTypesIsFile,
  read,
} from "./runtime-types.ts";
import {
  FileWithQuery,
  JSON_PARSE_ERROR_FOR_BLANK_TEXT,
  ParsedSource,
  PluginModuleName,
  type SourceKind,
  SourceKindTag,
  parsedSourceMut,
} from "./sources.ts";
import { FileOfTestRun, importUsedNames } from "./test-runner-names.ts";
import { isTakenByJsonParse } from "./text-for-json-parse.ts";
import { names } from "../modules/side-effects.ts";
import { StepClock } from "../statistics.ts";
import { lookAtFileOfRun } from "../test-runs/index.ts";
import { LOC_EMPTY, Location, type Log, type Source } from "../../ast/index.ts";
import { Loader, loaderFromString } from "../../ast/loader.ts";
import { CodeGenerationFromStrings } from "../../bun-core/code-generation.ts";
import { containsChar, immutableCountChar, isAllWhitespace } from "../../bun-core/string/immutable.ts";
import { runtimeModuleRegistryId } from "../../codegen/aot-builtin-ids.ts";
import { Stage } from "../../codegen/aot-schema-interface.ts";
import { u32Cmp, u32Hash, vecExprFlagsDefault, vecU8CmpOrd } from "../../common/answers.ts";
import { OfBuf } from "../../common/manuals.ts";
import { dropDisk } from "../../common/members.ts";
import { ThrownFailed } from "../../common/records.ts";
import { type Cow, CowKind, cowDefault_739, cowDeref, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { mapAfter } from "../../model/alloc/collections/btree/map.ts";
import { BTreeSet, type Iter as BtreeSetIter } from "../../model/alloc/collections/btree/set.ts";
import { allocSliceCopy } from "../../model/alloc/mimalloc-arena.ts";
import { nameOfText } from "../../model/aot-interface/module-keys.ts";
import { finishDeferredReads } from "../../model/aot/load/plugin-modules.ts";
import type { DynAny } from "../../model/core/any.ts";
import type { Send } from "../../model/core/marker.ts";
import { type FxHasher, fxBuildHasherBuildHasher } from "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { HashSet, Iter as HashSetIter } from "../../model/std/collections/hash/set.ts";
import { PathName, basename, extension as pathsExtension } from "../../paths/index.ts";
import { pathBufferPoolGet } from "../../paths/path-buffer-pool.ts";
import { Alias } from "../../resolve-builtins/hardcoded-module.ts";
import { Interner } from "../../sema/atom.ts";
import type { BoundInInArena } from "../../sema/bind/index.ts";
import { DiagnosticClass } from "../../sema/check/aot/diagnostic-class.ts";
import { COMPILER_DECLARATIONS_PATH } from "../../sema/check/aot/program-symbols.ts";
import { Disk, fromArgument, fromNative, isBundled, isRegularFile, toNative } from "../../sema/driver/host.ts";
import { LibsKind } from "../../sema/driver/index.ts";
import type { Decisions } from "../../sema/fold.ts";
import {
  type CallId,
  type Diagnostic,
  DiagnosticKind,
  type ExprId,
  ExprKindTag,
  StmtKindTag,
  exprIdCmp,
  fileInIsInJsdoc,
} from "../../sema/hir.ts";
import { type DataValue, DataValueKind, FOLDER_OF_DATABASE, type HostValue, HostValueKind } from "../../sema/hir-from-data.ts";
import { fileInOnlyDeclares, findTranspiledMark } from "../../sema/hir/runtime-syntax.ts";
import type { Json } from "../../sema/json.ts";
import { format, message } from "../../sema/messages.ts";
import { ModuleFormat } from "../../sema/module-format.ts";
import { type FileInInArena, NodeDataKind } from "../../sema/node.ts";
import { appearsToBeBinary } from "../../sema/parser/index.ts";
import { CompileParseOptions, parseForCompile } from "../../sema/parser/summarize/compile.ts";
import { byteRangeOfNode } from "../../sema/program/code-file.ts";
import type { HostLoader } from "../../sema/program/code-graph.ts";
import {
  DynHost,
  FILE_STAMP_IMMUTABLE,
  type FileStamp,
  ModuleDetection,
  type ParseOptions,
  ScriptKind,
  endsTheProcess,
  helpersNow,
  isDeclarationFileName,
  isSeenByEveryFile,
  isSeenInPart,
  isSingleThreaded,
  join,
  origin,
  parentDirectory,
  readPartSeenByEveryFile,
  scriptKindDiffersFromName,
  scriptKindFromFileName,
  scriptKindIsJavascript,
  toPath,
  toPathIn,
} from "../../sema/resolve.ts";
import { CodeImportForm, CodeImportKind, type CodeRequest, type ComputedCodeRequest, ExternalKind } from "../../sema/resolve/code.ts";
import {
  type CodeParseRequest,
  type CodeRead,
  CodeReadKind,
  EarlyTransformRequest,
  FileSearch,
  type FinishedFile,
  type FoundCode,
  FoundCodeKind,
  type HostResolution,
  HostResolutionKind,
  type LoaderRequest,
  type MacroRequest,
  ParsedCode,
  type TransformRequest,
  TreeChange,
} from "../../sema/resolve/code-host.ts";
import { Session } from "../../sema/session.ts";
import { sharedSortUnstable, sharedSortUnstable10, sharedSortUnstable_VecU8AndVecU8 } from "../../sema/util.ts";
import { GuardedBy, GuardedBy2 } from "../../threading/guarded.ts";
import { parsesInBunRun } from "../../ahead.ts";

const ALL_TABLE: Lasting<Bytes[]> = [
  letters("json"),
  letters("jsonc"),
  letters("json5"),
  letters("toml"),
  letters("yaml"),
  letters("xml"),
  letters("text"),
  letters("file"),
];

const A_FILE_THAT: Bytes = letters(
  'a file that begins with "// @bun @bun-cjs" and does not go on with the function that bun build --format=cjs --target=bun writes',
);

const A_PLUGIN_THAT: Bytes = letters("a plugin that still defers a file after every other module has loaded");

class LoadHostAsHost extends DynHost {
  constructor(readonly it: Pinned<LoadHost>) {
    super();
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

export function loadHostParseRuntimePackageJson(self: Pinned<LoadHost>, text: Bytes): Json | null {
  "use inline";
  return self.disk.parseRuntimePackageJson(text);
}

const BUNDLE_MODULE: Bytes = bytesOf("bun:bundle");

const EMPTY_MODULE: Bytes = bytesOf("export {};");

const JSON_PARSE_ERROR: Bytes = bytesOf("JSON Parse error: Unable to parse JSON string");

const PAGE_NOT_NAMED_AS_ONE: Bytes = bytesOf("bun test --aot imports an HTML page only from a file that is named as one, like page.html");

const EXTENSIONS_OF_ENTRY_POINT_SOURCES: Lasting<Bytes[]> = [
  letters("ts"),
  letters("tsx"),
  letters("jsx"),
  letters("mjs"),
  letters("mts"),
  letters("cjs"),
  letters("cts"),
];

function describeParseFailure(hir: Pinned<FileInInArena>, text: Bytes): Pinned<Buf> | null {
  const diagnostics = cowDeref<Diagnostic, Records<Diagnostic>>(hir.diagnostics);
  const first =
    diagnostics.find(
      item => item.kind === DiagnosticKind.Parse && item.class_ === DiagnosticClass.EarlyError && !fileInIsInJsdoc(hir, item.start),
    ) ?? null;
  if (first === null) return null;
  const sentence = pinned(new Buf());
  const category = message(first.code);
  if (category !== null) {
    const template = category[1];
    format(sentence, template, first.args);
  }
  const before = text.subarray(0, Math.min(text.length, first.start));
  const line = immutableCountChar(before, 10) + 1;
  let count = 0;
  for (let i = before.length - 1; i >= 0; i--) {
    if (before[i] === 10) break;
    count++;
  }
  const column = count + 1;
  sentence.addText(` (${line}:${column})`);
  return sentence;
}

function askBySyntax(request: Pinned<TransformRequest>): Pinned<EarlyTransformRequest> {
  const analysis = request.analysis;
  return new EarlyTransformRequest(
    request.path,
    request.hir,
    analysis.moduleFormat,
    /* takesImportStatements */ analysis.moduleFormat === ModuleFormat.Esm || !analysis.moduleFormats.isDecidedByText(),
    request.settings,
    request.importMetaMain,
  );
}

export function createDisk(options: Pinned<Options>, threads: usize): Pinned<Disk> {
  const load = options.load;
  const all = load.inMemoryFiles.all();
  const map = pinned(HashMap.default2<Pinned<Buf>, Pinned<Buf>, typeof OfBuf>(OfBuf));
  for (const [path, contents] of all) {
    const k = pinned(fromNative(path.bytes()));
    const v = pinned(contents.clone());
    map.insert_4<Pinned<Buf>>(k, v);
  }
  const projectRoot = pinned(fromNative(load.projectRoot.bytes()));
  const disk = pinned(Disk.withAlreadyRead(threads, map, projectRoot.bytes()).startedIn(options.code.workingDirectory.bytes()));
  let diskLives = true;
  try {
    const typescriptLibs = options.typescriptLibs;
    if (typescriptLibs.kind === LibsKind.Bundled) disk.bundledLibs = typescriptLibs.value;
    const listener: ((a: Bytes) => void) | null = options.aot.beforeRead;
    if (listener !== null) {
      disk.beforeRead = (path: Bytes): void => {
        listener(path);
      };
    }
    diskLives = false;
    return disk;
  } finally {
    if (diskLives) dropDisk(disk);
  }
}

export class LoadHostInput implements Value {
  constructor(
    readonly disk: Pinned<Disk>,
    readonly provider: SourceProvider,
    readonly options: Pinned<Options>,
    readonly runtimeModules: Pinned<RuntimeModules>,
    readonly messages: LoadMessages,
    readonly builtinNames: Pinned<BuiltinNames>,
    readonly platform: Platforms,
  ) {}
}

function fileLeftOutByPatternCmp(self: FileLeftOutByPattern, other: FileLeftOutByPattern): int {
  const cmp = orderOfBytes(self.folderOfText.bytes(), other.folderOfText.bytes());
  if (cmp === 0) {
    const cmp2 = orderOfBytes(self.start.bytes(), other.start.bytes());
    if (cmp2 === 0) {
      const cmp3 = orderOfBytes(self.end.bytes(), other.end.bytes());
      if (cmp3 === 0) {
        const cmp2 = bitOf(self.beginsWithDot) - bitOf(other.beginsWithDot);
        if (cmp2 === 0) {
          const cmp3 = bitOf(self.needsExtension) - bitOf(other.needsExtension);
          if (cmp3 === 0) return orderOfBytes(self.path.bytes(), other.path.bytes());
          return cmp3;
        }
        return cmp2;
      }
      return cmp3;
    }
    return cmp2;
  }
  return cmp;
}

export class FileLeftOutByPattern implements Value {
  constructor(
    readonly folderOfText: Pinned<Buf>,
    readonly start: Pinned<Buf>,
    readonly end: Pinned<Buf>,
    readonly beginsWithDot: boolean,
    readonly needsExtension: boolean,
    readonly path: Pinned<Buf>,
  ) {}

  clone(): FileLeftOutByPattern {
    return new FileLeftOutByPattern(
      this.folderOfText.clone(),
      this.start.clone(),
      this.end.clone(),
      this.beginsWithDot,
      this.needsExtension,
      this.path.clone(),
    );
  }

  equals(fileLeftOutByPattern: FileLeftOutByPattern): boolean {
    return (
      isSame(this.folderOfText.bytes(), fileLeftOutByPattern.folderOfText.bytes()) &&
      isSame(this.start.bytes(), fileLeftOutByPattern.start.bytes()) &&
      isSame(this.end.bytes(), fileLeftOutByPattern.end.bytes()) &&
      this.beginsWithDot === fileLeftOutByPattern.beginsWithDot &&
      this.needsExtension === fileLeftOutByPattern.needsExtension &&
      isSame(this.path.bytes(), fileLeftOutByPattern.path.bytes())
    );
  }

  eq(other: FileLeftOutByPattern): boolean {
    return this.equals(other);
  }

  hash(other: Pinned<FxHasher>): void {
    this.hash2(other);
  }

  hashOne(): u64 {
    "use inline";
    const state = fxBuildHasherBuildHasher();
    this.hash2(state);
    return state.finish();
  }

  hash2(state: Pinned<FxHasher>): void {
    state.writeUsize(this.folderOfText.length);
    state.write(this.folderOfText.bytes());
    state.writeUsize(this.start.length);
    state.write(this.start.bytes());
    state.writeUsize(this.end.length);
    state.write(this.end.bytes());
    state.writeU8(bitOf(this.beginsWithDot));
    state.writeU8(bitOf(this.needsExtension));
    state.writeUsize(this.path.length);
    state.write(this.path.bytes());
  }

  writtenAt(): [Bytes, Bytes, Bytes] {
    "use inline";
    return [this.folderOfText.bytes(), this.start.bytes(), this.end.bytes()];
  }
}

function fileTakenByTypeCmp(self: FileTakenByType, other: FileTakenByType): int {
  const cmp = orderOfBytes(self.folderOfText.bytes(), other.folderOfText.bytes());
  if (cmp === 0) {
    const cmp2 = orderOfBytes(self.start.bytes(), other.start.bytes());
    if (cmp2 === 0) {
      const cmp3 = orderOfBytes(self.end.bytes(), other.end.bytes());
      if (cmp3 === 0) {
        const cmp2 = orderOfBytes(self.writtenType.bytes(), other.writtenType.bytes());
        if (cmp2 === 0) return orderOfBytes(self.path.bytes(), other.path.bytes());
        return cmp2;
      }
      return cmp3;
    }
    return cmp2;
  }
  return cmp;
}

export class FileTakenByType implements Value {
  constructor(
    readonly folderOfText: Pinned<Buf>,
    readonly start: Pinned<Buf>,
    readonly end: Pinned<Buf>,
    readonly writtenType: Pinned<Buf>,
    readonly path: Pinned<Buf>,
  ) {}

  clone(): FileTakenByType {
    return new FileTakenByType(
      this.folderOfText.clone(),
      this.start.clone(),
      this.end.clone(),
      this.writtenType.clone(),
      this.path.clone(),
    );
  }

  equals(fileTakenByType: FileTakenByType): boolean {
    return (
      isSame(this.folderOfText.bytes(), fileTakenByType.folderOfText.bytes()) &&
      isSame(this.start.bytes(), fileTakenByType.start.bytes()) &&
      isSame(this.end.bytes(), fileTakenByType.end.bytes()) &&
      isSame(this.writtenType.bytes(), fileTakenByType.writtenType.bytes()) &&
      isSame(this.path.bytes(), fileTakenByType.path.bytes())
    );
  }

  eq(other: FileTakenByType): boolean {
    return this.equals(other);
  }

  hash(other: Pinned<FxHasher>): void {
    this.hash2(other);
  }

  hashOne(): u64 {
    "use inline";
    const state = fxBuildHasherBuildHasher();
    this.hash2(state);
    return state.finish();
  }

  hash2(state: Pinned<FxHasher>): void {
    state.writeUsize(this.folderOfText.length);
    state.write(this.folderOfText.bytes());
    state.writeUsize(this.start.length);
    state.write(this.start.bytes());
    state.writeUsize(this.end.length);
    state.write(this.end.bytes());
    state.writeUsize(this.writtenType.length);
    state.write(this.writtenType.bytes());
    state.writeUsize(this.path.length);
    state.write(this.path.bytes());
  }

  writtenAt(): [Bytes, Bytes, Bytes, Bytes] {
    "use inline";
    return [this.folderOfText.bytes(), this.start.bytes(), this.end.bytes(), this.writtenType.bytes()];
  }
}

export class LoadHost implements Value {
  readonly hasFoundEntryPointsAt: Inline<Lasting<boolean[]>, 1>;

  get hasFoundEntryPoints(): boolean {
    return this.hasFoundEntryPointsAt[0];
  }

  set hasFoundEntryPoints(x: boolean) {
    this.hasFoundEntryPointsAt[0] = x;
  }

  readonly mayStorePathOfMainModuleAt: Inline<Lasting<boolean[]>, 1>;

  get mayStorePathOfMainModule(): boolean {
    return this.mayStorePathOfMainModuleAt[0];
  }

  set mayStorePathOfMainModule(x: boolean) {
    this.mayStorePathOfMainModuleAt[0] = x;
  }

  readonly mayLoadFilesAgainAt: Inline<Lasting<boolean[]>, 1>;

  get mayLoadFilesAgain(): boolean {
    return this.mayLoadFilesAgainAt[0];
  }

  set mayLoadFilesAgain(x: boolean) {
    this.mayLoadFilesAgainAt[0] = x;
  }

  readonly mayStartWorkersAt: Inline<Lasting<boolean[]>, 1>;

  get mayStartWorkers(): boolean {
    return this.mayStartWorkersAt[0];
  }

  set mayStartWorkers(x: boolean) {
    this.mayStartWorkersAt[0] = x;
  }

  readonly hasFileThatAsksForWhatUnseenCodeFindsAt: Inline<Lasting<boolean[]>, 1>;

  get hasFileThatAsksForWhatUnseenCodeFinds(): boolean {
    return this.hasFileThatAsksForWhatUnseenCodeFindsAt[0];
  }

  set hasFileThatAsksForWhatUnseenCodeFinds(x: boolean) {
    this.hasFileThatAsksForWhatUnseenCodeFindsAt[0] = x;
  }

  readonly levelsAboveRootAt: Inline<Lasting<usize[]>, 1>;

  get levelsAboveRoot(): usize {
    return this.levelsAboveRootAt[0];
  }

  set levelsAboveRoot(x: usize) {
    this.levelsAboveRootAt[0] = x;
  }

  readonly holdsTextsOfLevelsAt: Inline<Lasting<boolean[]>, 1>;

  get holdsTextsOfLevels(): boolean {
    return this.holdsTextsOfLevelsAt[0];
  }

  set holdsTextsOfLevels(x: boolean) {
    this.holdsTextsOfLevelsAt[0] = x;
  }

  readonly highestLevelNamedAt: Inline<Lasting<usize[]>, 1>;

  get highestLevelNamed(): usize {
    return this.highestLevelNamedAt[0];
  }

  set highestLevelNamed(x: usize) {
    this.highestLevelNamedAt[0] = x;
  }

  constructor(
    readonly disk: Pinned<Disk>,
    readonly input: LoadHostInput,
    readonly plugins: Inline<Pinned<PluginModules>>,
    readonly modulesWithQueries: ModulesWithQueries,
    readonly reactCompiler: ReactCompiler,
    readonly entryPointPaths: Inline<Pinned<Vec<Pinned<Buf>>>>,
    readonly outfile: Pinned<Buf> | null,
    readonly otherProducts: Inline<Pinned<Vec<Pinned<Buf>>>>,
    readonly filesLeftOutByPatterns: Inline<
      Pinned<
        GuardedBy<
          Pinned<HashSet<FileLeftOutByPattern, typeof OfFileLeftOutByPattern>>,
          HashSet<FileLeftOutByPattern, typeof OfFileLeftOutByPattern>
        >
      >
    >,
    readonly filesTakenByTypes: Inline<
      Pinned<GuardedBy<Pinned<HashSet<FileTakenByType, typeof OfFileTakenByType>>, HashSet<FileTakenByType, typeof OfFileTakenByType>>>
    >,
    readonly sizesOfEmbeddedTexts: Inline<
      Pinned<GuardedBy<Pinned<HashMap<Pinned<Buf>, usize, typeof OfBuf>>, HashMap<Pinned<Buf>, usize, typeof OfBuf>>>
    >,
    readonly guessesLeftOut: Inline<Pinned<GuardedBy2<Pinned<Buf> | null | undefined>>>,
    readonly resolvesWhoseFoldersBringNothing: Inline<
      Pinned<
        GuardedBy<
          Pinned<HashSet<ResolveWhoseFoldersBringNothing, typeof OfResolveWhoseFoldersBringNothing>>,
          HashSet<ResolveWhoseFoldersBringNothing, typeof OfResolveWhoseFoldersBringNothing>
        >
      >
    >,
    readonly foundEntryPointPaths: Inline<Pinned<GuardedBy<Pinned<Vec<Pinned<Buf>>>, Vec<Pinned<Buf>>>>>,
    hasFoundEntryPoints: boolean,
    readonly filesOfPackagesThatWorkerMayStart: Inline<Pinned<GuardedBy<Pinned<Vec<Pinned<Buf>>>, Vec<Pinned<Buf>>>>>,
    mayStorePathOfMainModule: boolean,
    mayLoadFilesAgain: boolean,
    mayStartWorkers: boolean,
    hasFileThatAsksForWhatUnseenCodeFinds: boolean,
    levelsAboveRoot: usize,
    readonly levelsOfTexts: Inline<
      Pinned<GuardedBy<Pinned<HashMap<Pinned<Buf>, usize, typeof OfBuf>>, HashMap<Pinned<Buf>, usize, typeof OfBuf>>>
    >,
    readonly dataUrlsInProgram: Inline<Pinned<GuardedBy<Pinned<BTreeSet<Pinned<Buf>>>, BTreeSet<Pinned<Buf>>>>>,
    holdsTextsOfLevels: boolean,
    highestLevelNamed: usize,
    readonly fileLostWithTextsOfOtherLevels: Inline<Pinned<GuardedBy2<Pinned<Buf> | null>>>,
    readonly binaryEntryPointPaths: Inline<Pinned<Vec<Pinned<Buf>>>>,
    readonly entryPointsThatRunDespiteTheirNames: Inline<Pinned<Vec<Pinned<Buf>>>>,
    readonly entryPointsByFile: Inline<Pinned<Vec<[Pinned<Buf>, Pinned<Buf>]>>>,
    readonly extraExtensions: Inline<Pinned<Vec<[Pinned<Buf>, ScriptKind]>>>,
    readonly unreadable: Inline<Pinned<GuardedBy<Pinned<Vec<Pinned<Buf>>>, Vec<Pinned<Buf>>>>>,
    readonly backgroundReads: Inline<Pinned<GuardedBy<Pinned<Vec<Pinned<Buf>>>, Vec<Pinned<Buf>>>>>,
    readonly filesAskedWhetherCode: Inline<
      Pinned<GuardedBy<Pinned<HashMap<Pinned<Buf>, boolean, typeof OfBuf>>, HashMap<Pinned<Buf>, boolean, typeof OfBuf>>>
    >,
    readonly readsInBackgroundAfterLoad: boolean,
  ) {
    this.hasFoundEntryPointsAt = [hasFoundEntryPoints];
    this.mayStorePathOfMainModuleAt = [mayStorePathOfMainModule];
    this.mayLoadFilesAgainAt = [mayLoadFilesAgain];
    this.mayStartWorkersAt = [mayStartWorkers];
    this.hasFileThatAsksForWhatUnseenCodeFindsAt = [hasFileThatAsksForWhatUnseenCodeFinds];
    this.levelsAboveRootAt = [levelsAboveRoot];
    this.holdsTextsOfLevelsAt = [holdsTextsOfLevels];
    this.highestLevelNamedAt = [highestLevelNamed];
  }

  cacheExtendedConfig(this: Pinned<LoadHost>, path: Bytes, parsed: () => DynAny): void {
    this.disk.cacheExtendedConfig(path, parsed);
  }

  extendedConfig(this: Pinned<LoadHost>, path: Bytes): DynAny | null {
    return this.disk.extendedConfig(path);
  }

  helpersNow(this: Pinned<LoadHost>): usize | null {
    return helpersNow(this.disk);
  }

  ioPool(this: Pinned<LoadHost>): true | null {
    return this.disk.hostIoPool();
  }

  isCaseSensitive(this: Pinned<LoadHost>): boolean {
    return this.disk.caseSensitive;
  }

  isSingleThreaded(this: Pinned<LoadHost>): boolean {
    return isSingleThreaded(this.disk);
  }

  loaded(this: Pinned<LoadHost>): void {
    this.disk.loaded();
  }

  origin(this: Pinned<LoadHost>, path: Bytes): usize {
    return origin(this.disk, path);
  }

  parallel(this: Pinned<LoadHost>, count: usize, work: (a: usize) => void): void {
    this.disk.parallel(count, work);
  }

  parallelWhile(this: Pinned<LoadHost>, count: usize, work: (a: usize) => void, meanwhile: () => void): void {
    this.disk.parallelWhile(count, work, meanwhile);
  }

  parse(this: Pinned<LoadHost>, path: Bytes, text: Bytes, atoms: Pinned<Interner>, options: ParseOptions): Pinned<FileInInArena> {
    return this.disk.parse(path, text, atoms, options);
  }

  parsePackageJson(this: Pinned<LoadHost>, text: Bytes): Json | null {
    return this.disk.parsePackageJson(text);
  }

  parseRuntimeTsconfig(this: Pinned<LoadHost>, text: Bytes): Json | null {
    "use inline";
    return this.disk.parseRuntimeTsconfig(text);
  }

  parseTopLevel(
    this: Pinned<LoadHost>,
    path: Bytes,
    text: Bytes,
    atoms: Pinned<Interner>,
    options: ParseOptions,
  ): Pinned<FileInInArena> | null {
    return this.disk.parseTopLevel(path, text, atoms, options);
  }

  runRegionsInline(this: Pinned<LoadHost>, work: () => void): void {
    this.disk.runRegionsInline(work);
  }

  scriptsOfPage(this: Pinned<LoadHost>, page: Bytes): Vec<Pinned<Buf>> {
    return this.disk.scriptsOfPageBytes(page);
  }

  sharedPaths(
    this: Pinned<LoadHost>,
    paths: Pinned<Vec<[Pinned<Buf>, Pinned<Vec<Pinned<Buf>>>]>>,
  ): Pinned<Vec<[Pinned<Buf>, Pinned<Vec<Pinned<Buf>>>]>> {
    return this.disk.sharedPaths(paths);
  }

  threads(this: Pinned<LoadHost>): usize {
    return this.disk.threads;
  }

  withHelpers(this: Pinned<LoadHost>, helpers: usize, count: usize, work: (a: usize) => void): void {
    this.disk.withHelpers(helpers, count, work);
  }

  realpath(this: Pinned<LoadHost>, path: Bytes): Buf {
    if (isHostPath(path)) return Buf.of(path);
    return this.disk.realpath(path);
  }

  listDir(this: Pinned<LoadHost>, path: Bytes): Vec<Pinned<Buf>> {
    "use inline";
    const [names, directories]: [Pinned<Vec<Pinned<Buf>>>, Pinned<Vec<Pinned<Buf>>>] = this.entries(path);
    names.add(directories.all());
    return names.moved();
  }

  beginAtText(this: Pinned<LoadHost>, url: Bytes, levels: usize | null): Pinned<Buf> | null {
    const name = pinned(Buf.of(url));
    const contents = this.input.provider.decodeDataUrl(url);
    if (contents === null) return null;
    const text = new EntryText(name, contents, Loader.Tsx);
    return this.beginAtTextOfBlob(text, levels);
  }

  writeUrl(this: Pinned<LoadHost>, url: Bytes): Pinned<Buf> | null {
    return this.input.provider.writeUrl(url, null);
  }

  nameTextOfBlob(this: Pinned<LoadHost>, contents: Bytes, type: Bytes | null): EntryText | null {
    const loader = this.input.provider.loaderOfBlob(type);
    if (!(loader !== null && scriptKindOf(loader) !== null)) return null;
    return new EntryText(nameOfText(loader, contents), Buf.of(contents), loader);
  }

  beginAtTextOfBlob(this: Pinned<LoadHost>, text: EntryText, levels: usize | null): Pinned<Buf> | null {
    if (!isProgram(text.name.bytes(), text.contents.bytes(), text.loader)) return null;
    const path = pinned(this.plugins.addEntryText(text, levels));
    if (levels !== null) {
      {
        using made = this.levelsOfTexts.lock();
        made.unsynchronizedValue.insert(path.clone(), levels);
      }
      this.holdsTextsOfLevelsAt[0] = true;
    }
    return path;
  }

  /** Sorted. */
  getDataUrlsInProgram(this: Pinned<LoadHost>): Vec<Pinned<Buf>> {
    using made = this.dataUrlsInProgram.lock();
    const iterator: Pinned<BtreeSetIter<Pinned<Buf>>> = made.unsynchronizedValue.iter();
    const all = pinned(new Vec<Pinned<Buf>>());
    for (;;) {
      const x = iterator.value.from[0];
      const iteratorX = iterator.value.to[0];
      const x2 = iterator.value.from[1];
      const x3 = iterator.value.to[1];
      if (!((orderOf(x, iteratorX) || orderOf(x2, x3)) < 0)) break;
      const [part, at] = iterator.value.from;
      iterator.value.from = mapAfter(iterator.value.all, iterator.value.from);
      const buf: Pinned<Buf> | null = iterator.value.all[part].room[at];
      if (buf === null) break;
      all.push(buf.clone());
    }
    return all.moved();
  }

  beginAt(this: Pinned<LoadHost>, entryPoints: Lasting<Pinned<Buf>[]>): void {
    const paths = pinned(collectEntryPointPaths(this.disk, this.input.options, entryPoints));
    const given = paths.length !== 0;
    this.hasFoundEntryPointsAt[0] = given;
    using made = this.foundEntryPointPaths.lock();
    made.unsynchronizedValue.become(paths);
  }

  noteFilesOfPackagesThatWorkerMayStart(this: Pinned<LoadHost>, files: Lasting<Pinned<Buf>[]>): void {
    const next = pinned(collectEntryPointPaths(this.disk, this.input.options, files));
    using made = this.filesOfPackagesThatWorkerMayStart.lock();
    made.unsynchronizedValue.become(next);
  }

  holdFailedLoads(this: Pinned<LoadHost>): void {
    this.plugins.holdFailures();
  }

  takeFailedLoads(this: Pinned<LoadHost>): Vec<[Pinned<Buf>, Log]> {
    return this.plugins.takeFailedLoads();
  }

  say(this: Pinned<LoadHost>, log: Log): void {
    this.input.messages.say(log);
  }

  intoLeftovers(this: Pinned<LoadHost>): Send {
    return this.plugins.intoLeftovers();
  }

  static new(input: LoadHostInput): Pinned<LoadHost> {
    const { disk, provider, messages, options } = input;
    const load = options.load;
    const entryPointPaths = pinned(collectEntryPointPaths(disk, options, options.entryPoints.all()));
    const isBinary = (path: Pinned<Buf>): boolean => {
      if (loaderNamedByPath_VecU8(load.loaders.all(), path.bytes()) !== null) return false;
      const cow = disk.read(path.bytes());
      return cow !== null && appearsToBeBinary(cowDeref_U8s(cow), true);
    };
    const all = entryPointPaths.all();
    const runsDespiteItsName = (path: Pinned<Buf>): boolean => {
      if (!isDeclarationFileName(path.bytes())) return false;
      const cow = disk.read(path.bytes());
      return cow !== null && holdsStatementsThatRun(path.bytes(), cowDeref_U8s(cow));
    };
    const bufs = entryPointPaths.all();
    const entryPointsThatRunDespiteTheirNames = pinned(new Vec<Pinned<Buf>>());
    for (const buf of bufs) {
      if (!runsDespiteItsName(buf)) continue;
      entryPointsThatRunDespiteTheirNames.push(buf.clone());
    }
    const loadBufs = load.loaders.all();
    const x = PluginModules.new(provider, disk, messages, load.inMemoryFiles.all());
    const modulesWithQueries = ModulesWithQueries.default();
    const reactCompiler = ReactCompiler.new(load.reactCompiler, provider, messages)
      .withFilter(load.reactCompilerFilter)
      .withNamesBoundAgain(options.readsBackWhatItWrites());
    const vec = pinned(new Vec<Pinned<Buf>>());
    for (const item of all) {
      if (!isBinary(item)) continue;
      vec.push(item.clone());
    }
    const collectEntryPoints = pinned(collectEntryPointsByFile(options));
    const path = provider.outfile();
    const outfile: Pinned<Buf> | null = path !== null ? fromNative(path) : null;
    const optionsBufs = options.aot.otherProducts.all();
    const vec2 = pinned(new Vec<Pinned<Buf>>());
    vec2.reserve(optionsBufs.length);
    for (const optionsBuf of optionsBufs) vec2.push(fromNative(optionsBuf.bytes()));
    const default2 = GuardedBy.new<
      Pinned<HashSet<FileLeftOutByPattern, typeof OfFileLeftOutByPattern>>,
      HashSet<FileLeftOutByPattern, typeof OfFileLeftOutByPattern>
    >(HashSet.default2(OfFileLeftOutByPattern));
    const default22 = GuardedBy.new<
      Pinned<HashSet<FileTakenByType, typeof OfFileTakenByType>>,
      HashSet<FileTakenByType, typeof OfFileTakenByType>
    >(HashSet.default2(OfFileTakenByType));
    const default23 = GuardedBy.new<Pinned<HashMap<Pinned<Buf>, usize, typeof OfBuf>>, HashMap<Pinned<Buf>, usize, typeof OfBuf>>(
      HashMap.default2(OfBuf),
    );
    const x2 = GuardedBy2.new<Pinned<Buf> | null | undefined>(undefined);
    const default24 = GuardedBy.new<
      Pinned<HashSet<ResolveWhoseFoldersBringNothing, typeof OfResolveWhoseFoldersBringNothing>>,
      HashSet<ResolveWhoseFoldersBringNothing, typeof OfResolveWhoseFoldersBringNothing>
    >(HashSet.default2(OfResolveWhoseFoldersBringNothing));
    const vec3 = GuardedBy.new<Pinned<Vec<Pinned<Buf>>>, Vec<Pinned<Buf>>>(new Vec<Pinned<Buf>>());
    const vec4 = GuardedBy.new<Pinned<Vec<Pinned<Buf>>>, Vec<Pinned<Buf>>>(new Vec<Pinned<Buf>>());
    const mayStartWorkers = options.aot.loadsCodeFromDisk;
    const default25 = GuardedBy.new<Pinned<HashMap<Pinned<Buf>, usize, typeof OfBuf>>, HashMap<Pinned<Buf>, usize, typeof OfBuf>>(
      HashMap.default2(OfBuf),
    );
    const bTreeSet = GuardedBy.new<Pinned<BTreeSet<Pinned<Buf>>>, BTreeSet<Pinned<Buf>>>(
      new BTreeSet<Pinned<Buf>>(new Vec<Pinned<Vec<Pinned<Buf>>>>(), 0),
    );
    const highestLevelNamed = provider.highestAssetLevel();
    const x3 = GuardedBy2.new<Pinned<Buf> | null>(null);
    const vec5 = pinned(new Vec<[Pinned<Buf>, ScriptKind]>());
    for (const loadBuf of loadBufs) {
      const f = ([extension, loader]: [Pinned<Buf>, Loader]): [Pinned<Buf>, ScriptKind] | null => {
        const kind = scriptKindOf(loader);
        if (kind === null) return null;
        const fileName = pinned(concat(letters("x"), extension.bytes()));
        const isExtra = scriptKindFromFileName(fileName.bytes()) === null;
        return isExtra ? [extension.clone(), kind] : null;
      };
      const buf = f(loadBuf);
      if (buf === null) continue;
      vec5.push(buf);
    }
    const unreadable = GuardedBy.new<Pinned<Vec<Pinned<Buf>>>, Vec<Pinned<Buf>>>(new Vec<Pinned<Buf>>());
    const backgroundReads = GuardedBy.new<Pinned<Vec<Pinned<Buf>>>, Vec<Pinned<Buf>>>(new Vec<Pinned<Buf>>());
    const filesAskedWhetherCode = GuardedBy.new<
      Pinned<HashMap<Pinned<Buf>, boolean, typeof OfBuf>>,
      HashMap<Pinned<Buf>, boolean, typeof OfBuf>
    >(HashMap.default2(OfBuf));
    return new LoadHost(
      disk,
      input,
      /* plugins */ x.moved(),
      modulesWithQueries,
      reactCompiler,
      entryPointPaths.moved(),
      outfile,
      /* otherProducts */ vec2.moved(),
      /* filesLeftOutByPatterns */ default2.moved(),
      /* filesTakenByTypes */ default22.moved(),
      /* sizesOfEmbeddedTexts */ default23.moved(),
      /* guessesLeftOut */ x2.moved(),
      /* resolvesWhoseFoldersBringNothing */ default24.moved(),
      /* foundEntryPointPaths */ vec3.moved(),
      /* hasFoundEntryPoints */ false,
      /* filesOfPackagesThatWorkerMayStart */ vec4.moved(),
      /* mayStorePathOfMainModule */ false,
      /* mayLoadFilesAgain */ false,
      mayStartWorkers,
      /* hasFileThatAsksForWhatUnseenCodeFinds */ false,
      /* levelsAboveRoot */ 0,
      /* levelsOfTexts */ default25.moved(),
      /* dataUrlsInProgram */ bTreeSet.moved(),
      /* holdsTextsOfLevels */ false,
      highestLevelNamed,
      /* fileLostWithTextsOfOtherLevels */ x3.moved(),
      /* binaryEntryPointPaths */ vec.moved(),
      entryPointsThatRunDespiteTheirNames.moved(),
      /* entryPointsByFile */ collectEntryPoints.moved(),
      /* extraExtensions */ vec5.moved(),
      unreadable.moved(),
      backgroundReads.moved(),
      filesAskedWhetherCode.moved(),
      /* readsInBackgroundAfterLoad */ false,
    );
  }

  readingInBackgroundAfterLoad(this: Pinned<LoadHost>): Pinned<LoadHost> {
    return new LoadHost(
      this.disk,
      this.input,
      this.plugins.moved(),
      this.modulesWithQueries,
      this.reactCompiler,
      this.entryPointPaths.moved(),
      this.outfile,
      this.otherProducts.moved(),
      this.filesLeftOutByPatterns.moved(),
      this.filesTakenByTypes.moved(),
      this.sizesOfEmbeddedTexts.moved(),
      this.guessesLeftOut.moved(),
      this.resolvesWhoseFoldersBringNothing.moved(),
      this.foundEntryPointPaths.moved(),
      this.hasFoundEntryPointsAt[0],
      this.filesOfPackagesThatWorkerMayStart.moved(),
      this.mayStorePathOfMainModuleAt[0],
      this.mayLoadFilesAgainAt[0],
      this.mayStartWorkersAt[0],
      this.hasFileThatAsksForWhatUnseenCodeFindsAt[0],
      this.levelsAboveRootAt[0],
      this.levelsOfTexts.moved(),
      this.dataUrlsInProgram.moved(),
      this.holdsTextsOfLevelsAt[0],
      this.highestLevelNamedAt[0],
      this.fileLostWithTextsOfOtherLevels.moved(),
      this.binaryEntryPointPaths.moved(),
      this.entryPointsThatRunDespiteTheirNames.moved(),
      this.entryPointsByFile.moved(),
      this.extraExtensions.moved(),
      this.unreadable.moved(),
      this.backgroundReads.moved(),
      this.filesAskedWhetherCode.moved(),
      /* readsInBackgroundAfterLoad */ true,
    );
  }

  getGuessesLeftOut(this: Pinned<LoadHost>): Pinned<Buf> | null | undefined {
    using made = this.guessesLeftOut.lock();
    const unsynchronizedValue = made.unsynchronizedValue;
    return unsynchronizedValue !== undefined ? (unsynchronizedValue !== null ? pinned(unsynchronizedValue.clone()) : null) : undefined;
  }

  noteResolveWhoseFoldersBringNothing(this: Pinned<LoadHost>, resolve: ResolveWhoseFoldersBringNothing): void {
    "use inline";
    using noted = this.resolvesWhoseFoldersBringNothing.lock();
    noted.unsynchronizedValue.insert(resolve);
  }

  getResolvesWhoseFoldersBringNothing(this: Pinned<LoadHost>): Vec<ResolveWhoseFoldersBringNothing> {
    using noted = this.resolvesWhoseFoldersBringNothing.lock();
    const iterator: Pinned<HashSetIter<ResolveWhoseFoldersBringNothing>> = new HashSetIter<ResolveWhoseFoldersBringNothing>(
      noted.unsynchronizedValue.all.all(),
      0,
    );
    const noted2 = pinned(new Vec<ResolveWhoseFoldersBringNothing>());
    for (let next = iterator.next(); next !== null; next = iterator.next()) noted2.push(next.clone());
    sharedSortUnstable(noted2.all(), resolveWhoseFoldersBringNothingCmp);
    return noted2.moved();
  }

  getFilesLeftOutByPatterns(this: Pinned<LoadHost>): Vec<FileLeftOutByPattern> {
    using files = this.filesLeftOutByPatterns.lock();
    const iterator: Pinned<HashSetIter<FileLeftOutByPattern>> = new HashSetIter<FileLeftOutByPattern>(
      files.unsynchronizedValue.all.all(),
      0,
    );
    const files2 = pinned(new Vec<FileLeftOutByPattern>());
    for (let next = iterator.next(); next !== null; next = iterator.next()) files2.push(next.clone());
    sharedSortUnstable(files2.all(), fileLeftOutByPatternCmp);
    return files2.moved();
  }

  getFilesTakenByTypes(this: Pinned<LoadHost>): Vec<FileTakenByType> {
    using files = this.filesTakenByTypes.lock();
    const iterator: Pinned<HashSetIter<FileTakenByType>> = new HashSetIter<FileTakenByType>(files.unsynchronizedValue.all.all(), 0);
    const files2 = pinned(new Vec<FileTakenByType>());
    for (let next = iterator.next(); next !== null; next = iterator.next()) files2.push(next.clone());
    sharedSortUnstable(files2.all(), fileTakenByTypeCmp);
    return files2.moved();
  }

  sizeOfEmbeddedText(this: Pinned<LoadHost>, path: Bytes): usize {
    if (!this.isBackgroundRead(path)) {
      const sizes = this.sizesOfEmbeddedTexts.lock();
      try {
        const sizesIsSame = sizes.unsynchronizedValue.lookUpBytes(path);
        return sizesIsSame !== undefined ? sizesIsSame : 0;
      } finally {
        sizes.drop();
      }
    }
    const moduleText = this.plugins.readBytes(path, this.defaultLoader(path));
    if (moduleText.kind === ModuleTextKind.Text) {
      const contents = moduleText.value;
      return cowDeref_U8s(contents).length;
    }
    return 0;
  }

  displayPathOf(this: Pinned<LoadHost>, path: Bytes): Bytes {
    return computeDisplayPath(this.input.options.load.projectRoot.bytes(), toNative(path));
  }

  getBackgroundReads(this: Pinned<LoadHost>): Vec<Pinned<Buf>> {
    using made = this.backgroundReads.lock();
    return vecOf<Pinned<Buf>>(made.unsynchronizedValue.all().map(x => pinned(x.clone())));
  }

  directoryOf(this: Pinned<LoadHost>, path: Bytes): Cow<Bytes, Pinned<Buf>> {
    const workingDirectory = this.input.options.code.workingDirectory;
    const directory = this.plugins.directoryOfVirtualModule(path, workingDirectory.bytes());
    if (directory !== null) return { kind: CowKind.Owned, value: directory };
    return { kind: CowKind.Borrowed, value: parentDirectory(path) };
  }

  isSamePath(this: Pinned<LoadHost>, a: Bytes, b: Bytes): boolean {
    "use inline";
    if (this.disk.caseSensitive) return isSame(a, b);
    return eqIgnoreAsciiCase(a, b);
  }

  servedBy(this: Pinned<LoadHost>, path: Bytes): ServedBy {
    if (!isHostPath(path)) return { kind: ServedByKind.Disk };
    if (this.plugins.virtualModule(path) !== null) return { kind: ServedByKind.PluginModule };
    if (isSame(path, DECLARATIONS_PATH)) return { kind: ServedByKind.Declarations, value: DECLARATIONS };
    if (isSame(path, OTHER_NAMES_OF_TEST_RUNNER_PATH)) return { kind: ServedByKind.Declarations, value: OTHER_NAMES_OF_TEST_RUNNER };
    if (isSame(path, COMPILER_DECLARATIONS_PATH)) return { kind: ServedByKind.Declarations, value: TEXT };
    if (isSame(path, GLOBALS_THAT_NOTHING_DECLARES_PATH)) return { kind: ServedByKind.Declarations, value: globalsThatNothingDeclares() };
    if (runtimeTypesIsFile(path)) return { kind: ServedByKind.RuntimeTypes };
    return { kind: ServedByKind.Disk };
  }

  shouldAskPlugins(this: Pinned<LoadHost>, servedBy: ServedBy, path: Bytes): boolean {
    switch (servedBy.kind) {
      case ServedByKind.PluginModule:
        return true;
      case ServedByKind.Disk:
        return !isBundled(path) && !isDeclarationFileName(path) && this.defaultLoader(path) !== Loader.Html;
      case ServedByKind.Declarations:
      case ServedByKind.RuntimeTypes:
        return false;
    }
  }

  isEntryPoint(this: Pinned<LoadHost>, path: Bytes): boolean {
    if (this.isAmong(this.entryPointPaths.all(), path)) return true;
    if (!this.hasFoundEntryPointsAt[0]) return false;
    using made = this.foundEntryPointPaths.lock();
    return this.isAmong(made.unsynchronizedValue.all(), path);
  }

  settleLevelsAboveRoot(this: Pinned<LoadHost>, levels: usize): void {
    this.levelsAboveRootAt[0] = levels;
  }

  noteFileLostWithTextsOfOtherLevels(this: Pinned<LoadHost>, file: Pinned<Buf>): void {
    using made = this.fileLostWithTextsOfOtherLevels.lock();
    made.unsynchronizedValue = file;
  }

  getFileLostWithTextsOfOtherLevels(this: Pinned<LoadHost>): Pinned<Buf> | null {
    using made = this.fileLostWithTextsOfOtherLevels.lock();
    const unsynchronizedValue = made.unsynchronizedValue;
    return unsynchronizedValue !== null ? unsynchronizedValue.clone() : null;
  }

  getLevelsAboveRoot(this: Pinned<LoadHost>): usize | null {
    "use inline";
    const levels = this.levelsAboveRootAt[0];
    return levels > 0 ? this.levelsAboveRootAt[0] : null;
  }

  levelsOfText(this: Pinned<LoadHost>, file: Bytes): usize | null {
    if (this.holdsTextsOfLevelsAt[0]) {
      const made = this.levelsOfTexts.lock();
      try {
        return made.unsynchronizedValue.getBytes(file);
      } finally {
        made.drop();
      }
    }
    return null;
  }

  levelsAboveRootSeenFrom(this: Pinned<LoadHost>, file: Bytes): usize {
    "use inline";
    return this.levelsOfText(file) ?? this.getLevelsAboveRoot() ?? 0;
  }

  getHighestLevelNamed(this: Pinned<LoadHost>): usize {
    return this.highestLevelNamedAt[0];
  }

  noteWayNamed(this: Pinned<LoadHost>, way: Bytes): void {
    const folders = countFolders(this.input.options.paths.rootDirectory.bytes());
    const highest = Math.min(countHighestLevelOnWay(way), folders + 1);
    let was: usize = this.highestLevelNamedAt[0];
    let isDone = false;
    while (!isDone) {
      const old = Relaxed.compareExchange(this.highestLevelNamedAt, 0, was, Math.max(was, highest));
      isDone = old === was;
      was = old;
    }
  }

  findFileNamedAsInExecutable(this: Pinned<LoadHost>, file: Bytes, name: Bytes): Pinned<Buf> | null {
    const paths = this.input.options.paths;
    const levels = this.levelsAboveRootSeenFrom(file);
    const way = findWayNamedAsInExecutable(paths, levels, name);
    if (way === null) return null;
    if (this.levelsOfText(file) !== null) this.noteWayNamed(way.bytes());
    return findFileOnWay(paths, way);
  }

  findFileThatRequireFinds(this: Pinned<LoadHost>, directory: Bytes, name: Bytes): Pinned<Buf> | null {
    const search = new FileSearch(directory, /* specifier */ name, CodeImportKind.Require, this.input.options.code.prefersModuleField);
    const codeFile = this.findCodeFile(search);
    switch (codeFile.kind) {
      case FoundCodeKind.File: {
        if (codeFile.linksFollowed) return codeFile.path;
        const path = codeFile.path;
        return this.disk.realpath(path.bytes());
      }
      case FoundCodeKind.External:
      case FoundCodeKind.NotFound:
        return null;
    }
  }

  findCodeFileNamedAsInExecutable(this: Pinned<LoadHost>, request: CodeRequest): Pinned<Buf> | null {
    const onDisk = this.findFileNamedAsInExecutable(request.importer, request.specifier);
    if (onDisk === null) return null;
    const path = pinned(fromNative(onDisk.bytes()));
    const search = new FileSearch(
      request.directory,
      /* specifier */ onDisk.bytes(),
      request.kind,
      this.input.options.code.prefersModuleField,
    );
    const codeFile = this.findCodeFile(search);
    switch (codeFile.kind) {
      case FoundCodeKind.File: {
        if (codeFile.linksFollowed) return codeFile.path;
        const path = codeFile.path;
        return this.disk.realpath(path.bytes());
      }
      case FoundCodeKind.External:
      case FoundCodeKind.NotFound:
        return this.findEntryPointByFile(path.bytes());
    }
  }

  findPathAtRunTime(this: Pinned<LoadHost>, path: Bytes, levelsAboveRoot: usize | null): Buf {
    if (isHostPath(path)) throw new ThrownRangeUsize([0, 0]);
    const options = this.input.options;
    const isWrittenAs = (entryPoint: Pinned<Buf>): boolean => {
      const written: Lasting<Pinned<Buf>[]> = [entryPoint];
      const paths = pinned(collectEntryPointPaths(this.disk, options, written));
      return this.isAmong(paths.all(), path);
    };
    const isAmong = this.isAmong(this.entryPointPaths.all(), path);
    let index: usize | null;
    if (isAmong) {
      const all = options.entryPoints.all();
      index = positionFrom(0, all.length, i => isWrittenAs(all[i]));
    } else {
      index = null;
    }
    const paths = options.paths;
    const belowRoot: Pinned<Buf> | null =
      index !== null ? paths.entryPointNames.room[index].clone() : computeRelativePath(paths.rootDirectory.bytes(), toNative(path));
    const runsInPlace = options.aot.runsInPlace;
    const level = belowRoot !== null ? countLevelsAbove(belowRoot.bytes()) : 0;
    let levels: usize;
    if (level >= 1 && !runsInPlace) {
      if (levelsAboveRoot === null) throw new ThrownRangeUsize([level, countFolders(paths.rootDirectory.bytes()) + 3]);
      levels = levelsAboveRoot;
    } else {
      levels = 0;
    }
    return computeProgramPath(runsInPlace, paths, levels, toNative(path), index);
  }

  findEntryPointByFile(this: Pinned<LoadHost>, path: Bytes): Pinned<Buf> | null {
    const find = (file: Bytes): Pinned<Buf> | null => {
      const byFile = this.entryPointsByFile;
      const index = searchBy(byFile.all(), it => orderOfBytes(it[0].bytes(), file));
      const result = index instanceof ThrownUsize ? null : index;
      if (result === null) return null;
      return byFile.room[result][1].clone();
    };
    const buf = find(path);
    if (buf !== null) return buf;
    const f = (): Pinned<Buf> | null => {
      const extension = pathsExtension(path);
      const isOfSource = extension.length === 0 || EXTENSIONS_OF_ENTRY_POINT_SOURCES.some(x => eqIgnoreAsciiCase(extension.subarray(1), x));
      const stem = path.subarray(0, path.length - extension.length);
      const buf = isOfSource ? find(concat(stem, letters(".js")).bytes()) : undefined;
      if (buf === undefined) return null;
      return buf;
    };
    return f();
  }

  runsDespiteItsName(this: Pinned<LoadHost>, path: Bytes): boolean {
    "use inline";
    return isDeclarationFileName(path) && this.isAmong(this.entryPointsThatRunDespiteTheirNames.all(), path);
  }

  isAmong(this: Pinned<LoadHost>, sortedPaths: Lasting<Pinned<Buf>[]>, path: Bytes): boolean {
    if (sortedPaths.length === 0 || this.disk.caseSensitive) return contains(sortedPaths, path);
    using buffer = pinned(pathBufferPoolGet());
    const path2 = toPathIn(path, this.disk.caseSensitive, buffer.buf);
    return contains(sortedPaths, cowDeref_U8s(path2));
  }

  defaultLoader(this: Pinned<LoadHost>, path: Bytes): Loader {
    return this.defaultLoaderFor(path, CodeImportKind.Import, true);
  }

  defaultLoaderFor(this: Pinned<LoadHost>, path: Bytes, kind: CodeImportKind, isLinkedByBundler: boolean): Loader {
    const loader = this.plugins.loaderOfEntryText(path);
    if (loader !== null) return loader;
    const loaders = this.input.options.load.loaders;
    if (!this.isEntryPoint(path)) {
      const carries = isLinkedByBundler && !this.input.options.aot.runsInPlace;
      const kind2 = kind === CodeImportKind.Require && carries ? CodeImportKind.Import : kind;
      const runsInPlace = this.input.options.aot.runsInPlace;
      const loader = loaderByPath(loaders.all(), path, kind2);
      if (loader === Loader.Bunsh && (kind2 === CodeImportKind.Require || runsInPlace)) return Loader.File;
      return loader;
    }
    if (this.isAmong(this.binaryEntryPointPaths.all(), path)) return Loader.File;
    return loaderByPath(loaders.all(), path, CodeImportKind.EntryPoint);
  }

  pluginLoader(this: Pinned<LoadHost>, path: Bytes): Loader | null {
    const withQuery = this.modulesWithQueries.find(path);
    if (withQuery !== null && withQuery.wrapper !== null) return null;
    const file = withQuery !== null ? withQuery.file.bytes() : path;
    const module = this.plugins.loaded(file);
    if (module === null) return null;
    return module.isFromPlugin ? module.loader : null;
  }

  loaderInPlaceOfTypedFile(this: Pinned<LoadHost>, path: Bytes): Loader | null {
    if (isHostPath(path) || isDeclarationFileName(path)) return null;
    const isJavascript2 = (loader: Loader): boolean | null => {
      const scriptKind = scriptKindOf(loader);
      return scriptKind !== null ? scriptKindIsJavascript(scriptKind) : null;
    };
    const loader = this.pluginLoader(path);
    if (loader === null) return null;
    const isUntypedForTyped = isJavascript2(loader) === true && isJavascript2(this.defaultLoader(path)) === false;
    return isUntypedForTyped ? loader : null;
  }

  isBackgroundRead(this: Pinned<LoadHost>, path: Bytes): boolean {
    using made = this.backgroundReads.lock();
    return contains(made.unsynchronizedValue.all(), path);
  }

  refuse(this: Pinned<LoadHost>, feature: Bytes): void {
    this.input.messages.withLog_5(log => {
      logDiagnostic(log, CodesCode.UnsupportedOption, [feature]);
    });
  }

  refuseFile(this: Pinned<LoadHost>, what: Bytes, path: Bytes): void {
    "use inline";
    const shown = this.plugins.providerPath(path);
    this.refuse(concat(what, letters(': "'), shown, letters('"')).bytes());
  }

  refusePluginAnswerForAsset(this: Pinned<LoadHost>, path: Bytes, loader: Loader | null): void {
    if (loader === null) {
      this.refuseFile(A_PLUGIN_THAT, path);
      return;
    }
    const shown = this.plugins.providerPath(path);
    const all = loaderName(loader);
    const extension = PathName.init(shown).ext;
    const feature = pinned(
      concat(
        letters('a plugin that loads "'),
        shown,
        letters('" with the loader "'),
        bytesOf(all),
        letters('" when the build treats the file as an asset'),
      ),
    );
    if (extension.length !== 0) feature.add(concat(letters(". Pass --loader "), extension, letters(":"), bytesOf(all)).bytes());
    this.refuse(feature.bytes());
  }

  recordUnreadableAsset(this: Pinned<LoadHost>, path: Bytes): void {
    this.recordUnreadable(path);
    if (this.readsInBackgroundAfterLoad) {
      const shown = this.plugins.providerPath(path);
      this.input.messages.withLog_5(log => {
        log.addErrorFmt<Pinned<Source> | null>(null, LOC_EMPTY, `Cannot read file "${asUtf8(shown)}"`);
      });
    }
  }

  embedAsset(this: Pinned<LoadHost>, path: Bytes, text: ModuleText): void {
    let contents: Cow<Bytes, Pinned<Buf>>;
    switch (text.kind) {
      case ModuleTextKind.Text:
        contents = text.value;
        break;
      case ModuleTextKind.Failed:
        return;
      case ModuleTextKind.Missing:
        this.recordUnreadableAsset(path);
        return;
      case ModuleTextKind.Deferred:
        this.refusePluginAnswerForAsset(path, null);
        return;
    }
    const pluginLoader = this.pluginLoader(path);
    if (pluginLoader !== null && pluginLoader !== Loader.File) {
      this.refusePluginAnswerForAsset(path, pluginLoader);
      return;
    }
    const source = new SourceFile(this.plugins.providerPath(path), cowDeref_U8s(contents), Loader.File);
    const { provider, messages } = this.input;
    let result: true | ThrownFailed;
    try {
      messages.withLog_4(log => {
        provider.setEmbeddedContents(source, log);
      });
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownFailed)) throw e;
      result = e;
    }
  }

  finishBackgroundReads(this: Pinned<LoadHost>): void {
    const made = this.backgroundReads.lock();
    let paths: Pinned<Vec<Pinned<Buf>>>;
    try {
      paths = pinned(made.unsynchronizedValue.taken());
    } finally {
      made.drop();
    }
    const read = (path: Bytes): ModuleText => this.plugins.readBytes(path, this.defaultLoader(path));
    const deferred = pinned(new Vec<Pinned<Buf>>());
    for (const path of paths.all()) {
      const text = read(path.bytes());
      if (text.kind === ModuleTextKind.Deferred) deferred.push(path);
      else this.embedAsset(path.bytes(), text);
    }
    if (deferred.length !== 0) {
      for (const path of finishDeferredReads(this.plugins).missing.all()) this.recordUnreadableAsset(path.bytes());
      for (const path of deferred.all()) this.embedAsset(path.bytes(), read(path.bytes()));
    }
    // Behind the load, nothing else asks for what plugins say of reads that fail.
    if (this.readsInBackgroundAfterLoad) {
      const failedLoads = this.takeFailedLoads().all();
      for (const [, log] of failedLoads) this.say(log);
    }
    const { provider, messages } = this.input;
    let result: true | ThrownFailed;
    try {
      messages.withLog_4(log => {
        provider.checkEmbeddedFiles(log);
      });
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownFailed)) throw e;
      result = e;
    }
  }

  recordUnreadable(this: Pinned<LoadHost>, path: Bytes): Cow<Bytes, Pinned<Buf>> {
    {
      using made = this.unreadable.lock();
      made.unsynchronizedValue.push(Buf.of(path));
    }
    return cowDefault_739<Bytes, Pinned<Buf>>(vecExprFlagsDefault);
  }

  fileWithQuery(this: Pinned<LoadHost>, path: Bytes): FileWithQuery | null {
    const it = this.modulesWithQueries.find(path);
    return it !== null ? new FileWithQuery(kept(it.file.bytes()), kept(it.query.bytes())) : null;
  }

  requestedLoader(this: Pinned<LoadHost>, loader: HostLoader, path: Bytes): Loader {
    const loaderKind = hostLoaderKind(loader);
    if (loaderKind !== null && loaderKind.kind === HostLoaderKindTag.Loader) return loaderKind.value;
    if (!(loaderKind !== null && loaderKind.kind === HostLoaderKindTag.ByName)) {
      const path2 = toNative(path);
      const message = `unknown host loader ${loader} for ${asUtf8(path2)}`;
      this.input.messages.reportInternalError(Buf.ofText(message));
    }
    return loaderByName(path);
  }

  runtimeResolution(this: Pinned<LoadHost>, specifier: Bytes): HostResolution | null {
    const module = this.input.runtimeModules.resolveModule(specifier, NOTHING);
    if (module === null) return null;
    if (module.kind === RuntimeResolutionKind.Module) return { kind: HostResolutionKind.Module, value: module.value };
    return { kind: HostResolutionKind.External, specifier: pinned(Buf.of(specifier)), what: ExternalKind.HostValue };
  }

  takeUnreadable(this: Pinned<LoadHost>): Vec<Pinned<Buf>> {
    const made = this.unreadable.lock();
    let paths: Pinned<Vec<Pinned<Buf>>>;
    try {
      paths = pinned(made.unsynchronizedValue.taken());
    } finally {
      made.drop();
    }
    const list = pinned(this.disk.takeUnreadable());
    paths.add(list.all());
    return paths.moved();
  }

  logStepsOfLoad(this: Pinned<LoadHost>): ((a: string) => void) | null {
    return logStepsOfLoad("");
  }

  read(this: Pinned<LoadHost>, path: Bytes): Cow<Bytes, Pinned<Buf>> | null {
    const text = this.modulesWithQueries.textInPlaceOfFile(path);
    if (text !== null) return { kind: CowKind.Owned, value: pinned(Buf.of(text)) };
    const path2 = this.modulesWithQueries.fileBehind(path);
    const servedBy = this.servedBy(path2);
    switch (servedBy.kind) {
      case ServedByKind.PluginModule: {
        const read2 = this.plugins.read(path2, this.defaultLoader(path2));
        if (read2.kind === ModuleTextKind.Text) {
          const text = read2.value;
          return text;
        }
        return null;
      }
      case ServedByKind.Declarations: {
        const text = servedBy.value;
        return { kind: CowKind.Borrowed, value: text };
      }
      case ServedByKind.RuntimeTypes: {
        const buf = read(path2);
        return buf !== null ? { kind: CowKind.Owned, value: buf } : null;
      }
      case ServedByKind.Disk:
        return this.disk.read(path2);
    }
  }

  readSource(this: Pinned<LoadHost>, path: Bytes): Cow<Bytes, Pinned<Buf>> {
    const text = this.modulesWithQueries.textInPlaceOfFile(path);
    if (text !== null) return { kind: CowKind.Owned, value: pinned(Buf.of(text)) };
    const path2 = this.modulesWithQueries.fileBehind(path);
    const isOnDisk = this.servedBy(path2).kind === ServedByKind.Disk;
    if (isOnDisk && !this.plugins.wasRead(path2) && !this.isBackgroundRead(path2)) return this.disk.readSource(path2);
    if (this.loaderInPlaceOfTypedFile(path2) !== null) return this.disk.readSource(path2);
    const code = this.readCode(path2);
    if (code.kind === CodeReadKind.Text) {
      const text = code.value;
      return text;
    }
    return cowDefault_739<Bytes, Pinned<Buf>>(vecExprFlagsDefault);
  }

  fileStamp(this: Pinned<LoadHost>, path: Bytes): FileStamp | null {
    if (this.modulesWithQueries.textInPlaceOfFile(path) !== null) return FILE_STAMP_IMMUTABLE;
    const path2 = this.modulesWithQueries.fileBehind(path);
    const servedBy = this.servedBy(path2);
    if (servedBy.kind === ServedByKind.Declarations || servedBy.kind === ServedByKind.RuntimeTypes) return FILE_STAMP_IMMUTABLE;
    if (servedBy.kind === ServedByKind.Disk && !this.plugins.wasRead(path2) && !this.isBackgroundRead(path2))
      return this.disk.fileStamp(path2);
    return null;
  }

  isFile(this: Pinned<LoadHost>, path: Bytes): boolean {
    if (!isHostPath(path)) {
      const path2 = this.modulesWithQueries.fileBehind(path);
      const outfile = this.outfile;
      const isOutfile = outfile !== null && this.isSamePath(outfile.bytes(), path2);
      return !isOutfile && this.disk.isFile(path2);
    }
    const servedBy = this.servedBy(path);
    if (
      servedBy.kind === ServedByKind.PluginModule ||
      servedBy.kind === ServedByKind.Declarations ||
      servedBy.kind === ServedByKind.RuntimeTypes
    )
      return true;
    return false;
  }

  isDir(this: Pinned<LoadHost>, path: Bytes): boolean {
    "use inline";
    if (isHostPath(path)) return isDir(path);
    return this.disk.isDir(path);
  }

  entries(this: Pinned<LoadHost>, path: Bytes): [Pinned<Vec<Pinned<Buf>>>, Pinned<Vec<Pinned<Buf>>>] {
    if (isHostPath(path)) return entries(path);
    const [files, directories]: [Pinned<Vec<Pinned<Buf>>>, Pinned<Vec<Pinned<Buf>>>] = this.disk.entries(path);
    const folder = stripSuffix(path, "/") ?? path;
    const outfile = this.outfile;
    const all: Lasting<Pinned<Buf>[]> = outfile !== null ? [outfile] : [];
    const bufs = this.otherProducts.all();
    for (const product of all) {
      if (this.isSamePath(parentDirectory(product.bytes()), folder)) {
        const nameOfProduct = product.room.subarray(folder.length + 1, product.length);
        files.retain(name => !this.isSamePath(name.bytes(), nameOfProduct));
      }
    }
    for (const product of bufs) {
      if (this.isSamePath(parentDirectory(product.bytes()), folder)) {
        const nameOfProduct = product.room.subarray(folder.length + 1, product.length);
        files.retain(name => !this.isSamePath(name.bytes(), nameOfProduct));
      }
    }
    return [files, directories];
  }

  scriptKind(this: Pinned<LoadHost>, path: Bytes): ScriptKind | null {
    const servedBy = this.servedBy(path);
    if (servedBy.kind === ServedByKind.Declarations || servedBy.kind === ServedByKind.RuntimeTypes) return null;
    if (isBundled(path)) return null;
    if (isDeclarationFileName(path)) return this.runsDespiteItsName(path) ? ScriptKind.Ts : null;
    const loader2 = this.pluginLoader(path);
    const loader = loader2 !== null && this.loaderInPlaceOfTypedFile(path) === null ? loader2 : this.defaultLoader(path);
    const kindOf = scriptKindOf(loader);
    return kindOf !== null && scriptKindDiffersFromName(kindOf, path) ? kindOf : null;
  }

  extraFileExtensions(this: Pinned<LoadHost>): Lasting<[Pinned<Buf>, ScriptKind][]> {
    return this.extraExtensions.all();
  }

  getHasFileThatAsksForWhatUnseenCodeFinds(this: Pinned<LoadHost>): boolean {
    return this.hasFileThatAsksForWhatUnseenCodeFindsAt[0];
  }

  importNamesOrCompileComponents(
    this: Pinned<LoadHost>,
    atoms: Pinned<Interner>,
    request: Pinned<TransformRequest>,
    source: ParsedSource,
  ): TreeChange {
    const load = this.input.options.load;
    if (load.runsTests) {
      const isEntryPoint = this.isEntryPoint(request.path);
      const fileOfRun = new FileOfTestRun(
        load.hasGlobalsOfVitest,
        isEntryPoint,
        load.entryPointImportsVitest && !isEntryPoint,
        /* mayLoadInWorker */ true,
      );
      if (source.kind.kind === SourceKindTag.Program && importUsedNames(atoms, request, fileOfRun) === TreeChange.Changed)
        return TreeChange.Changed;
      if (isEntryPoint) return TreeChange.Unchanged;
    }
    return this.compileComponentsAndExpandGlobs(atoms, askBySyntax(request), source);
  }

  expandGlobs(this: Pinned<LoadHost>, atoms: Pinned<Interner>, request: Pinned<EarlyTransformRequest>, source: ParsedSource): TreeChange {
    const { provider, messages } = this.input;
    const runsTests = this.input.options.load.runsTests;
    const modules = this.modulesWithQueries;
    const file = pinned(Buf.of(modules.fileBehind(request.path)));
    const change = expandCalls(provider, messages, runsTests, atoms, request, source, (specifier, text) => {
      modules.addText(file.bytes(), specifier, text);
    });
    source.dependsOnMoreThanSource ||= change !== TreeChange.Unchanged;
    return change;
  }

  writeImportFunctions(this: Pinned<LoadHost>, atoms: Pinned<Interner>, hir: Pinned<FileInInArena>, source: ParsedSource): TreeChange {
    "use inline";
    const codeFromStrings = this.input.options.aot.codeGenerationFromStrings;
    if (source.kind.kind === SourceKindTag.Program && codeFromStrings === CodeGenerationFromStrings.Allowed)
      return writeImportFunctions(atoms, hir);
    return TreeChange.Unchanged;
  }

  writeKnownEvaluations(
    this: Pinned<LoadHost>,
    atoms: Pinned<Interner>,
    given: [Bytes, Pinned<FileInInArena>],
    source: ParsedSource,
    isModule: boolean,
  ): TreeChange {
    const [path, hir] = given;
    const options = this.input.options.aot;
    // A coverage report has no lines for what a string holds.
    if (
      source.kind.kind === SourceKindTag.Program &&
      options.codeGenerationFromStrings === CodeGenerationFromStrings.Allowed &&
      !options.countsExecutions
    ) {
      const beside = new CodeBeside(path, file => this.readEmbeddedFile(path, file));
      return writeKnownEvaluations(atoms, hir, isModule, beside);
    }
    return TreeChange.Unchanged;
  }

  /**
   * The contents of a file that the executable holds where the module at `path` reads it: one of its own package, or an
   * asset.
   */
  readEmbeddedFile(this: Pinned<LoadHost>, path: Bytes, file: Bytes): Pinned<Buf> | null {
    const provider = this.input.provider;
    const native = toNative(file);
    const package_ = provider.findPackageFolder(toNative(path));
    const isInPackage =
      package_ !== null &&
      isSomeAnd(stripPrefixBytes(native, package_.bytes()), rest => rest.length > 0 && (rest[0] === 47 || rest[0] === 92));
    // A read of a pipe waits.
    if ((isInPackage || provider.isInAsset(native)) && isRegularFile(file)) {
      const read = this.disk.read(file);
      if (read !== null) {
        const buf: Pinned<Buf> = read.kind === CowKind.Borrowed ? Buf.of(read.value) : read.value;
        return buf;
      }
      return null;
    }
    return null;
  }

  compileComponentsAndExpandGlobs(
    this: Pinned<LoadHost>,
    atoms: Pinned<Interner>,
    request: Pinned<EarlyTransformRequest>,
    source: ParsedSource,
  ): TreeChange {
    "use inline";
    const compiled = this.reactCompiler.transform(atoms, request, source);
    const expanded = this.expandGlobs(atoms, request, source);
    if (expanded === TreeChange.Unchanged) return compiled;
    return expanded;
  }

  isEvaluatedText(this: Pinned<LoadHost>, path: Bytes): boolean {
    using made = this.filesOfPackagesThatWorkerMayStart.lock();
    return this.isAmong(made.unsynchronizedValue.all(), path);
  }

  resolveCode(this: Pinned<LoadHost>, request: CodeRequest): HostResolution {
    const isImport = request.kind !== CodeImportKind.EntryPoint;
    if (isImport && isSame(request.specifier, BUNDLE_MODULE)) return { kind: HostResolutionKind.Erased };
    const modules = this.modulesWithQueries;
    if (request.form === CodeImportForm.WrittenByHost) {
      const path = modules.findText(modules.fileBehind(request.importer), request.specifier);
      if (path !== null) return { kind: HostResolutionKind.Path, value: path };
    }
    if (isImport) {
      const name = stripPrefixBytes(request.specifier, FOLDER_OF_DATABASE);
      if (name !== null) {
        const path = this.plugins.addFolderOfDatabase(request.importer, name);
        if (path !== null) return { kind: HostResolutionKind.Path, value: path };
      }
    }
    const all = this.input.options.load.entryTexts.all();
    if (!isImport) {
      const text = all.find(item => isSame(item.name.bytes(), request.specifier)) ?? null;
      if (text !== null) return { kind: HostResolutionKind.Path, value: this.plugins.addEntryText(text, null) };
    }
    if (isImport) {
      const resolution = this.runtimeResolution(request.specifier);
      if (resolution !== null) {
        if (isModuleWithSource(resolution)) this.hasFileThatAsksForWhatUnseenCodeFindsAt[0] = true;
        return resolution;
      }
    }
    const form = request.form;
    let resolution: PluginResolution;
    switch (form) {
      case CodeImportForm.Macro:
        resolution = { kind: PluginResolutionKind.NotHandled };
        break;
      default:
        resolution = this.plugins.resolve(request);
        break;
    }
    const pluginResolution = resolution;
    switch (pluginResolution.kind) {
      case PluginResolutionKind.Path: {
        const path = pluginResolution.value;
        return { kind: HostResolutionKind.Path, value: path };
      }
      case PluginResolutionKind.External: {
        const specifier = pluginResolution.specifier;
        const resolution = this.runtimeResolution(specifier.bytes());
        if (resolution !== null) return resolution;
        return { kind: HostResolutionKind.External, specifier, what: ExternalKind.UncompiledCode };
      }
      case PluginResolutionKind.NotHandled:
        break;
    }
    const keys = this.input.options.load.inMemoryFileKeys;
    const index = searchBy(keys.all(), ([key]) => {
      return orderOfBytes(key.bytes(), request.specifier);
    });
    if (!(index instanceof ThrownUsize)) return { kind: HostResolutionKind.Path, value: fromNative(keys.room[index][1].bytes()) };
    const options = this.input.options;
    if (isImport && !options.aot.runsInPlace) {
      const path = this.findCodeFileNamedAsInExecutable(request);
      if (path !== null) return { kind: HostResolutionKind.Path, value: path };
    }
    const load = options.load;
    const directory = toNative(request.directory);
    const isLeftToRunTime =
      isImport &&
      ((load.runsTests && containsChar(request.specifier, ch("?"))) ||
        isExternal(load.externals, request.specifier, request.kind, directory, () =>
          this.input.provider.isNamedByTsconfig(
            new FileSearch(request.directory, request.specifier, request.kind, options.code.prefersModuleField),
          ),
        ));
    if (isLeftToRunTime) {
      return { kind: HostResolutionKind.External, specifier: pinned(Buf.of(request.specifier)), what: ExternalKind.UncompiledCode };
    }
    return { kind: HostResolutionKind.Unclaimed };
  }

  findCodeFile(this: Pinned<LoadHost>, search: FileSearch): FoundCode {
    const options = this.input.options;
    const inMemoryFiles = options.load.inMemoryFiles;
    if (inMemoryFiles.length !== 0 && !options.aot.runsInPlace) {
      const found = options.code.findFilePlainly(this, search);
      if (found.kind === FoundCodeKind.File) {
        const path = found.path;
        if (
          inMemoryFiles.all().some(([file]) => {
            const native = toNative(path.bytes());
            return isSame(file.bytes(), native);
          })
        ) {
          return found;
        }
      }
    }
    const found = this.input.provider.findFile(new LoadHostAsHost(this), search);
    if (found.kind !== FoundCodeKind.NotFound) return found;
    const holds =
      search.kind !== CodeImportKind.EntryPoint &&
      holdsFor(
        search.specifier,
        specifier =>
          (specifier.length >= 2 && specifier[0] === ch(".") && specifier[1] === ch("/")) ||
          (specifier.length >= 3 && specifier[0] === ch(".") && specifier[1] === ch(".") && specifier[2] === ch("/")),
      );
    const isPathOfFile = holds && !endsWithText(search.specifier, "/");
    if (isPathOfFile) {
      const path = pinned(join(search.directory, search.specifier));
      const path2 = this.findEntryPointByFile(path.bytes());
      if (path2 !== null) return { kind: FoundCodeKind.File, path: path2, required: null, linksFollowed: false, hasSideEffects: false };
    }
    if (!options.load.runsTests || !isText(search.specifier, "chai")) return found;
    const vitest = new FileSearch(search.directory, /* specifier */ letters("vitest/package.json"), search.kind, search.prefersModuleField);
    const file = this.input.provider.findFile(new LoadHostAsHost(this), vitest);
    if (file.kind !== FoundCodeKind.File) return found;
    const path = file.path;
    const path2 = pinned(this.disk.realpath(path.bytes()));
    const nextToVitest = new FileSearch(parentDirectory(path2.bytes()), search.specifier, search.kind, search.prefersModuleField);
    return this.input.provider.findFile(new LoadHostAsHost(this), nextToVitest);
  }

  resolveRuntimeModule(this: Pinned<LoadHost>, specifier: Bytes): HostResolution {
    "use inline";
    return this.runtimeResolution(specifier) ?? { kind: HostResolutionKind.Unclaimed };
  }

  isNameForTranspilerAlone(this: Pinned<LoadHost>, specifier: Bytes): boolean {
    "use inline";
    return Alias.bunPrefixedBuiltin(specifier) !== null;
  }

  isCode(this: Pinned<LoadHost>, path: Bytes): boolean {
    const made = this.filesAskedWhetherCode.lock();
    try {
      const isCode = made.unsynchronizedValue.lookUpBytes(path);
      if (isCode !== undefined) {
        return isCode;
      }
    } finally {
      made.drop();
    }
    const text = this.read(path);
    const loader = this.defaultLoader(path);
    const isCode = text !== null && parsesAsProgram(path, cowDeref_U8s(text), loader);
    using asked = this.filesAskedWhetherCode.lock();
    asked.unsynchronizedValue.insert(Buf.of(path), isCode);
    return isCode;
  }

  leavesToRunTime(this: Pinned<LoadHost>, path: Bytes): boolean {
    "use inline";
    const aot = this.input.options.aot;
    return aot.runsTests && !aot.checksOnly && this.defaultLoader(path) === Loader.Html;
  }

  namesFileWithSideEffects(this: Pinned<LoadHost>, directory: Bytes, entry: Bytes, path: Bytes): boolean {
    return names(directory, entry, path);
  }

  leavesPackagesOutside(this: Pinned<LoadHost>): boolean {
    return !this.input.options.load.externals.isEmpty() || this.input.provider.hasResolvePlugins();
  }

  isDataFile(this: Pinned<LoadHost>, path: Bytes, kind: CodeImportKind, typeAttribute: Bytes | null): boolean {
    const loader = this.pluginLoader(path) ?? this.defaultLoaderFor(path, kind, true);
    if (!(!isHostPath(path) && !this.isReadByPlugin(path) && givesData(loader))) return false;
    const written = typeAttribute !== null ? loaderFromString(typeAttribute) : null;
    return !(written !== null && isTakenByWrittenType(loader, written));
  }

  standsForTextThatCannotBeRead(this: Pinned<LoadHost>, payload: DynAny): boolean {
    "use inline";
    const source = payload instanceof ParsedSourceAsAny ? payload.it : null;
    return source !== null && source.parseFailure !== null;
  }

  noteGuessesLeftOut(this: Pinned<LoadHost>, fileWhoseLoaderDecidesItsKind: Bytes | null): void {
    const file: Pinned<Buf> | null = fileWhoseLoaderDecidesItsKind !== null ? Buf.of(fileWhoseLoaderDecidesItsKind) : null;
    using made = this.guessesLeftOut.lock();
    if (made.unsynchronizedValue === undefined) made.unsynchronizedValue = file;
  }

  noteFileLeftOut(this: Pinned<LoadHost>, request: Pinned<ComputedCodeRequest>, path: Bytes, needsExtension: boolean): void {
    using made = this.filesLeftOutByPatterns.lock();
    made.unsynchronizedValue.insert(
      new FileLeftOutByPattern(
        Buf.of(request.site.folder),
        /* start */ Buf.of(request.prefix),
        /* end */ Buf.of(request.suffix),
        /* beginsWithDot */ startsWithText(basename(path), "."),
        needsExtension,
        Buf.of(path),
      ),
    );
  }

  noteTypedFile(this: Pinned<LoadHost>, request: Pinned<ComputedCodeRequest>, path: Bytes): void {
    const writtenType = request.site.typeAttribute;
    if (writtenType === null) return;
    const loader = loaderFromString(writtenType);
    if (!(loader !== null && (loader === Loader.Text || loader === Loader.File))) return;
    using made = this.filesTakenByTypes.lock();
    made.unsynchronizedValue.insert(
      new FileTakenByType(
        Buf.of(request.site.folder),
        /* start */ Buf.of(request.prefix),
        /* end */ Buf.of(request.suffix),
        Buf.of(writtenType),
        Buf.of(path),
      ),
    );
  }

  createModuleFromDataUrl(this: Pinned<LoadHost>, url: Bytes): Pinned<Buf> | null {
    const options = this.input.options;
    if (options.load.runsTests || options.aot.runsInPlace) return null;
    const name = pinned(Buf.of(url));
    const contents = this.input.provider.decodeDataUrl(url);
    if (contents === null) return null;
    const loader = this.input.provider.dataUrlLoader(url);
    if (loader === null) return null;
    const text = new EntryText(name, contents, loader);
    if (text.loader === Loader.Json) return this.plugins.addEntryText(text, null);
    const path = this.beginAtTextOfBlob(text, null);
    if (path === null) return null;
    using made = this.dataUrlsInProgram.lock();
    made.unsynchronizedValue.insert(text.name, vecU8CmpOrd);
    return path;
  }

  createFileOfDatabase(this: Pinned<LoadHost>, specifier: Bytes): Pinned<Buf> | null {
    "use inline";
    return !this.input.options.aot.runsInPlace ? this.plugins.addDatabase(specifier) : null;
  }

  kindOfFileMissingAtBuild(this: Pinned<LoadHost>): ExternalKind | null {
    "use inline";
    return this.input.options.aot.loadsCodeFromDisk ? ExternalKind.UncompiledCode : ExternalKind.HostValue;
  }

  holdsModulesWithQueries(this: Pinned<LoadHost>): boolean {
    return !this.input.options.load.runsTests;
  }

  typesAskedWhereOptionsAreUnread(this: Pinned<LoadHost>, path: Bytes): Lasting<Bytes[]> {
    const options = this.input.options.aot;
    const hidesSource = !options.embedsFunctionSource || options.hidesNames();
    const isCode = scriptKindOf(this.defaultLoader(path)) !== null;
    if (hidesSource && isCode) return [];
    return ALL;
  }

  addModuleWithQuery(this: Pinned<LoadHost>, path: Bytes, query: Bytes, kind: CodeImportKind): Pinned<Buf> | null {
    const isProgram = kind !== CodeImportKind.Require && scriptKindOf(this.defaultLoader(path)) !== null;
    const isFileOfProgram = this.servedBy(path).kind === ServedByKind.Disk && !isBundled(path) && !isDeclarationFileName(path);
    const isModule = findWorkerConstructor(query) !== null || !hasViteSuffix(query);
    return isProgram && isFileOfProgram && isModule ? this.modulesWithQueries.add(path, query) : null;
  }

  fileOfModule(this: Pinned<LoadHost>, path: Bytes): Bytes {
    return this.modulesWithQueries.fileBehind(path);
  }

  directoryOfBytes(this: Pinned<LoadHost>, path: Bytes): Cow<Bytes, Pinned<Buf>> {
    return this.directoryOf(path);
  }

  isGivenInMemory(this: Pinned<LoadHost>, path: Bytes): boolean {
    const load = this.input.options.load;
    if (load.inMemoryFileKeys.length === 0) return false;
    const native = toNative(path);
    return !(
      searchBy(load.inMemoryFiles.all(), ([file]) => {
        return orderOfBytes(file.bytes(), native);
      }) instanceof ThrownUsize
    );
  }

  directoryOfDynamicImports(this: Pinned<LoadHost>, path: Bytes): Cow<Bytes, Pinned<Buf>> {
    const name = this.plugins.nameOfEntryText(path);
    if (name !== null && isUrlWithText(name)) {
      return { kind: CowKind.Owned, value: pinned(Buf.of(parentDirectory(concat(letters("/"), name).bytes()))) };
    }
    return this.directoryOf(path);
  }

  findRuntimeModules(this: Pinned<LoadHost>, prefix: Bytes, suffix: Bytes): Vec<HostResolution> {
    if (prefix.length === 0 && suffix.length === 0) return new Vec<HostResolution>();
    const modules = pinned(this.input.runtimeModules.findModules(prefix, suffix));
    return mappedList<u32, HostResolution>(modules.all(), item => ({ kind: HostResolutionKind.Module, value: item })).moved();
  }

  compilerDeclarations(this: Pinned<LoadHost>): Vec<Pinned<Buf>> {
    return vecOf<Pinned<Buf>>([Buf.of(COMPILER_DECLARATIONS_PATH)]);
  }

  declarationsBesideBunTypes(this: Pinned<LoadHost>, areInstalled: boolean): Vec<Pinned<Buf>> {
    if (!this.input.options.load.runsTests) return new Vec<Pinned<Buf>>();
    const files = pinned(vecOf<Pinned<Buf>>([Buf.of(OTHER_NAMES_OF_TEST_RUNNER_PATH)]));
    if (!areInstalled) files.push(Buf.of(GLOBALS_OF_TEST_RUNNER));
    return files.moved();
  }

  declarationsInPlaceOfBunTypes(this: Pinned<LoadHost>): Pinned<Buf> | null {
    return Buf.of(GLOBALS_THAT_NOTHING_DECLARES_PATH);
  }

  typeRootInPlaceOfBunTypes(this: Pinned<LoadHost>): Pinned<Buf> | null {
    return Buf.of(TYPE_ROOT);
  }

  loaderOf(this: Pinned<LoadHost>, request: Pinned<LoaderRequest>): HostLoader {
    const path = request.path;
    const servedBy = this.servedBy(path);
    if (servedBy.kind === ServedByKind.Declarations || servedBy.kind === ServedByKind.RuntimeTypes) return BY_NAME;
    const withoutAttribute = (): HostLoader => {
      const isLinkedByBundler = request.isLinkedByBundler;
      const loader = this.defaultLoaderFor(path, request.kind, isLinkedByBundler);
      const byName = toHostLoader(loader, path);
      const holds =
        !isLinkedByBundler && byName === BY_NAME && !this.input.options.aot.runsInPlace && this.servedBy(path).kind === ServedByKind.Disk;
      const failsWhereLoaded =
        holds &&
        loaderNamedByPath_VecU8(this.input.options.load.loaders.all(), path) === null &&
        !this.isReadByPlugin(path) &&
        !this.isCode(path);
      if (failsWhereLoaded) return toHostLoaderOfAttribute(loader);
      return byName;
    };
    const embedAttribute = request.embedAttribute;
    const isEmbedded = embedAttribute !== null && isText(embedAttribute, "true");
    const name = request.typeAttribute;
    if (name === null) return withoutAttribute();
    if (name !== null && isText(name, "macro")) {
      this.input.messages.withLog_5(log => {
        logDiagnostic(log, CodesCode.MacrosDisabled, []);
      });
      return withoutAttribute();
    }
    const loader = loaderFromString(name);
    let chosen: Loader;
    if (loader !== null && loader === Loader.Sqlite && isEmbedded) chosen = Loader.SqliteEmbedded;
    else if (loader !== null) chosen = loader;
    else return withoutAttribute();
    return toHostLoaderOfAttribute(chosen);
  }

  loadsAsCode(this: Pinned<LoadHost>, path: Bytes, loader: HostLoader): boolean {
    return scriptKindOf(this.requestedLoader(loader, path)) !== null;
  }

  readCode(this: Pinned<LoadHost>, path: Bytes): CodeRead {
    const text = this.modulesWithQueries.textInPlaceOfFile(path);
    if (text !== null) return { kind: CodeReadKind.Text, value: { kind: CowKind.Owned, value: pinned(Buf.of(text)) } };
    const path2 = this.modulesWithQueries.fileBehind(path);
    const servedBy = this.servedBy(path2);
    switch (servedBy.kind) {
      case ServedByKind.Declarations: {
        const text = servedBy.value;
        return { kind: CodeReadKind.Text, value: { kind: CowKind.Borrowed, value: text } };
      }
      case ServedByKind.RuntimeTypes: {
        const buf = read(path2);
        const text: Cow<Bytes, Pinned<Buf>> | null = buf !== null ? { kind: CowKind.Owned, value: buf } : null;
        return { kind: CodeReadKind.Text, value: text ?? this.recordUnreadable(path2) };
      }
      case ServedByKind.PluginModule:
      case ServedByKind.Disk:
        break;
    }
    if (!this.shouldAskPlugins(servedBy, path2)) return { kind: CodeReadKind.Text, value: this.disk.readSource(path2) };
    const read2 = this.plugins.read(path2, this.defaultLoader(path2));
    switch (read2.kind) {
      case ModuleTextKind.Text: {
        const text = read2.value;
        return { kind: CodeReadKind.Text, value: text };
      }
      case ModuleTextKind.Deferred:
        return { kind: CodeReadKind.Deferred };
      case ModuleTextKind.Missing:
        return { kind: CodeReadKind.Text, value: this.recordUnreadable(path2) };
      case ModuleTextKind.Failed:
        return { kind: CodeReadKind.Text, value: cowDefault_739<Bytes, Pinned<Buf>>(vecExprFlagsDefault) };
    }
  }

  isReadByPlugin(this: Pinned<LoadHost>, path: Bytes): boolean {
    if (this.modulesWithQueries.textInPlaceOfFile(path) !== null) return false;
    const path2 = this.modulesWithQueries.fileBehind(path);
    return this.shouldAskPlugins(this.servedBy(path2), path2) && this.plugins.hasLoadPlugin(path2);
  }

  finishDeferredReads(this: Pinned<LoadHost>): Vec<[Pinned<Buf>, Cow<Bytes, Pinned<Buf>>]> {
    const deferredReads = finishDeferredReads(this.plugins);
    const { texts, missing, stillDeferred } = deferredReads;
    {
      using made = this.unreadable.lock();
      made.unsynchronizedValue.add(missing.all());
    }
    for (const path of stillDeferred.all()) this.refusePluginAnswerForAsset(path.bytes(), null);
    return texts.moved();
  }

  canReadInBackground(this: Pinned<LoadHost>, path: Bytes, loader: HostLoader): boolean {
    "use inline";
    return this.requestedLoader(loader, path) === Loader.File && this.input.provider.assetPathsIgnoreContents();
  }

  startBackgroundReads(this: Pinned<LoadHost>, paths: Lasting<Bytes[]>): boolean {
    using reads = this.backgroundReads.lock();
    for (const path of paths) reads.unsynchronizedValue.push(Buf.of(path));
    sharedSortUnstable10(reads.unsynchronizedValue.all());
    reads.unsynchronizedValue.dedup((x, y) => isSame(x.bytes(), y.bytes()));
    return true;
  }

  readInBackground(this: Pinned<LoadHost>, path: Bytes): void {
    this.plugins.readBytes(path, this.defaultLoader(path));
  }

  isPluginSource(this: Pinned<LoadHost>, path: Bytes): boolean {
    return this.pluginLoader(path) !== null;
  }

  mayAnyFileBecomeMainModule(this: Pinned<LoadHost>): boolean {
    return this.mayStorePathOfMainModuleAt[0];
  }

  codeHostMayStartWorkers(this: Pinned<LoadHost>): boolean {
    return this.mayStartWorkersAt[0];
  }

  loaderOfCodeInPlaceOfTypedFile(this: Pinned<LoadHost>, path: Bytes): HostLoader | null {
    const loaderInPlaceOfTypedFile = this.loaderInPlaceOfTypedFile(path);
    if (loaderInPlaceOfTypedFile === null) return null;
    const loader = toHostLoader(loaderInPlaceOfTypedFile, path);
    return loader !== BY_NAME ? loader : null;
  }

  codeHostMayLoadFilesAgain(this: Pinned<LoadHost>): boolean {
    return this.mayLoadFilesAgainAt[0];
  }

  loaderOfModuleForm(this: Pinned<LoadHost>, path: Bytes): HostLoader | null {
    // There the realms share what the first load has made of the text.
    if (this.input.options.aot.runsInSeveralRealms) return null;
    const loader = this.defaultLoader(path);
    if (scriptKindOf(loader) === null) return null;
    return toHostLoaderOfAttribute(loader);
  }

  parseCode(this: Pinned<LoadHost>, request: Pinned<CodeParseRequest>, text: Bytes, atoms: Pinned<Interner>): Pinned<ParsedCode> {
    const path = request.path;
    const load = this.input.options.load;
    const servedBy = this.servedBy(path);
    const requestedLoader = this.requestedLoader(request.loader, path);
    const isBackgroundRead = requestedLoader === Loader.File && this.isBackgroundRead(path);
    const pluginLoader = isBackgroundRead ? null : this.pluginLoader(path);
    const loader =
      servedBy.kind === ServedByKind.Declarations || servedBy.kind === ServedByKind.RuntimeTypes
        ? Loader.Ts
        : (pluginLoader ?? requestedLoader);
    const isFromPlugin = pluginLoader !== null;
    const pluginModule = this.plugins.virtualModule(path);
    const pluginModule2: PluginModuleName | null =
      pluginModule !== null ? new PluginModuleName(kept(pluginModule[0]), kept(pluginModule[1])) : null;
    const isNamedAsCode = !isFromPlugin && scriptKindOf(this.defaultLoader(path)) !== null;
    const parseData = (loader: Loader, pluginModule: PluginModuleName | null): Pinned<ParsedCode> => {
      // The text was read as the file's name says, with its byte order mark taken off.
      const isDecoded = !isFromPlugin && !isBackgroundRead && readsRawBytes(loader) && !readsRawBytes(this.defaultLoader(path));
      const file = this.modulesWithQueries.fileBehind(path);
      const cow = isDecoded ? this.plugins.readFile(file, loader) : undefined;
      const bytes = cow !== undefined ? cow : null;
      const source = new SourceFile(this.plugins.providerPath(path), bytes !== null ? cowDeref_U8s(bytes) : text, loader);
      if (loader === Loader.Text || loader === Loader.File) {
        using sizes = this.sizesOfEmbeddedTexts.lock();
        const x = sizes.unsynchronizedValue.findOrInsert(Buf.of(path), 0);
        sizes.unsynchronizedValue.rows.values.room[x] = Math.max(source.contents.length, sizes.unsynchronizedValue.rows.values.room[x]);
      }
      const saidOfText = LoadMessages.default();
      const parsed = parseDataModule(this.input.provider, saidOfText, source, atoms);
      const isRefusedUnderType = parsed.failure !== null && !isFromPlugin && loader !== this.defaultLoader(path);
      if (!isRefusedUnderType && (!isNamedAsCode || parsed.failure === null)) saidOfText.handOnTo(this.input.messages);
      let kind: SourceKind;
      let loaderOfTree: Loader;
      if (parsed.hir.hasModuleSyntax) {
        kind = { kind: SourceKindTag.Data };
        loaderOfTree = loader;
      } else {
        kind = { kind: SourceKindTag.Program };
        loaderOfTree = Loader.Js;
      }
      const kind2: SourceKind = kind;
      const loaderOfTree2: Loader = loaderOfTree;
      const hir = parsed.hir;
      const fileWithQuery = this.fileWithQuery(path);
      const failedAt = parsed.failedAt;
      const base = ParsedSource.new(kind2, loaderOfTree2);
      return new ParsedCode(
        hir.moved(),
        parsed.hostValues,
        new ParsedSourceAsAny(
          new ParsedSource(
            base.kind,
            base.loader,
            pluginModule,
            fileWithQuery,
            parsed.webAssembly,
            parsed.isCThatMayReachEngine,
            base.hasCompiledComponents,
            base.dependsOnMoreThanSource,
            parsed.failure,
            /* refusedAt */ failedAt !== null ? [loader, failedAt] : null,
            /* saidWhereTypeIsWritten */ isRefusedUnderType && !isNamedAsCode ? saidOfText : null,
            base.isLanguageAssumed,
            base.builtins.moved(),
            base.libraryModulesNamedInTextLeftToRunTime.moved(),
            base.manualMocks.moved(),
            base.contents.moved(),
            base.ofRun.moved(),
            /* byteCount */ text.length,
            base.diagnostics.moved(),
          ),
        ),
      );
    };
    const scriptKind = scriptKindOf(loader);
    if (scriptKind === null) {
      if (loader === Loader.Html && !load.runsTests && this.input.options.aot.runsInPlace)
        this.refuseFile(letters("an import of an HTML page in a program that runs in place"), path);
      const isBlankJsonOfExecutable =
        loader === Loader.Json && !load.runsTests && !this.input.options.aot.runsInPlace && !isFromPlugin && isAllWhitespace(text);
      const isRefusedByJsonParse = isBlankJsonOfExecutable || (load.runsTests && loader === Loader.Json && !isTakenByJsonParse(text));
      const isEmptyMarkdownOfExecutable =
        loader === Loader.Md && !load.runsTests && !this.input.options.aot.runsInPlace && !isFromPlugin && isShortBlankText(text);
      if (!isRefusedByJsonParse && !isEmptyMarkdownOfExecutable) {
        const parsed = parseData(loader, pluginModule2);
        const ref = new Ref<DynAny | null>(parsed.payload);
        const source = parsedSourceMut(ref);
        parsed.payload = ref.value;
        const isReadByNobodyLater = !load.runsTests && !this.input.options.aot.runsInPlace && !isFromPlugin;
        const failure = source.parseFailure;
        source.parseFailure = null;
        if (failure !== null) {
          const options = pinned(
            new CompileParseOptions(
              path,
              ScriptKind.Js,
              /* experimentalDecorators */ false,
              /* everyFileIsAModule */ false,
              /* readsJsdoc */ false,
              /* acceptsLegacyOctal */ false,
              /* ignoresPureComments */ false,
            ),
          );
          const forCompile = parseForCompile(options, EMPTY_MODULE, atoms);
          const hostValues: Lasting<[u32, HostValue][]> = [];
          const old = source.pluginModule;
          source.pluginModule = null;
          const oldRefusedAt = source.refusedAt;
          source.refusedAt = null;
          const refusedAt = oldRefusedAt !== null && isReadByNobodyLater ? oldRefusedAt : null;
          const oldSaidWhereTypeIsWritten = source.saidWhereTypeIsWritten;
          source.saidWhereTypeIsWritten = null;
          const base = ParsedSource.new({ kind: SourceKindTag.Program }, Loader.Js);
          return new ParsedCode(
            forCompile.moved(),
            hostValues,
            new ParsedSourceAsAny(
              new ParsedSource(
                base.kind,
                base.loader,
                /* pluginModule */ old,
                base.fileWithQuery,
                base.webAssembly,
                base.isCThatMayReachEngine,
                base.hasCompiledComponents,
                base.dependsOnMoreThanSource,
                failure,
                refusedAt,
                oldSaidWhereTypeIsWritten,
                base.isLanguageAssumed,
                base.builtins.moved(),
                base.libraryModulesNamedInTextLeftToRunTime.moved(),
                base.manualMocks.moved(),
                base.contents.moved(),
                base.ofRun.moved(),
                /* byteCount */ text.length,
                base.diagnostics.moved(),
              ),
            ),
          );
        }
        if (loader === Loader.Html && load.runsTests && this.defaultLoader(path) !== Loader.Html) {
          const failure: Pinned<Buf> | null = Buf.of(PAGE_NOT_NAMED_AS_ONE);
          const ref = new Ref<DynAny | null>(parsed.payload);
          const sourceMut = parsedSourceMut(ref);
          parsed.payload = ref.value;
          sourceMut.parseFailure = failure;
        }
        return parsed;
      }
      const failure = text.every(x => isAsciiBlank(x)) ? JSON_PARSE_ERROR_FOR_BLANK_TEXT : JSON_PARSE_ERROR;
      const emptyModuleOptions = pinned(
        new CompileParseOptions(
          path,
          ScriptKind.Js,
          /* experimentalDecorators */ false,
          /* everyFileIsAModule */ false,
          /* readsJsdoc */ false,
          /* acceptsLegacyOctal */ false,
          /* ignoresPureComments */ false,
        ),
      );
      const forCompile = parseForCompile(emptyModuleOptions, EMPTY_MODULE, atoms);
      const base = ParsedSource.new({ kind: SourceKindTag.Program }, Loader.Js);
      return new ParsedCode(
        forCompile.moved(),
        [],
        new ParsedSourceAsAny(
          new ParsedSource(
            base.kind,
            base.loader,
            pluginModule2,
            base.fileWithQuery,
            base.webAssembly,
            base.isCThatMayReachEngine,
            base.hasCompiledComponents,
            base.dependsOnMoreThanSource,
            isRefusedByJsonParse ? Buf.of(failure) : null,
            /* refusedAt */ isBlankJsonOfExecutable ? [Loader.Json, Location.default()] : null,
            base.saidWhereTypeIsWritten,
            base.isLanguageAssumed,
            base.builtins.moved(),
            base.libraryModulesNamedInTextLeftToRunTime.moved(),
            base.manualMocks.moved(),
            base.contents.moved(),
            base.ofRun.moved(),
            /* byteCount */ text.length,
            base.diagnostics.moved(),
          ),
        ),
      );
    }
    const compileOptions = pinned(
      new CompileParseOptions(
        path,
        scriptKindDiffersFromName(scriptKind, path) || this.runsDespiteItsName(path) ? scriptKind : null,
        request.options.experimentalDecorators && !scriptKindIsJavascript(scriptKind),
        /* everyFileIsAModule */ request.options.moduleDetection === ModuleDetection.Force,
        request.readsJsdoc,
        /* acceptsLegacyOctal */ load.runsTests,
        /* ignoresPureComments */ this.input.options.removable.ignoresPureAnnotations || findTranspiledMark(text) !== null,
      ),
    );
    const bundledCommonjs = isBundledCommonjs(text);
    let bodyOfBundle: Pinned<Buf> | null = bundledCommonjs ? blankCommonjsWrapper(text) : null;
    const parsedText = bodyOfBundle !== null ? bodyOfBundle.bytes() : text;
    let hir: Pinned<FileInInArena> = parseForCompile(compileOptions, parsedText, atoms);
    // A last line that begins with `//` may be a comment or the rest of a template, so then the parser finds the end.
    if (bundledCommonjs) {
      let holds: boolean = bodyOfBundle === null;
      if (!holds) {
        cowDeref<Diagnostic, Records<Diagnostic>>(hir.diagnostics);
        const diagnostics = cowDeref<Diagnostic, Records<Diagnostic>>(hir.diagnostics);
        let found: Pinned<Diagnostic> | null = null;
        for (const diagnostic of diagnostics) {
          if (!(
            diagnostic.kind === DiagnosticKind.Parse &&
            diagnostic.class_ === DiagnosticClass.EarlyError &&
            !fileInIsInJsdoc(hir, diagnostic.start)
          ))
            continue;
          found = diagnostic;
          break;
        }
        holds = found !== null;
      }
      if (holds) {
        const tail = findTailOfBundledFunction(compileOptions, text);
        if (tail !== null) {
          const body = blankCommonjsWrapperWithTail(text, tail);
          if (body !== null) {
            hir = parseForCompile(compileOptions, body.bytes(), atoms);
            bodyOfBundle = body as Pinned<Buf> | null;
          }
        }
      }
    }
    const parsedText2 = bodyOfBundle !== null ? bodyOfBundle.bytes() : text;
    const isEntryText = this.plugins.loaderOfEntryText(path) !== null;
    const isLanguageAssumed =
      isEntryText || (servedBy.kind === ServedByKind.Disk && !isFromPlugin && loaderNamedByPath_VecU8(load.loaders.all(), path) === null);
    const isEntryPoint = isEntryText || this.isEntryPoint(path);
    const failsWhereLoaded = load.runsTests && servedBy.kind === ServedByKind.Disk && !isFromPlugin;
    const parseFailure = failsWhereLoaded || (isLanguageAssumed && !isEntryPoint) ? describeParseFailure(hir, text) : null;
    const parseFailure2: Pinned<Buf> | null =
      parseFailure !== null && (!failsWhereLoaded || !parsesInBunRun(path, text, loader, request.settings)) ? parseFailure : null;
    if (parseFailure2 !== null && !this.input.options.aot.runsInPlace && request.loader === BY_NAME)
      return parseData(Loader.File, pluginModule2);
    if (parseFailure2 !== null) hir = parseForCompile(compileOptions, EMPTY_MODULE, atoms);
    else if (bundledCommonjs && bodyOfBundle === null) this.refuseFile(A_FILE_THAT, path);
    const isOnlyReadAsTypescript =
      isLanguageAssumed &&
      !scriptKindIsJavascript(scriptKind) &&
      parseFailure2 === null &&
      hir.checkDirective === null &&
      isJavascriptToo(compileOptions, parsedText2);
    if (isOnlyReadAsTypescript || this.runsDespiteItsName(path)) hir.checkDirective = false as boolean | null;
    const base = ParsedSource.new({ kind: SourceKindTag.Program }, loader);
    return new ParsedCode(
      hir.moved(),
      [],
      new ParsedSourceAsAny(
        new ParsedSource(
          base.kind,
          base.loader,
          pluginModule2,
          this.fileWithQuery(path),
          base.webAssembly,
          base.isCThatMayReachEngine,
          base.hasCompiledComponents,
          base.dependsOnMoreThanSource,
          parseFailure2,
          base.refusedAt,
          base.saidWhereTypeIsWritten,
          isLanguageAssumed,
          base.builtins.moved(),
          base.libraryModulesNamedInTextLeftToRunTime.moved(),
          base.manualMocks.moved(),
          base.contents.moved(),
          base.ofRun.moved(),
          /* byteCount */ text.length,
          base.diagnostics.moved(),
        ),
      ),
    );
  }

  runMacros(
    this: Pinned<LoadHost>,
    atoms: Pinned<Interner>,
    request: MacroRequest,
    payload: Ref<DynAny | null>,
  ): Lasting<[ExprId, HostValue][]> {
    const calls = pinned(vecOf<u32>(request.analysis.pendingMacroCalls.slice()));
    sharedSortUnstable<ExprId>(calls.all(), u32Cmp);
    calls.dedup((x, y) => x === y);
    const parsedsource = parsedSourceMut(payload);
    const diagnostics = parsedsource.diagnostics;
    const box = boxed<DataValue>({ kind: DataValueKind.Undefined });
    const undefined_: HostValue = { kind: HostValueKind.Data, value: box.value };
    const values = pinned(roomy<[u32, HostValue]>(calls.length));
    for (const call of calls.all()) {
      const range = byteRangeOfNode(request.hir, { kind: NodeDataKind.Expr, value: call });
      diagnostics.push(FileDiagnostic.new(CodesCode.MacrosDisabled, range, []));
      values.push([call, undefined_]);
    }
    return allocSliceCopy<[ExprId, HostValue]>(values.all());
  }

  transformTreeBeforeBinding(
    this: Pinned<LoadHost>,
    atoms: Pinned<Interner>,
    request: Pinned<EarlyTransformRequest>,
    payload: Ref<DynAny | null>,
  ): boolean {
    if (this.input.options.load.runsTests) return false;
    const source = parsedSourceMut(payload);
    this.writeImportFunctions(atoms, request.hir, source);
    this.compileComponentsAndExpandGlobs(atoms, request, source);
    const isModule = request.moduleFormat === ModuleFormat.Esm;
    const file = request.path;
    this.writeKnownEvaluations(atoms, [file, request.hir], source, isModule);
    return true;
  }

  transformTree(
    this: Pinned<LoadHost>,
    atoms: Pinned<Interner>,
    request: Pinned<TransformRequest>,
    payload: Ref<DynAny | null>,
  ): TreeChange {
    const source = parsedSourceMut(payload);
    if (source.kind.kind === SourceKindTag.Program && keepOwnRequire(request) === TreeChange.Changed)
      return TreeChange.ChangedAndUnfinished;
    if (this.writeImportFunctions(atoms, request.hir, source) === TreeChange.Changed) return TreeChange.ChangedAndUnfinished;
    const runsTests = this.input.options.load.runsTests;
    if (runsTests && findTranspiledMark(cowDeref_U8s(request.hir.text)) !== null) return TreeChange.Unchanged;
    if (runsTests && this.expandGlobs(atoms, askBySyntax(request), source) === TreeChange.Changed) return TreeChange.ChangedAndUnfinished;
    const change = this.importNamesOrCompileComponents(atoms, request, source);
    const file = request.path;
    const written = this.writeKnownEvaluations(atoms, [file, request.hir], source, false);
    if (written === TreeChange.Unchanged) return change;
    return written;
  }

  findSettledEvals(
    this: Pinned<LoadHost>,
    hir: Pinned<FileInInArena>,
    bound: Pinned<BoundInInArena>,
    atoms: Pinned<Interner>,
  ): Vec<CallId> {
    "use inline";
    if (this.input.options.load.runsTests) return new Vec<u32>();
    return findSettledEvals(hir, bound, atoms);
  }

  copyFactories(
    this: Pinned<LoadHost>,
    atoms: Pinned<Interner>,
    hir: Pinned<FileInInArena>,
    bound: Pinned<BoundInInArena>,
    decisions: Pinned<Decisions>,
    payload: Ref<DynAny | null>,
  ): TreeChange {
    const source = parsedSourceMut(payload);
    // A coverage report counts the lines of a factory.
    if (source.kind.kind === SourceKindTag.Program && !this.input.options.aot.countsExecutions) {
      // A test may replace the functions of `Object`.
      const change = copyFactories(atoms, hir, bound, decisions);
      if (change === TreeChange.Unchanged && !this.input.options.load.runsTests) return constructObjectsCreatedBelow(atoms, hir, bound);
      return change;
    }
    return TreeChange.Unchanged;
  }

  finishFile(this: Pinned<LoadHost>, request: Pinned<FinishedFile>, payload: Ref<DynAny | null>): Vec<HostResolution> {
    const source = parsedSourceMut(payload);
    const load = this.input.options.load;
    const needsDeclarations = this.reactCompiler.needsDeclarations(source);
    const input = new BuiltinUseInput(
      this.input.builtinNames,
      this.input.platform,
      load.replacedBuiltins.all(),
      load.runsTests,
      /* holdsLanguage */ false,
      /* isTextAsked */ !this.getHasFileThatAsksForWhatUnseenCodeFinds(),
    );
    const answers = pinned(finishApplicationFile(input, needsDeclarations, request, source));
    if (asksForWhatUnseenCodeFinds(request, source)) this.hasFileThatAsksForWhatUnseenCodeFindsAt[0] = true;
    const builtins = source.builtins;
    if (load.runsTests && (builtins.reachesModuleCache || builtins.losesSightOfModuleCache || builtins.resetsModules))
      this.mayLoadFilesAgainAt[0] = true;
    if (source.builtins.mayStorePathOfMainModule) this.mayStorePathOfMainModuleAt[0] = true;
    const isFile = (path: Bytes): boolean => this.isFile(path) || this.isFile(fromNative(path).bytes());
    const isData = (path: Bytes): boolean => parsesTextAsData(this.defaultLoader(path));
    const findPathAtRunTime = (levelsAboveRoot: usize | null): Pinned<Buf> => this.findPathAtRunTime(request.path, levelsAboveRoot);
    const options = this.input.options;
    const seesBackslashes = !options.aot.runsInPlace && startsWithText(options.paths.modulePrefix.bytes(), "B:/");
    const writeUrl = (text: Bytes, base: Bytes | null): Pinned<Buf> | null => this.input.provider.writeUrl(text, base);
    const scan = pinned(
      new ScanInput(
        this.input.builtinNames,
        this.input.runtimeModules,
        load.runsTests,
        this.input.options.aot.loadsCodeFromDisk,
        isFile,
        isData,
        findPathAtRunTime,
        !isHostPath(request.path) ? seesBackslashes : null,
        writeUrl,
      ),
    );
    source.contents.become(scanFile(request, source.builtins, scan));
    const sourceBuiltins = source.builtins;
    const startsWorkers =
      source.contents.namesWorkerConstructor || sourceBuiltins.mentionsEvaluator() || sourceBuiltins.exposesGlobalObject;
    if (startsWorkers) this.mayStartWorkersAt[0] = true;
    if (scan.runsTests) source.ofRun.become(lookAtFileOfRun(request, source.builtins, scan));
    for (const module of source.contents.names.modules.all()) {
      answers.push({ kind: HostResolutionKind.Module, value: runtimeModuleRegistryId(module.module) });
    }
    if (load.runsTests) {
      const startedIn = pinned(fromNative(this.input.options.code.workingDirectory.bytes()));
      const mocks: Pinned<Vec<Pinned<Buf>>> = findManualMocks(request, startedIn.bytes(), path => this.isFile(path));
      source.manualMocks.become(vecOf(mocks.all().map(x => pinned(x.clone()))));
      for (const mock of mocks.all()) answers.push({ kind: HostResolutionKind.Path, value: mock });
    }
    return answers.moved();
  }
}

const enum ServedByKind {
  PluginModule,
  Declarations,
  RuntimeTypes,
  Disk,
}
type ServedBy =
  | { readonly kind: ServedByKind.PluginModule }
  | { readonly kind: ServedByKind.Declarations; readonly value: Bytes }
  | { readonly kind: ServedByKind.RuntimeTypes }
  | { readonly kind: ServedByKind.Disk };

function collectEntryPointPaths(disk: Pinned<Disk>, options: Pinned<Options>, entryPoints: Lasting<Pinned<Buf>[]>): Vec<Pinned<Buf>> {
  const isCaseSensitive = disk.caseSensitive;
  const paths = pinned(roomy<Pinned<Buf>>(2 * entryPoints.length));
  for (const entryPoint of entryPoints) {
    const path = pinned(fromArgument(options.code.workingDirectory.bytes(), entryPoint.bytes()));
    const cow = toPath(disk.realpath(path.bytes()).bytes(), isCaseSensitive);
    const buf: Pinned<Buf> = cow.kind === CowKind.Borrowed ? Buf.of(cow.value) : cow.value;
    paths.push(buf);
    const path2 = toPath(path.bytes(), isCaseSensitive);
    const buf2: Pinned<Buf> = path2.kind === CowKind.Borrowed ? Buf.of(path2.value) : path2.value;
    paths.push(buf2);
  }
  sharedSortUnstable10(paths.all());
  paths.dedup((x, y) => isSame(x.bytes(), y.bytes()));
  return paths.moved();
}

function collectEntryPointsByFile(options: Pinned<Options>): Vec<[Pinned<Buf>, Pinned<Buf>]> {
  const paths = options.paths;
  const all = paths.entryPointFileNames.all();
  const bufs = options.entryPoints.all();
  const count = Math.min(all.length, bufs.length);
  const byFile = pinned(new Vec<[Pinned<Buf>, Pinned<Buf>]>());
  for (let i = 0; i < count; i++) {
    const f = ([name, entryPoint]: [Pinned<Buf>, Pinned<Buf>]): [Pinned<Buf>, Pinned<Buf>] | null => {
      const inExecutable = pinned(concat(paths.modulePrefix.bytes(), name.bytes()));
      const onDisk = findFileNamedAsInExecutable(paths, 0, inExecutable.bytes());
      if (onDisk === null) return null;
      const entryPoint2 = pinned(fromArgument(options.code.workingDirectory.bytes(), entryPoint.bytes()));
      return [fromNative(onDisk.bytes()), entryPoint2];
    };
    const buf = f([all[i], bufs[i]]);
    if (buf === null) continue;
    byFile.push(buf);
  }
  sharedSortUnstable_VecU8AndVecU8(byFile.all());
  return byFile.moved();
}

function holdsStatementsThatRun(path: Bytes, text: Bytes): boolean {
  const session = pinned(Session.new());
  try {
    const atoms = Interner.newIn(session);
    const parseOptions = pinned(
      new CompileParseOptions(
        path,
        ScriptKind.Ts,
        /* experimentalDecorators */ false,
        /* everyFileIsAModule */ false,
        /* readsJsdoc */ false,
        /* acceptsLegacyOctal */ false,
        /* ignoresPureComments */ false,
      ),
    );
    const hir = parseForCompile(parseOptions, text, atoms);
    const [from2, to]: [usize, usize] = hir.body.range();
    return to - from2 !== 0 && !fileInOnlyDeclares(hir);
  } finally {
    session.drop();
  }
}

function isProgram(name: Bytes, text: Bytes, loader: Loader): boolean {
  "use inline";
  return isUtf8(text) && parsesAsProgram(name, text, loader);
}

function parsesAsProgram(name: Bytes, text: Bytes, loader: Loader): boolean {
  const session = pinned(Session.new());
  try {
    const atoms = Interner.newIn(session);
    const parseOptions = pinned(
      new CompileParseOptions(
        /* path */ name,
        scriptKindOf(loader),
        /* experimentalDecorators */ false,
        /* everyFileIsAModule */ false,
        /* readsJsdoc */ false,
        /* acceptsLegacyOctal */ false,
        /* ignoresPureComments */ false,
      ),
    );
    const hir = parseForCompile(parseOptions, text, atoms);
    const diagnostics = cowDeref<Diagnostic, Records<Diagnostic>>(hir.diagnostics);
    const isRefused =
      (diagnostics.find(
        item => item.kind === DiagnosticKind.Parse && item.class_ === DiagnosticClass.EarlyError && !fileInIsInJsdoc(hir, item.start),
      ) ?? null) !== null;
    return !isRefused;
  } finally {
    session.drop();
  }
}

function isJavascriptToo(typescriptOptions: Pinned<CompileParseOptions>, text: Bytes): boolean {
  const session = pinned(Session.new());
  try {
    const atoms = Interner.newIn(session);
    const parseOptions = pinned(
      new CompileParseOptions(
        typescriptOptions.path,
        ScriptKind.Jsx,
        /* experimentalDecorators */ false,
        typescriptOptions.everyFileIsAModule,
        /* readsJsdoc */ false,
        typescriptOptions.acceptsLegacyOctal,
        typescriptOptions.ignoresPureComments,
      ),
    );
    const hir = parseForCompile(parseOptions, text, atoms);
    const all = cowDeref<Diagnostic, Records<Diagnostic>>(hir.diagnostics);
    return !hir.hasErrors && !hir.ranOutOfStack && all.every(x => x.class_ !== DiagnosticClass.EarlyError);
  } finally {
    session.drop();
  }
}

function findTailOfBundledFunction(options: Pinned<CompileParseOptions>, text: Bytes): [usize, usize] | null {
  const session = pinned(Session.new());
  try {
    const atoms = Interner.newIn(session);
    const hir = parseForCompile(options, text, atoms);
    const range = hir.body.range();
    const all = hir.ids;
    const [from, to] = range;
    let statements = subarray(all, from, to);
    const left = statements;
    if (left.length > 0) statements = subarray(left, 1);
    const statement = left.length > 0 ? left[0] : null;
    const left2 = statements;
    if (left2.length > 0) statements = subarray(left2, 1);
    if (!(statement !== null && left2.length === 0)) return null;
    const kind = hir.stmts[statement].kind;
    if (kind.kind !== StmtKindTag.Expr) return null;
    const function_ = kind.value;
    const diagnostics = cowDeref<Diagnostic, Records<Diagnostic>>(hir.diagnostics);
    const found =
      diagnostics.find(
        item => item.kind === DiagnosticKind.Parse && item.class_ === DiagnosticClass.EarlyError && !fileInIsInJsdoc(hir, item.start),
      ) ?? null;
    const isWhole = found === null && hir.exprs[function_].kind.kind === ExprKindTag.Fn;
    return isWhole ? [hir.exprs[function_].end - 1, hir.stmts[statement].loc.end] : null;
  } finally {
    session.drop();
  }
}

function resolveWhoseFoldersBringNothingCmp(self: ResolveWhoseFoldersBringNothing, other: ResolveWhoseFoldersBringNothing): int {
  "use inline";
  const cmp = orderOfBytes(self.file.bytes(), other.file.bytes());
  if (cmp === 0) {
    const cmp2 = exprIdCmp(self.writtenAt, other.writtenAt);
    if (cmp2 === 0) {
      const cmp3 = orderOfBytes(self.foundBySearchThatGoesOnAbove.bytes(), other.foundBySearchThatGoesOnAbove.bytes());
      if (cmp3 === 0) return bitOf(self.isFoundInListedFoldersAlone) - bitOf(other.isFoundInListedFoldersAlone);
      return cmp3;
    }
    return cmp2;
  }
  return cmp;
}

export class ResolveWhoseFoldersBringNothing implements Value {
  constructor(
    readonly file: Pinned<Buf>,
    readonly writtenAt: ExprId,
    readonly foundBySearchThatGoesOnAbove: Pinned<Buf>,
    readonly isFoundInListedFoldersAlone: boolean,
  ) {}

  clone(): ResolveWhoseFoldersBringNothing {
    return new ResolveWhoseFoldersBringNothing(
      this.file.clone(),
      this.writtenAt,
      this.foundBySearchThatGoesOnAbove.clone(),
      this.isFoundInListedFoldersAlone,
    );
  }

  equals(resolveWhoseFoldersBringNothing: ResolveWhoseFoldersBringNothing): boolean {
    return (
      isSame(this.file.bytes(), resolveWhoseFoldersBringNothing.file.bytes()) &&
      this.writtenAt === resolveWhoseFoldersBringNothing.writtenAt &&
      isSame(this.foundBySearchThatGoesOnAbove.bytes(), resolveWhoseFoldersBringNothing.foundBySearchThatGoesOnAbove.bytes()) &&
      this.isFoundInListedFoldersAlone === resolveWhoseFoldersBringNothing.isFoundInListedFoldersAlone
    );
  }

  eq(other: ResolveWhoseFoldersBringNothing): boolean {
    return this.equals(other);
  }

  hash(other: Pinned<FxHasher>): void {
    this.hash2(other);
  }

  hashOne(): u64 {
    "use inline";
    const state = fxBuildHasherBuildHasher();
    this.hash2(state);
    return state.finish();
  }

  hash2(state: Pinned<FxHasher>): void {
    state.writeUsize(this.file.length);
    state.write(this.file.bytes());
    u32Hash(this.writtenAt, state);
    state.writeUsize(this.foundBySearchThatGoesOnAbove.length);
    state.write(this.foundBySearchThatGoesOnAbove.bytes());
    state.writeU8(bitOf(this.isFoundInListedFoldersAlone));
  }
}

export function logStepsOfLoad(project: string): ((a: string) => void) | null {
  const steps = StepClock.new(Stage.Load);
  if (!steps.logs()) return null;
  return (step: string): void => {
    steps.end(`${project}${step}`);
  };
}

const ALL: Lasting<Bytes[]> = ALL_TABLE;

class OfFileLeftOutByPattern {
  static hashOne(self: FileLeftOutByPattern): u64 {
    "use inline";
    return self.hashOne();
  }

  static eq(self: FileLeftOutByPattern, other: FileLeftOutByPattern): boolean {
    "use inline";
    return self.eq(other);
  }
}

class OfFileTakenByType {
  static hashOne(self: FileTakenByType): u64 {
    "use inline";
    return self.hashOne();
  }

  static eq(self: FileTakenByType, other: FileTakenByType): boolean {
    "use inline";
    return self.eq(other);
  }
}

class OfResolveWhoseFoldersBringNothing {
  static hashOne(self: ResolveWhoseFoldersBringNothing): u64 {
    "use inline";
    return self.hashOne();
  }

  static eq(self: ResolveWhoseFoldersBringNothing, other: ResolveWhoseFoldersBringNothing): boolean {
    "use inline";
    return self.eq(other);
  }
}

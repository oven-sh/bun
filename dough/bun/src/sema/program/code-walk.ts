"use on demand";
"use among threads";
import { Buf, stripPrefix } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isSame } from "../../../rust/bytes.ts";
import { divCeil, parseUsize, saturatingSubU64, usizeOf } from "../../../rust/integers.ts";
import { either } from "../../../rust/lists.ts";
import { aimed, boxed } from "../../../rust/pointers.ts";
import { Records, roomyRecords } from "../../../rust/records.ts";
import { nanoseconds } from "../../../rust/system.ts";
import { Pooled, beginOnce, endOnce } from "../../../rust/threads.ts";
import { Vec, filled, isSameList, mappedList, pinned, roomy, vecCopied, vecOf } from "../../../rust/vec.ts";
import { Wide } from "../../../rust/wide.ts";
import { isUtf8 } from "../../../simd/utf8.ts";
import { addressOfElement, bitOf, catchUp, ch, latin1, letters, subarray, wrapU64 } from "dough";
import { DynCodeHostAsHost } from "../../ahead.ts";
import { Destination, printTo } from "../../bun-core/output.ts";
import { contains, immutableLastIndexOfChar, split } from "../../bun-core/string/immutable.ts";
import { u32AndU32AndU32AndBoolCmpOrd2, u32AndU32AndU32CmpOrd2, u32Cmp, vecExprFlagsDefault } from "../../common/answers.ts";
import { OfBuf, OfBytes4, OfU32 as ManualsOfU32 } from "../../common/manuals.ts";
import { type Cow, CowKind, cowDefault_739, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { VecDeque } from "../../model/alloc/collections/vec-deque.ts";
import { allocSliceCopy2 } from "../../model/alloc/mimalloc-arena.ts";
import { ASIDE, type Aside } from "../../model/bundler/aot/plugins.ts";
import type { DynAny } from "../../model/core/any.ts";
import type { Duration } from "../../model/core/time.ts";
import { threadPoolEachWhile } from "../../model/index.ts";
import { fxBuildHasherBuildHasher } from "../../model/rustc-hash.ts";
import { readByPlugin } from "../../model/sema/program/code-walk.ts";
import {
  HashMap,
  hashMapHashMapTranspileSettingsTranspileSettingsFxBuildHasherDefault_Default,
  hashMapHashMapU8sDeclaredSideEffectsFxBuildHasherDefault_Default,
  hashMapHashMapU8sEnclosingPackageFxBuildHasherDefault_Default,
} from "../../model/std/collections/hash/map.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import type { Instant } from "../../model/std/time.ts";
import { threadPoolMaxThreads } from "../../model/threading/thread-pool.ts";
import { type Interner, KNOWN_default, OfU32 as AtomOfU32, type SemaAtom, atomIsNone, atomIsSome } from "../atom.ts";
import type { BoundInInArena } from "../bind/index.ts";
import { AnalyzedAgainFrom, type FileAnalysis, FileInputs } from "../file-analysis.ts";
import { type StoredByMocks, StoredByMocksKind } from "../fold/inputs.ts";
import {
  type ImportedConstant,
  ImportedFileChanger,
  ImportedRequire,
  type ResolutionMode,
  StmtKindTag,
  TextOfDataFile,
  TextOfOtherFile,
  exportSpecIdFrom,
  importSpecIdFrom,
} from "../hir.ts";
import { type DataValue, DataValueKind, HostValueKind, getValueOfHostValue } from "../hir-from-data.ts";
import {
  type ExportedFileChanger,
  type ImportSiteKind,
  ImportSiteKindTag,
  ImportSpecifierKind,
  writeQuestionWhereFileLies,
} from "../import-sites.ts";
import { TextsOfFile, findTextsOfExports, writeFromOtherFolder, writeStartFromOtherFolder } from "../import-sites/changed-files.ts";
import {
  isModuleThatReachesModules,
  reachesModulesUnnamed as touchedExportsReachesModulesUnnamed,
  touchesExport,
} from "../import-sites/touched-exports.ts";
import { ModuleFormat } from "../module-format.ts";
import type { FileInInArena } from "../node.ts";
import {
  type FileId,
  LoadSteps,
  type Loaded,
  type Prefetch,
  WAITS_ACROSS_POOLS,
  loadStepsProcesses,
  loadStepsReads,
  notifyForWork,
  parallelLargestFirst,
  sliceIn_U8,
} from "../program.ts";
import { BarrelRequests, FileRequestsKind, ImportRequests, NOT_LOADED, type WaitingSite, eraseWaitingSites } from "./code-barrels.ts";
import {
  LoadInputs,
  analyzeCodeFileAgain,
  finishCodeFile,
  importMetaMain as codeFileImportMetaMain,
  isFinishedLater,
  loadCodeFile,
} from "./code-file.ts";
import { findAnswersSoFar } from "./code-finish.ts";
import { type CodeAnswer, CodeView, FileRole } from "./code-graph.ts";
import { type LoadedCode, candidatesOf, fileOf, fileOfCandidate } from "./code-imports.ts";
import { type CodeLoadContext, CodeTarget, LoadKey, OfLoadKey, type ParsedCodeFile } from "./code-load.ts";
import { CodeEntry } from "./code-order.ts";
import { NamesLookedUp, foldFilesThatImportConstantsAgain } from "./code-walk/imported-constants.ts";
import {
  LoadedBy,
  addBothModuleForms,
  findFileOfKindThatLoaderDecides,
  findFilesOfProgram,
  forgetFilesThatAnotherLoaderReads,
  leaveOutGuessesThatDecideFormats,
  letAllGuessesGo,
  loadedByIsImportAlone,
  programRulesOutGuesses,
} from "./code-walk/only-imported.ts";
import { type DynHost, basename, isSamePath, toPath } from "../resolve.ts";
import {
  type CodeFile,
  type ComputedCandidate,
  SiteResolutionKind,
  resolverFilesRequiredInPlaceOfOthers,
  resolverIsFoundWithSideEffects,
} from "../resolve/code.ts";
import {
  type CodeHost,
  CodeReadKind,
  type DeclaredSideEffects,
  DeclaredSideEffectsKind,
  EnclosingPackage,
  FinishedFile,
  ParsedFile,
} from "../resolve/code-host.ts";
import type { OfTranspileSettings, TranspileSettings } from "../resolve/code/config.ts";
import { resolverModuleTypeWhereImported } from "../resolve/code/search.ts";
import type { Session } from "../session.ts";
import { type ShardedMapOfBytes, sharedSortUnstable6, sharedSortUnstableByKey } from "../util.ts";
import type { Condition } from "../../threading/condition.ts";
import { GuardedBy, GuardedBy2 } from "../../threading/guarded.ts";

class WalkedCodeAsCodeView extends CodeView {
  constructor(readonly it: Pinned<WalkedCode>) {
    super();
  }

  atoms(): Pinned<Interner> {
    return this.it.atoms;
  }

  hir(a: u32): Pinned<FileInInArena> {
    return this.it.hir(a);
  }

  bound(a: u32): Pinned<BoundInInArena> {
    return this.it.bound(a);
  }

  analysis(a: u32): Pinned<FileAnalysis> {
    return this.it.analysis(a);
  }

  answers(a: u32): [Lasting<CodeAnswer[]>, Lasting<CodeAnswer[]>] | null {
    return this.it.answersFileId(a);
  }

  fileName(a: u32): Bytes {
    return this.it.fileName(a);
  }

  entryPoints(): Lasting<u32[]> {
    return this.it.codeViewEntryPoints();
  }

  compiledFiles(): Lasting<u32[]> {
    return this.it.codeViewCompiledFiles();
  }

  isOnlyAskedWhetherMoreIsNamed(): boolean {
    return this.it.holdsGuesses;
  }

  filesThatGuessesAloneBring(): Lasting<u32[]> {
    return this.it.filesThatGuessesAloneBring();
  }

  hostPayload(a: u32): DynAny | null {
    return this.it.hostPayload(a);
  }
}

const READ_BATCH_SIZE: usize = 16;

const MAX_READY_TEXTS: usize = 0x100;

const MAX_PLUGIN_READERS: usize = 64;

export class EntryUpdate implements Value {
  constructor(
    public key: LoadKey,
    public role: FileRole,
    readonly predictedTypeFiles: Inline<Pinned<Vec<[Bytes, boolean]>>>,
    public payload: DynAny | null,
    public settings: Pinned<TranspileSettings> | null,
    public package_: EnclosingPackage | null,
    public sideEffects: DeclaredSideEffects,
  ) {}

  moved(): EntryUpdate {
    return new EntryUpdate(
      this.key,
      this.role,
      this.predictedTypeFiles.moved(),
      this.payload,
      this.settings,
      this.package_,
      this.sideEffects,
    );
  }
}

export class WalkedFile implements Value {
  constructor(
    public target: CodeTarget,
    public parsed: Pinned<ParsedCodeFile> | null,
    readonly targets: Inline<Pinned<Vec<u32>>>,
    public storedByMocks: StoredByMocks,
    public loadedBy: LoadedBy,
    readonly importedRequires: Inline<Pinned<Vec<ImportedRequire>>>,
    readonly importedConstants: Inline<Pinned<Vec<ImportedConstant>>>,
    readonly textsOfDataFiles: Inline<Pinned<Vec<TextOfDataFile>>>,
    readonly importedFileChangers: Inline<Pinned<Vec<ImportedFileChanger>>>,
    readonly textsOfOtherFiles: Inline<Pinned<Vec<TextOfOtherFile>>>,
    readonly exportsThatOthersTouch: Inline<Pinned<Vec<SemaAtom>>>,
    public reachesModulesUnnamed: boolean | null,
    public foldingsWithConstants: u32,
    public version: u32,
    readonly depth: u32,
  ) {}

  codeTargets(this: Pinned<WalkedFile>): Lasting<CodeTarget[]> {
    "use inline";
    const parsed = this.parsed;
    if (parsed !== null) return parsed.code.targets.all();
    return [];
  }

  copyLoadInputs(this: Pinned<WalkedFile>): CopiedLoadInputs {
    "use inline";
    return new CopiedLoadInputs(
      this.storedByMocks,
      /* isOnlyImported */ loadedByIsImportAlone(this.loadedBy),
      this.importedRequires.clone(),
      this.importedConstants.clone(),
      this.textsOfDataFiles.clone(),
      this.importedFileChangers.clone(),
      this.textsOfOtherFiles.clone(),
      this.exportsThatOthersTouch.clone(),
    );
  }
}

class FileToRevisit implements Value {
  constructor(
    readonly index: u32,
    readonly loaded: Pinned<ParsedCodeFile>,
    readonly analyzedAgainFrom: AnalyzedAgainFrom | null,
  ) {}
}

class CopiedLoadInputs implements Value {
  constructor(
    readonly storedByMocks: StoredByMocks,
    readonly isOnlyImported: boolean,
    readonly importedRequires: Inline<Pinned<Vec<ImportedRequire>>>,
    readonly importedConstants: Inline<Pinned<Vec<ImportedConstant>>>,
    readonly textsOfDataFiles: Inline<Pinned<Vec<TextOfDataFile>>>,
    readonly importedFileChangers: Inline<Pinned<Vec<ImportedFileChanger>>>,
    readonly textsOfOtherFiles: Inline<Pinned<Vec<TextOfOtherFile>>>,
    readonly exportsThatOthersTouch: Inline<Pinned<Vec<SemaAtom>>>,
  ) {}

  asLoadInputs(this: Pinned<CopiedLoadInputs>): Pinned<LoadInputs> {
    "use inline";
    return new LoadInputs(
      this.storedByMocks,
      this.isOnlyImported,
      this.importedRequires.all(),
      this.importedConstants.all(),
      this.textsOfDataFiles.all(),
      this.importedFileChangers.all(),
      this.textsOfOtherFiles.all(),
      this.exportsThatOthersTouch.all(),
    );
  }
}

class PluginReadTimes implements Value {
  constructor(
    public queued: [Duration, Duration] | null,
    public underway: usize,
    public lastAnswer: Duration,
    public withoutFiles: Duration,
    public waited: Duration,
  ) {}

  moved(): PluginReadTimes {
    return new PluginReadTimes(this.queued, this.underway, this.lastAnswer, this.withoutFiles, this.waited);
  }

  become(this: Pinned<PluginReadTimes>, other: PluginReadTimes): void {
    this.queued = other.queued;
    this.underway = other.underway;
    this.lastAnswer = other.lastAnswer;
    this.withoutFiles = other.withoutFiles;
    this.waited = other.waited;
  }

  static default(): PluginReadTimes {
    return new PluginReadTimes(/* queued */ null, /* underway */ 0, /* lastAnswer */ 0n, /* withoutFiles */ 0n, /* waited */ 0n);
  }

  noteQueued(this: Pinned<PluginReadTimes>, now: Duration): void {
    if (this.underway === 0 && this.queued !== null)
      this.withoutFiles = wrapU64(this.withoutFiles + saturatingSubU64(now, this.lastAnswer));
    this.underway++;
    const queued = this.queued;
    const first = queued !== null ? queued[0] : now;
    this.queued = [first, now];
  }

  noteAnswered(this: Pinned<PluginReadTimes>, asked: Duration, now: Duration): void {
    "use inline";
    this.underway--;
    this.lastAnswer = now;
    this.waited = wrapU64(this.waited + saturatingSubU64(now, asked));
  }
}

class ImportersOfRequires implements Value {
  constructor(
    readonly scannedAgain: Pinned<Vec<u32>> | null,
    readonly byExporter: Pinned<HashMap<u32, Pinned<Vec<u32>>, typeof ManualsOfU32>> | null,
  ) {}

  static default(): ImportersOfRequires {
    return new ImportersOfRequires(null, null);
  }
}

export class WalkState implements Value {
  constructor(
    readonly files: Inline<Pinned<Vec<Pinned<WalkedFile>>>>,
    readonly indexOf: Inline<Pinned<HashMap<LoadKey, u32, typeof OfLoadKey>>>,
    readonly found: Inline<Pinned<Vec<u32>>>,
    readonly ownToRead: Inline<Pinned<VecDeque<u32>>>,
    readonly toRead: Inline<Pinned<VecDeque<u32>>>,
    readonly toReadByPlugin: Inline<Pinned<VecDeque<u32>>>,
    public pluginReaders: usize,
    public idlePluginReaders: usize,
    readonly pendingAssets: Inline<Pinned<Vec<u32>>>,
    public backgroundReadsDisabled: boolean,
    public earlyLoaders: usize,
    public asleep: usize,
    public hasPluginReader: boolean,
    public isDrained: boolean,
    public isFinished: boolean,
    readonly ready: Inline<Pinned<VecDeque<[u32, Cow<Bytes, Pinned<Buf>>]>>>,
    readonly deferred: Inline<Pinned<Vec<u32>>>,
    public inProgress: usize,
    readonly toRevisit: Inline<Pinned<Vec<FileToRevisit>>>,
    readonly barrels: Inline<Pinned<BarrelRequests>>,
    public hasExportedRequires: boolean,
    public importersOfRequires: ImportersOfRequires,
    public hasExportedFileChangers: boolean,
    readonly namesLookedUp: Inline<Pinned<NamesLookedUp>>,
    readonly unfinished: Inline<Pinned<Vec<u32>>>,
    readonly askersOfDataFiles: Inline<Pinned<Vec<u32>>>,
    readonly askersOfOtherFiles: Inline<Pinned<Vec<u32>>>,
    readonly askersOfOwnExports: Inline<Pinned<Vec<u32>>>,
    readonly askersForMainModule: Inline<Pinned<Vec<u32>>>,
    public filesReadByPlugins: usize,
    public timeLoading: Duration,
    public longestLoad: [Duration, Duration, usize],
    public timeAsleep: Duration,
    public lastRead: Duration,
    readonly pluginReads: Inline<Pinned<PluginReadTimes>>,
    readonly foundByTime: Inline<Pinned<Vec<u32>>>,
    public deepest: u32,
    public depthsReadByPlugins: [u32, u32] | null,
  ) {}

  moved(): WalkState {
    return new WalkState(
      this.files.moved(),
      this.indexOf.moved(),
      this.found.moved(),
      this.ownToRead.moved(),
      this.toRead.moved(),
      this.toReadByPlugin.moved(),
      this.pluginReaders,
      this.idlePluginReaders,
      this.pendingAssets.moved(),
      this.backgroundReadsDisabled,
      this.earlyLoaders,
      this.asleep,
      this.hasPluginReader,
      this.isDrained,
      this.isFinished,
      this.ready.moved(),
      this.deferred.moved(),
      this.inProgress,
      this.toRevisit.moved(),
      this.barrels.moved(),
      this.hasExportedRequires,
      this.importersOfRequires,
      this.hasExportedFileChangers,
      this.namesLookedUp.moved(),
      this.unfinished.moved(),
      this.askersOfDataFiles.moved(),
      this.askersOfOtherFiles.moved(),
      this.askersOfOwnExports.moved(),
      this.askersForMainModule.moved(),
      this.filesReadByPlugins,
      this.timeLoading,
      this.longestLoad,
      this.timeAsleep,
      this.lastRead,
      this.pluginReads.moved(),
      this.foundByTime.moved(),
      this.deepest,
      this.depthsReadByPlugins,
    );
  }

  become(this: Pinned<WalkState>, other: WalkState): void {
    this.files.become(other.files);
    this.indexOf.become(other.indexOf);
    this.found.become(other.found);
    this.ownToRead.become(other.ownToRead);
    this.toRead.become(other.toRead);
    this.toReadByPlugin.become(other.toReadByPlugin);
    this.pluginReaders = other.pluginReaders;
    this.idlePluginReaders = other.idlePluginReaders;
    this.pendingAssets.become(other.pendingAssets);
    this.backgroundReadsDisabled = other.backgroundReadsDisabled;
    this.earlyLoaders = other.earlyLoaders;
    this.asleep = other.asleep;
    this.hasPluginReader = other.hasPluginReader;
    this.isDrained = other.isDrained;
    this.isFinished = other.isFinished;
    this.ready.become(other.ready);
    this.deferred.become(other.deferred);
    this.inProgress = other.inProgress;
    this.toRevisit.become(other.toRevisit);
    this.barrels.become(other.barrels);
    this.hasExportedRequires = other.hasExportedRequires;
    this.importersOfRequires = other.importersOfRequires;
    this.hasExportedFileChangers = other.hasExportedFileChangers;
    this.namesLookedUp.become(other.namesLookedUp);
    this.unfinished.become(other.unfinished);
    this.askersOfDataFiles.become(other.askersOfDataFiles);
    this.askersOfOtherFiles.become(other.askersOfOtherFiles);
    this.askersOfOwnExports.become(other.askersOfOwnExports);
    this.askersForMainModule.become(other.askersForMainModule);
    this.filesReadByPlugins = other.filesReadByPlugins;
    this.timeLoading = other.timeLoading;
    this.longestLoad = other.longestLoad;
    this.timeAsleep = other.timeAsleep;
    this.lastRead = other.lastRead;
    this.pluginReads.become(other.pluginReads);
    this.foundByTime.become(other.foundByTime);
    this.deepest = other.deepest;
    this.depthsReadByPlugins = other.depthsReadByPlugins;
  }

  static default(): WalkState {
    return new WalkState(
      /* files */ new Vec<Pinned<WalkedFile>>(),
      /* indexOf */ HashMap.default2(OfLoadKey),
      /* found */ new Vec<u32>(),
      /* ownToRead */ VecDeque.default(),
      /* toRead */ VecDeque.default(),
      /* toReadByPlugin */ VecDeque.default(),
      /* pluginReaders */ 0,
      /* idlePluginReaders */ 0,
      /* pendingAssets */ new Vec<u32>(),
      /* backgroundReadsDisabled */ false,
      /* earlyLoaders */ 0,
      /* asleep */ 0,
      /* hasPluginReader */ false,
      /* isDrained */ false,
      /* isFinished */ false,
      /* ready */ VecDeque.default(),
      /* deferred */ new Vec<u32>(),
      /* inProgress */ 0,
      new Vec<FileToRevisit>(),
      /* barrels */ BarrelRequests.default(),
      /* hasExportedRequires */ false,
      ImportersOfRequires.default(),
      /* hasExportedFileChangers */ false,
      NamesLookedUp.default(),
      /* unfinished */ new Vec<u32>(),
      /* askersOfDataFiles */ new Vec<u32>(),
      /* askersOfOtherFiles */ new Vec<u32>(),
      /* askersOfOwnExports */ new Vec<u32>(),
      /* askersForMainModule */ new Vec<u32>(),
      /* filesReadByPlugins */ 0,
      /* timeLoading */ 0n,
      /* longestLoad */ [0n, 0n, 0],
      /* timeAsleep */ 0n,
      /* lastRead */ 0n,
      /* pluginReads */ PluginReadTimes.default(),
      /* foundByTime */ new Vec<u32>(),
      /* deepest */ 0,
      /* depthsReadByPlugins */ null,
    );
  }

  hasIdleThreads(this: Pinned<WalkState>): boolean {
    "use inline";
    const waiting =
      this.ownToRead.all.length -
      this.ownToRead.head +
      (this.toRead.all.length - this.toRead.head) +
      (this.ready.all.length - this.ready.head);
    return waiting <= this.asleep && this.inProgress > 0;
  }

  hasFilesToRead(this: Pinned<WalkState>): boolean {
    "use inline";
    return this.ownToRead.all.length !== this.ownToRead.head || this.toRead.all.length !== this.toRead.head;
  }

  takeFilesToRead(this: Pinned<WalkState>): Vec<u32> {
    const queue = this.ownToRead.all.length === this.ownToRead.head ? this.toRead : this.ownToRead;
    const count = Math.min(queue.all.length - queue.head, READ_BATCH_SIZE);
    let iterator = queue.drain([count, count]);
    const all = pinned(new Vec<u32>());
    for (;;) {
      const left = iterator.first;
      if (left.length > 0) iterator = iterator.withFirst(subarray(left, 1));
      if (left.length === 0) break;
      all.push(left[0]);
    }
    return all.moved();
  }
}

export class CodeWalk implements Value {
  constructor(
    readonly context: Pinned<CodeLoadContext>,
    readonly spawnBackgroundReaders: (a: Pinned<Vec<Pinned<Buf>>>) => void,
    readonly earlyPrefetch: Lasting<(Prefetch | null)[]>,
    readonly state: Inline<Pinned<GuardedBy<Pinned<WalkState>, WalkState>>>,
    readonly pathsWithoutLoader: ShardedMapOfBytes<true>,
    readonly hasChanged: Condition,
    readonly hasToRead: Condition,
    readonly hasToReadByPlugin: Condition,
    readonly mayLoadEarly: Condition,
    readonly began: Instant,
    readonly logsRounds: boolean,
  ) {}

  enqueue(this: Pinned<CodeWalk>, state: Pinned<WalkState>, target: CodeTarget, depth: u32): u32 {
    const context = this.context;
    const path = toPath(target.key.path, context.isCaseSensitive);
    const lookupKey = new LoadKey(cowDeref_U8s(path), target.key.loader);
    const equals = state.indexOf.lookUp(lookupKey);
    if (equals !== undefined) {
      const index = equals;
      state.files.room[index].target = state.files.room[index].target.withHostModule(
        state.files.room[index].target.hostModule ?? target.hostModule,
      );
      state.files.room[index].target = state.files.room[index].target.withHasLoaderAttribute(
        either(state.files.room[index].target.hasLoaderAttribute, target.hasLoaderAttribute),
      );
      return index;
    }
    const index = state.files.length;
    const mocksAnyFile = context.inputs.code.mocksAnyFile || state.namesLookedUp.mocksAnyFile;
    state.files.push(
      new WalkedFile(
        target,
        /* parsed */ null,
        /* targets */ new Vec<u32>(),
        mocksAnyFile ? { kind: StoredByMocksKind.EveryExport } : { kind: StoredByMocksKind.Nothing },
        LoadedBy.Require,
        new Vec<ImportedRequire>(),
        new Vec<ImportedConstant>(),
        /* textsOfDataFiles */ new Vec<TextOfDataFile>(),
        new Vec<ImportedFileChanger>(),
        /* textsOfOtherFiles */ new Vec<TextOfOtherFile>(),
        /* exportsThatOthersTouch */ new Vec<u32>(),
        /* reachesModulesUnnamed */ null,
        /* foldingsWithConstants */ 0,
        /* version */ 0,
        depth,
      ),
    );
    const now = this.nowIfLogged();
    if (now !== null) {
      const tenth = usizeOf(new Wide(now / 0xf4240n, 0n).udiv(new Wide(100n, 0n)).low);
      if (state.foundByTime.length <= tenth) state.foundByTime.resize(tenth + 1, 0);
      state.foundByTime.room[tenth] = (state.foundByTime.room[tenth] + 1) >>> 0;
      state.deepest = Math.max(state.deepest, depth);
    }
    const key = context.canonicalKey(target.key);
    state.indexOf.insert(key, index);
    if (key.loader === 0) this.pathsWithoutLoader.insert(key.path, true);
    if (!context.isTypesOnlyTarget(target.key)) state.found.push(index);
    return index;
  }

  addParsedFile(
    this: Pinned<CodeWalk>,
    state: Pinned<WalkState>,
    index: u32,
    parsed: Pinned<ParsedCodeFile>,
    isOnlyFinished: boolean,
  ): void {
    const requests = pinned(parsed.code.requests.moved());
    parsed.code.requests.become(ImportRequests.default());
    state.hasExportedRequires ||= parsed.code.exportedRequires.length !== 0;
    const analysis = parsed.code.analyzed.analysis;
    state.hasExportedFileChangers ||= analysis.exportedFileChangers.length !== 0;
    if (analysis.dataFileQueries.length !== 0) state.askersOfDataFiles.push(index);
    if (analysis.otherFileQueries.length !== 0 || analysis.ownPathQueries.length !== 0) state.askersOfOtherFiles.push(index);
    if (analysis.ownExportQueries.length !== 0) state.askersOfOwnExports.push(index);
    if (analysis.asksForMainModule) state.askersForMainModule.push(index);
    if (!isOnlyFinished) {
      state.namesLookedUp.noteParsedFile(index, parsed);
      if (isFinishedLater(parsed.code.analyzed.analysis)) state.unfinished.push(index);
    }
    const file = state.files.room[index];
    file.targets.become(vecOf(filled(parsed.code.targets.length, NOT_LOADED)));
    file.parsed = parsed;
    file.version = (file.version + 1) >>> 0;
    if (this.context.host.followsImportsOnRequest()) {
      this.followDeclarationFiles(state, index);
      return;
    }
    const barrels = pinned(state.barrels.moved());
    state.barrels.become(BarrelRequests.default());
    barrels.addParsedFile(index, requests, (file, target) => {
      const codeTarget = state.files.room[file].codeTargets()[target];
      const depth = (state.files.room[file].depth + 1) >>> 0;
      const loaded = this.enqueue(state, codeTarget, depth);
      state.files.room[file].targets.room[target] = loaded;
      return loaded;
    });
    state.barrels.become(barrels);
  }

  follow(this: Pinned<CodeWalk>, state: Pinned<WalkState>, file: u32, target: usize): void {
    if (state.files.room[file].targets.room[target] === NOT_LOADED) {
      const codeTarget = state.files.room[file].codeTargets()[target];
      const depth = (state.files.room[file].depth + 1) >>> 0;
      const next = this.enqueue(state, codeTarget, depth);
      state.files.room[file].targets.room[target] = next;
    }
  }

  followDeclarationFiles(this: Pinned<CodeWalk>, state: Pinned<WalkState>, file: u32): void {
    const end = state.files.room[file].targets.length;
    for (let target = 0; target < end; target++) {
      const key = state.files.room[file].codeTargets()[target].key;
      if (this.context.isTypesOnlyTarget(key)) this.follow(state, file, target);
    }
  }

  followChosenImports(this: Pinned<CodeWalk>, state: Pinned<WalkState>): boolean {
    const context = this.context;
    if (!context.host.followsImportsOnRequest()) return false;
    const all = state.files.all();
    const count = all.length;
    const indexes = pinned(new Vec<u32>());
    const files = pinned(new Vec<ParsedFile>());
    for (let item = 0; item < count; item++) {
      const f = ([index, file]: [u32, Pinned<WalkedFile>]): [u32, Pinned<WalkedFile>, Pinned<ParsedCodeFile>] | null => {
        const parsed = file.parsed;
        if (parsed === null) return null;
        return [index, file, parsed];
      };
      const walkedFile = f([item, all[item]]);
      if (walkedFile === null) continue;
      const [, file, parsed] = walkedFile;
      const file2: ParsedFile = new ParsedFile(
        new FinishedFile(
          file.target.key.path,
          parsed.parse.hir,
          parsed.parse.bound,
          parsed.code.analyzed.analysis,
          context.atoms,
          parsed.code.resolutions.all(),
        ),
        parsed.payload,
        file.version,
      );
      indexes.push(walkedFile[0]);
      files.push(file2);
    }
    const chosen = context.host.chooseImportsToFollow(files.all());
    const bufs = chosen.all();
    for (const [position, path] of bufs) {
      const file = indexes.room[position];
      const end = state.files.room[file].targets.length;
      for (let target = 0; target < end; target++) {
        const key = state.files.room[file].codeTargets()[target].key;
        if (isSamePath(key.path, path.bytes(), context.isCaseSensitive)) this.follow(state, file, target);
      }
    }
    return state.found.length !== 0;
  }

  beginAtFoundEntryPoints(this: Pinned<CodeWalk>, state: Pinned<WalkState>): boolean {
    const context = this.context;
    const find = context.inputs.findsEntryPoints;
    if (find === null) return false;
    const found = find(new WalkedCodeAsCodeView(WalkedCode.new(context, state, false)));
    const all = found.dropped.all();
    const dropped = pinned(new Vec<CodeTarget>());
    for (const item of all) {
      const dropFoundEntryPoint = context.dropFoundEntryPoint(item.bytes());
      if (dropFoundEntryPoint === null) continue;
      dropped.push(dropFoundEntryPoint);
    }
    for (const entryPoint of dropped.all()) {
      const k = context.canonicalKey(entryPoint.key);
      const index = state.indexOf.rows.values.room[state.indexOf.find(k)!];
      dropParsedFile(state, index);
    }
    const bufs = found.namedBy.all();
    const set = pinned(HashSet.default2<Bytes, typeof OfBytes4>(OfBytes4));
    for (const value of bufs) {
      const load = value[1];
      if (!!(load !== null && load.mayBeLeftOut)) continue;
      const path = value[0];
      set.insert(path.bytes());
    }
    const foundBufs = found.namedBy.all();
    const set2 = pinned(HashSet.default2<Bytes, typeof OfBytes4>(OfBytes4));
    for (const foundBuf of foundBufs) set2.insert(foundBuf[0].bytes());
    const added = pinned(new Vec<CodeTarget>());
    for (const path of found.paths.all()) {
      const path2 = path.bytes();
      let isSame2 = set2.has(path2);
      if (isSame2) {
        isSame2 = !set.has(path2);
      }
      if (isSame2) {
        context.holdBackGuess(path.bytes());
      } else {
        const addEntryPoint = context.addEntryPoint(path.bytes());
        if (addEntryPoint !== null) added.push(addEntryPoint);
      }
    }
    for (const item of found.namedBy.all()) {
      const path = item[0].bytes();
      if (!set.has(path)) continue;
      const path2 = item[0].bytes();
      const bringBackEntryPoint = context.bringBackEntryPoint(path2);
      if (bringBackEntryPoint === null) continue;
      added.push(bringBackEntryPoint);
    }
    let hasLearned: boolean = false;
    const bufs2 = found.namedBy.all();
    for (const [path, load] of bufs2) {
      const more = context.noteLoadThatNames(path.bytes(), load);
      hasLearned ||= more;
    }
    return this.beginAt(state, added) || hasLearned || dropped.length !== 0;
  }

  letGuessesIn(this: Pinned<CodeWalk>, state: Pinned<WalkState>): boolean {
    const context = this.context;
    if (!context.holdsBackGuesses()) return false;
    const file = findFileOfKindThatLoaderDecides(context, state);
    if (file !== null) {
      context.letNoGuessIn(file.bytes());
      return false;
    }
    if (programRulesOutGuesses(context, state)) {
      context.letNoGuessIn(null);
      return false;
    }
    const heldBack = pinned(context.takeGuessesHeldBack());
    const all = heldBack.all();
    const vec = pinned(new Vec<CodeTarget>());
    for (const item of all) {
      const addEntryPoint = context.addEntryPoint(item.bytes());
      if (addEntryPoint === null) continue;
      vec.push(addEntryPoint);
    }
    return this.beginAt(state, vec);
  }

  letGuessesGoThatComeInPart(this: Pinned<CodeWalk>, state: Pinned<WalkState>): boolean {
    const context = this.context;
    const find = context.inputs.findsEntryPoints;
    if (find === null) return false;
    const entryPoints = pinned(context.entryPoints());
    const all = entryPoints.all();
    return (
      all.some(x => context.isMereGuess(x.key)) &&
      (programRulesOutGuesses(context, state) || find(new WalkedCodeAsCodeView(WalkedCode.new(context, state, true))).isMoreNamed) &&
      letAllGuessesGo(context, state, null)
    );
  }

  beginAt(this: Pinned<CodeWalk>, state: Pinned<WalkState>, added: Pinned<Vec<CodeTarget>>): boolean {
    const context = this.context;
    for (const entryPoint of added.all()) this.enqueue(state, entryPoint, 0);
    if (added.length === 0) return false;
    const wasAlone = context.entryPointCount() - added.length <= 1;
    const mayAnswerOtherwise = wasAlone ? pinned(context.entryPoints()) : added;
    for (const entryPoint of mayAnswerOtherwise.all()) {
      const k = context.canonicalKey(entryPoint.key);
      const index = state.indexOf.rows.values.room[state.indexOf.find(k)!];
      const parsed = state.files.room[index].parsed;
      const foldedWith = parsed !== null ? parsed.code.analyzed.importMetaMain : undefined;
      const isMain = codeFileImportMetaMain(context, entryPoint.key);
      if (foldedWith !== undefined && foldedWith !== isMain) setImportMetaMain(state, index, isMain);
    }
    return true;
  }

  queueFoundFiles(
    this: Pinned<CodeWalk>,
    state: Pinned<GuardedBy<Pinned<WalkState>, WalkState>>,
    startPluginReader: () => boolean,
  ): [Pinned<GuardedBy<Pinned<WalkState>, WalkState>>, usize] {
    let stateLives = true;
    try {
      if (state.unsynchronizedValue.found.length === 0) {
        stateLives = false;
        return [state, 0];
      }
      let queued: usize = 0;
      const found = pinned(state.unsynchronizedValue.found.taken());
      const paths = mappedList<u32, Bytes>(found.all(), item => state.unsynchronizedValue.files.room[item].target.key.path);
      stateLives = false;
      state.drop();
      const host = this.context.host;
      const byPlugin = mappedList<Bytes, boolean>(paths.all(), item => host.isReadByPlugin(item));
      const state2 = this.state.lock();
      let state2Lives = true;
      try {
        const all = found.all();
        const bytess = paths.all();
        const count = Math.min(all.length, bytess.length);
        const byPluginAll = byPlugin.all();
        const count2 = Math.min(count, byPluginAll.length);
        for (let i = 0; i < count2; i++) {
          const index = all[i];
          const path = bytess[i];
          const isReadByPlugin = byPluginAll[i];
          if (!isReadByPlugin) {
            if (contains(path, letters("/node_modules/"))) state2.unsynchronizedValue.toRead.all.push(index);
            else state2.unsynchronizedValue.ownToRead.all.push(index);
            queued++;
            continue;
          }
          state2.unsynchronizedValue.filesReadByPlugins++;
          const loader = state2.unsynchronizedValue.files.room[index].target.key.loader;
          if (!state2.unsynchronizedValue.backgroundReadsDisabled && host.canReadInBackground(path, loader)) {
            state2.unsynchronizedValue.pendingAssets.push(index);
            continue;
          }
          state2.unsynchronizedValue.toReadByPlugin.all.push(index);
          const now = this.nowIfLogged();
          if (now !== null) {
            state2.unsynchronizedValue.pluginReads.noteQueued(now);
            const depth = state2.unsynchronizedValue.files.room[index].depth;
            const [first, deepest]: [u32, u32] = state2.unsynchronizedValue.depthsReadByPlugins ?? [depth, depth];
            state2.unsynchronizedValue.depthsReadByPlugins = [first, Math.max(deepest, depth)];
          }
          const needsReader =
            state2.unsynchronizedValue.toReadByPlugin.all.length - state2.unsynchronizedValue.toReadByPlugin.head >
              state2.unsynchronizedValue.idlePluginReaders && state2.unsynchronizedValue.pluginReaders < MAX_PLUGIN_READERS;
          if (needsReader && startPluginReader()) state2.unsynchronizedValue.pluginReaders++;
          else if (state2.unsynchronizedValue.pluginReaders === 0) this.hasToRead.notifyOne();
          else this.hasToReadByPlugin.notifyOne();
        }
        state2Lives = false;
        return [state2, queued];
      } finally {
        if (state2Lives) state2.drop();
      }
    } finally {
      if (stateLives) state.drop();
    }
  }

  run(this: Pinned<CodeWalk>, meanwhile: () => void): void {
    const made = this.state.lock();
    let holds: boolean;
    try {
      holds = made.unsynchronizedValue.found.length === 0;
    } finally {
      made.drop();
    }
    if (holds) return;
    const host = this.context.host;
    const threads = host.threads();
    const scope = boxed<Pinned<Vec<(a: Pooled) => void>> | null>(null).value;
    const startPluginReader = (): boolean => {
      const task = (given: Aside): void => {
        readByPlugin(this);
      };
      const localkey = ASIDE();
      localkey.value.push(task);
      const started: true | null = null as true | null;
      return started !== null;
    };
    const startEarlyLoader2 = (): void => {
      startEarlyLoader(scope, this);
    };
    const start = new ThreadStarters(startPluginReader, startEarlyLoader2);
    this.queueFoundFiles(this.state.lock(), start.pluginReader)[0].drop();
    const meanwhile2 = (): void => {
      meanwhile();
      using made = this.state.lock();
      this.allowEarlyLoad(made.unsynchronizedValue, start.earlyLoader);
    };
    const io = host.ioPool();
    if (io !== null) {
      using alone = WAITS_ACROSS_POOLS.lock();
      threadPoolEachWhile(
        true,
        (given, given2, given3) => {
          this.work(LoadSteps.Read, start);
        },
        vecOf<true>(filled<true>(threadPoolMaxThreads(), true)).all(),
        () => {
          const work = (given: usize): void => {
            this.work(LoadSteps.Process, start);
          };
          host.parallelWhile(threads, work, meanwhile2);
          while (this.startsNextRound(start.pluginReader)) host.parallel(threads, work);
        },
      );
    } else {
      const work = (given: usize): void => {
        this.work(LoadSteps.ReadAndProcess, start);
      };
      host.parallelWhile(threads, work, meanwhile2);
      while (this.startsNextRound(start.pluginReader)) host.parallel(threads, work);
    }
  }

  startsNextRound(this: Pinned<CodeWalk>, startPluginReader: () => boolean): boolean {
    const context = this.context;
    let state = this.state.lock();
    let stateLives = true;
    try {
      state.unsynchronizedValue.importersOfRequires = ImportersOfRequires.default();
      for (;;) {
        const hasFolded = foldFilesThatImportConstantsAgain(context, state.unsynchronizedValue);
        const hasLearned = !hasFolded && scanImportersOfRequiresAgain(context, state.unsynchronizedValue);
        const goesOn =
          hasFolded ||
          hasLearned ||
          scanAskersOfDataFilesAgain(context.atoms, state.unsynchronizedValue) ||
          scanImportersOfFileChangersAgain(context, state.unsynchronizedValue) ||
          scanAskersOfOtherFilesAgain(context, state.unsynchronizedValue) ||
          scanFilesWhoseExportsOthersTouchAgain(context.atoms, state.unsynchronizedValue) ||
          leaveOutGuessesThatDecideFormats(context, state.unsynchronizedValue) ||
          forgetFilesThatAnotherLoaderReads(context, state.unsynchronizedValue) ||
          finishFiles(state.unsynchronizedValue) ||
          addBothModuleForms(context, state.unsynchronizedValue) ||
          this.followChosenImports(state.unsynchronizedValue) ||
          this.beginAtFoundEntryPoints(state.unsynchronizedValue) ||
          forgetFilesFoldedWithMainModule(context, state.unsynchronizedValue) ||
          this.letGuessesIn(state.unsynchronizedValue) ||
          this.letGuessesGoThatComeInPart(state.unsynchronizedValue);
        if (goesOn && !hasLearned) state.unsynchronizedValue.importersOfRequires = ImportersOfRequires.default();
        this.logRound(state.unsynchronizedValue);
        if (!goesOn) {
          state.unsynchronizedValue.isFinished = true;
          this.hasToRead.notifyAll();
          this.hasToReadByPlugin.notifyAll();
          this.mayLoadEarly.notifyAll();
          const to = this.earlyPrefetch;
          const isSet = to[0] !== null;
          catchUp();
          if (isSet) {
            const prefetch = to[0]!;
            prefetch.pause();
          }
          return false;
        }
        this.revisitFiles(state.unsynchronizedValue);
        if (state.unsynchronizedValue.found.length === 0) continue;
        state.unsynchronizedValue.inProgress++;
        stateLives = false;
        const lhs = this.queueFoundFiles(state, startPluginReader)[0];
        if (stateLives) state.drop();
        state = lhs;
        stateLives = true;
        state.unsynchronizedValue.inProgress--;
        state.unsynchronizedValue.isDrained = false;
        this.hasToRead.notifyAll();
        return true;
      }
    } finally {
      if (stateLives) state.drop();
    }
  }

  nowIfLogged(this: Pinned<CodeWalk>): Duration | null {
    "use inline";
    return this.logsRounds ? saturatingSubU64(nanoseconds(true), this.began) : null;
  }

  notePluginAnswer(this: Pinned<CodeWalk>, state: Pinned<WalkState>, asked: Duration | null): void {
    "use inline";
    if (asked !== null) {
      const now = saturatingSubU64(nanoseconds(true), this.began);
      state.pluginReads.noteAnswered(asked, now);
    }
  }

  logRound(this: Pinned<CodeWalk>, state: Pinned<WalkState>): void {
    if (!this.logsRounds) return;
    const all = state.found.all();
    let count = 0;
    for (const item of all) {
      if (state.files.room[item].version <= 0) continue;
      count++;
    }
    const [took, began, bytes] = state.longestLoad;
    const pluginReads = state.pluginReads;
    const [firstQueued, lastQueued] = pluginReads.queued ?? [0n, 0n];
    const [firstByPlugin, deepestByPlugin]: [u32, u32] = state.depthsReadByPlugins ?? [0, 0];
    const foundByTime = mappedList<u32, string>(state.foundByTime.all(), item => String(item));
    const wide = new Wide(saturatingSubU64(nanoseconds(true), this.began) / 0xf4240n, 0n);
    const x = state.files.length;
    const from = AnalyzedAgainFrom.Folding as AnalyzedAgainFrom | null;
    const fileToRevisits = state.toRevisit.all();
    let count2 = 0;
    for (const fileToRevisit of fileToRevisits) {
      if (fileToRevisit.analyzedAgainFrom !== from) continue;
      count2++;
    }
    const fromImportScan = AnalyzedAgainFrom.ImportScan as AnalyzedAgainFrom | null;
    const stateFileToRevisits = state.toRevisit.all();
    let count3 = 0;
    for (const stateFileToRevisit of stateFileToRevisits) {
      if (stateFileToRevisit.analyzedAgainFrom !== fromImportScan) continue;
      count3++;
    }
    const fromAnalyzedAgainFrom: AnalyzedAgainFrom | null = null as AnalyzedAgainFrom | null;
    const fileToRevisits2 = state.toRevisit.all();
    let count4 = 0;
    for (const item of fileToRevisits2) {
      if (item.analyzedAgainFrom !== fromAnalyzedAgainFrom) continue;
      count4++;
    }
    printTo(
      Destination.Stderr,
      `AOT round of Load | at ${wide.text()} ms | ${x} files, ${state.filesReadByPlugins} of them read by plugins | ${count2} folded again | ${count3} scanned again | ${count4} looked at by the host | ${count} loaded again | ${state.found.length - count} new | threads spent ${new Wide(state.timeLoading / 0xf4240n, 0n).text()} ms loading files | the longest load ${new Wide(took / 0xf4240n, 0n).text()} ms, begun at ${new Wide(began / 0xf4240n, 0n).text()} ms with a file of ${0 + Math.trunc(bytes / 0x400)} KB | threads slept ${new Wide(state.timeAsleep / 0xf4240n, 0n).text()} ms for want of a file | the last file they read came at ${new Wide(state.lastRead / 0xf4240n, 0n).text()} ms, the last from a plugin at ${new Wide(pluginReads.lastAnswer / 0xf4240n, 0n).text()} ms | plugins were given their first file at ${new Wide(firstQueued / 0xf4240n, 0n).text()} ms, their last at ${new Wide(lastQueued / 0xf4240n, 0n).text()} ms, and had none for ${new Wide(pluginReads.withoutFiles / 0xf4240n, 0n).text()} ms in between | threads waited ${new Wide(pluginReads.waited / 0xf4240n, 0n).text()} ms for plugins | the deepest file was found behind ${state.deepest} others, the first that a plugin reads behind ${firstByPlugin}, the deepest of those behind ${deepestByPlugin} | files found in each tenth of a second: ${foundByTime.all().join(" ")}\n`,
    );
  }

  revisitFiles(this: Pinned<CodeWalk>, state: Pinned<WalkState>): void {
    if (state.toRevisit.length === 0) return;
    const context = this.context;
    const files = pinned(state.toRevisit.taken());
    sharedSortUnstableByKey(files.all(), file => file.index, u32Cmp);
    const sizes = mappedList<FileToRevisit, usize>(files.all(), item => item.loaded.parse.hir.exprs.length);
    const fileToRevisits = files.all();
    const tasks = pinned(new Vec<Pinned<GuardedBy2<Pinned<Task> | null>>>());
    tasks.reserve(fileToRevisits.length);
    for (const fileToRevisit of fileToRevisits) {
      const walked = state.files.room[fileToRevisit.index];
      const analyzedAgainFrom = fileToRevisit.analyzedAgainFrom;
      tasks.push(
        GuardedBy2.new<Pinned<Task> | null>(
          new Task(fileToRevisit, walked.target, analyzedAgainFrom !== null ? walked.copyLoadInputs() : null),
        ),
      );
    }
    const guardedBys = tasks.all();
    const outcomes = pinned(new Vec<Pinned<GuardedBy2<[u32, boolean, Outcome] | null>>>());
    outcomes.reserve(guardedBys.length);
    for (const guardedBy of guardedBys) outcomes.push(GuardedBy2.new<[u32, boolean, Outcome] | null>(null));
    parallelLargestFirst(new DynCodeHostAsHost(context.host), sizes.all(), at => {
      const made = tasks.room[at].lock();
      let task: Pinned<Task>;
      try {
        const old = made.unsynchronizedValue;
        made.unsynchronizedValue = null;
        task = old!;
      } finally {
        made.drop();
      }
      const file = task.file;
      const { index, loaded, analyzedAgainFrom } = file;
      const inputs = task.inputs;
      let outcome: Outcome;
      if (!(analyzedAgainFrom !== null && inputs !== null)) {
        if (finishCodeFile(context, task.target, loaded)) outcome = { kind: OutcomeKind.Changed, value: loaded };
        else outcome = { kind: OutcomeKind.Unchanged, value: loaded };
      } else {
        const analyzed = analyzeCodeFileAgain(context, task.target, loaded, inputs.asLoadInputs(), analyzedAgainFrom);
        if (analyzed !== null) outcome = { kind: OutcomeKind.Changed, value: analyzed };
        else outcome = { kind: OutcomeKind.MustBeLoadedAgain };
      }
      const next = analyzedAgainFrom === null;
      using outcomesMade = outcomes.room[at].lock();
      outcomesMade.unsynchronizedValue = [index, next, outcome];
    });
    const outcomesGuardedBys = outcomes.all();
    const changed = pinned(new Vec<[u32, boolean, Pinned<ParsedCodeFile>]>());
    for (const outcomesGuardedBy of outcomesGuardedBys) {
      const outcomesGuardedByOutcome = outcomesGuardedBy.unsynchronizedValue;
      outcomesGuardedBy.unsynchronizedValue = null;
      const [index, isOnlyFinished, outcome] = outcomesGuardedByOutcome!;
      switch (outcome.kind) {
        case OutcomeKind.Unchanged: {
          const parsed = outcome.value;
          state.files.room[index].parsed = parsed;
          break;
        }
        case OutcomeKind.Changed: {
          const parsed = outcome.value;
          if (isOnlyFinished) forgetTargets(state, index);
          changed.push([index, isOnlyFinished, parsed]);
          break;
        }
        case OutcomeKind.MustBeLoadedAgain:
          state.found.push(index);
          break;
      }
    }
    const parsedCodeFiles = changed.all();
    for (const [index, isOnlyFinished, parsed] of parsedCodeFiles) this.addParsedFile(state, index, parsed, isOnlyFinished);
  }

  allowEarlyLoad(this: Pinned<CodeWalk>, state: Pinned<WalkState>, start: () => void): void {
    const to = this.earlyPrefetch;
    const isSet = to[0] !== null;
    catchUp();
    if (!isSet) return;
    const prefetch = to[0]!;
    if (!state.hasIdleThreads()) return;
    if (state.earlyLoaders === 0 && !prefetch.hasWorkForMoreThan(FEWEST_RUNS_OF_FILES)) return;
    if (state.earlyLoaders === 0) {
      state.earlyLoaders = 1;
      start();
      return;
    }
    this.mayLoadEarly.notifyOne();
  }

  work(this: Pinned<CodeWalk>, steps: LoadSteps, start: ThreadStarters): void {
    const reads = loadStepsReads(steps);
    const processes = loadStepsProcesses(steps);
    const context = this.context;
    let arena: true | null = null;
    let state = this.state.lock();
    let stateLives = true;
    try {
      for (;;) {
        const canReadByPlugin = reads && state.unsynchronizedValue.pluginReaders === 0 && !state.unsynchronizedValue.hasPluginReader;
        if (canReadByPlugin) {
          const index = state.unsynchronizedValue.toReadByPlugin.popFront();
          if (index !== null) {
            state.unsynchronizedValue.hasPluginReader = true;
            state.unsynchronizedValue.inProgress++;
            if (state.unsynchronizedValue.hasFilesToRead()) this.hasChanged.notifyOne();
            stateLives = false;
            state.drop();
            const asked = this.nowIfLogged();
            this.read(vecOf([index]));
            const next = this.state.lock();
            if (stateLives) state.drop();
            state = next;
            stateLives = true;
            this.notePluginAnswer(state.unsynchronizedValue, asked);
            state.unsynchronizedValue.hasPluginReader = false;
            this.hasToRead.notifyOne();
            continue;
          }
        }
        if (
          reads &&
          state.unsynchronizedValue.hasFilesToRead() &&
          state.unsynchronizedValue.ready.all.length - state.unsynchronizedValue.ready.head <= MAX_READY_TEXTS
        ) {
          const batch = pinned(state.unsynchronizedValue.takeFilesToRead());
          state.unsynchronizedValue.inProgress += batch.length;
          stateLives = false;
          state.drop();
          this.read(batch);
          const next = this.state.lock();
          if (stateLives) state.drop();
          state = next;
          stateLives = true;
          const now = this.nowIfLogged();
          if (now !== null) state.unsynchronizedValue.lastRead = now;
        } else {
          done3: {
            if (processes) {
              const popFrontVec = state.unsynchronizedValue.ready.popFrontVec();
              if (popFrontVec !== null) {
                const [index, text] = popFrontVec;
                if (state.unsynchronizedValue.ready.all.length - state.unsynchronizedValue.ready.head === MAX_READY_TEXTS)
                  this.hasToRead.notifyAll();
                const file = state.unsynchronizedValue.files.room[index];
                const inputs = pinned(file.copyLoadInputs());
                const target = file.target;
                stateLives = false;
                state.drop();
                if (arena === null) {
                  arena = true;
                }
                const inputs2 = inputs.asLoadInputs();
                const began = saturatingSubU64(nanoseconds(true), this.began);
                const bytes = cowDeref_U8s(text).length;
                const parsed = pinned(loadCodeFile(context, target, text, inputs2));
                const took = wrapU64(saturatingSubU64(nanoseconds(true), this.began) - began);
                const next = this.state.lock();
                if (stateLives) state.drop();
                state = next;
                stateLives = true;
                state.unsynchronizedValue.timeLoading = wrapU64(state.unsynchronizedValue.timeLoading + took);
                if (took > state.unsynchronizedValue.longestLoad[0]) state.unsynchronizedValue.longestLoad = [took, began, bytes];
                this.addParsedFile(state.unsynchronizedValue, index, parsed, false);
                stateLives = false;
                const [lhs, lhs2]: [Pinned<GuardedBy<Pinned<WalkState>, WalkState>>, usize] = this.queueFoundFiles(
                  state,
                  start.pluginReader,
                );
                if (stateLives) state.drop();
                state = lhs;
                stateLives = true;
                state.unsynchronizedValue.inProgress--;
                if (state.unsynchronizedValue.hasFilesToRead() || state.unsynchronizedValue.inProgress === 0) this.hasToRead.notifyAll();
                if (state.unsynchronizedValue.inProgress === 0) {
                  this.hasChanged.notifyAll();
                } else if (reads) {
                  const forOthers = Math.max(divCeil(lhs2, READ_BATCH_SIZE) - 1, 0);
                  notifyForWork(this.hasChanged, forOthers, context.host.threads());
                }
                break done3;
              }
            }
            if (
              state.unsynchronizedValue.inProgress === 0 &&
              !state.unsynchronizedValue.hasFilesToRead() &&
              state.unsynchronizedValue.toReadByPlugin.all.length === state.unsynchronizedValue.toReadByPlugin.head
            ) {
              if (state.unsynchronizedValue.pendingAssets.length !== 0) {
                const pendingAssets = pinned(state.unsynchronizedValue.pendingAssets.taken());
                const hasDeferredReads = state.unsynchronizedValue.deferred.length !== 0;
                state.unsynchronizedValue.inProgress += pendingAssets.length;
                stateLives = false;
                state.drop();
                this.finishWithoutAssets(pendingAssets, hasDeferredReads, start.pluginReader);
                const next = this.state.lock();
                if (stateLives) state.drop();
                state = next;
                stateLives = true;
                continue;
              }
              if (state.unsynchronizedValue.deferred.length !== 0) {
                const deferred = pinned(state.unsynchronizedValue.deferred.taken());
                state.unsynchronizedValue.inProgress += deferred.length;
                stateLives = false;
                state.drop();
                this.readDeferred(deferred);
                const next = this.state.lock();
                if (stateLives) state.drop();
                state = next;
                stateLives = true;
                continue;
              }
              const old = state.unsynchronizedValue.isDrained;
              state.unsynchronizedValue.isDrained = true;
              if (!old) this.hasChanged.notifyAll();
              if (processes || state.unsynchronizedValue.isFinished) return;
              this.hasToRead.waitGuarded(state);
            } else {
              state.unsynchronizedValue.asleep++;
              this.allowEarlyLoad(state.unsynchronizedValue, start.earlyLoader);
              const since = this.nowIfLogged();
              if (processes) this.hasChanged.waitGuarded(state);
              else this.hasToRead.waitGuarded(state);
              if (since !== null) {
                const more = wrapU64(saturatingSubU64(nanoseconds(true), this.began) - since);
                state.unsynchronizedValue.timeAsleep = wrapU64(state.unsynchronizedValue.timeAsleep + more);
              }
              state.unsynchronizedValue.asleep--;
            }
          }
        }
      }
    } finally {
      if (stateLives) state.drop();
    }
  }

  finishWithoutAssets(
    this: Pinned<CodeWalk>,
    pendingAssets: Pinned<Vec<u32>>,
    hasDeferredReads: boolean,
    startPluginReader: () => boolean,
  ): void {
    const paths = pinned(this.pathsOf(pendingAssets.all()));
    const readsInBackground = !hasDeferredReads && this.context.host.startBackgroundReads(paths.all());
    if (readsInBackground && !this.context.host.readsInBackgroundAfterLoad()) {
      this.spawnBackgroundReaders(mappedList<Bytes, Pinned<Buf>>(paths.all(), item => Buf.of(item)));
    }
    let state = this.state.lock();
    let stateLives = true;
    try {
      if (readsInBackground) {
        const empty: Cow<Bytes, Pinned<Buf>> = { kind: CowKind.Borrowed, value: NOTHING } as Cow<Bytes, Pinned<Buf>>;
        const ready = state.unsynchronizedValue.ready;
        for (const pendingAsset of pendingAssets.all()) {
          const cow: Cow<Bytes, Pinned<Buf>> = empty.kind === CowKind.Borrowed
            ? { kind: CowKind.Borrowed, value: empty.value }
            : { kind: CowKind.Owned, value: pinned(Buf.of(empty.value.bytes())) };
          ready.all.push([pendingAsset, cow]);
        }
      } else {
        state.unsynchronizedValue.backgroundReadsDisabled = true;
        const count = pendingAssets.length;
        state.unsynchronizedValue.found.add(pendingAssets.all());
        stateLives = false;
        const lhs = this.queueFoundFiles(state, startPluginReader)[0];
        if (stateLives) state.drop();
        state = lhs;
        stateLives = true;
        state.unsynchronizedValue.inProgress -= count;
        this.hasToRead.notifyAll();
      }
      this.hasChanged.notifyAll();
      return;
    } finally {
      if (stateLives) state.drop();
    }
  }

  read(this: Pinned<CodeWalk>, batch: Pinned<Vec<u32>>): void {
    const paths = pinned(this.pathsOf(batch.all()));
    const all = batch.all();
    const bytess = paths.all();
    const count = Math.min(all.length, bytess.length);
    for (let i = 0; i < count; i++) {
      const index = all[i];
      const path = bytess[i];
      this.readOne(index, path);
    }
  }

  readOne(this: Pinned<CodeWalk>, index: u32, path: Bytes): void {
    const code = this.context.host.readCode(path);
    if (code.kind === CodeReadKind.Text) {
      const text = code.value;
      {
        using made = this.state.lock();
        made.unsynchronizedValue.ready.all.push([index, text]);
      }
      this.hasChanged.notifyOne();
      return;
    }
    using state = this.state.lock();
    state.unsynchronizedValue.deferred.push(index);
    state.unsynchronizedValue.inProgress--;
  }

  readDeferred(this: Pinned<CodeWalk>, files: Pinned<Vec<u32>>): void {
    const all = this.context.host.finishDeferredReads().all();
    const map = pinned(HashMap.default2<Pinned<Buf>, Cow<Bytes, Pinned<Buf>>, typeof OfBuf>(OfBuf));
    for (const [k, v] of all) map.insert(k, v);
    const paths = pinned(this.pathsOf(files.all()));
    const filesAll = files.all();
    const bytess = paths.all();
    const count = Math.min(filesAll.length, bytess.length);
    const ready = pinned(new Vec<[u32, Cow<Bytes, Pinned<Buf>>]>());
    ready.reserve(count);
    for (let i = 0; i < count; i++) {
      const item = filesAll[i];
      const state = fxBuildHasherBuildHasher();
      const bytessItem = bytess[i];
      state.writeUsize(bytessItem.length);
      state.write(bytessItem);
      const mapIsSame = map.rows.places.find(state.finish(), i2 => isSame(map.rows.keys.room[i2].bytes(), bytess[i]));
      let cow: Cow<Bytes, Pinned<Buf>> | null;
      if (mapIsSame !== null) {
        const value = map.rows.values.room[mapIsSame];
        const cow2: Cow<Bytes, Pinned<Buf>> = value.kind === CowKind.Borrowed
          ? { kind: CowKind.Borrowed, value: value.value }
          : { kind: CowKind.Owned, value: pinned(Buf.of(value.value.bytes())) };
        cow = cow2;
      } else {
        cow = null;
      }
      ready.push([item, cow ?? cowDefault_739<Bytes, Pinned<Buf>>(vecExprFlagsDefault)]);
    }
    {
      using made = this.state.lock();
      made.unsynchronizedValue.ready.all.add(ready.all());
    }
    this.hasChanged.notifyAll();
  }

  pathsOf(this: Pinned<CodeWalk>, files: Lasting<u32[]>): Vec<Bytes> {
    const state = this.state.lock();
    let stateLives = true;
    try {
      return mappedList<u32, Bytes>(files, item => state.unsynchronizedValue.files.room[item].target.key.path).moved();
    } finally {
      if (stateLives) state.drop();
    }
  }
}

class ThreadStarters implements Value {
  constructor(
    readonly pluginReader: () => boolean,
    readonly earlyLoader: () => void,
  ) {}
}

export const MAX_BACKGROUND_READERS: usize = MAX_PLUGIN_READERS;

function startEarlyLoader(scope: Pinned<Vec<(a: Pooled) => void>> | null, walk: Pinned<CodeWalk>): void {
  "use inline";
}

class Task implements Value {
  constructor(
    readonly file: FileToRevisit,
    readonly target: CodeTarget,
    public inputs: Pinned<CopiedLoadInputs> | null,
  ) {}
}

const enum OutcomeKind {
  Unchanged,
  Changed,
  MustBeLoadedAgain,
}
type Outcome =
  | { readonly kind: OutcomeKind.Unchanged; readonly value: Pinned<ParsedCodeFile> }
  | { readonly kind: OutcomeKind.Changed; readonly value: Pinned<ParsedCodeFile> }
  | { readonly kind: OutcomeKind.MustBeLoadedAgain };

const FEWEST_RUNS_OF_FILES: usize = 64;

class WalkedCode implements Value {
  constructor(
    readonly session: Pinned<Session>,
    readonly atoms: Pinned<Interner>,
    readonly files: Lasting<Pinned<WalkedFile>[]>,
    readonly answers: Inline<Pinned<Vec<[Pinned<Vec<CodeAnswer>>, Pinned<Vec<CodeAnswer>>] | null>>>,
    readonly entryPoints: Inline<Pinned<Vec<FileId>>>,
    readonly compiledFiles: Inline<Pinned<Vec<FileId>>>,
    readonly sureFileCount: usize,
    readonly holdsGuesses: boolean,
  ) {}

  static new(context: Pinned<CodeLoadContext>, state: Pinned<WalkState>, holdsGuesses: boolean): WalkedCode {
    const files = state.files.all();
    const all = context.entryPoints().all();
    const yes = pinned(new Vec<CodeTarget>());
    const no = pinned(new Vec<CodeTarget>());
    for (const item of all) {
      if (context.isMereGuess(item.key)) yes.push(item);
      else no.push(item);
    }
    const sureCount = no.length;
    const codeTargets = yes.all();
    const noCodeTargets = no.all();
    const entryPoints = pinned(new Vec<u32>());
    for (const noCodeTarget of noCodeTargets) {
      const k = context.canonicalKey(noCodeTarget.key);
      entryPoints.push(state.indexOf.rows.values.room[state.indexOf.find(k)!]);
    }
    for (const codeTarget of codeTargets) {
      if (!holdsGuesses) continue;
      const k = context.canonicalKey(codeTarget.key);
      entryPoints.push(state.indexOf.rows.values.room[state.indexOf.find(k)!]);
    }
    let sureFileCount: usize | null = null;
    const compiledFiles = pinned(roomy<u32>(files.length));
    const seen = pinned(vecOf(filled(files.length, false)));
    const stack = pinned(new Vec<[u32, usize]>());
    const entryPointsAll = entryPoints.all();
    for (let place = 0; place < entryPointsAll.length; place++) {
      const root = entryPointsAll[place];
      if (place === sureCount) sureFileCount = compiledFiles.length;
      const old = seen.room[root];
      seen.room[root] = true;
      if (!old) stack.push([root, 0]);
      for (;;) {
        const last = stack.length - 1;
        if (stack.length === 0) break;
        const [index, next] = stack.room[last];
        const targets = files[index].targets;
        if (next < targets.length) {
          const reached = targets.room[next];
          stack.room[last] = [stack.room[last][0], stack.room[last][1] + 1];
          if (reached !== NOT_LOADED) {
            const old = seen.room[reached];
            seen.room[reached] = true;
            if (!old) stack.push([reached, 0]);
          }
        } else {
          if (files[index].parsed !== null) compiledFiles.push(index);
          if (stack.length > 0) stack.pop();
        }
      }
    }
    const atoms = context.atoms;
    const vec = pinned(new Vec<[Pinned<Vec<CodeAnswer>>, Pinned<Vec<CodeAnswer>>] | null>());
    vec.reserve(files.length);
    for (const file of files) vec.push(null);
    const list = mappedList<u32, u32>(entryPoints.all(), item => item);
    return new WalkedCode(
      context.session,
      atoms,
      files,
      /* answers */ vec.moved(),
      /* entryPoints */ list.moved(),
      compiledFiles.moved(),
      sureFileCount ?? compiledFiles.length,
      holdsGuesses,
    );
  }

  parsed(this: Pinned<WalkedCode>, file: FileId): Pinned<ParsedCodeFile> {
    "use inline";
    const parsed = this.files[file].parsed;
    return parsed!;
  }

  hir(this: Pinned<WalkedCode>, file: FileId): Pinned<FileInInArena> {
    return this.parsed(file).parse.hir;
  }

  bound(this: Pinned<WalkedCode>, file: FileId): Pinned<BoundInInArena> {
    return this.parsed(file).parse.bound;
  }

  analysis(this: Pinned<WalkedCode>, file: FileId): Pinned<FileAnalysis> {
    return this.parsed(file).code.analyzed.analysis;
  }

  answersFileId(this: Pinned<WalkedCode>, file: FileId): [Lasting<CodeAnswer[]>, Lasting<CodeAnswer[]>] | null {
    const walked = this.files[file];
    const parsed = walked.parsed;
    if (parsed === null) return null;
    const code = parsed.code;
    if (this.answers.room[file] === null) {
      const turn = beginOnce(addressOfElement(this.answers.room, file));
      try {
        if (this.answers.room[file] === null) {
          this.answers.room[file] = null;
          const targetFiles = mappedList<u32, u32 | null>(walked.targets.all(), item => (item !== NOT_LOADED ? item : null));
          this.answers.room[file] = findAnswersSoFar(this.atoms, code, targetFiles.all());
        }
      } finally {
        endOnce(turn);
      }
    }
    catchUp();
    const [written, implied] = this.answers.room[file]!;
    return [written.all(), implied.all()];
  }

  fileName(this: Pinned<WalkedCode>, file: FileId): Bytes {
    return this.files[file].target.key.path;
  }

  codeViewEntryPoints(this: Pinned<WalkedCode>): Lasting<FileId[]> {
    return this.entryPoints.all();
  }

  codeViewCompiledFiles(this: Pinned<WalkedCode>): Lasting<FileId[]> {
    return this.compiledFiles.all();
  }

  filesThatGuessesAloneBring(this: Pinned<WalkedCode>): Lasting<FileId[]> {
    "use inline";
    return subarray(this.compiledFiles.room, this.sureFileCount, this.compiledFiles.length);
  }

  hostPayload(this: Pinned<WalkedCode>, file: FileId): DynAny | null {
    "use inline";
    const parsed = this.files[file].parsed;
    if (parsed === null) return null;
    return parsed.payload;
  }
}

const FILES_OF_ONE_SHARE: usize = 0x400;

function workOffShares(host: DynHost, count: usize, work: (a: usize) => void): void {
  "use inline";
  if (count === 1) {
    work(0);
    return;
  }
  host.parallel(count, work);
}

export function findInEveryFile<T>(
  host: DynHost,
  files: Lasting<Pinned<WalkedFile>[]>,
  find: (a: Pinned<WalkedFile>) => T | null,
): Vec<[u32, T]> {
  const count = Math.trunc((files.length + FILES_OF_ONE_SHARE - 1) / FILES_OF_ONE_SHARE);
  const shares = pinned(new Vec<Lasting<Pinned<WalkedFile>[]>>());
  shares.reserve(count);
  for (let i = 0; i < count; i++) {
    shares.push(subarray(files, i * FILES_OF_ONE_SHARE, Math.min(i * FILES_OF_ONE_SHARE + FILES_OF_ONE_SHARE, files.length)));
  }
  const walkedFiles = shares.all();
  const found = pinned(new Vec<Pinned<GuardedBy<Pinned<Vec<[u32, T]>>, never>>>());
  found.reserve(walkedFiles.length);
  for (const walkedFile of walkedFiles) found.push(GuardedBy.new<Pinned<Vec<[u32, T]>>, never>(new Vec<[u32, T]>()));
  workOffShares(host, shares.length, share => {
    const first = Math.imul(share | 0, FILES_OF_ONE_SHARE | 0) >>> 0;
    const sharesShare = shares.room[share];
    const count = sharesShare.length;
    const vec = pinned(new Vec<[u32, T]>());
    for (let i = 0; i < count; i++) {
      const f = ([index, file]: [u32, Pinned<WalkedFile>]): [u32, T] | null => {
        const x = find(file);
        if (x === null) return null;
        return [index, x];
      };
      const item = f([first + i, sharesShare[i]]);
      if (item === null) continue;
      vec.push(item);
    }
    using made = found.room[share].lock();
    made.unsynchronizedValue.become(vec);
  });
  const guardedBys = found.all();
  const vec = pinned(new Vec<[u32, T]>());
  for (const part of guardedBys) {
    for (const item of part.getMut().taken().all()) vec.push(item);
  }
  return vec.moved();
}

function takeNotedFiles(
  noted: Pinned<Vec<u32>>,
  files: Lasting<Pinned<WalkedFile>[]>,
  walkedFiles: (a: Pinned<WalkedFile>) => boolean,
): Vec<u32> {
  "use inline";
  const noted2 = pinned(noted.taken());
  sharedSortUnstable6<u32>(noted2.all());
  noted2.dedup((x, y) => x === y);
  noted2.retain(given => walkedFiles(files[given]));
  return noted2.moved();
}

function dropParsedFile(state: Pinned<WalkState>, index: u32): void {
  "use inline";
  const file = state.files.room[index];
  file.parsed = null;
  file.targets.length = 0;
  state.barrels.forgetParsedFile(index);
}

export function forgetParsedFile(state: Pinned<WalkState>, index: u32): void {
  "use inline";
  dropParsedFile(state, index);
  state.found.push(index);
}

function forgetFilesFoldedWithMainModule(context: Pinned<CodeLoadContext>, state: Pinned<WalkState>): boolean {
  if (!context.host.mayAnyFileBecomeMainModule() && !context.host.mayStartWorkers()) return false;
  const isDecided = (file: Pinned<WalkedFile>): boolean => {
    const parsed = file.parsed;
    return (
      parsed !== null &&
      parsed.code.analyzed.importMetaMain !== null &&
      parsed.code.analyzed.analysis.asksForMainModule &&
      codeFileImportMetaMain(context, file.target.key) === null
    );
  };
  const askers = pinned(state.askersForMainModule.clone());
  const decided = pinned(takeNotedFiles(askers, state.files.all(), isDecided));
  for (const index of decided.all()) setImportMetaMain(state, index, null);
  return decided.length !== 0;
}

function setImportMetaMain(state: Pinned<WalkState>, index: u32, isMain: boolean | null): void {
  const parsed = state.files.room[index].parsed;
  if (parsed === null) return;
  const analyzed = parsed.code.analyzed;
  if ((analyzed.importMetaMain === false) !== (isMain === false)) {
    // The tree may depend on it.
    forgetParsedFile(state, index);
    return;
  }
  analyzed.importMetaMain = isMain;
  if (analyzed.analysis.asksForMainModule) foldParsedFileAgain(state, index);
}

function forgetTargets(state: Pinned<WalkState>, index: u32): void {
  "use inline";
  state.files.room[index].targets.length = 0;
  state.barrels.forgetFoldedFile(index);
}

function revisitFile(state: Pinned<WalkState>, index: u32, analyzedAgainFrom: AnalyzedAgainFrom | null): void {
  "use inline";
  const loaded = state.files.room[index].parsed;
  state.files.room[index].parsed = null;
  state.toRevisit.push(new FileToRevisit(index, loaded!, analyzedAgainFrom));
}

export function foldParsedFileAgain(state: Pinned<WalkState>, index: u32): void {
  forgetTargets(state, index);
  revisitFile(state, index, AnalyzedAgainFrom.Folding);
}

function scanParsedFileAgain(state: Pinned<WalkState>, index: u32): void {
  forgetTargets(state, index);
  revisitFile(state, index, AnalyzedAgainFrom.ImportScan);
}

function finishFiles(state: Pinned<WalkState>): boolean {
  const unfinished = pinned(state.unfinished.taken());
  sharedSortUnstable6<u32>(unfinished.all());
  unfinished.dedup((x, y) => x === y);
  for (const index of unfinished.all()) revisitFile(state, index, null);
  return unfinished.length !== 0;
}

function findNamesWrittenIn(hir: Pinned<FileInInArena>, site: ImportSiteKind): HashSet<SemaAtom, typeof AtomOfU32> {
  if (site.kind === ImportSiteKindTag.Import) {
    const import_ = site.value;
    const self = hir.imports[import_].named;
    const from = self.start;
    const end = (self.start + self.len) >>> 0;
    const set = pinned(HashSet.default2<SemaAtom, typeof AtomOfU32>(AtomOfU32));
    for (let i = from; i < end; i++) set.insert(hir.importSpecs[importSpecIdFrom(i)].imported);
    return set.moved();
  }
  if (site.kind === ImportSiteKindTag.ExportFrom) {
    const statement = site.value;
    const self = hir.exports[statement].items;
    const from = self.start;
    const end = (self.start + self.len) >>> 0;
    const set = pinned(HashSet.default2<SemaAtom, typeof AtomOfU32>(AtomOfU32));
    for (let i = from; i < end; i++) set.insert(hir.exportSpecs[exportSpecIdFrom(i)].local);
    return set.moved();
  }
  return HashSet.default2(AtomOfU32);
}

function namesExport(
  hir: Pinned<FileInInArena>,
  site: ImportSiteKind,
  written: Pinned<HashSet<SemaAtom, typeof AtomOfU32>>,
  export_: SemaAtom,
): boolean {
  switch (site.kind) {
    case ImportSiteKindTag.Import: {
      const import_ = site.value;
      const import2 = hir.imports[import_];
      if (atomIsSome(import2.namespace) || (export_ === KNOWN_default && atomIsSome(import2.default_))) return true;
      return written.has(export_);
    }
    case ImportSiteKindTag.ExportFrom: {
      return written.has(export_);
    }
    case ImportSiteKindTag.ExportStar: {
      const statement = site.value;
      const kind = hir.stmts[statement].kind;
      const passesNamesOn = kind.kind === StmtKindTag.ExportStar && atomIsNone(kind.alias);
      return passesNamesOn && export_ !== KNOWN_default;
    }
    default:
      return false;
  }
}

function findImportedRequires(
  atoms: Pinned<Interner>,
  files: Lasting<Pinned<WalkedFile>[]>,
  file: Pinned<WalkedFile>,
): Vec<ImportedRequire> {
  const parsed = file.parsed;
  if (parsed === null) return new Vec<ImportedRequire>();
  const found = pinned(new Vec<ImportedRequire>());
  let nextTarget: usize = 0;
  const sites = parsed.code.analyzed.analysis.importSites;
  const all = parsed.code.resolutions.all();
  const count = Math.min(sites.length, all.length);
  for (let i = 0; i < count; i++) {
    const site = sites[i];
    const resolution = all[i];
    const target = nextTarget;
    let file2: CodeFile | null;
    let candidates: Lasting<ComputedCandidate[]>;
    if (resolution.kind === SiteResolutionKind.Constant) {
      const resolution2 = resolution.value;
      file2 = fileOf(resolution2);
      candidates = [];
    } else {
      const resolution2 = resolution.value;
      file2 = null;
      candidates = candidatesOf(resolution2);
    }
    const codeFiles: Lasting<CodeFile[]> = file2 !== null ? [file2] : [];
    let count2 = 0;
    for (const codeFile of codeFiles) count2++;
    for (const candidate of candidates) {
      if (fileOfCandidate(candidate) === null) continue;
      count2++;
    }
    nextTarget += count2;
    const siteSpecifier = site.specifier;
    if (siteSpecifier.kind !== ImportSpecifierKind.Constant) continue;
    const specifier = siteSpecifier.value;
    if (nextTarget === target || file.targets.room[target] === NOT_LOADED) continue;
    const exporter = files[file.targets.room[target]];
    const exporting = exporter.parsed;
    if (exporting === null) continue;
    if (exporting.code.exportedRequires.length === 0) continue;
    const written = pinned(findNamesWrittenIn(parsed.parse.hir, site.kind));
    for (const require of exporting.code.exportedRequires.all()) {
      if (namesExport(parsed.parse.hir, site.kind, written, require.export_)) {
        const path = require.path;
        found.push(
          new ImportedRequire(
            specifier,
            require.export_,
            path ?? atoms.intern(exporter.target.key.path),
            require.isMade,
            require.otherValues,
          ),
        );
      }
    }
  }
  return found.moved();
}

function scanImportersOfRequiresAgain(context: Pinned<CodeLoadContext>, state: Pinned<WalkState>): boolean {
  if (!state.hasExportedRequires) return false;
  const old = state.importersOfRequires;
  state.importersOfRequires = ImportersOfRequires.default();
  const scannedAgain = old.scannedAgain;
  let byExporter = old.byExporter;
  const files = state.files.all();
  let importers: Pinned<Vec<[u32, Pinned<Vec<ImportedRequire>>]>>;
  if (scannedAgain === null) {
    importers = findInEveryFile(new DynCodeHostAsHost(context.host), files, file => findRequiresNotYetImported(context.atoms, files, file));
  } else {
    let importers3: Pinned<HashMap<u32, Pinned<Vec<u32>>, typeof ManualsOfU32>>;
    if (byExporter !== null) {
      for (const index of scannedAgain.all()) {
        for (const target of files[index].targets.all()) {
          if (target !== NOT_LOADED) {
            const x = byExporter.getOrInsertWith(target, () => new Vec<u32>());
            x.push(index);
          }
        }
      }
      importers3 = byExporter;
    } else {
      byExporter = HashMap.default2(ManualsOfU32);
      noteImporters(byExporter, files, [0, files.length]);
      importers3 = byExporter;
    }
    const importers22 = importers3;
    const all = scannedAgain.all();
    const due = pinned(new Vec<u32>());
    for (const part of all) {
      const finish = importers22.lookUp(part);
      if (finish === undefined) continue;
      for (const item of finish.all()) due.push(item);
    }
    due.add(scannedAgain.all());
    sharedSortUnstable6<u32>(due.all());
    due.dedup((x, y) => x === y);
    const dueAll = due.all();
    const vec = pinned(new Vec<[u32, Pinned<Vec<ImportedRequire>>]>());
    for (const item of dueAll) {
      const f = (index: u32): [u32, Pinned<Vec<ImportedRequire>>] | null => {
        const file = files[index];
        const requiresNotYetImported = findRequiresNotYetImported(context.atoms, files, file);
        if (requiresNotYetImported === null) return null;
        return [index, requiresNotYetImported];
      };
      const importedRequires = f(item);
      if (importedRequires === null) continue;
      vec.push(importedRequires);
    }
    importers = vec;
  }
  const all = importers.all();
  const due = pinned(new Vec<u32>());
  due.reserve(all.length);
  for (const item of all) due.push(item[0]);
  const hasImporters = importers.length !== 0;
  const importedRequires = importers.all();
  for (const [index, found] of importedRequires) {
    state.files.room[index].importedRequires.become(found);
    scanParsedFileAgain(state, index);
  }
  state.importersOfRequires = new ImportersOfRequires(due, byExporter);
  return hasImporters;
}

function findRequiresNotYetImported(
  atoms: Pinned<Interner>,
  files: Lasting<Pinned<WalkedFile>[]>,
  file: Pinned<WalkedFile>,
): Pinned<Vec<ImportedRequire>> | null {
  "use inline";
  const found = pinned(findImportedRequires(atoms, files, file));
  return !isSameList(found.all(), file.importedRequires.all(), (x, y) => x.equals(y)) ? found : null;
}

function noteImporters(
  importers: Pinned<HashMap<u32, Pinned<Vec<u32>>, typeof ManualsOfU32>>,
  files: Lasting<Pinned<WalkedFile>[]>,
  importing: [u32, u32],
): void {
  const [from, end] = importing;
  for (let index = from; index < end; index++) {
    for (const target of files[index].targets.all()) {
      if (target !== NOT_LOADED) {
        const x = importers.getOrInsertWith(target, () => new Vec<u32>());
        x.push(index);
      }
    }
  }
}

function readTextOfData(value: DataValue, atoms: Pinned<Interner>, path: Bytes): SemaAtom | null {
  const iterator = split(path, letters("\u0000"));
  for (let key = iterator.iteratorNext(); key !== null; key = iterator.iteratorNext()) {
    let dataValue2: DataValue;
    if (value.kind === DataValueKind.Object) {
      const properties = value.value;
      const name = atoms.intern(key);
      let found: [u32, DataValue] | null = null;
      for (let i = properties.length - 1; i >= 0; i--) {
        const property = properties[i];
        if (property[0] === name) {
          found = property;
          break;
        }
      }
      if (found === null) return null;
      dataValue2 = found[1];
    } else if (value.kind === DataValueKind.Array) {
      const places = value.value;
      if (!isUtf8(key)) return null;
      const index = parseUsize(latin1(key), 10);
      if (index === null) return null;
      if (index >= places.length) return null;
      dataValue2 = places[index];
    } else {
      return null;
    }
    value = dataValue2;
  }
  if (value.kind === DataValueKind.String) return value.value;
  return null;
}

function findTextsOfDataFiles(
  atoms: Pinned<Interner>,
  files: Lasting<Pinned<WalkedFile>[]>,
  file: Pinned<WalkedFile>,
): Vec<TextOfDataFile> {
  const parsed = file.parsed;
  if (parsed === null) return new Vec<TextOfDataFile>();
  const analysis = parsed.code.analyzed.analysis;
  const asked = analysis.dataFileQueries;
  const found = pinned(new Vec<TextOfDataFile>());
  let nextTarget: usize = 0;
  const all = analysis.importSites;
  const siteResolutions = parsed.code.resolutions.all();
  const count = Math.min(all.length, siteResolutions.length);
  for (let i = 0; i < count; i++) {
    const site = all[i];
    const resolution = siteResolutions[i];
    const target = nextTarget;
    let file2: CodeFile | null;
    let candidates: Lasting<ComputedCandidate[]>;
    if (resolution.kind === SiteResolutionKind.Constant) {
      const resolution2 = resolution.value;
      file2 = fileOf(resolution2);
      candidates = [];
    } else {
      const resolution2 = resolution.value;
      file2 = null;
      candidates = candidatesOf(resolution2);
    }
    const codeFiles: Lasting<CodeFile[]> = file2 !== null ? [file2] : [];
    let count2 = 0;
    for (const codeFile of codeFiles) count2++;
    for (const candidate of candidates) {
      if (fileOfCandidate(candidate) === null) continue;
      count2++;
    }
    nextTarget += count2;
    const siteSpecifier = site.specifier;
    if (siteSpecifier.kind !== ImportSpecifierKind.Constant) continue;
    const specifier = siteSpecifier.value;
    const kind = site.kind;
    if (kind.kind === ImportSiteKindTag.RequireResolve || kind.kind === ImportSiteKindTag.ImportMetaResolve) {
      const call = kind.value;
      const path = atoms.intern(writeQuestionWhereFileLies(call).bytes());
      const ownFolder = folderOf(file.target.key.path);
      if (asked.some(other => other[0] === specifier && other[1] === path)) {
        const siteResolution = resolution;
        let file: CodeFile | null;
        let candidates: Lasting<ComputedCandidate[]>;
        if (siteResolution.kind === SiteResolutionKind.Constant) {
          const resolution = siteResolution.value;
          file = fileOf(resolution);
          candidates = [];
        } else {
          const resolution = siteResolution.value;
          file = null;
          candidates = candidatesOf(resolution);
        }
        const siteResolution2 = resolution;
        let file2: CodeFile | null;
        let candidates2: Lasting<ComputedCandidate[]>;
        if (siteResolution2.kind === SiteResolutionKind.Constant) {
          const resolution = siteResolution2.value;
          file2 = fileOf(resolution);
          candidates2 = [];
        } else {
          const resolution = siteResolution2.value;
          file2 = null;
          candidates2 = candidatesOf(resolution);
        }
        const codeFiles: Lasting<CodeFile[]> = file2 !== null ? [file2] : [];
        let codeFile: CodeFile | null = null;
        outer2: {
          for (const codeFile2 of codeFiles) {
            codeFile = codeFile2;
            break outer2;
          }
          for (const item of candidates2) {
            const file = fileOfCandidate(item);
            if (file === null) continue;
            codeFile = file;
            break outer2;
          }
        }
        if (codeFile !== null) {
          const text = writeFromOtherFolder(codeFile.path, NOTHING, ownFolder);
          if (text !== null) {
            const atomsText = atoms.intern(text.bytes());
            found.push(new TextOfDataFile(specifier, path, atomsText));
          }
        }
      }
      continue;
    }
    if (nextTarget === target || file.targets.room[target] === NOT_LOADED) continue;
    const holder = files[file.targets.room[target]].parsed;
    if (holder === null) continue;
    if (!(holder.code.analyzed.hostValues.length === 1 && holder.code.analyzed.hostValues[0][1].kind === HostValueKind.Data)) continue;
    const data = getValueOfHostValue(holder.code.analyzed.hostValues[0][1]);
    for (const item of asked) {
      if (item[0] !== specifier) continue;
      const path = item[1];
      const text = readTextOfData(data, atoms, atoms.bytes(path));
      if (text !== null) found.push(new TextOfDataFile(specifier, path, text));
    }
  }
  sharedSortUnstableByKey(found.all(), (it: TextOfDataFile): [u32, u32, u32] => [it.specifier, it.path, it.text], u32AndU32AndU32CmpOrd2);
  found.dedup((x, y) => x.equals(y));
  return found.moved();
}

function scanAskersOfDataFilesAgain(atoms: Pinned<Interner>, state: Pinned<WalkState>): boolean {
  const asks = (file: Pinned<WalkedFile>): boolean => {
    const parsed = file.parsed;
    return parsed !== null && parsed.code.analyzed.analysis.dataFileQueries.length !== 0;
  };
  const asking = pinned(takeNotedFiles(state.askersOfDataFiles, state.files.all(), asks));
  const askers = pinned(new Vec<[u32, Pinned<Vec<TextOfDataFile>>]>());
  for (const index of asking.all()) {
    const file = state.files.room[index];
    const found = pinned(findTextsOfDataFiles(atoms, state.files.all(), file));
    if (!isSameList(found.all(), file.textsOfDataFiles.all(), (x, y) => x.equals(y))) askers.push([index, found]);
  }
  state.askersOfDataFiles.become(asking);
  const hasAskers = askers.length !== 0;
  const textOfDataFiles = askers.all();
  for (const [index, found] of textOfDataFiles) {
    state.files.room[index].textsOfDataFiles.become(found);
    scanParsedFileAgain(state, index);
  }
  return hasAskers;
}

function findImportedFileChangers(
  atoms: Pinned<Interner>,
  files: Lasting<Pinned<WalkedFile>[]>,
  file: Pinned<WalkedFile>,
): Vec<ImportedFileChanger> {
  const parsed = file.parsed;
  if (parsed === null) return new Vec<ImportedFileChanger>();
  const found = pinned(new Vec<ImportedFileChanger>());
  let nextTarget: usize = 0;
  const sites = parsed.code.analyzed.analysis.importSites;
  const all = parsed.code.resolutions.all();
  const count = Math.min(sites.length, all.length);
  for (let i = 0; i < count; i++) {
    const site = sites[i];
    const resolution = all[i];
    const target = nextTarget;
    let file2: CodeFile | null;
    let candidates: Lasting<ComputedCandidate[]>;
    if (resolution.kind === SiteResolutionKind.Constant) {
      const resolution2 = resolution.value;
      file2 = fileOf(resolution2);
      candidates = [];
    } else {
      const resolution2 = resolution.value;
      file2 = null;
      candidates = candidatesOf(resolution2);
    }
    const codeFiles: Lasting<CodeFile[]> = file2 !== null ? [file2] : [];
    let count2 = 0;
    for (const codeFile of codeFiles) count2++;
    for (const candidate of candidates) {
      if (fileOfCandidate(candidate) === null) continue;
      count2++;
    }
    nextTarget += count2;
    const siteSpecifier = site.specifier;
    if (siteSpecifier.kind !== ImportSpecifierKind.Constant) continue;
    const specifier = siteSpecifier.value;
    if (nextTarget === target || file.targets.room[target] === NOT_LOADED) continue;
    const exporter = files[file.targets.room[target]];
    const exporting = exporter.parsed;
    if (exporting === null) continue;
    const exported = exporting.code.analyzed.analysis.exportedFileChangers;
    for (const item of exported) {
      const f = (it: ExportedFileChanger): ImportedFileChanger | null => {
        let start: SemaAtom;
        if (!it.startsAtOwnDirectory) {
          start = it.start;
        } else {
          const writeStart = writeStartFromOtherFolder(
            atoms.bytes(it.start),
            folderOf(exporter.target.key.path),
            folderOf(file.target.key.path),
          );
          if (writeStart === null) return null;
          start = atoms.intern(writeStart.bytes());
        }
        return new ImportedFileChanger(specifier, it.export_, it.place, it.reachesBelow, start, it.end, it.startsAtOwnDirectory);
      };
      const importedFileChanger = f(item);
      if (importedFileChanger === null) continue;
      found.push(importedFileChanger);
    }
  }
  sharedSortUnstableByKey(
    found.all(),
    (it: ImportedFileChanger): [u32, u32, u32, boolean] => [it.specifier, it.export_, it.place, it.reachesBelow],
    u32AndU32AndU32AndBoolCmpOrd2,
  );
  found.dedup((x, y) => x.equals(y));
  return found.moved();
}

function scanImportersOfFileChangersAgain(context: Pinned<CodeLoadContext>, state: Pinned<WalkState>): boolean {
  if (!state.hasExportedFileChangers || !context.inputs.code.followsPathsToFunctionsOfOtherFiles) return false;
  const files = state.files.all();
  const importers = pinned(
    findInEveryFile(new DynCodeHostAsHost(context.host), files, file => {
      const found = pinned(findImportedFileChangers(context.atoms, files, file));
      return !isSameList(found.all(), file.importedFileChangers.all(), (x, y) => x.equals(y)) ? found : null;
    }),
  );
  const hasImporters = importers.length !== 0;
  const all = importers.all();
  for (const [index, found] of all) {
    state.files.room[index].importedFileChangers.become(found);
    scanParsedFileAgain(state, index);
  }
  return hasImporters;
}

function folderOf(path: Bytes): Bytes {
  "use inline";
  return cut(path, 0, immutableLastIndexOfChar(path, ch("/")) ?? 0);
}

function findTextsOfOtherFiles(
  context: Pinned<CodeLoadContext>,
  files: Lasting<Pinned<WalkedFile>[]>,
  file: Pinned<WalkedFile>,
): Vec<TextOfOtherFile> {
  const parsed = file.parsed;
  if (parsed === null) return new Vec<TextOfOtherFile>();
  const atoms = context.atoms;
  const analysis = parsed.code.analyzed.analysis;
  const code = context.inputs.code;
  const asked: Lasting<[SemaAtom, SemaAtom][]> = code.followsPathsToFunctionsOfOtherFiles ? analysis.otherFileQueries : [];
  const pathsAsked: Lasting<[SemaAtom, SemaAtom][]> = code.buildsExecutable ? analysis.ownPathQueries : [];
  const found = pinned(new Vec<TextOfOtherFile>());
  let nextTarget: usize = 0;
  const all = analysis.importSites;
  const siteResolutions = parsed.code.resolutions.all();
  const count = Math.min(all.length, siteResolutions.length);
  for (let i = 0; i < count; i++) {
    const site = all[i];
    const resolution = siteResolutions[i];
    const target = nextTarget;
    let file2: CodeFile | null;
    let candidates: Lasting<ComputedCandidate[]>;
    if (resolution.kind === SiteResolutionKind.Constant) {
      const resolution2 = resolution.value;
      file2 = fileOf(resolution2);
      candidates = [];
    } else {
      const resolution2 = resolution.value;
      file2 = null;
      candidates = candidatesOf(resolution2);
    }
    const codeFiles: Lasting<CodeFile[]> = file2 !== null ? [file2] : [];
    let count2 = 0;
    for (const codeFile of codeFiles) count2++;
    for (const candidate of candidates) {
      if (fileOfCandidate(candidate) === null) continue;
      count2++;
    }
    nextTarget += count2;
    const siteSpecifier = site.specifier;
    if (siteSpecifier.kind !== ImportSpecifierKind.Constant) continue;
    const specifier = siteSpecifier.value;
    if (nextTarget === target || file.targets.room[target] === NOT_LOADED) continue;
    if (!asked.some(x => x[0] === specifier) && !pathsAsked.some(x => x[0] === specifier)) continue;
    const holder = files[file.targets.room[target]];
    const holding = holder.parsed;
    if (holding === null) continue;
    const analyzed = holding.code.analyzed;
    const declaredModuleType = analyzed.declaredModuleType;
    const importMetaMain = analyzed.importMetaMain;
    const jsx = analyzed.jsxMode;
    const inputs = pinned(
      new FileInputs(
        declaredModuleType,
        importMetaMain,
        /* isLibrary */ false,
        analyzed.hostValues,
        jsx,
        /* ownName */ allocSliceCopy2(basename(holder.target.key.path)),
      ),
    );
    const { hir, bound } = holding.parse;
    const decisions = analyzed.analysis.decisions;
    const fold = context.inputs.fold;
    if (pathsAsked.some(x => x[0] === specifier)) {
      const texts = pinned(TextsOfFile.new(hir, bound, decisions, fold, inputs, atoms));
      for (const exported of texts.findExportedPaths().all()) {
        const members = atoms.bytes(exported.members);
        const text = exported.path;
        const write = writeFromOtherFolder(atoms.bytes(text), folderOf(holder.target.key.path), folderOf(file.target.key.path));
        const written: SemaAtom | null = write !== null ? atoms.intern(write.bytes()) : null;
        const all: Lasting<u32[]> = written !== null ? [written] : [];
        let count = 0;
        for (const item of pathsAsked) {
          if (!(item[0] === specifier && isExportRequested(members, atoms.bytes(item[1])))) continue;
          if (count >= all.length) break;
          const i2 = count++;
          found.push(new TextOfOtherFile(specifier, /* export_ */ item[1], /* text */ all[i2], /* startsAtOwnDirectory */ true));
        }
      }
    }
    if (!asked.some(x => x[0] === specifier)) continue;
    const texts = pinned(findTextsOfExports(hir, bound, decisions, fold, inputs, atoms));
    for (const text of texts.all()) {
      const textExport = text.export_;
      if (!asked.some(other => other[0] === specifier && other[1] === textExport)) continue;
      let written: SemaAtom | null;
      if (!text.startsAtOwnDirectory) {
        written = text.text;
      } else {
        const write = writeFromOtherFolder(atoms.bytes(text.text), folderOf(holder.target.key.path), folderOf(file.target.key.path));
        written = write !== null ? atoms.intern(write.bytes()) : null;
      }
      if (written !== null) found.push(new TextOfOtherFile(specifier, text.export_, /* text */ written, text.startsAtOwnDirectory));
    }
  }
  sharedSortUnstableByKey(
    found.all(),
    (it: TextOfOtherFile): [u32, u32, u32] => [it.specifier, it.export_, it.text],
    u32AndU32AndU32CmpOrd2,
  );
  found.dedup((x, y) => x.equals(y));
  return found.moved();
}

/** `import paths from "./paths.mjs"` asks for a member of the default export as `import * as paths` does for one of the file. */
function isExportRequested(members: Bytes, asked: Bytes): boolean {
  "use inline";
  const ofDefault = stripPrefix(members, "default\u0000");
  return isSame(members, asked) || (ofDefault !== null && isSame(ofDefault, asked));
}

function scanAskersOfOtherFilesAgain(context: Pinned<CodeLoadContext>, state: Pinned<WalkState>): boolean {
  const code = context.inputs.code;
  if (!code.followsPathsToFunctionsOfOtherFiles && !code.buildsExecutable) return false;
  const asks = (file: Pinned<WalkedFile>): boolean => {
    const parsed = file.parsed;
    return (
      parsed !== null &&
      (parsed.code.analyzed.analysis.otherFileQueries.length !== 0 || parsed.code.analyzed.analysis.ownPathQueries.length !== 0)
    );
  };
  const asking = pinned(takeNotedFiles(state.askersOfOtherFiles, state.files.all(), asks));
  const askers = pinned(new Vec<[u32, Pinned<Vec<TextOfOtherFile>>]>());
  for (const index of asking.all()) {
    const file = state.files.room[index];
    const found = pinned(findTextsOfOtherFiles(context, state.files.all(), file));
    if (!isSameList(found.all(), file.textsOfOtherFiles.all(), (x, y) => x.equals(y))) askers.push([index, found]);
  }
  state.askersOfOtherFiles.become(asking);
  const hasAskers = askers.length !== 0;
  const textOfOtherFiles = askers.all();
  for (const [index, found] of textOfOtherFiles) {
    state.files.room[index].textsOfOtherFiles.become(found);
    scanParsedFileAgain(state, index);
  }
  return hasAskers;
}

function findExportsThatOthersTouch(atoms: Pinned<Interner>, files: Lasting<Pinned<WalkedFile>[]>, index: u32): Vec<SemaAtom> {
  const file = files[index];
  const parsed = file.parsed;
  if (parsed === null) return new Vec<u32>();
  const asked = parsed.code.analyzed.analysis.ownExportQueries;
  if (files.some(x => x.reachesModulesUnnamed === true)) return vecCopied<u32>(asked);
  const touched = pinned(file.exportsThatOthersTouch.clone());
  for (const importer of files) {
    const importing = importer.parsed;
    if (importing === null) continue;
    const analysis = importing.code.analyzed.analysis;
    let nextTarget: usize = 0;
    const all = analysis.importSites;
    const siteResolutions = importing.code.resolutions.all();
    const count = Math.min(all.length, siteResolutions.length);
    for (let i = 0; i < count; i++) {
      const site = all[i];
      const resolution = siteResolutions[i];
      const x = nextTarget;
      let file: CodeFile | null;
      let candidates: Lasting<ComputedCandidate[]>;
      if (resolution.kind === SiteResolutionKind.Constant) {
        const resolution2 = resolution.value;
        file = fileOf(resolution2);
        candidates = [];
      } else {
        const resolution2 = resolution.value;
        file = null;
        candidates = candidatesOf(resolution2);
      }
      const codeFiles: Lasting<CodeFile[]> = file !== null ? [file] : [];
      let count2 = 0;
      for (const codeFile of codeFiles) count2++;
      for (const candidate of candidates) {
        if (fileOfCandidate(candidate) === null) continue;
        count2++;
      }
      const to = nextTarget + count2;
      nextTarget = to;
      const loadsFile =
        site.specifier.kind === ImportSpecifierKind.Unknown ||
        (x <= to && to <= importer.targets.length && subarray(importer.targets.room, x, to).includes(index));
      if (!loadsFile) continue;
      const { hir, bound } = importing.parse;
      const anew = pinned(new Vec<u32>());
      for (const item of asked) {
        if (!(!touched.all().includes(item) && touchesExport(hir, bound, atoms, site.kind, item))) continue;
        anew.push(item);
      }
      touched.add(anew.all());
    }
  }
  sharedSortUnstableByKey<SemaAtom, u32>(touched.all(), it => it, u32Cmp);
  touched.dedup((x, y) => x === y);
  return touched.moved();
}

function scanFilesWhoseExportsOthersTouchAgain(atoms: Pinned<Interner>, state: Pinned<WalkState>): boolean {
  const asks = (file: Pinned<WalkedFile>): boolean => {
    const parsed = file.parsed;
    return parsed !== null && parsed.code.analyzed.analysis.ownExportQueries.length !== 0;
  };
  const asking = pinned(takeNotedFiles(state.askersOfOwnExports, state.files.all(), asks));
  if (asking.length !== 0) {
    for (const file of state.files.all()) {
      const { reachesModulesUnnamed: x, parsed } = file;
      if (x === null && parsed !== null) {
        const { hir, bound } = parsed.parse;
        const found = parsed.code.analyzed.analysis.importSites.some(item => {
          const specifier = item.specifier;
          return specifier.kind === ImportSpecifierKind.Constant && isModuleThatReachesModules(atoms.bytes(specifier.value));
        });
        file.reachesModulesUnnamed = found || touchedExportsReachesModulesUnnamed(hir, bound, atoms);
      }
    }
  }
  const touchedAnew = pinned(new Vec<[u32, Pinned<Vec<u32>>]>());
  for (const index of asking.all()) {
    const found = pinned(findExportsThatOthersTouch(atoms, state.files.all(), index));
    if (!isSameList(found.all(), state.files.room[index].exportsThatOthersTouch.all(), (x, y) => x === y)) touchedAnew.push([index, found]);
  }
  state.askersOfOwnExports.become(asking);
  const isAnyTouchedAnew = touchedAnew.length !== 0;
  const all = touchedAnew.all();
  for (const [index, found] of all) {
    state.files.room[index].exportsThatOthersTouch.become(found);
    scanParsedFileAgain(state, index);
  }
  return isAnyTouchedAnew;
}

export function eraseSitesNothingAskedFor(state: Pinned<WalkState>): void {
  const old = pinned(state.barrels.moved());
  state.barrels.become(BarrelRequests.default());
  const all = old.files.all();
  const count = all.length;
  for (let i = 0; i < count; i++) {
    const item = all[i];
    if (item.kind !== FileRequestsKind.Waiting) continue;
    const barrel = item.value;
    const waitingSites = barrel.sites.all();
    const barrelAll = barrel.isWaiting.all();
    const count2 = Math.min(waitingSites.length, barrelAll.length);
    const vec = pinned(new Vec<WaitingSite>());
    for (let i2 = 0; i2 < count2; i2++) {
      const waitingSite = waitingSites[i2];
      const isWaiting = barrelAll[i2];
      if (!isWaiting) continue;
      vec.push(waitingSite);
    }
    const waitingSites2: [u32, Pinned<Vec<WaitingSite>>] | null = [i, vec];
    if (waitingSites2 === null) continue;
    const [file, waiting] = waitingSites2;
    const stateFile = state.files.room[file];
    const parsed = stateFile.parsed!;
    eraseWaitingSites(parsed.code, stateFile.targets, waiting.all());
  }
}

export function findFilesRequiredInPlaceOfOthers(
  context: Pinned<CodeLoadContext>,
  state: Pinned<WalkState>,
): HashMap<Bytes, u32, typeof OfBytes4> {
  const replacements = pinned(HashMap.default2<Bytes, u32, typeof OfBytes4>(OfBytes4));
  const isOfProgram = pinned(findFilesOfProgram(context, state));
  for (const required of resolverFilesRequiredInPlaceOfOthers(context.resolver).all()) {
    const path = toPath(required, context.isCaseSensitive);
    const key: LoadKey = new LoadKey(cowDeref_U8s(path), 0);
    const equals = state.indexOf.find(key);
    if (equals !== null && isOfProgram.room[state.indexOf.rows.values.room[equals]]) {
      const index = state.indexOf.rows.values.room[equals];
      replacements.insert(required, index);
    }
  }
  return replacements.moved();
}

function findFirstLoads(context: Pinned<CodeLoadContext>, state: Pinned<WalkState>): Vec<CodeTarget | null> {
  const firstLoads = pinned(vecOf(filled<CodeTarget | null>(state.files.length, null)));
  const toVisit = pinned(VecDeque.default<u32>());
  for (const entryPoint of context.entryPoints().all()) {
    const key = context.canonicalKey(entryPoint.key);
    const index = state.indexOf.lookUp(key);
    if (index !== undefined) {
      if (firstLoads.room[index] === null) {
        firstLoads.room[index] = entryPoint;
        toVisit.all.push(index);
      }
    }
  }
  for (let index: u32 | null = toVisit.popFront(); index !== null; index = toVisit.popFront()) {
    const file = state.files.room[index];
    const all = file.targets.all();
    const codeTargets = file.codeTargets();
    const count = Math.min(all.length, codeTargets.length);
    for (let i = 0; i < count; i++) {
      const loaded = all[i];
      const target = codeTargets[i];
      if (loaded !== NOT_LOADED && firstLoads.room[loaded] === null) {
        firstLoads.room[loaded] = target;
        toVisit.all.push(loaded);
      }
    }
  }
  return firstLoads.moved();
}

export function importWhatIsRequired(context: Pinned<CodeLoadContext>, state: Pinned<WalkState>): void {
  const replacements = pinned(findFilesRequiredInPlaceOfOthers(context, state));
  if (replacements.rows.keys.length === 0) return;
  const firstLoads = pinned(findFirstLoads(context, state));
  const iterator = pinned(replacements.intoIter());
  const map = pinned(HashMap.default2<Bytes, [u32, CodeTarget], typeof OfBytes4>(OfBytes4));
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    const required = next[1];
    const found = state.files.room[required].target;
    const base = firstLoads.room[required] ?? found;
    const k = next[0];
    const v = new CodeTarget(
      found.key,
      found.hostModule,
      base.required,
      base.increasesDepth,
      base.hasLoaderAttribute,
      base.isLinkedByBundler,
      base.isLoadedWithImporter,
      base.hasSharedType,
      base.hasTypeOfSharedKind,
      base.isCodeExport,
      base.isNameFollowed,
    );
    map.insert(k, [required, v]);
  }
  const count = Math.trunc((state.files.length + FILES_OF_ONE_SHARE - 1) / FILES_OF_ONE_SHARE);
  const shares = pinned(new Vec<Pinned<GuardedBy2<Lasting<Pinned<WalkedFile>[]>>>>());
  shares.reserve(count);
  for (let i = 0; i < count; i++) {
    shares.push(
      GuardedBy2.new<Lasting<Pinned<WalkedFile>[]>>(
        subarray(state.files.room, i * FILES_OF_ONE_SHARE, Math.min(i * FILES_OF_ONE_SHARE + FILES_OF_ONE_SHARE, state.files.length)),
      ),
    );
  }
  workOffShares(new DynCodeHostAsHost(context.host), shares.length, share => {
    using made = shares.room[share].lock();
    for (const file of made.unsynchronizedValue) {
      const parsed = file.parsed;
      if (parsed === null) continue;
      const all = file.targets.all();
      const codeTargets = parsed.code.targets.all();
      const count = Math.min(all.length, codeTargets.length);
      for (let i = 0; i < count; i++) {
        const required = codeTargets[i].required;
        const codeTarget: [u32, CodeTarget] | null = required !== null ? map.get(required) : null;
        const replacement = codeTarget !== null && all[i] !== NOT_LOADED ? codeTarget : null;
        if (replacement !== null) {
          const [required, requiredTarget] = replacement;
          all[i] = required;
          codeTargets[i] = new CodeTarget(
            requiredTarget.key,
            requiredTarget.hostModule,
            /* required */ null,
            codeTargets[i].increasesDepth,
            requiredTarget.hasLoaderAttribute,
            requiredTarget.isLinkedByBundler,
            codeTargets[i].isLoadedWithImporter,
            requiredTarget.hasSharedType,
            requiredTarget.hasTypeOfSharedKind,
            requiredTarget.isCodeExport,
            codeTargets[i].isNameFollowed,
          );
        }
      }
    }
    return;
  });
}

export class OrderedFiles implements Value {
  constructor(
    readonly entries: Pinned<Records<CodeEntry>>,
    readonly entryPoints: Pinned<Vec<u32>>,
    readonly parsed: Pinned<Vec<Pinned<GuardedBy2<Pinned<ParsedCodeFile> | null>>>>,
    readonly steps: Pinned<Vec<Pinned<Vec<boolean>>>>,
  ) {}
}

function shareModulesAmongTypes(
  host: CodeHost,
  files: Lasting<Pinned<WalkedFile>[]>,
  entryPoints: Pinned<VecDeque<u32>>,
  buildsExecutable: boolean,
): void {
  if (
    !files.some(x => {
      return x
        .codeTargets()
        .some(
          x =>
            x.hasSharedType ||
            (buildsExecutable && !x.hasSharedType && x.hasTypeOfSharedKind && x.hasLoaderAttribute && x.isLinkedByBundler),
        );
    })
  ) {
    return;
  }
  const seen = pinned(vecOf(filled(files.length, false)));
  // Another entry point of an executable is the file of a Worker, which has modules of its own.
  const graphs: Pinned<Vec<Pinned<VecDeque<u32>>>> = buildsExecutable
    ? mappedList<u32, Pinned<VecDeque<u32>>>(entryPoints.all.splitOff(entryPoints.head).all(), item => new VecDeque<u32>(vecOf([item]), 0))
    : vecOf<Pinned<VecDeque<u32>>>([entryPoints]);
  for (const later of graphs.all()) {
    const firstForms = pinned(FirstForms.default());
    // What one load reaches by statements runs before the calls in it do.
    for (let root: u32 | null = later.popFront(); root !== null; root = later.popFront()) {
      const level = pinned(new VecDeque<u32>(vecOf([root]), 0));
      const loadedTogether = pinned(new Vec<u32>());
      for (let index: u32 | null = level.popFront(); index !== null; index = level.popFront()) {
        const old = seen.room[index];
        seen.room[index] = true;
        if (old) continue;
        loadedTogether.push(index);
        const end = files[index].codeTargets().length;
        for (let next = 0; next < end; next++) {
          const target = files[index].codeTargets()[next];
          if (target.hasSharedType) shareForm(host, files, firstForms, index, next);
          const reached = files[index].targets.room[next];
          if (target.isLoadedWithImporter) level.all.push(reached);
          else later.all.push(reached);
        }
      }
      for (const index of loadedTogether.all()) {
        const end = files[index].codeTargets().length;
        for (let next = 0; next < end; next++) {
          const target = files[index].codeTargets()[next];
          if (
            buildsExecutable &&
            !target.hasSharedType &&
            target.hasTypeOfSharedKind &&
            target.hasLoaderAttribute &&
            target.isLinkedByBundler
          )
            shareForm(host, files, firstForms, index, next);
        }
      }
    }
  }
}

class FirstForms implements Value {
  constructor(
    readonly imports: Inline<Pinned<HashMap<Bytes, u32, typeof OfBytes4>>>,
    readonly codeExports: Inline<Pinned<HashMap<Bytes, u32, typeof OfBytes4>>>,
  ) {}

  static default(): FirstForms {
    "use inline";
    return new FirstForms(HashMap.default2(OfBytes4), HashMap.default2(OfBytes4));
  }

  importForm(this: Pinned<FirstForms>, host: CodeHost, given: LoadKey, askedFor: u32): u32 {
    const path = given.path;
    const loadsAsCode = host.loadsAsCode(path, given.loader);
    const exported: u32 | null = loadsAsCode ? this.codeExports.get(path) : null;
    const first = exported ?? askedFor;
    return this.imports.getOrInsert(path, first);
  }

  codeExportForm(this: Pinned<FirstForms>, host: CodeHost, files: Lasting<Pinned<WalkedFile>[]>, path: Bytes, askedFor: u32): u32 {
    const isSame2 = this.imports.find(path);
    if (isSame2 !== null) {
      const key = files[this.imports.rows.values.room[isSame2]].target.key;
      let imported: u32 | null;
      imported = host.loadsAsCode(key.path, key.loader) ? this.imports.rows.values.room[isSame2] : null;
      if (imported !== null) {
        return imported;
      }
    }
    return this.codeExports.getOrInsert(path, askedFor);
  }
}

function shareForm(host: CodeHost, files: Lasting<Pinned<WalkedFile>[]>, firstForms: Pinned<FirstForms>, index: u32, next: usize): void {
  const file = files[index];
  const path = file.codeTargets()[next].key.path;
  const askedFor = file.targets.room[next];
  const x = file.codeTargets()[next];
  const { key, isCodeExport } = x;
  if (!firstForms.imports.has(path)) {
    const parsed = files[askedFor].parsed;
    const payload = parsed !== null ? parsed.payload : null;
    if (payload !== null && host.standsForTextThatCannotBeRead(payload)) return;
  }
  const reached = isCodeExport ? firstForms.codeExportForm(host, files, path, askedFor) : firstForms.importForm(host, key, askedFor);
  retargetLoad(files, index, next, reached);
}

function retargetLoad(files: Lasting<Pinned<WalkedFile>[]>, importer: u32, next: usize, reached: u32): void {
  const key = files[reached].target.key;
  const file = files[importer];
  file.targets.room[next] = reached;
  const parsed = file.parsed;
  if (parsed !== null) parsed.code.targets.room[next] = parsed.code.targets.room[next].withKey(key);
}

export function shareCommonjsModules(context: Pinned<CodeLoadContext>, state: Pinned<WalkState>): void {
  const all = state.files.all();
  const count = all.length;
  const map = pinned(HashMap.default2<u32, u32, typeof ManualsOfU32>(ManualsOfU32));
  for (let i = 0; i < count; i++) {
    const file = all[i];
    let holds = file.target.key.loader !== 0;
    if (holds) {
      const key = file.target.key;
      const { path, loader } = key;
      const parsed = file.parsed;
      if (parsed !== null) {
        const analysis = parsed.code.analyzed.analysis;
        const whereImported = resolverModuleTypeWhereImported(context.resolver, path);
        holds =
          analysis.moduleFormat === ModuleFormat.CommonJs &&
          analysis.moduleFormats.get(whereImported) === ModuleFormat.CommonJs &&
          context.host.loadsAsCode(path, loader);
      } else {
        holds = false;
      }
    }
    if (!holds) continue;
    const f = ([file, form]: [Pinned<WalkedFile>, u32]): [u32, u32] | null => {
      const f2 = (form: Pinned<WalkedFile>): u32 | null => {
        const key = context.canonicalKey(new LoadKey(form.target.key.path, 0));
        const index = state.indexOf.lookUp(key);
        if (index === undefined) return null;
        const file = state.files.room[index];
        const fileKey = file.target.key;
        const { path, loader } = fileKey;
        const parsed = file.parsed;
        let holds: boolean;
        if (parsed !== null) {
          const analysis = parsed.code.analyzed.analysis;
          const whereImported = resolverModuleTypeWhereImported(context.resolver, path);
          holds =
            analysis.moduleFormat === ModuleFormat.CommonJs &&
            analysis.moduleFormats.get(whereImported) === ModuleFormat.CommonJs &&
            context.host.loadsAsCode(path, loader);
        } else {
          holds = false;
        }
        return holds ? index : null;
      };
      const f22 = f2(file);
      if (f22 === null) return null;
      return [form, f22];
    };
    const f2 = f([file, i]);
    if (f2 === null) continue;
    const [k, v] = f2;
    map.insert(k, v);
  }
  if (map.rows.keys.length === 0) return;
  const isOfProgram = pinned(findFilesOfProgram(context, state));
  map.retainVec((given, shared) => isOfProgram.room[aimed<u32>(shared)]);
  const end = state.files.length;
  for (let importer = 0; importer < end; importer++) {
    const stateEnd = state.files.room[importer].codeTargets().length;
    for (let next = 0; next < stateEnd; next++) {
      const loaded = state.files.room[importer].targets.room[next];
      const shared = map.lookUp(loaded);
      if (shared !== undefined) {
        retargetLoad(state.files.all(), importer, next, shared);
      }
    }
  }
}

export function orderFiles(context: Pinned<CodeLoadContext>, state: Pinned<WalkState>): OrderedFiles {
  const { files, indexOf: indexOf2 } = state;
  const entryPoints = pinned(context.entryPoints());
  const all = entryPoints.all();
  const yes = pinned(new Vec<CodeTarget>());
  const no = pinned(new Vec<CodeTarget>());
  for (const item of all) {
    if (context.runsFirst(item.key)) yes.push(item);
    else no.push(item);
  }
  const codeTargets = yes.all();
  const noCodeTargets = no.all();
  const buildsExecutable = context.inputs.code.buildsExecutable;
  const vec = pinned(new Vec<u32>());
  for (const codeTarget of codeTargets) {
    const k = context.canonicalKey(codeTarget.key);
    vec.push(indexOf2.rows.values.room[indexOf2.find(k)!]);
  }
  for (const noCodeTarget of noCodeTargets) {
    const k = context.canonicalKey(noCodeTarget.key);
    vec.push(indexOf2.rows.values.room[indexOf2.find(k)!]);
  }
  shareModulesAmongTypes(context.host, files.all(), new VecDeque<u32>(vec.moved(), 0), buildsExecutable);
  const roots = pinned(roomy<u32>(entryPoints.length));
  const order = pinned(roomy<u32>(files.length));
  const seen = pinned(vecOf<boolean>(filled<boolean>(files.length, false)));
  const stack = pinned(new Vec<[u32, usize]>());
  for (const entryPoint of entryPoints.all()) {
    const k = context.canonicalKey(entryPoint.key);
    const root = indexOf2.rows.values.room[indexOf2.find(k)!];
    roots.push(root);
    const old = seen.room[root];
    seen.room[root] = true;
    if (!old) {
      files.room[root].target = files.room[root].target.withKey(entryPoint.key);
      stack.push([root, 0]);
    }
    for (;;) {
      const last = stack.length - 1;
      if (stack.length === 0) break;
      const [index, next] = stack.room[last];
      const file = files.room[index];
      const codeTargets = file.codeTargets();
      if (next < codeTargets.length) {
        const target = codeTargets[next];
        const reached = file.targets.room[next];
        stack.room[last] = [stack.room[last][0], stack.room[last][1] + 1];
        const old = seen.room[reached];
        seen.room[reached] = true;
        if (!old) {
          files.room[reached].target = files.room[reached].target.withKey(target.key);
          stack.push([reached, 0]);
        }
      } else {
        order.push(index);
        if (stack.length > 0) stack.pop();
      }
    }
  }
  const entryOf = pinned(vecOf<u32>(filled<u32>(files.length, 0)));
  const orderAll = order.all();
  for (let entry = 0; entry < orderAll.length; entry++) {
    const index = orderAll[entry];
    entryOf.room[index] = entry >>> 0;
  }
  const entries = pinned(roomyRecords<CodeEntry>(order.length));
  const list = mappedList<u32, u32>(roots.all(), item => entryOf.room[item]);
  const ordered = new OrderedFiles(
    entries,
    /* entryPoints */ list,
    roomy<Pinned<GuardedBy2<Pinned<ParsedCodeFile> | null>>>(order.length),
    /* steps */ roomy<Pinned<Vec<boolean>>>(order.length),
  );
  for (const index of order.all()) {
    const file = files.room[index];
    const steps = mappedList<CodeTarget, boolean>(file.codeTargets(), item => item.increasesDepth);
    const targets = pinned(file.targets.taken());
    const all = targets.all();
    for (let i = 0; i < all.length; i++) all[i] = entryOf.room[all[i]];
    ordered.steps.push(steps);
    ordered.entries.push(
      new CodeEntry(
        file.target.key,
        file.target.hostModule,
        FileRole.TypesOnly,
        /* packageDepth */ 0xffffffff,
        targets.moved(),
        /* predictedTypeFiles */ new Vec<[Bytes, boolean]>(),
        /* jsdocImports */ new Vec<[u32, ResolutionMode, u32]>(),
        GuardedBy2.new<Pinned<Loaded> | null>(null).moved(),
        GuardedBy2.new<Pinned<LoadedCode> | null>(null).moved(),
        /* payload */ null,
        /* settings */ null,
        { kind: DeclaredSideEffectsKind.Unspecified },
        /* file */ null,
      ),
    );
    const old = file.parsed;
    file.parsed = null;
    ordered.parsed.push(GuardedBy2.new<Pinned<ParsedCodeFile> | null>(old));
  }
  return ordered;
}

export function computePackageDepths(
  host: CodeHost,
  entries: Lasting<CodeEntry[]>,
  entryPoints: Lasting<u32[]>,
  steps: Lasting<Pinned<Vec<boolean>>[]>,
): Vec<u32> {
  const depths = pinned(vecOf<u32>(filled<u32>(entries.length, 0xffffffff)));
  const queue = pinned(VecDeque.default<[u32, u32]>());
  for (const entryPoint of entryPoints) {
    const entry = entries[entryPoint];
    // An entry point that is only evaluated text is not part of the program. It begins where a file of a package does,
    // so that what the program also loads has the depth that it has without this entry point.
    const depth = bitOf(host.isEvaluatedText(entry.key.path));
    if (depth < depths.room[entryPoint]) {
      depths.room[entryPoint] = depth;
      if (depth === 0) queue.all.insert(queue.head, [entryPoint, depth]);
      else queue.all.push([entryPoint, depth]);
    }
  }
  for (let item = queue.popFront(); item !== null; item = queue.popFront()) {
    const [index, depth] = item;
    if (depths.room[index] !== depth) continue;
    const all = steps[index].all();
    for (let at = 0; at < all.length; at++) {
      const increasesDepth = all[at];
      const target = entries[index].targets.room[at];
      const targetDepth = (depth + bitOf(increasesDepth)) >>> 0;
      if (targetDepth >= depths.room[target]) continue;
      depths.room[target] = targetDepth;
      if (increasesDepth) queue.all.push([target, targetDepth]);
      else queue.all.insert(queue.head, [target, targetDepth]);
    }
  }
  return depths.moved();
}

export class CopiesInSession implements Value {
  constructor(
    readonly settings: Inline<
      Pinned<
        GuardedBy<
          Pinned<HashMap<Pinned<TranspileSettings>, Pinned<TranspileSettings>, typeof OfTranspileSettings>>,
          HashMap<Pinned<TranspileSettings>, Pinned<TranspileSettings>, typeof OfTranspileSettings>
        >
      >
    >,
    readonly packages: Inline<
      Pinned<GuardedBy<Pinned<HashMap<Bytes, EnclosingPackage, typeof OfBytes4>>, HashMap<Bytes, EnclosingPackage, typeof OfBytes4>>>
    >,
    readonly listed: Inline<
      Pinned<GuardedBy<Pinned<HashMap<Bytes, DeclaredSideEffects, typeof OfBytes4>>, HashMap<Bytes, DeclaredSideEffects, typeof OfBytes4>>>
    >,
  ) {}

  static default(): CopiesInSession {
    "use inline";
    return new CopiesInSession(
      GuardedBy.default<
        Pinned<HashMap<Pinned<TranspileSettings>, Pinned<TranspileSettings>, typeof OfTranspileSettings>>,
        HashMap<Pinned<TranspileSettings>, Pinned<TranspileSettings>, typeof OfTranspileSettings>
      >(hashMapHashMapTranspileSettingsTranspileSettingsFxBuildHasherDefault_Default).moved(),
      GuardedBy.default<Pinned<HashMap<Bytes, EnclosingPackage, typeof OfBytes4>>, HashMap<Bytes, EnclosingPackage, typeof OfBytes4>>(
        hashMapHashMapU8sEnclosingPackageFxBuildHasherDefault_Default,
      ).moved(),
      GuardedBy.default<Pinned<HashMap<Bytes, DeclaredSideEffects, typeof OfBytes4>>, HashMap<Bytes, DeclaredSideEffects, typeof OfBytes4>>(
        hashMapHashMapU8sDeclaredSideEffectsFxBuildHasherDefault_Default,
      ).moved(),
    );
  }

  copyToSession(
    this: Pinned<CopiesInSession>,
    context: Pinned<CodeLoadContext>,
    path: Bytes,
    parsed: Pinned<ParsedCodeFile>,
    update: Pinned<EntryUpdate>,
  ): void {
    const session = context.session;
    const analyzed = parsed.code.analyzed;
    const keepSettings = (): Pinned<TranspileSettings> => pinned(analyzed.settings.clone());
    {
      using made = this.settings.lock();
      update.settings = made.unsynchronizedValue.getOrInsertWith(analyzed.settings, () => keepSettings());
    }
    const package_ = analyzed.package_;
    let enclosingPackage: EnclosingPackage | null;
    if (package_ !== null) {
      using made = this.packages.lock();
      enclosingPackage = made.unsynchronizedValue.getOrInsertWith(
        package_.directory,
        () => new EnclosingPackage(sliceIn_U8(package_.directory)),
      );
    } else {
      enclosingPackage = null;
    }
    update.package_ = enclosingPackage;
    const sideEffects = analyzed.sideEffects;
    let declaredSideEffects: DeclaredSideEffects;
    matched: {
      switch (sideEffects.kind) {
        case DeclaredSideEffectsKind.Unspecified:
          declaredSideEffects = { kind: DeclaredSideEffectsKind.Unspecified };
          break matched;
      }
      if (resolverIsFoundWithSideEffects(context.resolver, path)) {
        declaredSideEffects = { kind: DeclaredSideEffectsKind.Unspecified };
        break matched;
      }
      switch (sideEffects.kind) {
        case DeclaredSideEffectsKind.None:
          declaredSideEffects = { kind: DeclaredSideEffectsKind.None };
          break;
        case DeclaredSideEffectsKind.Listed: {
          const directory = sideEffects.directory;
          const patterns = sideEffects.entries;
          using made = this.listed.lock();
          declaredSideEffects = made.unsynchronizedValue.getOrInsertWith(directory, () => {
            const directorySliceIn = sliceIn_U8(directory);
            const all = mappedList<Bytes, Bytes>(patterns, item => sliceIn_U8(item));

            return {
              kind: DeclaredSideEffectsKind.Listed,
              directory: directorySliceIn,
              entries: all.all(),
            };
          });
          break;
        }
      }
    }
    update.sideEffects = declaredSideEffects;
  }
}

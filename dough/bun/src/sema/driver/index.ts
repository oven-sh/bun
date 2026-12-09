"use on demand";
"use among threads";
import {
  Buf,
  concat,
  fourBytes,
  orderOfBytes,
  stripPrefix,
  stripPrefixBytes,
  stripSuffix,
  stripSuffixBytes,
  trimAsciiEnd,
  trimAsciiStart,
} from "../../../rust/buf.ts";
import {
  type Bytes,
  NOTHING,
  bytesNear,
  bytesOf,
  cut,
  endsWithText,
  isAsciiAlphanumeric,
  isSame,
  isText,
  kept,
  startsWithText,
} from "../../../rust/bytes.ts";
import { Ref, USIZE_MAX, caught, holdsFor, orderOf, unreachable } from "../../../rust/core.ts";
import { eqIgnoreAsciiCase, isAsciiCode, orderOfOptions } from "../../../rust/formatting.ts";
import { divCeil, maxU64, minU64, parseU32, saturatingSubU64, usizeOf, usizeOfInt } from "../../../rust/integers.ts";
import { ThrownUsize, allFrom, anyFrom, at2, lastPositionFrom, positionFrom, with2 } from "../../../rust/lists.ts";
import { type One, boxed, oneOf } from "../../../rust/pointers.ts";
import { Records, recordsMade, recordsOf, recordsOver } from "../../../rust/records.ts";
import { nanoseconds } from "../../../rust/system.ts";
import { Pooled, Scoping, makeOnce, numberOfThread, withScope } from "../../../rust/threads.ts";
import {
  Pulled,
  Vec,
  chunkByList,
  filled,
  isSameList,
  madeTimes,
  mappedList,
  only,
  orderOfAll,
  partitionPoint,
  pinned,
  reversePart,
  searchBy,
  sortPart,
  vecOf,
} from "../../../rust/vec.ts";
import { Wide } from "../../../rust/wide.ts";
import { isUtf8 } from "../../../simd/utf8.ts";
import {
  Ordered,
  Relaxed,
  bitOf,
  catchUp,
  ch,
  i64,
  int,
  isWithThreads,
  latin1,
  letters,
  subarray,
  u64,
  waitWhile,
  wakeUp,
  wrapU64,
} from "dough";
import { HELP_CATCH_MEMORY_ISSUES } from "../../bun-core/feature-flags.ts";
import { replaceOwned } from "../../bun-core/index.ts";
import { Destination, printTo } from "../../bun-core/output.ts";
import {
  contains,
  containsChar,
  immutableCountChar,
  immutableLastIndexOfChar,
  indexOf as immutableIndexOf,
  indexOfAny,
  indexOfCharUsize,
  lastIndexOf,
  split,
} from "../../bun-core/string/immutable.ts";
import { utf8LossyLenUtf16 } from "../../bun-core/string/immutable/wtf8-text.ts";
import {
  reverseUsizeCmp,
  u32Cmp,
  usizeAndReverseUsizeCmpOrd2,
  vecExprFlagsDefault,
  vecU8CmpOrd,
  vecUsizeAndArcVecU8Default,
  vecUsizeDefault,
} from "../../common/answers.ts";
import { OfBuf, type OfBufAndU32AndBooleanAndBoolean, OfBytes4, OfU32, OfUsize } from "../../common/manuals.ts";
import { dropDisk } from "../../common/members.ts";
import { ThrownU32, ThrownVecConfigError } from "../../common/records.ts";
import { OF_TEXT_TABLE } from "../../common/tables.ts";
import { type Cow, CowKind, OfCowU8s, cowDefault_739, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { put } from "../../model/alloc/collections/btree/map.ts";
import { BTreeSet } from "../../model/alloc/collections/btree/set.ts";
import { alloc } from "../../model/alloc/mimalloc-arena.ts";
import { ExtractIf } from "../../model/alloc/vec/extract-if.ts";
import { trimEndWith, trimStartWith } from "../../model/bstr/ext-slice.ts";
import type { DynAny } from "../../model/core/any.ts";
import type { Duration } from "../../model/core/time.ts";
import { getThreadCount } from "../../model/core/util.ts";
import { threadPoolEachWhile } from "../../model/index.ts";
import "../../model/rustc-hash.ts";
import {
  PoolOfChecksGet,
  askIdleThreads,
  forEachParallelInRuns,
  isPoolThread,
  runWithStackOfLastRound,
  runsRegionsInline,
  scheduleHelpers,
} from "../../model/sema-driver.ts";
import { takeRanOutOfStack } from "../../model/sema/check.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { Difference, HashSet, IntoIter, Iter } from "../../model/std/collections/hash/set.ts";
import { builderSpawnScopedApart } from "../../model/std/thread/builder.ts";
import type { ThreadId } from "../../model/std/thread/id.ts";
import { LocalKey } from "../../model/std/thread/local.ts";
import { scopeLater } from "../../model/std/thread/scoped.ts";
import type { Instant } from "../../model/std/time.ts";
import { canResolveBeneath } from "../../model/sys/linux-syscall.ts";
import { waitHere } from "../../model/threading/futex.ts";
import { threadPoolAvailableThreads } from "../../model/threading/thread-pool.ts";
import { pathBufferPoolGet } from "../../paths/path-buffer-pool.ts";
import { Interner } from "../atom.ts";
import { findCommonjsIndicator, threadCachesTake as bindThreadCachesTake } from "../bind/index.ts";
import { type DiagnosticClass, diagnosticClassOfCode, diagnosticClassStricter } from "../check/aot/diagnostic-class.ts";
import { type DiagnosticSubject, DiagnosticSubjectKind, diagnosticSubjectOr } from "../check/aot/diagnostic-subject.ts";
import { setFilesLeftToLoader, setLeftOutBodies } from "../check/aot/left-out-bodies.ts";
import { beginStackBudget, beginTask, setHasLittleMemory, takeNeedsStackOfLastRound } from "../check/check-source-file.ts";
import {
  RefusedInstantiations,
  allowRefusedInstantiationsOfNextFile,
  canRecheckEarly as commitCanRecheckEarly,
  commitAfterFile,
  computeRefusedInstantiations,
  cyclesEnteredIsEmpty,
  cyclesEnteredLen,
  cyclesEnteredRetainWithinReachOf,
  discardUntilRecheck,
  endTaskAfterCommits,
  enterCyclesAgain,
  hasUnsharedVariances,
  intoSpare,
  leaveDepthLimitUnreported,
  mostLoggedBetweenIdleMoments as commitMostLoggedBetweenIdleMoments,
  recordCyclesEntered,
  seeCommits,
  setFirstInOrder,
  setFirstInRound,
  takeCyclesEntered,
  takeUndecidedVariances,
  takeUnresolvedCycle,
  waitsForImports,
  wasDiscarded as commitWasDiscarded,
} from "../check/commit.ts";
import { type Checked, beginQuestions, checkFile, checkIncludedFiles } from "../check/errors.ts";
import { reportsSemanticErrors } from "../check/errors-js.ts";
import { type Explained, MessageChain, type RelatedExplained } from "../check/explain.ts";
import type { Checker } from "../check/flow.ts";
import {
  Program,
  type Query,
  Requested,
  type Spare,
  deepestStack as check_DeepestStack,
  ranOutOfStack,
  setRequested,
} from "../check/index.ts";
import { computeEcmaLineStarts } from "../check/spans.ts";
import {
  ConfigError,
  type Project,
  type ProjectReference,
  findConfig,
  findConfigFile,
  findConfigOfPackage,
  loadOverriding,
  mergeCompilerOptions,
  resolveConfigFileNameOfProjectReference,
  withoutConfig,
} from "../config.ts";
import { choices, fromText, invalidEnumType, isFilePath, possibleOption } from "../config-options.ts";
import { CompilerOption, type FileWork, fileOfRelated } from "./compile.ts";
import { takeBunTypesBelow } from "./compile/load.ts";
import { PartsOfVisit } from "./compile/parts.ts";
import { isAboutBunTypes } from "./format.ts";
import { BUNDLED_LIBS, type BundledLibs, Disk, DiskAsHost, Provided, fileFromArgument, fromArgument, fromNative, readAt } from "./host.ts";
import { FileKind, fileInForgetNodeTables, fileInHasParseOrGrammarDiagnostics, fileInMayHaveJavascriptDiagnostics } from "../hir.ts";
import { type Json, JsonKind, jsonAsBool, jsonAsObject, jsonAsStr, jsonClone, jsonEq, jsonGet } from "../json.ts";
import { Category, format, message } from "../messages.ts";
import type { FileInInArena } from "../node.ts";
import { threadCachesTake as parserSummarizeThreadCachesTake } from "../parser/summarize.ts";
import {
  COMPARE_PATHS_CASE_SENSITIVE,
  type FileId,
  Files,
  type GlobalName,
  IN_CONFIGURATION,
  OfFileId,
  Run,
  type Sym,
  declarationEmitOutputFilePath,
  fileIdHash,
  hasLibraries,
  ownEmitOutputFilePath,
} from "../program.ts";
import { filesExplainFiles } from "../program/explain-files.ts";
import {
  ReadingTask,
  ReadingWithoutKeeping,
  filesIsTreeGone,
  filesIsTreeKept,
  filesLetNoMoreTreesGo,
  filesNoteCommit,
} from "../program/retire.ts";
import {
  DynHost,
  type FileStamp,
  INSTALLED_MAJOR,
  ModuleDetection,
  type Options,
  type ParseOptions,
  ProjectFile,
  ProjectFiles,
  type ScriptKind,
  ancestors,
  containsPath,
  displayedPath,
  extendedConfig,
  fileStamp,
  getRelativePathFromDirectory,
  inside,
  isDeclarationFileName,
  isJavascript as resolveIsJavascript,
  isJavascriptFile,
  isRelative,
  isSamePath,
  isSeenByEveryFile,
  isSeenInPart,
  join,
  logStepsOfLoad,
  outputDeclarationFileName,
  parentDirectory,
  readPartSeenByEveryFile,
  runWithCurrentHelpers,
  sharedPaths,
  toPath,
  toPathIn,
  typescriptPath,
} from "../resolve.ts";
import { AOT_CONDITION } from "../resolve/code/options.ts";
import { Session } from "../session.ts";
import { SUPPORTED_EXTENSIONS_CTS_ETC, SUPPORTED_EXTENSIONS_MTS_ETC, SUPPORTED_EXTENSIONS_TS_ETC_2 } from "../tables.ts";
import {
  ShardedMap,
  ShardedMapOfBytes,
  sharedSortBy,
  sharedSortBy2,
  sharedSortByCachedKey,
  sharedSortByKey,
  sharedSortByKey2,
  sharedSortUnstable10,
  sharedSortUnstable_Usize,
  sharedSortUnstable_VecU8AndUsize,
  sharedSort_Incomplete,
} from "../util.ts";
import { type Problem, verifyProjectReferences } from "../verify.ts";
import { Condition } from "../../threading/condition.ts";
import { GuardedBy, GuardedBy2 } from "../../threading/guarded.ts";
import { DEFAULT_THREAD_STACK_SIZE } from "../../threading/thread-pool.ts";
import { POOL, create } from "../../threading/work-pool.ts";
import { type FxHasher, fxBuildHasherBuildHasher } from "../../model/rustc-hash.ts";
import type { ComponentsComponent } from "../components.ts";
import { BUN_JSC_LOGAOTPHASETIMES } from "../../bun-core/env-var.ts";

export abstract class ListedProjects {
  abstract of(a: Bytes, b: boolean): Lasting<Pinned<Buf>[]>;
}

const ASK_TO_JOIN_AT_FIRST: ((a: usize) => void) | null | undefined = undefined;

let ASK_TO_JOIN_HERE: PerThread<Pinned<LocalKey<((a: usize) => void) | null | undefined>> | null> = null;

function ASK_TO_JOIN(): Pinned<LocalKey<((a: usize) => void) | null | undefined>> {
  return (ASK_TO_JOIN_HERE ??= pinned(new LocalKey<((a: usize) => void) | null | undefined>(ASK_TO_JOIN_AT_FIRST)));
}

const CANNOT_FIND_MODULE: Bytes = letters("Cannot find module or type declarations for side-effect import of '");

const COMPILER_OPTION_FROM_FLAG_TABLE: Lasting<Bytes[]> = [letters("all"), letters("init"), letters("version")];

const DEPENDENCIES_NOT_INSTALLED_TABLE: Lasting<Bytes[]> = [
  letters("dependencies"),
  letters("devDependencies"),
  letters("peerDependencies"),
  letters("optionalDependencies"),
];

const WRITTEN_AS_JAVASCRIPT: [[Bytes, Lasting<Bytes[]>], [Bytes, Lasting<Bytes[]>], [Bytes, Lasting<Bytes[]>], [Bytes, Lasting<Bytes[]>]] =
  [
    [letters(".js"), SUPPORTED_EXTENSIONS_TS_ETC_2],
    [letters(".jsx"), [letters(".tsx")]],
    [letters(".mjs"), SUPPORTED_EXTENSIONS_MTS_ETC],
    [letters(".cjs"), SUPPORTED_EXTENSIONS_CTS_ETC],
  ];

const FIND_LISTED_FILE_TABLE: Lasting<[Bytes, Lasting<Bytes[]>][]> = [
  WRITTEN_AS_JAVASCRIPT[0],
  WRITTEN_AS_JAVASCRIPT[1],
  WRITTEN_AS_JAVASCRIPT[2],
  WRITTEN_AS_JAVASCRIPT[3],
];

const LEFT_BEFORE_AT_FIRST: usize = 0;

let LEFT_BEFORE_HERE: PerThread<Pinned<LocalKey<usize>> | null> = null;

function LEFT_BEFORE(): Pinned<LocalKey<usize>> {
  return (LEFT_BEFORE_HERE ??= pinned(new LocalKey<usize>(LEFT_BEFORE_AT_FIRST)));
}

class WithOutputsAsHost extends DynHost {
  constructor(readonly it: Pinned<WithOutputs>) {
    super();
  }

  read(a: Bytes): Cow<Bytes, Pinned<Buf>> | null {
    return this.it.read(a);
  }

  readSource(a: Bytes): Cow<Bytes, Pinned<Buf>> {
    return this.it.readSource(a);
  }

  isSeenInPart(a: Bytes): boolean {
    return isSeenInPart<Pinned<WithOutputs>>(this.it, a);
  }

  readPartSeenByEveryFile(a: Bytes): Cow<Bytes, Pinned<Buf>> {
    return readPartSeenByEveryFile<Pinned<WithOutputs>>(this.it, a);
  }

  isSeenByEveryFile(a: Bytes, b: u32): boolean {
    return isSeenByEveryFile<Pinned<WithOutputs>>(this.it, a, b);
  }

  origin(a: Bytes): usize {
    return this.it.origin(a);
  }

  takeUnreadable(): Pinned<Vec<Pinned<Buf>>> {
    return pinned(this.it.takeUnreadable());
  }

  fileStamp(a: Bytes): FileStamp | null {
    return fileStamp<Pinned<WithOutputs>>(this.it, a);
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
    return extendedConfig<Pinned<WithOutputs>>(this.it, a);
  }

  cacheExtendedConfig(a: Bytes, b: () => DynAny): void {}

  sharedPaths(a: Pinned<Vec<[Pinned<Buf>, Pinned<Vec<Pinned<Buf>>>]>>): Pinned<Vec<[Pinned<Buf>, Pinned<Vec<Pinned<Buf>>>]>> {
    return sharedPaths<Pinned<WithOutputs>>(this.it, a);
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
    return this.it.endsTheProcess(a);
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
    return logStepsOfLoad<Pinned<WithOutputs>>(this.it);
  }

  ioPool(): true | null {
    return this.it.ioPool();
  }
}

function dropExtractIfVecU8Fn(extractIf: Pinned<ExtractIf<Pinned<Buf>, Pulled<Pinned<Buf>>, Pinned<Buf>>>): void {
  const cursor = extractIf.rest;
  while (!!cursor.has()) {
    const item = cursor.take();
    extractIf.kept.push(item);
  }
}

function getAskedOfHelpers(helpers: Helpers): usize {
  switch (helpers.kind) {
    case HelpersKind.Fitted:
      return helpers.asked;
    default:
      unreachable();
  }
}

function getLeftOfHelpers(helpers: Helpers): usize {
  switch (helpers.kind) {
    case HelpersKind.Idle:
      return helpers.left;
    default:
      unreachable();
  }
}

function withAskedOfHelpers(helpers: Helpers, value: usize): Helpers {
  switch (helpers.kind) {
    case HelpersKind.Fitted:
      return { kind: HelpersKind.Fitted, fitted: helpers.fitted, began: helpers.began, asked: value, most: helpers.most };
    default:
      unreachable();
  }
}

/**
 * The caches that a check's worker threads reuse from one file to the next. The threads belong to the pool and outlive
 * the check, so the caches are owned here. A thread holds its set for the duration of a parallel region and gets the
 * same set back in the next one. If a set moved from thread to thread, it would be grown and freed by a different
 * thread than the one that allocated it, and the allocator defers such frees.
 */
export class ThreadCaches implements Value {
  constructor(readonly idle: Pinned<GuardedBy<Pinned<Buf>, Buf>>) {}

  static default(): ThreadCaches {
    return new ThreadCaches(GuardedBy.default_2(vecExprFlagsDefault));
  }

  /**
   * Frees the buffers of the parser and the binder, which have the capacity of the largest file a thread has loaded.
   * Call outside a parallel region.
   */
  dropParserCaches(): void {
    timesDropped++;
    dropCachesIfAsked();
  }
}

let timesDropped: ForAll<int> = 0;

let timesDroppedHere: PerThread<int> = 0;

/** The other threads follow when they're next given work. */
function dropCachesIfAsked(): void {
  if (timesDroppedHere === timesDropped) return;
  timesDroppedHere = timesDropped;
  parserSummarizeThreadCachesTake();
  bindThreadCachesTake();
}

/**
 * The allocator retains a thread's free pages for that thread, and only that thread can release them. Each thread of
 * `pool` does so when it's next idle, like the bundler's `ThreadPool.drop`.
 */
function releaseFreePagesOf(isRegionPool: boolean): void {
  "use inline";
}

/**
 * Like `forEachParallelInRuns`, while the calling thread runs `meanwhile`. A thread for which
 * `runsRegionsInline` is true runs `meanwhile` afterwards.
 */
export function forEachParallelWhile(
  caches: ThreadCaches,
  threads: usize,
  count: usize,
  run: usize,
  work: (a: usize) => void,
  meanwhile: () => void,
): void {
  if (count === 0 || runsRegionsInline() || isPoolThread()) {
    forEachParallelInRuns(caches, threads, count, run, work);
    meanwhile();
    return;
  }
  const region = pinned(Region.new(caches, count, run, work));
  const runners = pinned(vecOf(filled<true>(Math.min(Math.max(threads, 1), divCeil(count, run)), true)));
  if (dedicatedPool() === null) {
    makeOnce(POOL, 0, () => {
      create();
      return true as true | null;
    });
    catchUp();
  }
  threadPoolEachWhile(
    true,
    (given, given2, given3) => {
      region.workOff();
    },
    runners.all(),
    () => {
      firstPanicCatch(meanwhile);
    },
  );
}

/**
 * Like `forEachParallelInRuns`, on the calling thread and on at most `helpers` pool threads. The calling thread
 * starts immediately, and at the end waits until each of the others has looked for work.
 */
export function forEachWithHelpers(caches: ThreadCaches, helpers: usize, count: usize, run: usize, work: (a: usize) => void): void {
  const helpers2 = Math.min(helpers, Math.max(divCeil(count, run) - 1, 0));
  const helpers3 = helpers2 === 0 ? 0 : runsRegionsInline() ? 0 : helpers2;
  const region = pinned(Region.new(caches, count, run, work));
  if (isPoolThread()) {
    region.workOffWithIdleThreads(helpers3);
  } else {
    if (dedicatedPool() === null) {
      makeOnce(POOL, 0, () => {
        create();
        return true;
      });
      catchUp();
    }
    threadPoolEachWhile(
      true,
      (given, given2, given3) => {
        region.workOff();
      },
      vecOf(filled<true>(helpers3, true)).all(),
      () => {
        region.workOff();
      },
    );
  }
}

export function forEachFitted(
  caches: ThreadCaches,
  fitted: Pinned<FittedThreads>,
  threads: usize,
  count: usize,
  run: usize,
  work: (a: usize) => void,
  meanwhile: () => void,
): void {
  const most = Math.min(Math.max(threads, 1), Math.max(divCeil(count, run), 1));
  const first = Math.min(fitted.threads(), most);
  if (first === most || runsRegionsInline() || isPoolThread()) {
    forEachParallelWhile(caches, first, count, run, work, meanwhile);
    return;
  }
  const region = pinned(Region.new(caches, count, run, work));
  const joinable = pinned(
    new JoinableRegion(region, 0, { kind: HelpersKind.Fitted, fitted, began: nanoseconds(true), asked: first, most }),
  );
  {
    using made = fitted.regions.lock();
    made.unsynchronizedValue.push(joinable);
  }
  JoinableRegion.askForThreads(joinable, region, fitted.threads());
  if (dedicatedPool() === null) {
    makeOnce(POOL, 0, () => {
      create();
      return true as true | null;
    });
    catchUp();
  }
  threadPoolEachWhile(
    true,
    (given, given2, given3): void => {
      region.workOffAsking((own): void => {
        JoinableRegion.ask(joinable, region, own);
      });
    },
    vecOf(filled<true>(first, true)).all(),
    (): void => {
      firstPanicCatch(meanwhile);
    },
  );
  {
    using made = fitted.regions.lock();
    made.unsynchronizedValue.retain((it: Pinned<JoinableRegion>): boolean => it !== joinable);
  }
  joinable.closeAndWaitForHelpers();
}

/**
 * Like `forEachParallelInRuns`, on the calling thread, which runs a program, and on the other threads of that
 * program's share. Spare threads join whenever there are any, until the work runs out.
 */
export function forEachWithShare(caches: ThreadCaches, shares: Pinned<Shares>, count: usize, run: usize, work: (a: usize) => void): void {
  const region = pinned(Region.new(caches, count, run, work));
  if (runsRegionsInline() || isPoolThread()) {
    region.workOff();
    return;
  }
  const helpers = shares.helpersOfThisThread();
  if (dedicatedPool() === null) {
    makeOnce(POOL, 0, () => {
      create();
      return true;
    });
    catchUp();
  }
  threadPoolEachWhile(
    true,
    (given, given2, given3) => {
      region.workOff();
    },
    vecOf(filled<true>(Math.min(helpers, Math.max(divCeil(count, run) - 1, 0)), true)).all(),
    () => {
      region.workOffWithSpareThreads(shares);
    },
  );
}

/**
 * How a request's threads are divided among its programs while several of them run at the same time. Each program runs
 * on its own thread, which loads and checks it, and has a fixed number of other threads to help.
 */
export class Shares implements Value {
  readonly spareAt: Inline<Lasting<int[]>, 1>;

  get spare(): int {
    return this.spareAt[0];
  }

  set spare(x: int) {
    this.spareAt[0] = x;
  }

  constructor(
    readonly state: Inline<Pinned<GuardedBy<Pinned<SharesState>, SharesState>>>,
    readonly hasChanged: Condition,
    /**
     * Threads with nothing to do, which any program may borrow. Taking one back doesn't wait for the borrower, so this
     * can be negative.
     */
    spare: int,
  ) {
    this.spareAt = [spare];
  }

  static new(threads: usize, programs: usize): Shares {
    "use inline";
    return new Shares(
      GuardedBy.new<Pinned<SharesState>, SharesState>(
        new SharesState(/* free */ threads, /* served */ 0, programs, /* helpers */ new Vec<[u32, usize]>()),
      ).moved(),
      Condition.new(),
      0,
    );
  }

  /**
   * Takes the share of program number `turn`. Waits until the programs before it have their shares and `threads` are
   * free.
   */
  take(this: Pinned<Shares>, turn: usize, threads: usize): void {
    const state = this.state.lock();
    let stateLives = true;
    try {
      while (state.unsynchronizedValue.served !== turn || state.unsynchronizedValue.free < threads) this.hasChanged.waitGuarded(state);
      state.unsynchronizedValue.free -= threads;
      state.unsynchronizedValue.served++;
      if (state.unsynchronizedValue.served === state.unsynchronizedValue.programs) {
        const old = state.unsynchronizedValue.free;
        state.unsynchronizedValue.free = 0;
        this.lend(old);
      }
      stateLives = false;
      state.drop();
      this.hasChanged.notifyAll();
      return;
    } finally {
      if (stateLives) state.drop();
    }
  }

  giveBack(this: Pinned<Shares>, threads: usize): void {
    const state = this.state.lock();
    let stateLives = true;
    try {
      if (state.unsynchronizedValue.served === state.unsynchronizedValue.programs) {
        this.lend(threads);
        return;
      }
      state.unsynchronizedValue.free += threads;
      stateLives = false;
      state.drop();
      this.hasChanged.notifyAll();
      return;
    } finally {
      if (stateLives) state.drop();
    }
  }

  lend(this: Pinned<Shares>, threads: usize): void {
    "use inline";
    let was = this.spareAt[0];
    let isDone = false;
    while (!isDone) {
      const old = Relaxed.compareExchange(this.spareAt, 0, was, was + threads);
      isDone = old === was;
      was = old;
    }
  }

  takeBack(this: Pinned<Shares>, threads: usize): void {
    "use inline";
    let was = this.spareAt[0];
    let isDone = false;
    while (!isDone) {
      const old = Relaxed.compareExchange(this.spareAt, 0, was, was - threads);
      isDone = old === was;
      was = old;
    }
  }

  /** Returns how many it got, at most `wanted`. The borrower lends each one again when it's done with it. */
  borrow(this: Pinned<Shares>, wanted: usize): usize {
    if (wanted === 0 || this.spareAt[0] <= 0) return 0;
    let borrowed: int = 0;
    let spare = this.spareAt[0];
    let isDone = false;
    while (!isDone) {
      borrowed = Math.min(Math.max(spare, 0), wanted);
      const old = Relaxed.compareExchange(this.spareAt, 0, spare, spare - borrowed);
      isDone = old === spare;
      spare = old;
    }
    return usizeOfInt(borrowed);
  }

  helpersOfThisThread(this: Pinned<Shares>): usize {
    const thread = numberOfThread();
    using state = this.state.lock();
    const found = state.unsynchronizedValue.helpers.all().find(item => item[0] === thread) ?? null;
    return found !== null ? found[1] : 0;
  }
}

class SharesState implements Value {
  constructor(
    /** The threads that don't belong to any program. Once every program has its share, they're spare. */
    public free: usize,
    /**
     * Number of programs that have their share. They get it in turn, so that small ones don't keep a large one
     * waiting.
     */
    public served: usize,
    readonly programs: usize,
    /** The thread that runs a program, and the number of helper threads that program has. */
    readonly helpers: Inline<Pinned<Vec<[ThreadId, usize]>>>,
  ) {}

  moved(): SharesState {
    return new SharesState(this.free, this.served, this.programs, this.helpers.moved());
  }
}

/** Until it's dropped, the calling thread runs a program that has `helpers` other threads. */
class RunsHere implements Value {
  constructor(public value: Pinned<Shares>) {}

  static new(shares: Pinned<Shares>, helpers: usize): RunsHere {
    const thread = numberOfThread();
    {
      using made = shares.state.lock();
      made.unsynchronizedValue.helpers.push([thread, helpers]);
    }
    return new RunsHere(shares);
  }

  drop(this: Pinned<RunsHere>): void {
    const thread = numberOfThread();
    using made = this.value.state.lock();
    made.unsynchronizedValue.helpers.retain(it => it[0] !== thread);
  }

  [Symbol.dispose](this: Pinned<RunsHere>): void {
    "use inline";
    this.drop();
  }
}

const DEDICATED_POOL: Lasting<(true | null)[]> = only<true | null>(null);

const LOWERING_POOL: Lasting<(true | null)[]> = only<true | null>(null);

export function dedicatedPool(): true | null {
  "use inline";
  const isSet = LOWERING_POOL[0] !== null;
  catchUp();
  if (isSet) return LOWERING_POOL[0]!;
  const isSet2 = DEDICATED_POOL[0] !== null;
  catchUp();
  return isSet2 ? DEDICATED_POOL[0]! : null;
}

/**
 * The parser nests as deep as on a thread of Bun's pool. The binder, the checker, hundreds of rules and the printers
 * then walk the tree recursively, each with its own frame size, so their threads get eight times that stack. Untouched
 * stack costs no memory.
 */
export const WORKER_STACK_SIZE: u32 = 8 * DEFAULT_THREAD_STACK_SIZE;

export const INLINE_REGION_THREADS: Pinned<GuardedBy<Pinned<Vec<ThreadId>>, never>> = GuardedBy.new<Pinned<Vec<ThreadId>>, never>(
  pinned(new Vec<u32>()),
);

/** Like `run_regions_inline_on_this_thread`, until `work` returns. */
export function runRegionsInlineDuring(work: () => void): void {
  const thread = numberOfThread();
  {
    using made = INLINE_REGION_THREADS.lock();
    made.unsynchronizedValue.push(thread);
  }
  using reset = pinned(new Reset(thread));
  work();
}

class Reset implements Value {
  constructor(public value: ThreadId) {}

  drop(this: Pinned<Reset>): void {
    using threads = INLINE_REGION_THREADS.lock();
    const all = threads.unsynchronizedValue.all();
    const at = lastPositionFrom(0, all.length, i => all[i] === this.value);
    if (at !== null) threads.unsynchronizedValue.swapRemoveNumber(at);
  }

  [Symbol.dispose](this: Pinned<Reset>): void {
    "use inline";
    this.drop();
  }
}

/** Like `useDedicatedPool`, with `LOWERING_STACK_SIZE`, whatever pool the process has made before. */
export function usePoolForLowering(name: string): void {
  makeOnce(LOWERING_POOL, 0, () => {
    getThreadCount();
    canResolveBeneath();
    if (!FITS_THREADS_TO_SOURCES[0]) {
      const made = CHOSEN_THREADS.lock();
      try {
      } finally {
        made.drop();
      }
    }
    return true;
  });
  catchUp();
}

const FITS_THREADS_TO_SOURCES: Lasting<boolean[]> = only<boolean>(false);

const SOURCE_BYTES_READ: Lasting<usize[]> = only<usize>(0);

/** The sum over the builds that chose and have not ended. 0: nobody chose. */
const CHOSEN_THREADS: Pinned<GuardedBy2<usize>> = GuardedBy2.new<usize>(0);

/** A thread that joins a build touches megabytes of its own first, which takes about two milliseconds. */
const SOURCE_BYTES_PER_THREAD: usize = 32 << 10;

/** From now on the dedicated pool starts no more threads than there is source text for: `THREADS_FOR_ANY_PROGRAM`, and one more for every `SOURCE_BYTES_PER_THREAD` reported to `didReadSource` since this call. */
export function fitThreadsToSources(): ChosenThreads {
  let was: usize = Ordered.load(BUILDS_NOW, 0);
  let isDone = false;
  while (!isDone) {
    const old = Ordered.compareExchange(BUILDS_NOW, 0, was, was + 1);
    isDone = old === was;
    was = old;
  }
  SOURCE_BYTES_READ[0] = 0;
  FITS_THREADS_TO_SOURCES[0] = true;
  const pool = dedicatedPool();
  if (pool !== null) {
  }
  return new ChosenThreads(0);
}

/**
 * The threads of a build whose thread count somebody chose, or 0 if nobody did. The builds of a process share the dedicated pool: it starts no more
 * threads than those that have not ended chose together.
 */
export class ChosenThreads implements Value {
  constructor(public count: usize) {}

  /** Undoes `fitThreadsToSources`. */
  static new(count: usize): ChosenThreads {
    let was: usize = Ordered.load(BUILDS_NOW, 0);
    let isDone = false;
    while (!isDone) {
      const old = Ordered.compareExchange(BUILDS_NOW, 0, was, was + 1);
      isDone = old === was;
      was = old;
    }
    FITS_THREADS_TO_SOURCES[0] = false;
    using chosen = CHOSEN_THREADS.lock();
    chosen.unsynchronizedValue += count;
    const pool = dedicatedPool();
    return new ChosenThreads(count);
  }

  drop(this: Pinned<ChosenThreads>): void {
    if (this.count === 0) return;
    using chosen = CHOSEN_THREADS.lock();
    chosen.unsynchronizedValue -= this.count;
    const pool = dedicatedPool();
    if (pool !== null && chosen.unsynchronizedValue !== 0) return;
  }

  [Symbol.dispose](this: Pinned<ChosenThreads>): void {
    "use inline";
    this.drop();
  }
}

/** The dedicated pool may have `count` threads, whatever the source text read so far has allowed. */
export function allowThreads(count: usize): void {
  const pool = dedicatedPool();
  if (pool !== null) return;
}

/** Call this for each of the program's own files, not for those that are part of every build. */
export function didReadSource(bytes: usize): void {
  if (!FITS_THREADS_TO_SOURCES[0]) return;
  let before: usize = SOURCE_BYTES_READ[0];
  let isDone = false;
  while (!isDone) {
    const old = Relaxed.compareExchange(SOURCE_BYTES_READ, 0, before, before + bytes);
    isDone = old === before;
    before = old;
  }
  if (Math.trunc(before / SOURCE_BYTES_PER_THREAD) === Math.trunc((before + bytes) / SOURCE_BYTES_PER_THREAD)) return;
  const pool = dedicatedPool();
  if (pool !== null) return;
}

/**
 * Call between two steps of a run. Threads that have become idle since the run began join the region, which they
 * otherwise do only before the next run.
 */
function askIdleThreadsToJoin(): void {
  "use inline";
  const localkey = ASK_TO_JOIN();
  const ask: ((a: usize) => void) | null | undefined = localkey.value;
  if (ask !== undefined) ask!(0);
}

/** State shared by the threads of `forEachParallelInRuns`. */
export class Region implements Value {
  readonly nextAt: Inline<Lasting<usize[]>, 1>;

  get next(): usize {
    return this.nextAt[0];
  }

  set next(x: usize) {
    this.nextAt[0] = x;
  }

  constructor(
    readonly caches: ThreadCaches,
    next: usize,
    readonly count: usize,
    readonly run: usize,
    readonly work: (a: usize) => void,
  ) {
    this.nextAt = [next];
  }

  static new(caches: ThreadCaches, count: usize, run: usize, work: (a: usize) => void): Region {
    return new Region(caches, /* next */ 0, count, run, work);
  }

  /**
   * `workOff` on the calling thread, which at most `helpers` pool threads with nothing else to do join: those that
   * are idle now, and those that become idle while there are runs left.
   */
  workOffWithIdleThreads(this: Pinned<Region>, helpers: usize): void {
    if (helpers === 0) {
      this.workOff();
      return;
    }
    let joinable: Pinned<JoinableRegion> | null = null as Pinned<JoinableRegion> | null;
    this.workOffAsking(own => {
      if (joinable === null) {
        if (dedicatedPool() === null) {
          makeOnce(POOL, 0, () => {
            create();
            return true as true | null;
          });
          catchUp();
        }
        if (threadPoolAvailableThreads() === 0) return;
      }
      if (joinable === null) {
        joinable = null as Pinned<JoinableRegion> | null;
        joinable = new JoinableRegion(this, 0, { kind: HelpersKind.Idle, left: helpers });
      }
      const joinable2 = joinable!;
      JoinableRegion.ask(joinable2, this, own);
    });
    const joinable2 = joinable;
    if (joinable2 !== null) joinable2.closeAndWaitForHelpers();
  }

  runsLeft(this: Pinned<Region>): usize {
    "use inline";
    const claimed = this.nextAt[0];
    return divCeil(Math.max(this.count - claimed, 0), this.run);
  }

  /** `workOff` that calls `ask(1)` before each run. A run that takes long calls `ask(0)` with `askIdleThreadsToJoin`. */
  workOffAsking(this: Pinned<Region>, ask: (a: usize) => void): void {
    "use inline";
    const erased: ((a: usize) => void) | null = ask;
    const localkey = ASK_TO_JOIN();
    const outer = localkey.value;
    localkey.value = erased;
    for (;;) {
      ask(1);
      if (!this.worksOnNextRun()) break;
    }
    const localkey2 = ASK_TO_JOIN();
    localkey2.value = outer;
  }

  /** `workOff`, for a thread that already has its caches. Before each run it looks for spare threads to help. */
  workOffWithSpareThreads(this: Pinned<Region>, shares: Pinned<Shares>): void {
    for (;;) {
      const claimed = this.nextAt[0];
      const runsLeft = divCeil(Math.max(this.count - claimed, 0), this.run);
      const helpers = shares.borrow(Math.max(runsLeft - 1, 0));
      if (helpers > 0) {
        if (dedicatedPool() === null) {
          makeOnce(POOL, 0, () => {
            create();
            return true;
          });
          catchUp();
        }
        threadPoolEachWhile(
          true,
          (given, given2, given3) => {
            this.workOff();
            shares.lend(1);
          },
          vecOf(filled<true>(helpers, true)).all(),
          () => {
            this.workOffWithSpareThreads(shares);
          },
        );
        return;
      }
      if (!this.worksOnNextRun()) return;
    }
  }

  workOff(this: Pinned<Region>): void {
    dropCachesIfAsked();
    while (this.worksOnNextRun()) {}
  }

  /** False: no run is left. */
  worksOnNextRun(this: Pinned<Region>): boolean {
    const given = this.run;
    let was: usize = this.nextAt[0];
    let isDone = false;
    while (!isDone) {
      const old = Relaxed.compareExchange(this.nextAt, 0, was, was + given);
      isDone = old === was;
      was = old;
    }
    const from = was;
    if (from >= this.count) return false;
    const hasReturned = firstPanicCatch(() => {
      const end = Math.min(from + this.run, this.count);
      for (let i = from; i < end; i++) this.work(i);
    });
    if (!hasReturned) {
      const given = this.count;
      this.nextAt[0] = given;
    }
    return hasReturned;
  }
}

/** Returns whether `run` returned. */
function firstPanicCatch(run: () => void): boolean {
  "use inline";
  run();
  return true;
}

const BUILDS_NOW: Lasting<usize[]> = only<usize>(0);

/** A region that pool threads may join until it's closed. */
export class JoinableRegion implements Value {
  readonly stateAt: Inline<Lasting<u32[]>, 1>;

  get state(): u32 {
    return this.stateAt[0];
  }

  set state(x: u32) {
    this.stateAt[0] = x;
  }

  constructor(
    /** Valid while `state` counts a helper: the thread that started the region waits until it counts none. */
    readonly region: Pinned<Region> | null,
    /** `JoinableRegion.IS_CLOSED`, plus `JoinableRegion.ONE_HELPER` for each helper that is at work. */
    state: u32,
    public helpers: Helpers,
  ) {
    this.stateAt = [state];
  }

  static help(self: Pinned<JoinableRegion>): void {
    let state: u32 = Ordered.load(self.stateAt, 0);
    let isDone = false;
    while (!isDone) {
      if ((state & JOINABLE_REGION_IS_CLOSED) !== 0) break;
      const old = Ordered.compareExchange(self.stateAt, 0, state, (state + JOINABLE_REGION_ONE_HELPER) >>> 0);
      isDone = old === state;
      state = old;
    }
    const joined: u32 | ThrownU32 = isDone ? state : new ThrownU32(state);
    if (joined instanceof ThrownU32) return;
    const region = self.region!;
    region.workOffAsking(own => {
      JoinableRegion.ask(self, region, own);
    });
    const old = Relaxed.or(self.stateAt, 0, JOINABLE_REGION_IS_CLOSED);
    const before = Relaxed.sub(self.stateAt, 0, JOINABLE_REGION_ONE_HELPER);
    if (before === (JOINABLE_REGION_IS_CLOSED | JOINABLE_REGION_ONE_HELPER)) {
      if (isWithThreads()) wakeUp(self.stateAt, 0, Math.min(1, 0x7fffffff));
    }
  }

  closeAndWaitForHelpers(this: Pinned<JoinableRegion>): void {
    const old = Relaxed.or(this.stateAt, 0, JOINABLE_REGION_IS_CLOSED);
    for (;;) {
      const state = Ordered.load(this.stateAt, 0);
      if (state === JOINABLE_REGION_IS_CLOSED) return;
      if (isWithThreads()) waitWhile(this.stateAt, 0, state, -1n);
      else waitHere(this.stateAt, state);
    }
  }

  /** Asks for helpers, as far as there is a run for each, and the next `own` for this thread. */
  static ask(self: Pinned<JoinableRegion>, region: Pinned<Region>, own: usize): void {
    const helpers = self.helpers;
    switch (helpers.kind) {
      case HelpersKind.Idle:
        askIdleThreads(self, region, only<usize>(getLeftOfHelpers(self.helpers)), own);
        return;
      case HelpersKind.Fitted: {
        if (own !== 0) return;
        const { fitted, began } = helpers;
        const forTime = usizeOf(new Wide(saturatingSubU64(nanoseconds(true), began) / 0xf4240n, 0n).low);
        JoinableRegion.askForThreads(self, region, fitted.threads() + forTime);
        return;
      }
    }
  }

  static askForThreads(self: Pinned<JoinableRegion>, region: Pinned<Region>, threads: usize): void {
    const helpers = self.helpers;
    if (helpers.kind !== HelpersKind.Fitted) return;
    const { fitted, most } = helpers;
    const runsLeft = region.runsLeft();
    // `Relaxed`: it only counts, so no helper is asked for twice. The queue of the pool publishes the region.
    const asked = getAskedOfHelpers(self.helpers);
    const missing = Math.max(Math.min(threads, most) - asked, 0);
    let x: usize | null;
    if (Math.min(missing, runsLeft) !== 0) {
      const missing2 = Math.max(Math.min(threads, most) - asked, 0);
      x = asked + Math.min(missing2, runsLeft);
    } else {
      x = null;
    }
    let before: usize | ThrownUsize;
    if (x !== null) {
      self.helpers = withAskedOfHelpers(self.helpers, x);
      before = asked;
    } else {
      before = new ThrownUsize(asked);
    }
    if (!(before instanceof ThrownUsize)) {
      const asked = before as usize;
      const missing = Math.max(Math.min(threads, most) - asked, 0);
      fitted.allowed.raiseTo(asked + Math.min(missing, runsLeft));
      const missing2 = Math.max(Math.min(threads, most) - asked, 0);
      scheduleHelpers(self, Math.min(missing2, runsLeft));
    }
  }
}

const enum HelpersKind {
  Idle,
  Fitted,
}
type Helpers =
  | { readonly kind: HelpersKind.Idle; readonly left: usize }
  | {
      readonly kind: HelpersKind.Fitted;
      readonly fitted: Pinned<FittedThreads>;
      readonly began: Instant;
      readonly asked: usize;
      readonly most: usize;
    };

const JOINABLE_REGION_IS_CLOSED: u32 = 1;

const JOINABLE_REGION_ONE_HELPER: u32 = 2;

export class PoolOfChecks implements Value {
  constructor(
    readonly allowed: Pinned<GuardedBy2<usize>>,
    readonly isOfBuilds: boolean,
  ) {}

  /** While a build runs, its own limit stands, and a check only allows more. */
  mayLimit(): boolean {
    "use inline";
    return !this.isOfBuilds || Ordered.load(BUILDS_NOW, 0) === 0;
  }
}

class AllowedThreads implements Value {
  readonly threadsAt: Inline<Lasting<usize[]>, 1>;

  get threads(): usize {
    return this.threadsAt[0];
  }

  set threads(x: usize) {
    this.threadsAt[0] = x;
  }

  constructor(
    readonly pool: PoolOfChecks | null,
    threads: usize,
  ) {
    this.threadsAt = [threads];
  }

  static new(pool: PoolOfChecks | null, threads: usize): AllowedThreads {
    if (pool !== null) {
      using allowed = pool.allowed.lock();
      allowed.unsynchronizedValue += threads;
      const x = allowed.unsynchronizedValue === threads && pool.mayLimit();
    }
    return new AllowedThreads(pool, threads);
  }

  raiseTo(this: Pinned<AllowedThreads>, threads: usize): void {
    const pool = this.pool;
    if (pool === null) return;
    // `Relaxed`: it only rises, so an old value is too low, and is raised under the lock below.
    if (this.threadsAt[0] >= threads) return;
    using allowed = pool.allowed.lock();
    // `Relaxed`: it's written only here, under the lock of `pool.allowed`.
    let was: usize = this.threadsAt[0];
    let isDone = false;
    while (!isDone) {
      const old = Relaxed.compareExchange(this.threadsAt, 0, was, Math.max(was, threads));
      isDone = old === was;
      was = old;
    }
    const before = was;
    allowed.unsynchronizedValue += Math.max(threads - before, 0);
  }
}

export class FittedThreads implements Value {
  readonly sourceBytesAt: Inline<Lasting<usize[]>, 1>;

  get sourceBytes(): usize {
    return this.sourceBytesAt[0];
  }

  set sourceBytes(x: usize) {
    this.sourceBytesAt[0] = x;
  }

  constructor(
    sourceBytes: usize,
    readonly regions: Inline<Pinned<GuardedBy<Pinned<Vec<Pinned<JoinableRegion>>>, Vec<Pinned<JoinableRegion>>>>>,
    readonly allowed: Inline<Pinned<AllowedThreads>>,
  ) {
    this.sourceBytesAt = [sourceBytes];
  }

  static new(pool: PoolOfChecks | null): Pinned<FittedThreads> {
    "use inline";
    return new FittedThreads(
      0,
      GuardedBy.new<Pinned<Vec<Pinned<JoinableRegion>>>, Vec<Pinned<JoinableRegion>>>(new Vec<Pinned<JoinableRegion>>()).moved(),
      AllowedThreads.new(pool, FITTED_THREADS_FOR_ANY_CHECK),
    );
  }

  threads(this: Pinned<FittedThreads>): usize {
    "use inline";
    // `Relaxed`: `didRead` adds and then locks `regions`, and a region joins them and then reads this: if `didRead` did
    // not see the region, the lock shows the region what was added.
    return FITTED_THREADS_FOR_ANY_CHECK + (0 + Math.trunc(this.sourceBytesAt[0] / FITTED_THREADS_SOURCE_BYTES_PER_THREAD));
  }

  didRead(this: Pinned<FittedThreads>, bytes: usize): void {
    // `Relaxed`: one thread alone sees that a multiple of `SOURCE_BYTES_PER_THREAD` is passed.
    let was: usize = this.sourceBytesAt[0];
    let isDone = false;
    while (!isDone) {
      const old = Relaxed.compareExchange(this.sourceBytesAt, 0, was, was + bytes);
      isDone = old === was;
      was = old;
    }
    const before = was;
    if (
      0 + Math.trunc(before / FITTED_THREADS_SOURCE_BYTES_PER_THREAD) ===
      0 + Math.trunc((before + bytes) / FITTED_THREADS_SOURCE_BYTES_PER_THREAD)
    )
      return;
    const threads = this.threads();
    this.allowed.raiseTo(threads);
    using made = this.regions.lock();
    for (const joinable of made.unsynchronizedValue.all()) {
      const region = joinable.region!;
      JoinableRegion.askForThreads(joinable, region, threads);
    }
  }
}

const FITTED_THREADS_FOR_ANY_CHECK: usize = 8;

const FITTED_THREADS_SOURCE_BYTES_PER_THREAD: usize = 1 << 20;

/**
 * For the log of a round: calls, the candidates that they looked at, and the nanoseconds that the callers spent under
 * their locks and in front of them.
 */
class TimeUnderLocks implements Value {
  static begin(totals: Lasting<u64[]>, asked: Instant, candidates: usize): TimeUnderLocks {
    const entered = nanoseconds(true);
    const waited: u64 = new Wide(saturatingSubU64(entered, asked), 0n).low;
    const all: Lasting<u64[]> = [1n, u64(candidates), 0n, waited];
    for (let i = 0; i < 4; i++) {
      const more = all[i];
      const old = Relaxed.add(totals, i, more);
    }
    return new TimeUnderLocks();
  }
}

/** A flag that its maker has raised, and that goes down with this. */
class Raised implements Value {
  constructor(public value: Lasting<boolean[]>) {}

  drop(this: Pinned<Raised>): void {
    Relaxed.store(this.value, 0, false);
  }

  [Symbol.dispose](this: Pinned<Raised>): void {
    "use inline";
    this.drop();
  }
}

/**
 * A checker is replaced after it has checked `1 / MIN_TASKS` of the total cost, because its private tables grow with
 * every file. A file that costs more than that is heavy and starts before the others.
 */
export const MIN_TASKS: usize = 128;

/**
 * Cost estimate for checking a file: the number of identifiers in its expressions. Each is a symbol to resolve and
 * a type to compute. The text size is a poor predictor: on storybook, tasks partitioned by it take 1.8 times as
 * long as tasks partitioned by the measured time, whereas tasks partitioned by this estimate take 1.1 times as
 * long.
 * A type node is a type to compute too. A declaration file has no expressions, and next.js checks one of 2.9 MB
 * that takes 23% of the check's instructions.
 */
export function costOfFile(files: Files, file: FileId): usize {
  "use inline";
  const [identifiers, typeNodes] = files.sizes[file];
  return identifiers + typeNodes + 1;
}

/**
 * See `TaskSize.ByCostAndThreads`. What lowering has found out about a type goes with the task, and the next task finds it out
 * again: a program of 30,000 files takes 226 G instructions to lower on 16 threads with 16 tasks for each, 220 G with 8 and
 * 215 G with 4, and holds 95 MB and 170 MB more.
 */
const TASKS_PER_THREAD: usize = 8;

/**
 * A thread takes a run of consecutive files from the queue at a time. The run's cost is the remaining cost divided by
 * the number of threads and by this.
 */
const RUNS_PER_THREAD: usize = 4;

/** `RUNS_PER_THREAD` where the files are lowered. A task ends with its run where the next run lies behind it. */
const RUNS_PER_THREAD_OF_A_BUILD: usize = 2;

/**
 * A thread calls this after each file it has checked. `filesLeft` is the number of files no thread has finished.
 *
 * What a thread frees after a file lies between blocks that stay until the end of the check, so the pages stay
 * resident, and no other thread can use them. On 157 MB of TypeScript that's 22 MB for each thread. Memory use is
 * highest when the last files are checked, so the thread gives that memory back each time the number of files left
 * has fallen by an eighth: under a hundred times in a check of 30,000 files, and most often near the end. At each
 * halving it left 250 MB more at the peak of a program of 45,000 modules on 16 threads, and took the same time. More
 * often than this gains nothing and takes longer.
 */
function giveBackFreeMemory(filesLeft: usize): void {
  const localkey = LEFT_BEFORE();
  const before = localkey.value;
  const isDue = hasFallenByAnEighth(before, filesLeft);
  // With more files left than before, this is the thread's first file of another check.
  if (isDue || filesLeft > before) {
    const localkey = LEFT_BEFORE();
    localkey.value = filesLeft;
  }
  if (isDue) return;
}

function hasFallenByAnEighth(before: usize, filesLeft: usize): boolean {
  "use inline";
  return filesLeft < before && filesLeft <= before - Math.trunc(before / 8);
}

/** How many files a task checks. See `PlanOptions.taskSize`. */
export const enum TaskSize {
  /** `1 / MIN_TASKS` of the total cost. In a program with fewer files than that, no two files share a task. */
  ByCost,
  /**
   * As `ByCost`, with at least `TASKS_PER_THREAD` tasks for each thread. The tasks that run hold their private tables,
   * and a build also the trees that they have read and those of the files that were lowered since they began. So all
   * of them together get a small share of the program, however large it is.
   */
  ByCostAndThreads,
  OneFile,
  /**
   * Every file that its thread takes from the queue, for as long as they're in program order. With one thread and
   * `Request.order` 1, one task checks the whole program.
   */
  Unlimited,
}

/** How a request is run. */
export class PlanOptions implements Value {
  constructor(
    /**
     * Which files share a task normally depends on their cost and on which thread is free. The output doesn't depend
     * on it, and tests use this and `discardsFirstVisits` to verify that.
     */
    readonly taskSize: TaskSize,
    /** The first visit of every file is discarded like one that ends with an invalid commit, so the file is rechecked. */
    public discardsFirstVisits: boolean,
    /**
     * `Request.afterFile` is only called for the files that are checked, not at the end for the declaration files
     * and JSON files that aren't. The project's own declaration files, which aren't in the default library or in
     * `node_modules`, count as checked even with `skipLibCheck`, which still means that nothing is reported for them.
     */
    readonly afterFileOnlyForCheckedFiles: boolean,
    /**
     * Only the files of a program that are in `Request.paths` are checked, not what they import. The types of their
     * imports are computed on demand, as in an editor.
     */
    readonly checksOnlyRequestedPaths: boolean,
    /**
     * `--no-follow-imports`: like `checksOnlyRequestedPaths`, and each file gets the errors that a check of its whole
     * project reports in it. So every root file is loaded, a page leads nowhere, and a file that the project doesn't have
     * isn't added to it but is an error, like a directory.
     */
    readonly reportsOnlyRequestedPaths: boolean,
    /** `Report.timesOfFiles` */
    readonly timesFiles: boolean,
    /**
     * Without a configuration file the defaults are `tsc`'s where `bun init` writes otherwise: the library is the default
     * for the target, which has the DOM, in place of `ESNext` alone, and Bun's types aren't named though they're installed.
     */
    readonly takesDefaultsOfTsc: boolean,
    /**
     * A program whose project hasn't installed `@types/bun` is checked as if it had, with the packages below this directory
     * (`Options.typeRootOfLastResort`). The caller provides their files (`Provided.alreadyRead`).
     */
    readonly typeRootOfLastResort: Bytes | null,
    /** `Options.declarationsOfLastResort`. The caller provides the file (`Provided.alreadyRead`). */
    readonly declarationsOfLastResort: Bytes | null,
    /** `Options.takesAotSourcesLast`, unless the project itself names the condition "aot". */
    readonly takesAotSourcesLast: boolean,
    /**
     * `useSourceOfProjectReferenceRedirect`, as in an editor: an import that leads into a referenced project reads its
     * source, even if it specifies a declaration file that the project would emit. No referenced project is checked
     * for the sake of another, and nothing is emitted.
     */
    readonly readsSourcesOfReferences: boolean,
    /**
     * `GetCurrentDirectory` of a program is its configuration file's directory, like that of a tsserver
     * `ConfiguredProject`. Without a configuration file it's `Request.cwd`, which is also what it is when this is
     * off.
     */
    readonly usesProjectDirectoryAsCwd: boolean,
    /**
     * The caller ignores what's reported about the checked files. So no `Diagnostic` is built for it, because each one
     * copies the lines around it, which in a one-line bundle is a copy of the file. And the files aren't checked:
     * `Request.afterFile` requests the types it needs. See `Requested.Types`.
     */
    readonly skipsFileDiagnostics: boolean,
    /**
     * The configuration file of a path is looked for no further up than the directory that has its `package.json`
     * (`config::findConfigOfPackage`), and not from the working directory.
     */
    readonly staysInsidePackage: boolean,
    /**
     * A file of `Request.paths` is only checked in a project that includes it: the project of the nearest
     * configuration file or one that it references, or else the same for the configuration files further up
     * (`findOrCreateDefaultConfiguredProjectWorker`). A file that no project includes isn't checked.
     */
    readonly requiresIncludingProject: boolean,
    /**
     * With `requiresIncludingProject`: `Request.project` isn't the project of every file. It's the project of
     * the files that no project includes, which are checked after all. It's never rejected, and shares no parsed file
     * with the others. Only applies if the request has more programs than threads. Otherwise those files stay
     * unchecked, because a separate request after this one has all the threads for them, and this request's memory is
     * free by then.
     */
    readonly projectIsFallback: boolean,
    /**
     * `CreateProgram` of tsgolint: there's no program for a configuration file that has an error, either in itself or
     * in what the program reports about its options and files (`GetProgramDiagnostics`). No file is checked in it. See
     * `Report.rejectedPrograms`.
     */
    readonly rejectsBrokenConfigurations: boolean,
    /**
     * A program's `lib.*.d.ts` files come from the `typescript` installed for it: the first `node_modules/typescript`
     * from the configuration file's directory upwards, if it has the files that `lib` and `target` require. Otherwise
     * they're `Request.libs`. That way this reads the same declaration of `Element` as the project's own compiler.
     * The configuration file is also interpreted the way that compiler does. See `resolve::INSTALLED_MAJOR`.
     */
    readonly prefersProjectTypescriptLibs: boolean,
    /**
     * Selects what a request's programs share, parsed once and kept until the end (`program::Run`). Off (`bun check`):
     * the declaration files. On (`bun lint`): every file, including sources, because a typed run over a monorepo loads
     * the same sources for a hundred programs.
     */
    readonly sharesEveryFile: boolean,
    /**
     * Nothing is checked. The caller only wants `Report.globals`. Of a project's root files, only those that can
     * declare a global are loaded, judged by `mayDeclareAGlobal`, plus the libraries and the
     * `types` as always. Of their imports, only what declaration files import is loaded. A file of `Request.paths`
     * with no configuration file above it isn't in any program, and nothing is reported for a program for which
     * `Files.globalNames` returns `null` or whose packages aren't installed.
     */
    readonly onlyGlobals: boolean,
    /**
     * The memory of the machine, or of the container the process runs in. A request's programs run at the same time as
     * long as they fit in a quarter of it. 0 means unknown, and they run one after the other.
     */
    readonly memory: usize,
  ) {}

  static default(): Pinned<PlanOptions> {
    "use inline";
    return new PlanOptions(
      TaskSize.ByCost,
      /* discardsFirstVisits */ false,
      /* afterFileOnlyForCheckedFiles */ false,
      /* checksOnlyRequestedPaths */ false,
      /* reportsOnlyRequestedPaths */ false,
      /* timesFiles */ false,
      /* takesDefaultsOfTsc */ false,
      /* typeRootOfLastResort */ null,
      /* declarationsOfLastResort */ null,
      /* takesAotSourcesLast */ false,
      /* readsSourcesOfReferences */ false,
      /* usesProjectDirectoryAsCwd */ false,
      /* skipsFileDiagnostics */ false,
      /* staysInsidePackage */ false,
      /* requiresIncludingProject */ false,
      /* projectIsFallback */ false,
      /* rejectsBrokenConfigurations */ false,
      /* prefersProjectTypescriptLibs */ false,
      /* sharesEveryFile */ false,
      /* onlyGlobals */ false,
      /* memory */ 0,
    );
  }
}

/** The progress of a check. Read from another thread. */
export class Progress implements Value {
  readonly toCheckAt: Inline<Lasting<usize[]>, 1>;

  get toCheck(): usize {
    return this.toCheckAt[0];
  }

  set toCheck(x: usize) {
    this.toCheckAt[0] = x;
  }

  readonly checkedAt: Inline<Lasting<usize[]>, 1>;

  get checked(): usize {
    return this.checkedAt[0];
  }

  set checked(x: usize) {
    this.checkedAt[0] = x;
  }

  readonly bytesToCheckAt: Inline<Lasting<usize[]>, 1>;

  get bytesToCheck(): usize {
    return this.bytesToCheckAt[0];
  }

  set bytesToCheck(x: usize) {
    this.bytesToCheckAt[0] = x;
  }

  readonly bytesCheckedAt: Inline<Lasting<usize[]>, 1>;

  get bytesChecked(): usize {
    return this.bytesCheckedAt[0];
  }

  set bytesChecked(x: usize) {
    this.bytesCheckedAt[0] = x;
  }

  readonly errorsAt: Inline<Lasting<usize[]>, 1>;

  get errors(): usize {
    return this.errorsAt[0];
  }

  set errors(x: usize) {
    this.errorsAt[0] = x;
  }

  constructor(
    /** The number of files to check. 0 while the program is still loading. */
    toCheck: usize,
    checked: usize,
    /**
     * The same in bytes of source, which predicts the remaining time better, because the largest files are checked
     * first.
     */
    bytesToCheck: usize,
    bytesChecked: usize,
    /** The number of errors found so far. */
    errors: usize,
  ) {
    this.toCheckAt = [toCheck];
    this.checkedAt = [checked];
    this.bytesToCheckAt = [bytesToCheck];
    this.bytesCheckedAt = [bytesChecked];
    this.errorsAt = [errors];
  }
}

/** The `Tristate` of the boolean command-line option `name`. */
export function tristate(compilerOptions: Lasting<CompilerOption[]>, name: Bytes): boolean | null {
  let found: CompilerOption | null = null;
  for (let i = compilerOptions.length - 1; i >= 0; i--) {
    const compilerOption = compilerOptions[i];
    if (isSame(compilerOption.first.bytes(), name)) {
      found = compilerOption;
      break;
    }
  }
  if (found === null) return null;
  return jsonAsBool(found.second);
}

export const enum FlagErrorKind {
  /** No compiler option has this name. */
  Unknown,
  /** The option requires a value and none was given, or it can't be given on a command line. */
  NeedsValue,
  /** The option doesn't accept the value. Holds an enum's allowed values. */
  BadValue,
}
export type FlagError =
  | { readonly kind: FlagErrorKind.Unknown }
  | { readonly kind: FlagErrorKind.NeedsValue }
  | { readonly kind: FlagErrorKind.BadValue; readonly value: Pinned<Vec<Bytes>> };

/** True if the compiler option `name`, matched case-insensitively, is a boolean, so its value may be omitted. */
function isBooleanCompilerOption(name: Bytes): boolean {
  "use inline";
  const bytess = choices(name);
  return bytess !== null && isSameList(bytess, [letters("true"), letters("false")], (x, y) => isSame(x, y));
}

/** Parses `--name value` like `tsc`. `name` is matched case-insensitively. A boolean without a value is `true`. */
function compilerOptionFromFlag(name: Bytes, value: Bytes | null): CompilerOption {
  // These make `tsc` do something other than compile. A configuration file may contain them, with no effect.
  if (COMPILER_OPTION_FROM_FLAG_TABLE.some(x => eqIgnoreAsciiCase(name, x))) throw new ThrownFlagError({ kind: FlagErrorKind.Unknown });
  if (value !== null && isText(value, "null")) {
    const name2 = possibleOption(name);
    if (name2 === null) throw new ThrownFlagError({ kind: FlagErrorKind.Unknown });
    return new CompilerOption(Buf.of(name2), { kind: JsonKind.Null });
  }
  const allowed = choices(name);
  const isBoolean = isBooleanCompilerOption(name);
  let value2: Bytes;
  if (value !== null) {
    value2 = value;
  } else if (value === null && isBoolean) {
    value2 = letters("true");
  } else {
    if (value === null && (allowed !== null || fromText(name, letters("0")) !== null)) {
      // `fromText` with an arbitrary text distinguishes an unknown option from one that needs a value.
      throw new ThrownFlagError({ kind: FlagErrorKind.NeedsValue });
    }
    throw new ThrownFlagError({ kind: FlagErrorKind.Unknown });
  }
  const text = fromText(name, value2);
  if (text !== null) {
    const [name, value] = text;
    const allowed = invalidEnumType(name, value);
    if (allowed !== null) throw new ThrownFlagError({ kind: FlagErrorKind.BadValue, value: allowed });
    return new CompilerOption(Buf.of(name), value);
  }
  if (text === null && (allowed !== null || fromText(name, letters("0")) !== null)) {
    throw new ThrownFlagError({ kind: FlagErrorKind.BadValue, value: new Vec<Bytes>() });
  }
  throw new ThrownFlagError({ kind: FlagErrorKind.Unknown });
}

/** A command-line flag that was rejected. */
export class RejectedFlag implements Value {
  constructor(
    /** As written, up to `=`. */
    readonly flag: Pinned<Buf>,
    readonly value: Pinned<Buf> | null,
    readonly error: FlagError,
  ) {}
}

/** The result of `parseCommandLineWorker` for a command line's arguments. */
export class CommandLine implements Value {
  constructor(
    /** `fileNames` */
    readonly paths: Inline<Pinned<Vec<Pinned<Buf>>>>,
    /** `--project` */
    public project: Pinned<Buf> | null,
    /** `--build`, which need not be the first argument. */
    public build: boolean,
    /** The other `options`. */
    readonly compilerOptions: Inline<Pinned<Vec<CompilerOption>>>,
    /** The `errors` about response files. See `Request.errors`. */
    readonly errors: Inline<Pinned<Records<Diagnostic>>>,
    /** The other `errors`. A caller may know more flags, and it words these errors itself. */
    readonly rejected: Inline<Pinned<Vec<RejectedFlag>>>,
  ) {}

  moved(): CommandLine {
    return new CommandLine(
      this.paths.moved(),
      this.project,
      this.build,
      this.compilerOptions.moved(),
      this.errors.moved(),
      this.rejected.moved(),
    );
  }

  become(this: Pinned<CommandLine>, other: CommandLine): void {
    this.paths.become(other.paths);
    this.project = other.project;
    this.build = other.build;
    this.compilerOptions.become(other.compilerOptions);
    this.errors.become(other.errors);
    this.rejected.become(other.rejected);
  }

  static default(): CommandLine {
    "use inline";
    return new CommandLine(
      /* paths */ new Vec<Pinned<Buf>>(),
      /* project */ null,
      /* build */ false,
      /* compilerOptions */ new Vec<CompilerOption>(),
      /* errors */ new Records<Diagnostic>(),
      new Vec<RejectedFlag>(),
    );
  }
}

/** `shortOptionNames` of the options that are known here. Both names include their dashes. */
export const SHORT_OPTION_NAMES: Lasting<[Bytes, Bytes][]> = [
  [letters("-b"), letters("--build")],
  [letters("-d"), letters("--declaration")],
  [letters("-i"), letters("--incremental")],
  [letters("-m"), letters("--module")],
  [letters("-p"), letters("--project")],
  [letters("-q"), letters("--quiet")],
  [letters("-t"), letters("--target")],
];

/** `getInputOptionName`, and the first half of `GetOptionDeclarationFromName`. */
function getInputOptionName(flag: Bytes): Bytes {
  const name = stripPrefix(flag, "-") ?? flag;
  const name2 = stripPrefix(name, "-") ?? name;
  let long: [Bytes, Bytes] | null = null;
  for (const item of SHORT_OPTION_NAMES) {
    const short = item[0];
    if (eqIgnoreAsciiCase(cut(short, 1), name2)) {
      long = item;
      break;
    }
  }
  const bytes = long !== null ? cut(long[1], 2) : name2;
  return bytes;
}

/** `commandLineParser` */
class CommandLineParser implements Value {
  constructor(
    /** `currentDirectory`, in the checker's path format. */
    readonly cwd: Bytes,
    /** The response files being read, outermost first. */
    readonly responseFiles: Inline<Pinned<Vec<Pinned<Buf>>>>,
    readonly parsed: Inline<Pinned<CommandLine>>,
  ) {}

  /** `parseStrings` */
  parseStrings(this: Pinned<CommandLineParser>, args: Lasting<Bytes[]>): void {
    let i: usize = 0;
    for (;;) {
      if (i >= args.length) break;
      const s = args[i];
      i++;
      if (!!(s.length > 0)) {
        if (s.length > 0 && s[0] === ch("@")) this.parseResponseFile(cut(s, 1));
        else if (s.length > 0 && s[0] === ch("-")) i = this.parseOptionValue(args, i, s);
        else this.parsed.paths.push(Buf.of(s));
      }
    }
  }

  /** `parseResponseFile` */
  parseResponseFile(this: Pinned<CommandLineParser>, fileName: Bytes): void {
    const fileName2 = pinned(join(this.cwd, fileName));
    // `tryReadFile`. The original keeps reading a file that includes itself, or a long chain of files, until it
    // overflows its stack.
    const isRejected =
      this.responseFiles.length >= MAX_NESTED || this.responseFiles.all().some(other => isSame(other.bytes(), fileName2.bytes()));
    const text = isRejected ? null : readAt(fileName2.bytes(), false);
    if (text === null) {
      const cannotRead = pinned(global(5083, [displayedPath(fileName2.bytes())]));
      this.parsed.errors.push(cannotRead);
      return;
    }
    const args = pinned(new Vec<Bytes>());
    let pos: usize = 0;
    while (pos < cowDeref_U8s(text).length) {
      while (pos < cowDeref_U8s(text).length && cowDeref_U8s(text)[pos] <= ch(" ")) pos++;
      if (pos >= cowDeref_U8s(text).length) break;
      const start = pos;
      if (cowDeref_U8s(text)[pos] === ch('"')) {
        pos++;
        while (pos < cowDeref_U8s(text).length && cowDeref_U8s(text)[pos] !== ch('"')) pos++;
        if (pos < cowDeref_U8s(text).length) {
          args.push(cut(cowDeref_U8s(text), start + 1, pos));
          pos++;
        } else {
          const unterminated = pinned(global(6045, [displayedPath(fileName2.bytes())]));
          this.parsed.errors.push(unterminated);
        }
      } else {
        while (pos < cowDeref_U8s(text).length && cowDeref_U8s(text)[pos] > ch(" ")) pos++;
        args.push(cut(cowDeref_U8s(text), start, pos));
      }
    }
    this.responseFiles.push(fileName2);
    this.parseStrings(args.all());
    if (this.responseFiles.length > 0) this.responseFiles.pop();
  }

  /**
   * `parseOptionValue` for the flag `s`, which precedes `args[i]`. Returns the index of the next argument. Unlike
   * the original, this also accepts the value after `=`.
   */
  parseOptionValue(this: Pinned<CommandLineParser>, args: Lasting<Bytes[]>, i: usize, s: Bytes): usize {
    const at = indexOfCharUsize(s, ch("="));
    let flag: Bytes;
    let inlineValue: Bytes | null;
    if (at !== null) {
      flag = cut(s, 0, at);
      inlineValue = cut(s, at + 1);
    } else {
      flag = s;
      inlineValue = null;
    }
    const name = getInputOptionName(flag);
    if (eqIgnoreAsciiCase(name, letters("build"))) {
      this.parsed.build = true;
      return i;
    }
    // A boolean only consumes the next argument if that's one of its values.
    let next: Bytes | null;
    if (inlineValue !== null) {
      next = null;
    } else {
      if (i < args.length) {
        const nextArg = args[i];
        next =
          !isBooleanCompilerOption(name) || isText(nextArg, "true") || isText(nextArg, "false") || isText(nextArg, "null") ? args[i] : null;
      } else {
        next = null;
      }
    }
    let result: CompilerOption | ThrownFlagError;
    try {
      result = compilerOptionFromFlag(name, inlineValue ?? next);
    } catch (e) {
      if (!(e instanceof ThrownFlagError)) throw e;
      result = e;
    }
    let consumesNext: boolean;
    if (!(result instanceof ThrownFlagError)) {
      const name = result.first;
      const json = result.second;
      // An empty list means `ParseListTypeOption` saw a flag, which isn't consumed and stays the next
      // argument.
      const consumesNext2 = !jsonEq(json, { kind: JsonKind.Array, value: new Vec<Json>() });
      if (isText(name.bytes(), "project")) {
        const str = jsonAsStr(json);
        this.parsed.project = str !== null ? Buf.of(str) : null;
      } else {
        const options = this.parsed.compilerOptions;
        options.retain(option => !isSame(option.first.bytes(), name.bytes()));
        options.push(new CompilerOption(name, json));
      }
      consumesNext = consumesNext2;
    } else {
      const error = result.error;
      const isKnown = error.kind !== FlagErrorKind.Unknown;
      const bytes = inlineValue ?? next;
      this.parsed.rejected.push(new RejectedFlag(Buf.of(flag), bytes !== null ? Buf.of(bytes) : null, error));
      consumesNext = isKnown;
    }
    return i + bitOf(next !== null && consumesNext);
  }
}

/** `parseCommandLineWorker`. `cwd` is a native path. */
export function parseCommandLine(args: Lasting<Bytes[]>, cwd: Bytes): CommandLine {
  const cwd2 = pinned(fromNative(cwd));
  const parser = pinned(new CommandLineParser(cwd2.bytes(), new Vec<Pinned<Buf>>(), CommandLine.default()));
  parser.parseStrings(args);
  return parser.parsed.moved();
}

const MAX_NESTED: usize = 64;

/** Returns the command-line options, followed by `noEmit`, since nothing is ever emitted. */
function overridingOptions(request: Pinned<Request>, isBuild: boolean): Vec<[Pinned<Buf>, Json]> {
  // `convertToOptionsWithAbsolutePaths`: a path on the command line is relative to the working directory, not to the
  // configuration file it overrides.
  const cwd = pinned(fromNative(request.cwd));
  // A caller that rejects broken configurations wants what `tsc -p` reports about them, including output paths
  // (5011, 5055).
  const all = request.compilerOptions;
  const bufs: Lasting<[Pinned<Buf>, Json][]> =
    !isBuild && !request.build && !request.planOptions.rejectsBrokenConfigurations
      ? [[Buf.ofText("noEmit"), { kind: JsonKind.Bool, value: true }]]
      : [];
  const vec = pinned(new Vec<[Pinned<Buf>, Json]>());
  for (const item of all) {
    const { first: name, second: value } = item;
    let value2: Json;
    if (!isFilePath(name.bytes())) {
      value2 = jsonClone(value);
    } else if (value.kind === JsonKind.Array) {
      const paths = value.value;
      const jsons = paths.all();
      const vec = pinned(new Vec<Json>());
      vec.reserve(jsons.length);
      for (const json of jsons) {
        const json2: Json =
          json.kind === JsonKind.String ? { kind: JsonKind.String, value: fromArgument(cwd.bytes(), json.value.bytes()) } : jsonClone(json);
        vec.push(json2);
      }
      value2 = { kind: JsonKind.Array, value: vec };
    } else {
      const other = value as Json;
      const json: Json =
        other.kind === JsonKind.String
          ? { kind: JsonKind.String, value: fromArgument(cwd.bytes(), other.value.bytes()) }
          : jsonClone(other);
      value2 = json;
    }
    vec.push([name.clone(), value2]);
  }
  vec.add(bufs);
  return vec.moved();
}

/** Returns the `node_modules/typescript` nearest to the configuration file at `config`. */
export function installedTypescript(host: DynHost, config: Bytes): Pinned<Buf> | null {
  const iterator = pinned(ancestors(parentDirectory(config)));
  let found: Pinned<Buf> | null = null;
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
    const nextInside = pinned(inside(next, letters("node_modules/typescript")));
    if (host.isDir(nextInside.bytes())) {
      found = nextInside;
      break;
    }
  }
  return found;
}

/**
 * `resolve::INSTALLED_MAJOR` for the configuration file at `config`. See
 * `PlanOptions.prefersProjectTypescriptLibs`.
 */
function installedTypescriptDefaults(host: DynHost, request: Pinned<Request>, config: Bytes): [Pinned<Buf>, Json] | null {
  "use inline";
  if (!request.planOptions.prefersProjectTypescriptLibs) return null;
  return installedMajor(host, config);
}

/** `resolve::INSTALLED_MAJOR` */
function installedMajor(host: DynHost, config: Bytes): [Pinned<Buf>, Json] | null {
  "use inline";
  const typescript = installedTypescript(host, config);
  if (typescript === null) return null;
  return majorOfTypescriptAt(host, typescript.bytes());
}

export function majorOfTypescriptAt(host: DynHost, package_: Bytes): [Pinned<Buf>, Json] | null {
  const text = host.read(inside(package_, letters("package.json")).bytes());
  if (text === null) return null;
  const made = pinned(Session.new());
  let fields: Json;
  try {
    const packageJson = host.parsePackageJson(cowDeref_U8s(text));
    if (packageJson === null) return null;
    fields = packageJson;
  } finally {
    made.drop();
  }
  const json = jsonGet(fields, letters("version"));
  if (json === null) return null;
  const version = jsonAsStr(json);
  if (version === null) return null;
  const index = indexOfCharUsize(version, ch("."));
  if (index === null) return null;
  const major = cut(version, 0, index);
  if (!isUtf8(major)) return null;
  const major2 = parseU32(latin1(major), 10);
  if (major2 === null) return null;
  const name = pinned(Buf.of(INSTALLED_MAJOR));
  return [name, { kind: JsonKind.Number, value: major2 }];
}

/** The location of TypeScript's `lib.*.d.ts` files. */
export const enum LibsKind {
  /** In the executable. */
  Bundled,
  /** In a directory, as a native path. */
  Directory,
}
export type Libs =
  { readonly kind: LibsKind.Bundled; readonly value: BundledLibs } | { readonly kind: LibsKind.Directory; readonly value: Bytes };

export class Request implements Value {
  constructor(
    /** The working directory, as a native path. */
    public cwd: Bytes,
    /** `--project`: a configuration file, or a directory with a `tsconfig.json` in it. */
    readonly project: Bytes | null,
    /**
     * `parserOptions.project` of typescript-eslint, without `project`: a file of `paths` is checked in the first of
     * these projects that has it among its root files (`getWatchProgramsForProjects`). The projects they reference
     * aren't searched. A file that none of them has is checked as if there were no list.
     */
    readonly listedProjects: ListedProjects | null,
    /**
     * `-b`: `tscBuildCompilation`, even for a project without `references`. Without `project`, the single entry of
     * `paths` is the project, or else the working directory.
     */
    readonly build: boolean,
    /** `commandLine.Errors`. If there are any, they are the report. */
    readonly errors: Lasting<Diagnostic[]>,
    /** Files and directories to check instead of all the project's files. The options are still the project's. */
    readonly paths: Lasting<Pinned<Buf>[]>,
    /**
     * `paths` are the entry points of what is then run or bundled. JavaScript among them is loaded for what it
     * imports, whatever `allowJs` is set to. Its own errors are those of `checkJs`.
     */
    readonly areEntryPoints: boolean,
    /** `Host.scriptKind` of the `paths` whose names don't tell what they're run as. */
    readonly scriptKinds: Lasting<[Pinned<Buf>, ScriptKind][]>,
    /**
     * `--loader .js:ts`: `Host.extraFileExtensions`, which is also `Host.scriptKind` of the project's files that
     * have these extensions.
     */
    readonly scriptKindsByExtension: Lasting<[Pinned<Buf>, ScriptKind][]>,
    /** `--conditions` of what is run or bundled, besides `customConditions`. */
    readonly conditions: Lasting<Bytes[]>,
    /**
     * Compiler options given on the command line. They override the configuration file, including those of referenced
     * projects.
     */
    readonly compilerOptions: Lasting<CompilerOption[]>,
    /** `0`: the number of cores. */
    readonly threads: usize,
    readonly libs: Libs,
    /** Updated during the check, for a caller that displays progress. */
    readonly progress: Pinned<Progress> | null,
    /**
     * The order in which the files are queued. 1: the largest first. Any other odd number: by index * `order` (mod
     * 2^32), a fixed permutation. The output doesn't depend on it, and tests use this to verify that.
     */
    readonly order: u32,
    readonly planOptions: Pinned<PlanOptions>,
    /**
     * Like `tsc`: if there are parse errors, only those are reported. Otherwise, if the options are inconsistent, only
     * that is reported. Type errors come only after that.
     */
    readonly stopsLikeTsc: boolean,
    /**
     * Uses TypeScript's wording verbatim where Bun would rephrase it (`bun add -d` for `npm i --save-dev`). For
     * comparison with TypeScript.
     */
    readonly usesTypescriptWording: boolean,
    /**
     * Called for each file right after it's checked, on the thread that checked it, while the file-local types are
     * still alive. This is how to read the type of every expression. A discarded task's files are rechecked, so this
     * can be called more than once for a file, and the last call counts.
     */
    readonly afterFile: ((a: Checker, b: FileId) => void) | null,
  ) {}
}

/** A diagnostic, ready to be formatted. */
export class Diagnostic implements Value {
  constructor(
    /** The file, in the checker's path format. Empty for a configuration error. */
    readonly path: Inline<Pinned<Buf>>,
    /** Byte offsets. */
    public start: u32,
    /** Before `start` for a missing value in a JSON file, which decides the order. */
    public end: u32,
    /** `Loc` is `UndefinedTextRange`, which comes before offset 0: `NewCompilerDiagnostic`. */
    public hasUndefinedRange: boolean,
    /** 1-based. Columns count UTF-16 code units, like TypeScript's. */
    public line: u32,
    public column: u32,
    public endLine: u32,
    public endColumn: u32,
    public code: u32,
    public category: Category,
    /** The message. Lines after the first are the elaboration, indented by two spaces per level. */
    readonly text: Inline<Pinned<Buf>>,
    /** `MessageArgs` and `MessageChain`, which `text` is built from. */
    public args: Lasting<Bytes[]>,
    readonly messageChain: Inline<Pinned<Vec<MessageChain>>>,
    /**
     * Lines of the file from `sourceLine` on, without their line terminators: a few before the error, the lines it
     * spans, a few after.
     */
    readonly source: Inline<Pinned<Vec<Bytes>>>,
    public sourceLine: u32,
    /** Related information: `'x' is declared here.` These entries have no related information themselves. */
    readonly related: Inline<Pinned<Records<Diagnostic>>>,
    /**
     * The project of a build that reported it, in build order. A file that two projects include counts as a file of
     * each, just as it's a `SourceFile` of each program.
     */
    public project: u32,
    public class_: DiagnosticClass,
    public subject: DiagnosticSubject,
    public file: FileId | null,
  ) {}

  moved(): Diagnostic {
    return new Diagnostic(
      this.path.moved(),
      this.start,
      this.end,
      this.hasUndefinedRange,
      this.line,
      this.column,
      this.endLine,
      this.endColumn,
      this.code,
      this.category,
      this.text.moved(),
      this.args,
      this.messageChain.moved(),
      this.source.moved(),
      this.sourceLine,
      this.related.moved(),
      this.project,
      this.class_,
      this.subject,
      this.file,
    );
  }

  become(this: Pinned<Diagnostic>, other: Diagnostic): void {
    this.path.become(other.path);
    this.start = other.start;
    this.end = other.end;
    this.hasUndefinedRange = other.hasUndefinedRange;
    this.line = other.line;
    this.column = other.column;
    this.endLine = other.endLine;
    this.endColumn = other.endColumn;
    this.code = other.code;
    this.category = other.category;
    this.text.become(other.text);
    this.args = other.args;
    this.messageChain.become(other.messageChain);
    this.source.become(other.source);
    this.sourceLine = other.sourceLine;
    this.related.become(other.related);
    this.project = other.project;
    this.class_ = other.class_;
    this.subject = other.subject;
    this.file = other.file;
  }

  clone(this: Pinned<Diagnostic>): Diagnostic {
    return new Diagnostic(
      this.path.clone(),
      this.start,
      this.end,
      this.hasUndefinedRange,
      this.line,
      this.column,
      this.endLine,
      this.endColumn,
      this.code,
      this.category,
      this.text.clone(),
      this.args.map(x => kept(x)),
      vecOf(this.messageChain.all().map(x => x.clone())),
      this.source.clone(),
      this.sourceLine,
      recordsOver(recordsMade(this.related.length, i => pinned(this.related.room[i].clone()))),
      this.project,
      this.class_,
      this.subject,
      this.file,
    );
  }
}

/** `taskResult.builder`: how much of a `Report` one task of a build printed. */
export class TaskOutput implements Value {
  constructor(
    readonly resolutionTrace: usize,
    readonly diagnostics: usize,
    readonly listedFiles: usize,
  ) {}
}

export function incompleteCmp(self: Incomplete, other: Incomplete): int {
  const cmp = orderOfBytes(self.path.bytes(), other.path.bytes());
  if (cmp === 0) {
    const cmp2 = bitOf(self.isNestedTooDeeply) - bitOf(other.isNestedTooDeeply);
    if (cmp2 === 0) {
      const cmp3 = orderOf(self.deepestNesting, other.deepestNesting);
      if (cmp3 === 0) {
        return orderOfOptions(self.nestedTooDeeplyAt, other.nestedTooDeeplyAt, (x, y) => {
          const x2 = x[0];
          const x3 = y[0];
          const x4 = x[1];
          const x5 = y[1];
          return orderOf(x2, x3) || orderOf(x4, x5);
        });
      }
      return cmp3;
    }
    return cmp2;
  }
  return cmp;
}

/** A file that isn't fully checked. */
export class Incomplete implements Value {
  constructor(
    readonly path: Pinned<Buf>,
    /**
     * `hir::File.ranOutOfStack`: the stack was too small for the tree. Otherwise it was too small for a checker
     * query, which was abandoned.
     */
    readonly isNestedTooDeeply: boolean,
    /** `hir::File.deepestNesting`, where the tree is whole. */
    readonly deepestNesting: u32,
    readonly nestedTooDeeplyAt: [u32, u32] | null,
  ) {}

  equals(incomplete: Incomplete): boolean {
    return (
      isSame(this.path.bytes(), incomplete.path.bytes()) &&
      this.isNestedTooDeeply === incomplete.isNestedTooDeeply &&
      this.deepestNesting === incomplete.deepestNesting &&
      (this.nestedTooDeeplyAt === null || incomplete.nestedTooDeeplyAt === null
        ? this.nestedTooDeeplyAt === null && incomplete.nestedTooDeeplyAt === null
        : this.nestedTooDeeplyAt[0] === incomplete.nestedTooDeeplyAt[0] && this.nestedTooDeeplyAt[1] === incomplete.nestedTooDeeplyAt[1])
    );
  }

  /** Returns the message about the file, which is displayed as `path`. */
  message(path: Bytes): Buf {
    "use inline";
    let before: Bytes;
    let after: Bytes;
    if (this.isNestedTooDeeply) {
      before = letters("the code in ");
      after = letters(" is nested too deeply: errors in this file may be missing.");
    } else {
      before = letters("ran out of stack in ");
      after = letters(". This is a bug in Bun: errors in this file may be missing.");
    }
    return concat(before, path, after);
  }
}

/**
 * A program that wasn't created, because its configuration file can't be read or because of
 * `PlanOptions.rejectsBrokenConfigurations`.
 */
export class RejectedProgram implements Value {
  constructor(
    readonly configPath: Inline<Pinned<Buf>>,
    /** The errors from reading the configuration file, or else the program's errors about its options and files. */
    readonly diagnostics: Inline<Pinned<Records<Diagnostic>>>,
    /** The files of `Request.paths` that would have been checked in it, each a `tspath.Path`. */
    readonly files: Inline<Pinned<Vec<Pinned<Buf>>>>,
  ) {}

  moved(): RejectedProgram {
    return new RejectedProgram(this.configPath.moved(), this.diagnostics.moved(), this.files.moved());
  }

  become(this: Pinned<RejectedProgram>, other: RejectedProgram): void {
    this.configPath.become(other.configPath);
    this.diagnostics.become(other.diagnostics);
    this.files.become(other.files);
  }
}

/**
 * A program in which only some files were requested, and whose configuration file has neither `include` nor `files`,
 * and doesn't extend one that has. So it includes every file below it.
 */
export class WithoutInclude implements Value {
  constructor(
    readonly configPath: Inline<Pinned<Buf>>,
    /** Number of files it includes. */
    public included: usize,
    /** Number of files of `Request.paths` that were checked in it. */
    public requestedFiles: usize,
    /** The first of them, a `tspath.Path`. */
    readonly example: Inline<Pinned<Buf>>,
    public loadTime: Duration,
  ) {}

  moved(): WithoutInclude {
    return new WithoutInclude(this.configPath.moved(), this.included, this.requestedFiles, this.example.moved(), this.loadTime);
  }

  become(this: Pinned<WithoutInclude>, other: WithoutInclude): void {
    this.configPath.become(other.configPath);
    this.included = other.included;
    this.requestedFiles = other.requestedFiles;
    this.example.become(other.example);
    this.loadTime = other.loadTime;
  }
}

/** `PlanOptions.onlyGlobals` */
class GlobalsOf implements Value {
  constructor(
    /** The files of `Request.paths` that are in the program, each a `tspath.Path`. Sorted. */
    readonly files: Inline<Pinned<Vec<Pinned<Buf>>>>,
    readonly names: Inline<Pinned<Vec<GlobalName>>>,
    /** `checkJs` */
    public checksJavascript: boolean,
  ) {}

  moved(): GlobalsOf {
    return new GlobalsOf(this.files.moved(), this.names.moved(), this.checksJavascript);
  }

  become(this: Pinned<GlobalsOf>, other: GlobalsOf): void {
    this.files.become(other.files);
    this.names.become(other.names);
    this.checksJavascript = other.checksJavascript;
  }
}

export class Report implements Value {
  constructor(
    /** Sorted like TypeScript sorts them: diagnostics without a file first, then by path and position. */
    readonly diagnostics: Inline<Pinned<Records<Diagnostic>>>,
    /** Files whose errors may be incomplete. */
    readonly incomplete: Inline<Pinned<Vec<Incomplete>>>,
    /** `Host.takeUnreadable`: the source files that couldn't be read. Each was checked as an empty file. */
    readonly unreadable: Inline<Pinned<Vec<Pinned<Buf>>>>,
    readonly rejectedPrograms: Inline<Pinned<Records<RejectedProgram>>>,
    readonly withoutInclude: Inline<Pinned<Records<WithoutInclude>>>,
    readonly globals: Inline<Pinned<Records<GlobalsOf>>>,
    /** True if `@types/bun` is installed where a checked project would resolve it. */
    public hasBunTypesInstalled: boolean,
    /** By `package.json`. */
    readonly notInstalled: Inline<Pinned<Records<NotInstalled>>>,
    /** The scripts of pages that checked files import, which aren't in those files' program. */
    readonly scriptsElsewhere: Inline<Pinned<Vec<Pinned<Buf>>>>,
    /** `UseCaseSensitiveFileNames` */
    public isCaseSensitive: boolean,
    /** `--quiet`, which only a command line can set. No diagnostic is printed. */
    public isQuiet: boolean,
    /**
     * `listFiles`: the lines. Under `explainFiles` they're what `ExplainFiles` prints. Otherwise, under `listFiles` or
     * `listFilesOnly`, they're the program's files in program order.
     */
    readonly listedFiles: Inline<Pinned<Vec<Pinned<Buf>>>>,
    /** `traceResolution`: the lines, in order. */
    readonly resolutionTrace: Inline<Pinned<Vec<Pinned<Buf>>>>,
    /**
     * The tasks of a build, in build order. Their output is at the end of `resolutionTrace`, `diagnostics` and
     * `listedFiles`, and each task's output is printed together.
     */
    readonly tasks: Inline<Pinned<Vec<TaskOutput>>>,
    public filesLoaded: usize,
    /**
     * With several projects: the number of parses they share. A file that two of them load counts twice in
     * `filesLoaded`, and once here if both parse it the same way.
     */
    public sharedParses: usize,
    public filesChecked: usize,
    /**
     * The files that would have been checked in a program with an error in its syntax, its options or its global
     * types. As in `tsc`, nothing else is reported for such a program.
     */
    public filesNotChecked: usize,
    /** The number of tasks that checked them. See `PlanOptions.taskSize`. */
    public tasksRun: usize,
    /** Number of projects reported, if `references` are followed. Otherwise 0. */
    public projectsChecked: usize,
    /**
     * The configuration file has `references` and no files of its own, and `--build` wasn't given. `tsc` checks
     * nothing in that case.
     */
    public followsReferences: boolean,
    /**
     * `Options.writesDeclarationFiles`: each source file that a declaration file is emitted for, and the emitted
     * text.
     */
    readonly declarationFiles: Inline<Pinned<Vec<[Pinned<Buf>, Pinned<Buf>]>>>,
    public loadTime: Duration,
    public checkTime: Duration,
    /**
     * `PlanOptions.timesFiles`: how long each checked file took, in no order. What one file is the first to ask about another
     * counts for the one that asks. A file that is checked again, or in several projects, has an entry for each.
     */
    readonly timesOfFiles: Inline<Pinned<Vec<[Pinned<Buf>, Duration]>>>,
    /** The maximum stack usage of any file, in bytes. */
    public deepestStack: usize,
    /** `Checker.work` of all the checkers together. */
    public queries: usize,
  ) {}

  moved(): Report {
    return new Report(
      this.diagnostics.moved(),
      this.incomplete.moved(),
      this.unreadable.moved(),
      this.rejectedPrograms.moved(),
      this.withoutInclude.moved(),
      this.globals.moved(),
      this.hasBunTypesInstalled,
      this.notInstalled.moved(),
      this.scriptsElsewhere.moved(),
      this.isCaseSensitive,
      this.isQuiet,
      this.listedFiles.moved(),
      this.resolutionTrace.moved(),
      this.tasks.moved(),
      this.filesLoaded,
      this.sharedParses,
      this.filesChecked,
      this.filesNotChecked,
      this.tasksRun,
      this.projectsChecked,
      this.followsReferences,
      this.declarationFiles.moved(),
      this.loadTime,
      this.checkTime,
      this.timesOfFiles.moved(),
      this.deepestStack,
      this.queries,
    );
  }

  static default(): Report {
    "use inline";
    return new Report(
      /* diagnostics */ new Records<Diagnostic>(),
      new Vec<Incomplete>(),
      /* unreadable */ new Vec<Pinned<Buf>>(),
      new Records<RejectedProgram>(),
      new Records<WithoutInclude>(),
      new Records<GlobalsOf>(),
      /* hasBunTypesInstalled */ false,
      new Records<NotInstalled>(),
      /* scriptsElsewhere */ new Vec<Pinned<Buf>>(),
      /* isCaseSensitive */ false,
      /* isQuiet */ false,
      /* listedFiles */ new Vec<Pinned<Buf>>(),
      /* resolutionTrace */ new Vec<Pinned<Buf>>(),
      /* tasks */ new Vec<TaskOutput>(),
      /* filesLoaded */ 0,
      /* sharedParses */ 0,
      /* filesChecked */ 0,
      /* filesNotChecked */ 0,
      /* tasksRun */ 0,
      /* projectsChecked */ 0,
      /* followsReferences */ false,
      /* declarationFiles */ new Vec<[Pinned<Buf>, Pinned<Buf>]>(),
      /* loadTime */ 0n,
      /* checkTime */ 0n,
      /* timesOfFiles */ new Vec<[Pinned<Buf>, u64]>(),
      /* deepestStack */ 0,
      /* queries */ 0,
    );
  }

  /** True if the exit code is 0: there are no errors, and nothing was left unchecked. */
  isOk(this: Pinned<Report>): boolean {
    return this.errorCount() === 0 && this.incomplete.length === 0;
  }

  errorCount(this: Pinned<Report>): usize {
    "use inline";
    const all = this.diagnostics.all();
    let count = 0;
    for (const item of all) {
      if (item.category !== Category.Error) continue;
      count++;
    }
    return count;
  }

  /** Adds the result of checking another project. The diagnostics are left unsorted. */
  merge(this: Pinned<Report>, other: Pinned<Report>): void {
    if (this.diagnostics.length === 0) this.diagnostics.become(other.diagnostics.taken());
    else this.diagnostics.add(other.diagnostics.all());
    this.incomplete.add(other.incomplete.all());
    this.unreadable.add(other.unreadable.all());
    this.rejectedPrograms.add(other.rejectedPrograms.all());
    this.withoutInclude.add(other.withoutInclude.all());
    this.globals.add(other.globals.all());
    this.listedFiles.add(other.listedFiles.all());
    this.scriptsElsewhere.add(other.scriptsElsewhere.all());
    this.resolutionTrace.add(other.resolutionTrace.all());
    this.tasks.add(other.tasks.all());
    this.hasBunTypesInstalled ||= other.hasBunTypesInstalled;
    this.filesLoaded += other.filesLoaded;
    this.sharedParses += other.sharedParses;
    this.filesChecked += other.filesChecked;
    this.filesNotChecked += other.filesNotChecked;
    this.tasksRun += other.tasksRun;
    this.checkTime = wrapU64(this.checkTime + other.checkTime);
    this.timesOfFiles.add(other.timesOfFiles.all());
    this.deepestStack = Math.max(this.deepestStack, other.deepestStack);
    this.queries += other.queries;
  }

  /** `BuildTask.report` */
  reportTask(this: Pinned<Report>, task: Pinned<Report>): void {
    "use inline";
    this.tasks.push(new TaskOutput(task.resolutionTrace.length, task.diagnostics.length, task.listedFiles.length));
    this.merge(task);
  }
}

/**
 * The number of lines before and after an error that are stored with it. The layout decides how many of them are
 * shown.
 */
const LINES_BEFORE: u32 = 3;

const LINES_AFTER: u32 = 2;

/**
 * A longer line isn't hand-written. No layout shows it, and only one character more than this is stored
 * (`Diagnostic.source`), because a one-line bundle can have thousands of errors.
 */
export const MAX_SHOWN_LINE: usize = 1000;

/** The options used when there's no configuration file: the ones `bun init` writes, without the purely stylistic rules. */
export function defaultCompilerOptions(): Json {
  const options: Lasting<[Bytes, Json][]> = [
    [letters("lib"), { kind: JsonKind.Array, value: pinned(vecOf([{ kind: JsonKind.String, value: Buf.ofText("ESNext") }])) }],
    [letters("target"), { kind: JsonKind.String, value: Buf.ofText("ESNext") }],
    [letters("module"), { kind: JsonKind.String, value: Buf.ofText("Preserve") }],
    [letters("moduleDetection"), { kind: JsonKind.String, value: Buf.ofText("force") }],
    [letters("jsx"), { kind: JsonKind.String, value: Buf.ofText("react-jsx") }],
    [letters("allowJs"), { kind: JsonKind.Bool, value: true }],
    [letters("moduleResolution"), { kind: JsonKind.String, value: Buf.ofText("bundler") }],
    [letters("allowImportingTsExtensions"), { kind: JsonKind.Bool, value: true }],
    [letters("verbatimModuleSyntax"), { kind: JsonKind.Bool, value: true }],
    [letters("noEmit"), { kind: JsonKind.Bool, value: true }],
    [letters("strict"), { kind: JsonKind.Bool, value: true }],
    [letters("skipLibCheck"), { kind: JsonKind.Bool, value: true }],
  ];
  const all = pinned(new Vec<[Pinned<Buf>, Json]>());
  all.reserve(12);
  for (let i = 0; i < 12; i++) {
    const option = options[i];
    all.push([Buf.of(option[0]), option[1]]);
  }
  const bufs = all.all();
  return { kind: JsonKind.Object, value: pinned(vecOf(bufs)) };
}

function global(code: u32, args: Lasting<Cow<Bytes, Pinned<Buf>>[]>): Diagnostic {
  const all = pinned(new Vec<Bytes>());
  all.reserve(args.length);
  for (const arg of args) all.push(kept(cowDeref_U8s(arg)));
  return newCompilerDiagnostic(code, all.all());
}

function global_Str(code: u32, args: Lasting<string[]>): Diagnostic {
  "use inline";
  return newCompilerDiagnostic(code, mappedList<string, Bytes>(args, item => bytesNear(item)).all());
}

function global_VecU8(code: u32, args: Lasting<Pinned<Buf>[]>): Diagnostic {
  "use inline";
  const all = pinned(new Vec<Bytes>());
  all.reserve(args.length);
  for (const arg of args) all.push(kept(arg.bytes()));
  return newCompilerDiagnostic(code, all.all());
}

/**
 * An error of Bun's own, which has no number and no file. The text is an argument too, because two diagnostics with equal
 * arguments are one.
 */
function withoutCode(text: Lasting<Bytes[]>): Diagnostic {
  const text2 = pinned(new Buf());
  for (const item of text) text2.add(item);
  const base = pinned(global_Str(18003, filled(0, "")));
  return new Diagnostic(
    base.path.moved(),
    base.start,
    base.end,
    base.hasUndefinedRange,
    base.line,
    base.column,
    base.endLine,
    base.endColumn,
    /* code */ 0,
    base.category,
    text2.moved(),
    /* args */ [kept(text2.bytes())],
    base.messageChain.moved(),
    base.source.moved(),
    base.sourceLine,
    base.related.moved(),
    base.project,
    base.class_,
    base.subject,
    base.file,
  );
}

/** `NewCompilerDiagnostic` */
function newCompilerDiagnostic(code: u32, args: Lasting<Bytes[]>): Diagnostic {
  const [category, template]: [Category, string] = message(code) ?? [Category.Error, "Unknown error."];
  const text = pinned(new Buf());
  format(text, template, args);
  return new Diagnostic(
    /* path */ new Buf(),
    /* start */ 0,
    /* end */ 0,
    /* hasUndefinedRange */ true,
    /* line */ 0,
    /* column */ 0,
    /* endLine */ 0,
    /* endColumn */ 0,
    code,
    category,
    text.moved(),
    args,
    new Vec<MessageChain>(),
    /* source */ new Vec<Bytes>(),
    /* sourceLine */ 0,
    /* related */ new Records<Diagnostic>(),
    /* project */ 0,
    diagnosticClassOfCode(code),
    { kind: DiagnosticSubjectKind.None },
    /* file */ null,
  );
}

/** Converts `ConfigError.chain` to a `MessageChain`. Each element goes under the last element of the level above. */
function messageChainOf(lines: Lasting<[u32, u32, Pinned<Vec<Pinned<Buf>>>][]>): Vec<MessageChain> {
  const chain = pinned(new Vec<MessageChain>());
  for (const [level, code, args] of lines) {
    let under = chain;
    for (let i = 1; i < level; i++) {
      if (under.length === 0) break;
      const last = under.length - 1;
      if (under.length === 0) unreachable();
      under = under.room[last].messageChain;
    }
    const all = args.all();
    const vec = pinned(new Vec<Bytes>());
    vec.reserve(all.length);
    for (const item of all) vec.push(kept(item.bytes()));
    under.push(new MessageChain(code, vec.all(), new Vec<MessageChain>()));
  }
  return chain.moved();
}

/** TypeScript's messages tell how to install types with npm. This rewrites them for Bun. */
function withBunCommands(text: Pinned<Buf>): Buf {
  "use inline";
  if (contains(text.bytes(), NPM)) return replaceOwned(text.bytes(), NPM, letters("bun add -d "));
  return text.moved();
}

const NPM: Bytes = bytesOf("npm i --save-dev ");

/**
 * Returns `reported`, located at the bytes `start..end` of the file at `path`, whose text is `text` and whose line
 * starts are `starts`.
 */
function located(path: Bytes, text: Bytes, starts: Lasting<u32[]>, start: u32, end: u32, reported: Pinned<Diagnostic>): Diagnostic {
  "use inline";
  return locatedAfter(pinned(Counted.default()), path, text, starts, start, end, reported);
}

/** `counted`: see `lineAndCharacter`. */
export function locatedAfter(
  counted: Pinned<Counted>,
  path: Bytes,
  text: Bytes,
  starts: Lasting<u32[]>,
  start: u32,
  end: u32,
  reported: Pinned<Diagnostic>,
): Diagnostic {
  const [line, character]: [u32, u32] = lineAndCharacter(text, starts, start, counted);
  const [endLine, endCharacter]: [u32, u32] = lineAndCharacter(text, starts, Math.max(end, start), counted);
  const sourceLine = Math.max(line - LINES_BEFORE, 0);
  const lastLine = Math.min((endLine + LINES_AFTER) >>> 0, (starts.length - 1) >>> 0);
  const x = pinned(Buf.of(path));
  const x2 = (line + 1) >>> 0;
  const column = (character + 1) >>> 0;
  const x3 = (endLine + 1) >>> 0;
  const endColumn = (endCharacter + 1) >>> 0;
  const end2 = lastLine + 1;
  const all = pinned(new Vec<Bytes>());
  all.reserve(Math.max(end2 - sourceLine, 0));
  for (let i = sourceLine; i < end2; i++) all.push(lineText(text, starts, i));
  return new Diagnostic(
    /* path */ x.moved(),
    start,
    end,
    /* hasUndefinedRange */ false,
    /* line */ x2,
    column,
    /* endLine */ x3,
    endColumn,
    reported.code,
    reported.category,
    reported.text.moved(),
    reported.args,
    reported.messageChain.moved(),
    /* source */ all.moved(),
    (sourceLine + 1) >>> 0,
    reported.related.moved(),
    reported.project,
    reported.class_,
    reported.subject,
    reported.file,
  );
}

/**
 * `GetECMALineAndUTF16CharacterOfPosition`: returns the 0-based line that contains `offset`, and the number of UTF-16
 * code units before it on that line. If one of the offsets in `counted` precedes it on the same line, counting starts
 * there instead of at the start of the line.
 */
export function lineAndCharacter(text: Bytes, starts: Lasting<u32[]>, offset: u32, counted: Pinned<Counted>): [u32, u32] {
  const offset2 = Math.min(offset, text.length >>> 0);
  const line = partitionPoint(starts, 0, starts.length, given => given <= offset2) - 1;
  let countedOffsets = counted.countedOffsets;
  let best: usize | null = null;
  let top: u32 | null = null;
  for (let item = 0; item < 2; item++) {
    const x = at2(countedOffsets, item)[0];
    if (!(x >= starts[line] && x <= offset2)) continue;
    const key = at2(countedOffsets, item)[0];
    if (top === null || orderOf(key, top) >= 0) {
      best = item;
      top = key;
    }
  }
  const [from, units]: [u32, u32] = best !== null ? at2(countedOffsets, best) : [starts[line], 0];
  const character = (units + utf8LossyLenUtf16(cut(text, from, offset2))) >>> 0;
  const updatedIndex = best ?? counted.older;
  countedOffsets = with2(countedOffsets, updatedIndex, [offset2, character]);
  counted.countedOffsets = countedOffsets;
  counted.older = 1 - updatedIndex;
  return [line >>> 0, character];
}

/**
 * Two offsets in a text that `lineAndCharacter` was called with, each with its result. There are two because errors
 * that start at the same offset and end further and further on, like those of a chain of operators, alternate between
 * start and end.
 */
export class Counted implements Value {
  constructor(
    public countedOffsets: [[u32, u32], [u32, u32]],
    /** The index of the one that was written first. */
    public older: usize,
  ) {}

  static default(): Counted {
    return new Counted(
      [
        [0, 0],
        [0, 0],
      ],
      0,
    );
  }
}

function lineText(text: Bytes, starts: Lasting<u32[]>, line: u32): Bytes {
  const from = starts[line];
  const at = line + 1;
  const to = at < starts.length ? starts[at] : text.length;
  const line2 = trimEndWith(cut(text, from, to), c => {
    if (c === 10 || c === 13 || c === 8232 || c === 8233) return true;
    return false;
  });
  let end = MAX_SHOWN_LINE + 1;
  while (end < line2.length && (line2[end] & 192) === 128) end++;
  return cut(line2, 0, Math.min(line2.length, end));
}

/**
 * Runs the check that `request` describes. Each program is freed with its `Session` as soon as it has been checked.
 * After `then` returns, the threads' caches are dropped too, and the free memory is returned to the system.
 */
export function checkThen(
  request: Pinned<Request>,
  then: (a: Pinned<Report>) => [Pinned<Buf>, [usize, usize]],
): [Pinned<Buf>, [usize, usize]] {
  return checkProvidedThen<[Pinned<Buf>, [usize, usize]]>(request, Provided.default(), then);
}

/**
 * `checkThen`, for a caller that has read some of the files, or that watches them. With `Provided.endsTheProcess`,
 * the other threads free the last program while `then` runs, and nothing else is freed, except under leak detection.
 */
export function checkProvidedThen<R>(request: Pinned<Request>, provided: Pinned<Provided>, then: (a: Pinned<Report>) => R): R {
  // It's somebody else's if `bun lint` or `bun fmt` already created a pool.
  const pool: PoolOfChecks | null = PoolOfChecksGet();
  let threads: usize;
  if (request.threads === 0) {
    threads = getThreadCount();
  } else {
    const n = request.threads;
    threads = n;
  }
  const cwd = pinned(fromNative(request.cwd));
  const appliesToEveryFile = !request.planOptions.projectIsFallback;
  const requestProject = request.project;
  const named = requestProject !== null && appliesToEveryFile ? requestProject : request.paths.length > 0 ? request.paths[0].bytes() : null;
  const project = named !== null ? pinned(fromArgument(cwd.bytes(), named)) : pinned(cwd.clone());
  const disk = pinned(Disk.withAlreadyRead(threads, provided.alreadyRead, project.bytes()).startedIn(cwd.bytes()));
  let diskLives = true;
  try {
    disk.beforeRead = provided.beforeRead;
    disk.scriptsOfPage = provided.scriptsOfPage;
    disk.keepsByteOrderMarks = provided.keepsByteOrderMarks;
    disk.endsTheProcess = provided.endsTheProcess;
    let fitted: Pinned<FittedThreads> | null = null;
    let allowed: Pinned<AllowedThreads> | null;
    if (provided.endsTheProcess as boolean) {
      allowed = null;
    } else if (!(provided.endsTheProcess as boolean) && (request.threads as usize) === 0) {
      const fitted2 = FittedThreads.new(pool);
      fitted = fitted2;
      disk.fitted = fitted2;
      allowed = null;
    } else {
      // A build that asks for a check passes its own number of threads.
      const pool2: PoolOfChecks | null = pool !== null && pool.mayLimit() ? pool : null;
      allowed = AllowedThreads.new(pool2, threads);
    }
    const runsNow = runsNowBegin(CHECKS_NOW, disk.hostIoPool() !== null);
    const libs = request.libs;
    if (libs.kind === LibsKind.Bundled) disk.bundledLibs = libs.value;
    const all = request.scriptKinds;
    const vec = pinned(new Vec<[Pinned<Buf>, ScriptKind]>());
    vec.reserve(all.length);
    for (const [path, kind] of all) {
      const diskPath = pinned(disk.withOnDiskCasing(fromArgument(cwd.bytes(), path.bytes()).bytes()));
      const cow = toPath(diskPath.bytes(), disk.caseSensitive);
      const buf: Pinned<Buf> = cow.kind === CowKind.Borrowed ? Buf.of(cow.value) : cow.value;
      vec.push([buf, kind]);
    }
    disk.scriptKinds.become(vec);
    disk.scriptKindsByExtension.become(
      vecOf<[Pinned<Buf>, ScriptKind]>(request.scriptKindsByExtension.map(x => [pinned(x[0].clone()), x[1]])),
    );
    // Work outside a parallel region runs on this thread.
    const report = pinned(checkRequest(disk, request));
    if (disk.endsTheProcess) {
      report.isCaseSensitive = disk.caseSensitive;
      report.isQuiet = tristate(request.compilerOptions, letters("quiet")) === true;
      report.notInstalled.become(dependenciesNotInstalled(new DiskAsHost(disk), cwd.bytes(), project.bytes(), report.diagnostics.all()));
      const result = then(report);
      if (!HELP_CATCH_MEMORY_ISSUES) diskLives = false;
      return result;
    }
    report.isCaseSensitive = disk.caseSensitive;
    report.isQuiet = tristate(request.compilerOptions, letters("quiet")) === true;
    report.notInstalled.become(dependenciesNotInstalled(new DiskAsHost(disk), cwd.bytes(), project.bytes(), report.diagnostics.all()));
    const result = then(report);
    {
      using made = disk.caches.idle.lock();
      made.unsynchronizedValue.length = 0;
    }
    // The process continues, so the free pages are returned to the system.
    const usesIoPool: boolean | null = runsNowEnd(runsNow);
    if (usesIoPool !== null) {
      if (dedicatedPool() === null) {
        makeOnce(POOL, 0, () => {
          create();
          return true;
        });
        catchUp();
      }
      releaseFreePagesOf(true);
      if (usesIoPool) releaseFreePagesOf(false);
    }
    return result;
  } finally {
    if (diskLives) dropDisk(disk);
  }
}

/**
 * `checkThen`, for a caller that has read some of the files, or that watches them. With `Provided.endsTheProcess`,
 * the other threads free the last program while `then` runs, and nothing else is freed, except under leak detection.
 */
export function checkProvidedThen_HashSetHashSetVecU8AndU32AndBoolAndBoolFxBui2m4hbk(
  request: Pinned<Request>,
  provided: Pinned<Provided>,
  then: (a: Pinned<Report>) => Pinned<HashSet<[Pinned<Buf>, u32, boolean, boolean], typeof OfBufAndU32AndBooleanAndBoolean>>,
): HashSet<[Pinned<Buf>, u32, boolean, boolean], typeof OfBufAndU32AndBooleanAndBoolean> {
  // It's somebody else's if `bun lint` or `bun fmt` already created a pool.
  const pool: PoolOfChecks | null = PoolOfChecksGet();
  let threads: usize;
  if (request.threads === 0) {
    threads = getThreadCount();
  } else {
    const n = request.threads;
    threads = n;
  }
  const cwd = pinned(fromNative(request.cwd));
  const appliesToEveryFile = !request.planOptions.projectIsFallback;
  const requestProject = request.project;
  const named = requestProject !== null && appliesToEveryFile ? requestProject : request.paths.length > 0 ? request.paths[0].bytes() : null;
  const project = named !== null ? pinned(fromArgument(cwd.bytes(), named)) : pinned(cwd.clone());
  const disk = pinned(Disk.withAlreadyRead(threads, provided.alreadyRead, project.bytes()).startedIn(cwd.bytes()));
  let diskLives = true;
  try {
    disk.beforeRead = provided.beforeRead;
    disk.scriptsOfPage = provided.scriptsOfPage;
    disk.keepsByteOrderMarks = provided.keepsByteOrderMarks;
    disk.endsTheProcess = provided.endsTheProcess;
    let fitted: Pinned<FittedThreads> | null = null;
    let allowed: Pinned<AllowedThreads> | null;
    if (provided.endsTheProcess as boolean) {
      allowed = null;
    } else if (!(provided.endsTheProcess as boolean) && (request.threads as usize) === 0) {
      const fitted2 = FittedThreads.new(pool);
      fitted = fitted2;
      disk.fitted = fitted2;
      allowed = null;
    } else {
      // A build that asks for a check passes its own number of threads.
      const pool2: PoolOfChecks | null = pool !== null && pool.mayLimit() ? pool : null;
      allowed = AllowedThreads.new(pool2, threads);
    }
    const runsNow = runsNowBegin(CHECKS_NOW, disk.hostIoPool() !== null);
    const libs = request.libs;
    if (libs.kind === LibsKind.Bundled) disk.bundledLibs = libs.value;
    const all = request.scriptKinds;
    const vec = pinned(new Vec<[Pinned<Buf>, ScriptKind]>());
    vec.reserve(all.length);
    for (const [path, kind] of all) {
      const diskPath = pinned(disk.withOnDiskCasing(fromArgument(cwd.bytes(), path.bytes()).bytes()));
      const cow = toPath(diskPath.bytes(), disk.caseSensitive);
      const buf: Pinned<Buf> = cow.kind === CowKind.Borrowed ? Buf.of(cow.value) : cow.value;
      vec.push([buf, kind]);
    }
    disk.scriptKinds.become(vec);
    disk.scriptKindsByExtension.become(vecOf(request.scriptKindsByExtension.map(x => [pinned(x[0].clone()), x[1]])));
    // Work outside a parallel region runs on this thread.
    const report = pinned(checkRequest(disk, request));
    if (disk.endsTheProcess) {
      report.isCaseSensitive = disk.caseSensitive;
      report.isQuiet = tristate(request.compilerOptions, letters("quiet")) === true;
      report.notInstalled.become(dependenciesNotInstalled(new DiskAsHost(disk), cwd.bytes(), project.bytes(), report.diagnostics.all()));
      const result = then(report);
      if (!HELP_CATCH_MEMORY_ISSUES) diskLives = false;
      return result.moved();
    }
    report.isCaseSensitive = disk.caseSensitive;
    report.isQuiet = tristate(request.compilerOptions, letters("quiet")) === true;
    report.notInstalled.become(dependenciesNotInstalled(new DiskAsHost(disk), cwd.bytes(), project.bytes(), report.diagnostics.all()));
    const result = then(report);
    {
      using made = disk.caches.idle.lock();
      made.unsynchronizedValue.length = 0;
    }
    // The process continues, so the free pages are returned to the system.
    const usesIoPool: boolean | null = runsNowEnd(runsNow);
    if (usesIoPool !== null) {
      if (dedicatedPool() === null) {
        makeOnce(POOL, 0, () => {
          create();
          return true;
        });
        catchUp();
      }
      releaseFreePagesOf(true);
      if (usesIoPool) releaseFreePagesOf(false);
    }
    return result.moved();
  } finally {
    if (diskLives) dropDisk(disk);
  }
}

/**
 * `checkThen`, for a caller that has read some of the files, or that watches them. With `Provided.endsTheProcess`,
 * the other threads free the last program while `then` runs, and nothing else is freed, except under leak detection.
 */
export function checkProvidedThen_SemaDriverReportFn(
  request: Pinned<Request>,
  provided: Pinned<Provided>,
  then: (a: Pinned<Report>) => Pinned<Report>,
): Report {
  // It's somebody else's if `bun lint` or `bun fmt` already created a pool.
  const pool: PoolOfChecks | null = PoolOfChecksGet();
  let threads: usize;
  if (request.threads === 0) {
    threads = getThreadCount();
  } else {
    const n = request.threads;
    threads = n;
  }
  const cwd = pinned(fromNative(request.cwd));
  const appliesToEveryFile = !request.planOptions.projectIsFallback;
  const requestProject = request.project;
  const named = requestProject !== null && appliesToEveryFile ? requestProject : request.paths.length > 0 ? request.paths[0].bytes() : null;
  const project = named !== null ? pinned(fromArgument(cwd.bytes(), named)) : pinned(cwd.clone());
  const disk = pinned(Disk.withAlreadyRead(threads, provided.alreadyRead, project.bytes()).startedIn(cwd.bytes()));
  let diskLives = true;
  try {
    disk.beforeRead = provided.beforeRead;
    disk.scriptsOfPage = provided.scriptsOfPage;
    disk.keepsByteOrderMarks = provided.keepsByteOrderMarks;
    disk.endsTheProcess = provided.endsTheProcess;
    let fitted: Pinned<FittedThreads> | null = null;
    let allowed: Pinned<AllowedThreads> | null;
    if (provided.endsTheProcess as boolean) {
      allowed = null;
    } else if (!(provided.endsTheProcess as boolean) && (request.threads as usize) === 0) {
      const fitted2 = FittedThreads.new(pool);
      fitted = fitted2;
      disk.fitted = fitted2;
      allowed = null;
    } else {
      // A build that asks for a check passes its own number of threads.
      const pool2: PoolOfChecks | null = pool !== null && pool.mayLimit() ? pool : null;
      allowed = AllowedThreads.new(pool2, threads);
    }
    const runsNow = runsNowBegin(CHECKS_NOW, disk.hostIoPool() !== null);
    const libs = request.libs;
    if (libs.kind === LibsKind.Bundled) disk.bundledLibs = libs.value;
    const all = request.scriptKinds;
    const vec = pinned(new Vec<[Pinned<Buf>, ScriptKind]>());
    vec.reserve(all.length);
    for (const [path, kind] of all) {
      const diskPath = pinned(disk.withOnDiskCasing(fromArgument(cwd.bytes(), path.bytes()).bytes()));
      const cow = toPath(diskPath.bytes(), disk.caseSensitive);
      const buf: Pinned<Buf> = cow.kind === CowKind.Borrowed ? Buf.of(cow.value) : cow.value;
      vec.push([buf, kind]);
    }
    disk.scriptKinds.become(vec);
    disk.scriptKindsByExtension.become(
      vecOf<[Pinned<Buf>, ScriptKind]>(request.scriptKindsByExtension.map(x => [pinned(x[0].clone()), x[1]])),
    );
    // Work outside a parallel region runs on this thread.
    const report: Pinned<Report> = checkRequest(disk, request);
    if (disk.endsTheProcess) {
      report.isCaseSensitive = disk.caseSensitive;
      report.isQuiet = tristate(request.compilerOptions, letters("quiet")) === true;
      report.notInstalled.become(dependenciesNotInstalled(new DiskAsHost(disk), cwd.bytes(), project.bytes(), report.diagnostics.all()));
      const result: Pinned<Report> = then(report);
      if (!HELP_CATCH_MEMORY_ISSUES) diskLives = false;
      return result.moved();
    }
    report.isCaseSensitive = disk.caseSensitive;
    report.isQuiet = tristate(request.compilerOptions, letters("quiet")) === true;
    report.notInstalled.become(dependenciesNotInstalled(new DiskAsHost(disk), cwd.bytes(), project.bytes(), report.diagnostics.all()));
    const result: Pinned<Report> = then(report);
    {
      using made = disk.caches.idle.lock();
      made.unsynchronizedValue.length = 0;
    }
    // The process continues, so the free pages are returned to the system.
    const usesIoPool: boolean | null = runsNowEnd(runsNow);
    if (usesIoPool !== null) {
      if (dedicatedPool() === null) {
        makeOnce(POOL, 0, () => {
          create();
          return true;
        });
        catchUp();
      }
      releaseFreePagesOf(true);
      if (usesIoPool) releaseFreePagesOf(false);
    }
    return result.moved();
  } finally {
    if (diskLives) dropDisk(disk);
  }
}

/**
 * `checkThen`, for a caller that has read some of the files, or that watches them. With `Provided.endsTheProcess`,
 * the other threads free the last program while `then` runs, and nothing else is freed, except under leak detection.
 */
export function checkProvidedThen_UnitFn(request: Pinned<Request>, provided: Pinned<Provided>, then: (a: Pinned<Report>) => void): void {
  // It's somebody else's if `bun lint` or `bun fmt` already created a pool.
  const pool: PoolOfChecks | null = PoolOfChecksGet();
  let threads: usize;
  if (request.threads === 0) {
    threads = getThreadCount();
  } else {
    const n = request.threads;
    threads = n;
  }
  const cwd = pinned(fromNative(request.cwd));
  const appliesToEveryFile = !request.planOptions.projectIsFallback;
  const requestProject = request.project;
  const named = requestProject !== null && appliesToEveryFile ? requestProject : request.paths.length > 0 ? request.paths[0].bytes() : null;
  const project = named !== null ? pinned(fromArgument(cwd.bytes(), named)) : pinned(cwd.clone());
  const disk = pinned(Disk.withAlreadyRead(threads, provided.alreadyRead, project.bytes()).startedIn(cwd.bytes()));
  let diskLives = true;
  try {
    disk.beforeRead = provided.beforeRead;
    disk.scriptsOfPage = provided.scriptsOfPage;
    disk.keepsByteOrderMarks = provided.keepsByteOrderMarks;
    disk.endsTheProcess = provided.endsTheProcess;
    let fitted: Pinned<FittedThreads> | null = null;
    let allowed: Pinned<AllowedThreads> | null;
    if (provided.endsTheProcess as boolean) {
      allowed = null;
    } else if (!(provided.endsTheProcess as boolean) && (request.threads as usize) === 0) {
      const fitted2 = FittedThreads.new(pool);
      fitted = fitted2;
      disk.fitted = fitted2;
      allowed = null;
    } else {
      // A build that asks for a check passes its own number of threads.
      const pool2: PoolOfChecks | null = pool !== null && pool.mayLimit() ? pool : null;
      allowed = AllowedThreads.new(pool2, threads);
    }
    const runsNow = runsNowBegin(CHECKS_NOW, disk.hostIoPool() !== null);
    const libs = request.libs;
    if (libs.kind === LibsKind.Bundled) disk.bundledLibs = libs.value;
    const all = request.scriptKinds;
    const vec = pinned(new Vec<[Pinned<Buf>, ScriptKind]>());
    vec.reserve(all.length);
    for (const [path, kind] of all) {
      const diskPath = pinned(disk.withOnDiskCasing(fromArgument(cwd.bytes(), path.bytes()).bytes()));
      const cow = toPath(diskPath.bytes(), disk.caseSensitive);
      const buf: Pinned<Buf> = cow.kind === CowKind.Borrowed ? Buf.of(cow.value) : cow.value;
      vec.push([buf, kind]);
    }
    disk.scriptKinds.become(vec);
    disk.scriptKindsByExtension.become(vecOf(request.scriptKindsByExtension.map(x => [pinned(x[0].clone()), x[1]])));
    // Work outside a parallel region runs on this thread.
    const report = pinned(checkRequest(disk, request));
    if (disk.endsTheProcess) {
      report.isCaseSensitive = disk.caseSensitive;
      report.isQuiet = tristate(request.compilerOptions, letters("quiet")) === true;
      report.notInstalled.become(dependenciesNotInstalled(new DiskAsHost(disk), cwd.bytes(), project.bytes(), report.diagnostics.all()));
      then(report);
      if (!HELP_CATCH_MEMORY_ISSUES) diskLives = false;
      return;
    }
    report.isCaseSensitive = disk.caseSensitive;
    report.isQuiet = tristate(request.compilerOptions, letters("quiet")) === true;
    report.notInstalled.become(dependenciesNotInstalled(new DiskAsHost(disk), cwd.bytes(), project.bytes(), report.diagnostics.all()));
    then(report);
    {
      using made = disk.caches.idle.lock();
      made.unsynchronizedValue.length = 0;
    }
    // The process continues, so the free pages are returned to the system.
    const usesIoPool: boolean | null = runsNowEnd(runsNow);
    if (usesIoPool !== null) {
      if (dedicatedPool() === null) {
        makeOnce(POOL, 0, () => {
          create();
          return true;
        });
        catchUp();
      }
      releaseFreePagesOf(true);
      if (usesIoPool) releaseFreePagesOf(false);
    }
    return;
  } finally {
    if (diskLives) dropDisk(disk);
  }
}

/** The dependencies of a `package.json` that an error mentions and that aren't in any `node_modules`. */
export class NotInstalled implements Value {
  constructor(
    /** The path of the `package.json`. */
    readonly manifest: Inline<Pinned<Buf>>,
    readonly names: Inline<Pinned<Vec<Pinned<Buf>>>>,
    /** True if it's the one that `bun install` in the working directory reads. */
    public isCwdManifest: boolean,
  ) {}

  moved(): NotInstalled {
    return new NotInstalled(this.manifest.moved(), this.names.moved(), this.isCwdManifest);
  }

  become(this: Pinned<NotInstalled>, other: NotInstalled): void {
    this.manifest.become(other.manifest);
    this.names.become(other.names);
    this.isCwdManifest = other.isCwdManifest;
  }
}

/** `Report.notInstalled`. An error without a file is about the project in `project`. */
function dependenciesNotInstalled(host: DynHost, cwd: Bytes, project: Bytes, diagnostics: Lasting<Diagnostic[]>): Records<NotInstalled> {
  // The package name in each message, and the package that has its types.
  const missing = pinned(new Vec<[Bytes, Pinned<Buf>]>());
  for (const diagnostic of diagnostics) {
    // `bun install` here can't install what a package in `node_modules` is missing.
    if (contains(diagnostic.path.bytes(), letters("/node_modules/"))) continue;
    let before: Bytes;
    switch (diagnostic.code) {
      case 2307:
        before = letters("Cannot find module '");
        break;
      case 2688:
        before = letters("Cannot find type definition file for '");
        break;
      case 2882:
        before = CANNOT_FIND_MODULE;
        break;
      default:
        before = NOTHING;
    }
    const specifier2 = stripPrefixBytes(diagnostic.text.bytes(), before);
    let specifier: Bytes;
    if (isAboutBunTypes(diagnostic)) {
      // `console`, `Bun`, `bun:test`
      specifier = letters("bun'");
    } else if (specifier2 !== null && before.length !== 0) {
      specifier = specifier2;
    } else {
      continue;
    }
    const specifier3 = cut(specifier, 0, indexOfCharUsize(specifier, ch("'")) ?? 0);
    if (specifier3.length === 0 || isRelative(specifier3) || containsChar(specifier3, ch(":"))) continue;
    // `@scope/name/path` and `name/path`
    const names = specifier3[0] === ch("@") ? 2 : 1;
    const iterator = split(specifier3, letters("/"));
    const package_ = pinned(new Vec<Bytes>());
    let count = 0;
    while (count < names) {
      const next = iterator.iteratorNext();
      if (next === null) break;
      count++;
      package_.push(next);
    }
    const package_2 = pinned(new Buf());
    let isFirst = true;
    for (const item of package_.all()) {
      if (!isFirst) package_2.push(ch("/"));
      isFirst = false;
      package_2.add(item);
    }
    let from: Bytes;
    if (diagnostic.path.length === 0) {
      from = project;
    } else {
      const path = diagnostic.path.bytes();
      from = parentDirectory(path);
    }
    if (!missing.all().some(x => isSame(x[0], from) && isSame(x[1].bytes(), package_2.bytes()))) missing.push([from, package_2]);
  }
  const left = pinned(ancestors(cwd));
  let cwdManifest: Pinned<Buf> | null = null;
  for (let next = left.iteratorNext(); next !== null; next = left.iteratorNext()) {
    const nextJoin = pinned(join(next, letters("package.json")));
    if (host.isFile(nextJoin.bytes())) {
      cwdManifest = nextJoin;
      break;
    }
  }
  const records = pinned(new Records<NotInstalled>());
  const all = missing.all();
  for (const [from, package_] of all) {
    const left = pinned(ancestors(from));
    let buf: Pinned<Buf> | null = null;
    for (let next = left.iteratorNext(); next !== null; next = left.iteratorNext()) {
      const nextJoin = pinned(join(next, letters("package.json")));
      if (host.isFile(nextJoin.bytes())) {
        buf = nextJoin;
        break;
      }
    }
    const manifest = buf;
    if (manifest === null) continue;
    // Yarn Plug'n'Play doesn't create a `node_modules`. Before Yarn 3 the file is `.pnp.js`.
    const iterator = pinned(ancestors(from));
    let holds: boolean = false;
    for (let dir = iterator.iteratorNext(); dir !== null; dir = iterator.iteratorNext()) {
      if (host.isFile(join(dir, letters(".pnp.cjs")).bytes()) || host.isFile(join(dir, letters(".pnp.js")).bytes())) {
        holds = true;
        break;
      }
    }
    if (holds) continue;
    const text = host.read(manifest.bytes());
    const json = text !== null ? host.parsePackageJson(cowDeref_U8s(text)) : null;
    if (json === null) continue;
    // The types of `@scope/name` are in `@types/scope__name`.
    const mangled = pinned(
      replaceOwned(
        trimStartWith(package_.bytes(), c => c === ch("@")),
        letters("/"),
        letters("__"),
      ),
    );
    const bufs: Lasting<Pinned<Buf>[]> = [concat(letters("@types/"), mangled.bytes()), package_];
    for (const name of bufs) {
      const isListed = DEPENDENCIES_NOT_INSTALLED_TABLE.some(x => {
        const json2 = jsonGet(json, x);
        return json2 !== null && jsonGet(json2, name.bytes()) !== null;
      });
      if (!isListed) continue;
      const iterator = pinned(ancestors(from));
      let holds: boolean = false;
      for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
        if (host.isDir(join(join(next, letters("node_modules")).bytes(), name.bytes()).bytes())) {
          holds = true;
          break;
        }
      }
      if (holds) continue;
      const it = records.all().find(item => isSame(item.manifest.bytes(), manifest.bytes())) ?? null;
      if (!(it !== null && it.names.all().some(other => isSame(other.bytes(), name.bytes())))) {
        if (it !== null) {
          it.names.push(name);
        } else {
          records.push(
            new NotInstalled(manifest.clone(), vecOf([name]), cwdManifest !== null && isSame(cwdManifest.bytes(), manifest.bytes())),
          );
        }
      }
    }
  }
  return records.moved();
}

/**
 * The configuration files that a request has loaded, by path. Finding a path's project loads some of them, and each is
 * loaded once.
 */
class Projects implements Value {
  constructor(
    readonly loaded: Inline<Pinned<HashMap<Pinned<Buf>, Pinned<Project> | ThrownVecConfigError, typeof OfBuf>>>,
    /** `Project.files`, as a set for lookups. */
    readonly files: Inline<Pinned<HashMap<Pinned<Buf>, Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>, typeof OfBuf>>>,
    /**
     * An entry point is JavaScript (`Request.areEntryPoints`). It belongs to the project that would include it
     * under `allowJs`.
     */
    readonly includesJavascript: boolean,
  ) {}

  moved(): Projects {
    return new Projects(this.loaded.moved(), this.files.moved(), this.includesJavascript);
  }

  /** Returns `null` if `config` can't be read. */
  load(this: Pinned<Projects>, disk: Pinned<Disk>, request: Pinned<Request>, config: Bytes): Pinned<Project> | null {
    const result = this.loaded.getOrInsertWith(Buf.of(config), () => {
      const result = caught((): Pinned<Project> => Projects.loadFromDisk(disk, request, config), ThrownVecConfigError);

      return result;
    });
    return !(result instanceof ThrownVecConfigError) ? result : null;
  }

  /** Like `load`, but hands over ownership of the project. */
  take(this: Pinned<Projects>, disk: Pinned<Disk>, request: Pinned<Request>, config: Bytes): Project {
    const i = this.loaded.findBytes(config);
    const loaded: Pinned<Project> | ThrownVecConfigError | null =
      i !== null ? caught((): Pinned<Project> => this.loaded.rows.removeMaybeConfigProject(i), ThrownVecConfigError) : null;
    let project: Pinned<Project>;
    if (loaded !== null) {
      if (loaded instanceof ThrownVecConfigError) throw loaded;
      project = loaded;
    } else {
      project = Projects.loadFromDisk(disk, request, config);
    }
    return project.moved();
  }

  static loadFromDisk(disk: Pinned<Disk>, request: Pinned<Request>, config: Bytes): Project {
    // `bun check` never emits. It's `tsc --noEmit`, which doesn't report errors about output paths. `tsc -b` has no
    // such option.
    const host: DynHost = new DiskAsHost(disk);
    using session = pinned(Session.new());
    return loadOverriding(host, session, config, given => {
      const options = pinned(overridingOptions(request, false));
      const typescriptDefaults = installedTypescriptDefaults(new DiskAsHost(disk), request, config);
      if (typescriptDefaults !== null) options.push(typescriptDefaults);
      return options;
    });
  }

  /**
   * Returns `config`, or else the first of the projects it references, directly or indirectly, that has `file` among
   * its files.
   */
  findProjectWith(
    this: Pinned<Projects>,
    disk: Pinned<Disk>,
    request: Pinned<Request>,
    config: Bytes,
    file: Bytes,
    followsReferences: boolean,
  ): Pinned<Buf> | null {
    const isCaseSensitive = disk.caseSensitive;
    const seen = pinned(new Vec<Pinned<Buf>>());
    const pending = pinned(vecOf<Pinned<Buf>>([Buf.of(config)]));
    // The configuration files still to visit, next one last. It's a loop because a chain of references can be
    // arbitrarily long.
    while (pending.length > 0) {
      const config = pending.pop();
      if (seen.all().some(x => isSamePath(x.bytes(), config.bytes(), isCaseSensitive)) || !disk.isFile(config.bytes())) continue;
      seen.push(config.clone());
      const isNew = !this.files.has(config);
      const includesJavascript = this.includesJavascript;
      const project = this.load(disk, request, config.bytes());
      if (project === null) continue;
      const projectReferences = project.references.all();
      for (let i = projectReferences.length - 1; i >= 0; i--) {
        const projectReference = projectReferences[i];
        if (!followsReferences) continue;
        pending.push(resolveConfigFileNameOfProjectReference(projectReference.path.bytes()));
      }
      if (isNew) {
        let files: Pinned<Vec<Pinned<Buf>>>;
        if (!includesJavascript) {
          files = vecOf(project.files.all().map(x => pinned(x.clone())));
        } else {
          const withJavascript = (hasReferences: boolean): Pinned<Vec<[Pinned<Buf>, Json]>> => {
            const options = pinned(overridingOptions(request, hasReferences));
            options.push([Buf.ofText("allowJs"), { kind: JsonKind.Bool, value: true }]);
            return options;
          };
          let kept: Pinned<Session> | null = null;
          try {
            try {
              const host: DynHost = new DiskAsHost(disk);
              const session = pinned(Session.new());
              kept = session;
              files = pinned(loadOverriding(host, session, config.bytes(), withJavascript)).files;
            } catch (e) {
              if (!(e instanceof ThrownVecConfigError)) throw e;
              files = new Vec<Pinned<Buf>>();
            }
          } finally {
            if (kept !== null) kept.drop();
          }
        }
        const bufs = files.all();
        const set = pinned(HashSet.default2<Pinned<Buf>, typeof OfBuf>(OfBuf));
        for (const buf of bufs) {
          const path = toPath(buf.bytes(), isCaseSensitive);
          const value: Pinned<Buf> = path.kind === CowKind.Borrowed ? Buf.of(path.value) : path.value;
          set.insert(value);
        }
        this.files.insert(config.clone(), set);
      }
      const self = this.files.rows.values.room[this.files.find(config)!];
      const value = cowDeref_U8s(toPath(file, isCaseSensitive));
      if (self.hasBytes(value)) return config;
    }
    return null;
  }

  /**
   * Adds the configuration file and the files of `config` and of the projects it references, directly or indirectly.
   * `seen`: the configuration files.
   */
  filesOfGraph(
    this: Pinned<Projects>,
    disk: Pinned<Disk>,
    request: Pinned<Request>,
    config: Bytes,
    seen: Pinned<Vec<Pinned<Buf>>>,
    files: Pinned<Vec<Pinned<Buf>>>,
  ): void {
    const pending = pinned(vecOf<Pinned<Buf>>([Buf.of(config)]));
    // The configuration files still to add, next one last.
    while (pending.length > 0) {
      const config = pending.pop();
      if (seen.all().some(x => isSamePath(x.bytes(), config.bytes(), disk.caseSensitive)) || !disk.isFile(config.bytes())) continue;
      seen.push(config.clone());
      const project = this.load(disk, request, config.bytes());
      if (project === null) continue;
      for (const file of project.files.all()) files.push(file.clone());
      const projectReferences = project.references.all();
      for (let i = projectReferences.length - 1; i >= 0; i--) {
        pending.push(resolveConfigFileNameOfProjectReference(projectReferences[i].path.bytes()));
      }
    }
  }

  /**
   * Returns the project in which the file at `path` is checked, chosen like the language service does for an open
   * file (`findDefaultConfiguredProject`): the project of the nearest configuration file, or else the first of the
   * projects it references that has the file, as under a solution. Returns `Err` if none of them has it. Then the
   * nearest configuration file is the best candidate, unless it's a solution, which has no files of its own and no
   * options for them.
   */
  ownerOf(
    this: Pinned<Projects>,
    disk: Pinned<Disk>,
    request: Pinned<Request>,
    nearest: Pinned<Buf> | null,
    path: Bytes,
  ): Pinned<Buf> | null {
    const mustInclude = request.planOptions.requiresIncludingProject;
    if (nearest === null) {
      if (mustInclude) throw new ThrownOptionVecU8(null);
      return null;
    }
    const owner = this.findProjectWith(disk, request, nearest.bytes(), path, true);
    if (owner !== null) return owner;
    // `getAncestorConfigFileName`
    let below: Pinned<Buf> = nearest.clone();
    for (;;) {
      // With `--project`, no other configuration file is tried.
      const isOnlyCandidate = request.project !== null && !request.planOptions.projectIsFallback;
      if (!mustInclude || isOnlyCandidate) break;
      // Up to the root. The parent of `/C:` is `/`, which isn't a directory on Windows.
      const iterator = pinned(ancestors(parentDirectory(below.bytes())));
      let parent: Bytes | null = null;
      let count = 0;
      for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
        if (!(count++ >= 1)) continue;
        parent = next;
        break;
      }
      const above: Pinned<Buf> | null = parent !== null ? findConfig(new DiskAsHost(disk), parent) : null;
      if (above === null) break;
      const owner = this.findProjectWith(disk, request, above.bytes(), path, true);
      if (owner !== null) return owner;
      below = above;
    }
    const project = this.load(disk, request, nearest.bytes());
    const isSolution = project !== null && project.files.length === 0 && project.references.length !== 0;
    throw new ThrownOptionVecU8(!isSolution ? nearest : null);
  }
}

class ChecksNow implements Value {
  constructor(
    public count: usize,
    /** Whether one of them, or one that has ended since the count was last 0, reads files on the I/O threads. */
    public usesIoPool: boolean,
  ) {}

  moved(): ChecksNow {
    return new ChecksNow(this.count, this.usesIoPool);
  }

  static none(): GuardedBy<Pinned<ChecksNow>, ChecksNow> {
    "use inline";
    return GuardedBy.new<Pinned<ChecksNow>, ChecksNow>(new ChecksNow(0, false)).moved();
  }
}

/**
 * Returns the project that's checked when there's no configuration file: `files` and what they import, as in `tsc
 * a.ts`. Without `files`, everything below `cwd`.
 */
function projectWithoutConfig(disk: Pinned<Disk>, request: Pinned<Request>, cwd: Bytes, files: Lasting<Pinned<Buf>[]>): Project {
  const options = defaultCompilerOptions();
  if (options.kind === JsonKind.Object) {
    const options2 = options.value;
    if (request.planOptions.takesDefaultsOfTsc) {
      options2.retain(([name]) => {
        return !isText(name.bytes(), "lib");
      });
    }
    const all = request.compilerOptions;
    const source = pinned(new Vec<[Pinned<Buf>, Json]>());
    source.reserve(all.length);
    for (const item of all) {
      const x = item.clone();
      source.push([x.first, x.second]);
    }
    mergeCompilerOptions(options2, source, []);
  }
  return withoutConfig(new DiskAsHost(disk), cwd, options, vecOf(files.map(x => pinned(x.clone()))));
}

const CHECKS_NOW: Pinned<GuardedBy<Pinned<ChecksNow>, ChecksNow>> = pinned(ChecksNow.none());

function runsNowBegin(
  checks: Pinned<GuardedBy<Pinned<ChecksNow>, ChecksNow>>,
  usesIoPool: boolean,
): Pinned<GuardedBy<Pinned<ChecksNow>, ChecksNow>> {
  "use inline";
  using now = checks.lock();
  now.unsynchronizedValue.count++;
  now.unsynchronizedValue.usesIoPool ||= usesIoPool;
  return checks;
}

/** Returns the paths of the configuration files in directories below `top`. */
function nestedConfigs(disk: Pinned<Disk>, top: Bytes): Vec<Pinned<Buf>> {
  const found = pinned(new Vec<Pinned<Buf>>());
  const pending = pinned(vecOf<Pinned<Buf>>([Buf.of(top)]));
  // By real path, because a link can lead back up.
  const visited = pinned(HashSet.default2<Pinned<Buf>, typeof OfBuf>(OfBuf));
  while (pending.length > 0) {
    const dir = pending.pop();
    if (!visited.insert(disk.realpath(dir.bytes()))) continue;
    if (!isSame(dir.bytes(), top)) {
      const configs = pinned(inside(dir.bytes(), letters("tsconfig.json")));
      const configs2 = pinned(inside(dir.bytes(), letters("jsconfig.json")));
      let buf: Pinned<Buf> | null = null;
      for (const item of [configs, configs2] as const) {
        if (disk.isFile(item.bytes())) {
          buf = item;
          break;
        }
      }
      if (buf !== null) found.push(buf);
    }
    for (const name of disk.entries(dir.bytes())[1].all()) {
      // Directories that no project includes by default.
      const isSkipped =
        startsWithText(name.bytes(), ".") ||
        isText(name.bytes(), "node_modules") ||
        isText(name.bytes(), "bower_components") ||
        isText(name.bytes(), "jspm_packages");
      if (!isSkipped) pending.push(inside(dir.bytes(), name.bytes()));
    }
  }
  sharedSortUnstable10(found.all());
  return found.moved();
}

/** `Some` if it's the last, with whether the I/O threads have free pages to return. */
function runsNowEnd(self: Pinned<GuardedBy<Pinned<ChecksNow>, ChecksNow>>): boolean | null {
  const now = self.lock();
  let nowLives = true;
  try {
    now.unsynchronizedValue.count--;
    if (now.unsynchronizedValue.count === 0) {
      const old = now.unsynchronizedValue.usesIoPool;
      now.unsynchronizedValue.usesIoPool = false;
      return old;
    }
    return null;
  } finally {
    if (nowLives) now.drop();
  }
}

/** The error for a directory that has no configuration file at or above it, but has the ones in `below` under it. */
function noProjectHere(cwd: Bytes, below: Lasting<Pinned<Buf>[]>): Diagnostic {
  "use alone";
  "use among threads";
  const text = pinned(concat(letters("No tsconfig.json in '"), cowDeref_U8s(displayedPath(cwd)), letters("' or above it. Below it:")));
  const count = Math.min(below.length, MAX_LISTED);
  for (let i = 0; i < count; i++) {
    const config = below[i];
    text.addShort(0x20200an, 3);
    const config2 = config.bytes();
    text.add(getRelativePathFromDirectory(cwd, config2, true).bytes());
  }
  if (below.length > MAX_LISTED) {
    const more = below.length - MAX_LISTED;
    text.addShort(0x20646e6120200an, 7);
    text.addDigits(more);
    text.addShort(0x65726f6d20n, 5);
  }
  text.addText("\nTo check one: bun check -p ");
  const config = below[0].bytes();
  text.add(getRelativePathFromDirectory(cwd, config, true).bytes());
  text.addText("\nTo check everything below this directory: bun check .");
  return withoutCode([text.bytes()]);
}

const MAX_LISTED: usize = 8;

/** `PlanOptions.reportsOnlyRequestedPaths` */
function notInProject(path: Bytes, configPath: Bytes): Diagnostic {
  return withoutCode([
    letters("'"),
    cowDeref_U8s(displayedPath(path)),
    letters("' is not in the project '"),
    cowDeref_U8s(displayedPath(configPath)),
    letters("'. --no-follow-imports adds no file to it"),
  ]);
}

function checkRequest(disk: Pinned<Disk>, request: Pinned<Request>): Report {
  // `ParseBuildCommandLine`: `Projects` is `fileNames`, or else `.`.
  const project = request.project;
  let request2: Pinned<Request>;
  if (request.build && project === null && request.paths.length === 0) {
    request2 = new Request(
      request.cwd,
      /* project */ letters("."),
      request.listedProjects,
      request.build,
      request.errors,
      request.paths,
      request.areEntryPoints,
      request.scriptKinds,
      request.scriptKindsByExtension,
      request.conditions,
      request.compilerOptions,
      request.threads,
      request.libs,
      request.progress,
      request.order,
      request.planOptions,
      request.stopsLikeTsc,
      request.usesTypescriptWording,
      request.afterFile,
    );
  } else if (request.build && project === null && request.paths.length === 1) {
    const requestProject = request.paths[0];
    request2 = new Request(
      request.cwd,
      requestProject.bytes(),
      request.listedProjects,
      request.build,
      request.errors,
      /* paths */ [],
      request.areEntryPoints,
      request.scriptKinds,
      request.scriptKindsByExtension,
      request.conditions,
      request.compilerOptions,
      request.threads,
      request.libs,
      request.progress,
      request.order,
      request.planOptions,
      request.stopsLikeTsc,
      request.usesTypescriptWording,
      request.afterFile,
    );
  } else {
    request2 = request;
  }
  const report = pinned(checkPaths(disk, request2));
  // Each script is checked once, in its own project, like a file passed as a path.
  const seen = pinned(HashSet.default2<Pinned<Buf>, typeof OfBuf>(OfBuf));
  for (;;) {
    const scripts = pinned(report.scriptsElsewhere.taken());
    scripts.retain(script => seen.insert(script.clone()));
    if (scripts.length === 0) return report.moved();
    // They get run no matter how they were found. See `Request.areEntryPoints`.
    const pageScriptsRequest = pinned(
      new Request(
        request2.cwd,
        request2.project,
        request2.listedProjects,
        request2.build,
        request2.errors,
        /* paths */ scripts.all(),
        /* areEntryPoints */ true,
        request2.scriptKinds,
        request2.scriptKindsByExtension,
        request2.conditions,
        request2.compilerOptions,
        request2.threads,
        request2.libs,
        request2.progress,
        request2.order,
        request2.planOptions,
        request2.stopsLikeTsc,
        request2.usesTypescriptWording,
        request2.afterFile,
      ),
    );
    report.merge(checkPaths(disk, pageScriptsRequest));
    sortAsOneProject(report);
  }
}

function checkPaths(disk: Pinned<Disk>, request: Pinned<Request>): Report {
  const started = nanoseconds(true);
  const cwd = pinned(fromNative(request.cwd));
  const report = pinned(Report.default());
  // `tscCompilation`, `tscBuildCompilation`
  if (request.errors.length !== 0) {
    for (const error of request.errors) report.diagnostics.push(error.clone());
    return report.moved();
  }
  // Report missing paths (TS6053) before loading the config file or any source file.
  const isCaseSensitive = disk.caseSensitive;
  const all = request.paths;
  const yes = pinned(new Vec<Pinned<Buf>>());
  const no = pinned(new Vec<Pinned<Buf>>());
  for (const item of all) {
    const path = pinned(disk.withOnDiskCasing(fileFromArgument(new DiskAsHost(disk), cwd.bytes(), item.bytes()).bytes()));
    if (disk.isDir(path.bytes()) || disk.isFile(path.bytes())) yes.push(path);
    else no.push(path);
  }
  let paths: Pinned<Vec<Pinned<Buf>>> = yes;
  for (const item of no.all()) report.diagnostics.push(global(6053, [displayedPath(item.bytes())]));
  if (request.planOptions.reportsOnlyRequestedPaths) {
    const old = paths;
    paths = new Vec<Pinned<Buf>>();
    const list = pinned(vecOf(old.all()));
    const directories = pinned(
      new ExtractIf<Pinned<Buf>, Pulled<Pinned<Buf>>, Pinned<Buf>>(paths, new Pulled<Pinned<Buf>>(list.all()), path =>
        disk.isDir(path.bytes()),
      ),
    );
    try {
      for (let next = directories.nextBuf(); next !== null; next = directories.nextBuf()) {
        const path = displayedPath(next.bytes());
        report.diagnostics.push(
          withoutCode([letters("'"), cowDeref_U8s(path), letters("' is a directory. --no-follow-imports takes files")]),
        );
      }
    } finally {
      dropExtractIfVecU8Fn(directories);
    }
  }
  if (paths.length === 0 && request.paths.length !== 0) return report.moved();
  const project = request.project;
  const path: Pinned<Buf> | null = project !== null ? disk.withOnDiskCasing(fromArgument(cwd.bytes(), project).bytes()) : null;
  let explicit: Pinned<Buf> | null;
  if (path !== null && request.build) {
    // `ResolvedProjectPaths`, and `upToDateStatusTypeConfigFileNotFound`.
    const config = pinned(resolveConfigFileNameOfProjectReference(path.bytes()));
    if (!disk.isFile(config.bytes())) {
      const notFound = pinned(global(6053, [displayedPath(config.bytes())]));
      report.diagnostics.push(notFound);
      return report.moved();
    }
    explicit = config;
  } else if (path !== null) {
    if (disk.isDir(path.bytes())) {
      const inside = pinned(join(path.bytes(), letters("tsconfig.json")));
      if (!disk.isFile(inside.bytes())) {
        const notFound = pinned(global(5081, [displayedPath(inside.bytes())]));
        report.diagnostics.push(notFound);
        return report.moved();
      }
      explicit = inside;
    } else if (disk.isFile(path.bytes())) {
      explicit = path;
    } else {
      report.diagnostics.push(global(5058, [displayedPath(path.bytes())]));
      return report.moved();
    }
  } else {
    explicit = null;
  }
  let explicit2: Pinned<Buf> | null;
  let fallbackProject: Pinned<Buf> | null;
  if (request.planOptions.projectIsFallback) {
    explicit2 = null;
    fallbackProject = explicit;
  } else {
    explicit2 = explicit;
    fallbackProject = null;
  }
  const explicit22 = explicit2;
  const fallbackProject2 = fallbackProject;
  // `--project`, or else the configuration file nearest to a directory, or else nearest to the working directory.
  // Cached by directory, because a linter run passes every file of a repository.
  const nearestTo = pinned(HashMap.default2<Pinned<Buf>, Pinned<Buf> | null, typeof OfBuf>(OfBuf));
  const configIn = (dir: Bytes): Pinned<Buf> | null => {
    if (explicit22 !== null) return explicit22 !== null ? explicit22.clone() : null;
    const known = nearestTo.lookUpBytes(dir);
    if (known !== undefined) {
      return known !== null ? known.clone() : null;
    }
    const nearest = request.planOptions.staysInsidePackage
      ? findConfigOfPackage(new DiskAsHost(disk), dir)
      : (findConfig(new DiskAsHost(disk), dir) ?? findConfig(new DiskAsHost(disk), cwd.bytes()));
    nearestTo.insert_2(Buf.of(dir), nearest !== null ? nearest.clone() : null);
    return nearest;
  };
  // The project that `tsc` compiles in a directory. If it finds none, the nearest one there is.
  // Judged by name, the way `include` matches files.
  const includesJavascript = request.areEntryPoints && paths.all().some(x => resolveIsJavascript(x.bytes()));
  const projects = pinned(new Projects(HashMap.default2(OfBuf), HashMap.default2(OfBuf), includesJavascript));
  if (paths.length === 0) {
    const dir = cwd.bytes();
    const buf: Pinned<Buf> | null = explicit22 !== null ? explicit22.clone() : null;
    const configFile: Pinned<Buf> | null = buf ?? findConfigFile(new DiskAsHost(disk), dir) ?? configIn(dir);
    if (configFile !== null) {
      const target = pinned(
        new ProjectToCheck(configFile.bytes(), /* named */ null, /* checkedElsewhere */ null, /* run */ null, /* roomSlot */ null),
      );
      const projects2 = GuardedBy.new<Pinned<Projects>, never>(projects);
      return checkProjectOf(disk, request, projects2, target, report, started);
    }
    // `tsc` prints its help here. This doesn't guess which nested project is meant, because they're
    // fixtures and examples as often as packages. Before a run (`--check`), a list of commands that don't
    // run anything is useless, so it's skipped.
    const below = request.areEntryPoints ? pinned(new Vec<Pinned<Buf>>()) : pinned(nestedConfigs(disk, cwd.bytes()));
    if (below.length !== 0) {
      report.diagnostics.push(noProjectHere(cwd.bytes(), below.all()));
      return report.moved();
    }
    // Checks whatever is here, with the default options.
    paths.push(cwd.clone());
  }
  // Each file is checked in its own project, once.
  const byProject = pinned(new Vec<[Pinned<Buf> | null, Extent, Pinned<Vec<Pinned<Buf>>>]>());
  const add = (owner: Pinned<Buf> | null, extent: Extent, file: Pinned<Buf>): void => {
    const bufs = byProject.all();
    let project: One<[Pinned<Buf> | null, Extent, Pinned<Vec<Pinned<Buf>>>]> | null = null;
    for (let i = bufs.length - 1; i >= 0; i--) {
      let holds = bufs[i][1] === extent;
      if (holds) {
        const a = bufs[i][0];
        if (a !== null && owner !== null) {
          // Searches from the end, because most files are in the same project as the previous one.
          const a2 = a.bytes();
          const b = owner.bytes();
          holds = isSamePath(a2, b, isCaseSensitive);
        } else {
          holds = a === null && owner === null;
        }
      }
      if (holds) {
        project = oneOf(bufs, i);
        break;
      }
    }
    if (project !== null) {
      project[0][2].push(file);
      return;
    }
    byProject.push([owner, extent, vecOf([file])]);
  };
  for (const path of paths.all()) {
    if (!disk.isDir(path.bytes())) {
      const listedProjects = request.listedProjects;
      const listed: Lasting<Pinned<Buf>[]> =
        listedProjects !== null && explicit22 === null ? listedProjects.of(path.bytes(), isCaseSensitive) : [];
      let first: Pinned<Buf> | null = null;
      for (const item of listed) {
        const projectWith = projects.findProjectWith(disk, request, item.bytes(), path.bytes(), false);
        if (projectWith !== null) {
          first = projectWith;
          break;
        }
      }
      if (first !== null) {
        add(first, Extent.Project, pinned(path.clone()));
        continue;
      }
      const nearest = configIn(parentDirectory(path.bytes()));
      const result = caught(
        () => projects.ownerOf(disk, request, nearest !== null ? nearest.clone() : null, path.bytes()),
        ThrownOptionVecU8,
      );
      if (
        result instanceof ThrownOptionVecU8 &&
        result.error === null &&
        request.planOptions.reportsOnlyRequestedPaths &&
        nearest !== null
      ) {
        // A solution has no files of its own.
        report.diagnostics.push(notInProject(path.bytes(), nearest.bytes()));
      } else if (result instanceof ThrownOptionVecU8 && request.planOptions.requiresIncludingProject) {
        if (fallbackProject2 !== null) {
          add(fallbackProject2 !== null ? pinned(fallbackProject2.clone()) : null, Extent.Project, pinned(path.clone()));
        }
      } else {
        if (!(!(result instanceof ThrownOptionVecU8) || result instanceof ThrownOptionVecU8)) unreachable();
        const owner = !(result instanceof ThrownOptionVecU8) ? result : result instanceof ThrownOptionVecU8 ? result.error : unreachable();
        add(owner, Extent.Project, pinned(path.clone()));
      }
      continue;
    }
    // A directory means the part of the project that's inside it. The project is the one that would be checked from
    // there without an argument, so that `bun check .` equals `bun check`. The projects list their own files. A
    // configuration file in the directory is checked too.
    const dir = path.bytes();
    const buf: Pinned<Buf> | null = explicit22 !== null ? explicit22.clone() : null;
    const configFile: Pinned<Buf> | null = buf ?? findConfigFile(new DiskAsHost(disk), dir) ?? configIn(dir);
    if (configFile !== null) {
      const config = configFile;
      const configs = pinned(new Vec<Pinned<Buf>>());
      const files = pinned(new Vec<Pinned<Buf>>());
      projects.filesOfGraph(disk, request, config.bytes(), configs, files);
      files.retain(file => containsPath(path.bytes(), file.bytes(), isCaseSensitive));
      if (files.length !== 0) {
        for (const config of configs.all()) {
          if (!containsPath(path.bytes(), config.bytes(), isCaseSensitive)) continue;
          files.push(config);
        }
        sharedSortByCachedKey<Pinned<Buf>, Pinned<Buf>>(
          files.all(),
          it => {
            const path = toPath(it.bytes(), isCaseSensitive);
            const buf: Pinned<Buf> = path.kind === CowKind.Borrowed ? Buf.of(path.value) : path.value;
            return buf;
          },
          vecU8CmpOrd,
        );
        files.dedupAt((i, k) => {
          const a = files.room[i].bytes();
          const b = files.room[k].bytes();
          return isSamePath(a, b, isCaseSensitive);
        });
        for (const file of files.all()) add(pinned(config.clone()), Extent.Graph, file);
        continue;
      }
    }
    // The project has nothing there, as in `bun check scripts`, or there's no project. Each configuration file at,
    // above or below the directory decides about the files nearest to it.
    const below = explicit22 !== null ? pinned(new Vec<Pinned<Buf>>()) : pinned(nestedConfigs(disk, path.bytes()));
    const bufs: Lasting<(Pinned<Buf> | null)[]> = [configIn(path.bytes())];
    const belowBufs = below.all();
    const count = 1 + belowBufs.length;
    for (let i = 0; i < count; i++) {
      const config = i < 1 ? bufs[i] : belowBufs[i - 1];
      const dir = config !== null ? parentDirectory(config.bytes()) : null;
      let bytes: Bytes | null;
      if (dir !== null) {
        const b = path.bytes();
        bytes = !isSamePath(dir, b, isCaseSensitive) && containsPath(path.bytes(), dir, isCaseSensitive) ? dir : null;
      } else {
        bytes = null;
      }
      const top = bytes ?? path.bytes();
      // A configuration file that can't be read excludes nothing. `checkProjectOf` reports it.
      const project = config !== null ? projects.load(disk, request, config.bytes()) : null;
      const files =
        project !== null
          ? pinned(project.filesUnder(new DiskAsHost(disk), top))
          : pinned(projectWithoutConfig(disk, request, cwd.bytes(), []).filesUnder(new DiskAsHost(disk), top));
      const included = pinned(new Vec<[Pinned<Buf> | null, Pinned<Buf>]>());
      const others = pinned(new Vec<[Pinned<Buf> | null, Pinned<Buf>]>());
      for (const file of files.all()) {
        const buf = configIn(parentDirectory(file.bytes()));
        if (buf === null || config === null ? buf === null && config === null : isSame(buf.bytes(), config.bytes())) {
          const owner = caught(
            () => projects.ownerOf(disk, request, config !== null ? config.clone() : null, file.bytes()),
            ThrownOptionVecU8,
          );
          if (!(owner instanceof ThrownOptionVecU8)) {
            included.push([owner, file]);
          } else {
            const nearest = owner.error;
            others.push([nearest, file]);
          }
        }
      }
      // A directory means the files the project has in it. If the project has none there, as in `bun check
      // scripts`, it means every file the project doesn't exclude.
      const files2 = included.length === 0 ? others : included;
      const bufs2 = files2.all();
      for (const [owner, file] of bufs2) add(owner, Extent.Project, file);
    }
  }
  // Drops a file that was passed in addition to a directory that contains it.
  const bufs = byProject.all();
  const set = pinned(HashSet.default2<Pinned<Buf>, typeof OfBuf>(OfBuf));
  for (const part of bufs) {
    if (part[1] !== Extent.Graph) continue;
    for (const value of part[2].all()) {
      const path = toPath(value.bytes(), isCaseSensitive);
      const buf: Pinned<Buf> = path.kind === CowKind.Borrowed ? Buf.of(path.value) : path.value;
      set.insert(buf);
    }
  }
  const byProjectBufs = byProject.all();
  for (let i = 0; i < byProjectBufs.length; i++) {
    const files = byProjectBufs[i][2];
    if (byProjectBufs[i][1] === Extent.Project) {
      files.retain(it => {
        const value = cowDeref_U8s(toPath(it.bytes(), isCaseSensitive));
        return !set.hasBytes(value);
      });
    }
  }
  const runsConcurrently = request.planOptions.memory !== 0 && disk.threads > 1;
  if (!(runsConcurrently && byProject.length > disk.threads)) {
    byProject.retain(it => {
      return (
        fallbackProject2 === null ||
        !(it[0] === null || fallbackProject2 === null
          ? it[0] === null && fallbackProject2 === null
          : isSame(it[0].bytes(), fallbackProject2.bytes()))
      );
    });
  }
  const onlyGlobals = request.planOptions.onlyGlobals;
  byProject.retain(it => it[2].length !== 0 && !(onlyGlobals && it[0] === null));
  const isRejected = request.planOptions.reportsOnlyRequestedPaths && report.diagnostics.length !== 0;
  if (byProject.length === 0 && (onlyGlobals || isRejected)) return report.moved();
  if (byProject.length === 0) {
    report.diagnostics.push(
      withoutCode([
        letters("Nothing to check: no TypeScript files in '"),
        cowDeref_U8s(displayedPath(paths.room[0].bytes())),
        letters("'"),
      ]),
    );
    return report.moved();
  }
  const isSingleProject = byProject.length === 1;
  const bufs2 = byProject.all();
  const pathsByProject = pinned(new Vec<Pinned<Vec<Pinned<Buf>>>>());
  pathsByProject.reserve(bufs2.length);
  for (const item of bufs2) {
    const files = item[2].all();
    const vec = pinned(new Vec<Pinned<Buf>>());
    vec.reserve(files.length);
    for (const file of files) {
      const path = toPath(file.bytes(), isCaseSensitive);
      const buf: Pinned<Buf> = path.kind === CowKind.Borrowed ? Buf.of(path.value) : path.value;
      vec.push(buf);
    }
    pathsByProject.push(vec);
  }
  const pathsByProjectBufs = pathsByProject.all();
  const set2 = pinned(HashSet.default2<Bytes, typeof OfBytes4>(OfBytes4));
  for (const part of pathsByProjectBufs) {
    for (const value of part.all()) set2.insert(value.bytes());
  }
  // Declared before any program's session, so it's dropped after them.
  const runSession = pinned(Session.new());
  let runSessionLives = true;
  try {
    const maxConcurrent = (request.planOptions.memory as usize) === 0 ? 1 : Math.min(disk.threads, byProject.length);
    // Programs with the most files go first, so that no thread starts a large one when the others are nearly done.
    const end = byProject.length;
    const inOrder = pinned(new Vec<usize>());
    inOrder.reserve(end);
    for (let item = 0; item < end; item++) inOrder.push(item);
    if (maxConcurrent > 1) sharedSortByKey2(inOrder.all(), given => byProject.room[given][2].length, reverseUsizeCmp);
    let run: Pinned<Run> | null;
    if (!isSingleProject) {
      const iterator = pinned(disk.providedPaths());
      const set2 = pinned(HashSet.default2<Pinned<Buf>, typeof OfBuf>(OfBuf));
      for (let next = iterator.next(); next !== null; next = iterator.next()) {
        const value = pinned(next.clone());
        set2.insert(value);
      }
      const run2 = pinned(Run.new(runSession, set2));
      run = request.planOptions.sharesEveryFile ? run2 : run2.sharingOnlyDeclarationFiles();
    } else {
      run = null;
    }
    const run2 = run;
    const projects2 = GuardedBy.new<Pinned<Projects>, never>(projects);
    const sharedBytes = (): usize => (run2 !== null ? run2.getBytes() : 0);
    const shares: Pinned<Shares> | null = maxConcurrent > 1 ? Shares.new(disk.threads, byProject.length) : null;
    const fitted = disk.fitted;
    const x = shares !== null;
    if (fitted !== null && x) fitted.allowed.raiseTo(disk.threads);
    {
      using made = disk.shares.lock();
      made.unsynchronizedValue = shares;
    }
    const room = pinned(
      new Room(
        /* bytes */ Math.max(0 + Math.trunc(request.planOptions.memory / 4), 0x40000000),
        sharedBytes,
        disk.threads,
        shares,
        GuardedBy.new<Pinned<RoomUsage>, RoomUsage>(RoomUsage.default()).moved(),
        /* hasChanged */ Condition.new(),
      ),
    );
    const next = only<usize>(0);
    const bufs = byProject.all();
    const reports = pinned(new Vec<Pinned<GuardedBy2<Pinned<Report> | null>>>());
    reports.reserve(bufs.length);
    for (const buf of bufs) reports.push(GuardedBy2.new<Pinned<Report> | null>(null));
    const checkNextPrograms = (): void => {
      // Each program starts once there are threads and memory for it.
      for (;;) {
        let turn: usize = next[0];
        let isDone = false;
        while (!isDone) {
          const old = Relaxed.compareExchange(next, 0, turn, turn + 1);
          isDone = old === turn;
          turn = old;
        }
        if (turn >= inOrder.length) return;
        const index = inOrder.room[turn];
        const [config, extent, files] = byProject.room[index];
        const bufs = pathsByProject.room[index].all();
        const set3 = pinned(HashSet.default2<Bytes, typeof OfBytes4>(OfBytes4));
        for (const buf of bufs) set3.insert(buf.bytes());
        const iterator: Difference<Bytes, typeof OfBytes4> = new Difference<Bytes, typeof OfBytes4>(
          new Iter<Bytes>(set2.all.all(), 0),
          set3,
        );
        const set4 = pinned(HashSet.default2<Bytes, typeof OfBytes4>(OfBytes4));
        for (;;) {
          let value: Bytes | null = null as Bytes | null;
          for (;;) {
            const next = iterator.iter.next();
            if (next === null) break;
            if (!iterator.other.has(next)) {
              value = next;
              break;
            }
          }
          if (value === null) break;
          set4.insert(value);
        }
        using roomSlot = pinned(room.enter(turn, files.length, set2.all.length));
        const target = pinned(
          new ProjectToCheck(
            config !== null ? config.bytes() : null,
            /* named */ [extent, files.all()],
            /* checkedElsewhere */ !isSingleProject ? set4 : null,
            run2 !== null &&
              (fallbackProject2 === null ||
                !(config === null || fallbackProject2 === null
                  ? config === null && fallbackProject2 === null
                  : isSame(config.bytes(), fallbackProject2.bytes())))
              ? run2
              : null,
            maxConcurrent > 1 ? roomSlot : null,
          ),
        );
        const soFar = pinned(Report.default());
        const began = nanoseconds(true);
        const checked = pinned(checkProjectOf(disk, request, projects2, target, soFar, began));
        using made = reports.room[index].lock();
        made.unsynchronizedValue = checked;
      }
    };
    // A thread that loads and checks a program needs a worker's stack. The calling thread only has the stack it was
    // given, so in that case it just waits.
    scopeLater(scope => {
      const threads = maxConcurrent > 1 ? maxConcurrent : 0;
      let started: usize = 0;
      for (let i = 0; i < threads; i++) {
        // If the thread can't be spawned, the others check its share.
        const thread = builderSpawnScopedApart(scope, () => {
          // Same as a pool thread does when it starts, because the parsers check the stack.
          checkNextPrograms();
        });
        started += bitOf(thread !== null);
      }
      if (started === 0) {
        checkNextPrograms();
        return;
      }
    });
    {
      using made = disk.shares.lock();
      made.unsynchronizedValue = null;
    }
    for (const checked of reports.all()) {
      const checked2 = checked.unsynchronizedValue;
      checked.unsynchronizedValue = null;
      if (checked2 === null) continue;
      report.projectsChecked += Math.max(checked2.projectsChecked, bitOf(!isSingleProject));
      report.merge(checked2);
    }
    report.loadTime = saturatingSubU64(saturatingSubU64(nanoseconds(true), started), report.checkTime);
    if (request.planOptions.sharesEveryFile) report.sharedParses += run2 !== null ? run2.getParses() : 0;
    if (!isSingleProject) sortAsOneProject(report);
    return report.moved();
  } finally {
    if (runSessionLives) runSession.drop();
  }
}

/** The scope of the files that a check is limited to. */
const enum Extent {
  /** They're in the project, or get added to it. The projects it references are built in full. */
  Project,
  /**
   * They're in the project or in the projects it references, directly or indirectly, as files or configuration
   * files. Among these projects, one without such a file is skipped unless a project with such a file references it,
   * and one that consists only of such files is checked in full.
   */
  Graph,
}

/** The input of `checkProjectOf`. */
class ProjectToCheck implements Value {
  constructor(
    /** `null`: there is no configuration file. */
    public config: Bytes | null,
    /** `null`: all of its files. */
    readonly named: [Extent, Lasting<Pinned<Buf>[]>] | null,
    /** The files that are checked in another project, by `tspath.Path`. This one may import them. */
    readonly checkedElsewhere: Pinned<HashSet<Bytes, typeof OfBytes4>> | null,
    /** The request's `Run`, if it has more than one project. */
    readonly run: Pinned<Run> | null,
    /** Its slot among the programs that run at the same time. */
    readonly roomSlot: Pinned<RoomSlot> | null,
  ) {}
}

/**
 * Limits how many programs of a request run at the same time: as many as there are threads and memory for. A program's
 * memory use isn't known before its files are found. Until then it's estimated as the average of the programs that
 * have ended. From then on it's estimated as its current size plus what a check has added on average. A program that
 * turns out larger than the available room continues once others have ended.
 */
class Room implements Value {
  constructor(
    /** The memory budget of the process. */
    readonly bytes: usize,
    /** The size in bytes of what the programs share, which grows. */
    readonly sharedBytes: () => usize,
    readonly threads: usize,
    /** `null`: the programs run one after the other, with all threads. */
    readonly shares: Pinned<Shares> | null,
    readonly usage: Inline<Pinned<GuardedBy<Pinned<RoomUsage>, RoomUsage>>>,
    readonly hasChanged: Condition,
  ) {}

  /**
   * True if the programs' estimates may add up to `bytes`. Then the request uses at most half as much again as when
   * it runs one program after the other, which takes the shared part plus the largest program, and the process uses
   * at most `this.bytes`. Part of what the estimates cover is already resident, so this errs on the safe side.
   */
  hasRoomFor(this: Pinned<Room>, usage: Pinned<RoomUsage>, bytes: usize): boolean {
    const sharedBytes = this.sharedBytes();
    const oneAfterTheOther = sharedBytes + usage.largest;
    return (
      bytes <= Math.max(usage.largest + Math.trunc(oneAfterTheOther / 2), this.threads * ROOM_SMALL) && sharedBytes + bytes <= this.bytes
    );
  }

  /** Waits, for a program that has `threads`. They're lent out in the meantime. */
  wait(this: Pinned<Room>, usage: Pinned<GuardedBy<Pinned<RoomUsage>, RoomUsage>>, threads: usize): void {
    const shares = this.shares;
    if (shares !== null) shares.lend(threads);
    usage.unsynchronizedValue.waiting++;
    this.hasChanged.waitGuarded(usage);
    usage.unsynchronizedValue.waiting--;
    const shares2 = this.shares;
    if (shares2 !== null) shares2.takeBack(threads);
  }

  /**
   * Enters program number `turn`, which has `files` of `all` files. Waits until it has its threads, and until
   * there's room for one more program or nothing else runs.
   */
  enter(this: Pinned<Room>, turn: usize, files: usize, all: usize): RoomSlot {
    const threads = Math.min(Math.max(Math.trunc((files * this.threads) / Math.max(all, 1)), 1), this.threads);
    const shares = this.shares;
    if (shares !== null) shares.take(turn, threads);
    using usage = this.usage.lock();
    for (;;) {
      const bytes = Math.max(
        0 + Math.trunc(usage.unsynchronizedValue.endedBytes / Math.max(usage.unsynchronizedValue.ended, 1)),
        ROOM_SMALL,
      );
      if (usage.unsynchronizedValue.programs === 0 || this.hasRoomFor(usage.unsynchronizedValue, usage.unsynchronizedValue.bytes + bytes)) {
        usage.unsynchronizedValue.programs++;
        usage.unsynchronizedValue.bytes += bytes;
        return new RoomSlot(
          /* room */ this,
          bytes,
          /* found */ 0,
          /* isContinuing */ false,
          threads,
          /* fitsOneThread */ files * this.threads <= all,
        );
      }
      this.wait(usage, threads);
    }
  }
}

class RoomUsage implements Value {
  constructor(
    public bytes: usize,
    public programs: usize,
    /** Programs whose files are found and that are continuing. */
    public continuingPrograms: usize,
    /** Programs waiting for room. */
    public waiting: usize,
    /** The largest size of a program so far. */
    public largest: usize,
    public ended: usize,
    /** The total size of the programs that have ended. */
    public endedBytes: usize,
    /** The part of it that they allocated after their files were found. */
    public added: usize,
  ) {}

  moved(): RoomUsage {
    return new RoomUsage(
      this.bytes,
      this.programs,
      this.continuingPrograms,
      this.waiting,
      this.largest,
      this.ended,
      this.endedBytes,
      this.added,
    );
  }

  static default(): RoomUsage {
    "use inline";
    return new RoomUsage(
      /* bytes */ 0,
      /* programs */ 0,
      /* continuingPrograms */ 0,
      /* waiting */ 0,
      /* largest */ 0,
      /* ended */ 0,
      /* endedBytes */ 0,
      /* added */ 0,
    );
  }
}

/** A program's slot in a `Room`, held until it's dropped. */
class RoomSlot implements Value {
  readonly bytesAt: Inline<Lasting<usize[]>, 1>;

  get bytes(): usize {
    return this.bytesAt[0];
  }

  set bytes(x: usize) {
    this.bytesAt[0] = x;
  }

  readonly foundAt: Inline<Lasting<usize[]>, 1>;

  get found(): usize {
    return this.foundAt[0];
  }

  set found(x: usize) {
    this.foundAt[0] = x;
  }

  readonly isContinuingAt: Inline<Lasting<boolean[]>, 1>;

  get isContinuing(): boolean {
    return this.isContinuingAt[0];
  }

  set isContinuing(x: boolean) {
    this.isContinuingAt[0] = x;
  }

  constructor(
    readonly room: Pinned<Room>,
    bytes: usize,
    /** Its size when its files were found. */
    found: usize,
    isContinuing: boolean,
    /** Its share of the threads. */
    readonly threads: usize,
    /** Its share of the files is no more than one thread's share of the work, so one thread checks it. */
    readonly fitsOneThread: boolean,
  ) {
    this.bytesAt = [bytes];
    this.foundAt = [found];
    this.isContinuingAt = [isContinuing];
  }

  setEstimate(this: Pinned<RoomSlot>, usage: Pinned<RoomUsage>, bytes: usize): void {
    "use inline";
    usage.bytes = Math.max(usage.bytes - Relaxed.exchange(this.bytesAt, 0, bytes), 0) + bytes;
  }

  /**
   * Call once the program's files are found and its size is `bytes`. Waits until there's room for its expected size,
   * or until no other program is continuing.
   */
  filesFound(this: Pinned<RoomSlot>, bytes: usize): void {
    using usage = this.room.usage.lock();
    this.foundAt[0] = bytes;
    usage.unsynchronizedValue.largest = Math.max(usage.unsynchronizedValue.largest, bytes);
    const expected = bytes + Math.trunc(usage.unsynchronizedValue.added / Math.max(usage.unsynchronizedValue.ended, 1));
    this.setEstimate(usage.unsynchronizedValue, expected);
    this.room.hasChanged.notifyAll();
    while (
      usage.unsynchronizedValue.continuingPrograms > 0 &&
      !this.room.hasRoomFor(usage.unsynchronizedValue, usage.unsynchronizedValue.bytes)
    ) {
      this.room.wait(usage, this.threads);
    }
    usage.unsynchronizedValue.continuingPrograms++;
    this.isContinuingAt[0] = true;
  }

  /** Records the program's final size, `bytes`. */
  recordFinalSize(this: Pinned<RoomSlot>, bytes: usize): void {
    using usage = this.room.usage.lock();
    const found = this.foundAt[0];
    usage.unsynchronizedValue.largest = Math.max(usage.unsynchronizedValue.largest, bytes);
    usage.unsynchronizedValue.ended++;
    usage.unsynchronizedValue.endedBytes += bytes;
    usage.unsynchronizedValue.added += Math.max(bytes - found, 0);
    this.setEstimate(usage.unsynchronizedValue, bytes);
  }

  drop(this: Pinned<RoomSlot>): void {
    const usage = this.room.usage.lock();
    let usageLives = true;
    try {
      usage.unsynchronizedValue.bytes = Math.max(usage.unsynchronizedValue.bytes - this.bytesAt[0], 0);
      usage.unsynchronizedValue.programs--;
      if (this.isContinuingAt[0]) usage.unsynchronizedValue.continuingPrograms--;
      const hasWaitingProgram = usage.unsynchronizedValue.waiting > 0;
      usageLives = false;
      usage.drop();
      // Memory of this program that the allocator retains for reuse is resident too.
      this.room.hasChanged.notifyAll();
      const shares = this.room.shares;
      if (shares !== null) {
        shares.giveBack(this.threads);
        return;
      }
      return;
    } finally {
      if (usageLives) usage.drop();
    }
  }

  [Symbol.dispose](this: Pinned<RoomSlot>): void {
    "use inline";
    this.drop();
  }
}

/** There's always room for a program of this size on each thread, unless `bytes` is too small. */
const ROOM_SMALL: usize = 0x4000000;

function checkProjectOf(
  disk: Pinned<Disk>,
  request: Pinned<Request>,
  projects: Pinned<GuardedBy<Pinned<Projects>, never>>,
  target: Pinned<ProjectToCheck>,
  report: Pinned<Report>,
  started: Instant,
): Report {
  const config = target.config;
  let project: Pinned<Project>;
  if (config !== null) {
    let kept: Pinned<GuardedBy<Pinned<Projects>, never>> | null = null as Pinned<GuardedBy<Pinned<Projects>, never>> | null;
    try {
      let project2: Pinned<Project> | ThrownVecConfigError;
      try {
        const made = projects.lock();
        kept = made;
        project2 = made.unsynchronizedValue.take(disk, request, config);
      } catch (e) {
        if (!(e instanceof ThrownVecConfigError)) throw e;
        project2 = e;
      }
      if (!(project2 instanceof ThrownVecConfigError)) {
        project = project2;
      } else {
        const errors = project2.error;
        // `tscCompilation`: "these are unrecoverable errors--exit to report them as diagnostics". For a build it's
        // `upToDateStatusTypeConfigFileNotFound`.
        const isCaseSensitive = disk.caseSensitive;
        const named = target.named;
        const all: Lasting<Pinned<Buf>[]> = named !== null ? named[1] : [];
        let last: [Pinned<Buf>, Cow<Bytes, Pinned<Buf>>, Pinned<Vec<u32>>] | null = null as
          [Pinned<Buf>, Cow<Bytes, Pinned<Buf>>, Pinned<Vec<u32>>] | null;
        const configErrors = errors.all();
        const diagnostics = pinned(new Records<Diagnostic>());
        diagnostics.reserve(configErrors.length);
        for (const configError of configErrors) {
          const ref = new Ref<[Pinned<Buf>, Cow<Bytes, Pinned<Buf>>, Pinned<Vec<u32>>] | null>(last);
          const diagnostic = pinned(diagnosticFromConfigError(new DiskAsHost(disk), config, configError, ref));
          last = ref.value;
          diagnostics.push(diagnostic);
        }
        if (!request.planOptions.rejectsBrokenConfigurations) {
          if (request.build) {
            report.diagnostics.push(global(6053, [displayedPath(config)]));
          } else {
            for (const diagnostic of diagnostics.all()) report.diagnostics.push(diagnostic.clone());
          }
          report.loadTime = saturatingSubU64(nanoseconds(true), started);
        }
        const x = pinned(Buf.of(config));
        const vec = pinned(new Vec<Pinned<Buf>>());
        vec.reserve(all.length);
        for (const item of all) {
          const path = toPath(item.bytes(), isCaseSensitive);
          const buf: Pinned<Buf> = path.kind === CowKind.Borrowed ? Buf.of(path.value) : path.value;
          vec.push(buf);
        }
        report.rejectedPrograms.push(new RejectedProgram(x.moved(), diagnostics.moved(), vec.moved()));
        return report.moved();
      }
    } finally {
      if (kept !== null) kept.drop();
    }
  } else {
    const cwd = pinned(fromNative(request.cwd));
    const named = target.named;
    const files: Lasting<Pinned<Buf>[]> = named !== null ? named[1] : [];
    project = projectWithoutConfig(disk, request, cwd.bytes(), files);
  }
  const isCaseSensitive = disk.caseSensitive;
  const targetNamed = target.named;
  let named2: [Extent, Pinned<Vec<Pinned<Buf>>>] | null;
  if (targetNamed !== null) {
    const [extent, named] = targetNamed;
    // Without a configuration file they are the project.
    const addsFiles = !request.planOptions.onlyGlobals && !(request.planOptions.reportsOnlyRequestedPaths && target.config !== null);
    if (extent === Extent.Project && addsFiles) {
      // Load the whole project even when only some files are checked. Global declarations and module
      // augmentations from any file affect every other file, so a file must produce the same errors with and
      // without path arguments.
      const all = project.files.all();
      const set = pinned(HashSet.default2<Cow<Bytes, Pinned<Buf>>, typeof OfCowU8s>(OfCowU8s));
      for (const item of all) {
        const value = toPath(item.bytes(), isCaseSensitive);
        set.insert(value);
      }
      const more = pinned(new Vec<Pinned<Buf>>());
      for (const item of named) {
        if (!set.insert(toPath(item.bytes(), isCaseSensitive))) continue;
        more.push(item.clone());
      }
      if (more.length !== 0) project.options.ownRoots = project.files.length;
      project.files.add(more.all());
      project.options.files.become(vecOf<Pinned<Buf>>(project.files.all().map(x => pinned(x.clone()))));
      // An empty file set in the config file isn't an error when path arguments provide the roots.
      project.errors.retain(e => e.code !== 18003 && e.code !== 18002);
    }
    // From here on they're only used for lookups.
    const named3 = pinned(new Vec<Pinned<Buf>>());
    named3.reserve(named.length);
    for (const item of named) {
      const path = toPath(item.bytes(), isCaseSensitive);
      const buf: Pinned<Buf> = path.kind === CowKind.Borrowed ? Buf.of(path.value) : path.value;
      named3.push(buf);
    }
    sharedSortUnstable10(named3.all());
    named2 = [extent, named3];
  } else {
    named2 = null;
  }
  let named3: [Extent, Lasting<Pinned<Buf>[]>] | null;
  if (named2 !== null) {
    const [extent, files] = named2;
    named3 = [extent, files.all()];
  } else {
    named3 = null;
  }
  // Done after the configuration file is read, so what it includes and whether its options are consistent is judged
  // the same as in a plain `bun check`.
  if (request.areEntryPoints && named3 !== null && named3[1].some(x => isJavascriptFile(new DiskAsHost(disk), x.bytes())))
    project.options.allowJs = true;
  if (request.build || project.references.length !== 0)
    return checkWithReferences(disk, project, request, report, started, named3, target.checkedElsewhere, target.run, target.roomSlot);
  // All target its files were passed, so the whole project is checked, including files that nothing imports.
  let extents: [Extent, Lasting<Pinned<Buf>[]>] | null;
  if (named3 !== null) {
    const [extent, named] = named3;
    extents = !(extent === Extent.Graph && project.files.all().every(x => isAmong(named, cowDeref_U8s(toPath(x.bytes(), isCaseSensitive)))))
      ? named3
      : null;
  } else {
    extents = null;
  }
  const named = extents !== null ? extents[1] : null;
  const checkedElsewhere = target.checkedElsewhere;
  const isElsewhere: ((a: Bytes) => boolean) | null =
    checkedElsewhere !== null ? (path: Bytes): boolean => checkedElsewhere.has(path) : null;
  return checkNamedFiles(
    new DiskAsHost(disk),
    project,
    request,
    report,
    started,
    named,
    isElsewhere !== null ? isElsewhere : null,
    null,
    target.run,
    target.roomSlot,
  );
}

/** `named` is sorted. Its entries and `file` are `tspath.Path`s. */
function isAmong(named: Lasting<Pinned<Buf>[]>, file: Bytes): boolean {
  "use inline";
  return !(searchBy(named, it => orderOfBytes(it.bytes(), file)) instanceof ThrownUsize);
}

class ReferencedProject implements Value {
  constructor(
    readonly project: Pinned<Project>,
    /** `upStream`, as indices into the list of projects. A reference that closes a cycle isn't included. */
    readonly upStream: Pinned<Vec<usize>>,
  ) {}
}

/** `Orchestrator`, limited to `GenerateGraph`. */
class Graph implements Value {
  constructor(
    readonly host: DynHost,
    readonly request: Pinned<Request>,
    readonly overrides: Inline<Pinned<Vec<[Pinned<Buf>, Json]>>>,
    /**
     * `tasks`, until `setup_build_task` takes them: `config` and `resolved`, by the `tspath.Path`
     * of the configuration file.
     */
    readonly tasks: Inline<Pinned<HashMap<Pinned<Buf>, [Pinned<Buf>, Pinned<Project> | null], typeof OfBuf>>>,
    /** `order`: dependencies first. */
    readonly projects: Inline<Pinned<Vec<ReferencedProject>>>,
    /**
     * Keyed by the `tspath.Path` of a configuration file, each of which is loaded once. `completed` is its index in
     * `projects`, and `analyzing` is `null`.
     */
    readonly indexOf: Inline<Pinned<HashMap<Pinned<Buf>, usize | null, typeof OfBuf>>>,
    readonly circularityStack: Inline<Pinned<Vec<Pinned<Buf>>>>,
    /** `errors`: TS6202. If there's one, nothing is built. */
    readonly errors: Inline<Pinned<Records<Diagnostic>>>,
    /**
     * `upToDateStatusTypeConfigFileNotFound`, which a task reports when it runs, with the number of `projects` before
     * it in the order.
     */
    readonly notFound: Inline<Pinned<Vec<[usize, Pinned<Diagnostic>]>>>,
  ) {}

  /**
   * `createBuildTasks`: a configuration file is loaded once, under the name used by the task that runs first. The
   * tasks of a `singleThreadedWorkGroup` run last in, first out.
   */
  createBuildTasks(this: Pinned<Graph>, root: Pinned<Project>): void {
    // Loads on all threads, by name: what the root references, then what those reference, and so on.
    const ahead = pinned(HashMap.default2<Pinned<Buf>, Pinned<Project> | null, typeof OfBuf>(OfBuf));
    let names = mappedList<ProjectReference, Pinned<Buf>>(root.references.all(), item =>
      resolveConfigFileNameOfProjectReference(item.path.bytes()),
    );
    for (;;) {
      sharedSortUnstable10(names.all());
      names.dedup((x, y) => isSame(x.bytes(), y.bytes()));
      names.retain(name => !ahead.has(name));
      const bufs = names.all();
      const loaded = pinned(new Vec<Pinned<GuardedBy2<Pinned<Project> | null>>>());
      loaded.reserve(bufs.length);
      for (const buf of bufs) loaded.push(GuardedBy2.new<Pinned<Project> | null>(null));
      if (names.length === 0) break;
      if (names.length === 1) {
        const name = names.room[0];
        const f = (config: Bytes): Pinned<Project> | null => {
          const over = (given: boolean): Pinned<Vec<[Pinned<Buf>, Json]>> => {
            const options = pinned(vecOf<[Pinned<Buf>, Json]>(this.overrides.all().map(x => [pinned(x[0].clone()), jsonClone(x[1])])));
            const defaults = installedTypescriptDefaults(this.host, this.request, config);
            if (defaults !== null) options.push(defaults);
            return options;
          };
          if (!this.host.isFile(config)) return null;
          // The parse result is freed immediately, because there can be tens of thousands.
          let kept: Pinned<Session> | null = null;
          try {
            try {
              const session = pinned(Session.new());
              kept = session;
              return loadOverriding(this.host, session, config, over);
            } catch (e) {
              if (!(e instanceof ThrownVecConfigError)) throw e;
              return null;
            }
          } finally {
            if (kept !== null) kept.drop();
          }
        };
        const next = f(name.bytes());
        using made = loaded.room[0].lock();
        made.unsynchronizedValue = next;
      } else {
        const names2 = names.all();
        this.host.parallel(names2.length, at => {
          const f = (config: Bytes): Pinned<Project> | null => {
            const over = (given: boolean): Pinned<Vec<[Pinned<Buf>, Json]>> => {
              const options = pinned(vecOf<[Pinned<Buf>, Json]>(this.overrides.all().map(x => [pinned(x[0].clone()), jsonClone(x[1])])));
              const defaults = installedTypescriptDefaults(this.host, this.request, config);
              if (defaults !== null) options.push(defaults);
              return options;
            };
            if (!this.host.isFile(config)) return null;
            let kept: Pinned<Session> | null = null;
            try {
              try {
                const session = pinned(Session.new());
                kept = session;
                return loadOverriding(this.host, session, config, over);
              } catch (e) {
                if (!(e instanceof ThrownVecConfigError)) throw e;
                return null;
              }
            } finally {
              if (kept !== null) kept.drop();
            }
          };
          const next = f(names2[at].bytes());
          using made = loaded.room[at].lock();
          made.unsynchronizedValue = next;
        });
      }
      const guardedBys = loaded.all();
      const before = names;
      names = new Vec<Pinned<Buf>>();
      const beforeBufs = before.all();
      const count = Math.min(beforeBufs.length, guardedBys.length);
      for (let i = 0; i < count; i++) {
        const it = guardedBys[i];
        const project = it.unsynchronizedValue;
        it.unsynchronizedValue = null;
        const name = beforeBufs[i];
        const projects: Lasting<Pinned<Project>[]> = project !== null ? [project] : [];
        for (const part of projects) {
          for (const item of mappedList<ProjectReference, Pinned<Buf>>(part.references.all(), item2 =>
            resolveConfigFileNameOfProjectReference(item2.path.bytes()),
          ).all()) {
            names.push(item);
          }
        }
        ahead.insert_2(name, project);
      }
    }
    const queued = mappedList<ProjectReference, Pinned<Buf>>(root.references.all(), item =>
      resolveConfigFileNameOfProjectReference(item.path.bytes()),
    );
    const config = pinned(root.configPath.clone());
    const name = config.bytes();
    const path = toPath(name, this.host.isCaseSensitive());
    const buf: Pinned<Buf> = path.kind === CowKind.Borrowed ? Buf.of(path.value) : path.value;
    this.tasks.insert(buf, [config, root]);
    while (queued.length > 0) {
      const config = queued.pop();
      const name = config.bytes();
      const path = toPath(name, this.host.isCaseSensitive());
      const buf: Pinned<Buf> = path.kind === CowKind.Borrowed ? Buf.of(path.value) : path.value;
      if (this.tasks.has(buf)) continue;
      const i = ahead.find(config);
      const project =
        i !== null ? ahead.rows.remove_4<Pinned<Project> | null, Vec<Pinned<Project> | null>, Pinned<Project> | null>(i) : undefined;
      const resolved = project !== undefined ? project : null;
      if (resolved !== null) {
        queued.add(
          mappedList<ProjectReference, Pinned<Buf>>(resolved.references.all(), item =>
            resolveConfigFileNameOfProjectReference(item.path.bytes()),
          ).all(),
        );
      }
      this.tasks.insert(buf, [config, resolved]);
    }
  }

  /**
   * The start of `setupBuildTask`. Returns `Err` if the task isn't new, with its index in `projects`, or `null` if
   * nothing has to wait for it.
   */
  openBuildTask(this: Pinned<Graph>, configName: Bytes, inCircularContext: boolean): Pinned<OpenTask> | ThrownOptionUsize {
    const path = toPath(configName, this.host.isCaseSensitive());
    const buf: Pinned<Buf> = path.kind === CowKind.Borrowed ? Buf.of(path.value) : path.value;
    const index = this.indexOf.lookUp(buf);
    if (index !== undefined) {
      // `analyzing`
      if (index === null && !inCircularContext) {
        const stack = pinned(new Buf());
        let isFirst = true;
        for (const item of this.circularityStack.all()) {
          if (!isFirst) stack.push(10);
          isFirst = false;
          stack.add(item.bytes());
        }
        this.errors.push(global_VecU8(6202, [stack]));
      }
      return new ThrownOptionUsize(index);
    }
    // A missing entry means the task is `completed` and its configuration file wasn't found.
    const i = this.tasks.find(buf);
    const buf2 =
      i !== null
        ? this.tasks.rows.remove_4<
            [Pinned<Buf>, Pinned<Project> | null],
            Vec<[Pinned<Buf>, Pinned<Project> | null]>,
            [Pinned<Buf>, Pinned<Project> | null]
          >(i)
        : null;
    if (buf2 === null) return new ThrownOptionUsize(null);
    const [config, resolved] = buf2;
    if (resolved === null) {
      const before = this.projects.length;
      const notFound = pinned(global(6053, [displayedPath(config.bytes())]));
      this.notFound.push([before, notFound]);
      return new ThrownOptionUsize(null);
    }
    this.indexOf.insert_2(buf.clone(), null);
    const cow = displayedPath(configName);
    const displayed: Pinned<Buf> = cow.kind === CowKind.Borrowed ? Buf.of(cow.value) : cow.value;
    this.circularityStack.push(displayed);
    return new OpenTask(
      /* path */ buf.moved(),
      /* project */ resolved.moved(),
      /* referencesDone */ 0,
      /* upStream */ new Vec<usize>(),
      inCircularContext,
    );
  }

  /**
   * `setupBuildTask` for the project at `configName` and everything it references. It's a loop because a chain of
   * references can be arbitrarily long.
   */
  setupBuildTasks(this: Pinned<Graph>, configName: Bytes): void {
    // The tasks whose references are being set up, each referenced by the one before it.
    const root = this.openBuildTask(configName, false);
    const all: Lasting<Pinned<OpenTask>[]> = root instanceof ThrownOptionUsize ? [] : [root];
    const open = pinned(vecOf(all));
    while (open.length > 0) {
      const task = open.pop();
      const at = task.referencesDone;
      let index: usize | null;
      if (at < task.project.references.length) {
        const reference = task.project.references.room[at];
        const name = pinned(resolveConfigFileNameOfProjectReference(reference.path.bytes()));
        const inCircularContext = task.inCircularContext || reference.circular;
        task.referencesDone++;
        open.push(task);
        const referenced = this.openBuildTask(name.bytes(), inCircularContext);
        if (!(referenced instanceof ThrownOptionUsize)) {
          open.push(referenced);
          continue;
        }
        const referencedIndex = referenced.error;
        index = referencedIndex;
      } else {
        if (this.circularityStack.length > 0) this.circularityStack.pop();
        const index2 = this.projects.length;
        this.indexOf.insert_2(task.path.moved(), index2);
        this.projects.push(new ReferencedProject(task.project.moved(), task.upStream.moved()));
        index = index2;
      }
      const last = open.length - 1;
      if (open.length > 0) {
        const waiting = open.room[last];
        if (index !== null) waiting.upStream.push(index);
      }
    }
  }
}

/** A task of `Graph` between the start and the end of `setupBuildTask`. */
class OpenTask implements Value {
  constructor(
    readonly path: Inline<Pinned<Buf>>,
    readonly project: Inline<Pinned<Project>>,
    /** Number of `project`'s references that have been set up. */
    public referencesDone: usize,
    readonly upStream: Inline<Pinned<Vec<usize>>>,
    readonly inCircularContext: boolean,
  ) {}
}

/**
 * The files that the projects of a `tsc -b` run are going to emit, and the directories that contain them with all
 * their ancestors, each with the projects that emit into it. Keyed by `tspath.Path`.
 */
class Expected implements Value {
  constructor(
    readonly files: Inline<Pinned<HashMap<Pinned<Buf>, Pinned<Vec<usize>>, typeof OfBuf>>>,
    readonly directories: Inline<Pinned<HashMap<Pinned<Buf>, Pinned<Vec<usize>>, typeof OfBuf>>>,
  ) {}

  static default(): Expected {
    "use inline";
    return new Expected(HashMap.default2(OfBuf), HashMap.default2(OfBuf));
  }

  add(this: Pinned<Expected>, path: Pinned<Buf>, project: usize): void {
    let directory = parentDirectory(path.bytes());
    while (directory.length > 1) {
      const projects = this.directories.getOrInsertWith(Buf.of(directory), () => new Vec<usize>());
      if (projects.length > 0 && projects.room[projects.length - 1] === project) break;
      projects.push(project);
      directory = parentDirectory(directory);
    }
    const projects = this.files.getOrInsertWith(path, () => new Vec<usize>());
    projects.push(project);
  }
}

/**
 * The files that the projects of a `tsc -b` run have emitted so far, and which projects are built. Nothing is written
 * to disk.
 */
class Emitted implements Value {
  readonly hasFilesAt: Inline<Lasting<boolean[]>, 1>;

  get hasFiles(): boolean {
    return this.hasFilesAt[0];
  }

  set hasFiles(x: boolean) {
    this.hasFilesAt[0] = x;
  }

  constructor(
    /**
     * By `tspath.Path`, like `directories`, because a case-insensitive file system finds a file however its name is
     * spelled. The projects that emitted the file, each with the text. A JavaScript file is empty, because its text is
     * never printed.
     */
    readonly files: ShardedMapOfBytes<Pinned<GuardedBy<Pinned<Vec<[usize, Pinned<Buf>]>>, never>>>,
    /** The directories that contain the files, and all their ancestors, each with the projects that emitted into it. */
    readonly directories: ShardedMapOfBytes<Pinned<GuardedBy<Pinned<Vec<usize>>, Vec<usize>>>>,
    hasFiles: boolean,
    /** By project: the number of projects built before it. `usize::MAX` if it isn't built. */
    readonly builtAfter: Inline<Pinned<Vec<usize>>>,
  ) {
    this.hasFilesAt = [hasFiles];
  }

  static new(projects: usize): Emitted {
    const files = new ShardedMapOfBytes<Pinned<GuardedBy<Pinned<Vec<[usize, Pinned<Buf>]>>, never>>>();
    const directories = new ShardedMapOfBytes<Pinned<GuardedBy<Pinned<Vec<usize>>, Vec<usize>>>>();
    const all = pinned(new Vec<usize>());
    all.reserve(projects);
    for (let i = 0; i < projects; i++) all.push(USIZE_MAX);
    return new Emitted(files, directories, /* hasFiles */ false, /* builtAfter */ all.moved());
  }

  /** Call once per project, before it counts as built. */
  add(this: Pinned<Emitted>, project: usize, files: Pinned<Vec<[Pinned<Buf>, Pinned<Buf>]>>): void {
    if (files.length !== 0) this.hasFilesAt[0] = true;
    const directories = pinned(HashSet.default2<Pinned<Buf>, typeof OfBuf>(OfBuf));
    const all = files.all();
    for (const [path, text] of all) {
      let directory = parentDirectory(path.bytes());
      while (directory.length > 1 && directories.insert(Buf.of(directory))) directory = parentDirectory(directory);
      const perProject = this.files.insert(path.bytes(), GuardedBy.default_2(vecUsizeAndArcVecU8Default));
      using made = perProject.lock();
      made.unsynchronizedValue.push([project, text]);
    }
    reversePart(directories.all.room, 0, directories.all.length);
    const iterator: Pinned<IntoIter<Pinned<Buf>>> = new IntoIter<Pinned<Buf>>(directories.all.moved());
    while (iterator.reversed.length > 0) {
      const directory = iterator.reversed.pop();
      const perProject = this.directories.insert(directory.bytes(), GuardedBy.default_2(vecUsizeDefault));
      using made = perProject.lock();
      made.unsynchronizedValue.push(project);
    }
  }
}

/**
 * The file system as a `tsc -b` run leaves it for one project. It also contains what the projects before it in the
 * build order have emitted, whether it references them or not.
 */
class WithOutputs implements Value {
  constructor(
    readonly disk: DynHost,
    readonly emitted: Pinned<Emitted>,
    readonly expected: Pinned<Expected>,
    /** This project's index in the build order. */
    readonly index: usize,
    /** Number of projects that were built when this one began. What the others emit in the meantime is invisible to it. */
    readonly builtBefore: usize,
    /** `Host.origin` of what the first project emits. */
    readonly firstOrigin: usize,
    /** The earlier projects that it can't see and whose output it has requested. The answers it got are wrong. */
    readonly awaited: Inline<Pinned<GuardedBy<Pinned<Vec<usize>>, Vec<usize>>>>,
    /** `Host.takeUnreadable`, for this project only. Others are read through `disk` at the same time. */
    readonly unreadable: Inline<Pinned<GuardedBy<Pinned<Vec<Pinned<Buf>>>, Vec<Pinned<Buf>>>>>,
    /**
     * Number of projects being built now. The thread that builds this one loads and checks it, so it has a worker's
     * stack, and `helpers` help it. `null`: that thread only waits, and the pool does the work.
     */
    readonly builtNow: Lasting<usize[]> | null,
    /** See `Host.endsTheProcess`. */
    readonly isLastProgram: boolean,
  ) {}

  /** True if this project can see what `project` has emitted. */
  sees(this: Pinned<WithOutputs>, project: usize): boolean {
    "use inline";
    return project < this.index && this.emitted.builtAfter.room[project] < this.builtBefore;
  }

  /**
   * Returns `path` with symlinks resolved in the longest prefix that exists on disk. A workspace package is reached
   * through a symlink in a `node_modules`, and its emitted files are keyed by its real path.
   */
  resolveLinksInPrefix(this: Pinned<WithOutputs>, path: Bytes): Pinned<Buf> | null {
    if (!contains(path, letters("/node_modules/")) || (this.expected.files.rows.keys.length === 0 && !this.emitted.hasFilesAt[0]))
      return null;
    const iterator = pinned(ancestors(parentDirectory(path)));
    let onDisk: Bytes | null = null;
    for (let dir = iterator.iteratorNext(); dir !== null; dir = iterator.iteratorNext()) {
      if (dir.length <= 1 || this.disk.isDir(dir)) {
        onDisk = dir;
        break;
      }
    }
    if (onDisk === null) return null;
    const real = this.disk.realpath(onDisk);
    return !isSame(real.bytes(), onDisk) ? concat(real.bytes(), cut(path, onDisk.length)) : null;
  }

  /** Records the `projects` that emit the requested path and that this project can't see yet. */
  waitFor(this: Pinned<WithOutputs>, projects: Pinned<Vec<usize>> | null): void {
    const all: Lasting<Pinned<Vec<usize>>[]> = projects !== null ? [projects] : [];
    const vec = pinned(new Vec<usize>());
    outer: for (const part of all) {
      for (const item of part.all()) {
        if (item >= this.index) break outer;
        if (this.sees(item)) continue;
        vec.push(item);
      }
    }
    const pending = vec.all();
    if (pending.length > 0) {
      using made = this.awaited.lock();
      for (const item of pending) made.unsynchronizedValue.push(item);
    }
  }

  /** Returns the file with the project that emitted it. If several did, the last in the build order wrote last. */
  file(this: Pinned<WithOutputs>, name: Bytes): [usize, Pinned<Buf>] | null {
    using buffer = pinned(pathBufferPoolGet());
    const path = toPathIn(name, this.disk.isCaseSensitive(), buffer.buf);
    const result = cowDeref_U8s(path);
    const isSame2 = this.expected.files.findBytes(result);
    this.waitFor(isSame2 !== null ? this.expected.files.rows.values.room[isSame2] : null);
    const ref = this.emitted.files.get(cowDeref_U8s(path));
    if (ref === null) return null;
    using perProject = ref.lock();
    const all = perProject.unsynchronizedValue.all();
    let best: [usize, Pinned<Buf>] | null = null;
    let top: usize | null = null;
    for (const item of all) {
      if (!this.sees(item[0])) continue;
      const key = item[0];
      if (top === null || orderOf(key, top) >= 0) {
        best = item;
        top = key;
      }
    }
    return best;
  }

  hasDirectory(this: Pinned<WithOutputs>, name: Bytes): boolean {
    using buffer = pinned(pathBufferPoolGet());
    const path = toPathIn(name, this.disk.isCaseSensitive(), buffer.buf);
    const result = cowDeref_U8s(path);
    const isSame2 = this.expected.directories.findBytes(result);
    this.waitFor(isSame2 !== null ? this.expected.directories.rows.values.room[isSame2] : null);
    const perProject = this.emitted.directories.get(cowDeref_U8s(path));
    if (perProject === null) return false;
    using made = perProject.lock();
    return made.unsynchronizedValue.all().some(x => this.sees(x));
  }

  emittedFile(this: Pinned<WithOutputs>, path: Bytes): [usize, Pinned<Buf>] | null {
    const foundDirectly = this.file(path);
    if (foundDirectly !== null) return foundDirectly;
    const f = (): [usize, Pinned<Buf>] | null => {
      const linksInPrefix = this.resolveLinksInPrefix(path);
      if (linksInPrefix === null) return null;
      return this.file(linksInPrefix.bytes());
    };
    return f();
  }

  read(this: Pinned<WithOutputs>, path: Bytes): Cow<Bytes, Pinned<Buf>> | null {
    "use inline";
    const emittedFile = this.emittedFile(path);
    if (emittedFile !== null) {
      const emittedText = emittedFile[1];
      return { kind: CowKind.Owned, value: pinned(emittedText.clone()) };
    }
    return this.disk.read(path);
  }

  readSource(this: Pinned<WithOutputs>, path: Bytes): Cow<Bytes, Pinned<Buf>> {
    const read = this.read(path);
    if (read !== null) return read;
    {
      using made = this.unreadable.lock();
      made.unsynchronizedValue.push(Buf.of(path));
    }
    return cowDefault_739<Bytes, Pinned<Buf>>(vecExprFlagsDefault);
  }

  origin(this: Pinned<WithOutputs>, path: Bytes): usize {
    "use inline";
    const emittedFile = this.emittedFile(path);
    return emittedFile !== null ? this.firstOrigin + emittedFile[0] : 0;
  }

  takeUnreadable(this: Pinned<WithOutputs>): Vec<Pinned<Buf>> {
    using made = this.unreadable.lock();
    return made.unsynchronizedValue.taken().moved();
  }

  isFile(this: Pinned<WithOutputs>, path: Bytes): boolean {
    "use inline";
    return this.disk.isFile(path) || this.emittedFile(path) !== null;
  }

  isDir(this: Pinned<WithOutputs>, path: Bytes): boolean {
    "use inline";
    if (this.disk.isDir(path) || this.hasDirectory(path)) return true;
    const linksInPrefix = this.resolveLinksInPrefix(path);
    return linksInPrefix !== null && this.hasDirectory(linksInPrefix.bytes());
  }

  realpath(this: Pinned<WithOutputs>, path: Bytes): Buf {
    "use inline";
    const real = this.resolveLinksInPrefix(path);
    if (real !== null && (this.file(real.bytes()) !== null || this.hasDirectory(real.bytes()))) return real.moved();
    return this.disk.realpath(path).moved();
  }

  listDir(this: Pinned<WithOutputs>, path: Bytes): Vec<Pinned<Buf>> {
    return this.disk.listDir(path).moved();
  }

  entries(this: Pinned<WithOutputs>, path: Bytes): [Pinned<Vec<Pinned<Buf>>>, Pinned<Vec<Pinned<Buf>>>] {
    return this.disk.entries(path);
  }

  isCaseSensitive(this: Pinned<WithOutputs>): boolean {
    return this.disk.isCaseSensitive();
  }

  scriptKind(this: Pinned<WithOutputs>, path: Bytes): ScriptKind | null {
    return this.disk.scriptKind(path);
  }

  extraFileExtensions(this: Pinned<WithOutputs>): Lasting<[Pinned<Buf>, ScriptKind][]> {
    return this.disk.extraFileExtensions();
  }

  scriptsOfPage(this: Pinned<WithOutputs>, page: Bytes): Vec<Pinned<Buf>> {
    return this.disk.scriptsOfPage(page).moved();
  }

  parse(this: Pinned<WithOutputs>, path: Bytes, text: Bytes, atoms: Pinned<Interner>, options: ParseOptions): Pinned<FileInInArena> {
    return this.disk.parse(path, text, atoms, options).moved();
  }

  parseTopLevel(
    this: Pinned<WithOutputs>,
    path: Bytes,
    text: Bytes,
    atoms: Pinned<Interner>,
    options: ParseOptions,
  ): Pinned<FileInInArena> | null {
    return this.disk.parseTopLevel(path, text, atoms, options);
  }

  parsePackageJson(this: Pinned<WithOutputs>, text: Bytes): Json | null {
    return this.disk.parsePackageJson(text);
  }

  parallel(this: Pinned<WithOutputs>, count: usize, work: (a: usize) => void): void {
    const builtNow = this.builtNow;
    if (builtNow !== null) {
      const projects = Math.max(builtNow[0], 1);
      this.disk.withHelpers(divCeil(Math.max(this.disk.threads(), 1), projects) - 1, count, work);
      return;
    }
    this.disk.parallel(count, work);
  }

  parallelWhile(this: Pinned<WithOutputs>, count: usize, work: (a: usize) => void, meanwhile: () => void): void {
    "use inline";
    if (this.builtNow !== null) {
      // The calling thread is one of the workers.
      this.parallel(count, work);
      meanwhile();
      return;
    }
    this.disk.parallelWhile(count, work, meanwhile);
  }

  runRegionsInline(this: Pinned<WithOutputs>, work: () => void): void {
    this.disk.runRegionsInline(work);
  }

  isSingleThreaded(this: Pinned<WithOutputs>): boolean {
    const builtNow = this.builtNow;
    if (builtNow === null) return false;
    const projects = Math.max(builtNow[0], 1);
    return divCeil(Math.max(this.disk.threads(), 1), projects) - 1 === 0;
  }

  endsTheProcess(this: Pinned<WithOutputs>, given: boolean): boolean {
    return this.isLastProgram;
  }

  helpersNow(this: Pinned<WithOutputs>): usize | null {
    const builtNow = this.builtNow;
    if (builtNow !== null) {
      const projects = Math.max(builtNow[0], 1);
      return divCeil(Math.max(this.disk.threads(), 1), projects) - 1;
    }
    return null;
  }

  withHelpers(this: Pinned<WithOutputs>, helpers: usize, count: usize, work: (a: usize) => void): void {
    this.disk.withHelpers(helpers, count, work);
  }

  loaded(this: Pinned<WithOutputs>): void {
    "use inline";
    // Otherwise the threads continue with the next project's files.
    const builtNow = this.builtNow;
    if (builtNow === null || builtNow[0] < 2) this.disk.loaded();
  }

  threads(this: Pinned<WithOutputs>): usize {
    return this.disk.threads();
  }

  ioPool(this: Pinned<WithOutputs>): true | null {
    "use inline";
    // The I/O threads serve one load at a time.
    const builtNow = this.builtNow;
    if (builtNow !== null && builtNow[0] >= 2) return null;
    return this.disk.ioPool();
  }
}

/** A session that's dropped on all threads, while the report is printed, if the process is about to exit. */
class Dropped implements Value {
  constructor(
    readonly session: Inline<Pinned<Session>>,
    /** `null` if the process keeps running or the request has more programs. */
    public beforeTheProcessEnds: DynHost | null,
  ) {}

  dropSelf(this: Pinned<Dropped>): void {
    this.session.drop();
  }
}

/**
 * Checks what `tsc -b` checks: `root` and every project it references, each with its own options. Nothing is written.
 * A project reads the declaration files of the projects it references from memory. Without `Request.build` only
 * `root` is reported, like `tsc`, which reads the declaration files that an earlier build wrote. If `root` has no
 * files of its own, `tsc` checks nothing, so here all projects are reported (`Report.followsReferences`).
 * `named`: see `checkNamedFiles` and `Extent`.
 * `checkedElsewhere`: see `ProjectToCheck`.
 */
function checkWithReferences(
  host: Pinned<Disk>,
  root: Pinned<Project>,
  request: Pinned<Request>,
  report: Pinned<Report>,
  started: Instant,
  named: [Extent, Lasting<Pinned<Buf>[]>] | null,
  checkedElsewhere: Pinned<HashSet<Bytes, typeof OfBytes4>> | null,
  run: Pinned<Run> | null,
  roomSlot: Pinned<RoomSlot> | null,
): Report {
  // Declared before any program's session, so it's dropped after them.
  const buildSession = pinned(new Dropped(Session.new(), null));
  let buildSessionPartLives = true;
  let buildSessionLives = true;
  try {
    // True if the process exits after this build, unless a program finds scripts that belong to another tsconfig.
    const endsTheProcess = host.endsTheProcessBoolean(run !== null) && roomSlot === null;
    const isCaseSensitive = host.caseSensitive;
    const rootConfigPath = pinned(root.configPath.clone());
    const followsReferences = !request.build && root.files.length === 0;
    const reportsReferences = request.build || followsReferences || (named !== null && named[0] === Extent.Graph);
    const configuration = pinned(Session.new());
    let configurationLives = true;
    try {
      // The command line applies to the projects that are reported. For a plain `tsc` that's only the project it was
      // given.
      const graph = pinned(
        new Graph(
          new DiskAsHost(host),
          request,
          /* overrides */ reportsReferences ? overridingOptions(request, true) : new Vec<[Pinned<Buf>, Json]>(),
          /* tasks */ HashMap.default2(OfBuf),
          /* projects */ new Vec<ReferencedProject>(),
          /* indexOf */ HashMap.default2(OfBuf),
          /* circularityStack */ new Vec<Pinned<Buf>>(),
          /* errors */ new Records<Diagnostic>(),
          /* notFound */ new Vec<[usize, Pinned<Diagnostic>]>(),
        ),
      );
      graph.createBuildTasks(root);
      graph.setupBuildTasks(rootConfigPath.bytes());
      const projects = pinned(graph.projects.moved());
      const indexOf2 = pinned(graph.indexOf.moved());
      const errors = pinned(graph.errors.moved());
      const notFound = pinned(graph.notFound.moved());
      const readsSources = request.planOptions.readsSourcesOfReferences && !request.build;
      // `buildOrClean`: "Circularity errors prevent any project from being built". A program that reads the sources of
      // what it references doesn't wait for a build, like that of `tsc -p`, which doesn't look for cycles.
      if (errors.length !== 0 && !readsSources) {
        report.diagnostics.add(errors.all());
        errors.length = 0;
        report.loadTime = saturatingSubU64(nanoseconds(true), started);
        return report.moved();
      }
      const resolved = (path: Bytes): Pinned<Project> | null => {
        const cow = toPath(path, isCaseSensitive);
        const result = cowDeref_U8s(cow);
        const value = indexOf2.lookUpBytes(result);
        if (value === undefined) return null;
        if (value === null) return null;
        return projects.room[value].project;
      };
      const k = cowDeref_U8s(toPath(rootConfigPath.bytes(), isCaseSensitive));
      const isSame2 = indexOf2.findBytes(k);
      const rootIndex: usize | null = isSame2 !== null ? indexOf2.rows.values.room[isSame2] : null;
      const all = projects.all();
      const aboutReferences = pinned(new Vec<Pinned<Records<ConfigError>>>());
      aboutReferences.reserve(all.length);
      for (const item of all) {
        const list = pinned(verifyProjectReferences(item.project, resolved));
        const chunk = chunkByList(list.all(), (a, b) => isSame(a[0], b[0]));
        const records = pinned(new Records<ConfigError>());
        for (const part of chunk) {
          const vec = pinned(new Vec<Pinned<Problem>>());
          vec.reserve(part.length);
          for (const item of part) vec.push(item[1]);
          for (const item of ConfigError.fromProblems(new DiskAsHost(host), configuration, part[0][0], vec.all()).all()) records.push(item);
        }
        aboutReferences.push(records);
      }
      configurationLives = false;
      configuration.drop();
      // A file that belongs to a referenced project is checked there, with that project's options.
      const roots = mappedList<ReferencedProject, Pinned<Vec<Pinned<Buf>>>>(projects.all(), item =>
        vecOf<Pinned<Buf>>(item.project.files.all().map(x => pinned(x.clone()))),
      );
      const bufs = roots.all();
      const rootPaths = pinned(new Vec<Pinned<Vec<Pinned<Buf>>>>());
      rootPaths.reserve(bufs.length);
      for (const buf of bufs) {
        const bufs2 = buf.all();
        const vec = pinned(new Vec<Pinned<Buf>>());
        vec.reserve(bufs2.length);
        for (const item of bufs2) {
          const path = toPath(item.bytes(), isCaseSensitive);
          const buf: Pinned<Buf> = path.kind === CowKind.Borrowed ? Buf.of(path.value) : path.value;
          vec.push(buf);
        }
        rootPaths.push(vec);
      }
      // The output directory of each project's declaration files, and the source directory it mirrors. `null`: next to
      // the sources.
      const referencedProjects = projects.all();
      const outputs = pinned(new Vec<[Pinned<Buf>, Pinned<Buf>] | null>());
      outputs.reserve(referencedProjects.length);
      for (const referencedProject of referencedProjects) {
        const f = (p: ReferencedProject): [Pinned<Buf>, Pinned<Buf>] | null => {
          const options = p.project.options;
          const bufs: Lasting<Pinned<Buf>[]> = [options.declarationDir, options.outDir];
          const outputDir: Pinned<Buf> | null = bufs.find(item => item.length !== 0) ?? null;
          if (outputDir === null) return null;
          const rootDir: Bytes = options.rootDir.length === 0 ? parentDirectory(p.project.configPath.bytes()) : options.rootDir.bytes();
          return [outputDir.clone(), Buf.of(rootDir)];
        };
        outputs.push(f(referencedProject));
      }
      // In that case there's one program, `root`'s, and it reads what's on disk. Otherwise one program reads what another
      // emits, and several run at the same time.
      const isSingleProgram = readsSources && !reportsReferences;
      // Nothing waits for output that's never emitted.
      const upStream = mappedList<ReferencedProject, Pinned<Vec<usize>>>(projects.all(), item =>
        readsSources ? new Vec<usize>() : item.upStream.clone(),
      );
      // `ResolvedProjectReferencePaths`: what a project's program is built from. It includes a reference that closes a
      // cycle.
      const referencedProjects2 = projects.all();
      const references = pinned(new Vec<Pinned<Vec<usize>>>());
      references.reserve(referencedProjects2.length);
      for (const item of referencedProjects2) {
        const projectReferences = item.project.references.all();
        const vec = pinned(new Vec<usize>());
        for (const projectReference of projectReferences) {
          const f = (name: Pinned<Buf>): usize | null => {
            const k = cowDeref_U8s(toPath(name.bytes(), isCaseSensitive));
            const isSame2 = indexOf2.lookUpBytes(k);
            if (isSame2 === undefined) return null;
            return isSame2;
          };
          const f2 = f(pinned(resolveConfigFileNameOfProjectReference(projectReference.path.bytes())));
          if (f2 === null) continue;
          vec.push(f2);
        }
        references.push(vec);
      }
      const optionsOfProjects = mappedList<ReferencedProject, Pinned<Options>>(projects.all(), item => item.project.options.clone());
      const isReadLater = pinned(vecOf<boolean>(filled<boolean>(projects.length, false)));
      for (const part of references.all()) {
        for (const index of part.all()) isReadLater.room[index] = true;
      }
      const left = projects.length;
      // See `Extent.Graph`.
      const referencedProjects3 = projects.all();
      const hasNamed = pinned(new Vec<boolean>());
      hasNamed.reserve(referencedProjects3.length);
      for (const item of referencedProjects3) {
        const bufs: Lasting<Pinned<Buf>[]> = [item.project.configPath];
        const bufs2 = item.project.files.all();
        const vec = pinned(new Vec<Pinned<Buf>>());
        for (const buf of bufs) vec.push(buf);
        for (const item of bufs2) vec.push(item);
        let files: Lasting<Pinned<Buf>[]> = vec.all();
        let holds: boolean;
        if (named !== null && named[0] === Extent.Graph) {
          const named2 = named[1];
          let found: boolean = false;
          for (;;) {
            const left = files;
            if (left.length === 0) break;
            files = subarray(left, 1);
            if (isAmong(named2, cowDeref_U8s(toPath(left[0].bytes(), isCaseSensitive)))) {
              found = true;
              break;
            }
          }
          holds = found;
        } else {
          holds = true;
        }
        hasNamed.push(holds);
      }
      // A project that's only read is read from its sources, by the program that reads it.
      const hasNamedAll = hasNamed.all();
      const isExcluded = pinned(new Vec<boolean>());
      isExcluded.reserve(hasNamedAll.length);
      for (let i = 0; i < hasNamedAll.length; i++) {
        isExcluded.push(!hasNamedAll[i] || (readsSources && !reportsReferences && rootIndex !== i));
      }
      const pending = pinned(new Vec<usize>());
      for (let item = 0; item < left; item++) {
        if (!(hasNamed.room[item] && !readsSources)) continue;
        pending.push(item);
      }
      while (pending.length > 0) {
        const index = pending.pop();
        for (const item of references.room[index].all()) {
          const old = isExcluded.room[item];
          isExcluded.room[item] = false;
          if (!old) continue;
          pending.push(item);
        }
      }
      // Same as in `build` below.
      // The programs read the same declaration files: the libraries, what's in `node_modules`, and what one emits for the
      // others. Each is parsed once and freed at the end.
      let holds: boolean = run === null && !readsSources;
      if (holds) {
        let count = 0;
        for (let item = 0; item < left; item++) {
          if (!(!isExcluded.room[item] && !(roots.room[item].length === 0 && projects.room[item].project.hasReferences))) continue;
          count++;
        }
        holds = count > 1;
      }
      let run2: Pinned<Run> | null;
      if (holds) {
        const iterator = pinned(host.providedPaths());
        const set = pinned(HashSet.default2<Pinned<Buf>, typeof OfBuf>(OfBuf));
        for (let next: Pinned<Buf> | null = iterator.next(); next !== null; next = iterator.next()) {
          const value = pinned(next.clone());
          set.insert(value);
        }
        run2 = Run.new(buildSession.session, set).sharingOnlyDeclarationFiles();
      } else {
        run2 = null;
      }
      const buildRun = run2;
      const requestRun: Pinned<Run> | null = run !== null && !readsSources ? run : null;
      let firstOrigin: usize;
      if (buildRun !== null) {
        const run = buildRun as Pinned<Run>;
        firstOrigin = run.withOrigins(left);
      } else {
        firstOrigin = requestRun !== null ? requestRun.withOrigins(left) : 1;
      }
      const firstOrigin2 = firstOrigin;
      const expected = pinned(Expected.default());
      const rootsBufs = roots.all();
      for (let i = 0; i < rootsBufs.length; i++) {
        const sources = rootsBufs[i];
        if (readsSources) continue;
        for (const source of sources.all()) {
          if (
            isReadLater.room[i] &&
            !optionsOfProjects.room[i].noEmit &&
            !readsSources &&
            outputDeclarationFileName(source.bytes(), null) !== null
          ) {
            const source2 = source.bytes();
            const options = optionsOfProjects.room[i];
            const output = outputs.room[i];
            const common: Bytes | null = output !== null ? output[1].bytes() : null;
            const name = pinned(declarationEmitOutputFilePath(options, source2, common, isCaseSensitive));
            let buf: Pinned<Buf>;
            if (isCaseSensitive) {
              buf = name;
            } else {
              const path = toPath(name.bytes(), false);
              const pathBuf: Pinned<Buf> = path.kind === CowKind.Borrowed ? Buf.of(path.value) : path.value;
              buf = pathBuf;
            }
            expected.add(buf, i);
          }
          const f = (index: usize, source: Bytes): Pinned<Buf> | null => {
            const options = optionsOfProjects.room[index];
            if (options.noEmit || options.emitDeclarationOnly || isDeclarationFileName(source)) return null;
            const outputsOutput = outputs.room[index];
            const common: Bytes | null = outputsOutput !== null ? outputsOutput[1].bytes() : null;
            const output = pinned(ownEmitOutputFilePath(options, source, common, isCaseSensitive));
            return !isSamePath(output.bytes(), source, isCaseSensitive) ? output : null;
          };
          const output = f(i, source.bytes());
          if (output !== null) {
            let outputPath: Pinned<Buf>;
            if (isCaseSensitive) {
              outputPath = output;
            } else {
              const path = toPath(output.bytes(), false);
              const buf: Pinned<Buf> = path.kind === CowKind.Borrowed ? Buf.of(path.value) : path.value;
              outputPath = buf;
            }
            expected.add(outputPath, i);
          }
        }
      }
      const isReached = pinned(vecOf<boolean>(filled<boolean>(left, false)));
      // `ParseInputOutputNames`, `getOutputDeclarationAndSourceFileNames`, for what a program references, directly or
      // indirectly.
      const pending2 = pinned(new Vec<usize>());
      for (let part = 0; part < left; part++) {
        if (!(!isExcluded.room[part] && !(roots.room[part].length === 0 && projects.room[part].project.hasReferences))) continue;
        for (const item of references.room[part].all()) pending2.push(item);
      }
      while (pending2.length > 0) {
        const index = pending2.pop();
        const old = isReached.room[index];
        isReached.room[index] = true;
        if (!old) pending2.add(references.room[index].all());
      }
      const projectFiles = pinned(ProjectFiles.default());
      for (let index = 0; index < left; index++) {
        if (!isReached.room[index]) continue;
        const bufs = roots.room[index].all();
        const rootPathsBufs = rootPaths.room[index].all();
        const count = Math.min(bufs.length, rootPathsBufs.length);
        for (let i = 0; i < count; i++) {
          const source = bufs[i];
          const path = rootPathsBufs[i];
          let outputDts: Pinned<Buf> | null;
          if (readsSources) {
            outputDts = null;
          } else {
            // Under `noEmit` nothing is emitted, and a `.d.ts` next to a `.js` source would be resolved instead of the source.
            const output = outputs.room[index];
            outputDts = outputDeclarationFileName(
              source.bytes(),
              output !== null ? [output[0].bytes(), output[1].bytes(), isCaseSensitive] : null,
            );
          }
          if (outputDts !== null) {
            const outputDts2 = outputDts as Pinned<Buf>;
            const cow = toPath(outputDts2.bytes(), isCaseSensitive);
            const outputPath: Pinned<Buf> = cow.kind === CowKind.Borrowed ? Buf.of(cow.value) : cow.value;
            const sources = projectFiles.outputs.getOrInsertWith(outputPath, () => new Vec<Pinned<Buf>>());
            sources.push(path.clone());
          }
          const perProject = projectFiles.sources.getOrInsertWith(path.clone(), () => new Records<ProjectFile>());
          perProject.push(new ProjectFile(index >>> 0, source.clone(), (outputDts ?? pinned(new Buf())).moved()));
        }
      }
      const referencedProjects4 = projects.all();
      const configErrors = aboutReferences.all();
      const count = Math.min(referencedProjects4.length, configErrors.length);
      const inputs = pinned(new Vec<[Pinned<Project>, Pinned<Records<ConfigError>>]>());
      inputs.reserve(count);
      for (let i = 0; i < count; i++) inputs.push([referencedProjects4[i].project, configErrors[i]]);
      const emitted = pinned(Emitted.new(left));
      // Each program occupies memory for every declaration file it reaches, however few files the project lists. A
      // program that reads the sources of what it references has all of those files too.
      const maxConcurrent = readsSources ? 4 : 16;
      const maxConcurrent2 = Math.min(Math.min(Math.max(maxConcurrent, 1), Math.max(host.threads, 1)), Math.max(left, 1));
      const builtNow: Lasting<usize[]> | null = !readsSources ? only<usize>(0) : null;
      const each = pinned(new Vec<usize>());
      const waiting = pinned(vecOf<Pinned<Vec<usize>>>(madeTimes(left, () => each.clone())));
      // `buildOrClean`: a project is built as soon as the projects it references are.
      const upStreamAll = upStream.all();
      for (let index = 0; index < upStreamAll.length; index++) {
        const first = upStreamAll[index];
        for (const it of first.all()) waiting.room[it].push(index);
      }
      const vec = pinned(new Vec<usize>());
      for (let item = 0; item < left; item++) {
        if (upStream.room[item].length !== 0) continue;
        vec.push(item);
      }
      sortPart(vec.room, 0, vec.length, (x, y) => orderOf(x, y));
      vec.dedup((x, y) => x === y);
      const set = pinned(new BTreeSet<usize>(new Vec<Pinned<Vec<usize>>>(), vec.length));
      for (const it of vec.all()) {
        const end = set.all.length;
        put<usize>(set.all, [end, 0], it);
      }
      const all2 = upStream.all();
      const vec2 = pinned(new Vec<usize>());
      vec2.reserve(all2.length);
      for (const item of all2) vec2.push(item.length);
      const builds = GuardedBy.new<Pinned<Builds>, never>(
        new Builds(/* ready */ set.moved(), /* waitsFor */ vec2.moved(), waiting.moved(), /* built */ 0, /* running */ 0, left),
      );
      {
        using made = builds.lock();
        const state = made.unsynchronizedValue;
        if (builtNow !== null) {
          const projects = Math.min(state.running + state.ready.len, maxConcurrent2);
          builtNow[0] = projects;
        }
      }
      const projectBuilt = Condition.new();
      const reports = pinned(new Vec<Pinned<GuardedBy2<Pinned<Report> | null>>>());
      reports.reserve(left);
      for (let i = 0; i < left; i++) reports.push(GuardedBy2.new<Pinned<Report> | null>(null));
      const buildReadyProjects = (): void => {
        let state: Pinned<GuardedBy<Pinned<Builds>, never>> = builds.lock();
        let state3Lives = true;
        try {
          for (;;) {
            // The first in build order.
            const index = state.unsynchronizedValue.ready.popFirst();
            if (index === null) {
              if (state.unsynchronizedValue.left === 0) return;
              projectBuilt.waitGuarded(state);
              continue;
            }
            state.unsynchronizedValue.left--;
            state.unsynchronizedValue.running++;
            const builtBefore = state.unsynchronizedValue.built;
            const isLast = (state.unsynchronizedValue.left as usize) === 0 && state.unsynchronizedValue.running === 1;
            state3Lives = false;
            state.drop();
            let isLast2: boolean = isLast;
            if (isLast2) {
              const guardedBys = reports.all();
              let found: boolean = false;
              for (const guardedBy of guardedBys) {
                const made = guardedBy.lock();
                let holds: boolean;
                try {
                  const unsynchronizedValue = made.unsynchronizedValue;
                  holds = unsynchronizedValue !== null && unsynchronizedValue.scriptsElsewhere.length !== 0;
                } finally {
                  made.drop();
                }
                if (holds) {
                  found = true;
                  break;
                }
              }
              isLast2 = !found;
            }
            let built: Pinned<Report> | null | ThrownVecUsize;
            try {
              const f = (index: usize, builtBefore: usize, isLast: boolean): Pinned<Report> | null => {
                // `builtBefore`: the number of projects built so far. `isLast`: every other project is already built. Returns
                // `Err` with the projects that have to be built first, besides the ones it references.
                const input = inputs.room[index];
                const x = input[1];
                const [project, aboutReferences]: [Pinned<Project>, Pinned<Records<ConfigError>>] = [
                  pinned(input[0].clone()),
                  pinned(recordsOver<ConfigError>(recordsMade<ConfigError>(x.length, i => pinned(x.room[i].clone())))),
                ];
                if (project.files.length === 0 && project.hasReferences) {
                  // `upToDateStatusTypeSolution`: there's no program. `buildProject` reports each of
                  // `GetConfigFileParsingDiagnostics` as it comes.
                  const configErrors = project.errors.all();
                  let last: [Pinned<Buf>, Cow<Bytes, Pinned<Buf>>, Pinned<Vec<u32>>] | null = null as
                    [Pinned<Buf>, Cow<Bytes, Pinned<Buf>>, Pinned<Vec<u32>>] | null;
                  const diagnostics = pinned(new Records<Diagnostic>());
                  for (const configError of configErrors) {
                    if (configError.isAboutOptions) continue;
                    const ref = new Ref<[Pinned<Buf>, Cow<Bytes, Pinned<Buf>>, Pinned<Vec<u32>>] | null>(last);
                    const diagnostic = pinned(
                      diagnosticFromConfigError(new DiskAsHost(host), project.configPath.bytes(), configError, ref),
                    );
                    last = ref.value;
                    diagnostics.push(diagnostic);
                  }
                  return diagnostics.length !== 0
                    ? new Report(
                        diagnostics.moved(),
                        new Vec<Incomplete>(),
                        /* unreadable */ new Vec<Pinned<Buf>>(),
                        new Records<RejectedProgram>(),
                        new Records<WithoutInclude>(),
                        new Records<GlobalsOf>(),
                        /* hasBunTypesInstalled */ false,
                        new Records<NotInstalled>(),
                        /* scriptsElsewhere */ new Vec<Pinned<Buf>>(),
                        /* isCaseSensitive */ false,
                        /* isQuiet */ false,
                        /* listedFiles */ new Vec<Pinned<Buf>>(),
                        /* resolutionTrace */ new Vec<Pinned<Buf>>(),
                        /* tasks */ new Vec<TaskOutput>(),
                        /* filesLoaded */ 0,
                        /* sharedParses */ 0,
                        /* filesChecked */ 0,
                        /* filesNotChecked */ 0,
                        /* tasksRun */ 0,
                        /* projectsChecked */ 0,
                        /* followsReferences */ false,
                        /* declarationFiles */ new Vec<[Pinned<Buf>, Pinned<Buf>]>(),
                        /* loadTime */ 0n,
                        /* checkTime */ 0n,
                        /* timesOfFiles */ new Vec<[Pinned<Buf>, u64]>(),
                        /* deepestStack */ 0,
                        /* queries */ 0,
                      )
                    : null;
                }
                if (isExcluded.room[index]) return null;
                project.errors.add(aboutReferences.all());
                aboutReferences.length = 0;
                // `initMapperWorker`: the references in order, each project before its own references. A cycle leads back to
                // the project itself, whose files aren't those of a reference.
                const isReferenced = pinned(HashSet.default2<usize, typeof OfUsize>(OfUsize));
                const referenced = pinned(new Vec<usize>());
                const all = references.room[index].all();
                const pending = pinned(new Vec<usize>());
                pending.reserve(all.length);
                for (let i = all.length - 1; i >= 0; i--) pending.push(all[i]);
                while (pending.length > 0) {
                  const i = pending.pop();
                  if (isReferenced.insert(i)) {
                    if (i !== index) referenced.push(i);
                    const all = references.room[i].all();
                    for (let i2 = all.length - 1; i2 >= 0; i2--) pending.push(all[i2]);
                  }
                }
                const host2 = pinned(
                  new WithOutputs(
                    new DiskAsHost(host),
                    emitted,
                    expected,
                    index,
                    builtBefore,
                    firstOrigin2,
                    /* awaited */ GuardedBy.new<Pinned<Vec<usize>>, Vec<usize>>(new Vec<usize>()).moved(),
                    /* unreadable */ GuardedBy.new<Pinned<Vec<Pinned<Buf>>>, Vec<Pinned<Buf>>>(new Vec<Pinned<Buf>>()).moved(),
                    builtNow !== null ? builtNow : null,
                    isLast && endsTheProcess,
                  ),
                );
                const list = mappedList<usize, Pinned<Options>>(referenced.all(), item => optionsOfProjects.room[item].clone());
                project.options.referencedOptions.become(list);
                if (referenced.length !== 0) {
                  project.options.projectFiles = projectFiles;
                  const all = referenced.all();
                  const count = all.length;
                  const map = pinned(HashMap.default2<u32, u32, typeof OfU32>(OfU32));
                  for (let i = 0; i < count; i++) {
                    const k = all[i] >>> 0;
                    map.insert(k, i);
                  }
                  project.options.referencedProjects.become(map);
                }
                if (readsSources) {
                  const all = referenced.all();
                  const vec = pinned(new Vec<[Pinned<Buf>, Pinned<Buf>]>());
                  for (const item of all) {
                    const output = outputs.room[item];
                    const buf: [Pinned<Buf>, Pinned<Buf>] | null = output !== null ? [output[0].clone(), output[1].clone()] : null;
                    if (buf === null) continue;
                    vec.push(buf);
                  }
                  project.options.referencedOutputs.become(vec);
                }
                const bufs = rootPaths.room[index].all();
                const set2 = pinned(HashSet.default2<Bytes, typeof OfBytes4>(OfBytes4));
                for (const buf of bufs) set2.insert(buf.bytes());
                const isOwnedElsewhere = (path: Bytes): boolean => {
                  const projectFilesIsSame = projectFiles.sources.lookUpBytes(path);
                  const projectFiles2: Lasting<Pinned<Records<ProjectFile>>[]> =
                    projectFilesIsSame !== undefined ? [projectFilesIsSame] : [];
                  if (set2.has(path)) return false;
                  let found: boolean = false;
                  outer2: for (const part of projectFiles2) {
                    for (const item of part.all()) {
                      if (isReferenced.has(item.project)) {
                        found = true;
                        break outer2;
                      }
                    }
                  }
                  let holds: boolean = found;
                  if (!holds) {
                    if (checkedElsewhere !== null) {
                      holds = checkedElsewhere.has(path);
                    } else {
                      holds = false;
                    }
                  }
                  return holds;
                };
                const isRoot = isSamePath(project.configPath.bytes(), rootConfigPath.bytes(), isCaseSensitive);
                project.options.isBuild = reportsReferences || !isRoot;
                project.options.buildInfoFileName.become(project.getBuildInfoFileName());
                project.options.writesDeclarationFiles = isReadLater.room[index] && !optionsOfProjects.room[index].noEmit && !readsSources;
                const noEmitOnError = project.options.noEmitOnError;
                let named2: Lasting<Pinned<Buf>[]> | null;
                done: {
                  if (named !== null && named[0] === Extent.Project) {
                    const files = named[1];
                    if (isRoot) {
                      named2 = files;
                      break done;
                    }
                  }
                  done2: {
                    if (named !== null && named[0] === Extent.Graph) {
                      const files = named[1];
                      const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, left]);
                      const from = ref.value[0];
                      const end = ref.value[1];
                      if (
                        !anyFrom(
                          from,
                          end,
                          i => !isExcluded.room[i] && roots.room[i].length !== 0 && references.room[i].all().includes(index),
                        )
                      ) {
                        // A project that another program reads is built in full. A solution has no program.
                        named2 = !rootPaths.room[index].all().every(x => isAmong(files, x.bytes())) ? files : null;
                        break done2;
                      }
                    }
                    named2 = null;
                  }
                }
                const named22 = named2;
                const check_ = (run: Pinned<Run> | null, roomSlot: Pinned<RoomSlot> | null): Pinned<Report> =>
                  checkNamedFiles(
                    new WithOutputsAsHost(host2),
                    project,
                    request,
                    Report.default(),
                    nanoseconds(true),
                    named22,
                    isOwnedElsewhere,
                    () => {
                      using made = host2.awaited.lock();
                      return made.unsynchronizedValue.length !== 0;
                    },
                    run,
                    roomSlot,
                  );
                let checked: Pinned<Report>;
                if (isSingleProgram) {
                  checked = check_(run, roomSlot);
                } else if (buildRun !== null) {
                  const run = buildRun as Pinned<Run>;
                  checked = check_(run, null);
                } else {
                  checked = check_(requestRun, null);
                }
                const made = host2.awaited.lock();
                let awaited: Pinned<Vec<usize>>;
                try {
                  awaited = pinned(made.unsynchronizedValue.taken());
                } finally {
                  made.drop();
                }
                if (awaited.length !== 0) {
                  sharedSortUnstable_Usize(awaited.all());
                  awaited.dedup((x, y) => x === y);
                  throw new ThrownVecUsize(awaited);
                }
                // `HandleNoEmitOnError`
                if (!(noEmitOnError && checked.diagnostics.length !== 0) && !readsSources) {
                  const files = pinned(new Vec<[Pinned<Buf>, Pinned<Buf>]>());
                  const bufs = checked.declarationFiles.taken().all();
                  for (const [source, emittedText] of bufs) {
                    const source2 = source.bytes();
                    // Not `OutputDts`, for a source outside the common source directory.
                    const options = optionsOfProjects.room[index];
                    const output = outputs.room[index];
                    const common: Bytes | null = output !== null ? output[1].bytes() : null;
                    const path = pinned(declarationEmitOutputFilePath(options, source2, common, isCaseSensitive));
                    let buf: Pinned<Buf>;
                    if (isCaseSensitive) {
                      buf = path;
                    } else {
                      const cow = toPath(path.bytes(), false);
                      const cowBuf: Pinned<Buf> = cow.kind === CowKind.Borrowed ? Buf.of(cow.value) : cow.value;
                      buf = cowBuf;
                    }
                    files.push([buf, emittedText]);
                  }
                  const noText = pinned(new Buf());
                  for (const source of roots.room[index].all()) {
                    const f = (index: usize, source: Bytes): Pinned<Buf> | null => {
                      // `GetOutputPathsFor`: `jsFilePath`. `null`: nothing is written for the file, or the output would overwrite the
                      // file itself.
                      const options = optionsOfProjects.room[index];
                      if ((options.noEmit as boolean) || options.emitDeclarationOnly || isDeclarationFileName(source)) return null;
                      const outputsOutput = outputs.room[index];
                      const common: Bytes | null = outputsOutput !== null ? outputsOutput[1].bytes() : null;
                      const output = pinned(ownEmitOutputFilePath(options, source, common, isCaseSensitive));
                      return !isSamePath(output.bytes(), source, isCaseSensitive) ? output : null;
                    };
                    const output = f(index, source.bytes());
                    if (output !== null) {
                      const ends = endsWithText(output.bytes(), ".json");
                      let text: Pinned<Buf>;
                      if (ends) {
                        const read = host2.disk.read(source.bytes());
                        const cow: Cow<Bytes, Pinned<Buf>> = read !== null ? read : cowDefault_739<Bytes, Pinned<Buf>>(vecExprFlagsDefault);
                        const buf: Pinned<Buf> = cow.kind === CowKind.Borrowed ? Buf.of(cow.value) : cow.value;
                        text = buf;
                      } else {
                        text = noText;
                      }
                      let buf: Pinned<Buf>;
                      if (isCaseSensitive) {
                        buf = output;
                      } else {
                        const path = toPath(output.bytes(), false);
                        const pathBuf: Pinned<Buf> = path.kind === CowKind.Borrowed ? Buf.of(path.value) : path.value;
                        buf = pathBuf;
                      }
                      files.push([buf, text]);
                    }
                  }
                  emitted.add(index, files);
                }
                return checked;
              };
              built = f(index, builtBefore, isLast2);
            } catch (e) {
              if (!(e instanceof ThrownVecUsize)) throw e;
              built = e;
            }
            const next = builds.lock();
            const old = state;
            if (state3Lives) old.drop();
            state = next;
            state3Lives = true;
            const now = state.unsynchronizedValue;
            now.running--;
            if (!(built instanceof ThrownVecUsize)) {
              const report: Pinned<Report> | null = built as Pinned<Report> | null;
              {
                using made = reports.room[index].lock();
                made.unsynchronizedValue = report;
              }
              const given = now.built;
              emitted.builtAfter.room[index] = given;
              now.built++;
              const old = now.waiting.room[index];
              now.waiting.room[index] = new Vec<usize>();
              for (const it of old.all()) {
                now.waitsFor.room[it]--;
                if (now.waitsFor.room[it] === 0) now.ready.insert_2(it);
              }
            } else {
              const awaited = built.error;
              now.left++;
              for (const it of awaited.all()) {
                if (emitted.builtAfter.room[it] !== USIZE_MAX) continue;
                now.waiting.room[it].push(index);
                now.waitsFor.room[index]++;
              }
              if (now.waitsFor.room[index] === 0) now.ready.insert_2(index);
            }
            const unsynchronizedValue = state.unsynchronizedValue;
            if (builtNow !== null) {
              // Projects that a thread is about to start count too.
              const projects = Math.min(unsynchronizedValue.running + unsynchronizedValue.ready.len, maxConcurrent2);
              builtNow[0] = projects;
            }
            projectBuilt.notifyAll();
          }
        } finally {
          if (state3Lives) state.drop();
        }
      };
      // A thread that loads and checks what it builds needs a worker's stack. The calling thread only has the stack it
      // was given, so in that case it just waits.
      let result: true | null = null as true | null;
      const run3 = (given: Scoping, given2: Pooled): void => {
        const scope = boxed<Pinned<Vec<(a: Pooled) => void>> | null>(null).value;
        let started: usize = 0;
        const from = bitOf(builtNow === null);
        for (let i = from; i < maxConcurrent2; i++) {
          // If the thread can't be spawned, the others build its share.
          const builder = builderSpawnScopedApart(scope, () => {
            // Same as a pool thread does when it starts, because the parsers check the stack.
            buildReadyProjects();
          });
          started += bitOf(builder !== null);
        }
        if (builtNow === null || started === 0) buildReadyProjects();
        result = true as true | null;
      };
      withScope(run3);
      // `BuildTask.report`: project by project, in build order. What two projects report about a file that both include
      // appears twice.
      const diagnostics = notFound.all();
      let notFound2: Lasting<[usize, Pinned<Diagnostic>][]> = vecOf<[usize, Pinned<Diagnostic>]>(diagnostics).all();
      const guardedBys = reports.all();
      for (let index = 0; index < guardedBys.length; index++) {
        const checked = guardedBys[index];
        for (;;) {
          const left = notFound2;
          if (!(left.length > 0 && left[0][0] <= index)) break;
          notFound2 = subarray(left, 1);
          const diagnostic: [usize, Pinned<Diagnostic>] | null = left[0];
          if (diagnostic === null) break;
          const d = diagnostic[1];
          // This is the build's error. A plain `tsc` only has what the project reports at its reference.
          if (reportsReferences)
            report.reportTask(
              new Report(
                /* diagnostics */ recordsOver<Diagnostic>(recordsOf<Diagnostic>([d])),
                new Vec<Incomplete>(),
                /* unreadable */ new Vec<Pinned<Buf>>(),
                new Records<RejectedProgram>(),
                new Records<WithoutInclude>(),
                new Records<GlobalsOf>(),
                /* hasBunTypesInstalled */ false,
                new Records<NotInstalled>(),
                /* scriptsElsewhere */ new Vec<Pinned<Buf>>(),
                /* isCaseSensitive */ false,
                /* isQuiet */ false,
                /* listedFiles */ new Vec<Pinned<Buf>>(),
                /* resolutionTrace */ new Vec<Pinned<Buf>>(),
                /* tasks */ new Vec<TaskOutput>(),
                /* filesLoaded */ 0,
                /* sharedParses */ 0,
                /* filesChecked */ 0,
                /* filesNotChecked */ 0,
                /* tasksRun */ 0,
                /* projectsChecked */ 0,
                /* followsReferences */ false,
                /* declarationFiles */ new Vec<[Pinned<Buf>, Pinned<Buf>]>(),
                /* loadTime */ 0n,
                /* checkTime */ 0n,
                /* timesOfFiles */ new Vec<[Pinned<Buf>, u64]>(),
                /* deepestStack */ 0,
                /* queries */ 0,
              ),
            );
        }
        const checked2 = checked.unsynchronizedValue;
        checked.unsynchronizedValue = null as Pinned<Report> | null;
        if (checked2 !== null && ((reportsReferences && hasNamed.room[index]) || rootIndex === index)) {
          // A project that's only read, with no file in the directory that was passed, isn't reported.
          for (const diagnostic of checked2.diagnostics.all()) diagnostic.project = index >>> 0;
          report.reportTask(checked2);
          report.projectsChecked += bitOf(reportsReferences);
        }
      }
      report.followsReferences = followsReferences && named === null;
      report.loadTime = saturatingSubU64(saturatingSubU64(nanoseconds(true), started), report.checkTime);
      if (endsTheProcess && report.scriptsElsewhere.length === 0) buildSession.beforeTheProcessEnds = new DiskAsHost(host);
      return report.moved();
    } finally {
      if (configurationLives) configuration.drop();
    }
  } finally {
    if (buildSessionLives) {
      if (buildSessionPartLives) buildSession.session.drop();
    }
  }
}

class Builds implements Value {
  constructor(
    /** The projects that can be built now. */
    readonly ready: Inline<Pinned<BTreeSet<usize>>>,
    /**
     * By project: the number of projects it waits for that aren't built yet. Besides the ones it references, these
     * are what `build` returned.
     */
    readonly waitsFor: Inline<Pinned<Vec<usize>>>,
    /** By project: the projects that wait for it. */
    readonly waiting: Inline<Pinned<Vec<Pinned<Vec<usize>>>>>,
    /** Number of projects built. */
    public built: usize,
    /** Number of projects being built. */
    public running: usize,
    /** Number of projects that are neither built nor being built. */
    public left: usize,
  ) {}

  moved(): Builds {
    return new Builds(this.ready.moved(), this.waitsFor.moved(), this.waiting.moved(), this.built, this.running, this.left);
  }
}

/**
 * For what `tsc` has no command for: files that are passed as paths or found in a page, and that are checked in
 * unrelated projects.
 */
function sortAsOneProject(report: Pinned<Report>): void {
  "use inline";
  report.tasks.length = 0;
  for (const diagnostic of report.diagnostics.all()) diagnostic.project = 0;
  sortAndDeduplicate(report.diagnostics);
}

/** `Loc` */
function loc(d: Pinned<Diagnostic>): [i64, i64] {
  "use inline";
  if (d.hasUndefinedRange) return [-1n, -1n];
  return [i64(d.start), i64(d.end)];
}

/** `EqualDiagnostics` */
export function equalDiagnostics(d: Pinned<Diagnostic>, d2: Pinned<Diagnostic>): boolean {
  if (!(equalDiagnosticsNoRelatedInfo(d, d2) && d.related.length === d2.related.length)) return false;
  const all = d.related.all();
  const diagnostics = d2.related.all();
  const count = Math.min(all.length, diagnostics.length);
  return allFrom(0, count, i => equalDiagnostics(all[i], diagnostics[i]));
}

/** `EqualDiagnosticsNoRelatedInfo` */
function equalDiagnosticsNoRelatedInfo(d: Pinned<Diagnostic>, d2: Pinned<Diagnostic>): boolean {
  const loc2 = loc(d);
  const loc3 = loc(d2);
  return (
    isSame(d.path.bytes(), d2.path.bytes()) &&
    loc2[0] === loc3[0] &&
    loc2[1] === loc3[1] &&
    d.code === d2.code &&
    isSameList(d.args, d2.args, (x, y) => isSame(x, y)) &&
    isSameList(d.messageChain.all(), d2.messageChain.all(), (x, y) => x.equals(y))
  );
}

/** `compareMessageChainSize` */
function compareMessageChainSize(c: Lasting<MessageChain[]>, c2: Lasting<MessageChain[]>): int {
  const byLength = orderOf(c2.length, c.length);
  const count = Math.min(c.length, c2.length);
  let sum = byLength;
  for (let i = 0; i < count; i++) {
    const c12 = c[i];
    const c22 = c2[i];
    sum = sum !== 0 ? sum : compareMessageChainSize(c12.messageChain.all(), c22.messageChain.all());
  }
  return sum;
}

/** `compareMessageChainContent`, for chains of the same size. */
function compareMessageChainContent(c: Lasting<MessageChain[]>, c2: Lasting<MessageChain[]>): int {
  const equal = 0;
  const count = Math.min(c.length, c2.length);
  let sum = equal;
  for (let i = 0; i < count; i++) {
    const c12 = c[i];
    const c22 = c2[i];
    const order = sum !== 0 ? sum : orderOfAll<Bytes>(c12.args, c22.args, (x, y) => orderOfBytes(x, y));
    sum = order !== 0 ? order : compareMessageChainContent(c12.messageChain.all(), c22.messageChain.all());
  }
  return sum;
}

/** `compareRelatedInfo` */
function compareRelatedInfo(r: Lasting<Diagnostic[]>, r2: Lasting<Diagnostic[]>): int {
  const byLength = orderOf(r2.length, r.length);
  const count = Math.min(r.length, r2.length);
  let sum = byLength;
  for (let i = 0; i < count; i++) {
    const d = r[i];
    const d2 = r2[i];
    sum = sum !== 0 ? sum : compareDiagnostics(d, d2);
  }
  return sum;
}

/** `CompareDiagnostics` */
function compareDiagnostics(d: Pinned<Diagnostic>, d2: Pinned<Diagnostic>): int {
  const path = typescriptPath(d.path.bytes());
  const path2 = typescriptPath(d2.path.bytes());
  const loc2 = loc(d);
  const loc3 = loc(d2);
  const x = loc2[0];
  const x2 = loc3[0];
  const x3 = loc2[1];
  const x4 = loc3[1];
  const order =
    orderOfBytes(path, path2) ||
    orderOf(x, x2) ||
    orderOf(x3, x4) ||
    orderOf(d.code, d2.code) ||
    orderOfAll(d.args, d2.args, (x, y) => orderOfBytes(x, y));
  const order2 = order !== 0 ? order : compareMessageChainSize(d.messageChain.all(), d2.messageChain.all());
  const order3 = order2 !== 0 ? order2 : compareMessageChainContent(d.messageChain.all(), d2.messageChain.all());
  return order3 !== 0 ? order3 : compareRelatedInfo(d.related.all(), d2.related.all());
}

/** `SortAndDeduplicateDiagnostics` */
export function sortAndDeduplicate(diagnostics: Pinned<Records<Diagnostic>>): void {
  sortAndDeduplicateWith(diagnostics, new Vec<Pinned<Records<Diagnostic>>>());
}

/**
 * `sortAndDeduplicate`, for `diagnostics` and `perFileLists` together. Each list in `perFileLists` has the
 * diagnostics of one path, at least one, in order.
 */
function sortAndDeduplicateWith(diagnostics: Pinned<Records<Diagnostic>>, perFileLists: Pinned<Vec<Pinned<Records<Diagnostic>>>>): void {
  // The path is compared first. So each file's diagnostics are sorted separately, and the files by path. With tens of
  // thousands of diagnostics, most comparisons would otherwise be between two long paths with a common prefix.
  const files = pinned(HashMap.default2<Bytes, usize, typeof OfBytes4>(OfBytes4));
  const all = diagnostics.all();
  const perFileListsDiagnostics = perFileLists.all();
  const fileOf = pinned(new Vec<usize>());
  for (const item of all) {
    const path = item.path;
    const next = files.rows.keys.length;
    const x = files.findOrInsert(typescriptPath(path.bytes()), next);
    fileOf.push(files.rows.values.room[x]);
  }
  for (const perFileListsDiagnostic of perFileListsDiagnostics) {
    const path = perFileListsDiagnostic.room[0].path;
    const next = files.rows.keys.length;
    const x = files.findOrInsert(typescriptPath(path.bytes()), next);
    fileOf.push(files.rows.values.room[x]);
  }
  const at = diagnostics.length;
  const fileOf2 = subarray(fileOf.room, 0, at);
  const fileOfList = subarray(fileOf.room, at, fileOf.length);
  // Each file's lists, and whether they're a single list that's in order.
  const byFile = pinned(new Vec<[Pinned<Records<Diagnostic>>, boolean]>());
  const x = (): [Pinned<Records<Diagnostic>>, boolean] => {
    return [new Records<Diagnostic>(), false];
  };
  byFile.resizeWith(files.rows.keys.length, x);
  const drainFrom = diagnostics.drainFrom(0);
  const count = Math.min(drainFrom.length, fileOf2.length);
  for (let i = 0; i < count; i++) {
    const d = pinned(drainFrom[i].moved());
    const file = fileOf2[i];
    byFile.room[file][0].push(d);
  }
  const diagnostics2 = perFileLists.all();
  const count2 = Math.min(diagnostics2.length, fileOfList.length);
  for (let i = 0; i < count2; i++) {
    const list = diagnostics2[i];
    const file = fileOfList[i];
    const all = byFile.room[file][0];
    if (all.length === 0) {
      all.become(list);
      byFile.room[file] = [byFile.room[file][0], true];
    } else {
      all.add(list.all());
      list.length = 0;
      byFile.room[file] = [byFile.room[file][0], false];
    }
  }
  sharedSortBy<[Pinned<Records<Diagnostic>>, boolean]>(byFile.all(), (a, b) =>
    orderOfBytes(typescriptPath(a[0].room[0].path.bytes()), typescriptPath(b[0].room[0].path.bytes())),
  );
  const byFileDiagnostics = byFile.all();
  let sum: usize = 0;
  for (const byFileDiagnostic of byFileDiagnostics) sum += byFileDiagnostic[0].length;
  diagnostics.reserve(sum);
  const diagnostics3 = byFile.all();
  for (const [fileDiagnostics, isInOrder] of diagnostics3) {
    if (!isInOrder) sharedSortBy2(fileDiagnostics.all(), compareDiagnostics);
    diagnostics.add(fileDiagnostics.all());
    fileDiagnostics.length = 0;
  }
  // `compactAndMergeRelatedInfos`
  diagnostics.dedupAt((i, k) => {
    const next = diagnostics.room[i];
    const first = diagnostics.room[k];
    const isSame = equalDiagnosticsNoRelatedInfo(first, next);
    if (isSame) {
      first.class_ = diagnosticClassStricter(first.class_, next.class_);
      first.subject = diagnosticSubjectOr(first.subject, next.subject);
      first.related.add(next.related.all());
      next.related.length = 0;
      sharedSortBy2(first.related.all(), compareDiagnostics);
      const list = first.related;
      list.dedupAt((i2, k) => equalDiagnostics(list.room[k], list.room[i2]));
    }
    return isSame;
  });
}

/** Converts `error`, from the project whose configuration file is at `configPath`. */
export function diagnosticFromConfigError(
  host: DynHost,
  configPath: Bytes,
  error: Pinned<ConfigError>,
  last: Ref<[Pinned<Buf>, Cow<Bytes, Pinned<Buf>>, Pinned<Vec<u32>>] | null>,
): Diagnostic {
  const reported = pinned(global_VecU8(error.code, error.args.all()));
  reported.messageChain.become(messageChainOf(error.chain.all()));
  for (const chain of reported.messageChain.all()) chain.flatten(reported.text, 1);
  if (error.at === null && error.related.length === 0) return reported.moved();
  const buf = error.at;
  const path = buf !== null ? buf[0].bytes() : configPath;
  const bufs = last.value;
  if (bufs === null || !isSame(bufs[0].bytes(), path)) {
    const text = host.read(path);
    if (text === null) return reported.moved();
    const starts = pinned(computeEcmaLineStarts(cowDeref_U8s(text)));
    last.value = [Buf.of(path), text, starts];
  }
  const x = last.value;
  if (x === null) return reported.moved();
  const starts = x[2];
  const errorBufs = error.related.all();
  const records = pinned(new Records<Diagnostic>());
  records.reserve(errorBufs.length);
  for (const [from, to, code, args] of errorBufs) {
    records.push(located(path, cowDeref_U8s(last.value![1]), starts.all(), from, to, global_VecU8(code, args.all())));
  }
  reported.related.become(records);
  const errorX = error.at;
  if (errorX !== null) {
    const [, from, to] = errorX;
    return located(path, cowDeref_U8s(last.value![1]), starts.all(), from, to, reported);
  }
  return reported.moved();
}

/** Checks `project`, which is read through `host`. `report` holds the errors found so far, since `started`. */
export function checkProject(
  host: DynHost,
  project: Pinned<Project>,
  request: Pinned<Request>,
  report: Pinned<Report>,
  started: Instant,
): Report {
  "use inline";
  return checkNamedFiles(host, project, request, report, started, null, null, null, null, null);
}

/**
 * True if the dependencies of the project at `config` aren't installed: its `package.json` lists packages, and none of
 * them is in a `node_modules`. Then the types of Node, of the test runner and so on aren't available.
 */
export function hasNoInstalledDependencies(host: DynHost, config: Bytes): boolean {
  const left = pinned(ancestors(parentDirectory(config)));
  let manifest: Pinned<Buf> | null = null;
  for (let next = left.iteratorNext(); next !== null; next = left.iteratorNext()) {
    const nextInside = pinned(inside(next, letters("package.json")));
    if (host.isFile(nextInside.bytes())) {
      manifest = nextInside;
      break;
    }
  }
  const text = manifest !== null ? host.read(manifest.bytes()) : null;
  let json: Json | null;
  if (text !== null) {
    const made = pinned(Session.new());
    try {
      json = host.parsePackageJson(cowDeref_U8s(text));
    } finally {
      made.drop();
    }
  } else {
    json = null;
  }
  const fields = json;
  const vec = pinned(new Vec<[Pinned<Buf>, Json]>());
  for (const part of [letters("dependencies"), letters("devDependencies"), letters("peerDependencies")] as const) {
    const f = (field: Bytes): Lasting<[Pinned<Buf>, Json][]> | null => {
      if (fields === null) return null;
      const json = jsonGet(fields, field);
      if (json === null) return null;
      return jsonAsObject(json);
    };
    const bufs = f(part);
    if (bufs === null) continue;
    for (const buf of bufs) vec.push(buf);
  }
  let vecLeft = vec.all();
  const iterator = pinned(ancestors(parentDirectory(config)));
  const all = pinned(new Vec<Pinned<Buf>>());
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
    const nextInside = pinned(inside(next, letters("node_modules")));
    if (!host.isDir(nextInside.bytes())) continue;
    all.push(nextInside);
  }
  let buf: Pinned<Buf> | null = null;
  for (;;) {
    const left = vecLeft;
    if (left.length === 0) break;
    vecLeft = subarray(left, 1);
    buf = left[0][0];
    break;
  }
  const first = buf;
  if (first === null) return false;
  if (all.all().some(x => host.isDir(inside(x.bytes(), first.bytes()).bytes()))) return false;
  let holds: boolean = false;
  for (;;) {
    const left = vecLeft;
    if (left.length === 0) break;
    vecLeft = subarray(left, 1);
    const name = left[0][0];
    if (all.all().some(x => host.isDir(inside(x.bytes(), name.bytes()).bytes()))) {
      holds = true;
      break;
    }
  }
  return !holds;
}

/**
 * True if the root file at `path` can add to its program's globals. That's a declaration file, a script, or a file with
 * `declare global` or a `/// <reference`. A false positive only costs a parse, so the words are looked for in the text.
 * Whether the file is a script is not guessed. `imports` is called with the name of each package the file imports for its
 * side effects, which may include declaring globals.
 */
function mayDeclareAGlobal(host: DynHost, path: Bytes, options: ParseOptions, imports: (a: Bytes) => void): boolean {
  if (isDeclarationFileName(path)) return true;
  if (endsWithText(path, ".json")) return false;
  const text = host.read(path);
  if (text === null) return false;
  return textMayDeclareAGlobal(host, path, cowDeref_U8s(text), options, imports);
}

function textMayDeclareAGlobal(host: DynHost, path: Bytes, text: Bytes, options: ParseOptions, imports: (a: Bytes) => void): boolean {
  // `/// <reference lib="webworker" />`
  if (contains(text, letters("<reference "))) return true;
  // `declare global`, and `declare module "x"`, which in a module adds to the module x.
  const all: Lasting<Bytes[]> = [letters("global"), letters("module")];
  for (const word of all) {
    let from: usize = 0;
    for (;;) {
      const found = immutableIndexOf(cut(text, from), word);
      if (found === null) break;
      if (endsWithDeclare(cut(text, 0, from + found))) return true;
      from += found + word.length;
    }
  }
  let from: usize = 0;
  for (;;) {
    const found = immutableIndexOf(cut(text, from), letters("import"));
    if (found === null) break;
    from += found + 6;
    const rest = trimAsciiStart(cut(text, from));
    if (rest.length >= 1 && (rest[0] === ch('"') || rest[0] === ch("'"))) {
      const quote = rest[0];
      const name = cut(rest, 1);
      const end = indexOfCharUsize(name, quote);
      if (end !== null && !isRelative(cut(name, 0, end))) imports(cut(name, 0, end));
    }
  }
  return options.moduleDetection !== ModuleDetection.Force && isScript(host, path, text, options);
}

/** True if neither an `import` nor an `export` makes the file a module, nor a `require` if it's JavaScript. */
function isScript(host: DynHost, path: Bytes, text: Bytes, options: ParseOptions): boolean {
  if (
    !contains(text, letters("import")) &&
    !contains(text, letters("export")) &&
    !(resolveIsJavascript(path) && contains(text, letters("require")))
  )
    return true;
  // Nearly every module is told by its first statement.
  if (startsWithModuleStatement(text, resolveIsJavascript(path))) return false;
  const session = pinned(Session.new());
  try {
    const atoms = Interner.newIn(session);
    const hir = host.parseTopLevel(path, text, atoms, options) ?? host.parse(path, text, atoms, options);
    return !(hir.hasModuleSyntax || (hir.isJs && findCommonjsIndicator(hir) !== null));
  } finally {
    session.drop();
  }
}

/** True if the first statement behind the directives is certain to make the file a module. */
function startsWithModuleStatement(text: Bytes, isJavascript: boolean): boolean {
  let rest: Bytes = stripPrefix(text, "\xef\xbb\xbf") ?? text;
  if (startsWithText(rest, "#!")) rest = afterLine(rest);
  for (;;) {
    rest = skipTrivia(rest);
    if (rest.length >= 1 && (rest[0] === ch('"') || rest[0] === ch("'"))) {
      const quote = rest[0];
      const directive = cut(rest, 1);
      const end = indexOfAny(directive, fourBytes(quote, ch("\\"), 10, 13));
      if (end === null) return false;
      if (directive[end] !== quote) return false;
      rest = skipTrivia(cut(directive, end + 1));
      rest = stripPrefix(rest, ";") ?? rest;
      continue;
    }
    // `export as namespace N` makes no module.
    const rest2 = stripWord(rest, letters("export"));
    if (rest2 !== null) return stripWord(skipTrivia(rest2), letters("as")) === null;
    const rest3 = stripWord(rest, letters("import"));
    if (rest3 === null) return isJavascript && startsWithCommonjs(rest);
    // `import a = b.c`, `import(..)` and `import.meta` have one of the others before any quote. In a comment there may be
    // anything.
    const first = indexOfAny(rest3, letters("\"'=(./;"));
    if (first === null) return false;
    const c = rest3[first];
    return c === 34 || c === 39;
  }
}

/**
 * True if `text` starts with `require("a")`, `const a = require("a")`, `exports.a =` or `module.exports =`, without a
 * comment in between.
 */
function startsWithCommonjs(text: Bytes): boolean {
  const word = stripWord(text, letters("module"));
  const rest = word !== null ? stripPrefix(word, ".") : null;
  if (rest !== null) {
    const word = stripWord(rest, letters("exports"));
    const rest2 = word !== null ? trimAsciiStart(word) : null;
    if (rest2 !== null && rest2.length >= 2 && rest2[0] === ch("=")) {
      const after = rest2[1];
      if (after !== ch("=")) return true;
    }
    return false;
  }
  const textStripWord = stripWord(text, letters("exports"));
  const rest2 = textStripWord !== null ? stripPrefix(textStripWord, ".") : null;
  if (rest2 !== null) {
    let count = 0;
    for (const item of rest2) {
      if (!(isAsciiAlphanumeric(item) || item === 95 || item === 36)) break;
      count++;
    }
    const rest = trimAsciiStart(cut(rest2, count));
    return count > 0 && rest.length >= 2 && rest[0] === ch("=") && rest[1] !== ch("=");
  }
  let declared: Bytes | null = null;
  for (const item of [DECLARATIONS[0], DECLARATIONS[1], DECLARATIONS[2]] as const) {
    const rest = stripWord(text, item);
    if (rest !== null) {
      declared = rest;
      break;
    }
  }
  let value: Bytes;
  if (declared !== null) {
    const at: usize | null = indexOfAny(declared, letters("='\"`/();"));
    if (at !== null && declared[at] === ch("=")) {
      value = trimAsciiStart(cut(declared, at + 1));
    } else {
      return false;
    }
  } else {
    value = text;
  }
  const stripWord2: Bytes | null = stripWord(value, letters("require"));
  const bytes: Bytes | null = stripWord2 !== null ? stripPrefix(trimAsciiStart(stripWord2), "(") : null;
  const argument: Bytes | null = bytes !== null ? trimAsciiStart(bytes) : null;
  if (!(argument !== null && argument.length >= 1 && (argument[0] === ch('"') || argument[0] === ch("'")))) return false;
  const quote = argument[0];
  const name: Bytes = cut(argument, 1);
  const end: usize | null = indexOfCharUsize(name, quote);
  return end !== null && startsWithText(trimAsciiStart(cut(name, end + 1)), ")");
}

const DECLARATIONS: [Bytes, Bytes, Bytes] = [letters("const"), letters("let"), letters("var")];

/** What stands behind the whole word `word`, if `text` starts with it. */
function stripWord(text: Bytes, word: Bytes): Bytes | null {
  const rest = stripPrefixBytes(text, word);
  if (rest === null) return null;
  return !(
    rest.length > 0 &&
    holdsFor(rest[0], byte => isAsciiAlphanumeric(byte) || byte === 95 || byte === 36 || byte === 92 || !isAsciiCode(byte))
  )
    ? rest
    : null;
}

function afterLine(text: Bytes): Bytes {
  "use inline";
  const end = indexOfAny(text, letters("\r\n"));
  return end !== null ? cut(text, end + 1) : OF_TEXT_TABLE;
}

/** `text` without the white space and the comments that it starts with. */
function skipTrivia(text: Bytes): Bytes {
  let rest = text;
  for (;;) {
    const rest2 = trimAsciiStart(rest);
    if (rest2.length >= 2 && rest2[0] === ch("/") && rest2[1] === ch("/")) {
      const comment = cut(rest2, 2);
      rest = afterLine(comment);
    } else if (rest2.length >= 2 && rest2[0] === ch("/") && rest2[1] === ch("*")) {
      const comment = cut(rest2, 2);
      const end = immutableIndexOf(comment, letters("*/"));
      if (end !== null) {
        rest = cut(comment, end + 2);
      } else {
        rest = OF_TEXT_TABLE;
      }
    } else {
      return rest2;
    }
  }
}

/** True if `text` ends with `declare`, and white space or comments. */
function endsWithDeclare(text: Bytes): boolean {
  let before = text;
  for (;;) {
    const trimmed = trimAsciiEnd(before);
    const isBehind = trimmed.length < text.length;
    if (isBehind && endsWithText(trimmed, "declare")) return true;
    const isBehindLine = containsChar(cut(before, trimmed.length), 10);
    const comment2 = stripSuffix(trimmed, "*/");
    let comment: usize | null;
    if (comment2 !== null) {
      comment = lastIndexOf(comment2, letters("/*"));
    } else if (comment2 === null && isBehindLine) {
      const lastIndex = immutableLastIndexOfChar(trimmed, 10);
      const line = lastIndex !== null ? lastIndex + 1 : 0;
      const index = immutableIndexOf(cut(trimmed, line), letters("//"));
      comment = index !== null ? line + index : null;
    } else {
      comment = null;
    }
    if (comment !== null) {
      before = cut(trimmed, 0, comment);
    } else {
      return false;
    }
  }
}

/**
 * Calls `visit` with each string that stands behind `from`, `import` or `require`, in any form. Judged by the text: a false
 * positive only costs a parse.
 */
function forEachImportedName(text: Bytes, visit: (a: Bytes) => void): void {
  const all: Lasting<Bytes[]> = [letters("from"), letters("import"), letters("require")];
  for (const word of all) {
    let from: usize = 0;
    for (;;) {
      const found = immutableIndexOf(cut(text, from), word);
      if (found === null) break;
      from += found + word.length;
      const rest = skipTrivia(cut(text, from));
      const prefix = stripPrefix(rest, "(");
      const rest2 = prefix !== null ? skipTrivia(prefix) : rest;
      if (rest2.length >= 1 && (rest2[0] === ch('"') || rest2[0] === ch("'") || rest2[0] === ch("`"))) {
        const quote = rest2[0];
        const name: Bytes = cut(rest2, 1);
        const end: usize | null = indexOfCharUsize(name, quote);
        if (end !== null) visit(cut(name, 0, end));
      }
    }
  }
}

/** The path of `name`, which is relative, as seen from the folder `directory`. */
function pathFromFolder(directory: Bytes, name: Bytes): Buf {
  const joined = pinned(concat(directory, letters("/"), name));
  const parts = pinned(new Vec<Bytes>());
  const iterator = split(joined.bytes(), letters("/"));
  for (let part = iterator.iteratorNext(); part !== null; part = iterator.iteratorNext()) {
    if (!(part.length === 1 && part[0] === ch("."))) {
      if (isText(part, "..") && parts.length > 0 && parts.room[parts.length - 1].length !== 0) {
        if (parts.length > 0) parts.pop();
      } else {
        parts.push(part);
      }
    }
  }
  const all = pinned(new Buf());
  let isFirst = true;
  for (const part of parts.all()) {
    if (!isFirst) all.push(ch("/"));
    isFirst = false;
    all.add(part);
  }
  return all.moved();
}

/** The one of `listed` that an import of `path`, a path without its resolution, may find. */
function findListedFile(listed: Pinned<HashMap<Bytes, usize, typeof OfBytes4>>, path: Bytes): usize | null {
  let found: usize | null = null;
  for (const item of ENDINGS) {
    const buffer = pinned(concat(path, item));
    const listedIsSame = listed.lookUp(buffer.bytes());
    if (listedIsSame !== undefined) {
      found = listedIsSame;
      break;
    }
  }
  const result = found;
  if (result !== null) return result;
  let found2: usize | null = null;
  for (const item of FIND_LISTED_FILE_TABLE) {
    const f = ([written, endings]: [Bytes, Lasting<Bytes[]>]): usize | null => {
      const stem = stripSuffixBytes(path, written);
      if (stem === null) return null;
      let found: usize | null = null;
      for (const ending of endings) {
        const buffer = pinned(concat(stem, ending));
        const listedIsSame = listed.lookUp(buffer.bytes());
        if (listedIsSame !== undefined) {
          found = listedIsSame;
          break;
        }
      }
      return found;
    };
    const f2 = f(item);
    if (f2 !== null) {
      found2 = f2;
      break;
    }
  }
  return found2;
}

const ENDINGS: Lasting<Bytes[]> = [
  NOTHING,
  letters(".ts"),
  letters(".tsx"),
  letters(".d.ts"),
  letters(".mts"),
  letters(".cts"),
  letters(".js"),
  letters(".jsx"),
  letters(".mjs"),
  letters(".cjs"),
  letters(".json"),
  letters("/index.ts"),
  letters("/index.tsx"),
  letters("/index.d.ts"),
  letters("/index.js"),
  letters("/index.jsx"),
];

/** Calls `visit` with each relative name behind `declare module`. Judged by the text, as `textMayDeclareAGlobal` does. */
function forEachAugmentedFile(text: Bytes, visit: (a: Bytes) => void): void {
  let from: usize = 0;
  for (;;) {
    const found = immutableIndexOf(cut(text, from), letters("module"));
    if (found === null) break;
    const isDeclared = endsWithDeclare(cut(text, 0, from + found));
    from += found + 6;
    if (isDeclared) {
      const trivia = skipTrivia(cut(text, from));
      if (trivia.length >= 1 && (trivia[0] === ch('"') || trivia[0] === ch("'"))) {
        const quote = trivia[0];
        const name = cut(trivia, 1);
        const end = indexOfCharUsize(name, quote);
        if (end !== null && isRelative(cut(name, 0, end))) visit(cut(name, 0, end));
      }
    }
  }
}

/**
 * The files of `files` that a program that starts elsewhere can't see unless it names them: modules that declare nothing for
 * other files and bring in nothing that could. A file of `files` that one imports is judged by itself. A file beyond them may
 * declare anything, and of the files that name a package the first brings the package in. A file that another adds to by
 * `declare module` is seen with it: nothing else loads it. `isWanted`: a file that counts whatever it holds. So a check of a few files of a large project reads each of the others once and loads only the few that
 * matter.
 */
function findFilesOthersCannotSee(
  host: DynHost,
  files: Lasting<Pinned<Buf>[]>,
  options: ParseOptions,
  isWanted: (a: Bytes) => boolean,
): HashSet<Pinned<Buf>, typeof OfBuf> {
  const map = pinned(HashMap.default2<Bytes, usize, typeof OfBytes4>(OfBytes4));
  for (let i = 0; i < files.length; i++) {
    const k = files[i].bytes();
    map.insert(k, i);
  }
  const mayBeSeen = pinned(new Vec<boolean>());
  mayBeSeen.reserve(files.length);
  for (const file of files) mayBeSeen.push(false);
  const packages = GuardedBy.new<Pinned<Vec<[Pinned<Buf>, usize]>>, never>(new Vec<[Pinned<Buf>, usize]>());
  host.parallel(files.length, at => {
    const file = files[at].bytes();
    const cow = !endsWithText(file, ".json") ? host.read(file) : undefined;
    const text = cow !== undefined ? cow : null;
    if (text !== null) {
      forEachAugmentedFile(cowDeref_U8s(text), name => {
        const path = pinned(pathFromFolder(parentDirectory(file), name));
        const augmented = findListedFile(map, path.bytes());
        if (augmented !== null) {
          mayBeSeen.room[augmented] = true;
          return;
        }
      });
    }
    let isSeen: boolean = isWanted(file) || isDeclarationFileName(file);
    if (!isSeen) {
      let holds: boolean;
      if (text !== null) {
        let leadsBeyond: boolean = false;
        const named = pinned(new Vec<[Pinned<Buf>, usize]>());
        forEachImportedName(cowDeref_U8s(text), name => {
          if (!isRelative(name)) {
            named.push([Buf.of(name), at]);
            return;
          }
          if (!leadsBeyond) {
            const path = pinned(pathFromFolder(parentDirectory(file), name));
            leadsBeyond = findListedFile(map, path.bytes()) === null;
            return;
          }
        });
        if (named.length !== 0) {
          using made = packages.lock();
          made.unsynchronizedValue.add(named.all());
          named.length = 0;
        }
        holds = leadsBeyond || textMayDeclareAGlobal(host, file, cowDeref_U8s(text), options, given => {});
      } else {
        holds = false;
      }
      isSeen = holds;
    }
    if (isSeen) {
      mayBeSeen.room[at] = true;
      return;
    }
  });
  // One file per name is enough to bring the package in, so the first counts.
  const made = packages.lock();
  let packages2: Pinned<Vec<[Pinned<Buf>, usize]>>;
  try {
    packages2 = pinned(made.unsynchronizedValue.taken());
  } finally {
    made.drop();
  }
  sharedSortUnstable_VecU8AndUsize(packages2.all());
  packages2.dedupAt((i, k) => isSame(packages2.room[i][0].bytes(), packages2.room[k][0].bytes()));
  const bufs = packages2.all();
  for (const [, at] of bufs) mayBeSeen.room[at] = true;
  const all = mayBeSeen.all();
  const count = Math.min(files.length, all.length);
  const set = pinned(HashSet.default2<Pinned<Buf>, typeof OfBuf>(OfBuf));
  for (let i = 0; i < count; i++) {
    const file = files[i];
    if (!!all[i]) continue;
    const value = pinned(file.clone());
    set.insert(value);
  }
  return set.moved();
}

/**
 * `checkProject`. `named`: of all loaded files, only these files (sorted) and the files they refer to are checked.
 * `isOwnedElsewhere`: true for a file of a referenced project, which is loaded but not checked. Both identify a file
 * by its `tspath.Path`.
 */
function checkNamedFiles(
  host: DynHost,
  project: Pinned<Project>,
  request: Pinned<Request>,
  report: Pinned<Report>,
  started: Instant,
  named: Lasting<Pinned<Buf>[]> | null,
  isOwnedElsewhere: ((a: Bytes) => boolean) | null,
  isOutdated: (() => boolean) | null,
  run: Pinned<Run> | null,
  inRoom: Pinned<RoomSlot> | null,
): Report {
  let runsHere: Pinned<RunsHere> | null;
  if (inRoom !== null) {
    const f = (it: Pinned<RoomSlot>): Pinned<RunsHere> | null => {
      const shares = it.room.shares;
      if (shares === null) return null;
      return RunsHere.new(shares, it.threads - 1);
    };
    runsHere = f(inRoom);
  } else {
    runsHere = null;
  }
  try {
    let threads: usize;
    if (request.threads === 0) {
      threads = getThreadCount();
    } else {
      const n = request.threads;
      threads = n;
    }
    const configPath = project.configPath.bytes();
    project.options.currentDirectory.become(
      request.planOptions.usesProjectDirectoryAsCwd && configPath.length !== 0
        ? pinned(Buf.of(parentDirectory(configPath)))
        : pinned(fromNative(request.cwd)),
    );
    const takesAotSourcesLast =
      request.planOptions.takesAotSourcesLast && !project.options.customConditions.all().some(x => isSame(x.bytes(), AOT_CONDITION));
    project.options.takesAotSourcesLast = takesAotSourcesLast;
    for (const condition of request.conditions) project.options.customConditions.push(Buf.of(condition));
    const projectConfigPath = pinned(project.configPath.clone());
    let last: [Pinned<Buf>, Cow<Bytes, Pinned<Buf>>, Pinned<Vec<u32>>] | null = null as
      [Pinned<Buf>, Cow<Bytes, Pinned<Buf>>, Pinned<Vec<u32>>] | null;
    // `GetDiagnosticsOfAnyProgram`: configuration file parsing errors are reported regardless of any other diagnostics.
    const firstOwnDiagnostic = report.diagnostics.length;
    for (const error of project.errors.all()) {
      if (error.isAboutOptions) continue;
      const ref = new Ref<[Pinned<Buf>, Cow<Bytes, Pinned<Buf>>, Pinned<Vec<u32>>] | null>(last);
      const result = pinned(diagnosticFromConfigError(host, projectConfigPath.bytes(), error, ref));
      last = ref.value;
      report.diagnostics.push(result);
    }
    let alwaysReported: usize = report.diagnostics.length;
    let isFallbackProject: boolean = request.planOptions.projectIsFallback;
    if (isFallbackProject) {
      const path = request.project;
      isFallbackProject =
        path !== null &&
        isSamePath(fromArgument(fromNative(request.cwd).bytes(), path).bytes(), projectConfigPath.bytes(), host.isCaseSensitive());
    }
    const rejectsBroken = request.planOptions.rejectsBrokenConfigurations && !isFallbackProject;
    if (rejectsBroken && alwaysReported > firstOwnDiagnostic) {
      const diagnostics = pinned(report.diagnostics.splitOff(firstOwnDiagnostic));
      report.rejectedPrograms.push(
        new RejectedProgram(
          projectConfigPath.clone(),
          diagnostics.moved(),
          vecOf<Pinned<Buf>>((named !== null ? named : []).map(x => pinned(x.clone()))),
        ),
      );
      return report.moved();
    }
    const configErrors = project.errors.all();
    const aboutOptions = pinned(new Records<Diagnostic>());
    for (const configError of configErrors) {
      if (!configError.isAboutOptions) continue;
      const ref = new Ref<[Pinned<Buf>, Cow<Bytes, Pinned<Buf>>, Pinned<Vec<u32>>] | null>(last);
      const result = pinned(diagnosticFromConfigError(host, projectConfigPath.bytes(), configError, ref));
      last = ref.value;
      aboutOptions.push(result);
    }
    const libs = request.libs;
    const buf: Pinned<Buf> = libs.kind === LibsKind.Bundled ? Buf.of(BUNDLED_LIBS) : fromNative(libs.value);
    project.options.libDir.become(buf);
    if (request.planOptions.prefersProjectTypescriptLibs && projectConfigPath.length !== 0) {
      const installed = installedTypescript(host, projectConfigPath.bytes());
      // By its real path, because a workspace's packages link to the same one.
      const own: Pinned<Buf> | null = installed !== null ? inside(host.realpath(installed.bytes()).bytes(), letters("lib")) : null;
      if (own !== null && hasLibraries(host, project.options, own.bytes())) project.options.libDir.become(own);
    }
    report.hasBunTypesInstalled = project.options
      .effectiveTypeRoots()
      .all()
      .some(x => host.isFile(concat(x.bytes(), letters("/bun/package.json")).bytes()));
    // `"types": ["bun"]` is among the options `bun init` writes, and so among the defaults used when there's no
    // configuration file. It's omitted from `defaultCompilerOptions` because requesting types that aren't installed
    // is an error (TS2688).
    if (
      report.hasBunTypesInstalled &&
      project.configPath.length === 0 &&
      project.options.types === null &&
      !request.planOptions.takesDefaultsOfTsc
    )
      project.options.types = vecOf<Pinned<Buf>>([Buf.ofText("bun")]);
    const root = request.planOptions.typeRootOfLastResort;
    if (root !== null && !report.hasBunTypesInstalled) {
      const isFile = (path: Bytes): boolean => host.isFile(path);
      takeBunTypesBelow(Buf.of(root), isFile, project.options);
    }
    const { skipLibCheck, skipDefaultLibCheck } = project.options;
    if (request.planOptions.onlyGlobals) {
      if (hasNoInstalledDependencies(host, projectConfigPath.bytes())) return report.moved();
      project.options.importsOfSourcesAddNoFile = true;
      const options = project.options.forParsing();
      const roots = project.files;
      const bufs = roots.all();
      const isKept2 = pinned(new Vec<boolean>());
      isKept2.reserve(bufs.length);
      for (const buf of bufs) isKept2.push(false);
      // `import "mocha";`: the name and the file.
      const sideEffectImports = GuardedBy.new<Pinned<Vec<[Pinned<Buf>, usize]>>, never>(new Vec<[Pinned<Buf>, usize]>());
      host.parallel(roots.length, at => {
        const imports = (name: Bytes): void => {
          using made = sideEffectImports.lock();
          made.unsynchronizedValue.push([Buf.of(name), at]);
          return;
        };
        const may = mayDeclareAGlobal(host, roots.room[at].bytes(), options, imports);
        isKept2.room[at] = may;
      });
      // One file per name is enough to bring the package in, so the first is kept.
      const made = sideEffectImports.lock();
      let sideEffectImports2: Pinned<Vec<[Pinned<Buf>, usize]>>;
      try {
        sideEffectImports2 = pinned(made.unsynchronizedValue.taken());
      } finally {
        made.drop();
      }
      sharedSortUnstable_VecU8AndUsize(sideEffectImports2.all());
      sideEffectImports2.dedupAt((i, k) => isSame(sideEffectImports2.room[i][0].bytes(), sideEffectImports2.room[k][0].bytes()));
      const bufs2 = sideEffectImports2.all();
      for (const [, at] of bufs2) isKept2.room[at] = true;
      // A program without a root file has no libraries and no `types`.
      if (isKept2.length > 0) {
        const all = isKept2.all();
        if (!anyFrom(0, all.length, i => all[i])) isKept2.room[0] = true;
      }
      let isKept: Lasting<boolean[]> = isKept2.all();
      project.files.retain(given => {
        const left = isKept;
        if (left.length > 0) isKept = subarray(left, 1);
        return left.length > 0 && left[0];
      });
    }
    const path = request.planOptions.declarationsOfLastResort;
    if (path !== null) {
      project.options.declarationsOfLastResort.become(Buf.of(path));
      project.files.push(Buf.of(path));
    }
    const includesEverything = projectConfigPath.length !== 0 && project.written.include === null && project.written.files === null;
    const included = project.files.length;
    if (
      !request.planOptions.onlyGlobals &&
      !request.planOptions.reportsOnlyRequestedPaths &&
      !project.options.reportsFilesOutsideItsRoots() &&
      named !== null
    ) {
      const options = project.options.forParsing();
      const isCaseSensitive = host.isCaseSensitive();
      project.options.rootsReadWhenNamed.become(
        findFilesOthersCannotSee(host, project.files.all(), options, file => isAmong(named, cowDeref_U8s(toPath(file, isCaseSensitive)))),
      );
    }
    const rawOptions = pinned(project.rawCompilerOptions.taken());
    project.options.keepsComments = request.afterFile !== null;
    // Declared before everything that's allocated in it, so it's dropped last.
    const dropped = pinned(new Dropped(Session.new(), host.endsTheProcess(run !== null) ? host : null));
    try {
      const session = dropped.session;
      const filesAreFound = (untilItIsLoaded: usize): void => {
        if (inRoom !== null) {
          inRoom.filesFound(untilItIsLoaded);
          return;
        }
      };
      const files = Files.load(session, run, host, project.options.moved(), project.files.all(), filesAreFound);
      host.loaded();
      if (isOutdated !== null && isOutdated()) return report.moved();
      if (request.planOptions.onlyGlobals as boolean) {
        const globalNames = files.globalNames();
        if (globalNames !== null)
          report.globals.push(
            new GlobalsOf(
              vecOf<Pinned<Buf>>((named !== null ? named : []).map(x => pinned(x.clone()))),
              globalNames.moved(),
              files.options.checkJs === true,
            ),
          );
        return report.moved();
      }
      if (rejectsBroken) {
        const problems = files.programErrors;
        const hostProblems = pinned(ConfigError.fromProblems(host, session, projectConfigPath.bytes(), problems));
        for (const hostProblem of hostProblems.all()) {
          const ref = new Ref<[Pinned<Buf>, Cow<Bytes, Pinned<Buf>>, Pinned<Vec<u32>>] | null>(last);
          const result = pinned(diagnosticFromConfigError(host, projectConfigPath.bytes(), hostProblem, ref));
          last = ref.value;
          aboutOptions.push(result);
        }
        if (aboutOptions.length !== 0) {
          report.rejectedPrograms.push(
            new RejectedProgram(
              projectConfigPath.clone(),
              aboutOptions.moved(),
              vecOf<Pinned<Buf>>((named !== null ? named : []).map(x => pinned(x.clone()))),
            ),
          );
          return report.moved();
        }
      }
      // In an arena, so that no destructor runs for them. The session frees everything they refer to in one go.
      // `Program.release` frees the little that's on the regular heap.
      const files2 = alloc<Files>(files);
      const root = Program.new(session, files2);
      report.filesLoaded = root.files.modules.length;
      report.loadTime = saturatingSubU64(nanoseconds(true), started);
      if (includesEverything && named !== null && named.length > 0) {
        const example = named[0];
        report.withoutInclude.push(
          new WithoutInclude(projectConfigPath.clone(), included, /* requestedFiles */ named.length, example.clone(), report.loadTime),
        );
      }
      const ofText = pinned(Buf.ofText("explainFiles"));
      const other: Json = { kind: JsonKind.Bool, value: true };
      const explainsFiles = rawOptions.all().some(other2 => {
        const buffer = other2[0];
        return isSame(buffer.bytes(), ofText.bytes()) && jsonEq(other2[1], other);
      });
      const explainFiles = (hasMadeDiagnostics: boolean): Pinned<Vec<Pinned<Buf>>> => {
        const cwd = pinned(fromNative(request.cwd));
        const toRelativeFileName = (fileName: Bytes): Pinned<Buf> =>
          getRelativePathFromDirectory(cwd.bytes(), fileName, COMPARE_PATHS_CASE_SENSITIVE);
        return filesExplainFiles(root.files, host, hasMadeDiagnostics, toRelativeFileName);
      };
      if (!explainsFiles) {
        const ofText = pinned(Buf.ofText("listFiles"));
        const other: Json = { kind: JsonKind.Bool, value: true };
        let holds: boolean = rawOptions.all().some(other2 => {
          const buffer = other2[0];
          return isSame(buffer.bytes(), ofText.bytes()) && jsonEq(other2[1], other);
        });
        if (!holds) {
          const ofText = pinned(Buf.ofText("listFilesOnly"));
          const other: Json = { kind: JsonKind.Bool, value: true };
          holds = rawOptions.all().some(other2 => {
            const buffer = other2[0];
            return isSame(buffer.bytes(), ofText.bytes()) && jsonEq(other2[1], other);
          });
        }
        if (holds) {
          const order = root.files.order;
          const vec = pinned(new Vec<Pinned<Buf>>());
          vec.reserve(order.length);
          for (const item of order) {
            const path = displayedPath(root.files.module(item).path.pretty);
            const buf: Pinned<Buf> = path.kind === CowKind.Borrowed ? Buf.of(path.value) : path.value;
            vec.push(buf);
          }
          report.listedFiles.become(vec);
        }
      }
      const vec = pinned(new Vec<Pinned<Buf>>());
      vec.reserve(root.files.resolutionTrace.length);
      for (const item of root.files.resolutionTrace) vec.push(pinned(global_VecU8(item.code, item.args.all())).text);
      report.resolutionTrace.become(vec);
      const problems = root.files.programErrors;
      const hostProblems = pinned(ConfigError.fromProblems(host, session, projectConfigPath.bytes(), problems));
      for (const hostProblem of hostProblems.all()) {
        const ref = new Ref<[Pinned<Buf>, Cow<Bytes, Pinned<Buf>>, Pinned<Vec<u32>>] | null>(last);
        const result = pinned(diagnosticFromConfigError(host, projectConfigPath.bytes(), hostProblem, ref));
        last = ref.value;
        aboutOptions.push(result);
      }
      const checking = nanoseconds(true);
      const end = root.files.modules.length;
      const toCheck = pinned(new Vec<u32>());
      for (let item = 0; item < end; item++) {
        const module = root.files.modules.room[item];
        switch (module.module.module.facts.kind) {
          case FileKind.Json:
            // Only parse errors are reported for JSON files.
            if (!root.files.hir(item >>> 0).hasParseDiagnostics) continue;
            break;
          case FileKind.Declaration:
            // `SkipTypeChecking`, and nothing is emitted for a declaration file.
            if (!(
              (!skipLibCheck && !(skipDefaultLibCheck && module.module.module.isLib)) ||
              (request.afterFile !== null &&
                request.planOptions.afterFileOnlyForCheckedFiles &&
                !module.module.module.isLib &&
                !module.module.module.isFromExternalLibrary)
            ))
              continue;
            break;
          default:
            break;
        }
        toCheck.push(item >>> 0);
      }
      const scriptsElsewhere = pinned(new Vec<Pinned<Buf>>());
      let isReached: Pinned<Vec<boolean>> | null;
      if (named !== null) {
        const modules = root.files.modules;
        const isReached2 = pinned(vecOf<boolean>(filled<boolean>(modules.length, false)));
        const end = modules.length;
        const toFollow = pinned(new Vec<usize>());
        for (let item = 0; item < end; item++) {
          if (!isAmong(named, modules.room[item].module.module.path.text)) continue;
          toFollow.push(item);
        }
        for (const item of toFollow.all()) isReached2.room[item] = true;
        while (toFollow.length > 0) {
          const i = toFollow.pop();
          // A page represents its scripts.
          const specifiers = root.files.bound(i >>> 0).specifiers;
          const directory = parentDirectory(modules.room[i].module.module.path.pretty);
          const follows = !request.planOptions.checksOnlyRequestedPaths && !request.planOptions.reportsOnlyRequestedPaths;
          const edges: Lasting<FileId[]> = follows ? modules.room[i].module.module.edges : [];
          for (const edge of edges) {
            const old = isReached2.room[edge];
            isReached2.room[edge] = true;
            if (!old) toFollow.push(edge);
          }
          for (const specifier of specifiers) {
            const it = root.files.atoms.bytes(specifier);
            if (!(!request.planOptions.reportsOnlyRequestedPaths && endsWithText(it, ".html") && isRelative(it))) continue;
            for (const edge of host.scriptsOfPage(join(directory, it).bytes()).all()) {
              const here = root.files.byPath.get(edge.bytes());
              if (here === null) scriptsElsewhere.push(edge);
              if (here === null) continue;
              const old = isReached2.room[here];
              isReached2.room[here] = true;
              if (!old) toFollow.push(here);
            }
          }
        }
        isReached = isReached2;
      } else {
        isReached = null;
      }
      if (request.planOptions.reportsOnlyRequestedPaths && named !== null && projectConfigPath.length !== 0) {
        const cwd = pinned(fromNative(request.cwd));
        for (const path of request.paths) {
          const file = pinned(fileFromArgument(host, cwd.bytes(), path.bytes()));
          const filePath = file.bytes();
          if (!(isAmong(named, cowDeref_U8s(toPath(filePath, host.isCaseSensitive()))) && !root.files.byPath.contains(filePath))) continue;
          report.diagnostics.push(notInProject(file.bytes(), projectConfigPath.bytes()));
        }
        alwaysReported = report.diagnostics.length;
      }
      // `checkRequest` checks those scripts in another program afterwards.
      if (scriptsElsewhere.length !== 0) dropped.beforeTheProcessEnds = null as DynHost | null;
      report.scriptsElsewhere.become(scriptsElsewhere);
      if (isOwnedElsewhere !== null) toCheck.retain(given => !isOwnedElsewhere(root.files.modules.room[given].module.module.path.text));
      let withIncludeProblems: Pinned<Vec<FileId>> = new Vec<u32>();
      if (isReached !== null) {
        const isReached2 = isReached as Pinned<Vec<boolean>>;
        if (request.planOptions.reportsOnlyRequestedPaths as boolean) {
          withIncludeProblems = root.files.filesWithIncludeProblems();
          withIncludeProblems.retain(file => !isReached2.room[file] && toCheck.all().includes(file));
        }
        toCheck.retain(file => isReached2.room[file]);
      }
      const text = pinned(Buf.ofText("listFilesOnly"));
      const json: Json = { kind: JsonKind.Bool, value: true };
      const listsFilesOnly =
        rawOptions.all().some(other => {
          const buffer = other[0];
          return isSame(buffer.bytes(), text.bytes()) && jsonEq(other[1], json);
        }) && request.stopsLikeTsc;
      if (listsFilesOnly) toCheck.length = 0;
      // Program order (`program.files`): an imported file precedes its importers. A file's position in `toCheck` is its
      // index.
      sharedSortByKey<FileId, u32>(toCheck.all(), given => root.files.rankOfFile(given), u32Cmp);
      const report2 = pinned(
        checkLoadedFiles(
          new LoadedFiles(
            host,
            request,
            /* program */ root,
            report.moved(),
            projectConfigPath.moved(),
            toCheck.moved(),
            withIncludeProblems.moved(),
            threads,
            inRoom,
            isReached,
            explainsFiles,
            explainFiles,
            listsFilesOnly,
            aboutOptions.moved(),
            alwaysReported,
            checking,
            /* fileWork */ null,
            /* filesLeftToLoader */ [],
          ),
        ),
      );
      root.release();
      return report2.moved();
    } finally {
      dropped.dropSelf();
    }
  } finally {
    if (runsHere !== null) runsHere.drop();
  }
}

export class LoadedFiles implements Value {
  constructor(
    readonly host: DynHost,
    readonly request: Pinned<Request>,
    readonly program: Program,
    readonly report: Inline<Pinned<Report>>,
    readonly configPath: Inline<Pinned<Buf>>,
    readonly toCheck: Inline<Pinned<Vec<FileId>>>,
    /** The files that aren't checked otherwise, of which `GetIncludeProcessorDiagnostics` is reported. */
    readonly withIncludeProblems: Inline<Pinned<Vec<FileId>>>,
    readonly threads: usize,
    readonly inRoom: Pinned<RoomSlot> | null,
    readonly isReached: Pinned<Vec<boolean>> | null,
    readonly explainsFiles: boolean,
    readonly explainFiles: (a: boolean) => Pinned<Vec<Pinned<Buf>>>,
    readonly listsFilesOnly: boolean,
    readonly aboutOptions: Inline<Pinned<Records<Diagnostic>>>,
    readonly alwaysReported: usize,
    readonly checking: Instant,
    readonly fileWork: Pinned<FileWork> | null,
    readonly filesLeftToLoader: Lasting<FileId[]>,
  ) {}
}

export function checkLoadedFiles(loaded: Pinned<LoadedFiles>): Report {
  const { host, request, program } = loaded;
  const report = pinned(loaded.report.moved());
  const configPath = pinned(loaded.configPath.moved());
  const toCheck = pinned(loaded.toCheck.moved());
  const withIncludeProblems = pinned(loaded.withIncludeProblems.moved());
  const { threads, inRoom, isReached, explainsFiles, explainFiles, listsFilesOnly } = loaded;
  const aboutOptions = pinned(loaded.aboutOptions.moved());
  const { alwaysReported, checking, fileWork } = loaded;
  const filesLeftToLoader: Lasting<FileId[]> = loaded.filesLeftToLoader;
  const session = program.session;
  const firstRound = fileWork !== null ? fileWork.firstRound : 0;
  report.filesChecked = toCheck.length;
  // `SkipTypeChecking`: besides its syntax errors, such a file only has what `Emit` reports, which is called after
  // the semantic and global diagnostics of the whole program are collected. So these files come after the
  // type-checked ones, or before them under `Options::emits_first`. If there are no others, they go through the queue
  // themselves.
  // A `Checker` is about 30 KB. Boxing keeps this function's stack frame small.
  const checker = program.checkerReusing(null);
  const all: Lasting<u32[]> = toCheck.all();
  const yes = pinned(new Vec<u32>());
  const no = pinned(new Vec<u32>());
  for (const item of all) {
    if (fileWork !== null || reportsSemanticErrors(checker, item)) {
      yes.push(item);
    } else {
      no.push(item);
    }
  }
  if (fileWork !== null) {
    for (const file of yes.all()) {
      if (fileWork.requested(file) === Requested.All && reportsSemanticErrors(checker, file)) program.setCheckPending(file);
    }
  }
  const isAnyTypeChecked = yes.length !== 0;
  let toCheck2: Pinned<Vec<u32>>;
  let onlyEmitted: Pinned<Vec<u32>>;
  if (isAnyTypeChecked) {
    toCheck2 = yes;
    onlyEmitted = no;
  } else {
    toCheck2 = no;
    onlyEmitted = yes;
  }
  const toCheck22: Pinned<Vec<FileId>> = toCheck2;
  const onlyEmitted2: Pinned<Vec<FileId>> = onlyEmitted;
  const progress = request.progress;
  if (progress !== null) {
    const all: Lasting<u32[]> = toCheck22.all();
    let sum: usize = 0;
    for (const item of all) {
      sum = sum + program.files.modules.room[item].module.module.facts.sourceLen;
    }
    let was: usize = progress.bytesToCheckAt[0];
    let isDone = false;
    while (!isDone) {
      const old = Relaxed.compareExchange(progress.bytesToCheckAt, 0, was, was + sum);
      isDone = old === was;
      was = old;
    }
    const given = toCheck22.length;
    let progressWas: usize = progress.toCheckAt[0];
    let isDone2 = false;
    while (!isDone2) {
      const old = Relaxed.compareExchange(progress.toCheckAt, 0, progressWas, progressWas + given);
      isDone2 = old === progressWas;
      progressWas = old;
    }
  }
  // One sorted list per file. A single long list would be moved every time it grows, while the other threads wait.
  const found = GuardedBy.new<Pinned<Vec<Pinned<Records<Diagnostic>>>>, never>(new Vec<Pinned<Records<Diagnostic>>>());
  // `GetDeclarationDiagnostics`
  const emitDiagnostics = GuardedBy.new<Pinned<Vec<Pinned<Records<Diagnostic>>>>, never>(new Vec<Pinned<Records<Diagnostic>>>());
  const incomplete = GuardedBy.new<Pinned<Vec<Incomplete>>, never>(new Vec<Incomplete>());
  const deepestStack: Lasting<usize[]> = only<usize>(0);
  const hasRunOutOfStack: Lasting<boolean[]> = only<boolean>(false);
  const queries: Lasting<usize[]> = only<usize>(0);
  // The text and the line starts of each file that related information in another file points into. Thousands of
  // errors can point into one declaration file.
  const relatedFiles = ShardedMap.new<FileId, [Cow<Bytes, Pinned<Buf>>, Pinned<Vec<u32>>], typeof OfU32>(OfU32);
  // The kind of check that `Request::after_file` follows.
  const wanted = (request.planOptions.skipsFileDiagnostics as boolean) ? Requested.Types : Requested.All;
  const newChecker = (expected: Requested, spare: Pinned<Spare> | null): Checker => {
    const checker = program.checkerReusing(spare);
    setRequested(checker, expected);
    setLeftOutBodies(checker, fileWork !== null ? fileWork.leftOutBodies : null);
    setFilesLeftToLoader(checker, filesLeftToLoader);
    setHasLittleMemory(checker, false);
    beginStackBudget(checker);
    return checker;
  };
  // The files that are checked but not yet rendered. Another file's task may still report diagnostics in them.
  const unfinished = GuardedBy.new<Pinned<Vec<[FileId, Pinned<Checked>]>>, never>(new Vec<[u32, Pinned<Checked>]>());
  const timesFiles = request.planOptions.timesFiles;
  const timesOfFiles = GuardedBy.new<Pinned<Vec<[FileId, Duration]>>, never>(new Vec<[u32, u64]>());
  const checkChunk = (files: Lasting<FileId[]>, expected: Requested): Outcome => {
    // Checks files outside the queue. Whatever the checker stores is dropped with it.
    const checker = newChecker(expected, null);
    const checked = pinned(new Vec<[u32, Pinned<Checked>]>());
    const incomplete = pinned(new Vec<u32>());
    for (const file of files) {
      const checkBegan: Instant | null = timesFiles ? nanoseconds(true) : null;
      checked.push([file, checkFile(checker, file)]);
      if (checkBegan !== null) {
        const took: Duration = saturatingSubU64(nanoseconds(true), checkBegan);
        using made = timesOfFiles.lock();
        made.unsynchronizedValue.push([file, took]);
      }
      const afterFile = request.afterFile;
      if (afterFile !== null && expected === wanted) afterFile(checker, file);
      if (takeRanOutOfStack(checker)) incomplete.push(file);
    }
    const given = check_DeepestStack(checker);
    let was: usize = deepestStack[0];
    let isDone = false;
    while (!isDone) {
      const old = Relaxed.compareExchange(deepestStack, 0, was, Math.max(was, given));
      isDone = old === was;
      was = old;
    }
    const given2 = usizeOf(checker.work);
    let queriesWas: usize = queries[0];
    let isDone2 = false;
    while (!isDone2) {
      const old = Relaxed.compareExchange(queries, 0, queriesWas, queriesWas + given2);
      isDone2 = old === queriesWas;
      queriesWas = old;
    }
    return new Outcome(checked, incomplete);
  };
  const declarationFiles = GuardedBy.new<Pinned<Vec<[Pinned<Buf>, Pinned<Buf>]>>, Vec<[Pinned<Buf>, Pinned<Buf>]>>(
    new Vec<[Pinned<Buf>, Pinned<Buf>]>(),
  );
  const accept = (outcome: Outcome): void => {
    // The diagnostics that were found are reported. Others may be missing, so the report lists the file as
    // incomplete.
    for (const file of outcome.incomplete.all()) {
      const hir = program.files.hir(file);
      using made = incomplete.lock();
      const path = pinned(Buf.of(program.files.modules.room[file].module.module.path.pretty));
      const isNestedTooDeeply = hir.ranOutOfStack;
      const deepestNesting = (hir.ranOutOfStack as boolean) ? 0 : hir.deepestNesting();
      const all = cowDeref_U8s(hir.text);
      let x: [u32, u32] | null;
      if (hir.errorPos <= all.length && (hir.ranOutOfStack as boolean) && 0 !== hir.errorPos) {
        const before = cut(all, 0, hir.errorPos);
        const lines = immutableCountChar(before, 10);
        const lastIndex: usize | null = immutableLastIndexOfChar(before, 10);
        const lineStart = lastIndex !== null ? lastIndex + 1 : 0;
        x = [((lines >>> 0) + 1) >>> 0, (((before.length - lineStart) >>> 0) + 1) >>> 0];
      } else {
        x = null;
      }
      const nestedTooDeeplyAt: [u32, u32] | null = x;
      made.unsynchronizedValue.push(new Incomplete(path, isNestedTooDeeply, deepestNesting, nestedTooDeeplyAt));
    }
    // Builds the report. No task is running, so every diagnostic is in its file's buffer. It makes no query and reads
    // no HIR.
    using made = unfinished.lock();
    made.unsynchronizedValue.add(outcome.checked.all());
  };
  const costs = mappedList<u32, usize>(toCheck22.all(), item => costOfFile(program.files, item));
  const threads2 = inRoom !== null && inRoom.fitsOneThread ? 1 : threads;
  const tasksRun: Lasting<usize[]> = only<usize>(0);
  // The files of the discarded tasks.
  const lost = GuardedBy.new<Pinned<Vec<usize>>, Vec<usize>>(new Vec<usize>());
  const fileWork2: Pinned<FileWork> | null = fileWork !== null && !fileWork.isLastPass() ? fileWork : null;
  const noteCyclesEntered: ((a: FileId, b: Pinned<Vec<Query>>) => void) | null = fileWork2 !== null ? fileWork2.noteCyclesEntered : null;
  // Which files are final, and the length of the final prefix in program order. The task that checks the next file
  // enters a cycle where `tsc --singleThreaded` does. See `Checker::set_first_in_order`.
  const finalFiles = GuardedBy2.new<[Pinned<Vec<boolean>>, usize]>([vecOf<boolean>(filled<boolean>(toCheck22.length, false)), 0]);
  // The files that gave up at a limit, which only the last round checks. Locked under `final_files` or alone, and no
  // lock is taken under it.
  const deferredToLastRound = GuardedBy.new<Pinned<Vec<boolean>>, Vec<boolean>>(vecOf<boolean>(filled<boolean>(toCheck22.length, false)));
  // Number of files that are final.
  const filesDone: Lasting<usize[]> = only<usize>(0);
  const each = pinned(Visit.default());
  const visits = GuardedBy.new<Pinned<Records<Visit>>, never>(
    recordsOver<Visit>(recordsMade<Visit>(toCheck22.length, (): Pinned<Visit> => each.clone())),
  );
  const all2: Lasting<u32[]> = toCheck22.all();
  const map = pinned(HashMap.default2<FileId, usize, typeof OfFileId>(OfFileId));
  for (let i = 0; i < all2.length; i++) {
    const k = all2[i];
    map.insert(k, i);
  }
  // `imports_of` every file, made when the first visit is discarded: where each file's begin, and all of them.
  const allImports: Lasting<([Pinned<Vec<u32>>, Pinned<Vec<u32>>] | null)[]> = only<[Pinned<Vec<u32>>, Pinned<Vec<u32>>] | null>(null);
  const listAllImports = (): [Pinned<Vec<u32>>, Pinned<Vec<u32>>] => {
    const starts = pinned(vecOf<u32>([0]));
    const imported = pinned(new Vec<u32>());
    const end = toCheck22.length;
    for (let importer = 0; importer < end; importer++) {
      const module = program.files.module(toCheck22.room[importer]);
      const edges: Lasting<u32[]> = module.edges;
      const codeEdges: Lasting<u32[]> = module.codeEdges;
      {
        for (const edge of edges) {
          const state: Pinned<FxHasher> = fxBuildHasherBuildHasher();
          fileIdHash(edge, state);
          const finish: usize | null = map.rows.places.find(state.finish(), (i: usize): boolean => map.rows.keys.room[i] === edge);
          if (finish === null) continue;
          imported.push(map.rows.values.room[finish] >>> 0);
        }
        for (const codeEdge of codeEdges) {
          const state: Pinned<FxHasher> = fxBuildHasherBuildHasher();
          fileIdHash(codeEdge, state);
          const finish: usize | null = map.rows.places.find(state.finish(), (i: usize): boolean => map.rows.keys.room[i] === codeEdge);
          if (finish === null) continue;
          imported.push(map.rows.values.room[finish] >>> 0);
        }
      }
      starts.push(imported.length);
    }
    return [starts, imported];
  };
  const isFirstInComponent = (index: usize, finalFiles: [Pinned<Vec<boolean>>, usize]): boolean => {
    // Whether the files in the import cycle of `to_check[index]` that come before it are final, and those in other import cycles
    // that lead to it. `final_files`: what the lock holds.
    const isChecked = finalFiles[0];
    const next = finalFiles[1];
    const components = program.files.components;
    const file = toCheck22.room[index];
    const component: u32 | null = file < components.ofFile.length ? components.ofFile[file] : null;
    const component2: ComponentsComponent | null =
      component !== null ? (component < components.all.length ? components.all[component] : null) : null;
    const sameComponent: Lasting<FileId[]> = component2 !== null ? component2.files : [];
    // Every file before `next` is final, and both lists are in program order.
    if (component2 !== null && !(component2.files.length > 0 && component2.files[0] === component2.firstImporter)) {
      const first = program.files.rankOfFile(component2.firstImporter);
      const from = Math.max(
        partitionPoint(toCheck22.room, 0, toCheck22.length, (given: FileId): boolean => program.files.rankOfFile(given) < first),
        next,
      );
      const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([from, index]);
      const refFrom = ref.value[0];
      const end = ref.value[1];
      let holds: boolean = false;
      for (let item = refFrom; item < end; item++) {
        if (!isChecked.room[item]) {
          const file = toCheck22.room[item];
          const component: u32 | null = file < components.ofFile.length ? components.ofFile[file] : null;
          const component2: ComponentsComponent | null =
            component !== null ? (component < components.all.length ? components.all[component] : null) : null;
          if (component2 !== null && component2.files.length > 1) {
            holds = true;
            break;
          }
        }
      }
      if (holds) return false;
    }
    let x: usize;
    if (next < toCheck22.length) {
      const first = toCheck22.room[next];
      x = partitionPoint(
        sameComponent,
        0,
        sameComponent.length,
        (given: FileId): boolean => program.files.rankOfFile(given) < program.files.rankOfFile(first),
      );
    } else {
      x = sameComponent.length;
    }
    const finalMembers: usize = x;
    let holds: boolean = true;
    for (let i = finalMembers; i < sameComponent.length; i++) {
      const state: Pinned<FxHasher> = fxBuildHasherBuildHasher();
      fileIdHash(sameComponent[i], state);
      const finish: usize | null = map.rows.places.find(
        state.finish(),
        (i2: usize): boolean => map.rows.keys.room[i2] === sameComponent[i],
      );
      if (finish === null) continue;
      const value = map.rows.values.room[finish];
      if (!(value < index)) break;
      if (!isChecked.room[value]) {
        holds = false;
        break;
      }
    }
    return holds;
  };
  const runTasks = (round: usize, files: Lasting<usize[]>, expected: Requested, isLastRound: boolean): void => {
    // A task that starts with a rechecked file gets its own round number, starting here, so task numbers stay unique.
    // Every thread takes files from one queue until it's empty. `files`: in program order. `is_last_round`: one thread
    // checks them all in that order, in one task, which is trusted.
    //
    // A file's check time is only known afterwards. So a thread only reserves the rest of its run, and a thread that
    // finds the queue empty takes half of another thread's run (`steal_run`).
    // For the lines that say where the threads of a round were. The tests print them too: trees are gone by then, and a
    // line that reads one stops the build of whoever asked for the lines.
    const logsRound = fileWork !== null && BUN_JSC_LOGAOTPHASETIMES.get() === true;
    const roundBegan: Instant = nanoseconds(true);
    const sinceRoundBegan = (): u64 => new Wide(saturatingSubU64(nanoseconds(true), roundBegan), 0n).udiv(new Wide(1000n, 0n)).low;
    const commitTotalsBefore: Lasting<u64[]> = program.commitTotals();
    program.countEntriesFound(logsRound);
    const looksForLostFiles: Lasting<u64[]> = [0n, 0n, 0n, 0n];
    const looksLeftToAnotherWorker: Lasting<u64[]> = only<u64>(0n);
    const tasksOfRound: Lasting<usize[]> = only<usize>(0);
    const visitsThrownAway: Lasting<usize[]> = only<usize>(0);
    const mostLoggedBetweenIdleMoments: Lasting<usize[]> = only<usize>(0);
    const busy: Lasting<u64[]> = only<u64>(0n);
    const firstIdle: Lasting<u64[]> = only<u64>(0xffffffffffffffffn);
    const longestTask = GuardedBy2.new<[u64, u64, usize, usize]>([0n, 0n, 0, 0]);
    // Counted while the trees are here.
    let sum: [usize, usize] = [0, 0];
    for (const file of files) {
      const bound = program.files.bound(toCheck22.room[file]);
      if (!(logsRound && bound.hasTypesThatDependOnOrder())) continue;
      const x: [usize, usize] = sum;
      sum = [x[0] + 1, x[1] + program.files.modules.room[toCheck22.room[file]].module.module.facts.sourceLen];
    }
    const filesInOrder = sum[0];
    const bytesInOrder = sum[1];
    let sum2: usize = 0;
    for (const file of files) {
      sum2 = sum2 + costs.room[file];
    }
    // A checker is replaced after this much cost, because its private tables grow with every file.
    const taskSize = request.planOptions.taskSize;
    let taskCost: usize;
    if (isLastRound) {
      taskCost = USIZE_MAX;
    } else {
      switch (taskSize) {
        case TaskSize.ByCost:
          taskCost = Math.max(0 + Math.trunc(sum2 / MIN_TASKS), 1);
          break;
        case TaskSize.ByCostAndThreads:
          taskCost = Math.max(0 + Math.trunc(sum2 / Math.max(MIN_TASKS, threads2 * TASKS_PER_THREAD)), 1);
          break;
        case TaskSize.OneFile:
          taskCost = 1;
          break;
        default:
          taskCost = USIZE_MAX;
          break;
      }
    }
    const taskCost2: usize = taskCost;
    const workers = isLastRound ? 1 : Math.max(Math.min(threads2, files.length), 1);
    // The heavy files go first, largest first, so that no thread starts one when the others are nearly done. Then
    // the others in program order, because neighbors use the same types. A single thread takes them all in program
    // order.
    // Shorter tasks make no more files heavy. Whatever starts ahead of program order meets cycles that it is not trusted
    // about and commits that make a long task's invalid: with an eighth of the threshold, every second build of 13,000
    // files of packages did a file of 10 MB twice.
    const heavyCost =
      (request.planOptions.taskSize as TaskSize) === TaskSize.ByCostAndThreads && !isLastRound
        ? Math.max(0 + Math.trunc(sum2 / MIN_TASKS), 1)
        : taskCost2;
    const yes = pinned(new Vec<usize>());
    const no = pinned(new Vec<usize>());
    for (const file of files) {
      if (workers !== 1 && costs.room[file] >= heavyCost) {
        yes.push(file);
      } else {
        no.push(file);
      }
    }
    let heavy: usize = yes.length;
    const isAhead = pinned(vecOf<boolean>(filled<boolean>(toCheck22.length, false)));
    // The types of a JavaScript file come out of its code, so a heavy one asks about the code of what it imports. Where that
    // is not final, its task meets cycles there that it is not trusted about, or a commit about those files makes its own
    // invalid: it is thrown away, and may wait until the threads have come that far in program order. So of the other files
    // those that heavy JavaScript files import, and what those import, go first, in program order, and such a heavy file
    // begins when the last of its own has been taken. Every other heavy file begins at once.
    const all: Lasting<usize[]> = yes.all();
    const toFollow = pinned(new Vec<usize>());
    for (const item of all) {
      if (!program.files.hir(toCheck22.room[item]).isJs) continue;
      toFollow.push(item);
    }
    for (;;) {
      const importer: usize | null = toFollow.length > 0 ? toFollow.pop() : null;
      if (importer === null) break;
      const module = program.files.module(toCheck22.room[importer]);
      const edges: Lasting<u32[]> = module.edges;
      const codeEdges: Lasting<u32[]> = module.codeEdges;
      {
        for (const imported of edges) {
          const state: Pinned<FxHasher> = fxBuildHasherBuildHasher();
          fileIdHash(imported, state);
          const finish: usize | null = map.rows.places.find(state.finish(), (i: usize): boolean => map.rows.keys.room[i] === imported);
          if (finish === null) continue;
          const mapImported = map.rows.values.room[finish];
          const old = isAhead.room[mapImported];
          isAhead.room[mapImported] = true as boolean;
          if (!old) toFollow.push(mapImported);
        }
        for (const imported of codeEdges) {
          const state: Pinned<FxHasher> = fxBuildHasherBuildHasher();
          fileIdHash(imported, state);
          const finish: usize | null = map.rows.places.find(state.finish(), (i: usize): boolean => map.rows.keys.room[i] === imported);
          if (finish === null) continue;
          const mapImported = map.rows.values.room[finish];
          const old = isAhead.room[mapImported];
          isAhead.room[mapImported] = true;
          if (!old) toFollow.push(mapImported);
        }
      }
    }
    const noAll: Lasting<usize[]> = no.all();
    const yes2 = pinned(new Vec<usize>());
    const no2 = pinned(new Vec<usize>());
    for (const item of noAll) {
      if (isAhead.room[item]) {
        yes2.push(item);
      } else {
        no2.push(item);
      }
    }
    const takenWith = pinned(vecOf<usize>(filled<usize>(toCheck22.length, 0)));
    // For a file that goes ahead: how many of them have been taken when it has.
    const all2: Lasting<usize[]> = yes2.all();
    for (let at = 0; at < all2.length; at++) {
      const file = all2[at];
      takenWith.room[file] = at + 1;
    }
    const takenBefore = pinned(vecOf<usize>(filled<usize>(toCheck22.length, 0)));
    const seenFrom = pinned(vecOf<usize>(filled<usize>(toCheck22.length, USIZE_MAX)));
    // For a heavy file: how many of the files that go ahead have to be taken before it begins.
    for (const heavyFile of yes.all()) {
      if (!program.files.hir(toCheck22.room[heavyFile]).isJs) continue;
      const toFollow = pinned(vecOf<usize>([heavyFile]));
      for (;;) {
        const importer: usize | null = toFollow.length > 0 ? toFollow.pop() : null;
        if (importer === null) break;
        const module = program.files.module(toCheck22.room[importer]);
        const edges: Lasting<u32[]> = module.edges;
        const codeEdges: Lasting<u32[]> = module.codeEdges;
        {
          for (const imported of edges) {
            const state: Pinned<FxHasher> = fxBuildHasherBuildHasher();
            fileIdHash(imported, state);
            const finish: usize | null = map.rows.places.find(state.finish(), (i: usize): boolean => map.rows.keys.room[i] === imported);
            if (finish === null) continue;
            const mapImported = map.rows.values.room[finish];
            const old = seenFrom.room[mapImported];
            seenFrom.room[mapImported] = heavyFile;
            if (old !== heavyFile) {
              takenBefore.room[heavyFile] = Math.max(takenBefore.room[heavyFile], takenWith.room[mapImported]);
              toFollow.push(mapImported);
            }
          }
          for (const imported of codeEdges) {
            const state: Pinned<FxHasher> = fxBuildHasherBuildHasher();
            fileIdHash(imported, state);
            const finish: usize | null = map.rows.places.find(state.finish(), (i: usize): boolean => map.rows.keys.room[i] === imported);
            if (finish === null) continue;
            const mapImported = map.rows.values.room[finish];
            const old = seenFrom.room[mapImported];
            seenFrom.room[mapImported] = heavyFile;
            if (old !== heavyFile) {
              takenBefore.room[heavyFile] = Math.max(takenBefore.room[heavyFile], takenWith.room[mapImported]);
              toFollow.push(mapImported);
            }
          }
        }
      }
    }
    sharedSortByKey2(
      yes.all(),
      (given: usize): [usize, usize] => [takenBefore.room[given], costs.room[given]],
      usizeAndReverseUsizeCmpOrd2,
    );
    let aheadOfHeavy: usize = yes2.length;
    const all3: Lasting<usize[]> = yes2.all();
    let sum3: usize = 0;
    for (const item of all3) {
      sum3 = sum3 + costs.room[item];
    }
    yes.add(yes2.all());
    yes.add(no2.all());
    if (request.order !== 1) {
      sharedSortByKey2(yes.all(), (given: usize): u32 => Math.imul(((given >>> 0) + 1) >>> 0, request.order) >>> 0, u32Cmp);
      heavy = 0 as usize;
      aheadOfHeavy = 0 as usize;
    }
    // Number of heavy files of `queue` taken, number of light ones taken, and the cost of the rest.
    const left = GuardedBy2.new<[usize, usize, usize]>([0, 0, sum2]);
    // Returns the next run: consecutive files of `queue` for one thread. Threads that work far apart request
    // different types at any one time. A run is a share of what's left, so the runs get shorter toward the end. A
    // heavy file is a run by itself. `skips_heavy_files`: this worker takes light files first, so the program's
    // first files get done and discarded files can be rechecked. See `final_files`.
    const runsPerThread = fileWork !== null ? RUNS_PER_THREAD_OF_A_BUILD : RUNS_PER_THREAD;
    const takeRun = (skipsHeavyFiles: boolean): [usize, usize] => {
      using made = left.lock();
      const from = heavy + made.unsynchronizedValue[1];
      const isAheadOfHeavy = made.unsynchronizedValue[1] < aheadOfHeavy;
      if (
        made.unsynchronizedValue[0] < heavy &&
        made.unsynchronizedValue[1] >= takenBefore.room[yes.room[made.unsynchronizedValue[0]]] &&
        (!skipsHeavyFiles || from === yes.length)
      ) {
        made.unsynchronizedValue = [made.unsynchronizedValue[0] + 1, made.unsynchronizedValue[1], made.unsynchronizedValue[2]];
        made.unsynchronizedValue = [
          made.unsynchronizedValue[0],
          made.unsynchronizedValue[1],
          Math.max(made.unsynchronizedValue[2] - costs.room[yes.room[made.unsynchronizedValue[0] - 1]], 0),
        ];
        return [made.unsynchronizedValue[0] - 1, made.unsynchronizedValue[0]];
      }
      // Every thread gets some of them, so that they are soon done.
      const share = isLastRound
        ? USIZE_MAX
        : !isLastRound && isAheadOfHeavy
          ? 0 + Math.trunc(sum3 / (workers * runsPerThread))
          : 0 + Math.trunc(made.unsynchronizedValue[2] / (workers * runsPerThread));
      const end = isAheadOfHeavy ? heavy + aheadOfHeavy : yes.length;
      let to: usize = from;
      let costOfRun: usize = 0;
      while (to < end && (to === from || costOfRun < share)) {
        costOfRun += costs.room[yes.room[to]];
        to++;
      }
      made.unsynchronizedValue = [made.unsynchronizedValue[0], to - heavy, made.unsynchronizedValue[2]];
      made.unsynchronizedValue = [
        made.unsynchronizedValue[0],
        made.unsynchronizedValue[1],
        Math.max(made.unsynchronizedValue[2] - costOfRun, 0),
      ];
      return [from, to];
    };
    const activity = GuardedBy.new<Pinned<Activity>, never>(Activity.default());
    const activityHasChanged = Condition.new();
    // Returns the first file in program order that was discarded and is worth rechecking now: its commit was
    // invalid, a commit has resolved the cycle it was discarded for, or all earlier files are done, so its task
    // will be trusted.
    //
    // A file that was discarded at a cycle is rechecked every time that cycle has been committed, because then it
    // gets past it. After an invalid commit or a missed cycle, nothing guarantees that the next commit won't
    // discard the file again. So it gets one early recheck, and then waits until it's the first unchecked file or
    // a worker has no other file (`is_idle`). See also `take_first_unchecked_file`.
    //
    // The round terminates, because a file is rechecked early only if another file became final since its last
    // visit began. That count only grows, and is bounded by the number of files. So it's greater at the start of
    // each early recheck of a file than at the start of the previous visit, whatever that visit was discarded for.
    //
    // Every worker asks before every file. One that has a file of its own (`!is_idle`) only takes a chance, so it
    // doesn't wait for a worker that is looking already: that one takes the file, or the next worker to ask does.
    const isAWorkerLooking: Lasting<boolean[]> = only<boolean>(false);
    const takeFileToRecheck = (isIdle: boolean): usize | null => {
      // `lost` is empty when a round begins.
      if (visitsThrownAway[0] === 0) return null;
      const hasRaised = !Ordered.exchange(isAWorkerLooking, 0, true);
      if (!hasRaised && !isIdle) {
        const old: u64 = Relaxed.add(looksLeftToAnotherWorker, 0, 1n);
        return null;
      }
      const looking: Pinned<Raised> | null = hasRaised ? new Raised(isAWorkerLooking) : null;
      try {
        const asked: Instant = nanoseconds(true);
        const finalNow = finalFiles.lock();
        let finalNowLives = true;
        try {
          const next = finalNow.unsynchronizedValue[1];
          const done = Ordered.load(filesDone, 0);
          const last = program.lastCommit();
          const lost2 = lost.lock();
          const visits2 = visits.lock();
          const lost3: Pinned<GuardedBy<Pinned<Vec<usize>>, Vec<usize>>> = lost2;
          let lost2Lives = true;
          try {
            const visits: Pinned<GuardedBy<Pinned<Records<Visit>>, never>> = visits2;
            let visits2Lives = true;
            try {
              const time = TimeUnderLocks.begin(looksForLostFiles, asked, lost2.unsynchronizedValue.length);
              const all: Lasting<usize[]> = lost2.unsynchronizedValue.all();
              const candidates = pinned(new Vec<[usize, usize]>());
              for (let item = 0; item < all.length; item++) {
                const file = all[item];
                let holds: boolean;
                block: {
                  const visit = visits2.unsynchronizedValue.room[file];
                  if (visit.recheckWhenFirst) {
                    let holds2: boolean = file === next;
                    if (!holds2) {
                      const finalFiles = finalNow.unsynchronizedValue;
                      const isChecked = finalFiles[0];
                      const next = finalFiles[1];
                      const isDeferred = deferredToLastRound.lock();
                      let isDeferredLives = true;
                      let holds: boolean;
                      try {
                        const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([next, file]);
                        const from = ref.value[0];
                        const end = ref.value[1];
                        holds = allFrom(from, end, i => isChecked.room[i] || isDeferred.unsynchronizedValue.room[i]);
                      } finally {
                        if (isDeferredLives) isDeferred.drop();
                      }
                      const isNeeded: boolean = holds;
                      holds2 = isNeeded;
                    }
                    holds = holds2;
                    break block;
                  }
                  if (!visit.canRecheckEarly) {
                    holds = false;
                    break block;
                  }
                  if (visit.waitsForImports) {
                    let holds2: boolean = file === next;
                    if (!holds2) {
                      const finalFiles = finalNow.unsynchronizedValue;
                      const isChecked = finalFiles[0];
                      const next = finalFiles[1];
                      const isDeferred = deferredToLastRound.lock();
                      let holds: boolean;
                      try {
                        const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([next, file]);
                        const from = ref.value[0];
                        const end = ref.value[1];
                        holds = allFrom(from, end, i => isChecked.room[i] || isDeferred.unsynchronizedValue.room[i]);
                      } finally {
                        isDeferred.drop();
                      }
                      const isNeeded: boolean = holds;
                      holds2 = isNeeded;
                    }
                    let holds3: boolean = holds2 && !visit.wasRetriedAsFirst;
                    if (!holds3) {
                      // Nothing is committed any more about what the file imports, and no cycle is left to close there. The cycles that are
                      // left only the importers of the file can reach, and about those a task is trusted once the earlier files of its
                      // import cycle are final. So it need not wait for every earlier file of the program.
                      while (
                        (visit.importsAwaited.length > 0 &&
                        finalNow.unsynchronizedValue[0].room[visit.importsAwaited.room[visit.importsAwaited.length - 1]]
                          ? (() => visit.importsAwaited.pop())()
                          : null) !== null
                      ) {}
                      holds3 =
                        !visit.wasRetriedBehindImports &&
                        visit.importsAwaited.length === 0 &&
                        isFirstInComponent(file, finalNow.unsynchronizedValue);
                    }
                    holds = holds3;
                    break block;
                  }
                  if (visit.undecidedVariances.length !== 0) {
                    if (file !== next) {
                      const finalFiles = finalNow.unsynchronizedValue;
                      const isChecked = finalFiles[0];
                      const finalFilesNext = finalFiles[1];
                      const isDeferred = deferredToLastRound.lock();
                      let holds2: boolean;
                      try {
                        const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([finalFilesNext, file]);
                        const from = ref.value[0];
                        const end = ref.value[1];
                        holds2 = allFrom(from, end, i => isChecked.room[i] || isDeferred.unsynchronizedValue.room[i]);
                      } finally {
                        isDeferred.drop();
                      }
                      const isNeeded: boolean = holds2;
                      if (!isNeeded && !program.areVariancesDecided(visit.undecidedVariances)) {
                        holds = false;
                        break block;
                      }
                    }
                  }
                  const after = visit.commitsCompared;
                  visit.commitsCompared = last;
                  if (program.isCycleResolved(visit.unresolvedCycle.all(), after, last)) visit.unresolvedCycle.length = 0;
                  let holds2: boolean =
                    visit.unresolvedCycle.length === 0 &&
                    visit.filesDone < done &&
                    (isIdle || visit.wasDiscardedAtCycle || !visit.wasRetriedWithoutCycle);
                  if (!holds2) {
                    let holds: boolean = file === next;
                    if (!holds) {
                      const finalFiles = finalNow.unsynchronizedValue;
                      const isChecked = finalFiles[0];
                      const next = finalFiles[1];
                      const isDeferred = deferredToLastRound.lock();
                      let holds2: boolean;
                      try {
                        const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([next, file]);
                        const from = ref.value[0];
                        const end = ref.value[1];
                        holds2 = allFrom(from, end, i => isChecked.room[i] || isDeferred.unsynchronizedValue.room[i]);
                      } finally {
                        isDeferred.drop();
                      }
                      const isNeeded: boolean = holds2;
                      holds = isNeeded;
                    }
                    holds2 = holds && !visit.wasRetriedAsFirst;
                  }
                  let holds3: boolean = holds2;
                  if (!holds3) {
                    while (
                      (visit.importsAwaited.length > 0 &&
                      finalNow.unsynchronizedValue[0].room[visit.importsAwaited.room[visit.importsAwaited.length - 1]]
                        ? (() => visit.importsAwaited.pop())()
                        : null) !== null
                    ) {}
                    holds3 =
                      !visit.wasRetriedBehindImports &&
                      visit.importsAwaited.length === 0 &&
                      isFirstInComponent(file, finalNow.unsynchronizedValue);
                  }
                  holds = holds3;
                }
                const isLongest: boolean = holds;
                if (!isLongest) continue;
                candidates.push([file, item]);
              }
              const candidatesAll: Lasting<[usize, usize][]> = candidates.all();
              let best: [usize, usize] | null = null;
              let top: [usize, usize] | null = null;
              for (const item of candidatesAll) {
                let holds: boolean;
                if (top === null) {
                  holds = true;
                } else {
                  const x = item[0];
                  const topX = top[0];
                  const x2 = item[1];
                  const x3 = top[1];
                  holds = (orderOf(x, topX) || orderOf(x2, x3)) < 0;
                }
                const isLongest: boolean = holds;
                if (isLongest) {
                  best = item;
                  top = item;
                }
              }
              const found: [usize, usize] | null = best;
              if (found === null) return null;
              const file = found[0];
              const at = found[1];
              const visit = visits2.unsynchronizedValue.room[file];
              while (
                (visit.importsAwaited.length > 0 &&
                finalNow.unsynchronizedValue[0].room[visit.importsAwaited.room[visit.importsAwaited.length - 1]]
                  ? (() => visit.importsAwaited.pop())()
                  : null) !== null
              ) {}
              const more =
                !visit.wasRetriedBehindImports &&
                visit.importsAwaited.length === 0 &&
                isFirstInComponent(file, finalNow.unsynchronizedValue);
              visits2.unsynchronizedValue.room[file].wasRetriedBehindImports ||= more;
              let holds: boolean = file === next;
              if (!holds) {
                const finalFiles = finalNow.unsynchronizedValue;
                const isChecked = finalFiles[0];
                const next = finalFiles[1];
                const isDeferred = deferredToLastRound.lock();
                let holds2: boolean;
                try {
                  const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([next, file]);
                  const from = ref.value[0];
                  const end = ref.value[1];
                  holds2 = allFrom(from, end, i => isChecked.room[i] || isDeferred.unsynchronizedValue.room[i]);
                } finally {
                  isDeferred.drop();
                }
                const isLongest: boolean = holds2;
                holds = isLongest;
              }
              visits2.unsynchronizedValue.room[file].wasRetriedAsFirst ||= holds;
              visits2.unsynchronizedValue.room[file].wasRetriedWithoutCycle ||= !visits2.unsynchronizedValue.room[file].wasDiscardedAtCycle;
              visits2.unsynchronizedValue.room[file].rechecks++;
              lost2.unsynchronizedValue.swapRemoveNumber(at);
              lost2Lives = false;
              visits2Lives = false;
              finalNowLives = false;
              const gone: [
                Pinned<GuardedBy<Pinned<Vec<usize>>, Vec<usize>>>,
                Pinned<GuardedBy<Pinned<Records<Visit>>, never>>,
                Pinned<GuardedBy2<[Pinned<Vec<boolean>>, usize]>>,
              ] = [lost2, visits2, finalNow];
              gone[0].drop();
              gone[1].drop();
              gone[2].drop();
              let kept: Pinned<GuardedBy<Pinned<Activity>, never>> | null = null;
              let holds2: boolean;
              try {
                let holds: boolean = candidates.length > 1;
                if (holds) {
                  const made = activity.lock();
                  kept = made;
                  holds = made.unsynchronizedValue.waiting !== 0;
                }
                holds2 = holds;
              } finally {
                if (kept !== null) kept.drop();
              }
              if (holds2) activityHasChanged.notifyOne();
              return file;
            } finally {
              if (visits2Lives) visits.drop();
            }
          } finally {
            if (lost2Lives) lost3.drop();
          }
        } finally {
          if (finalNowLives) finalNow.drop();
        }
        unreachable();
      } finally {
        if (looking !== null) looking.drop();
      }
      unreachable();
    };
    // The trees are freed when the last pass ends. Once a thread finds no file to take, letting them go first only
    // takes time: the task of a long file would end with those of all the files that were committed while it ran.
    const keepsTrees: Lasting<boolean[]> = only<boolean>(false);
    const keepTheTreesThatAreLeft = (): void => {
      if (fileWork !== null && !isLastRound && fileWork.isLastPass()) {
        if (!Relaxed.exchange(keepsTrees, 0, true)) {
          filesLetNoMoreTreesGo(program.files);
          return;
        }
      }
    };
    // Each thread's last task leaves its memory here for that thread's next task. The memory comes from the
    // thread's arena, so no other thread reuses it.
    // Runs one task, which begins with the file `first` and continues with what `next` returns. Returns the file
    // that the thread's next task begins with.
    const runTask = (first: usize, next: () => usize | null, left: Ref<Pinned<Spare> | null>): usize | null => {
      const spare = left.value;
      left.value = null as Pinned<Spare> | null;
      const taskBegan: u64 = sinceRoundBegan();
      const bytesOfFirst = program.files.modules.room[toCheck22.room[first]].module.module.facts.sourceLen;
      const checker = newChecker(expected, spare);
      // A task's index is the index of its first file, which is unique within the round.
      const made = visits.lock();
      let round2: usize;
      try {
        const rechecks = made.unsynchronizedValue.room[first].rechecks;
        if (rechecks !== 0 && !isLastRound) {
          round2 = FIRST_RECHECK_ROUND + rechecks;
        } else {
          round2 = round;
        }
      } finally {
        made.drop();
      }
      const round22: usize = round2;
      const reading = pinned(ReadingTask.begin());
      let readingLives = true;
      try {
        beginTask(checker, (firstRound + (round22 >>> 0)) >>> 0, first >>> 0);
        seeCommits(checker, isLastRound);
        const treesToFree = pinned(new Vec<u32>());
        let spent: usize = 0;
        let index: usize = first;
        let upcoming: usize | null;
        for (;;) {
          const file = toCheck22.room[index];
          {
            using made = visits.lock();
            const at = index;
            const visit = made.unsynchronizedValue.room[at];
            visit.commitsCompared = program.lastCommit();
            const done = Ordered.load(filesDone, 0);
            visit.filesDone = done;
          }
          const finalFiles2 = finalFiles.lock();
          try {
            const [isChecked, next] = finalFiles2.unsynchronizedValue;
            const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([next, index]);
            const from = ref.value[0];
            const end = ref.value[1];
            setFirstInOrder(
              checker,
              allFrom(from, end, i => isChecked.room[i]),
              isFirstInComponent(index, finalFiles2.unsynchronizedValue),
            );
            const index2 = index as usize;
            const finalFiles = finalFiles2.unsynchronizedValue as [Pinned<Vec<boolean>>, usize];
            const finalFilesIsChecked = finalFiles[0];
            const finalFilesNext = finalFiles[1];
            const isDeferred = deferredToLastRound.lock();
            let holds: boolean;
            try {
              const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([finalFilesNext, index2]);
              const refFrom = ref.value[0];
              const end = ref.value[1];
              holds = allFrom(refFrom, end, i => finalFilesIsChecked.room[i] || isDeferred.unsynchronizedValue.room[i]);
            } finally {
              isDeferred.drop();
            }
            const isNeeded: boolean = holds;
            setFirstInRound(checker, isNeeded);
          } finally {
            finalFiles2.drop();
          }
          if (fileWork !== null) setRequested(checker, fileWork.requested(file));
          recordCyclesEntered(checker, noteCyclesEntered !== null);
          let fileWork2: [Pinned<FileWork>, (a: Checker, b: FileId, c: PartsOfVisit) => void] | null;
          if (fileWork !== null) {
            const f = (work: Pinned<FileWork>): [Pinned<FileWork>, (a: Checker, b: FileId, c: PartsOfVisit) => void] | null => {
              const afterFile: ((a: Checker, b: FileId, c: PartsOfVisit) => void) | null = work.afterFile;
              if (afterFile === null) return null;
              return [work, afterFile];
            };
            fileWork2 = f(fileWork);
          } else {
            fileWork2 = null;
          }
          const questions: [Pinned<FileWork>, (a: Checker, b: FileId, c: PartsOfVisit) => void] | null = fileWork2;
          const partsRun: Lasting<usize[]> = only<usize>(0);
          const hasPartGivenUp: Lasting<boolean[]> = only<boolean>(false);
          const partHasUnsharedVariances: Lasting<boolean[]> = only<boolean>(false);
          const runParts = (count: usize, ask: (a: Checker, b: usize) => void, meanwhile: () => void): boolean => {
            if (fileWork === null) return false;
            const wasDiscarded: Lasting<boolean[]> = only<boolean>(false);
            const finalFiles2 = finalFiles.lock();
            let x: [boolean, boolean, boolean];
            try {
              const [isChecked, next] = finalFiles2.unsynchronizedValue;
              const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([next, index]);
              const refFrom = ref.value[0];
              const end = ref.value[1];
              const refFromAllFrom = allFrom(refFrom, end, i => isChecked.room[i]);
              const isFirst = isFirstInComponent(index, finalFiles2.unsynchronizedValue);
              const index2 = index as usize;
              const finalFiles = finalFiles2.unsynchronizedValue as [Pinned<Vec<boolean>>, usize];
              // Whether every file from `next` up to `index` is final or left to the last round.
              const finalFilesIsChecked = finalFiles[0];
              const finalFilesNext = finalFiles[1];
              const isDeferred = deferredToLastRound.lock();
              let holds: boolean;
              try {
                const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([finalFilesNext, index2]);
                const refFrom = ref.value[0];
                const end = ref.value[1];
                holds = allFrom(refFrom, end, i => finalFilesIsChecked.room[i] || isDeferred.unsynchronizedValue.room[i]);
              } finally {
                isDeferred.drop();
              }
              x = [refFromAllFrom, isFirst, holds];
            } finally {
              finalFiles2.drop();
            }
            const order: [boolean, boolean, boolean] = x;
            let was: usize = partsRun[0];
            let isDone = false;
            while (!isDone) {
              const old = Relaxed.compareExchange(partsRun, 0, was, was + count);
              isDone = old === was;
              was = old;
            }
            const firstPart = was;
            const askPart = (part: usize): void => {
              const checker = newChecker(expected, null);
              const reading = pinned(ReadingTask.begin());
              let reading2Lives = true;
              try {
                // No other task of the round has that number: the index of each is that of a file.
                const number = (firstPart + part + 1) * toCheck22.length + first;
                beginTask(checker, (firstRound + (round22 >>> 0)) >>> 0, number >>> 0);
                seeCommits(checker, isLastRound);
                setFirstInOrder(checker, order[0], order[1]);
                setFirstInRound(checker, order[2]);
                setRequested(checker, fileWork.requestedWhileAsked(program.files, file));
                beginQuestions(checker, file);
                leaveDepthLimitUnreported(checker, isLastRound);
                allowRefusedInstantiationsOfNextFile(checker);
                for (;;) {
                  ask(checker, part);
                  if (!isLastRound || computeRefusedInstantiations(checker) !== RefusedInstantiations.Computed) break;
                }
                leaveDepthLimitUnreported(checker, false);
                if (hasUnsharedVariances(checker)) partHasUnsharedVariances[0] = true;
                if (commitWasDiscarded(checker)) {
                  wasDiscarded[0] = true;
                  if (!commitCanRecheckEarly(checker)) hasPartGivenUp[0] = true;
                }
                const given = check_DeepestStack(checker);
                let was: usize = deepestStack[0];
                let isDone = false;
                while (!isDone) {
                  const old = Relaxed.compareExchange(deepestStack, 0, was, Math.max(was, given));
                  isDone = old === was;
                  was = old;
                }
                const given2 = usizeOf(checker.work);
                let queriesWas: usize = queries[0];
                let isDone2 = false;
                while (!isDone2) {
                  const old = Relaxed.compareExchange(queries, 0, queriesWas, queriesWas + given2);
                  isDone2 = old === queriesWas;
                  queriesWas = old;
                }
                endTaskAfterCommits(checker);
                reading2Lives = false;
                reading.drop();
                return;
              } finally {
                if (reading2Lives) reading.drop();
              }
            };
            if (isLastRound) {
              for (let item = 0; item < count; item++) {
                askPart(item);
              }
              meanwhile();
            } else {
              host.parallelWhile(count, askPart, meanwhile);
            }
            return !wasDiscarded[0];
          };
          const partsOfVisit: PartsOfVisit = new PartsOfVisit();
          const passesOverDepthLimit = fileWork !== null && isLastRound;
          leaveDepthLimitUnreported(checker, passesOverDepthLimit);
          allowRefusedInstantiationsOfNextFile(checker);
          const step: true | null = null as true | null;
          const began: u64 | null = step !== null ? 0n : null;
          const checkBegan: Instant | null = timesFiles ? nanoseconds(true) : null;
          let checked: Pinned<Checked> = checkFile(checker, file);
          if (checkBegan !== null) {
            const took: Duration = saturatingSubU64(nanoseconds(true), checkBegan);
            using made = timesOfFiles.lock();
            made.unsynchronizedValue.push([file, took]);
          }
          if (passesOverDepthLimit && questions === null) {
            outer2: for (;;) {
              switch (computeRefusedInstantiations(checker)) {
                case RefusedInstantiations.None:
                  break outer2;
                case RefusedInstantiations.Computed:
                  break;
                default:
                  leaveDepthLimitUnreported(checker, false);
                  break;
              }
              checked = checkFile(checker, file);
              if (!checker.leavesDepthLimitUnreported) break;
            }
            leaveDepthLimitUnreported(checker, false);
          }
          let kept: Pinned<GuardedBy<Pinned<Records<Visit>>, never>> | null = null;
          let holds: boolean;
          try {
            let requestHolds: boolean = request.planOptions.discardsFirstVisits && !isLastRound;
            if (requestHolds) {
              const made = visits.lock();
              kept = made;
              requestHolds = made.unsynchronizedValue.room[index].rechecks === 0;
            }
            holds = requestHolds;
          } finally {
            if (kept !== null) kept.drop();
          }
          if (holds) discardUntilRecheck(checker);
          const afterFile = request.afterFile;
          if (afterFile !== null && expected === wanted && !commitWasDiscarded(checker)) afterFile(checker, file);
          // The flag stays up for `FileWork::after_file`, which asks whether this visit ran out of stack. What
          // that raises itself doesn't count.
          const incomplete: FileId | null = ranOutOfStack(checker) ? file : null;
          // The types of a file are computed by what is asked about it. So the last round asks too, in order and in its one
          // task: a file finds what the questions about the files before it have entered, as it does on one thread.
          if (questions !== null) {
            const work = questions[0];
            const afterFile = questions[1];
            if (!commitWasDiscarded(checker)) {
              const step: true | null = null as true | null;
              for (;;) {
                setRequested(checker, work.requestedWhileAsked(program.files, file));
                afterFile(checker, file, partsOfVisit);
                // No ordinary visit at the end: it would store results cut off at the limit, for the next file to find.
                if (!passesOverDepthLimit || computeRefusedInstantiations(checker) !== RefusedInstantiations.Computed) break;
                setRequested(checker, work.requested(file));
                checked = checkFile(checker, file);
              }
              leaveDepthLimitUnreported(checker, false);
            }
          }
          const needsStackOfLastRound = takeNeedsStackOfLastRound(checker);
          if (takeRanOutOfStack(checker) || needsStackOfLastRound) hasRunOutOfStack[0] = true;
          const progress = request.progress;
          if (progress !== null) {
            let was: usize = progress.checkedAt[0];
            let isDone = false;
            while (!isDone) {
              const old = Relaxed.compareExchange(progress.checkedAt, 0, was, was + 1);
              isDone = old === was;
              was = old;
            }
            const bytes = program.files.modules.room[toCheck22.room[index]].module.module.facts.sourceLen;
            let progressWas: usize = progress.bytesCheckedAt[0];
            let isDone2 = false;
            while (!isDone2) {
              const old = Relaxed.compareExchange(progress.bytesCheckedAt, 0, progressWas, progressWas + bytes);
              isDone2 = old === progressWas;
              progressWas = old;
            }
          }
          spent += costs.room[index];
          const upcoming2: usize | null = next();
          // A task caches what it evaluated about other files, and a file's own check must not hit what a later
          // file's check evaluated. So a task only moves forward in program order.
          const isLast = upcoming2 === null || upcoming2 < index || spent >= taskCost2;
          const step2: true | null = null as true | null;
          const isKept = commitAfterFile(checker, isLast);
          if (step2 !== null && began !== null && !isKept) {
          }
          if (!isKept) {
            const progress = request.progress;
            if (progress !== null) {
              let was: usize = progress.checkedAt[0];
              let isDone = false;
              while (!isDone) {
                const old = Relaxed.compareExchange(progress.checkedAt, 0, was, was - 1);
                isDone = old === was;
                was = old;
              }
              const bytes = program.files.modules.room[toCheck22.room[index]].module.module.facts.sourceLen;
              let progressWas: usize = progress.bytesCheckedAt[0];
              let isDone2 = false;
              while (!isDone2) {
                const old = Relaxed.compareExchange(progress.bytesCheckedAt, 0, progressWas, progressWas - bytes);
                isDone2 = old === progressWas;
                progressWas = old;
              }
            }
            // A limit that a part has reached is one of the visit: the file waits for the last round.
            const hasPartGivenUp2 = hasPartGivenUp[0];
            const canRecheckEarly = commitCanRecheckEarly(checker) && !hasPartGivenUp2;
            const recheckWhenFirst = !canRecheckEarly && (hasUnsharedVariances(checker) || partHasUnsharedVariances[0]);
            let seen: Pinned<Vec<usize>>;
            if (canRecheckEarly) {
              const index2 = index as usize;
              // The files that `to_check[index]` leads to, and that file itself.
              makeOnce(allImports, 0, (): [Pinned<Vec<u32>>, Pinned<Vec<u32>>] | null => listAllImports());
              catchUp();
              const [starts, imported] = allImports[0]!;
              const isSeen = pinned(vecOf<boolean>(filled<boolean>(toCheck22.length, false)));
              const seen2 = pinned(vecOf<usize>([index2]));
              let followed: usize = 0;
              for (;;) {
                const at = followed;
                if (!(at < seen2.length)) break;
                const importer = seen2.room[at];
                followed++;
                const fromStart = starts.room[importer];
                const to = starts.room[importer + 1];
                for (let i = fromStart; i < to; i++) {
                  const it = imported.room[i];
                  const old = isSeen.room[it];
                  isSeen.room[it] = true;
                  if (old) continue;
                  seen2.push(it);
                }
              }
              seen = seen2;
            } else {
              seen = new Vec<usize>();
            }
            const seen2: Pinned<Vec<usize>> = seen;
            const finalFiles2 = finalFiles.lock();
            let finalFiles4Lives = true;
            let importsAwaited: Pinned<Vec<usize>>;
            try {
              seen2.retain((given: usize): boolean => {
                if (finalFiles2.unsynchronizedValue[0].room[given]) return false;
                const at = toCheck22.room[given];
                const at2 = toCheck22.room[index];
                return (
                  (at < program.files.components.ofFile.length ? program.files.components.ofFile[at] : null) !==
                  (at2 < program.files.components.ofFile.length ? program.files.components.ofFile[at2] : null)
                );
              });
              importsAwaited = seen2;
            } finally {
              if (finalFiles4Lives) finalFiles2.drop();
            }
            {
              using made = visits.lock();
              const at = index;
              const visit = made.unsynchronizedValue.room[at];
              visit.canRecheckEarly = canRecheckEarly as boolean;
              visit.recheckWhenFirst = recheckWhenFirst;
              visit.waitsForImports = waitsForImports(checker);
              visit.unresolvedCycle.become(takeUnresolvedCycle(checker));
              visit.undecidedVariances.become(takeUndecidedVariances(checker));
              visit.wasDiscardedAtCycle = visit.unresolvedCycle.length !== 0;
              visit.importsAwaited.become(importsAwaited);
            }
            if (!canRecheckEarly && !recheckWhenFirst) {
              using made = deferredToLastRound.lock();
              const at = index;
              made.unsynchronizedValue.room[at] = true;
            }
            {
              using made = lost.lock();
              made.unsynchronizedValue.push(index);
            }
            let was: usize = visitsThrownAway[0];
            let isDone = false;
            while (!isDone) {
              const old = Relaxed.compareExchange(visitsThrownAway, 0, was, was + 1);
              isDone = old === was;
              was = old;
            }
            const isBusy = upcoming2 !== null;
            {
              // Call after a commit or a discard. `is_busy`: the caller already has its next file. Otherwise it immediately
              // looks for a file to recheck itself.
              using activity2 = activity.lock();
              activity2.unsynchronizedValue.changes = wrapU64(activity2.unsynchronizedValue.changes + 1n);
              if (isBusy && activity2.unsynchronizedValue.waiting !== 0) activityHasChanged.notifyOne();
            }
            upcoming = upcoming2;
            break;
          }
          {
            using made = finalFiles.lock();
            const isChecked = made.unsynchronizedValue[0];
            isChecked.room[index] = true;
            for (;;) {
              const at = made.unsynchronizedValue[1];
              if (!(at < isChecked.length && isChecked.room[at] === true)) break;
              made.unsynchronizedValue = [made.unsynchronizedValue[0], made.unsynchronizedValue[1] + 1];
            }
          }
          let was: usize = filesDone[0];
          let isDone = false;
          while (!isDone) {
            const old = Relaxed.compareExchange(filesDone, 0, was, was + 1);
            isDone = old === was;
            was = old;
          }
          const done = was + 1;
          if (noteCyclesEntered !== null) noteCyclesEntered(file, pinned(takeCyclesEntered(checker)));
          if (fileWork !== null) {
            fileWork.afterCommit(file);
            if (done === toCheck22.length) keepTheTreesThatAreLeft();
            if (fileWork.freesTree(file) && !isLastRound && !keepsTrees[0]) filesNoteCommit(program.files, file);
          }
          giveBackFreeMemory(Math.max(toCheck22.length - done, 0));
          if (program.files.modules.room[file].module.module.isLeaf && (fileWork === null || fileWork.freesTree(file)))
            treesToFree.push(file);
          else if (fileWork === null) fileInForgetNodeTables(program.files.modules.room[file].module.trees.hir);
          const all: Lasting<u32[]> = incomplete !== null ? [incomplete] : [];
          accept(new Outcome(vecOf<[u32, Pinned<Checked>]>([[file, checked]]), vecOf<u32>(all)));
          const isBusy = upcoming2 !== null;
          {
            using activity2 = activity.lock();
            activity2.unsynchronizedValue.changes = wrapU64(activity2.unsynchronizedValue.changes + 1n);
            if (isBusy && (activity2.unsynchronizedValue.waiting as usize) !== 0) activityHasChanged.notifyOne();
          }
          if (upcoming2 !== null && !isLast) {
            index = upcoming2 as usize;
          } else {
            upcoming = upcoming2;
            break;
          }
        }
        const upcoming2: usize | null = upcoming;
        const given = check_DeepestStack(checker);
        let was: usize = deepestStack[0];
        let isDone = false;
        while (!isDone) {
          const old = Relaxed.compareExchange(deepestStack, 0, was, Math.max(was, given));
          isDone = old === was;
          was = old;
        }
        const given2 = usizeOf(checker.work);
        let queriesWas: usize = queries[0];
        let isDone2 = false;
        while (!isDone2) {
          const old = Relaxed.compareExchange(queries, 0, queriesWas, queriesWas + given2);
          isDone2 = old === queriesWas;
          queriesWas = old;
        }
        let tasksRunWas: usize = tasksRun[0];
        let isDone3 = false;
        while (!isDone3) {
          const old = Relaxed.compareExchange(tasksRun, 0, tasksRunWas, tasksRunWas + 1);
          isDone3 = old === tasksRunWas;
          tasksRunWas = old;
        }
        const given3 = commitMostLoggedBetweenIdleMoments(checker);
        let was2: usize = mostLoggedBetweenIdleMoments[0];
        let isDone4 = false;
        while (!isDone4) {
          const old = Relaxed.compareExchange(mostLoggedBetweenIdleMoments, 0, was2, Math.max(was2, given3));
          isDone4 = old === was2;
          was2 = old;
        }
        endTaskAfterCommits(checker);
        // The checker borrows the files' HIR, so it must be gone before their trees are freed.
        left.value = intoSpare(checker);
        for (const file of treesToFree.all()) {
          // What is kept has a reader beyond this task, or is freed with all the others when the last pass ends.
          if (filesIsTreeKept(program.files, file)) continue;
          program.files.freeTree(file);
        }
        let kept: Pinned<GuardedBy2<[u64, u64, usize, usize]>> | null = null;
        let holds: boolean;
        try {
          let holds2: boolean = logsRound;
          if (holds2) {
            const x: u64 = wrapU64(sinceRoundBegan() - taskBegan);
            const made = longestTask.lock();
            kept = made;
            holds2 = x > made.unsynchronizedValue[0];
          }
          holds = holds2;
        } finally {
          if (kept !== null) kept.drop();
        }
        const isLongest: boolean = holds;
        let treesGone: usize;
        if (isLongest) {
          let count = 0;
          for (const file of files) {
            if (!filesIsTreeGone(program.files, toCheck22.room[file])) continue;
            count++;
          }
          treesGone = count;
        } else {
          treesGone = 0;
        }
        const treesGone2: usize = treesGone;
        readingLives = false;
        reading.drop();
        if (logsRound) {
          const took: u64 = wrapU64(sinceRoundBegan() - taskBegan);
          const old: u64 = Relaxed.add(busy, 0, took);
          let was: usize = tasksOfRound[0];
          let isDone = false;
          while (!isDone) {
            const old = Relaxed.compareExchange(tasksOfRound, 0, was, was + 1);
            isDone = old === was;
            was = old;
          }
          using longest = longestTask.lock();
          if (isLongest && took > longest.unsynchronizedValue[0]) longest.unsynchronizedValue = [took, taskBegan, bytesOfFirst, treesGone2];
        }
        return upcoming2;
      } finally {
        if (readingLives) reading.drop();
      }
    };
    const firstFilesWorker: Lasting<usize[]> = only<usize>(USIZE_MAX);
    const workersStarted: Lasting<usize[]> = only<usize>(0);
    // For each worker, the part of its run that it hasn't started. A worker can spend a long time on one file, or
    // wait in the middle of it for another thread's result. So a worker that finds the queue empty takes the second
    // half of the longest of these.
    const runs = GuardedBy.new<Pinned<Vec<[usize, usize]>>, never>(new Vec<[usize, usize]>());
    const stealRun = (thief: usize): usize | null => {
      const runs2 = runs.lock();
      let runs2Lives = true;
      try {
        const end = runs2.unsynchronizedValue.length;
        let best: usize | null = null;
        let top: usize | null = null;
        for (let item = 0; item < end; item++) {
          const range = runs2.unsynchronizedValue.room[item];
          const key = Math.max(range[1] - range[0], 0);
          if (top === null || orderOf(key, top) >= 0) {
            best = item;
            top = key;
          }
        }
        const victim: usize | null = best;
        if (victim === null) return null;
        const from = runs2.unsynchronizedValue.room[victim][0];
        const to = runs2.unsynchronizedValue.room[victim][1];
        if (from === to) return null;
        const middle = from + (0 + Math.trunc((to - from) / 2));
        runs2.unsynchronizedValue.room[victim] = [from, middle];
        runs2.unsynchronizedValue.room[thief] = [middle + 1, to];
        return middle;
      } finally {
        if (runs2Lives) runs2.drop();
      }
    };
    const hasFileToRecheck = (): boolean => {
      const lost2 = lost.lock();
      const visits2 = visits.lock();
      using lost3: Pinned<GuardedBy<Pinned<Vec<usize>>, Vec<usize>>> = lost2;
      const visits3: Pinned<GuardedBy<Pinned<Records<Visit>>, never>> = visits2;
      let visits2Lives = true;
      try {
        let left: Lasting<usize[]> = lost2.unsynchronizedValue.all();
        let holds: boolean = false;
        for (;;) {
          const left2: Lasting<usize[]> = left;
          if (!(left2.length > 0)) break;
          left = subarray(left2, 1);
          const visit = visits2.unsynchronizedValue.room[left2[0]];
          if (visit.canRecheckEarly || visit.recheckWhenFirst) {
            holds = true;
            break;
          }
        }
        return holds;
      } finally {
        if (visits2Lives) visits3.drop();
      }
    };
    // Call while no worker is active. Returns the first unchecked file if it was discarded, however often it was
    // rechecked before. Its task is trusted about cycles, and no other task is running that could commit and
    // discard it. This keeps the round from ending, and leaving the rest to one thread, because of what other tasks
    // did to that file.
    const takeFirstUncheckedFile = (): usize | null => {
      const made = finalFiles.lock();
      let x: usize;
      try {
        x = made.unsynchronizedValue[1];
      } finally {
        made.drop();
      }
      const next: usize = x;
      const lost2 = lost.lock();
      const visits2 = visits.lock();
      using lost3: Pinned<GuardedBy<Pinned<Vec<usize>>, Vec<usize>>> = lost2;
      using visits3: Pinned<GuardedBy<Pinned<Records<Visit>>, never>> = visits2;
      const all: Lasting<usize[]> = lost2.unsynchronizedValue.all();
      const at: usize | null = positionFrom(0, all.length, i => all[i] === next);
      if (at === null) return null;
      if (!visits2.unsynchronizedValue.room[next].canRecheckEarly) return null;
      visits2.unsynchronizedValue.room[next].rechecks++;
      lost2.unsynchronizedValue.swapRemoveNumber(at);
      return next;
    };
    const work = (): void => {
      // Returns a closure that runs one task per call on the current thread. The closure returns false once this
      // thread has nothing left to do in this round.
      //
      // A worker that finds no file waits as long as a discarded file can still be rechecked in this round and
      // another worker is active, because that worker's next commit can make the file recheckable. A worker that
      // commits or discards a file and already has its next file wakes one waiting worker. So does a worker that
      // takes a file to recheck and leaves another one behind.
      //
      // Every wait ends, because every active worker eventually finds no file. The last one to do so takes the first
      // unchecked file if that was discarded, and otherwise wakes all the others. A worker that wakes up to no change
      // and no active worker returns. A waiting worker holds no lock and no file.
      //
      // `is_called_again`: the caller calls the closure again right away whenever it returns true. Then the worker
      // stays active in between, because it still has files of its own to check. Otherwise no worker may wait for it
      // in the meantime.
      let was: usize = workersStarted[0];
      let isDone = false;
      while (!isDone) {
        const old = Relaxed.compareExchange(workersStarted, 0, was, was + 1);
        isDone = old === was;
        was = old;
      }
      const id = was;
      {
        using runs2 = runs.lock();
        const workers = Math.max(runs2.unsynchronizedValue.length, id + 1);
        runs2.unsynchronizedValue.resize(workers, [0, 0]);
      }
      let first: usize | null = null as usize | null;
      let isActive: boolean = false as boolean;
      let left: Pinned<Spare> | null = null as Pinned<Spare> | null;
      const runATask = (): boolean => {
        const next = (): usize | null => {
          const file: usize | null = takeFileToRecheck(false);
          if (file !== null) return file;
          {
            using made = runs.lock();
            const range = made.unsynchronizedValue.room[id];
            let x: usize | null;
            if (range[0] < range[1]) {
              made.unsynchronizedValue.room[id] = [range[0] + 1, range[1]];
              x = range[0];
            } else {
              x = null;
            }
            const x2: usize | null = x;
            if (x2 !== null) {
              return yes.room[x2 as usize];
            }
          }
          // The first worker that sees a discarded file moves to the first unchecked files, and stays there.
          const made = lost.lock();
          let holds: boolean;
          try {
            holds = made.unsynchronizedValue.length !== 0;
          } finally {
            made.drop();
          }
          const isNeeded: boolean = holds;
          const isMine =
            isNeeded &&
            holdsFor(
              Relaxed.compareExchange(firstFilesWorker, 0, USIZE_MAX, id),
              old => !((old === USIZE_MAX ? old : new ThrownUsize(old)) instanceof ThrownUsize),
            );
          let run: [usize, usize] = takeRun(isMine || firstFilesWorker[0] === id);
          const range = run;
          let x: usize | null;
          if (range[0] < range[1]) {
            run = [range[0] + 1, range[1]];
            x = range[0];
          } else {
            x = null;
          }
          const at: usize | null = x;
          const next2: [usize, usize] = run;
          {
            using made = runs.lock();
            made.unsynchronizedValue.room[id] = next2;
          }
          const stealRun2: usize | null = at ?? stealRun(id);
          const file2: usize | null = stealRun2 !== null ? yes.room[stealRun2] : null;
          return file2 ?? takeFileToRecheck(true);
        };
        const activity2 = activity.lock();
        let x: u64;
        try {
          const old = isActive;
          isActive = true as boolean;
          if (!old) activity2.unsynchronizedValue.active++;
          x = activity2.unsynchronizedValue.changes;
        } finally {
          activity2.drop();
        }
        const seen: u64 = x;
        const old = first;
        first = null as usize | null;
        const file: usize | null = old !== null ? old : next();
        let x2: usize | null;
        if (file !== null) {
          const ref = new Ref<Pinned<Spare> | null>(left);
          const result = runTask(file, next, ref);
          left = ref.value;
          x2 = result;
        } else {
          x2 = null;
        }
        first = x2;
        if (file !== null) return true;
        using activity3 = activity.lock();
        activity3.unsynchronizedValue.active--;
        isActive = false as boolean;
        if (file !== null) return true;
        if (logsRound) {
          const given: u64 = sinceRoundBegan();
          let was: u64 = firstIdle[0];
          let isDone = false;
          while (!isDone) {
            const old: u64 = Relaxed.compareExchange(firstIdle, 0, was, minU64(was, given));
            isDone = old === was;
            was = old;
          }
        }
        keepTheTreesThatAreLeft();
        if (activity3.unsynchronizedValue.active === 0) {
          first = takeFirstUncheckedFile();
          if (first !== null) {
            isActive = true as boolean;
            activity3.unsynchronizedValue.active += bitOf(isActive);
            return true;
          }
          activityHasChanged.notifyAll();
        }
        while (
          activity3.unsynchronizedValue.changes === seen &&
          (activity3.unsynchronizedValue.active as usize) !== 0 &&
          hasFileToRecheck()
        ) {
          activity3.unsynchronizedValue.waiting++;
          activityHasChanged.waitGuarded(activity3);
          activity3.unsynchronizedValue.waiting--;
        }
        return activity3.unsynchronizedValue.changes !== seen;
      };
      while (runATask()) {
        askIdleThreadsToJoin();
      }
    };
    if (host.helpersNow() !== null && workers > 1) {
      let was: usize = workersStarted[0];
      let isDone = false;
      while (!isDone) {
        const old = Relaxed.compareExchange(workersStarted, 0, was, was + 1);
        isDone = old === was;
        was = old;
      }
      const id = was;
      {
        using runs2 = runs.lock();
        const workers = Math.max(runs2.unsynchronizedValue.length, id + 1);
        runs2.unsynchronizedValue.resize(workers, [0, 0]);
      }
      let first: usize | null = null as usize | null;
      let isActive: boolean = false as boolean;
      let left: Pinned<Spare> | null = null as Pinned<Spare> | null;
      runWithCurrentHelpers(
        host,
        0,
        (): boolean => {
          const next = (): usize | null => {
            const file: usize | null = takeFileToRecheck(false);
            if (file !== null) return file;
            {
              using made = runs.lock();
              const range = made.unsynchronizedValue.room[id];
              let x: usize | null;
              if (range[0] < range[1]) {
                made.unsynchronizedValue.room[id] = [range[0] + 1, range[1]];
                x = range[0];
              } else {
                x = null;
              }
              const x2: usize | null = x;
              if (x2 !== null) {
                return yes.room[x2 as usize];
              }
            }
            const made = lost.lock();
            let holds: boolean;
            try {
              holds = made.unsynchronizedValue.length !== 0;
            } finally {
              made.drop();
            }
            const isNeeded: boolean = holds;
            const isMine =
              isNeeded &&
              holdsFor(
                Relaxed.compareExchange(firstFilesWorker, 0, USIZE_MAX, id),
                old => !((old === USIZE_MAX ? old : new ThrownUsize(old)) instanceof ThrownUsize),
              );
            let run: [usize, usize] = takeRun(isMine || firstFilesWorker[0] === id);
            const range = run;
            let x: usize | null;
            if (range[0] < range[1]) {
              run = [range[0] + 1, range[1]];
              x = range[0];
            } else {
              x = null;
            }
            const at: usize | null = x;
            const next2: [usize, usize] = run;
            {
              using made = runs.lock();
              made.unsynchronizedValue.room[id] = next2;
            }
            const stealRun2: usize | null = at ?? stealRun(id);
            const file2: usize | null = stealRun2 !== null ? yes.room[stealRun2] : null;
            return file2 ?? takeFileToRecheck(true);
          };
          const activity2 = activity.lock();
          let x: u64;
          try {
            const old = isActive;
            isActive = true as boolean;
            if (!old) activity2.unsynchronizedValue.active++;
            x = activity2.unsynchronizedValue.changes;
          } finally {
            activity2.drop();
          }
          const seen: u64 = x;
          // A task requests its next file before it commits the last one, and that commit can make a discarded
          // file the next.
          const old = first;
          first = null as usize | null;
          const file: usize | null = old !== null ? old : next();
          let x2: usize | null;
          if (file !== null) {
            const ref = new Ref<Pinned<Spare> | null>(left);
            const result = runTask(file, next, ref);
            left = ref.value;
            x2 = result;
          } else {
            x2 = null;
          }
          const at: usize | null = x2;
          first = at as usize | null;
          using activity3 = activity.lock();
          activity3.unsynchronizedValue.active--;
          isActive = false as boolean;
          if (file !== null) return true;
          if (logsRound) {
            const given: u64 = sinceRoundBegan();
            let was: u64 = firstIdle[0];
            let isDone = false;
            while (!isDone) {
              const old: u64 = Relaxed.compareExchange(firstIdle, 0, was, minU64(was, given));
              isDone = old === was;
              was = old;
            }
          }
          keepTheTreesThatAreLeft();
          if ((activity3.unsynchronizedValue.active as usize) === 0) {
            first = takeFirstUncheckedFile();
            if (first !== null) {
              isActive = false as boolean;
              activity3.unsynchronizedValue.active += bitOf(isActive);
              return true;
            }
            activityHasChanged.notifyAll();
          }
          while (
            activity3.unsynchronizedValue.changes === seen &&
            (activity3.unsynchronizedValue.active as usize) !== 0 &&
            hasFileToRecheck()
          ) {
            activity3.unsynchronizedValue.waiting++;
            activityHasChanged.waitGuarded(activity3);
            activity3.unsynchronizedValue.waiting--;
          }
          return activity3.unsynchronizedValue.changes !== seen;
        },
        work,
      );
    } else if (isLastRound && hasRunOutOfStack[0]) {
      runWithStackOfLastRound(host, work);
    } else {
      host.parallel(workers, (given: usize): void => {
        work();
      });
    }
    if (logsRound) {
      const wall: u64 = maxU64(sinceRoundBegan(), 1n);
      const made = longestTask.lock();
      let x: [u64, u64, usize, usize];
      try {
        x = made.unsynchronizedValue;
      } finally {
        made.drop();
      }
      const x2: [u64, u64, usize, usize] = x;
      const took: u64 = x2[0];
      const began: u64 = x2[1];
      const bytes = x2[2];
      const treesGoneBeforeLongestTaskEnded = x2[3];
      const x3 = isLastRound ? "one thread, in order" : "all threads";
      const filesX = files.length;
      const x4 = heavy;
      const x5 = aheadOfHeavy;
      const tasksOfRoundX = tasksOfRound[0];
      const visitsThrownAwayX = visitsThrownAway[0];
      const x6: u64 = wall / 1000n;
      const busyX: u64 = busy[0] / wall;
      const x7: u64 = (wrapU64(busy[0] * 10n) / wall) % 10n;
      const minU642: u64 = minU64(firstIdle[0], wall) / 1000n;
      const x8: u64 = took / 1000n;
      const x9: u64 = began / 1000n;
      const x10 = int(u64(bytes) >> 10n);
      const x11 = mostLoggedBetweenIdleMoments[0];
      let count = 0;
      for (const file of files) {
        if (!filesIsTreeGone(program.files, toCheck22.room[file])) continue;
        count++;
      }
      printTo(
        Destination.Stderr,
        `AOT round of the checker | ${x3} | ${filesX} files, ${x4} of them heavy, ${x5} that those import go first | ${tasksOfRoundX} tasks | ${visitsThrownAwayX} visits thrown away | wall ${x6} ms | ${busyX}.${x7} of ${workers} threads busy | the first thread found nothing to take at ${minU642} ms | the longest task ${x8} ms, begun at ${x9} ms with a file of ${x10} KB | at most ${x11} results stored between two idle moments of a task | the trees of ${count} files gone, ${treesGoneBeforeLongestTaskEnded} before the longest task ended\n`,
      );
      printTo(
        Destination.Stderr,
        `AOT round of the checker | its files whose types depend on the order of the questions | ${filesInOrder} files of ${int(u64(bytesInOrder) >> 10n)} KB, each gone through whole before its first question\n`,
      );
      const totals: Lasting<u64[]> = program.commitTotals();
      const vec = pinned(new Vec<u64>());
      vec.reserve(10);
      for (let i = 0; i < 10; i++) {
        vec.push(wrapU64(totals[i] - commitTotalsBefore[i]));
      }
      const vecX: Lasting<u64[]> = vec.all();
      const commits = vecX[0];
      const stored = vecX[1];
      const held = vecX[2];
      const waited = vecX[3];
      const underNodes = vecX[4];
      const found = vecX[5];
      const waitedLong = vecX[6];
      const heldLong = vecX[7];
      const longHolds = vecX[8];
      const storedInLongHolds = vecX[9];
      printTo(
        Destination.Stderr,
        `AOT round of the checker | its commits | ${commits} commits stored ${stored} entries | the tasks held the mutex for ${held / 0xf4240n} ms and waited for it for ${waited / 0xf4240n} ms, all together | ${underNodes} of the entries stand under nodes and symbols, and a task other than the one that stored it has found ${found} of those | ${waitedLong} of the commits waited for the mutex for longer than 50 us | ${heldLong} held it for longer than 1 ms: ${longHolds / 0xf4240n} ms together, storing ${storedInLongHolds} entries\n`,
      );
      const looks: u64 = looksForLostFiles[0];
      const candidates: u64 = looksForLostFiles[1];
      const looksForLostFilesHeld: u64 = looksForLostFiles[2];
      const looksForLostFilesWaited: u64 = looksForLostFiles[3];
      printTo(
        Destination.Stderr,
        `AOT round of the checker | its looks for a file to recheck | ${looks} looks at ${candidates} candidates | the workers held the locks for ${looksForLostFilesHeld / 0xf4240n} ms and waited for them for ${looksForLostFilesWaited / 0xf4240n} ms, all together | ${looksLeftToAnotherWorker[0]} more were left to a worker that was looking\n`,
      );
      return;
    }
  };
  // `NewDiagnosticForNode` without a node: the range is empty, not undefined.
  // `GetDiagnosticsOfAnyProgram`: TypeScript's command line proceeds to the next kind of error only if there is none
  // of the previous kind. A file that doesn't parse, or is checked under inconsistent options, produces errors that
  // aren't worth reading.
  const stops = request.stopsLikeTsc;
  const checkFiles = (expected: Requested, typeChecked: boolean): void => {
    // `type_checked`: check the files that are type checked, or else the others.
    if (typeChecked === isAnyTypeChecked) {
      if (fileWork !== null) {
        const cycles = fileWork.cyclesEnteredBefore();
        const noted = cyclesEnteredLen(cycles);
        cyclesEnteredRetainWithinReachOf(cycles, program.files, toCheck22.all());
        if (!cyclesEnteredIsEmpty(cycles)) {
          const began: Instant = nanoseconds(true);
          host.parallel(1, (given: usize): void => {
            const reading = pinned(ReadingTask.begin());
            let readingLives = true;
            try {
              const checker = newChecker(Requested.Types, null);
              beginTask(checker, (firstRound + ROUND) >>> 0, 0);
              seeCommits(checker, true);
              setFirstInOrder(checker, true, true);
              enterCyclesAgain(checker, cycles);
              commitAfterFile(checker, true);
              endTaskAfterCommits(checker);
              readingLives = false;
              reading.drop();
              return;
            } finally {
              if (readingLives) reading.drop();
            }
          });
          if (BUN_JSC_LOGAOTPHASETIMES.get() === true) {
            printTo(
              Destination.Stderr,
              `AOT round of the checker | the cycles of the passes before | ${cyclesEnteredLen(cycles)} entered of ${noted} | wall ${new Wide(saturatingSubU64(nanoseconds(true), began) / 0xf4240n, 0n).text()} ms\n`,
            );
          }
        }
      }
      const end = toCheck22.length;
      const all = pinned(new Vec<usize>());
      all.reserve(end);
      for (let item = 0; item < end; item++) {
        all.push(item);
      }
      const session = program.types.session;
      runTasks(0, all.all(), expected, false);
      const made = lost.lock();
      let x: Pinned<Vec<usize>>;
      try {
        x = pinned(made.unsynchronizedValue.taken());
      } finally {
        made.drop();
      }
      const again: Pinned<Vec<usize>> = x;
      if (again.length !== 0) {
        sharedSortUnstable_Usize(again.all());
        runTasks(1, again.all(), expected, true);
      }
    }
    if (!typeChecked) {
      const tasks = threads2 === 1 || host.isSingleThreaded() ? 1 : MIN_TASKS;
      const size = Math.max(divCeil(onlyEmitted2.length, tasks), 1);
      const count = Math.trunc((onlyEmitted2.length + size - 1) / size);
      const tasks2 = pinned(new Vec<Lasting<u32[]>>());
      tasks2.reserve(count);
      for (let i = 0; i < count; i++) {
        tasks2.push(subarray(onlyEmitted2.room, i * size, Math.min(i * size + size, onlyEmitted2.length)));
      }
      host.parallel(tasks2.length, (i: usize): void => {
        accept(checkChunk(tasks2.room[i], expected));
      });
    }
    const made = unfinished.lock();
    let guardedBys: Pinned<Vec<Pinned<GuardedBy2<[FileId, Pinned<Checked>] | null>>>>;
    try {
      const drainFrom = made.unsynchronizedValue.drainFrom(0);
      const vec = pinned(new Vec<Pinned<GuardedBy2<[FileId, Pinned<Checked>] | null>>>());
      vec.reserve(drainFrom.length);
      for (const item of drainFrom) {
        vec.push(GuardedBy2.new<[FileId, Pinned<Checked>] | null>(item));
      }
      guardedBys = vec;
    } finally {
      made.drop();
    }
    const unfinished2: Pinned<Vec<Pinned<GuardedBy2<[FileId, Pinned<Checked>] | null>>>> = guardedBys;
    const groups = Math.min(unfinished2.length, 0x400);
    host.parallel(groups, (group: usize): void => {
      const end = unfinished2.length;
      for (let item = group; item < end; item += groups) {
        using reading = pinned(ReadingWithoutKeeping.begin());
        const made = unfinished2.room[item].lock();
        let fileId: [FileId, Pinned<Checked>];
        try {
          const old = made.unsynchronizedValue;
          made.unsynchronizedValue = null as [u32, Pinned<Checked>] | null;
          fileId = old!;
        } finally {
          made.drop();
        }
        const [file, checked]: [FileId, Pinned<Checked>] = fileId;
        const emittedText = checked.declarationFile;
        checked.declarationFile = null as Pinned<Buf> | null;
        if (emittedText !== null) {
          const path = pinned(Buf.of(program.files.modules.room[file].module.module.path.pretty));
          using made = declarationFiles.lock();
          made.unsynchronizedValue.push([path, emittedText]);
        }
        const declaration: Pinned<Checked> | null = checked.takeDeclarationDiagnostics();
        const errors = pinned(program.finishFile(file, checked));
        if (!(errors.length === 0 || request.planOptions.skipsFileDiagnostics)) {
          const module = program.files.modules.room[file];
          const programModule = program.files.modules.room[file];
          const cow: Cow<Bytes, Pinned<Buf>> = programModule.module.module.isLib
            ? (host.read(programModule.module.module.path.pretty) ?? cowDefault_739<Bytes, Pinned<Buf>>(vecExprFlagsDefault))
            : { kind: CowKind.Borrowed, value: cowDeref_U8s(program.files.hir(file).text) };
          const text = cowDeref_U8s(cow);
          const starts = pinned(computeEcmaLineStarts(text));
          const counted = pinned(Counted.default());
          const explaineds: Lasting<Explained[]> = errors.all();
          const rendered = pinned(new Records<Diagnostic>());
          rendered.reserve(explaineds.length);
          for (const explained of explaineds) {
            const relatedExplaineds: Lasting<RelatedExplained[]> = explained.related.all();
            const related = pinned(new Records<Diagnostic>());
            related.reserve(relatedExplaineds.length);
            for (const relatedExplained of relatedExplaineds) {
              const f = (related: Pinned<RelatedExplained>): Pinned<Diagnostic> => {
                const base = pinned(global_Str(0, filled<string>(0, "")));
                const reported = pinned(
                  new Diagnostic(
                    base.path.moved(),
                    base.start,
                    base.end,
                    base.hasUndefinedRange,
                    base.line,
                    base.column,
                    base.endLine,
                    base.endColumn,
                    related.code,
                    related.category,
                    related.text.moved(),
                    related.args,
                    related.messageChain.moved(),
                    base.source.moved(),
                    base.sourceLine,
                    base.related.moved(),
                    base.project,
                    base.class_,
                    base.subject,
                    fileOfRelated(related.at),
                  ),
                );
                const x = related.at;
                if (x === null) return reported;
                const relatedFile = x[0];
                const start = x[1];
                const end = x[2];
                if (relatedFile === file)
                  return locatedAfter(counted, module.module.module.path.pretty, text, starts.all(), start, end, reported);
                if (relatedFile === IN_CONFIGURATION) {
                  const text: Cow<Bytes, Pinned<Buf>> | null = host.read(configPath.bytes());
                  if (text !== null) {
                    const starts = pinned(computeEcmaLineStarts(cowDeref_U8s(text)));
                    return located(configPath.bytes(), cowDeref_U8s(text), starts.all(), start, end, reported);
                  }
                  return reported;
                }
                const other = program.files.modules.room[relatedFile];
                const known: [Cow<Bytes, Pinned<Buf>>, Pinned<Vec<u32>>] | null = relatedFiles.get(relatedFile);
                let cows: [Cow<Bytes, Pinned<Buf>>, Pinned<Vec<u32>>];
                if (known !== null) {
                  cows = known;
                } else {
                  // `Files::parse_and_bind` retains the text of every file except those of the default library.
                  const module = program.files.modules.room[relatedFile];
                  const cow: Cow<Bytes, Pinned<Buf>> = module.module.module.isLib
                    ? (host.read(module.module.module.path.pretty) ?? cowDefault_739<Bytes, Pinned<Buf>>(vecExprFlagsDefault))
                    : { kind: CowKind.Borrowed, value: cowDeref_U8s(program.files.hir(relatedFile).text) };
                  const starts = pinned(computeEcmaLineStarts(cowDeref_U8s(cow)));
                  cows = relatedFiles.insert(relatedFile, [cow, starts]);
                }
                const [text2, starts2]: [Cow<Bytes, Pinned<Buf>>, Pinned<Vec<u32>>] = cows;
                return located(other.module.module.path.pretty, cowDeref_U8s(text2), starts2.all(), start, end, reported);
              };
              related.push(f(relatedExplained));
            }
            const base = pinned(global_Str(0, filled<string>(0, "")));
            const { code, category } = explained;
            const requestText = request.usesTypescriptWording
              ? pinned(explained.text.moved())
              : pinned(withBunCommands(explained.text.moved()));
            const args: Lasting<Bytes[]> = explained.args;
            const messageChain = pinned(explained.messageChain.moved());
            const class_ = explained.class_;
            const subject: DiagnosticSubject = explained.subject;
            const reported = pinned(
              new Diagnostic(
                base.path.moved(),
                base.start,
                base.end,
                base.hasUndefinedRange,
                base.line,
                base.column,
                base.endLine,
                base.endColumn,
                code,
                category,
                requestText.moved(),
                args,
                messageChain.moved(),
                base.source.moved(),
                base.sourceLine,
                related.moved(),
                base.project,
                class_,
                subject,
                file,
              ),
            );
            const path = module.module.module.path.pretty;
            rendered.push(locatedAfter(counted, path, text, starts.all(), explained.start, explained.end, reported));
          }
          const progress = request.progress;
          if (progress !== null) {
            const given = rendered.length;
            let was: usize = progress.errorsAt[0];
            let isDone = false;
            while (!isDone) {
              const old = Relaxed.compareExchange(progress.errorsAt, 0, was, was + given);
              isDone = old === was;
              was = old;
            }
          }
          sharedSortBy2(rendered.all(), compareDiagnostics);
          using made = found.lock();
          made.unsynchronizedValue.push(rendered);
        }
        if (declaration !== null) {
          const programDeclaration = pinned(program.finishFile(file, declaration));
          if (!(programDeclaration.length === 0 || request.planOptions.skipsFileDiagnostics)) {
            const module = program.files.modules.room[file];
            const programModule = program.files.modules.room[file];
            const cow: Cow<Bytes, Pinned<Buf>> = (programModule.module.module.isLib as boolean)
              ? (host.read(programModule.module.module.path.pretty) ?? cowDefault_739<Bytes, Pinned<Buf>>(vecExprFlagsDefault))
              : { kind: CowKind.Borrowed, value: cowDeref_U8s(program.files.hir(file).text) };
            const text = cowDeref_U8s(cow);
            const starts = pinned(computeEcmaLineStarts(text));
            const counted = pinned(Counted.default());
            const explaineds: Lasting<Explained[]> = programDeclaration.all();
            const rendered = pinned(new Records<Diagnostic>());
            rendered.reserve(explaineds.length);
            for (const explained of explaineds) {
              const relatedExplaineds: Lasting<RelatedExplained[]> = explained.related.all();
              const related = pinned(new Records<Diagnostic>());
              related.reserve(relatedExplaineds.length);
              for (const relatedExplained of relatedExplaineds) {
                const f = (related: Pinned<RelatedExplained>): Pinned<Diagnostic> => {
                  const base = pinned(global_Str(0, filled<string>(0, "")));
                  const reported = pinned(
                    new Diagnostic(
                      base.path.moved(),
                      base.start,
                      base.end,
                      base.hasUndefinedRange,
                      base.line,
                      base.column,
                      base.endLine,
                      base.endColumn,
                      related.code,
                      related.category,
                      related.text.moved(),
                      related.args,
                      related.messageChain.moved(),
                      base.source.moved(),
                      base.sourceLine,
                      base.related.moved(),
                      base.project,
                      base.class_,
                      base.subject,
                      fileOfRelated(related.at),
                    ),
                  );
                  const x = related.at;
                  if (x === null) return reported;
                  const relatedFile = x[0];
                  const start = x[1];
                  const end = x[2];
                  if (relatedFile === file)
                    return locatedAfter(counted, module.module.module.path.pretty, text, starts.all(), start, end, reported);
                  if (relatedFile === IN_CONFIGURATION) {
                    const text: Cow<Bytes, Pinned<Buf>> | null = host.read(configPath.bytes());
                    if (text !== null) {
                      const starts = pinned(computeEcmaLineStarts(cowDeref_U8s(text)));
                      return located(configPath.bytes(), cowDeref_U8s(text), starts.all(), start, end, reported);
                    }
                    return reported;
                  }
                  const other = program.files.modules.room[relatedFile];
                  const known: [Cow<Bytes, Pinned<Buf>>, Pinned<Vec<u32>>] | null = relatedFiles.get(relatedFile);
                  let cows: [Cow<Bytes, Pinned<Buf>>, Pinned<Vec<u32>>];
                  if (known !== null) {
                    cows = known;
                  } else {
                    const module = program.files.modules.room[relatedFile];
                    const cow: Cow<Bytes, Pinned<Buf>> = (module.module.module.isLib as boolean)
                      ? (host.read(module.module.module.path.pretty) ?? cowDefault_739<Bytes, Pinned<Buf>>(vecExprFlagsDefault))
                      : { kind: CowKind.Borrowed, value: cowDeref_U8s(program.files.hir(relatedFile).text) };
                    const starts = pinned(computeEcmaLineStarts(cowDeref_U8s(cow)));
                    cows = relatedFiles.insert(relatedFile, [cow, starts]);
                  }
                  const [text2, starts2]: [Cow<Bytes, Pinned<Buf>>, Pinned<Vec<u32>>] = cows;
                  return located(other.module.module.path.pretty, cowDeref_U8s(text2), starts2.all(), start, end, reported);
                };
                related.push(f(relatedExplained));
              }
              const base = pinned(global_Str(0, filled<string>(0, "")));
              const { code, category } = explained;
              const text2 = (request.usesTypescriptWording as boolean)
                ? pinned(explained.text.moved())
                : pinned(withBunCommands(explained.text.moved()));
              const args: Lasting<Bytes[]> = explained.args;
              const messageChain = pinned(explained.messageChain.moved());
              const class_ = explained.class_;
              const subject: DiagnosticSubject = explained.subject;
              const reported = pinned(
                new Diagnostic(
                  base.path.moved(),
                  base.start,
                  base.end,
                  base.hasUndefinedRange,
                  base.line,
                  base.column,
                  base.endLine,
                  base.endColumn,
                  code,
                  category,
                  text2.moved(),
                  args,
                  messageChain.moved(),
                  base.source.moved(),
                  base.sourceLine,
                  related.moved(),
                  base.project,
                  class_,
                  subject,
                  file,
                ),
              );
              const path = module.module.module.path.pretty;
              rendered.push(locatedAfter(counted, path, text, starts.all(), explained.start, explained.end, reported));
            }
            const progress = request.progress;
            if (progress !== null) {
              const given = rendered.length;
              let was: usize = progress.errorsAt[0];
              let isDone = false;
              while (!isDone) {
                const old = Relaxed.compareExchange(progress.errorsAt, 0, was, was + given);
                isDone = old === was;
                was = old;
              }
            }
            sharedSortBy2(rendered.all(), compareDiagnostics);
            using made = emitDiagnostics.lock();
            made.unsynchronizedValue.push(rendered);
          }
        }
      }
    });
  };
  // `EmitFilesAndReportErrors` calls `Emit` after collecting diagnostics, even if there are errors, and the
  // declaration transformer reports under `noEmit` too (`emitDeclarationFile`). `HandleNoEmitOnError` skips `Emit`,
  // and so does `noEmit` on an incremental program. Every `tsc -b` program is incremental. Otherwise this models `tsc
  // -p --noEmit`.
  const options = program.files.options;
  const emitsDespiteErrors =
    options.emitsDeclarations && !options.noEmitOnError && !((options.isBuild as boolean) ? options.noEmit : options.isIncremental);
  // The per-file lists that `show` built, in addition to `report.diagnostics`.
  const perFileLists = pinned(new Vec<Pinned<Records<Diagnostic>>>());
  block: {
    if (stops) {
      // A file that's nested too deeply is only reported when it's visited.
      const end = program.files.modules.length;
      const suspects = pinned(new Vec<u32>());
      for (let item = 0; item < end; item++) {
        const hir = program.files.hir(item >>> 0);
        if (!(
          (hir.hasParseDiagnostics ||
            fileInHasParseOrGrammarDiagnostics(hir) ||
            fileInMayHaveJavascriptDiagnostics(hir) ||
            hir.ranOutOfStack) &&
          (isReached === null || isReached.room[item])
        ))
          continue;
        suspects.push(item >>> 0);
      }
      // A checker per file would cost more than checking the files.
      const size = Math.max(divCeil(suspects.length, MIN_TASKS), 1);
      const count = Math.trunc((suspects.length + size - 1) / size);
      const chunks = pinned(new Vec<Lasting<u32[]>>());
      chunks.reserve(count);
      for (let i = 0; i < count; i++) {
        chunks.push(subarray(suspects.room, i * size, Math.min(i * size + size, suspects.length)));
      }
      host.parallel(chunks.length, (i: usize): void => {
        accept(checkChunk(chunks.room[i], Requested.Syntactic));
      });
      const made = unfinished.lock();
      let guardedBys: Pinned<Vec<Pinned<GuardedBy2<[FileId, Pinned<Checked>] | null>>>>;
      try {
        const drainFrom = made.unsynchronizedValue.drainFrom(0);
        const vec = pinned(new Vec<Pinned<GuardedBy2<[FileId, Pinned<Checked>] | null>>>());
        vec.reserve(drainFrom.length);
        for (const item of drainFrom) {
          vec.push(GuardedBy2.new<[FileId, Pinned<Checked>] | null>(item));
        }
        guardedBys = vec;
      } finally {
        made.drop();
      }
      const unfinished2: Pinned<Vec<Pinned<GuardedBy2<[FileId, Pinned<Checked>] | null>>>> = guardedBys;
      const groups = Math.min(unfinished2.length, 0x400);
      host.parallel(groups, (group: usize): void => {
        const end = unfinished2.length;
        for (let item = group; item < end; item += groups) {
          using reading = pinned(ReadingWithoutKeeping.begin());
          const made = unfinished2.room[item].lock();
          let fileId: [FileId, Pinned<Checked>];
          try {
            const old = made.unsynchronizedValue;
            made.unsynchronizedValue = null as [u32, Pinned<Checked>] | null;
            fileId = old!;
          } finally {
            made.drop();
          }
          const [file, checked]: [FileId, Pinned<Checked>] = fileId;
          const emittedText = checked.declarationFile;
          checked.declarationFile = null as Pinned<Buf> | null;
          if (emittedText !== null) {
            const path = pinned(Buf.of(program.files.modules.room[file].module.module.path.pretty));
            using made = declarationFiles.lock();
            made.unsynchronizedValue.push([path, emittedText]);
          }
          const declaration: Pinned<Checked> | null = checked.takeDeclarationDiagnostics();
          const errors = pinned(program.finishFile(file, checked));
          if (!(errors.length === 0 || request.planOptions.skipsFileDiagnostics)) {
            const module = program.files.modules.room[file];
            const programModule = program.files.modules.room[file];
            const cow: Cow<Bytes, Pinned<Buf>> = (programModule.module.module.isLib as boolean)
              ? (host.read(programModule.module.module.path.pretty) ?? cowDefault_739<Bytes, Pinned<Buf>>(vecExprFlagsDefault))
              : { kind: CowKind.Borrowed, value: cowDeref_U8s(program.files.hir(file).text) };
            const text = cowDeref_U8s(cow);
            const starts = pinned(computeEcmaLineStarts(text));
            const counted = pinned(Counted.default());
            const explaineds: Lasting<Explained[]> = errors.all();
            const related = pinned(new Records<Diagnostic>());
            related.reserve(explaineds.length);
            for (const explained of explaineds) {
              const relatedExplaineds: Lasting<RelatedExplained[]> = explained.related.all();
              const related2 = pinned(new Records<Diagnostic>());
              related2.reserve(relatedExplaineds.length);
              for (const relatedExplained of relatedExplaineds) {
                const f = (related: Pinned<RelatedExplained>): Pinned<Diagnostic> => {
                  const base = pinned(global_Str(0, filled<string>(0, "")));
                  const reported = pinned(
                    new Diagnostic(
                      base.path.moved(),
                      base.start,
                      base.end,
                      base.hasUndefinedRange,
                      base.line,
                      base.column,
                      base.endLine,
                      base.endColumn,
                      related.code,
                      related.category,
                      related.text.moved(),
                      related.args,
                      related.messageChain.moved(),
                      base.source.moved(),
                      base.sourceLine,
                      base.related.moved(),
                      base.project,
                      base.class_,
                      base.subject,
                      fileOfRelated(related.at),
                    ),
                  );
                  const x = related.at;
                  if (x === null) return reported;
                  const relatedFile = x[0];
                  const start = x[1];
                  const end = x[2];
                  if (relatedFile === file)
                    return locatedAfter(counted, module.module.module.path.pretty, text, starts.all(), start, end, reported);
                  if (relatedFile === IN_CONFIGURATION) {
                    const text: Cow<Bytes, Pinned<Buf>> | null = host.read(configPath.bytes());
                    if (text !== null) {
                      const starts = pinned(computeEcmaLineStarts(cowDeref_U8s(text)));
                      return located(configPath.bytes(), cowDeref_U8s(text), starts.all(), start, end, reported);
                    }
                    return reported;
                  }
                  const other = program.files.modules.room[relatedFile];
                  const known: [Cow<Bytes, Pinned<Buf>>, Pinned<Vec<u32>>] | null = relatedFiles.get(relatedFile);
                  let cows: [Cow<Bytes, Pinned<Buf>>, Pinned<Vec<u32>>];
                  if (known !== null) {
                    cows = known;
                  } else {
                    const module = program.files.modules.room[relatedFile];
                    const cow: Cow<Bytes, Pinned<Buf>> = (module.module.module.isLib as boolean)
                      ? (host.read(module.module.module.path.pretty) ?? cowDefault_739<Bytes, Pinned<Buf>>(vecExprFlagsDefault))
                      : { kind: CowKind.Borrowed, value: cowDeref_U8s(program.files.hir(relatedFile).text) };
                    const starts = pinned(computeEcmaLineStarts(cowDeref_U8s(cow)));
                    cows = relatedFiles.insert(relatedFile, [cow, starts]);
                  }
                  const [text2, starts2]: [Cow<Bytes, Pinned<Buf>>, Pinned<Vec<u32>>] = cows;
                  return located(other.module.module.path.pretty, cowDeref_U8s(text2), starts2.all(), start, end, reported);
                };
                related2.push(f(relatedExplained));
              }
              const base = pinned(global_Str(0, filled<string>(0, "")));
              const { code, category } = explained;
              const text2 = (request.usesTypescriptWording as boolean)
                ? pinned(explained.text.moved())
                : pinned(withBunCommands(explained.text.moved()));
              const args: Lasting<Bytes[]> = explained.args;
              const messageChain = pinned(explained.messageChain.moved());
              const class_ = explained.class_;
              const subject: DiagnosticSubject = explained.subject;
              const reported = pinned(
                new Diagnostic(
                  base.path.moved(),
                  base.start,
                  base.end,
                  base.hasUndefinedRange,
                  base.line,
                  base.column,
                  base.endLine,
                  base.endColumn,
                  code,
                  category,
                  text2.moved(),
                  args,
                  messageChain.moved(),
                  base.source.moved(),
                  base.sourceLine,
                  related2.moved(),
                  base.project,
                  class_,
                  subject,
                  file,
                ),
              );
              const path = module.module.module.path.pretty;
              related.push(locatedAfter(counted, path, text, starts.all(), explained.start, explained.end, reported));
            }
            const progress = request.progress;
            if (progress !== null) {
              const given = related.length;
              let was: usize = progress.errorsAt[0];
              let isDone = false;
              while (!isDone) {
                const old = Relaxed.compareExchange(progress.errorsAt, 0, was, was + given);
                isDone = old === was;
                was = old;
              }
            }
            sharedSortBy2(related.all(), compareDiagnostics);
            using made = found.lock();
            made.unsynchronizedValue.push(related);
          }
          if (declaration !== null) {
            const programDeclaration = pinned(program.finishFile(file, declaration));
            if (!(programDeclaration.length === 0 || request.planOptions.skipsFileDiagnostics)) {
              const module = program.files.modules.room[file];
              const programModule = program.files.modules.room[file];
              const cow: Cow<Bytes, Pinned<Buf>> = (programModule.module.module.isLib as boolean)
                ? (host.read(programModule.module.module.path.pretty) ?? cowDefault_739<Bytes, Pinned<Buf>>(vecExprFlagsDefault))
                : { kind: CowKind.Borrowed, value: cowDeref_U8s(program.files.hir(file).text) };
              const text = cowDeref_U8s(cow);
              const starts = pinned(computeEcmaLineStarts(text));
              const counted = pinned(Counted.default());
              const explaineds: Lasting<Explained[]> = programDeclaration.all();
              const related = pinned(new Records<Diagnostic>());
              related.reserve(explaineds.length);
              for (const explained of explaineds) {
                const relatedExplaineds: Lasting<RelatedExplained[]> = explained.related.all();
                const related2 = pinned(new Records<Diagnostic>());
                related2.reserve(relatedExplaineds.length);
                for (const relatedExplained of relatedExplaineds) {
                  const f = (related: Pinned<RelatedExplained>): Pinned<Diagnostic> => {
                    const base = pinned(global_Str(0, filled<string>(0, "")));
                    const reported = pinned(
                      new Diagnostic(
                        base.path.moved(),
                        base.start,
                        base.end,
                        base.hasUndefinedRange,
                        base.line,
                        base.column,
                        base.endLine,
                        base.endColumn,
                        related.code,
                        related.category,
                        related.text.moved(),
                        related.args,
                        related.messageChain.moved(),
                        base.source.moved(),
                        base.sourceLine,
                        base.related.moved(),
                        base.project,
                        base.class_,
                        base.subject,
                        fileOfRelated(related.at),
                      ),
                    );
                    const x = related.at;
                    if (x === null) return reported;
                    const relatedFile = x[0];
                    const start = x[1];
                    const end = x[2];
                    if (relatedFile === file)
                      return locatedAfter(counted, module.module.module.path.pretty, text, starts.all(), start, end, reported);
                    if (relatedFile === IN_CONFIGURATION) {
                      const text: Cow<Bytes, Pinned<Buf>> | null = host.read(configPath.bytes());
                      if (text !== null) {
                        const starts = pinned(computeEcmaLineStarts(cowDeref_U8s(text)));
                        return located(configPath.bytes(), cowDeref_U8s(text), starts.all(), start, end, reported);
                      }
                      return reported;
                    }
                    const other = program.files.modules.room[relatedFile];
                    const known: [Cow<Bytes, Pinned<Buf>>, Pinned<Vec<u32>>] | null = relatedFiles.get(relatedFile);
                    let cows: [Cow<Bytes, Pinned<Buf>>, Pinned<Vec<u32>>];
                    if (known !== null) {
                      cows = known;
                    } else {
                      const module = program.files.modules.room[relatedFile];
                      const cow: Cow<Bytes, Pinned<Buf>> = (module.module.module.isLib as boolean)
                        ? (host.read(module.module.module.path.pretty) ?? cowDefault_739<Bytes, Pinned<Buf>>(vecExprFlagsDefault))
                        : { kind: CowKind.Borrowed, value: cowDeref_U8s(program.files.hir(relatedFile).text) };
                      const starts = pinned(computeEcmaLineStarts(cowDeref_U8s(cow)));
                      cows = relatedFiles.insert(relatedFile, [cow, starts]);
                    }
                    const [text2, starts2]: [Cow<Bytes, Pinned<Buf>>, Pinned<Vec<u32>>] = cows;
                    return located(other.module.module.path.pretty, cowDeref_U8s(text2), starts2.all(), start, end, reported);
                  };
                  related2.push(f(relatedExplained));
                }
                const base = pinned(global_Str(0, filled<string>(0, "")));
                const { code, category } = explained;
                const text2 = (request.usesTypescriptWording as boolean)
                  ? pinned(explained.text.moved())
                  : pinned(withBunCommands(explained.text.moved()));
                const args: Lasting<Bytes[]> = explained.args;
                const messageChain = pinned(explained.messageChain.moved());
                const class_ = explained.class_;
                const subject: DiagnosticSubject = explained.subject;
                const reported = pinned(
                  new Diagnostic(
                    base.path.moved(),
                    base.start,
                    base.end,
                    base.hasUndefinedRange,
                    base.line,
                    base.column,
                    base.endLine,
                    base.endColumn,
                    code,
                    category,
                    text2.moved(),
                    args,
                    messageChain.moved(),
                    base.source.moved(),
                    base.sourceLine,
                    related2.moved(),
                    base.project,
                    class_,
                    subject,
                    file,
                  ),
                );
                const path = module.module.module.path.pretty;
                related.push(locatedAfter(counted, path, text, starts.all(), explained.start, explained.end, reported));
              }
              const progress = request.progress;
              if (progress !== null) {
                const given = related.length;
                let was: usize = progress.errorsAt[0];
                let isDone = false;
                while (!isDone) {
                  const old = Relaxed.compareExchange(progress.errorsAt, 0, was, was + given);
                  isDone = old === was;
                  was = old;
                }
              }
              sharedSortBy2(related.all(), compareDiagnostics);
              using made = emitDiagnostics.lock();
              made.unsynchronizedValue.push(related);
            }
          }
        }
      });
      const foundMade = found.lock();
      let diagnostics: Pinned<Vec<Pinned<Records<Diagnostic>>>>;
      try {
        diagnostics = pinned(foundMade.unsynchronizedValue.taken());
      } finally {
        foundMade.drop();
      }
      const syntactic: Pinned<Vec<Pinned<Records<Diagnostic>>>> = diagnostics;
      if (syntactic.length !== 0) {
        // `GetProgramDiagnostics` isn't called. An incremental program requests them when `Emit` writes its
        // build info (`ensureHasErrorsForState`).
        if (explainsFiles) {
          const isIncremental = options.isIncremental || options.isBuild;
          report.listedFiles.become(explainFiles(isIncremental && !listsFilesOnly));
        }
        for (const part of syntactic.all()) {
          for (const item of part.all()) {
            report.diagnostics.push(item);
          }
        }
        const old = report.filesChecked;
        report.filesChecked = 0 as usize;
        report.filesNotChecked = old as usize;
        if (emitsDespiteErrors) {
          checkFiles(Requested.Declaration, true);
          checkFiles(Requested.Declaration, false);
          using made = found.lock();
          made.unsynchronizedValue.length = 0;
        }
        const made = emitDiagnostics.lock();
        let diagnostics: Pinned<Vec<Pinned<Records<Diagnostic>>>>;
        try {
          diagnostics = pinned(made.unsynchronizedValue.taken());
        } finally {
          made.drop();
        }
        const perFileLists: Pinned<Vec<Pinned<Records<Diagnostic>>>> = diagnostics;
        const perFileListsDiagnostics: Lasting<Pinned<Records<Diagnostic>>[]> = perFileLists.all();
        const related = pinned(new Records<Diagnostic>());
        for (const part of perFileListsDiagnostics) {
          for (const item of part.all()) {
            related.push(item);
          }
        }
        report.diagnostics.add(related.all());
        break block;
      }
    }
    // Must run before any file is checked, which can free its HIR.
    if (explainsFiles) report.listedFiles.become(explainFiles(true));
    report.diagnostics.add(aboutOptions.all());
    aboutOptions.length = 0;
    // `ListFilesOnly`: no checker is queried, and `Emit` isn't called.
    if (listsFilesOnly) break block;
    if (stops) {
      const globalErrors: Lasting<[u32, Pinned<Vec<Pinned<Buf>>>][]> = pinned(program.getGlobalErrors()).all();
      const records = pinned(new Records<Diagnostic>());
      records.reserve(globalErrors.length);
      for (const [code, args] of globalErrors) {
        const base = pinned(global_VecU8(code, args.all()));
        records.push(
          new Diagnostic(
            base.path.moved(),
            base.start,
            base.end,
            /* hasUndefinedRange */ false,
            base.line,
            base.column,
            base.endLine,
            base.endColumn,
            base.code,
            base.category,
            base.text.moved(),
            base.args,
            base.messageChain.moved(),
            base.source.moved(),
            base.sourceLine,
            base.related.moved(),
            base.project,
            base.class_,
            base.subject,
            base.file,
          ),
        );
      }
      report.diagnostics.add(records.all());
      if (report.diagnostics.length > alwaysReported) {
        const old = report.filesChecked;
        report.filesChecked = 0;
        report.filesNotChecked = old;
        if (emitsDespiteErrors) {
          checkFiles(Requested.Declaration, true);
          checkFiles(Requested.Declaration, false);
          using made = found.lock();
          made.unsynchronizedValue.length = 0;
        }
        const made = emitDiagnostics.lock();
        let diagnostics: Pinned<Vec<Pinned<Records<Diagnostic>>>>;
        try {
          diagnostics = pinned(made.unsynchronizedValue.taken());
        } finally {
          made.drop();
        }
        const perFileLists: Pinned<Vec<Pinned<Records<Diagnostic>>>> = diagnostics;
        const perFileListsDiagnostics: Lasting<Pinned<Records<Diagnostic>>[]> = perFileLists.all();
        const rendered = pinned(new Records<Diagnostic>());
        for (const part of perFileListsDiagnostics) {
          for (const item of part.all()) {
            rendered.push(item);
          }
        }
        report.diagnostics.add(rendered.all());
        break block;
      }
    }
    const emitsFirst = options.emitsFirst && !options.noEmitOnError;
    const all: Lasting<boolean[]> = [!emitsFirst, emitsFirst];
    for (const typeChecked of all) {
      checkFiles(wanted, typeChecked);
      {
        using made = found.lock();
        perFileLists.add(made.unsynchronizedValue.all());
        made.unsynchronizedValue.length = 0;
      }
      // Errors without a file that a checker reports after this point are never collected.
      if (typeChecked) {
        const globalErrors: Lasting<[u32, Pinned<Vec<Pinned<Buf>>>][]> = pinned(program.getGlobalErrors()).all();
        const records = pinned(new Records<Diagnostic>());
        records.reserve(globalErrors.length);
        for (const [code, args] of globalErrors) {
          const base = pinned(global_VecU8(code, args.all()));
          records.push(
            new Diagnostic(
              base.path.moved(),
              base.start,
              base.end,
              /* hasUndefinedRange */ false,
              base.line,
              base.column,
              base.endLine,
              base.endColumn,
              base.code,
              base.category,
              base.text.moved(),
              base.args,
              base.messageChain.moved(),
              base.source.moved(),
              base.sourceLine,
              base.related.moved(),
              base.project,
              base.class_,
              base.subject,
              base.file,
            ),
          );
        }
        report.diagnostics.add(records.all());
      }
    }
    const left = pinned(program.takeDeclarationsLeft());
    if (left.length !== 0) {
      const size = divCeil(left.length, MIN_TASKS);
      const count = Math.trunc((left.length + size - 1) / size);
      const chunks = pinned(new Vec<Lasting<u32[]>>());
      chunks.reserve(count);
      for (let i = 0; i < count; i++) {
        chunks.push(subarray(left.room, i * size, Math.min(i * size + size, left.length)));
      }
      host.parallel(chunks.length, (i: usize): void => {
        accept(checkChunk(chunks.room[i], Requested.Declaration));
      });
      const made = unfinished.lock();
      let guardedBys: Pinned<Vec<Pinned<GuardedBy2<[FileId, Pinned<Checked>] | null>>>>;
      try {
        const drainFrom = made.unsynchronizedValue.drainFrom(0);
        const vec = pinned(new Vec<Pinned<GuardedBy2<[FileId, Pinned<Checked>] | null>>>());
        vec.reserve(drainFrom.length);
        for (const item of drainFrom) {
          vec.push(GuardedBy2.new<[FileId, Pinned<Checked>] | null>(item));
        }
        guardedBys = vec;
      } finally {
        made.drop();
      }
      const unfinished2: Pinned<Vec<Pinned<GuardedBy2<[FileId, Pinned<Checked>] | null>>>> = guardedBys;
      // Files with thousands of errors are adjacent, so each thread takes files that are far apart.
      const groups = Math.min(unfinished2.length, 0x400);
      host.parallel(groups, (group: usize): void => {
        const end = unfinished2.length;
        for (let item = group; item < end; item += groups) {
          using reading = pinned(ReadingWithoutKeeping.begin());
          const made = unfinished2.room[item].lock();
          let fileId: [FileId, Pinned<Checked>];
          try {
            const old = made.unsynchronizedValue;
            made.unsynchronizedValue = null as [u32, Pinned<Checked>] | null;
            fileId = old!;
          } finally {
            made.drop();
          }
          const [file, checked]: [FileId, Pinned<Checked>] = fileId;
          const emittedText = checked.declarationFile;
          checked.declarationFile = null as Pinned<Buf> | null;
          if (emittedText !== null) {
            const path = pinned(Buf.of(program.files.modules.room[file].module.module.path.pretty));
            using made = declarationFiles.lock();
            made.unsynchronizedValue.push([path, emittedText]);
          }
          const declaration: Pinned<Checked> | null = checked.takeDeclarationDiagnostics();
          const errors = pinned(program.finishFile(file, checked));
          if (!(errors.length === 0 || request.planOptions.skipsFileDiagnostics)) {
            const module = program.files.modules.room[file];
            const programModule = program.files.modules.room[file];
            const cow: Cow<Bytes, Pinned<Buf>> = (programModule.module.module.isLib as boolean)
              ? (host.read(programModule.module.module.path.pretty) ?? cowDefault_739<Bytes, Pinned<Buf>>(vecExprFlagsDefault))
              : { kind: CowKind.Borrowed, value: cowDeref_U8s(program.files.hir(file).text) };
            const text = cowDeref_U8s(cow);
            const starts = pinned(computeEcmaLineStarts(text));
            const counted = pinned(Counted.default());
            const explaineds: Lasting<Explained[]> = errors.all();
            const related = pinned(new Records<Diagnostic>());
            related.reserve(explaineds.length);
            for (const explained of explaineds) {
              const relatedExplaineds: Lasting<RelatedExplained[]> = explained.related.all();
              const related2 = pinned(new Records<Diagnostic>());
              related2.reserve(relatedExplaineds.length);
              for (const relatedExplained of relatedExplaineds) {
                const f = (related: Pinned<RelatedExplained>): Pinned<Diagnostic> => {
                  const base = pinned(global_Str(0, filled<string>(0, "")));
                  const reported = pinned(
                    new Diagnostic(
                      base.path.moved(),
                      base.start,
                      base.end,
                      base.hasUndefinedRange,
                      base.line,
                      base.column,
                      base.endLine,
                      base.endColumn,
                      related.code,
                      related.category,
                      related.text.moved(),
                      related.args,
                      related.messageChain.moved(),
                      base.source.moved(),
                      base.sourceLine,
                      base.related.moved(),
                      base.project,
                      base.class_,
                      base.subject,
                      fileOfRelated(related.at),
                    ),
                  );
                  const x = related.at;
                  if (x === null) return reported;
                  const relatedFile = x[0];
                  const start = x[1];
                  const end = x[2];
                  if (relatedFile === file)
                    return locatedAfter(counted, module.module.module.path.pretty, text, starts.all(), start, end, reported);
                  if (relatedFile === IN_CONFIGURATION) {
                    const text: Cow<Bytes, Pinned<Buf>> | null = host.read(configPath.bytes());
                    if (text !== null) {
                      const starts = pinned(computeEcmaLineStarts(cowDeref_U8s(text)));
                      return located(configPath.bytes(), cowDeref_U8s(text), starts.all(), start, end, reported);
                    }
                    return reported;
                  }
                  const other = program.files.modules.room[relatedFile];
                  const known: [Cow<Bytes, Pinned<Buf>>, Pinned<Vec<u32>>] | null = relatedFiles.get(relatedFile);
                  let cows: [Cow<Bytes, Pinned<Buf>>, Pinned<Vec<u32>>];
                  if (known !== null) {
                    cows = known;
                  } else {
                    const module = program.files.modules.room[relatedFile];
                    const cow: Cow<Bytes, Pinned<Buf>> = (module.module.module.isLib as boolean)
                      ? (host.read(module.module.module.path.pretty) ?? cowDefault_739<Bytes, Pinned<Buf>>(vecExprFlagsDefault))
                      : { kind: CowKind.Borrowed, value: cowDeref_U8s(program.files.hir(relatedFile).text) };
                    const starts = pinned(computeEcmaLineStarts(cowDeref_U8s(cow)));
                    cows = relatedFiles.insert(relatedFile, [cow, starts]);
                  }
                  const [text2, starts2]: [Cow<Bytes, Pinned<Buf>>, Pinned<Vec<u32>>] = cows;
                  return located(other.module.module.path.pretty, cowDeref_U8s(text2), starts2.all(), start, end, reported);
                };
                related2.push(f(relatedExplained));
              }
              const base = pinned(global_Str(0, filled<string>(0, "")));
              const { code, category } = explained;
              const text2 = (request.usesTypescriptWording as boolean)
                ? pinned(explained.text.moved())
                : pinned(withBunCommands(explained.text.moved()));
              const args: Lasting<Bytes[]> = explained.args;
              const messageChain = pinned(explained.messageChain.moved());
              const class_ = explained.class_;
              const subject: DiagnosticSubject = explained.subject;
              const reported = pinned(
                new Diagnostic(
                  base.path.moved(),
                  base.start,
                  base.end,
                  base.hasUndefinedRange,
                  base.line,
                  base.column,
                  base.endLine,
                  base.endColumn,
                  code,
                  category,
                  text2.moved(),
                  args,
                  messageChain.moved(),
                  base.source.moved(),
                  base.sourceLine,
                  related2.moved(),
                  base.project,
                  class_,
                  subject,
                  file,
                ),
              );
              const path = module.module.module.path.pretty;
              related.push(locatedAfter(counted, path, text, starts.all(), explained.start, explained.end, reported));
            }
            const progress = request.progress;
            if (progress !== null) {
              const given = related.length;
              let was: usize = progress.errorsAt[0];
              let isDone = false;
              while (!isDone) {
                const old = Relaxed.compareExchange(progress.errorsAt, 0, was, was + given);
                isDone = old === was;
                was = old;
              }
            }
            sharedSortBy2(related.all(), compareDiagnostics);
            using made = found.lock();
            made.unsynchronizedValue.push(related);
          }
          if (declaration !== null) {
            const programDeclaration = pinned(program.finishFile(file, declaration));
            if (!(programDeclaration.length === 0 || request.planOptions.skipsFileDiagnostics)) {
              const module = program.files.modules.room[file];
              const programModule = program.files.modules.room[file];
              const cow: Cow<Bytes, Pinned<Buf>> = (programModule.module.module.isLib as boolean)
                ? (host.read(programModule.module.module.path.pretty) ?? cowDefault_739<Bytes, Pinned<Buf>>(vecExprFlagsDefault))
                : { kind: CowKind.Borrowed, value: cowDeref_U8s(program.files.hir(file).text) };
              const text = cowDeref_U8s(cow);
              const starts = pinned(computeEcmaLineStarts(text));
              const counted = pinned(Counted.default());
              const explaineds: Lasting<Explained[]> = programDeclaration.all();
              const related = pinned(new Records<Diagnostic>());
              related.reserve(explaineds.length);
              for (const explained of explaineds) {
                const relatedExplaineds: Lasting<RelatedExplained[]> = explained.related.all();
                const related2 = pinned(new Records<Diagnostic>());
                related2.reserve(relatedExplaineds.length);
                for (const relatedExplained of relatedExplaineds) {
                  const f = (related: Pinned<RelatedExplained>): Pinned<Diagnostic> => {
                    const base = pinned(global_Str(0, filled<string>(0, "")));
                    const reported = pinned(
                      new Diagnostic(
                        base.path.moved(),
                        base.start,
                        base.end,
                        base.hasUndefinedRange,
                        base.line,
                        base.column,
                        base.endLine,
                        base.endColumn,
                        related.code,
                        related.category,
                        related.text.moved(),
                        related.args,
                        related.messageChain.moved(),
                        base.source.moved(),
                        base.sourceLine,
                        base.related.moved(),
                        base.project,
                        base.class_,
                        base.subject,
                        fileOfRelated(related.at),
                      ),
                    );
                    const x = related.at;
                    if (x === null) return reported;
                    const relatedFile = x[0];
                    const start = x[1];
                    const end = x[2];
                    if (relatedFile === file)
                      return locatedAfter(counted, module.module.module.path.pretty, text, starts.all(), start, end, reported);
                    if (relatedFile === IN_CONFIGURATION) {
                      const text: Cow<Bytes, Pinned<Buf>> | null = host.read(configPath.bytes());
                      if (text !== null) {
                        const starts = pinned(computeEcmaLineStarts(cowDeref_U8s(text)));
                        return located(configPath.bytes(), cowDeref_U8s(text), starts.all(), start, end, reported);
                      }
                      return reported;
                    }
                    const other = program.files.modules.room[relatedFile];
                    const known: [Cow<Bytes, Pinned<Buf>>, Pinned<Vec<u32>>] | null = relatedFiles.get(relatedFile);
                    let cows: [Cow<Bytes, Pinned<Buf>>, Pinned<Vec<u32>>];
                    if (known !== null) {
                      cows = known;
                    } else {
                      const module = program.files.modules.room[relatedFile];
                      const cow: Cow<Bytes, Pinned<Buf>> = (module.module.module.isLib as boolean)
                        ? (host.read(module.module.module.path.pretty) ?? cowDefault_739<Bytes, Pinned<Buf>>(vecExprFlagsDefault))
                        : { kind: CowKind.Borrowed, value: cowDeref_U8s(program.files.hir(relatedFile).text) };
                      const starts = pinned(computeEcmaLineStarts(cowDeref_U8s(cow)));
                      cows = relatedFiles.insert(relatedFile, [cow, starts]);
                    }
                    const [text2, starts2]: [Cow<Bytes, Pinned<Buf>>, Pinned<Vec<u32>>] = cows;
                    return located(other.module.module.path.pretty, cowDeref_U8s(text2), starts2.all(), start, end, reported);
                  };
                  related2.push(f(relatedExplained));
                }
                const base = pinned(global_Str(0, filled<string>(0, "")));
                const { code, category } = explained;
                const text2 = (request.usesTypescriptWording as boolean)
                  ? pinned(explained.text.moved())
                  : pinned(withBunCommands(explained.text.moved()));
                const args: Lasting<Bytes[]> = explained.args;
                const messageChain = pinned(explained.messageChain.moved());
                const class_ = explained.class_;
                const subject: DiagnosticSubject = explained.subject;
                const reported = pinned(
                  new Diagnostic(
                    base.path.moved(),
                    base.start,
                    base.end,
                    base.hasUndefinedRange,
                    base.line,
                    base.column,
                    base.endLine,
                    base.endColumn,
                    code,
                    category,
                    text2.moved(),
                    args,
                    messageChain.moved(),
                    base.source.moved(),
                    base.sourceLine,
                    related2.moved(),
                    base.project,
                    class_,
                    subject,
                    file,
                  ),
                );
                const path = module.module.module.path.pretty;
                related.push(locatedAfter(counted, path, text, starts.all(), explained.start, explained.end, reported));
              }
              const progress = request.progress;
              if (progress !== null) {
                const given = related.length;
                let was: usize = progress.errorsAt[0];
                let isDone = false;
                while (!isDone) {
                  const old = Relaxed.compareExchange(progress.errorsAt, 0, was, was + given);
                  isDone = old === was;
                  was = old;
                }
              }
              sharedSortBy2(related.all(), compareDiagnostics);
              using made = emitDiagnostics.lock();
              made.unsynchronizedValue.push(related);
            }
          }
        }
      });
    }
    if (withIncludeProblems.length !== 0) {
      host.parallel(1, (given: usize): void => {
        const checker = newChecker(wanted, null);
        const all: Lasting<u32[]> = withIncludeProblems.all();
        using made = unfinished.lock();
        for (const item of all) {
          made.unsynchronizedValue.push([item, checkIncludedFiles(checker, item)]);
        }
      });
      const made = unfinished.lock();
      let guardedBys: Pinned<Vec<Pinned<GuardedBy2<[FileId, Pinned<Checked>] | null>>>>;
      try {
        const drainFrom = made.unsynchronizedValue.drainFrom(0);
        const vec = pinned(new Vec<Pinned<GuardedBy2<[FileId, Pinned<Checked>] | null>>>());
        vec.reserve(drainFrom.length);
        for (const item of drainFrom) {
          vec.push(GuardedBy2.new<[FileId, Pinned<Checked>] | null>(item));
        }
        guardedBys = vec;
      } finally {
        made.drop();
      }
      const unfinished2: Pinned<Vec<Pinned<GuardedBy2<[FileId, Pinned<Checked>] | null>>>> = guardedBys;
      const groups = Math.min(unfinished2.length, 0x400);
      host.parallel(groups, (group: usize): void => {
        const end = unfinished2.length;
        for (let item = group; item < end; item += groups) {
          using reading = pinned(ReadingWithoutKeeping.begin());
          const made = unfinished2.room[item].lock();
          let fileId: [FileId, Pinned<Checked>];
          try {
            const old = made.unsynchronizedValue;
            made.unsynchronizedValue = null as [u32, Pinned<Checked>] | null;
            fileId = old!;
          } finally {
            made.drop();
          }
          const [file, checked]: [FileId, Pinned<Checked>] = fileId;
          const emittedText = checked.declarationFile;
          checked.declarationFile = null;
          if (emittedText !== null) {
            const path = pinned(Buf.of(program.files.modules.room[file].module.module.path.pretty));
            using made = declarationFiles.lock();
            made.unsynchronizedValue.push([path, emittedText]);
          }
          const declaration: Pinned<Checked> | null = checked.takeDeclarationDiagnostics();
          const errors = pinned(program.finishFile(file, checked));
          if (!(errors.length === 0 || request.planOptions.skipsFileDiagnostics)) {
            const module = program.files.modules.room[file];
            const programModule = program.files.modules.room[file];
            const cow: Cow<Bytes, Pinned<Buf>> = (programModule.module.module.isLib as boolean)
              ? (host.read(programModule.module.module.path.pretty) ?? cowDefault_739<Bytes, Pinned<Buf>>(vecExprFlagsDefault))
              : { kind: CowKind.Borrowed, value: cowDeref_U8s(program.files.hir(file).text) };
            const text = cowDeref_U8s(cow);
            const starts = pinned(computeEcmaLineStarts(text));
            const counted = pinned(Counted.default());
            const explaineds: Lasting<Explained[]> = errors.all();
            const rendered = pinned(new Records<Diagnostic>());
            rendered.reserve(explaineds.length);
            for (const explained of explaineds) {
              const relatedExplaineds: Lasting<RelatedExplained[]> = explained.related.all();
              const related = pinned(new Records<Diagnostic>());
              related.reserve(relatedExplaineds.length);
              for (const relatedExplained of relatedExplaineds) {
                const f = (related: Pinned<RelatedExplained>): Pinned<Diagnostic> => {
                  const base = pinned(global_Str(0, filled<string>(0, "")));
                  const reported = pinned(
                    new Diagnostic(
                      base.path.moved(),
                      base.start,
                      base.end,
                      base.hasUndefinedRange,
                      base.line,
                      base.column,
                      base.endLine,
                      base.endColumn,
                      related.code,
                      related.category,
                      related.text.moved(),
                      related.args,
                      related.messageChain.moved(),
                      base.source.moved(),
                      base.sourceLine,
                      base.related.moved(),
                      base.project,
                      base.class_,
                      base.subject,
                      fileOfRelated(related.at),
                    ),
                  );
                  const x = related.at;
                  if (x === null) return reported;
                  const relatedFile = x[0];
                  const start = x[1];
                  const end = x[2];
                  if (relatedFile === file)
                    return locatedAfter(counted, module.module.module.path.pretty, text, starts.all(), start, end, reported);
                  if (relatedFile === IN_CONFIGURATION) {
                    const text: Cow<Bytes, Pinned<Buf>> | null = host.read(configPath.bytes());
                    if (text !== null) {
                      const starts = pinned(computeEcmaLineStarts(cowDeref_U8s(text)));
                      return located(configPath.bytes(), cowDeref_U8s(text), starts.all(), start, end, reported);
                    }
                    return reported;
                  }
                  const other = program.files.modules.room[relatedFile];
                  const known: [Cow<Bytes, Pinned<Buf>>, Pinned<Vec<u32>>] | null = relatedFiles.get(relatedFile);
                  let cows: [Cow<Bytes, Pinned<Buf>>, Pinned<Vec<u32>>];
                  if (known !== null) {
                    cows = known;
                  } else {
                    const module = program.files.modules.room[relatedFile];
                    const cow: Cow<Bytes, Pinned<Buf>> = (module.module.module.isLib as boolean)
                      ? (host.read(module.module.module.path.pretty) ?? cowDefault_739<Bytes, Pinned<Buf>>(vecExprFlagsDefault))
                      : { kind: CowKind.Borrowed, value: cowDeref_U8s(program.files.hir(relatedFile).text) };
                    const starts = pinned(computeEcmaLineStarts(cowDeref_U8s(cow)));
                    cows = relatedFiles.insert(relatedFile, [cow, starts]);
                  }
                  const [text2, starts2]: [Cow<Bytes, Pinned<Buf>>, Pinned<Vec<u32>>] = cows;
                  return located(other.module.module.path.pretty, cowDeref_U8s(text2), starts2.all(), start, end, reported);
                };
                related.push(f(relatedExplained));
              }
              const base = pinned(global_Str(0, filled<string>(0, "")));
              const { code, category } = explained;
              const text2 = (request.usesTypescriptWording as boolean)
                ? pinned(explained.text.moved())
                : pinned(withBunCommands(explained.text.moved()));
              const args: Lasting<Bytes[]> = explained.args;
              const messageChain = pinned(explained.messageChain.moved());
              const class_ = explained.class_;
              const subject: DiagnosticSubject = explained.subject;
              const reported = pinned(
                new Diagnostic(
                  base.path.moved(),
                  base.start,
                  base.end,
                  base.hasUndefinedRange,
                  base.line,
                  base.column,
                  base.endLine,
                  base.endColumn,
                  code,
                  category,
                  text2.moved(),
                  args,
                  messageChain.moved(),
                  base.source.moved(),
                  base.sourceLine,
                  related.moved(),
                  base.project,
                  class_,
                  subject,
                  file,
                ),
              );
              const path = module.module.module.path.pretty;
              rendered.push(locatedAfter(counted, path, text, starts.all(), explained.start, explained.end, reported));
            }
            const progress = request.progress;
            if (progress !== null) {
              const given = rendered.length;
              let was: usize = progress.errorsAt[0];
              let isDone = false;
              while (!isDone) {
                const old = Relaxed.compareExchange(progress.errorsAt, 0, was, was + given);
                isDone = old === was;
                was = old;
              }
            }
            sharedSortBy2(rendered.all(), compareDiagnostics);
            using made = found.lock();
            made.unsynchronizedValue.push(rendered);
          }
          if (declaration !== null) {
            const programDeclaration = pinned(program.finishFile(file, declaration));
            if (!(programDeclaration.length === 0 || request.planOptions.skipsFileDiagnostics)) {
              const module = program.files.modules.room[file];
              const programModule = program.files.modules.room[file];
              const cow: Cow<Bytes, Pinned<Buf>> = (programModule.module.module.isLib as boolean)
                ? (host.read(programModule.module.module.path.pretty) ?? cowDefault_739<Bytes, Pinned<Buf>>(vecExprFlagsDefault))
                : { kind: CowKind.Borrowed, value: cowDeref_U8s(program.files.hir(file).text) };
              const text = cowDeref_U8s(cow);
              const starts = pinned(computeEcmaLineStarts(text));
              const counted = pinned(Counted.default());
              const explaineds: Lasting<Explained[]> = programDeclaration.all();
              const rendered = pinned(new Records<Diagnostic>());
              rendered.reserve(explaineds.length);
              for (const explained of explaineds) {
                const relatedExplaineds: Lasting<RelatedExplained[]> = explained.related.all();
                const related = pinned(new Records<Diagnostic>());
                related.reserve(relatedExplaineds.length);
                for (const relatedExplained of relatedExplaineds) {
                  const f = (related: Pinned<RelatedExplained>): Pinned<Diagnostic> => {
                    const base = pinned(global_Str(0, filled<string>(0, "")));
                    const reported = pinned(
                      new Diagnostic(
                        base.path.moved(),
                        base.start,
                        base.end,
                        base.hasUndefinedRange,
                        base.line,
                        base.column,
                        base.endLine,
                        base.endColumn,
                        related.code,
                        related.category,
                        related.text.moved(),
                        related.args,
                        related.messageChain.moved(),
                        base.source.moved(),
                        base.sourceLine,
                        base.related.moved(),
                        base.project,
                        base.class_,
                        base.subject,
                        fileOfRelated(related.at),
                      ),
                    );
                    const x = related.at;
                    if (x === null) return reported;
                    const relatedFile = x[0];
                    const start = x[1];
                    const end = x[2];
                    if (relatedFile === file)
                      return locatedAfter(counted, module.module.module.path.pretty, text, starts.all(), start, end, reported);
                    if (relatedFile === IN_CONFIGURATION) {
                      const text: Cow<Bytes, Pinned<Buf>> | null = host.read(configPath.bytes());
                      if (text !== null) {
                        const starts = pinned(computeEcmaLineStarts(cowDeref_U8s(text)));
                        return located(configPath.bytes(), cowDeref_U8s(text), starts.all(), start, end, reported);
                      }
                      return reported;
                    }
                    const other = program.files.modules.room[relatedFile];
                    const known: [Cow<Bytes, Pinned<Buf>>, Pinned<Vec<u32>>] | null = relatedFiles.get(relatedFile);
                    let cows: [Cow<Bytes, Pinned<Buf>>, Pinned<Vec<u32>>];
                    if (known !== null) {
                      cows = known;
                    } else {
                      const module = program.files.modules.room[relatedFile];
                      const cow: Cow<Bytes, Pinned<Buf>> = (module.module.module.isLib as boolean)
                        ? (host.read(module.module.module.path.pretty) ?? cowDefault_739<Bytes, Pinned<Buf>>(vecExprFlagsDefault))
                        : { kind: CowKind.Borrowed, value: cowDeref_U8s(program.files.hir(relatedFile).text) };
                      const starts = pinned(computeEcmaLineStarts(cowDeref_U8s(cow)));
                      cows = relatedFiles.insert(relatedFile, [cow, starts]);
                    }
                    const [text2, starts2]: [Cow<Bytes, Pinned<Buf>>, Pinned<Vec<u32>>] = cows;
                    return located(other.module.module.path.pretty, cowDeref_U8s(text2), starts2.all(), start, end, reported);
                  };
                  related.push(f(relatedExplained));
                }
                const base = pinned(global_Str(0, filled<string>(0, "")));
                const { code, category } = explained;
                const text2 = (request.usesTypescriptWording as boolean)
                  ? pinned(explained.text.moved())
                  : pinned(withBunCommands(explained.text.moved()));
                const args: Lasting<Bytes[]> = explained.args;
                const messageChain = pinned(explained.messageChain.moved());
                const class_ = explained.class_;
                const subject: DiagnosticSubject = explained.subject;
                const reported = pinned(
                  new Diagnostic(
                    base.path.moved(),
                    base.start,
                    base.end,
                    base.hasUndefinedRange,
                    base.line,
                    base.column,
                    base.endLine,
                    base.endColumn,
                    code,
                    category,
                    text2.moved(),
                    args,
                    messageChain.moved(),
                    base.source.moved(),
                    base.sourceLine,
                    related.moved(),
                    base.project,
                    class_,
                    subject,
                    file,
                  ),
                );
                const path = module.module.module.path.pretty;
                rendered.push(locatedAfter(counted, path, text, starts.all(), explained.start, explained.end, reported));
              }
              const progress = request.progress;
              if (progress !== null) {
                const given = rendered.length;
                let was: usize = progress.errorsAt[0];
                let isDone = false;
                while (!isDone) {
                  const old = Relaxed.compareExchange(progress.errorsAt, 0, was, was + given);
                  isDone = old === was;
                  was = old;
                }
              }
              sharedSortBy2(rendered.all(), compareDiagnostics);
              using made = emitDiagnostics.lock();
              made.unsynchronizedValue.push(rendered);
            }
          }
        }
      });
      using foundMade = found.lock();
      perFileLists.add(foundMade.unsynchronizedValue.all());
      foundMade.unsynchronizedValue.length = 0;
    }
    // `GetDiagnosticsOfAnyProgram` collects them itself if there are no other errors. This list also contains
    // suggestions.
    let holds: boolean = !stops || emitsDespiteErrors;
    if (!holds) {
      const diagnostics: Lasting<Pinned<Records<Diagnostic>>[]> = perFileLists.all();
      let holds2: boolean = false;
      outer: {
        for (let i = alwaysReported; i < report.diagnostics.length; i++) {
          if (report.diagnostics.room[i].category === Category.Error) {
            holds2 = true;
            break outer;
          }
        }
        for (const part of diagnostics) {
          for (const item of part.all()) {
            if (item.category === Category.Error) {
              holds2 = true;
              break outer;
            }
          }
        }
      }
      holds = !holds2;
    }
    if (holds) {
      using made = emitDiagnostics.lock();
      perFileLists.add(made.unsynchronizedValue.all());
      made.unsynchronizedValue.length = 0;
    }
    // `iterateBaseline`: a caller that writes output for every file also does so for the files that aren't checked.
    const afterFile = request.afterFile;
    if (afterFile !== null && !request.planOptions.afterFileOnlyForCheckedFiles) {
      const isChecked = pinned(vecOf<boolean>(filled<boolean>(program.files.modules.length, false)));
      const all: Lasting<u32[]> = toCheck22.all();
      const all2: Lasting<u32[]> = onlyEmitted2.all();
      {
        for (const file of all) {
          isChecked.room[file] = true as boolean;
        }
        for (const file of all2) {
          isChecked.room[file] = true;
        }
      }
      const end = program.files.modules.length;
      for (let i = 0; i < end; i++) {
        const module = program.files.modules.room[i];
        // TypeScript's own libraries aren't the caller's files. With `libReplacement` a library can be any
        // file.
        const isExcluded = (module.module.module.isLib as boolean)
          ? !options.libReplacement
          : !(module.module.module.facts.kind === FileKind.Declaration || module.module.module.facts.kind === FileKind.Json);
        if (isExcluded || isChecked.room[i]) continue;
        const checker = program.checkerReusing(null);
        beginStackBudget(checker);
        afterFile(checker, i);
      }
    }
  }
  report.deepestStack = deepestStack[0];
  report.queries = queries[0];
  report.tasksRun = tasksRun[0];
  {
    using made = incomplete.lock();
    const x = pinned(made.unsynchronizedValue.taken());
    report.incomplete.become(x);
  }
  sharedSort_Incomplete(report.incomplete.all());
  report.incomplete.dedup((x, y) => x.equals(y));
  const unreadable = host.takeUnreadable();
  for (const item of unreadable.all()) {
    report.diagnostics.push(global(5083, [displayedPath(item.bytes())]));
  }
  report.unreadable.add(unreadable.all());
  sortAndDeduplicateWith(report.diagnostics, perFileLists);
  report.checkTime = saturatingSubU64(nanoseconds(true), checking);
  const made = timesOfFiles.lock();
  let fileIds: Lasting<[FileId, Duration][]>;
  try {
    const all: Lasting<[u32, u64][]> = pinned(made.unsynchronizedValue.taken()).all();
    fileIds = pinned(vecOf<[u32, u64]>(all)).all();
  } finally {
    made.drop();
  }
  const times: Lasting<[FileId, Duration][]> = fileIds;
  const vec = pinned(new Vec<[Pinned<Buf>, u64]>());
  vec.reserve(times.length);
  for (const time of times) {
    vec.push([Buf.of(program.files.module(time[0]).path.pretty), time[1]]);
  }
  report.timesOfFiles.become(vec);
  {
    using made = declarationFiles.lock();
    const x = pinned(made.unsynchronizedValue.taken());
    report.declarationFiles.become(x);
  }
  if (inRoom !== null) inRoom.recordFinalSize(0);
  return report.moved();
}

/** Checked files whose results are kept. */
class Outcome implements Value {
  constructor(
    /** For `finishFiles`. */
    readonly checked: Pinned<Vec<[FileId, Pinned<Checked>]>>,
    /** The files in which the native stack ran out. */
    readonly incomplete: Pinned<Vec<FileId>>,
  ) {}
}

/** The driver's record of a file's last check. */
class Visit implements Value {
  constructor(
    /** `Checker.takeUnresolvedCycle` */
    readonly unresolvedCycle: Inline<Pinned<Vec<u64>>>,
    /** Commits up to this number don't resolve `unresolvedCycle`. */
    public commitsCompared: u32,
    /** `filesDone` when the visit began. */
    public filesDone: usize,
    /** `Checker.canRecheckEarly` */
    public canRecheckEarly: boolean,
    /**
     * The visit reached a limit, but it measured variances that only the first file in program order shares. The file is
     * rechecked once when it's that, so that the last round finds them, and is left to the last round after it.
     */
    public recheckWhenFirst: boolean,
    /** `Checker::waits_for_imports` */
    public waitsForImports: boolean,
    /** `Checker::take_undecided_variances`. The file isn't rechecked before another task decides them, or it's first. */
    readonly undecidedVariances: Inline<Pinned<Vec<Sym>>>,
    /** The visit was discarded at a cycle that no commit had resolved. */
    public wasDiscardedAtCycle: boolean,
    /** The file was already rechecked early once after a visit that was discarded for another reason. */
    public wasRetriedWithoutCycle: boolean,
    /** The file was already rechecked once because all earlier files were done. */
    public wasRetriedAsFirst: boolean,
    /**
     * What the file imports, and what that imports, as far as it was not final when the visit was discarded. Without the
     * files of its own import cycle.
     */
    readonly importsAwaited: Inline<Pinned<Vec<usize>>>,
    /** The file was already rechecked once because all that it imports and all earlier files in its import cycle were done. */
    public wasRetriedBehindImports: boolean,
    /** Number of times the file was rechecked before the last round. */
    public rechecks: usize,
  ) {}

  moved(): Visit {
    return new Visit(
      this.unresolvedCycle.moved(),
      this.commitsCompared,
      this.filesDone,
      this.canRecheckEarly,
      this.recheckWhenFirst,
      this.waitsForImports,
      this.undecidedVariances.moved(),
      this.wasDiscardedAtCycle,
      this.wasRetriedWithoutCycle,
      this.wasRetriedAsFirst,
      this.importsAwaited.moved(),
      this.wasRetriedBehindImports,
      this.rechecks,
    );
  }

  become(this: Pinned<Visit>, other: Visit): void {
    this.unresolvedCycle.become(other.unresolvedCycle);
    this.commitsCompared = other.commitsCompared;
    this.filesDone = other.filesDone;
    this.canRecheckEarly = other.canRecheckEarly;
    this.recheckWhenFirst = other.recheckWhenFirst;
    this.waitsForImports = other.waitsForImports;
    this.undecidedVariances.become(other.undecidedVariances);
    this.wasDiscardedAtCycle = other.wasDiscardedAtCycle;
    this.wasRetriedWithoutCycle = other.wasRetriedWithoutCycle;
    this.wasRetriedAsFirst = other.wasRetriedAsFirst;
    this.importsAwaited.become(other.importsAwaited);
    this.wasRetriedBehindImports = other.wasRetriedBehindImports;
    this.rechecks = other.rechecks;
  }

  clone(this: Pinned<Visit>): Visit {
    return new Visit(
      this.unresolvedCycle.clone(),
      this.commitsCompared,
      this.filesDone,
      this.canRecheckEarly,
      this.recheckWhenFirst,
      this.waitsForImports,
      this.undecidedVariances.clone(),
      this.wasDiscardedAtCycle,
      this.wasRetriedWithoutCycle,
      this.wasRetriedAsFirst,
      this.importsAwaited.clone(),
      this.wasRetriedBehindImports,
      this.rechecks,
    );
  }

  static default(): Visit {
    "use inline";
    return new Visit(
      /* unresolvedCycle */ new Vec<u64>(),
      /* commitsCompared */ 0,
      /* filesDone */ 0,
      /* canRecheckEarly */ false,
      /* recheckWhenFirst */ false,
      /* waitsForImports */ false,
      /* undecidedVariances */ new Vec<Sym>(),
      /* wasDiscardedAtCycle */ false,
      /* wasRetriedWithoutCycle */ false,
      /* wasRetriedAsFirst */ false,
      /* importsAwaited */ new Vec<usize>(),
      /* wasRetriedBehindImports */ false,
      /* rechecks */ 0,
    );
  }
}

const FIRST_RECHECK_ROUND: usize = 2;

/** State that a worker with no files left waits on. */
class Activity implements Value {
  constructor(
    /** Number of workers looking for a file or running a task. */
    public active: usize,
    /** Number of workers waiting. */
    public waiting: usize,
    /** Counts commits and discards. */
    public changes: u64,
  ) {}

  moved(): Activity {
    return new Activity(this.active, this.waiting, this.changes);
  }

  static default(): Activity {
    return new Activity(0, 0, 0n);
  }
}

const ROUND: u32 = (1 << 30) + (1 << 29);

class ThrownFlagError {
  constructor(readonly error: FlagError) {}
}

class ThrownOptionUsize implements Value {
  constructor(readonly error: usize | null) {}
}

class ThrownOptionVecU8 {
  constructor(readonly error: Pinned<Buf> | null) {}
}

class ThrownVecUsize {
  constructor(readonly error: Pinned<Vec<usize>>) {}
}

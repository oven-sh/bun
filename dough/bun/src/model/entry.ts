"use on demand";
import type { Any, JSObject } from "../../../bun/rust/script.ts";
import { writeArchivesWith } from "../../rust/blobs.ts";
import { Buf, concat, listed, stripPrefixBytes, stripSuffix } from "../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, cut, isSame, kept } from "../../rust/bytes.ts";
import { hasProgramFile } from "../../rust/compiling.ts";
import { Ref, caught, failureOf, orNull, unreachable } from "../../rust/core.ts";
import { formatted, u16OfFloat, u32OfFloat, u8OfFloat, usizeOfFloat } from "../../rust/formatting.ts";
import { i32OfFloat } from "../../rust/integers.ts";
import { either } from "../../rust/lists.ts";
import { ToRef } from "../../rust/pointers.ts";
import {
  callInternal,
  classOf,
  defineProperty,
  enterOwner,
  exportOf,
  fillSlot,
  held,
  isEmpty,
  isTrue,
  isUndefined,
  itemsOf,
  joined,
  listOf,
  newObject,
  numberOf,
  slotOf,
  stringified,
  takeException,
} from "../../rust/script.ts";
import { leaveScript, refuseName } from "../../rust/sockets.ts";
import { systemDirectory } from "../../rust/system.ts";
import {
  beforeExit,
  beforePrinting,
  fitsPattern,
  hasItems,
  hasMembers,
  hasText,
  isCloseTo,
  isOfKind,
  setConsoleDepth,
  takeOverErrors,
  whileBusy,
  willTranspile,
} from "../../rust/testing.ts";
import { narrowUnits, textOfUtf8 } from "../../rust/texts.ts";
import { Vec, filled, mappedList, pinned, vecOf } from "../../rust/vec.ts";
import { Ordered, bitOf, copyOver, floatOf, i64, int, latin1, letters, subarray, u64, wrapI64, wrapU64 } from "dough";
import {
  AnyServer,
  Archive,
  BunTest,
  BunTest__shouldGenerateCodeCoverage,
  Bun__Jest__createTestModuleObject,
  Bun__Jest__createVitestModuleObject,
  Bun__transpileVirtualModule,
  ByteRangeMapping__findExecutedLines,
  ByteRangeMapping__generate,
  ContentsKind,
  Execution,
  Expect,
  ExpectAny,
  ExpectAnything,
  ExpectArrayContaining,
  ExpectCustomAsymmetricMatcher,
  ExpectMatcherUtils,
  ExpectObjectContaining,
  ExpectPromise,
  ExpectStringContaining,
  ExpectStringMatching,
  GRAPH_FLAG,
  GitSubprocess,
  Handler,
  INHERITED,
  IS_LOADED,
  IS_PROMPTING,
  IS_READ_ASIDE,
  IS_WORKER,
  JSBundleCompletionTask,
  JSBundlerPlugin__addError,
  JSBundlerPlugin__answerCancelled,
  JSBundlerPlugin__onDefer,
  JSBundlerPlugin__onLoadAsync,
  JSBundlerPlugin__onResolveAsync,
  JSMock__isInPreload,
  JestRunner,
  KnownKind,
  LifecycleScriptSubprocess,
  Load,
  LoadDeferred,
  OF_MACROS,
  OfHttpContextHandlerFalse,
  OfHttpContextHandlerTrue,
  OfPostgresSQLConnection,
  PendingReloadEvent,
  PostgresSQLConnection,
  Process,
  RUNS_MACROS,
  Resolve,
  RunTestsTask,
  SourceMapStore,
  ThrownResolverErrorError,
  ThrownRuntimeErrorError,
  UncheckedKind,
  WORKER_LIVE_COUNT,
  build,
  buildCommand,
  bunTestCloneActiveStrong,
  checkProjectBefore,
  cliStart,
  commandGet,
  consoleOnBeforePrint,
  consolePrintAsymmetricMatcher,
  createHtmlBundle,
  emitMemoryVisualizerMessageTimer,
  entryPointLoadFailed,
  errorErrNameName,
  errorFromJscErrorError,
  flagsAsymmetricMatcherConstructorType,
  flagsNot,
  flagsPromise_189,
  handleTopLevelTestErrorBeforeJavascriptStart,
  handlerServerIdentity,
  maybeWatchFile,
  onComplete,
  optionsForMacros,
  replCommandExec,
  retroactivelyReportDiscoveredTests,
  runCommandCheckMain,
  runtimeErrorErrorName as errorName,
  testCommandExec,
  transpileFile,
  useGraphDescriptor,
  virtualMachineDebugger,
  virtualMachineGet,
  virtualMachineUncaughtException,
  virtualMachineUnhandledRejection,
  watching,
} from "../ahead.ts";
import { INDEX_INVALID } from "../ast/base.ts";
import type { ImportRecord } from "../ast/import-record.ts";
import { type AstRef, DEFAULT_LOG_LEVEL, Kind0, type Level, Log } from "../ast/index.ts";
import { type AstSymbol, AstSymbolMap } from "../ast/symbol.ts";
import { ServerIdentity } from "../boringssl/index.ts";
import { runNoCompiledProgramOnThisThread } from "../bun-core/code-generation.ts";
import { ThrownJsError } from "../bun-core/global.ts";
import { enableAnsiColorsStdout, name, sourceSetInit } from "../bun-core/output.ts";
import { CoreString, type Utf8Bytes, utf8BytesSlice } from "../bun-core/string/index.ts";
import { TIMESPEC_EPOCH, Timespec, TimespecMockMode, VecU8AsWrite, argv, argvIter, fdCwd, ordinalFromZeroBased } from "../bun-core/util.ts";
import { DeferredBatch } from "../bundler/deferred-batch-task.ts";
import type { Result } from "../bundler/parse-task.ts";
import { ArrayHashMap, AutoContext } from "../collections/array-hash-map.ts";
import { dropLoad, dropLoadAnswered, dropParseTaskResult, dropWebcoreTypesBlob } from "../common/members.ts";
import { ThrownPrintErr } from "../common/records.ts";
import { handleRootError } from "../crash-handler/index.ts";
import { MinifyOptions, ParserOptions, StyleAttribute, StyleSheet, type StylesheetExtra, type ToCssResult } from "../css/css-parser.ts";
import {
  ThrownErrMinifyErrorKind,
  ThrownErrParserError,
  ThrownErrPrinterErrorKind,
  minifyErrorKindFmt,
  parserErrorFmt,
  printerErrorKindFmt,
} from "../css/error.ts";
import { ImportInfo, PrinterOptions } from "../css/printer.ts";
import { type Browsers, Targets, featuresDefault } from "../css/targets.ts";
import { DotEnvBehavior, HAS_NO_CLEAR_SCREEN_CLI_FLAG, Loader as EnvLoader } from "../dotenv/env-loader.ts";
import {
  context2,
  releaseUnrun,
  releaseUnrun_Load,
  releaseUnrun_LoadAnswered,
  releaseUnrun_ParseTaskResult,
} from "../event-loop/concurrent-task.ts";
import { type EventLoopTimer, Tag } from "../event-loop/event-loop-timer.ts";
import type { SecurityScanSubprocess } from "../install/package-manager/security-scanner.ts";
import { type IoEvent, type Owner, PollTag } from "../io/owner.ts";
import { install } from "../io/parent-death-watchdog.ts";
import { Invocation } from "../js-parser-jsc/macro.ts";
import { isInKnownPackage } from "../js-parser/lower/defer-requires.ts";
import {
  entryModuleKey,
  findEntryPointBySourcePath,
  refusesStartOfWorkerAt,
  runsWorkerFromDiskApart,
  runsWorkerOfTextApart,
} from "../jsc/compiled-program.ts";
import { JscFormatter } from "../jsc/console-object.ts";
import { type JscErrorError, ThrownJscErrorError } from "../jsc/error.ts";
import { HotReloadTask, enableHotModuleReloading } from "../jsc/hot-reloader.ts";
import type { WrapperGuard } from "../jsc/index.ts";
import { jsGlobalObjectJsThreadOfCaller } from "../jsc/job.ts";
import { Status, jsPromiseResult, jsPromiseSetHandled, jsPromiseStatus } from "../jsc/jspromise.ts";
import { jsValueAsClassRef } from "../jsc/jsvalue.ts";
import { enableWatchModeSignals, isEmittingWatchKillSignal, setWatchKillSignal } from "../jsc/posix-signal-handle.ts";
import { PROXY_ENV_KEYS } from "../jsc/rare-data.ts";
import type { ResolvedSource } from "../jsc/resolved-source.ts";
import { ResolveMode, VirtualMachine, isBunTest } from "../jsc/virtual-machine.ts";
import { ThrownWebWorkerUnresolved, UnresolvedKind, resolveEntryPointSpecifier } from "../jsc/web-worker.ts";
import { Blob } from "../jsc/webcore-types.ts";
import { cowDeref_U8s } from "./alloc/borrow.ts";
import type { Rc } from "./alloc/rcs/rc.ts";
import { forget } from "./bundler/bundle-v2/bv2-impl/api.ts";
import { exit } from "./core.ts";
import { errorWriter, flush } from "./core/output.ts";
import { EncodedSlice, cloneUtf8, ofText, string_TextOf } from "./core/string.ts";
import { reloadProcess } from "./core/util.ts";
import { mapOfBundle, text as entryTestExportsText } from "./entry/test-exports.ts";
import { lookAtOthers } from "./io/posix-event-loop.ts";
import { serve, tellAnswers } from "./js-parser-jsc.ts";
import { isCompiledModule } from "./jsc/compiled-program.ts";
import { toJsHostCall } from "./jsc/host-fn.ts";
import { forceReloadIfDue } from "./jsc/hot-reloader.ts";
import { bunVm } from "./jsc/js-global-object.ts";
import { JSVALUE_ZERO, type JSValue, ThrownJSValue, jsValueAny, jsValueOf } from "./jsc/js-value.ts";
import { valueOf } from "./jsc/webcore-types.ts";
import { takeFilesOf } from "./runtime/cli/run-command.ts";
import { loadProgramFile } from "./runtime/cli/run-compiled.ts";
import { virtualMachineAutoTickActive, virtualMachineIsEventLoopAlive } from "./runtime/test-runner.ts";
import { writeFileWithSourceDestination } from "./runtime/webcore/blob.ts";
import { fromExecutable } from "./standalone-graph.ts";
import { LocalKey } from "./std/thread/local.ts";
import { type UsSocketT, tell, tell_ChannelChannel } from "./uws-sys/us-socket.ts";
import { HotReload } from "../options-types/context.ts";
import { isBunStandaloneFilePath } from "../options-types/index.ts";
import { Jsx, JsxRuntime, type Loader as SchemaLoader, LoaderMap, type SourceMapMode, StringMap, Target, TransformOptions } from "../options-types/schema.ts";
import { Path, withoutTrailingSep } from "../paths/index.ts";
import { GenericPath } from "../paths/path.ts";
import { RefPtr } from "../ptr/index.ts";
import { FileSystem } from "../resolver/index.ts";
import type { ProcessHandle } from "../runtime/cli/filter-run.ts";
import type { PipeReader } from "../runtime/cli/multi-run.ts";
import type { Unchecked } from "../runtime/cli/run-command.ts";
import type { Worker } from "../runtime/cli/test/parallel/worker.ts";
import { fold } from "../runtime/dispatch.ts";
import type { RuntimeErrorError } from "../runtime/error.ts";
import type { TestRunner } from "../runtime/test-runner/jest.ts";
import type { ViWait } from "../runtime/test-runner/vi-wait.ts";
import { frontOf } from "../runtime/typescript-front.ts";
import { WriteFileOptions } from "../runtime/webcore/blob.ts";
import { SourceContentHandling } from "../sourcemap/index.ts";
import { rusageZeroed } from "../spawn-sys/spawn-process.ts";
import type { PendingExit } from "../spawn/process.ts";
import { JSMySQLConnection } from "../sql-jsc/mysql/jsmy-sqlconnection.ts";
import { isBusy, isBusy_JSMySQLConnection, onConnectionTimeout, onMaxLifetimeTimeout } from "../sql-jsc/shared/connection-timers.ts";
import { StandaloneModuleGraph } from "../standalone-graph/compiled-program.ts";
import { ThrownStandaloneGraphErrorError } from "../standalone-graph/error.ts";
import { ThrownSysErrorError } from "../sys/error.ts";
import { File } from "../sys/file.ts";
import { O_CLOEXEC, RDONLY } from "../sys/index.ts";
import {
  OfRefPtrHandlerJSMySQLConnectionFalse,
  OfRefPtrHandlerJSMySQLConnectionTrue,
  OfRefPtrHandlerPostgresSQLConnectionFalse,
  OfRefPtrHandlerPostgresSQLConnectionTrue,
  RefPtrHandler,
  type SocketOwnerRef,
} from "../uws-sys/index.ts";
import { newSocketHandlerFrom } from "../uws-sys/socket.ts";
import { SocketKind } from "../uws-sys/socket-kind.ts";
import { WatcherImplWatcher } from "../watcher/watcher.ts";

const SCRIPT_RESOLVE_TABLE: Inline<Lasting<ResolveMode[]>, 5> = [
  ResolveMode.Esm,
  ResolveMode.Esm,
  ResolveMode.EsmResolve,
  ResolveMode.Require,
  ResolveMode.RequireResolve,
];

const AT_FIRST: Unchecked | null = null;

let UNCHECKED_HERE: PerThread<Pinned<LocalKey<Unchecked | null>> | null> = null;

export function UNCHECKED(): Pinned<LocalKey<Unchecked | null>> {
  return (UNCHECKED_HERE ??= pinned(new LocalKey<Unchecked | null>(AT_FIRST)));
}

/** Where the entries of a hash table are */
export class Places implements Value {
  constructor(
    /** The number of the entry, counted from 1, under the bits of its hash that do not say where the slot is */
    public slots: Lasting<u32[]>,
    public hashes: Lasting<u32[]>,
    public count: u32,
  ) {}

  moved(): Places {
    return new Places(this.slots, this.hashes, this.count);
  }

  become(this: Pinned<Places>, other: Places): void {
    this.slots = other.slots;
    this.hashes = other.hashes;
    this.count = other.count;
  }

  clone(this: Pinned<Places>): Places {
    const all = pinned(new Vec<u32>());
    all.add(this.slots);
    all.add(this.hashes);
    const at = this.slots.length;
    const slots = subarray(all.room, 0, at);
    const hashes = subarray(all.room, at, all.length);
    return new Places(slots, hashes, this.count);
  }

  /** A copy that is no larger than it has to be */
  compact(this: Pinned<Places>): Places {
    const it = pinned(Places.new());
    it.reserve(this.count);
    for (let i = 0; i < this.count; i++) it.addFolded(this.hashes[i]);
    return it.moved();
  }

  /** Of one that nothing uses any more */
  takeRoomOf(this: Pinned<Places>, other: Pinned<Places>): void {
    if (this.count !== 0 || other.slots.length > 1 << 16) return;
    other.clear();
    this.become(other);
  }

  static new(): Places {
    return new Places(/* slots */ [], /* hashes */ [], /* count */ 0);
  }

  find(this: Pinned<Places>, hash: u64, isIt: (a: usize) => boolean): usize | null {
    "use inline";
    if (this.slots.length === 0) return null;
    const hash2 = folded(hash);
    const mask = (this.slots.length - 1) >>> 0;
    let at: u32 = (hash2 & mask) >>> 0;
    for (;;) {
      const slot = this.slots[at];
      if (slot === 0) return null;
      if ((slot ^ hash2) >>> 0 <= mask && isIt(((slot & mask) >>> 0) - 1)) return ((slot & mask) >>> 0) - 1;
      at = ((at + 1) & mask) >>> 0;
    }
  }

  /** The slot that has the entry `wanted`, or none if that is 0 */
  slotWith(this: Pinned<Places>, hash: u32, wanted: u32): usize {
    "use inline";
    const mask = (this.slots.length - 1) >>> 0;
    let at: u32 = (hash & mask) >>> 0;
    while ((this.slots[at] & mask) >>> 0 !== wanted) at = ((at + 1) & mask) >>> 0;
    return at;
  }

  filledBy(this: Pinned<Places>, hash: u32, i: u32): u32 {
    "use inline";
    return ((hash & ~(this.slots.length - 1)) | (i + 1)) >>> 0;
  }

  reserve(this: Pinned<Places>, more: usize): void {
    let size = Math.max(this.slots.length, 8);
    while ((this.count + more) * 2 > size) size *= 2;
    if (more > 0 && size > this.slots.length) this.growTo(size);
  }

  grow(this: Pinned<Places>): void {
    "use inline";
    this.growTo(Math.max(this.slots.length * 2, 8));
  }

  private growTo(this: Pinned<Places>, size: usize): void {
    "use noinline";
    const list = pinned(vecOf(filled<u32>(size + Math.trunc(size / 2), 0)));
    const slots = subarray(list.room, 0, size);
    const hashes = subarray(list.room, size, list.length);
    copyOver(hashes, 0, this.hashes);
    this.slots = slots;
    this.hashes = hashes;
    const end = this.count;
    for (let i = 0; i < end; i++) {
      const hash = this.hashes[i];
      this.slots[this.slotWith(hash, 0)] = this.filledBy(hash, i);
    }
  }

  add(this: Pinned<Places>, hash: u64): usize {
    if (this.count === this.hashes.length) this.grow();
    return this.addFolded(folded(hash));
  }

  private addFolded(this: Pinned<Places>, hash2: u32): usize {
    "use inline";
    const i = this.count;
    this.hashes[i] = hash2;
    this.slots[this.slotWith(hash2, 0)] = this.filledBy(hash2, i);
    this.count = (i + 1) >>> 0;
    return i;
  }

  remove(this: Pinned<Places>, i: usize): void {
    const mask = (this.slots.length - 1) >>> 0;
    let hole: u32 = this.slotWith(this.hashes[i], ((i >>> 0) + 1) >>> 0) >>> 0;
    let at: u32 = ((hole + 1) & mask) >>> 0;
    while (this.slots[at] !== 0) {
      const home = (this.hashes[((this.slots[at] & mask) >>> 0) - 1] & mask) >>> 0;
      if (((at - home) & mask) >>> 0 >= ((at - hole) & mask) >>> 0) {
        this.slots[hole] = this.slots[at];
        hole = at;
      }
      at = ((at + 1) & mask) >>> 0;
    }
    this.slots[hole] = 0;
    this.count = (this.count - 1) >>> 0;
    if (i >>> 0 !== this.count) {
      const hash = this.hashes[this.count];
      this.slots[this.slotWith(hash, (this.count + 1) >>> 0)] = this.filledBy(hash, i >>> 0);
      this.hashes[i] = hash;
    }
  }

  clear(this: Pinned<Places>): void {
    "use inline";
    if (this.count > 0) this.clearSlots();
  }

  private clearSlots(this: Pinned<Places>): void {
    const count = this.count;
    if (count * 32 > this.slots.length) this.slots.fill(0);
    else for (let i = 0; i < count; i++) this.slots[this.slotWith(this.hashes[i], i + 1)] = 0;
    this.count = 0;
  }
}

const enum CssOutcomeKind {
  Code,
  Logged,
  Failed,
  Unprintable,
}
type CssOutcome =
  | { readonly kind: CssOutcomeKind.Code; readonly value: Pinned<Buf> }
  | { readonly kind: CssOutcomeKind.Logged; readonly value: Log }
  | { readonly kind: CssOutcomeKind.Failed; readonly value: string }
  | { readonly kind: CssOutcomeKind.Unprintable };

export function cssTest(source: Bytes, browsers: Browsers | null, flags: u8, minify: boolean): CssOutcome {
  const log = Log.init();
  const parserOptions = pinned(ParserOptions.default(log));
  parserOptions.flags = parserOptions.flags | flags;
  const importRecords = pinned(new Vec<Pinned<ImportRecord>>());
  const parsed = caught(
    (): [Pinned<StyleSheet>, StylesheetExtra] => StyleSheet.parse(source, parserOptions, importRecords, INDEX_INVALID),
    ThrownErrParserError,
  );
  if (parsed instanceof ThrownErrParserError) {
    const err = parsed.error;
    const text = `parsing failed: ${formatted(f => parserErrorFmt(err.kind, f))}`;
    if (log.hasErrors()) return { kind: CssOutcomeKind.Logged, value: log };
    return { kind: CssOutcomeKind.Failed, value: text };
  }
  const it: [Pinned<StyleSheet>, StylesheetExtra] = parsed as [Pinned<StyleSheet>, StylesheetExtra];
  const stylesheet: Pinned<StyleSheet> = it[0];
  const extra: StylesheetExtra = it[1];
  const minifyOptions = pinned(MinifyOptions.default());
  minifyOptions.targets.browsers = browsers === null ? null : browsers.copy();
  const result = failureOf(() => stylesheet.minify(minifyOptions, extra), ThrownErrMinifyErrorKind);
  if (result instanceof ThrownErrMinifyErrorKind) {
    const err = result.error;
    return { kind: CssOutcomeKind.Failed, value: `${formatted(f => minifyErrorKindFmt(err.kind, f))}` };
  }
  const symbols = pinned(AstSymbolMap.initList(new Vec<Pinned<Vec<Pinned<AstSymbol>>>>()));
  const localNames = pinned(ArrayHashMap.default2<AstRef, Bytes, AutoContext, typeof AutoContext>(AutoContext));
  const base = pinned(PrinterOptions.defaultDefault());
  const options = pinned(
    new PrinterOptions(
      minify,
      base.projectRoot,
      new Targets(browsers === null ? null : browsers.copy(), featuresDefault(), featuresDefault()),
      base.pseudoClasses,
      base.indent,
    ),
  );
  const imports = ImportInfo.initOutsideOfBundler(importRecords.all());
  const result2 = caught((): ToCssResult => stylesheet.toCss(options, imports, localNames, symbols), ThrownErrPrinterErrorKind);
  if (!(result2 instanceof ThrownErrPrinterErrorKind)) return { kind: CssOutcomeKind.Code, value: (result2 as ToCssResult).code };
  const err = result2.error;
  return { kind: CssOutcomeKind.Failed, value: `${formatted(f => printerErrorKindFmt(err.kind, f))}` };
}

export function cssAttributeTest(source: Bytes, browsers: Browsers | null, minify: boolean): CssOutcome {
  const targets = pinned(new Targets(browsers === null ? null : browsers.copy(), featuresDefault(), featuresDefault()));
  const log = Log.init();
  const parserOptions = pinned(ParserOptions.default(log));
  const importRecords = pinned(new Vec<Pinned<ImportRecord>>());
  const result = caught(
    (): Pinned<StyleAttribute> => StyleAttribute.parse(source, parserOptions, importRecords, INDEX_INVALID),
    ThrownErrParserError,
  );
  if (result instanceof ThrownErrParserError) {
    const err = result.error;
    const text = `parsing failed: ${formatted(f => parserErrorFmt(err.kind, f))}`;
    if (log.hasAny()) return { kind: CssOutcomeKind.Logged, value: log };
    return { kind: CssOutcomeKind.Failed, value: text };
  }
  const attribute: Pinned<StyleAttribute> = result as Pinned<StyleAttribute>;
  const imports = ImportInfo.initOutsideOfBundler(importRecords.all());
  let toCssResult: ToCssResult | ThrownPrintErr;
  {
    const base = pinned(PrinterOptions.defaultDefault());
    toCssResult = attribute.toCss(new PrinterOptions(minify, base.projectRoot, targets.copy(), base.pseudoClasses, base.indent), imports);
  }
  if (!(toCssResult instanceof ThrownPrintErr)) return { kind: CssOutcomeKind.Code, value: (toCssResult as ToCssResult).code };
  return { kind: CssOutcomeKind.Unprintable };
}

export function runCommand(): void {
  "use gate";
  sourceSetInit(1, 2);
  install();
  cliStart();
  exit(0);
}

/** For a worker, and for an image */
export function carryFiles(): void {
  if (fromExecutable() === null && hasProgramFile()) {
    const iterator = argvIter(argv());
    let number2: Bytes | null = null;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      const rest = stripPrefixBytes(next, GRAPH_FLAG);
      if (rest !== null) {
        number2 = rest;
        break;
      }
    }
    if (number2 !== null) useGraphDescriptor(number2);
    else caught(() => loadProgramFile(), ThrownStandaloneGraphErrorError);
  }
  const graph = StandaloneModuleGraph.getRef();
  if (graph !== null) takeFilesOf(graph);
}

export function flushOutput(): void {
  "use inline";
  flush();
}

export function runSocket(socket: Pinned<UsSocketT>, event: u8, code: i32, data: Bytes): void {
  const kind = socket.getKind();
  if (event === 9) {
    checkName(socket);
    return;
  }
  if (kind === SocketKind.HttpClient) {
    tell(socket, event, code, data, Handler, OfHttpContextHandlerFalse);
    return;
  }
  if (kind === SocketKind.HttpClientTls) {
    tell(socket, event, code, data, OfHttpContextHandlerTrue, OfHttpContextHandlerTrue);
    return;
  }
  runSocketHere(socket, event, code, data);
}

function runSocketHere(socket: Pinned<UsSocketT>, event: u8, code: i32, data: Bytes): void {
  "use alone";
  switch (socket.getKind()) {
    case SocketKind.Postgres:
      tell(socket, event, code, data, RefPtrHandler, OfRefPtrHandlerPostgresSQLConnectionFalse);
      return;
    case SocketKind.PostgresTls:
      tell(socket, event, code, data, RefPtrHandler, OfRefPtrHandlerPostgresSQLConnectionTrue);
      return;
    case SocketKind.Mysql:
      tell(socket, event, code, data, RefPtrHandler, OfRefPtrHandlerJSMySQLConnectionFalse);
      return;
    case SocketKind.MysqlTls:
      tell(socket, event, code, data, RefPtrHandler, OfRefPtrHandlerJSMySQLConnectionTrue);
      return;
    case SocketKind.Dynamic:
      tell_ChannelChannel(socket, event, code, data);
      return;
    default:
      unreachable();
  }
}

function folded(hash: u64): u32 {
  "use inline";
  return int(wrapU64(hash * 0x9e3779b97f4a7c15n) >> 32n);
}

function checkName(socket: Pinned<UsSocketT>): void {
  const ssl = socket.ssl;
  const wire = socket.wire;
  if (!(ssl !== null && wire !== null)) return;
  const kind = socket.getKind();
  let verdict: ServerIdentity | null;
  switch (kind) {
    case SocketKind.HttpClientTls:
      verdict = handlerServerIdentity(newSocketHandlerFrom(socket), ssl);
      break;
    case SocketKind.PostgresTls:
      verdict = socket.extPtr<SocketOwnerRef<PostgresSQLConnection, true>>()!.withOwnerServerIdentity(it => it.value.serverIdentity(ssl));
      break;
    case SocketKind.MysqlTls:
      verdict = socket.extPtr<SocketOwnerRef<JSMySQLConnection, true>>()!.withOwnerServerIdentity(it => it.value.serverIdentity(ssl));
      break;
    default:
      verdict = null;
  }
  if (verdict === ServerIdentity.Rejected) refuseName(wire);
}

export function runTimer(timer: Pinned<EventLoopTimer>): void {
  const now = Timespec.now(TimespecMockMode.ForceRealTime);
  const vm = virtualMachineGet();
  switch (timer.tag) {
    case Tag.PostgresSQLConnectionTimeout:
      onConnectionTimeout(
        RefPtr.initRef(PostgresSQLConnection.fromTimerPtr(timer), OfPostgresSQLConnection),
        OfPostgresSQLConnection,
        isBusy,
      );
      return;
    case Tag.PostgresSQLConnectionMaxLifetime:
      onMaxLifetimeTimeout(
        RefPtr.initRef(PostgresSQLConnection.fromMaxLifetimeTimerPtr(timer), OfPostgresSQLConnection),
        OfPostgresSQLConnection,
        isBusy,
      );
      return;
    case Tag.MySQLConnectionTimeout:
      onConnectionTimeout(
        RefPtr.initRef(JSMySQLConnection.fromTimerPtr(timer), JSMySQLConnection),
        JSMySQLConnection,
        isBusy_JSMySQLConnection,
      );
      return;
    case Tag.MySQLConnectionMaxLifetime:
      onMaxLifetimeTimeout(
        RefPtr.initRef(JSMySQLConnection.fromMaxLifetimeTimerPtr(timer), JSMySQLConnection),
        JSMySQLConnection,
        isBusy_JSMySQLConnection,
      );
      return;
    case Tag.BunTest: {
      const activeStrong = bunTestCloneActiveStrong();
      let rc: Pinned<Rc<BunTest, BunTest>> | null;
      if (activeStrong !== null) {
        activeStrong.it.value.timer.owner = activeStrong.it.value;
        activeStrong.it.value.timer.value.owner = activeStrong.it.value.timer;
        if (activeStrong.it.value.timer.value === timer) {
          rc = activeStrong;
        } else {
          activeStrong.drop();
          rc = null;
        }
      } else {
        rc = null;
      }
      if (rc !== null) {
        using file = rc;
        BunTest.bunTestTimeoutCallback(file, now, vm);
        return;
      }
      return;
    }
    case Tag.DevServerSweepSourceMaps:
      SourceMapStore.sweepWeakRefs(timer, now);
      return;
    case Tag.DevServerMemoryVisualizerTick:
      emitMemoryVisualizerMessageTimer(timer);
      return;
    case Tag.ViWait: {
      let result: true | ThrownJsError;
      try {
        (timer.owner as ViWait).onTimerFire(now, vm);
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownJsError)) throw e;
        result = e;
      }
      fold(result);
      return;
    }
    default:
      unreachable();
  }
}

export function runIo(owner: Owner, event: IoEvent): void {
  const it = owner.ptr;
  switch (owner.tag) {
    case PollTag.Process: {
      const process = it as Process | null;
      const usage = rusageZeroed();
      const usage2: Gc<Ref<i64>> = new Ref<i64>(usage);
      const exit = process!.waitPosix(false, usage2);
      let pendingExit: PendingExit | null;
      if (exit !== null) {
        pendingExit = exit;
      } else {
        const made = RefPtr.initRef_2(process, Process.rcAssertValid, Process.rcRef);
        try {
          pendingExit = Process.rewatchOrReap(made, usage2);
        } finally {
          made.drop(Process);
        }
      }
      if (pendingExit !== null) {
        pendingExit.dispatch(usage2.value);
        return;
      }
      return;
    }
    case PollTag.LifecycleScript:
      LifecycleScriptSubprocess.onIo(it as LifecycleScriptSubprocess | null, owner.kind, event);
      return;
    case PollTag.FilterRunHandle:
      (it as ProcessHandle | null)!.read(owner.kind, event);
      return;
    case PollTag.MultiRunPipeReader:
      (it as PipeReader | null)!.read(event);
      return;
    case PollTag.TestParallelWorker:
      (it as Worker | null)!.onIo(owner.kind, event);
      return;
    case PollTag.InstallGit: {
      const made = RefPtr.initRef(it as GitSubprocess | null, GitSubprocess);
      try {
        GitSubprocess.onIo(made, owner.kind, event);
        return;
      } finally {
        made.drop(GitSubprocess);
      }
    }
    case PollTag.SecurityScanReader:
      (it as SecurityScanSubprocess | null)!.onIo(event);
      return;
    case PollTag.SecurityScanWriter:
      (it as SecurityScanSubprocess | null)!.onWriterIo(event);
      return;
    default:
      unreachable();
  }
}

export function entryDispatch_DeferredBatch(task: DeferredBatch): void {
  "use alone";
  if (!enterOwner(DeferredBatch.context(task))) {
    DeferredBatch.releaseUnrun(task);
    return;
  }
  task.runOnJsThread();
}

export function entryDispatch_HotReloadTask(task: Gc<Ref<HotReloadTask>>): void {
  "use alone";
  if (!enterOwner(context2(task))) return;
  HotReloadTask.run(virtualMachineGet());
}

export function entryDispatch_Invocation(task: Invocation): void {
  "use alone";
  if (!enterOwner(task.context())) return;
  const localkey = RUNS_MACROS();
  const runsMacros = localkey.value;
  localkey.value = true;
  Invocation.run(task, virtualMachineGet());
  const localkey2 = RUNS_MACROS();
  localkey2.value = runsMacros;
  tellAnswers();
}

export function entryDispatch_JSBundleCompletionTask(task: Pinned<JSBundleCompletionTask>): void {
  "use alone";
  if (!enterOwner(task.boxedTaskContext())) {
    releaseUnrun(task, JSBundleCompletionTask);
    return;
  }
  failureOf(() => JSBundleCompletionTask.onComplete(task), ThrownJsError);
}

export function entryDispatch_Load(task: Load): void {
  "use alone";
  let taskLives = true;
  try {
    if (!enterOwner(task.context())) {
      taskLives = false;
      releaseUnrun_Load(task);
      return;
    }
    taskLives = false;
    Load.runOnJsThread(task);
    return;
  } finally {
    if (taskLives) dropLoad(task);
  }
}

export function entryDispatch_LoadAnswered(task: Load): void {
  "use alone";
  let taskLives = true;
  try {
    if (!enterOwner(task.context2())) {
      taskLives = false;
      releaseUnrun_LoadAnswered(task);
      return;
    }
    taskLives = false;
    task.run();
    return;
  } finally {
    if (taskLives) dropLoadAnswered(task);
  }
}

export function entryDispatch_LoadDeferred(task: LoadDeferred): void {
  "use alone";
  if (!enterOwner(LoadDeferred.context(task))) return;
  task.run();
}

export function entryDispatch_ParseTaskResult(task: Pinned<Result>): void {
  "use alone";
  let taskLives = true;
  try {
    if (!enterOwner(task.context())) {
      taskLives = false;
      releaseUnrun_ParseTaskResult(task);
      return;
    }
    taskLives = false;
    onComplete(task);
    return;
  } finally {
    if (taskLives) dropParseTaskResult(task);
  }
}

export function entryDispatch_PendingReloadEvent(task: Pinned<PendingReloadEvent>): void {
  "use alone";
  if (!enterOwner(PendingReloadEvent.context(task))) return;
  task.run();
}

export function entryDispatch_Resolve(task: Resolve): void {
  "use alone";
  if (!enterOwner(task.context())) {
    releaseUnrun(task, Resolve);
    return;
  }
  Resolve.runOnJsThread(task);
}

export function entryDispatch_ResolveAnswered(task: Resolve): void {
  "use alone";
  if (!enterOwner(task.context2())) return;
  task.run();
}

export function entryDispatch_RunTestsTask(task: Gc<Ref<RunTestsTask>>): void {
  "use alone";
  if (!enterOwner(context2(task))) return;
  fold(failureOf(() => RunTestsTask.getCall(task), ThrownJsError));
}

/** The script may have gone elsewhere. */
export function followDirectory(): void {
  const now = systemDirectory();
  if (now.length === 0) return;
  let fs: Pinned<FileSystem> | ThrownResolverErrorError;
  try {
    fs = FileSystem.init(now)!;
  } catch (e) {
    if (!(e instanceof ThrownResolverErrorError)) throw e;
    fs = e;
  }
  if (!(fs instanceof ThrownResolverErrorError) && !isSame(withoutTrailingSep(fs.topLevelDir()), withoutTrailingSep(now))) {
    const buffer = pinned(concat(withoutTrailingSep(now), letters("/")));
    fs.setTopLevelDir(buffer.bytes());
  }
}

/** `Bun__setEnvValue`, when it matters */
function followProxies(): void {
  const virtualmachine = virtualMachineGet();
  const map = virtualmachine.transpiler.env!.map;
  for (const name of PROXY_ENV_KEYS) {
    const value = callInternal("variable", [latin1(name)]);
    if (isUndefined(value)) map.remove(name);
    else map.put(name, utf8BytesSlice(ofText(stringified(value)).toUtf8()));
  }
}

/**
 * The path, or what is to be thrown
 * `from` is a folder if it ends with "/."
 */
export function scriptResolve(name: string, from: string, mode: u8): Any {
  "use gate";
  const localkey = IS_LOADED();
  localkey.value = true;
  const mode2 = SCRIPT_RESOLVE_TABLE[mode];
  const vm = virtualMachineGet();
  const query = CoreString.EMPTY();
  const cache = vm.transpiler.resolver.opts.globalCache;
  const name2 = ofText(name);
  const fromOfText = ofText(from);
  const folder: Bytes | null = stripSuffix(utf8BytesSlice(fromOfText.toUtf8()), "/.");
  let found: CoreString | ThrownJSValue | ThrownJsError;
  if (folder !== null) {
    const folder2 = cloneUtf8(folder.length === 0 ? letters("/") : folder);
    found = caught(
      (): CoreString | ThrownJSValue => VirtualMachine.resolveWithoutOnResolve(name2, folder2, query, mode2, cache, false),
      ThrownJsError,
    );
  } else {
    found = caught(
      (): CoreString | ThrownJSValue => VirtualMachine.resolveWithoutOnResolve(name2, fromOfText, query, mode2, cache, true),
      ThrownJsError,
    );
  }
  if (!(found instanceof ThrownJsError) && !(found instanceof ThrownJSValue)) {
    const path = found as CoreString;
    return joined(string_TextOf(path), string_TextOf(query));
  }
  if (!(found instanceof ThrownJsError) && found instanceof ThrownJSValue) {
    const error = found.error;
    return jsValueAny(error);
  }
  return takeException();
}

/** What a worker has to know of the command line, as lists of texts */
export function directsTranspiler(it: Pinned<TransformOptions>): boolean {
  const define = it.define;
  const hasTable = (define !== null && define.keys.length !== 0) || (it.loaders !== null && it.loaders.extensions.length !== 0);
  const jsx = it.jsx;
  let hasJsx: boolean;
  if (jsx !== null) {
    const isUsual = jsx.runtime === JsxRuntime.Automatic && jsx.development && !jsx.sideEffects;
    hasJsx = !isUsual || jsx.factory.length !== 0 || jsx.fragment.length !== 0 || jsx.importSource.length !== 0;
  } else {
    hasJsx = false;
  }
  const directsResolver = it.mainFields.length !== 0 || it.extensionOrder.length !== 0 || it.preserveSymlinks === true;
  return (
    hasTable ||
    hasJsx ||
    directsResolver ||
    it.drop.length !== 0 ||
    it.featureFlags.length !== 0 ||
    it.tsconfigOverride !== null ||
    it.ignoreDceAnnotations
  );
}

function remap(given: Lasting<Any[]>): Any {
  "use gate";
  const line = ordinalFromZeroBased(i32OfFloat(numberOf(given[1])));
  const column = ordinalFromZeroBased(i32OfFloat(numberOf(given[2])));
  const path = ofText(stringified(given[0]));
  const path2 = path.toUtf8();
  const found = bunVm().resolveSourceMapping(utf8BytesSlice(path2), line, column, SourceContentHandling.SourceContents);
  if (found !== null) {
    const displaySourceUrlIfNeeded = found.displaySourceUrlIfNeeded(utf8BytesSlice(path2));
    const file: Any | null =
      displaySourceUrlIfNeeded !== null ? (textOfUtf8(utf8BytesSlice(displaySourceUrlIfNeeded.toUtf8())) as Any) : null;
    const at = found.mapping.original.lines as Any;
    const foundAt = found.mapping.original.columns as Any;
    const utf8Bytes = found.getSourceCode(utf8BytesSlice(path2));
    const code: Any | null = utf8Bytes !== null ? (textOfUtf8(utf8BytesSlice(utf8Bytes)) as Any) : null;
    return listOf([at, foundAt, file ?? undefined, code ?? undefined]);
  }
  return undefined;
}

function described(result: Pinned<ResolvedSource> | ThrownJSValue): Any {
  let resolvedSource: Pinned<ResolvedSource> | ThrownJSValue;
  try {
    resolvedSource = result;
  } catch (e) {
    if (!(e instanceof ThrownJSValue)) throw e;
    resolvedSource = e;
  }
  if (!(resolvedSource instanceof ThrownJSValue)) {
    const code = string_TextOf(resolvedSource.sourceCode) as Any;
    const url = string_TextOf(resolvedSource.sourceUrl) as Any;
    const value = resolvedSource.jsvalueForExport.isEmpty() ? resolvedSource.cjsCustomExtensionIndex : resolvedSource.jsvalueForExport;
    const isCommon = resolvedSource.isCommonjsModule as Any;
    const isBundled = resolvedSource.alreadyBundled as Any;
    const depends = resolvedSource.dependsOnMoreThanSource as Any;
    return listOf([code, url, resolvedSource.tag | 0, isCommon, value.isEmpty() ? undefined : jsValueAny(value), isBundled, depends]);
  }
  const error = resolvedSource.error;
  return jsValueAny(error);
}

function byteOfChoice(it: boolean | null): u8 {
  return it === null ? 2 : bitOf(it);
}

function choiceIn(byte: u8): boolean | null {
  return byte === 2 ? null : byte !== 0;
}

function markedIfAny(it: Bytes | null): Bytes {
  return it === null ? NOTHING : kept(pinned(concat(letters("="), it)).bytes());
}

function withoutMark(it: Bytes): Bytes | null {
  return it.length === 0 ? null : kept(cut(it, 1));
}

function optionsForWorker(it: Pinned<TransformOptions>): Any {
  const define2 = it.define;
  const stringMap: Pinned<StringMap> | null = define2 !== null ? define2.clone() : null;
  const loaders2 = it.loaders;
  const loaderMap: Pinned<LoaderMap> | null = loaders2 !== null ? loaders2.clone() : null;
  const define = stringMap ?? StringMap.default();
  const loaders = loaderMap ?? LoaderMap.default();
  const serveDefine = it.serveDefine ?? StringMap.default();
  const keepsScreen = HAS_NO_CLEAR_SCREEN_CLI_FLAG[0];
  const jsx = it.jsx;
  const isTest = isBunTest[0];
  const flags = listed([
    bitOf(it.preserveSymlinks === true),
    bitOf(it.ignoreDceAnnotations),
    bitOf(it.allowAddons === false),
    bitOf(it.allowFfiCc === false),
    bitOf(isTest),
    byteOfChoice(it.serveMinifySyntax),
    byteOfChoice(it.serveMinifyWhitespace),
    byteOfChoice(it.serveMinifyIdentifiers),
    byteOfChoice(it.serveHmr),
    bitOf(it.serveSplitting),
    it.serveEnvBehavior,
    it.serveSourcemap ?? 255,
    DEFAULT_LOG_LEVEL.value,
    byteOfChoice(keepsScreen),
  ]);
  const all = loaders.loaders.all();
  const buf = pinned(new Buf());
  buf.reserve(all.length);
  for (const item of all) buf.push(item);
  const numbers = kept(buf.bytes());
  const jsx2 =
    jsx !== null
      ? pinned(
          vecOf([
            kept(jsx.factory),
            kept(jsx.fragment),
            kept(jsx.importSource),
            listed([jsx.runtime, bitOf(jsx.development), bitOf(jsx.sideEffects)]),
          ]),
        )
      : pinned(new Vec<Bytes>());
  const tsconfigOverride = it.tsconfigOverride;
  const bytess: Lasting<Bytes[]> = tsconfigOverride !== null ? [tsconfigOverride] : [];
  const lists: Lasting<Lasting<Bytes[]>[]> = [
    it.conditions.all(),
    it.mainFields.all(),
    it.extensionOrder.all(),
    it.drop.all(),
    it.featureFlags.all(),
    bytess,
    define.keys.all(),
    define.values.all(),
    loaders.extensions.all(),
    [flags, numbers],
    jsx2.all(),
    [markedIfAny(it.origin), markedIfAny(it.serveEnvPrefix), markedIfAny(it.servePublicPath), it.bunfigPath],
    (it.servePlugins ?? pinned(new Vec<Bytes>())).all(),
    serveDefine.keys.all(),
    serveDefine.values.all(),
  ];
  const vec = pinned(new Vec<Any>());
  vec.reserve(15);
  for (let i = 0; i < 15; i++) vec.push(listOf(mappedList<Bytes, Any>(lists[i], item => latin1(item)).all()));
  return listOf(vec.all());
}

/** `variables`: names and values by turns, of those that the process has not been given */
function inheritOptions(given: Any, variables: Any): void {
  sourceSetInit(1, 2);
  const env = pinned(EnvLoader.init());
  const parts = itemsOf(variables);
  for (let i = 0; i + 1 < parts.length; i += 2)
    env.map.put(narrowUnits(stringified(parts[i])) ?? NOTHING, narrowUnits(stringified(parts[i + 1])) ?? NOTHING);
  OF_MACROS().value = env;
  const list = (i: usize): Pinned<Vec<Bytes>> => {
    const all = itemsOf(itemsOf(given)[i]);
    const vec = pinned(new Vec<Bytes>());
    vec.reserve(all.length);
    for (const item of all) vec.push(kept(narrowUnits(stringified(item)) ?? NOTHING));
    return vec;
  };
  const numbers = list(9);
  const jsx = list(10);
  const texts = list(11);
  const plugins = list(12);
  const names = list(13);
  const flags = numbers.room[0];
  DEFAULT_LOG_LEVEL.value = flags[12] as Level;
  HAS_NO_CLEAR_SCREEN_CLI_FLAG[0] = choiceIn(flags[13]);
  const all = numbers.room[1];
  const loaders = pinned(new Vec<SchemaLoader>());
  loaders.reserve(all.length);
  for (const item of all) loaders.push(item);
  const list2 = list(0);
  const list3 = list(1);
  const list4 = list(2);
  const list5 = list(3);
  const list6 = list(4);
  const room = list(5);
  const tsconfigOverride = room.length > 0 ? room.pop() : null;
  const define = pinned(new StringMap(list(6).moved(), list(7).moved()));
  const loaderMap = pinned(new LoaderMap(list(8).moved(), loaders.moved()));
  const preserveSymlinks = numbers.room[0][0] !== 0;
  const ignoreDceAnnotations = numbers.room[0][1] !== 0;
  const allowAddons = numbers.room[0][2] === 0;
  const allowFfiCc = numbers.room[0][3] === 0;
  let jsx2: Pinned<Jsx> | null;
  if (3 < jsx.length) {
    const it = jsx.room[3];
    jsx2 = new Jsx(
      /* factory */ kept(jsx.room[0]),
      it[0] as JsxRuntime,
      /* fragment */ kept(jsx.room[1]),
      /* development */ it[1] !== 0,
      /* importSource */ kept(jsx.room[2]),
      /* sideEffects */ it[2] !== 0,
    );
  } else {
    jsx2 = null;
  }
  const options = pinned(
    new TransformOptions(
      jsx2,
      tsconfigOverride,
      /* origin */ withoutMark(texts.room[0]),
      /* absoluteWorkingDir */ null,
      define,
      /* drop */ list5.moved(),
      /* featureFlags */ list6.moved(),
      preserveSymlinks,
      /* entryPoints */ new Vec<Bytes>(),
      /* outputDir */ null,
      /* external */ new Vec<Bytes>(),
      /* loaders */ loaderMap,
      /* mainFields */ list3.moved(),
      Target.bun,
      /* envFiles */ new Vec<Bytes>(),
      /* disableDefaultEnvFiles */ true,
      /* extensionOrder */ list4.moved(),
      /* port */ null,
      /* logLevel */ null,
      /* sourceMap */ null,
      /* conditions */ list2.moved(),
      /* packages */ null,
      ignoreDceAnnotations,
      /* servePlugins */ plugins.length > 0 ? plugins : null,
      /* serveMinifySyntax */ choiceIn(flags[5]),
      /* serveMinifyWhitespace */ choiceIn(flags[6]),
      /* serveMinifyIdentifiers */ choiceIn(flags[7]),
      /* serveEnvBehavior */ flags[10] as DotEnvBehavior,
      /* serveEnvPrefix */ withoutMark(texts.room[1]),
      /* serveSplitting */ flags[9] !== 0,
      /* servePublicPath */ withoutMark(texts.room[2]),
      /* serveHmr */ choiceIn(flags[8]),
      /* serveDefine */ names.length > 0 ? pinned(new StringMap(names.moved(), list(14).moved())) : null,
      /* serveSourcemap */ flags[11] === 255 ? null : (flags[11] as SourceMapMode),
      allowAddons,
      allowFfiCc,
      /* bunfigPath */ kept(texts.room[3]),
    ),
  );
  if (directsTranspiler(options)) willTranspile();
  const localkey = INHERITED();
  localkey.value.become(options);
  const localkey2 = IS_WORKER();
  localkey2.value = true;
  const numbersGiven = numbers.room[0][4] !== 0;
  isBunTest[0] = numbersGiven;
}

/** Before a script's first call */
export function scriptBegin(): void {
  "use gate";
  const localkey = IS_LOADED();
  localkey.value = true;
  followDirectory();
}

/** What scripts can call. It is the same for all processes. */
export function scriptExports(): Any {
  "use gate";
  "use gates for arrows";
  const all = newObject();
  const export_ = (name: string, f: (a: Lasting<Any[]>) => Any): void => {
    defineProperty(
      all,
      latin1(bytesOf(name)),
      exportOf(given => f(given)),
    );
  };
  writeArchivesWith(
    exportOf((given: Lasting<Any[]>): Any => {
      const to = jsValueOf(given[0]);
      const data = jsValueOf(given[1]);
      const mode = numberOf(given[3]);
      const archive = jsValueAsClassRef<Archive, typeof Archive>(data, Archive);
      if (archive === null) return undefined;
      const toClassRef = jsValueAsClassRef<Blob, typeof Blob>(to, Blob);
      if (toClassRef === null) {
        const contents = archive.native.contents;
        const x: JSValue =
          contents.kind === ContentsKind.Packed &&
          (contents.known.kind === KnownKind.Nothing || contents.known.kind === KnownKind.Certain) &&
          contents.gzip === null
            ? valueOf(contents.data.blob)
            : archive.native.bytes();
        return jsValueAny(x);
      }
      const options = new WriteFileOptions(isTrue(given[2]), null, mode >= 0 ? u32OfFloat(mode) : null);
      const cx = jsGlobalObjectJsThreadOfCaller();
      return jsValueAny(
        toJsHostCall(() => {
          const ready = archive.native.asReadyBlob();
          if (ready !== null && options.mode === null) {
            let kept2: Blob | null = null;
            let kept3: Blob | null = null;
            try {
              const made = ready.dupe();
              kept2 = made;
              const to = toClassRef.native.dupe();
              kept3 = to;
              return writeFileWithSourceDestination(cx, made, to, options);
            } finally {
              if (kept3 !== null) dropWebcoreTypesBlob(kept3);
              if (kept2 !== null) dropWebcoreTypesBlob(kept2);
            }
          }
          return archive.native.writeToBlob(cx, toClassRef.native.dupe(), options);
        }),
      );
    }),
  );
  export_("printArchive", (given: Lasting<Any[]>): Any => {
    const archive = jsValueAsClassRef<Archive, typeof Archive>(jsValueOf(given[0]), Archive);
    if (archive === null) return undefined;
    const formatter = JscFormatter.new();
    const text: Gc<Ref<string>> = new Ref<string>("");
    formatter.indent = u32OfFloat(numberOf(given[2]));
    const isTrue2 = isTrue(given[1]);
    const x = isTrue2
      ? failureOf(() => archive.native.writeFormat(formatter, new ToRef<string>(text), true), ThrownRuntimeErrorError)
      : failureOf(() => archive.native.writeFormat(formatter, new ToRef<string>(text), false), ThrownRuntimeErrorError);
    return textOfUtf8(bytesOf(text.value)) as Any;
  });
  export_("followDirectory", given => {
    followDirectory();
    return undefined;
  });
  export_("remap", remap);
  export_("reportTestsFound", given => {
    const debugger_ = virtualMachineDebugger();
    if (debugger_ !== null)
      debugger_.testReporterAgent.nextTestId = retroactivelyReportDiscoveredTests(debugger_.testReporterAgent.nextTestId);
    return undefined;
  });
  export_("openPages", given => jsValueAny(toJsHostCall(() => AnyServer.open(given[0], given[1]))));
  export_("newPage", given => {
    const path = ofText(stringified(given[0]));
    return jsValueAny(createHtmlBundle(utf8BytesSlice(path.toUtf8())));
  });
  export_("runMacro", given => serve(given));
  export_("buildApp", (given): Any => {
    const failure = failureOf(() => buildCommand(commandGet()), ThrownRuntimeErrorError);
    if (failure instanceof ThrownRuntimeErrorError) {
      const err = failure.error;
      commandGet().logRef().print(errorWriter());
      handleRootError<RuntimeErrorError>(err, errorErrNameName);
    }
    exit(0);
  });
  export_("optionsForWorker", (given: Lasting<Any[]>): Any => optionsForWorker(virtualMachineGet().transpiler.options.transformOptions));
  export_("optionsForMacros", (given: Lasting<Any[]>): Any => optionsForWorker(optionsForMacros()));
  export_("keepsBundler", (given: Lasting<Any[]>): Any => {
    return (Ordered.load(WORKER_LIVE_COUNT, 0) > 0) as Any;
  });
  export_("inheritOptions", (given: Lasting<Any[]>): Any => {
    inheritOptions(given[0], given[1]);
    return undefined;
  });
  export_("addExtensions", (given: Lasting<Any[]>): Any => {
    const vec = pinned(new Vec<Bytes>());
    vec.reserve(given.length);
    for (const item of given) vec.push(kept(utf8BytesSlice(ofText(stringified(item)).toUtf8())));
    const extraCjsExtensions = vec.all();
    virtualMachineGet().transpiler.resolver.opts.extraCjsExtensions = extraCjsExtensions;
    return undefined;
  });
  export_("forgetFilters", (given: Lasting<Any[]>): Any => {
    forget(given[0]);
    return undefined;
  });
  export_("locateWorker", (given: Lasting<Any[]>): Any => {
    const name = ofText(stringified(given[0]));
    const name2 = name.toUtf8();
    const room: Gc<Ref<Pinned<Buf> | null>> = new Ref<Pinned<Buf> | null>(null);
    const vm = virtualMachineGet();
    const log = Log.default2();
    const before = vm.transpiler.log;
    vm.transpiler.setLog(log);
    const found = caught(
      (): Bytes => resolveEntryPointSpecifier(vm, utf8BytesSlice(name2), new ToRef<Pinned<Buf> | null>(room)),
      ThrownWebWorkerUnresolved,
    );
    vm.transpiler.setLog(before);
    const text = (it: Bytes): Any => textOfUtf8(it) as Any;
    if (!(found instanceof ThrownWebWorkerUnresolved)) {
      const path = found as Bytes;
      return text(entryModuleKey(path));
    }
    if (found instanceof ThrownWebWorkerUnresolved && found.error.kind === UnresolvedKind.Because) {
      const reason = found.error.value;
      if (log.errors === 0) return listOf([text(bytesOf(reason))]);
    }
    const msgs = log.msgs.all();
    const vec = pinned(new Vec<Any>());
    for (const msg of msgs) {
      if (msg.kind !== Kind0.Err) continue;
      vec.push(text(cowDeref_U8s(msg.data.text)));
    }
    return listOf(vec.all());
  });
  export_("placeWorker", (given: Lasting<Any[]>): Any => {
    const path = ofText(stringified(given[0]));
    const path2 = path.toUtf8();
    const may = isTrue(given[1]) ? runsWorkerOfTextApart() : runsWorkerFromDiskApart();
    const isInside = (it: Bytes): boolean => findEntryPointBySourcePath(it) !== null || isBunStandaloneFilePath(it) || isCompiledModule(it);
    const isApart = may && !isInside(utf8BytesSlice(path2));
    if (isApart) runNoCompiledProgramOnThisThread();
    return latin1(isApart ? letters("apart") : refusesStartOfWorkerAt(utf8BytesSlice(path2)) ? letters("refused") : NOTHING) as Any;
  });
  export_("transpile", (given: Lasting<Any[]>): Any => {
    const text = (i: usize): CoreString => ofText(stringified(given[i]));
    const kind: CoreString | null = !isUndefined(given[2]) ? text(2) : null;
    let result: Pinned<ResolvedSource> | ThrownJSValue;
    try {
      result = new ThrownJSValue(JSVALUE_ZERO);
    } catch (e) {
      if (!(e instanceof ThrownJSValue)) throw e;
      result = e;
    }
    let pinned2: Pinned<ResolvedSource> | ThrownJSValue = result as Pinned<ResolvedSource> | ThrownJSValue;
    const isRequired = isTrue(given[3]);
    const loader = u8OfFloat(numberOf(given[4]));
    const vm = virtualMachineGet();
    const localkey = IS_READ_ASIDE();
    localkey.value = 5 < given.length && isTrue(given[5]);
    const ref = new Ref<Pinned<ResolvedSource> | ThrownJSValue>(pinned2);
    transpileFile(vm, text(0), text(1), kind, ref, false, isRequired, loader, JSVALUE_ZERO);
    pinned2 = ref.value;
    return described(pinned2);
  });
  export_("transpileGiven", (given: Lasting<Any[]>): Any => {
    const text = (i: usize): CoreString => ofText(stringified(given[i]));
    const code2 = text(1);
    let result: Pinned<ResolvedSource> | ThrownJSValue;
    try {
      result = new ThrownJSValue(JSVALUE_ZERO);
    } catch (e) {
      if (!(e instanceof ThrownJSValue)) throw e;
      result = e;
    }
    let pinned2: Pinned<ResolvedSource> | ThrownJSValue = result as Pinned<ResolvedSource> | ThrownJSValue;
    const loader = u8OfFloat(numberOf(given[2])) as SchemaLoader;
    const code = code2.toUtf8();
    const ref = new Ref<Pinned<ResolvedSource> | ThrownJSValue>(pinned2);
    Bun__transpileVirtualModule(text(0), CoreString.default(), EncodedSlice.utf8(utf8BytesSlice(code)), loader, ref);
    pinned2 = ref.value;
    return described(pinned2);
  });
  export_("deferRequires", (given: Lasting<Any[]>): Any => {
    virtualMachineGet().transpiler.options.defersRequires = isTrue(given[0]);
    return undefined;
  });
  export_("isInKnownPackage", (given: Lasting<Any[]>): Any => {
    const path = ofText(stringified(given[0]));
    return isInKnownPackage(utf8BytesSlice(path.toUtf8())) as Any;
  });
  export_("frontOfTypeScript", (given: Lasting<Any[]>): Any => {
    const path = ofText(stringified(given[0]));
    const text: Pinned<Buf> | null = orNull(() => File.readFromFd(fdCwd(), utf8BytesSlice(path.toUtf8())), ThrownSysErrorError);
    const buf: Pinned<Buf> | null = text !== null ? frontOf(text.bytes()) : null;
    return buf !== null ? (latin1(buf.bytes()) as Any) : undefined;
  });
  export_("classOf", (given: Lasting<Any[]>): Any => classOf(given[0]));
  export_("slot", (given: Lasting<Any[]>): Any => slotOf(given[0], usizeOfFloat(numberOf(given[1]))));
  export_("isFilled", (given: Lasting<Any[]>): Any => !isEmpty(slotOf(given[0], usizeOfFloat(numberOf(given[1])))));
  export_("fill", (given: Lasting<Any[]>): Any => {
    fillSlot(given[0], usizeOfFloat(numberOf(given[1])), given[2]);
    return undefined;
  });
  export_("build", (given: Lasting<Any[]>): Any => {
    followDirectory();
    followProxies();
    return jsValueAny(toJsHostCall((): JSValue => build(jsValueOf(given[0]))));
  });
  export_("onResolveAsync", (given: Lasting<Any[]>): Any => {
    JSBundlerPlugin__onResolveAsync((held(given[0]) as Resolve | null)!, jsValueOf(given[1]), jsValueOf(given[2]), jsValueOf(given[3]));
    return undefined;
  });
  export_("onLoadAsync", (given: Lasting<Any[]>): Any => {
    JSBundlerPlugin__onLoadAsync((held(given[0]) as Load | null)!, jsValueOf(given[1]), jsValueOf(given[2]));
    return undefined;
  });
  export_("onDefer", (given: Lasting<Any[]>): Any => jsValueAny(JSBundlerPlugin__onDefer((held(given[0]) as Load | null)!)));
  export_("addError", (given: Lasting<Any[]>): Any => {
    const plugin: JSObject | null = given[1] as JSObject;
    JSBundlerPlugin__addError(held(given[0]), plugin, jsValueOf(given[2]), jsValueOf(given[3]).asInt32() & 255);
    return undefined;
  });
  export_("answerCancelled", (given: Lasting<Any[]>): Any => {
    JSBundlerPlugin__answerCancelled(jsValueOf(given[0]).asInt32() & 255, held(given[1]));
    return undefined;
  });
  return all;
}

function takeOver(): void {
  leaveScript(false);
  takeOverErrors(
    thrown => {
      const virtualMachineVirtualMachine = virtualMachineGet();
      virtualMachineGet();
      virtualMachineUncaughtException(virtualMachineVirtualMachine, jsValueOf(thrown), false);
    },
    (reason, promise) => {
      const virtualMachineVirtualMachine = virtualMachineGet();
      virtualMachineGet();
      virtualMachineUnhandledRejection(virtualMachineVirtualMachine, jsValueOf(reason), jsValueOf(promise));
    },
    thrown => {
      const vm = virtualMachineGet();
      vm.onUnhandledRejection(vm, jsValueOf(thrown));
    },
  );
}

export function watchFile(path: string): void {
  "use gate";
  const path2 = ofText(path);
  const path3: Utf8Bytes = path2.toUtf8();
  const path4 = utf8BytesSlice(path3);
  let result: Pinned<File> | null;
  try {
    const self = pinned(GenericPath.fromU8(path4));
    result = File.open(self.asSlice(), RDONLY | O_CLOEXEC, 0);
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    result = null;
  }
  let file: Pinned<File> | null = result;
  try {
    const vm = virtualMachineGet();
    const ref = new Ref<Pinned<File> | null>(file);
    maybeWatchFile(vm, ref, false, Path.init(path4), WatcherImplWatcher.getHash(path4));
    file = ref.value;
    return;
  } finally {
    if (file !== null) file.drop();
  }
}

function hasTypeErrors(vm: VirtualMachine): boolean {
  const localkey = UNCHECKED();
  const unchecked = localkey.value;
  if (unchecked === null) return false;
  if (unchecked !== null && unchecked.kind === UncheckedKind.Main) {
    const loader = unchecked.value;
    const main = vm.getMain()!;
    const hasSome = !runCommandCheckMain(commandGet(), main, loader, vm.argv, watching(vm));
    if (hasSome) vm.addMainToWatcherIfNeeded();
    return hasSome;
  }
  return !checkProjectBefore(watching(vm));
}

/** What `Run.start` does under `--watch` and `--hot` */
export function runWatched(): void {
  "use gate";
  takeOver();
  const localkey = IS_LOADED();
  localkey.value = true;
  const vm = virtualMachineGet();
  const ctx = commandGet();
  enableHotModuleReloading(vm, vm.getMain(), null);
  if (vm.hotReload === HotReload.Watch) {
    enableWatchModeSignals(ctx.debug.watchKillSignal);
    whileBusy((): void => {
      lookAtOthers();
      forceReloadIfDue();
    });
  } else if (vm.getMain() === null) {
    setWatchKillSignal(ctx.debug.watchKillSignal);
  }
  beforeExit((): void => {
    if (isEmittingWatchKillSignal()) {
      flush();
      reloadProcess(!vm.envLoader().hasSetNoClearTerminalOnReload(!enableAnsiColorsStdout()), false);
      return;
    }
  });
  const x: JSObject | ThrownJscErrorError | null = !hasTypeErrors(vm)
    ? caught((): JSObject => vm.loadEntryPoint(vm.getMain()), ThrownJscErrorError)
    : null;
  done: {
    if (x !== null && !(x instanceof ThrownJscErrorError)) {
      const promise = x as JSObject;
      if (jsPromiseStatus(promise) === Status.Rejected) {
        virtualMachineUncaughtException(vm, jsPromiseResult(promise), true);
        jsPromiseSetHandled(promise);
        vm.pendingInternalPromiseReportedAt = vm.hotReloadCounter;
        vm.addMainToWatcherIfNeeded();
        vm.eventLoop.tick();
        break done;
      }
    }
    if (x !== null && x instanceof ThrownJscErrorError) {
      const err: JscErrorError = x.error;
      entryPointLoadFailed(vm, errorFromJscErrorError(err));
    }
  }
  vm.reportExceptionInHotReloadedModuleIfNeeded();
  for (;;) {
    while (virtualMachineIsEventLoopAlive(vm)) {
      vm.timersRanAfterError = either(vm.timersRanAfterError, vm.unhandledErrorCounter > 0);
      vm.tick();
      vm.reportExceptionInHotReloadedModuleIfNeeded();
      virtualMachineAutoTickActive(vm);
    }
    vm.onBeforeExit();
    vm.reportExceptionInHotReloadedModuleIfNeeded();
    vm.eventLoop.tickPossiblyForever();
  }
}

export function runTests(): void {
  "use tool";
  takeOver();
  const depth = commandGet().runtimeOptions.consoleDepth;
  if (depth !== null) setConsoleDepth(depth);
  beforePrinting(consoleOnBeforePrint);
  const result = failureOf(() => testCommandExec(commandGet()), ThrownRuntimeErrorError);
  if (result instanceof ThrownRuntimeErrorError) {
    const err: RuntimeErrorError = result.error;
    handleTopLevelTestErrorBeforeJavascriptStart(err);
  }
}

export function runRepl(): void {
  "use tool";
  takeOver();
  const localkey = IS_PROMPTING();
  localkey.value = true;
  const result = failureOf(() => replCommandExec(commandGet()), ThrownRuntimeErrorError);
  if (result instanceof ThrownRuntimeErrorError) {
    const err: RuntimeErrorError = result.error;
    handleRootError(errorName(err), name);
  }
}

export function testExports(): Any {
  "use gate";
  "use gates for arrows";
  const all = newObject();
  const export_ = (name: string, run: (a: Lasting<Any[]>) => Any): void => {
    defineProperty(
      all,
      latin1(bytesOf(name)),
      exportOf((given: Lasting<Any[]>): Any => run(given)),
    );
  };
  export_("newTestModule", (given: Lasting<Any[]>): Any =>
    jsValueAny(isTrue(given[0]) ? Bun__Jest__createVitestModuleObject() : Bun__Jest__createTestModuleObject()),
  );
  export_("isInPreload", given => JSMock__isInPreload());
  export_("isRunningVitestEntry", given => {
    const virtualmachine = bunVm();
    return virtualmachine.isRunningVitestEntry;
  });
  export_("hasGlobalsOfVitest", given => bunVm().hasGlobalsOfVitest());
  export_("coversFile", given => BunTest__shouldGenerateCodeCoverage(entryTestExportsText(given[0])));
  export_("noteCoveredText", given => {
    const path = entryTestExportsText(given[0]);
    const code = entryTestExportsText(given[1]);
    const isBundled = isTrue(given[3]);
    if (isBundled) {
      const map = mapOfBundle(utf8BytesSlice(path.toUtf8()), utf8BytesSlice(code.toUtf8()));
      if (map !== null) bunVm().sourceMappings.putParsed(utf8BytesSlice(path.toUtf8()), map);
    }
    ByteRangeMapping__generate(path, code, i32OfFloat(numberOf(given[2])), isBundled);
    return undefined;
  });
  export_("executedLines", given => jsValueAny(ByteRangeMapping__findExecutedLines(entryTestExportsText(given[0]), isTrue(given[1]))));
  export_("remap", remap);
  export_("timeLeftInTest", given => {
    const testRunner = JestRunner();
    const end = testRunner !== null ? testRunner.getActiveTimeout() : TIMESPEC_EPOCH;
    const left = end.duration(Timespec.now(TimespecMockMode.ForceRealTime)).ms();
    return end.eql(TIMESPEC_EPOCH) ? floatOf(0x7ff0000000000000n) : Number(wrapI64(left + 1n));
  });
  export_("endTestInTime", given => {
    const testRunner = JestRunner();
    let testRunner2: [Pinned<TestRunner>, Pinned<Rc<BunTest, BunTest>>] | null;
    if (testRunner !== null) {
      const f = (it: Pinned<TestRunner>): [Pinned<TestRunner>, Pinned<Rc<BunTest, BunTest>>] | null => {
        const cloneActiveFile = it.bunTestRoot.cloneActiveFile();
        if (cloneActiveFile === null) return null;
        return [it, cloneActiveFile];
      };
      testRunner2 = f(testRunner);
    } else {
      testRunner2 = null;
    }
    if (testRunner2 !== null) {
      const runner = testRunner2[0];
      using file = testRunner2[1];
      if (isTrue(given[0])) {
        Execution.killDanglingProcessesOnTimeout(file.it.value);
      } else {
        runner.removeActiveTimeout();
        BunTest.bunTestTimeoutCallback(file, Timespec.now(TimespecMockMode.ForceRealTime), bunVm());
      }
    }
    return undefined;
  });
  export_("printMatcher", given => {
    const formatter = JscFormatter.new();
    const text = pinned(new Buf());
    const next = isTrue(given[3]);
    formatter.singleLine = isTrue(given[2]);
    formatter.quoteStrings = next;
    formatter.indent = u32OfFloat(numberOf(given[4]));
    const next2 = u16OfFloat(numberOf(given[6]));
    formatter.depth = u16OfFloat(numberOf(given[5]));
    formatter.maxDepth = next2;
    let isOne: boolean | ThrownJsError;
    if (isTrue(given[1])) {
      isOne = caught(
        (): boolean => consolePrintAsymmetricMatcher(formatter, new VecU8AsWrite(text), jsValueOf(given[0]), true),
        ThrownJsError,
      );
    } else {
      isOne = caught(
        (): boolean => consolePrintAsymmetricMatcher(formatter, new VecU8AsWrite(text), jsValueOf(given[0]), false),
        ThrownJsError,
      );
    }
    let result: boolean;
    try {
      if (isOne instanceof ThrownJsError) throw isOne;
      result = isOne;
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      result = false;
    }
    if (result) return textOfUtf8(text.bytes());
    return undefined;
  });
  export_("runPendingStep", given => {
    const virtualmachine = bunVm();
    const is = virtualmachine.hasPendingTestStep;
    virtualmachine.hasPendingTestStep = false;
    if (is) BunTest.runPendingStep();
    return is;
  });
  export_("newMatcherUtilities", given => jsValueAny(ExpectMatcherUtils.ExpectMatcherUtilsCreateSigleton()));
  return all;
}

/** `matchAsymmetricMatcher` */
export function scriptMatches(it: Any, other: Any): boolean {
  "use gate";
  const classRef: WrapperGuard<ExpectAny> | null = jsValueAsClassRef<ExpectAny, typeof ExpectAny>(jsValueOf(it), ExpectAny);
  if (classRef !== null && flagsPromise_189(classRef.native.flags) === ExpectPromise.None) {
    const flags = classRef.native.flags;
    return isOfKind(other, flagsAsymmetricMatcherConstructorType(flags), slotOf(it, 0)) !== flagsNot(flags);
  }
  const matcher = jsValueOf(it);
  const value = jsValueOf(other);
  let flags: u8 = 0;
  let jsValue: JSValue = value as JSValue;
  let kind: u8 = 0;
  const ref = new Ref<u8>(flags);
  const ref2 = new Ref<JSValue>(jsValue);
  const ref3 = new Ref<u8>(kind);
  const result = Expect.ExpectReadFlagsAndProcessPromise(matcher, ref, ref2, ref3);
  flags = ref.value;
  jsValue = ref2.value;
  kind = ref3.value;
  if (!result) return (flags & 4) !== 0;
  const given = slotOf(it, 0);
  const value2 = jsValueAny(jsValue);
  let holds: boolean;
  if (jsValueAsClassRef<ExpectAny, typeof ExpectAny>(matcher, ExpectAny) !== null) {
    holds = isOfKind(value2, kind, given);
  } else if (jsValueAsClassRef<ExpectAnything, typeof ExpectAnything>(matcher, ExpectAnything) !== null) {
    holds = !jsValueOf(value2).isUndefinedOrNull();
  } else if (jsValueAsClassRef<ExpectObjectContaining, typeof ExpectObjectContaining>(matcher, ExpectObjectContaining) !== null) {
    holds = hasMembers(value2, given);
  } else if (jsValueAsClassRef<ExpectArrayContaining, typeof ExpectArrayContaining>(matcher, ExpectArrayContaining) !== null) {
    holds = hasItems(value2, given);
  } else if (jsValueAsClassRef<ExpectStringContaining, typeof ExpectStringContaining>(matcher, ExpectStringContaining) !== null) {
    holds = hasText(value2, given);
  } else if (jsValueAsClassRef<ExpectStringMatching, typeof ExpectStringMatching>(matcher, ExpectStringMatching) !== null) {
    holds = fitsPattern(value2, slotOf(it, 1));
  } else {
    const custom = jsValueAsClassRef<ExpectCustomAsymmetricMatcher, typeof ExpectCustomAsymmetricMatcher>(
      matcher,
      ExpectCustomAsymmetricMatcher,
    );
    if (custom !== null)
      return ExpectCustomAsymmetricMatcher.ExpectCustomAsymmetricMatcherExecute(custom.native, matcher, jsValueOf(value2));
    if (jsValueOf(value2).isNumber()) holds = isCloseTo(value2, given, slotOf(it, 1));
    else return false;
  }
  return holds !== ((flags & 4) !== 0);
}

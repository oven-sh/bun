"use on demand";
"use among threads";
import { answers, leadAnswer } from "../model/bundler/thread-pool.ts";
import type { JSObject } from "../../../bun/rust/script.ts";
import type { XxHash64 } from "../../hash/xxhash.ts";
import { Buf, bytesOf64, stripPrefixBytes } from "../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, bytesOf, isSame, isText, kept, startsWith, startsWithText } from "../../rust/bytes.ts";
import { Ref, caught, failureOf, orderOf, unfailing, unreachable } from "../../rust/core.ts";
import { displayed, formatted } from "../../rust/formatting.ts";
import { asUtf8 } from "../../rust/highway.ts";
import { ThrownUsize } from "../../rust/lists.ts";
import { ToRef, aim, aimed, boxed, givenUp, storedAll } from "../../rust/pointers.ts";
import { callInternal } from "../../rust/script.ts";
import { absent } from "../../rust/system.ts";
import { makeOnce } from "../../rust/threads.ts";
import { Pulled, Vec, filled, madeTimes, mappedList, only, pinned, reversePart, roomy, searchBy, vecOf } from "../../rust/vec.ts";
import { Ordered, addressOfBytes, bitOf, catchUp, ch, int, letters, load32, store32, subarray, u64, wrapI64, wrapU64 } from "dough";
import { Transpiler } from "../ahead.ts";
import type { Ast } from "../ast/ast-result.ts";
import { Identifier } from "../ast/b.ts";
import {
  INDEX_BAKE_CLIENT_DATA,
  INDEX_BAKE_SERVER_DATA,
  INDEX_INVALID,
  INDEX_RUNTIME,
  type Index,
  indexDefault,
  indexInit,
  indexIsInvalid,
  indexIsValid,
  u32IntoIndexInt,
} from "../ast/base.ts";
import { Binding } from "../ast/binding.ts";
import { EArray, EObject, EString } from "../ast/e.ts";
import { Expr } from "../ast/expr.ts";
import { Decl, Property, PropertyKind } from "../ast/g.ts";
import {
  FLAGS_AT_ON_RESOLVE_PLUGINS,
  FLAGS_CROSS_CHUNK_REQUIRE,
  FLAGS_HANDLES_IMPORT_ERRORS,
  FLAGS_IS_BARREL_DEFERRED,
  FLAGS_IS_EXTERNAL,
  FLAGS_IS_EXTERNAL_WITHOUT_SIDE_EFFECTS,
  FLAGS_IS_INTERNAL,
  FLAGS_IS_UNUSED,
  FLAGS_KEYED_BY_LOADER,
  FLAGS_WAS_UNRESOLVED,
  type ImportRecord,
  Tag,
} from "../ast/import-record.ts";
import {
  type AstRef,
  Data as AstData,
  ImportKind,
  Kind0,
  LOC_EMPTY,
  Level,
  type Loc,
  Location,
  Log,
  MetadataKind as AstMetadataKind,
  Msg,
  PROPERTY_NONE,
  RANGE_NONE,
  type Range,
  Source,
  importKindCanBeLazyChunk,
  importKindErrorLabel,
  locDefault,
  refDefault,
  refInnerIndex,
} from "../ast/index.ts";
import {
  FromFrom as LoaderFromFrom,
  Loader,
  SideEffects,
  loaderIsCss,
  loaderIsJavascriptLike,
  loaderIsJavascriptLikeOrJson,
  loaderShouldCopyForBundling,
  loaderSideEffects,
} from "../ast/loader.ts";
import { ExportsKind, type NamedExport, storeRefAsPtr, storeRefFrom } from "../ast/nodes.ts";
import { ReactCompilerMode, reactCompilerModeIsSsr } from "../ast/runtime.ts";
import { Kind as AstSKind, Local, LocalOrigin } from "../ast/s.ts";
import type { Scope } from "../ast/scope.ts";
import {
  type List,
  multiArrayListItemsReferenceSourceIndex,
  multiArrayListItemsSourceIndex as serverComponentBoundaryMultiArrayListItemsSourceIndex,
  multiArrayListItemsSsrSourceIndex,
  multiArrayListItemsUseDirective,
} from "../ast/server-component-boundary.ts";
import type { Stmt } from "../ast/stmt.ts";
import { Kind as AstSymbolKind } from "../ast/symbol.ts";
import {
  Target,
  targetDefaultConditions,
  targetDefaultMainFields,
  targetIsBun,
  targetIsServerSide,
  targetNamingPlaceholder,
} from "../ast/target.ts";
import { MetadataKind as AstTsMetadataKind } from "../ast/ts.ts";
import { UseDirective } from "../ast/use-directive.ts";
import { astAllocVec, astAllocVecFromSlice_U8, astAllocVec_U8 } from "../bun-alloc/index.ts";
import { describedFmt } from "../bun-core/comptime-string-map.ts";
import { IS_MAC } from "../bun-core/env.ts";
import { ThrownErrorError } from "../bun-core/error.ts";
import { ContentHash, bytesToHexLowerString, quote } from "../bun-core/fmt.ts";
import { TODO_PANIC, intoRaw, intoRaw_Load, startTime, take } from "../bun-core/global.ts";
import { Destination, ScopedLogger, Visibility, printTintedTo } from "../bun-core/output.ts";
import { hasPrefix, immutableIndexOfChar, indexOf, isNpmPackageNameIgnoreLength } from "../bun-core/string/immutable.ts";
import { CoreString } from "../bun-core/string/index.ts";
import { FD_INVALID, NS_PER_MS, fdCwd, genericIndexInit, genericIndexToOptional } from "../bun-core/util.ts";
import type { PluginWaiter } from "./aot/plugins.ts";
import { AstBuilder } from "./ast-builder.ts";
import {
  type BarrelWorkItem,
  type RequestedExports,
  applyBarrelOptimization,
  requestEveryExport,
  scheduleBarrelDeferredImports,
} from "./barrel-imports.ts";
import {
  BundledAst,
  completeUrlForCss,
  multiArrayListItemsImportRecords,
  multiArrayListItemsImportRecordsMut,
  multiArrayListItemsModuleScopeMut,
  multiArrayListItemsModuleType,
  multiArrayListItemsNamedExports,
  multiArrayListItemsParts,
  multiArrayListItemsPartsMut,
  multiArrayListItemsRedirectImportRecordIndex,
  multiArrayListItemsTarget,
  multiArrayListSplitMut as bundledAstMultiArrayListSplitMut,
} from "./bundled-ast.ts";
import { BytecodeOrder, CodeNamesRef, type LinkedPayload, unusableWhy } from "./bytecode-order.ts";
import {
  Chunk as BundlerChunkChunk,
  type ChunkImport,
  type Content,
  ContentKind,
  type CrossChunkImportItem,
  CssChunk,
  type CssImportOrder,
  JavaScriptChunk,
  QueryKind,
  UniqueKey,
  chunkRenamerDefault,
  entryPointEntryPoint,
  entryPointNonEntryPoint,
  intermediateOutputDefault,
  internalBitFlagsDefault as bundlerChunkInternalBitFlagsDefault,
} from "./chunk.ts";
import { DeferredBatch } from "./deferred-batch-task.ts";
import {
  type BundlerErrorError,
  ErrorKind as BundlerErrorErrorKind,
  ThrownBundlerErrorError,
  errorFmt,
  errorFromResolverErrorError,
  errorName,
  viaJsParserError,
  viaLinkError,
  viaResolverError,
} from "./error.ts";
import {
  Graph as BundlerGraphGraph,
  INPUT_FILE_FLAGS_IS_EXPORT_STAR_TARGET,
  INPUT_FILE_FLAGS_IS_LOADED_BY_PLUGIN,
  cssAstsPut,
  multiArrayListItemsAdditionalFilesMut,
  multiArrayListItemsContentHashForAdditionalFileMut,
  multiArrayListItemsFlags,
  multiArrayListItemsFlagsMut,
  multiArrayListItemsKeyLoader,
  multiArrayListItemsLoader,
  multiArrayListItemsLoaderMut,
  multiArrayListItemsSecondaryPath,
  multiArrayListItemsSideEffectsMut,
  multiArrayListItemsSource,
  multiArrayListItemsSourceMut,
  multiArrayListItemsUniqueKeyForAdditionalFileMut,
  multiArrayListSplitMut as graphMultiArrayListSplitMut,
} from "./graph.ts";
import {
  type AdditionalFile,
  AdditionalFileKind,
  type Data as BundlerData,
  DataKind,
  DeferredBatchTask,
  type DevServerHandle,
  InputFile as BundlerInputFile,
  ModuleMap,
  OutputKind,
  ReferenceProxy,
  ServerComponentParseTask,
  type Table,
  internalBitFlagsDefault as bundlerInternalBitFlagsDefault,
  taskCallbackWrap,
} from "./index.ts";
import { LinkerContext, ScanCssImportsResult } from "./linker-context.ts";
import {
  type CssImportChainTooDeep,
  ThrownCssImportChainTooDeep,
  findImportedFilesInCssOrder,
} from "./linker-context/find-imported-files-in-cssorder.ts";
import { generateChunksInParallel } from "./linker-context/generate-chunks-in-parallel.ts";
import { generate, generateMarkdown } from "./linker-context/metafile-builder.ts";
import { type ImportData, LinkerGraph } from "./linker-graph.ts";
import { dropLinkerContext, dropLoadOwner } from "./members.ts";
import {
  ESMConditions,
  PATH_TEMPLATE_ASSET,
  PATH_TEMPLATE_ASSET_WITH_TARGET,
  PATH_TEMPLATE_CHUNK,
  PathTemplate,
  PlaceholderField,
  TypeChecked,
  compileModeIsExecutable,
  isNodeBuiltin,
  targetBakeGraph,
} from "./options.ts";
import { BakeExtra, Options as BundlerOutputFileOptions, type OptionsData, OptionsDataKind, OutputFile } from "./output-file.ts";
import {
  type ContentsOrFd,
  ContentsOrFdKind,
  ParseTask,
  ParseTaskStageKind,
  type Result as BundlerParseTaskResult,
  ResultError,
  type ResultValue,
  ResultValueKind,
  Step,
  TsconfigOptions,
  ioTaskCallback,
  resultValueSourceIndex,
  taskCallback,
} from "./parse-task.ts";
import { ThrownU8sAndSysErrorError } from "./records.ts";
import { ThreadPool } from "./thread-pool.ts";
import {
  ArrayHashMap,
  AutoContext,
  EntryRefKind,
  StringArrayHashMap,
  StringHashMap,
  StringSet,
  autoContextEql_BaseIndex,
  autoContextHash_BaseIndex,
} from "../collections/array-hash-map.ts";
import { type AutoBitSet, DynamicBitSet, autoBitSetInitEmpty, autoBitSetSetAll } from "../collections/bit-set.ts";
import { MultiArrayListBundledAst, type MultiArrayListCompileResultForSourceMap } from "../collections/index.ts";
import { vecClearRetainingCapacity, vecSliceMut } from "../collections/vec-ext.ts";
import { loaderAndBoolDefault, u32Hash, vecExprFlagsDefault } from "../common/answers.ts";
import { OfBytes2, OfBytes3 } from "../common/manuals.ts";
import {
  dropBundleV2,
  dropLoad,
  dropLoadAnswered,
  dropMaybeOwnedFile,
  dropModuleMapBoxParseTask,
  dropParseTask,
} from "../common/members.ts";
import { ThrownNameTooLong, ThrownParseDataURLError } from "../common/records.ts";
import { OF_TEXT_TABLE } from "../common/tables.ts";
import { ownEq2, ownIntoDataStore, throughhash2_void } from "../common/traits.ts";
import { SystemErrno } from "../errno/linux-errno.ts";
import {
  type PostToJs,
  postToJsPostBoxed,
  postToJsPostBoxed_LoadAnswered,
  postToJsPostBoxed_Resolve,
  postToJsPostBoxed_ResolveAnswered,
} from "../event-loop/any-event-loop.ts";
import { CONTEXT_ID_NONE, type ContextId } from "../event-loop/concurrent-task.ts";
import { miniEventLoopWaitForTasks } from "../event-loop/mini-event-loop.ts";
import type { Module } from "../exe-format/builtins.ts";
import { xxHash64StreamingDefault, xxHash64StreamingDigest, xxHash64StreamingUpdate } from "../hash/xxhash.ts";
import { Category } from "../http-types/mime-type.ts";
import type { FunctionIdentities } from "../js-parser/function-identities.ts";
import type { Define } from "../js-parser/index.ts";
import { Options as ParseParseEntryOptions } from "../js-parser/parse/parse-entry.ts";
import { newLazyExportAst } from "../js-parser/parser.ts";
import { type ModuleInfo, type PrintResult, PrintResultKind, PrintResultSuccess } from "../js-printer/index.ts";
import {
  vecFromIter2,
  vecFromIter_DeclDecls1,
  vecFromIter_GPropertyBoxGPropertys,
  vecFromIter_GPropertyGPropertys2,
  vecFromIter_GPropertyGPropertys3,
} from "../model/alloc/ast-alloc.ts";
import { type Cow, CowKind, cowDefault_739, cowDeref_U8s } from "../model/alloc/borrow.ts";
import { alloc, allocSliceCopy, allocSliceCopy2, allocSliceFillDefault } from "../model/alloc/mimalloc-arena.ts";
import { appendTo } from "../model/ast.ts";
import { finishFromBakeDevServer, onAfterDecrementScanCounter } from "../model/bundler/bundle-v2.ts";
import { FROZEN, type Frozen, freezeFilters } from "../model/bundler/bundle-v2/bv2-impl/api.ts";
import { resolveEntryPoint } from "../model/bundler/transpiler.ts";
import { flush } from "../model/core/output.ts";
import { cloneUtf8 } from "../model/core/string.ts";
import { fastRandom, newOnce } from "../model/core/util.ts";
import { nanoTimestamp } from "../model/core/util/time.ts";
import { type AnyEventLoop, AnyEventLoopKind, anyEventLoopJsPoster, anyEventLoopTick } from "../model/event-loop/any-event-loop.ts";
import type { Drain, IntoIter } from "../model/hashbrown/map.ts";
import {
  boolGiven,
  boxGiven,
  modelOutsideBoxGiven,
  pluginGiven,
  modelOutsidePluginGiven,
  stringGiven2,
  u8Given,
  unitTaken,
} from "../model/outside.ts";
import type { FxHasher } from "../model/rustc-hash.ts";
import { guard } from "../model/scopeguard.ts";
import { LazyLock } from "../model/std/sync/lazy-lock.ts";
import { Batch, threadPoolSchedule } from "../model/threading/thread-pool.ts";
import { Format, ModuleType } from "../options-types/bundle-enums.ts";
import { Pragma } from "../options-types/jsx.ts";
import { Path, PathName, extension, isAbsolute as pathsIsAbsolute, isPackagePath, isSep } from "../paths/index.ts";
import { GenericPath } from "../paths/path.ts";
import type { HeapBackend } from "../paths/path-backend.ts";
import { fromPortableRooted, isAbsolute as pathsPortableIsAbsolute, toPortable, toPortableInPlace } from "../paths/portable.ts";
import { detachLifetime, detachLifetimeRef } from "../ptr/index.ts";
import { Alias } from "../resolve-builtins/hardcoded-module.ts";
import { DataURL, ThrownDecodeDataError } from "../resolver/data-url.ts";
import type { DirInfo } from "../resolver/dir-info.ts";
import { ErrorKind as ResolverErrorErrorKind, type ResolverErrorError, ThrownResolverErrorError } from "../resolver/error.ts";
import {
  EXTERNAL_FREE_FUNCTION_NONE,
  ExternalFreeFunction,
  FileSystem,
  asInternedPath,
  pathDupeAllocFixPretty,
  pathLoader as resolverPathLoader,
} from "../resolver/index.ts";
import { IMPORT_PATH } from "../resolver/node-fallbacks.ts";
import { Package } from "../resolver/package-json.ts";
import { pathOfSpecifier } from "../resolver/resolver.ts";
import {
  ExternalKind,
  PathPair,
  Result as ResolverResultResult,
  internalBitFlagsDefault as resolverResultInternalBitFlagsDefault,
  resultFlagsExternalKind,
  resultFlagsIsExternal,
} from "../resolver/result.ts";
import type { Chunk as SourcemapChunkChunk } from "../sourcemap/chunk.ts";
import { type LineColumnOffset, SourceMapPieces } from "../sourcemap/index.ts";
import { SysErrorError, ThrownSysErrorError } from "../sys/error.ts";
import { File, type MaybeOwnedFile, MaybeOwnedFileKind } from "../sys/file.ts";
import { TAG_open, convertedSpelling, exists, mkdirRecursive } from "../sys/index.ts";
import { Task } from "../threading/thread-pool.ts";
import { REQUIRES_FILE_DESCRIPTORS, WATCH_OPEN_FLAGS, type WatcherImplWatcher } from "../watcher/watcher.ts";
import { hash as wyhashHash } from "../wyhash/index.ts";

import FILE_BAKE_SERVER_JS from "../text/bake.server.js" with { type: "text" };

import FILE_BAKE_CLIENT_JS from "../text/bake.client.js" with { type: "text" };

export abstract class OnDependenciesAnalyze {
  abstract onAnalyze(a: Pinned<DependenciesScannerResult>): void;
}

export abstract class Turn {
  abstract waitBegins(): void;
  abstract waitEnds(): void;
  abstract answerSent(): void;
  abstract answerTaken(): void;
}

const BUN_BUILD_WAS: Bytes = letters("Bun.build was cancelled: the VM that owns its plugins shut down");

export function cloneBuiltInModule(builtInModule: BuiltInModule): BuiltInModule {
  switch (builtInModule.kind) {
    case BuiltInModuleKind.Import: {
      const cow = builtInModule.value;
      const cow2: Cow<Bytes, Pinned<Buf>> = cow.kind === CowKind.Borrowed
        ? { kind: CowKind.Borrowed, value: cow.value }
        : { kind: CowKind.Owned, value: pinned(Buf.of(cow.value.bytes())) };
      return { kind: BuiltInModuleKind.Import, value: cow2 };
    }
    case BuiltInModuleKind.Code: {
      const cow = builtInModule.value;
      const cow2: Cow<Bytes, Pinned<Buf>> = cow.kind === CowKind.Borrowed
        ? { kind: CowKind.Borrowed, value: cow.value }
        : { kind: CowKind.Owned, value: pinned(Buf.of(cow.value.bytes())) };
      return { kind: BuiltInModuleKind.Code, value: cow2 };
    }
  }
}

function dropHashbrownMapDrainStringHashMapKeyBoxParseTask(drain: Pinned<Drain<ParseTask>>): void {
  dropHashbrownMapIntoIterStringHashMapKeyBoxParseTask(drain.inner);
}

function dropHashbrownMapIntoIterStringHashMapKeyBoxParseTask(intoIter: Pinned<IntoIter<ParseTask>>): void {
  for (const value of intoIter.values.all()) dropParseTask(value);
}

export function getCodeOfCompileResult(compileResult: CompileResult): Bytes {
  switch (compileResult.kind) {
    case CompileResultKind.Html:
      return compileResult.code;
    default:
      unreachable();
  }
}

export function getScriptInjectionOffsetOfCompileResult(compileResult: CompileResult): u32 {
  switch (compileResult.kind) {
    case CompileResultKind.Html:
      return compileResult.scriptInjectionOffset;
    default:
      unreachable();
  }
}

export function withCodeOfCompileResult(compileResult: CompileResult, value: Bytes): CompileResult {
  switch (compileResult.kind) {
    case CompileResultKind.Html:
      return {
        kind: CompileResultKind.Html,
        sourceIndex: compileResult.sourceIndex,
        code: value,
        scriptInjectionOffset: compileResult.scriptInjectionOffset,
      };
    default:
      unreachable();
  }
}

const COPY: Lasting<(Bytes | null)[]> = only<Bytes | null>(null);

/** The import records of one file that are at the onResolve plugins. */
export class RecordsAtPlugins implements Value {
  constructor(
    /** The answers that are still to come. */
    readonly pending: u32,
    /** An answer gave a record its module. */
    readonly patched: boolean,
  ) {}

  withPending(value: u32): RecordsAtPlugins {
    "use inline";
    return new RecordsAtPlugins(value, this.patched);
  }

  withPatched(value: boolean): RecordsAtPlugins {
    "use inline";
    return new RecordsAtPlugins(this.pending, value);
  }

  static default(): RecordsAtPlugins {
    return RecordsAtPlugins.default2();
  }

  static default2(): RecordsAtPlugins {
    return new RecordsAtPlugins(0, false);
  }
}

export class BundleV2 {
  readonly hasAnyCssLocalsAt: Inline<Lasting<u32[]>, 1>;
  /** Its room serves for every file. */
  readonly barrelQueue: Inline<Pinned<Vec<BarrelWorkItem>>> = new Vec<BarrelWorkItem>();

  get hasAnyCssLocals(): u32 {
    return this.hasAnyCssLocalsAt[0];
  }

  set hasAnyCssLocals(x: u32) {
    this.hasAnyCssLocalsAt[0] = x;
  }

  constructor(
    public transpiler: Transpiler,
    readonly targetTranspilers: Inline<Pinned<TargetTranspilers>>,
    /** Before what tasks borrow: dropping it joins the threads of a pool it owns. */
    readonly graph: Inline<Pinned<BundlerGraphGraph>>,
    /** When Bun Bake is used, the resolved framework is passed here. */
    public framework: Pinned<Framework> | null,
    readonly loop: Gc<Ref<AnyEventLoop>> | null,
    hasAnyCssLocals: u32,
    /** The order files of `--bytecode-order` / `compile.bytecodeOrder`, read and merged when the bundle started. */
    public bytecodeOrder: BytecodeOrder | null,
    public bunWatcher: Pinned<WatcherImplWatcher> | null,
    public plugins: JSObject | null,
    public completion: CompletionHandle | null,
    /**
     * When this bundle's owning loop is a JS event loop (bake / dev server):
     * how parse worker threads deliver work back to it.
     */
    readonly jsPoster: PostToJs | null,
    /**
     * Whose script the plugins' `onResolve` / `onLoad` callbacks continue: the context that called
     * `Bun.build`. Once it has stopped a request is answered as cancelled instead of reaching them.
     */
    public pluginContext: ContextId,
    /**
     * CYCLEBREAK GENUINE: erased `bake::DevServer` (see `dispatch::DevServerHandle`).
     * Populated from `transpiler.options.devServer` + the runtime-registered vtable at
     * construction. All ~15 DevServer call sites go through this.
     */
    public devServer: DevServerHandle | null,
    /**
     * In-memory files that can be used as entrypoints or imported.
     * This is a pointer to the FileMap in the completion config.
     */
    public fileMap: Pinned<FileMap> | null,
    public sourceCodeLength: usize,
    /** The queue of `resolveRecordsOfParsedFile`, kept for its capacity. */
    readonly lateResolveQueue: Inline<Pinned<ModuleMap<ParseTask, typeof OfBytes2>>>,
    /** The files that have import records at the onResolve plugins, by source index. */
    readonly recordsAtPlugins: Inline<Pinned<ArrayHashMap<u32, RecordsAtPlugins>>>,
    /** Allocations not tracked by a threadlocal heap. */
    readonly freeList: Inline<Pinned<Vec<Bytes>>>,
    /** See the comment in `Chunk.OutputPiece`. */
    public uniqueKey: u64,
    readonly dynamicImportEntryPoints: Inline<Pinned<ArrayHashMap<u32, true>>>,
    readonly finalizers: Inline<Pinned<Vec<ExternalFreeFunction>>>,
    readonly drainDeferTask: Inline<Pinned<DeferredBatchTask>>,
    /**
     * Set true by DevServer. Currently every usage of the transpiler (Bun.build
     * and `bun build` CLI) runs at the top of an event loop. When this is true,
     * a callback is executed after all work is complete (`finishFromBakeDevServer`).
     */
    public asynchronous: boolean,
    /** If false we can skip TLA validation and propagation. */
    public hasAnyTopLevelAwaitModules: boolean,
    /**
     * Barrel optimization: tracks which exports have been requested from each
     * module encountered during barrel BFS. Keys are source indices. Values
     * track requested export names for deduplication and cycle detection.
     * Persists across calls to `scheduleBarrelDeferredImports` so cross-file
     * deduplication is free.
     *
     * Indexed by `sourceIndex` (dense `0..moduleCount`); a `Vec<Option<_>>`
     * instead of a hash map because the key space is
     * dense and this is probed once per import in `onParseTaskComplete`
     * (the main-thread parse-phase throughput limiter).
     */
    readonly requestedExports: Inline<Pinned<Vec<RequestedExports | null>>>,
  ) {
    this.hasAnyCssLocalsAt = [hasAnyCssLocals];
  }

  /**
   * Schedule a task to be run on the JS thread which resolves the promise of
   * each `.defer()` called in an onLoad plugin.
   *
   * Returns true if there were more tasks queued.
   */
  drainDeferredTasks(): boolean {
    if (this.graph.deferredPending > 0) {
      // Their units are back in `pendingItems` (a new epoch: those loads' own units are no longer
      // parked), plus one for the hop itself: the pass is not done until it is back (see
      // `DeferredBatchTask`).
      this.graph.pendingItems = (this.graph.pendingItems + ((this.graph.deferredPending + 1) >>> 0)) >>> 0;
      this.graph.deferredPending = 0;
      this.graph.deferEpoch = (this.graph.deferEpoch + 1) >>> 0;
      DeferredBatch.schedule(this);
      return true;
    }
    return false;
  }

  /** The loop that runs this bundle pass. Other threads only post to it. */
  anyLoop(): AnyEventLoop {
    "use inline";
    const anyLoop = this.loop!;
    return anyLoop.value;
  }

  devServerHandle(): DevServerHandle | null {
    return this.devServer;
  }

  clientTranspilerRef(): Transpiler | null {
    return this.targetTranspilers.getClient();
  }

  /**
   * Safe projection of the `plugins` backref (opaque C++ `BunPlugin`).
   * Set once in `init` from `BakeOptions` / completion config; live for the
   * bundle pass.
   */
  pluginsRef(): JSObject | null {
    return this.plugins;
  }

  /**
   * Mutable projection of the `plugins` backref for FFI calls that take
   * `*mut`. The pointee is disjoint from `self` storage.
   */
  pluginsMut(): JSObject | null {
    "use inline";
    const plugins = this.plugins;
    if (plugins !== null) return plugins;
    return null;
  }

  pathToSourceIndexMap(target: Target): Pinned<ModuleMap<u32, typeof OfBytes3>> {
    return this.graph.pathToSourceIndexMap(target);
  }

  /** `bun build --app`: one copy of a stylesheet for every graph. Only an import that the onResolve plugins declined gets this. */
  shareStylesheetSourceIndexAcrossGraphs(
    target: Target,
    loader: Loader,
    path: Pinned<Path>,
    keyLoader: Loader | null,
    sourceIndex: u32,
  ): void {
    // Only a plain `.css` file prints the same in every graph; the dev server's IncrementalGraph tracks a stylesheet per importing graph, and a plugin namespace can turn the same path text into anything.
    if (this.framework === null || this.devServer !== null || !loaderIsCss(loader) || !path.isFile()) return;
    const mainTarget = this.transpiler.options.target;
    const framework: Pinned<Framework> | null = this.framework;
    const serverComponents: Pinned<ServerComponents> | null = framework !== null ? framework.serverComponents : null;
    const separateSsr = serverComponents !== null && serverComponents.separateSsrGraph;
    let ta: Target;
    let tb: Target;
    if (target === Target.Browser) {
      ta = mainTarget;
      tb = Target.ServerComponentsSsr;
    } else if (target === Target.ServerComponentsSsr) {
      ta = mainTarget;
      tb = Target.Browser;
    } else {
      ta = Target.Browser;
      tb = Target.ServerComponentsSsr;
    }
    const all: Lasting<(Target | null)[]> = [ta, separateSsr ? tb : null];
    for (const other of all) {
      if (other === null) continue;
      const row = this.graph.pathToSourceIndexMap(other).getOrPutKeyed(path, keyLoader);
      if (!row.foundExisting) aim<u32>(row.valuePtr, sourceIndex);
    }
  }

  transpilerForTarget(target: Target): Transpiler {
    return this.targetTranspilers.forTarget(this.transpiler, target);
  }

  jsLoopForPlugins(): PostToJs {
    "use inline";
    const completion = this.completion;
    if (completion !== null) return completion.poster;
    // From bake, where the loop running the bundle also runs the plugins.
    const jsPoster = this.jsPoster;
    if (jsPoster === null) unreachable();
    return jsPoster;
  }

  ensureClientTranspiler(): void {
    this.targetTranspilers.ensureClient(this.transpiler);
  }

  static createClientTranspiler(thisTranspiler: Transpiler): Transpiler {
    "use cold";
    // Builds a fresh owned `Transpiler` via `Transpiler.forWorker`
    // (per-field deep clone), mutates the browser-specific options with
    // ordinary assignment (every field is owned by the clone, so `Drop` on
    // the overwritten value is correct), then boxes it on the global heap
    // (NOT the bump arena — the clone holds `Box`/`Vec`/`MimallocArena`
    // fields that need `Drop` to run).
    // `arena` is only the scratch param for `Transpiler.forWorker`; the
    // returned `Transpiler` itself is NOT placed in it.
    const thisCompile = compileModeIsExecutable(thisTranspiler.options.compileMode);
    const thisEnv = thisTranspiler.env;
    const ct = Transpiler.forWorker(thisTranspiler, thisTranspiler.log);
    ct.options.target = Target.Browser;
    // Don't inherit SSR mode from the server target: the SSR pass
    // drops hook setter bindings, which is invalid for browser code.
    if (reactCompilerModeIsSsr(ct.options.reactCompiler)) ct.options.reactCompiler = ReactCompilerMode.Client as ReactCompilerMode;
    const all = targetDefaultMainFields(Target.Browser);
    const vec = pinned(new Vec<Bytes>());
    vec.reserve(all.length);
    for (const item of all) {
      const buffer = pinned(Buf.ofText(item));
      vec.push(buffer.bytes());
    }
    ct.options.mainFields = vec.all();
    ct.options.conditions.become(ESMConditions.init(targetDefaultConditions(Target.Browser), false, []));
    // We need to make sure it has [hash] in the names so we don't get conflicts.
    if (thisCompile) {
      const buffer = pinned(Buf.of(PATH_TEMPLATE_ASSET.data));
      ct.options.assetNaming = buffer.bytes();
      const buffer2 = pinned(Buf.of(PATH_TEMPLATE_CHUNK.data));
      ct.options.chunkNaming = buffer2.bytes();
      const buffer3 = pinned(Buf.ofText("./[name]-[hash].[ext]"));
      ct.options.entryNaming = buffer3.bytes();
      // Use "/" so that asset URLs in HTML are absolute (e.g. "/chunk-abc.js"
      // instead of "./chunk-abc.js"). Relative paths break when the HTML is
      // served from a nested route like "/foo/".
      const buffer4 = pinned(Buf.ofText("/"));
      ct.options.publicPath = buffer4.bytes();
    }
    // `Box` (global mimalloc heap) so `Drop` runs on the
    // deep-cloned `BundleOptions`/`Resolver` fields; `arena.alloc` would
    // leak them (bumpalo never drops).
    // `configureDefines` early-returns on `options.definesLoaded` (cloned
    // as `true`); kept for spec parity.
    ct.configureDefines();
    // Re-project the resolver subset now that `target`/`conditions` etc.
    // have been overwritten for the browser.
    ct.syncResolverOpts();
    ct.resolver.envLoader = thisEnv;
    return ct;
  }

  /**
   * By calling this function, it implies that the returned log *will* be
   * written to. For DevServer, this allocates a per-file log for the sources
   * it is called on. Function must be called on the bundle thread.
   */
  logForResolutionFailures(absPath: Bytes, bakeGraph: Graph): Log {
    const ref = new Ref<DevServerHandle | null>(this.devServer);
    const result = BundleV2.logForResolutionFailuresImpl(ref, this.transpiler, absPath, bakeGraph);
    this.devServer = ref.value;
    return result;
  }

  /** `logForResolutionFailures`, borrowing only these fields. */
  static logForResolutionFailuresImpl(
    devServer: Ref<DevServerHandle | null>,
    transpiler: Transpiler,
    absPath: Bytes,
    bakeGraph: Graph,
  ): Log {
    "use inline";
    // CYCLEBREAK GENUINE: DevServer → vtable.
    const dev = devServer.value;
    if (dev !== null) return devServer.value!.logForResolutionFailures(absPath, bakeGraph)!;
    return transpiler.log!;
  }

  findReachableFiles(): Lasting<Index[]> {
    // RAII guard — `Ctx` ends the span on Drop.
    // Create a quick index for server-component boundaries.
    // We need to mark the generated files as reachable, or else many files will appear missing.
    const scbBitset: Pinned<DynamicBitSet> | null =
      this.graph.serverComponentBoundaries.list.len > 0 ? this.graph.serverComponentBoundaries.bitSet(this.graph.inputFiles.len) : null;
    const additionalFilesNeededOutsideCss = pinned(DynamicBitSet.initEmpty(this.graph.inputFiles.len));
    for (const entryPoint of this.graph.entryPoints.all()) additionalFilesNeededOutsideCss.set(entryPoint);
    const additionalFilesImportedByCssAndInlined = pinned(DynamicBitSet.initEmpty(this.graph.inputFiles.len));
    this.dynamicImportEntryPoints.become(ArrayHashMap.new<u32, true, AutoContext, typeof AutoContext>(AutoContext));
    const ast = pinned(bundledAstMultiArrayListSplitMut(this.graph.ast));
    const allUrlsForCss = ast.urlForCss;
    const reachable = pinned(roomy<u32>(this.graph.entryPoints.length + 1));
    const visited = pinned(DynamicBitSet.initEmpty(this.graph.inputFiles.len));
    const allLoaders = multiArrayListItemsLoader(this.graph.inputFiles);
    const splitRequire = this.transpiler.options.splitRequire;
    const visitor = pinned(
      new ReachableFileVisitor(
        reachable.moved(),
        visited.moved(),
        ast.importRecords,
        allLoaders,
        allUrlsForCss,
        /* redirects */ ast.redirectImportRecordIndex,
        this.dynamicImportEntryPoints,
        splitRequire,
        ast.exportsKind,
        ast.target,
        scbBitset,
        /* scbList */ this.graph.serverComponentBoundaries,
        additionalFilesNeededOutsideCss,
        additionalFilesImportedByCssAndInlined,
        /* stack */ new Vec<ReachFrame>(),
      ),
    );
    // If we don't include the runtime, __toESM or __toCommonJS will not get
    // imported and weird things will happen
    visitor.visit(INDEX_RUNTIME, false, false);
    if (this.transpiler.options.codeSplitting) {
      for (const entryPoint of this.graph.entryPoints.all()) visitor.visit(entryPoint, false, true);
    } else {
      for (const entryPoint of this.graph.entryPoints.all()) visitor.visit(entryPoint, false, false);
    }
    if (IS_MAC && ReachableFiles.isVisible()) {
      multiArrayListItemsSource(this.graph.inputFiles);
      for (const idx of visitor.reachable.all()) {
      }
    }
    const visitorReachable = visitor.reachable;
    const inputFilesCols = pinned(graphMultiArrayListSplitMut(this.graph.inputFiles));
    const additionalFiles = inputFilesCols.additionalFiles;
    const uniqueKeys = inputFilesCols.uniqueKeyForAdditionalFile;
    const contentHashes = inputFilesCols.contentHashForAdditionalFile;
    for (let index = 0; index < allUrlsForCss.length; index++) {
      const urlForCss = allUrlsForCss[index];
      if (additionalFilesImportedByCssAndInlined.isSet(index))
        allUrlsForCss[index] = completeUrlForCss(urlForCss, inputFilesCols.source[index].getContents());
      if (urlForCss.length !== 0 && this.transpiler.options.outputFormat !== Format.InternalBakeDev) {
        // We like to inline additional files in CSS if they fit a size threshold
        // If we do inline a file in CSS, and nothing else prints its path, then we don't need to copy the additional file into the output directory
        if (additionalFilesImportedByCssAndInlined.isSet(index) && !additionalFilesNeededOutsideCss.isSet(index)) {
          vecClearRetainingCapacity(additionalFiles[index]);
          const buffer = pinned(astAllocVec_U8());
          uniqueKeys[index] = buffer.bytes();
          contentHashes[index] = 0n;
        }
      }
    }
    return visitorReachable.all();
  }

  isDone(): boolean {
    if (!this.graph.cancelled && this.completion !== null && this.completion.isCancelled()) {
      // The VM that owns the plugins is shutting down. It answers every request the plugins still
      // hold — and every hop that never reached them — as cancelled, on its own thread like any
      // other answer; the pass keeps consuming answers until none is pending, hands nothing further
      // to that VM (`dispatch()`), and fails as a whole at its next checkpoint.
      this.graph.cancelled = true;
      this.transpiler.log!.addError(null, LOC_EMPTY, BUN_BUILD_WAS);
    }
    if (this.graph.pendingItems === 0) {
      if (this.drainDeferredTasks()) return false;
      return true;
    }
    return false;
  }

  waitForParse(): void {
    const anyLoop = this.loop!;
    const anyLoop2 = anyLoop.value;
    while (!this.isDone()) {
      const graph = this.graph;
      if (graph.pluginRequests === (graph.pendingItems + graph.deferredPending) >>> 0) {
        const completion = this.completion;
        if (completion !== null && anyLoop2.kind === AnyEventLoopKind.Mini) {
          const mini = anyLoop2.value;
          if (!mini.hasTasks()) {
            completion.waitForPluginsVoid(() => {
              miniEventLoopWaitForTasks(mini);
            });
            continue;
          }
        }
      }
      anyEventLoopTick(anyLoop2, this);
    }
    // A place held for an entry point that the onResolve plugins left without a module.
    this.graph.entryPoints.retain(entryPoint => indexIsValid(entryPoint));
  }

  /** Callers require an entry point, so none after parsing means one was dropped without an error. */
  failIfNoEntryPoints(): void {
    if (this.graph.entryPoints.length !== 0) return;
    this.transpiler.log!.addError(null, LOC_EMPTY, "None of the entry points could be bundled");
    throw new ThrownBundlerErrorError({ kind: BundlerErrorErrorKind.BuildFailed });
  }

  /**
   * `BundleOptions.typeCheck`. Every file is parsed, so the pool is idle and the text of
   * each file is in the graph.
   */
  typeCheck(): void {
    const self = this;
    const typeCheck = self.transpiler.options.typeCheck;
    if (typeCheck === null) return;
    const sources = multiArrayListItemsSource(self.graph.inputFiles);
    const loaders = multiArrayListItemsLoader(self.graph.inputFiles);
    const importRecords = multiArrayListItemsImportRecords(self.graph.ast);
    const flags = multiArrayListItemsFlags(self.graph.inputFiles);
    // What cannot be named stands for what it imports: a page, and what only a plugin can
    // read, like `App.svelte`. What a plugin makes of that imports the plugin's own runtime,
    // which is not of the project.
    const named = pinned(new Vec<usize>());
    const isNamed = pinned(vecOf(filled(sources.length, false)));
    // A page that a server imports is in the graph like one that is an entry point.
    const end = sources.length;
    const all = self.graph.entryPoints.all();
    const pending = pinned(new Vec<usize>());
    for (const item of all) pending.push(item);
    for (let item = 0; item < end; item++) {
      if (loaders[item] !== Loader.Html) continue;
      pending.push(item);
    }
    reversePart(pending.room, 0, pending.length);
    while (pending.length > 0) {
      const index = pending.pop();
      const old = isNamed.room[index];
      isNamed.room[index] = true;
      if (old) continue;
      named.push(index);
      if (loaders[index] === Loader.Html || (flags[index] & INPUT_FILE_FLAGS_IS_LOADED_BY_PLUGIN) !== 0) {
        const importRecords2 = importRecords[index].all();
        for (let i = importRecords2.length - 1; i >= 0; i--) {
          const baseIndex = importRecords2[i].sourceIndex;
          if (!indexIsValid(baseIndex)) continue;
          if (sources[baseIndex].path.isNodeModule()) continue;
          pending.push(baseIndex);
        }
      }
    }
    const namedAll = named.all();
    // The types are those of what is written, as in `bun check`, not of what a plugin makes
    // of it. What only a plugin provides is written nowhere else.
    const count = Math.min(sources.length, loaders.length);
    const count2 = Math.min(count, flags.length);
    const cwd = FileSystem.get().topLevelDir();
    const tsconfigOverride = self.transpiler.options.tsconfigOverride;
    const checked = pinned(
      new TypeChecked(
        cwd,
        tsconfigOverride,
        self.transpiler.options.customConditions.all(),
        self.transpiler.options.loaders,
        /* entryPoints */ new Pulled<Bytes>(
          [],
          (function* (): Generator<Bytes> {
            for (const item of namedAll) {
              if (!(loaderIsJavascriptLike(loaders[item]) && sources[item].path.isFile())) continue;
              yield sources[item].path.text;
            }
          })(),
        ),
        new Pulled<[Bytes, Bytes, Loader]>(
          [],
          (function* (): Generator<[Bytes, Bytes, Loader]> {
            for (let i = 0; i < count2; i++) {
              const source = sources[i];
              const loader = loaders[i];
              const flags2 = flags[i];
              if (!(
                loaderIsJavascriptLikeOrJson(loader) &&
                source.path.isFile() &&
                !((flags2 & INPUT_FILE_FLAGS_IS_LOADED_BY_PLUGIN) === INPUT_FILE_FLAGS_IS_LOADED_BY_PLUGIN && exists(source.path.text))
              ))
                continue;
              yield [source.path.text, source.getContents(), loader];
            }
          })(),
        ),
      ),
    );
    if (typeCheck(checked, self.transpiler.log!)) return;
    throw new ThrownBundlerErrorError({ kind: BundlerErrorErrorKind.BuildFailed });
  }

  scanForSecondaryPaths(): void {
    // Assert the boolean is accurate.
    // No dual package hazard. Do nothing.
    if (!this.graph.hasAnySecondaryPaths) return;
    // Now that all files have been scanned, look for packages that are imported
    // both with "import" and "require". Rewrite any imports that reference the
    // "module" package.json field to the "main" package.json field instead.
    //
    // This attempts to automatically avoid the "dual package hazard" where a
    // package has both a CommonJS module version and an ECMAScript module
    // version and exports a non-object in CommonJS (often a function). If we
    // pick the "module" field and the package is imported with "require" then
    // code expecting a function will crash.
    const ast = pinned(bundledAstMultiArrayListSplitMut(this.graph.ast));
    const astImportRecords = ast.importRecords;
    const targets = ast.target;
    const maxValidSourceIndex = indexInit<usize>(this.graph.inputFiles.len);
    const secondaryPaths = multiArrayListItemsSecondaryPath(this.graph.inputFiles);
    const sources = multiArrayListItemsSource(this.graph.inputFiles);
    const count = Math.min(astImportRecords.length, targets.length);
    for (let i = 0; i < count; i++) {
      const astImportRecordList = astImportRecords[i];
      const target = targets[i];
      const importRecords = astImportRecordList.all();
      const pathToSourceIndexMap = this.graph.buildGraphs[target];
      for (const importRecord of importRecords) {
        const sourceIndex = importRecord.sourceIndex;
        if (sourceIndex >= maxValidSourceIndex) continue;
        // A second entry file of a package replaces the module of the default loader only.
        if ((importRecord.flags & FLAGS_KEYED_BY_LOADER) !== 0) continue;
        const secondaryPath = secondaryPaths[sourceIndex].bytes();
        if (secondaryPath.length !== 0) {
          const secondarySourceIndex = pathToSourceIndexMap.get(secondaryPath);
          if (secondarySourceIndex === null) continue;
          importRecord.sourceIndex = indexInit<u32>(secondarySourceIndex);
          // Keep path in sync for determinism, diagnostics, and dev tooling.
          importRecord.path.become(sources[secondarySourceIndex].path);
        }
      }
    }
  }

  /** Like esbuild: when one pretty path is in the build under two key loaders, the modules with a key loader become `d.json with { type: 'text' }`. */
  disambiguatePrettyPaths(): void {
    if (!this.graph.hasAnyKeyLoaders) return;
    const columns = pinned(graphMultiArrayListSplitMut(this.graph.inputFiles));
    const sources = columns.source;
    const keyLoaders = columns.keyLoader;
    // Pretty path of a module with a key loader → (the first such loader, another key loader has this path too).
    const names = pinned(StringHashMap.default2<[Loader, boolean], typeof OfBytes3>(OfBytes3));
    const count = Math.min(sources.length, keyLoaders.length);
    for (let i = 0; i < count; i++) {
      const source = sources[i];
      const keyLoader = keyLoaders[i];
      if (keyLoader === null) continue;
      const name = names.getOrPutVec<[Loader, boolean], [Loader, boolean]>(source.path.pretty, loaderAndBoolDefault);
      if (!name.foundExisting) {
        const to = name.valuePtr;
        aim<[Loader, boolean]>(to, [keyLoader, false]);
      } else if (aimed<[Loader, boolean]>(name.valuePtr)[0] !== keyLoader) {
        const to = name.valuePtr;
        aim<[Loader, boolean]>(to, [aimed<[Loader, boolean]>(to)[0], true]);
      }
    }
    const count2 = Math.min(sources.length, keyLoaders.length);
    for (let i = 0; i < count2; i++) {
      const source = sources[i];
      const keyLoader = keyLoaders[i];
      if (keyLoader === null) {
        const i = names.inner.placeOf(source.path.pretty);
        if (i !== null) names.inner.values.room[i] = [names.inner.values.room[i][0], true];
      }
    }
    const targets = multiArrayListItemsTarget(this.graph.ast);
    const count3 = Math.min(sources.length, keyLoaders.length);
    for (let i = 0; i < count3; i++) {
      const source = sources[i];
      const keyLoader = keyLoaders[i];
      if (keyLoader === null) continue;
      const loader = names.inner.get(source.path.pretty);
      if (!(loader !== null && loader[1])) continue;
      if (source.path.isFile() && addressOfBytes(source.path.pretty) === addressOfBytes(source.path.text)) {
        // The linker would give this path its pretty form later, as it does for the other module.
        let result: Pinned<Path>;
        try {
          result = genericPathWithPrettyInitialized(source.path, targets[i], FileSystem.get().topLevelDir());
        } catch (e) {
          if (!(e instanceof ThrownBundlerErrorError)) throw e;
          unreachable();
        }
        source.path.become(result);
      }
      const loaderName = LoaderFromFrom(keyLoader);
      const pretty = pinned(Buf.of(source.path.pretty));
      pretty.addText(" with { type: '");
      pretty.addText(loaderName);
      pretty.addShort(0x7d2027n, 3);
      source.path.pretty = allocSliceCopy2(pretty.bytes());
    }
  }

  /** `loader`: see `requestedFileLoader`. */
  enqueueFileFromDevServerIncrementalGraphInvalidation(pathSlice: Bytes, target: Target, loader: Loader | null): void {
    // TODO: plugins with non-file namespaces
    // borrowck: get-then-put (instead of a single get-or-put) so the map
    // borrow doesn't span the resolver / `&mut self` calls below.
    if (this.pathToSourceIndexMap(target).get(pathSlice) !== null) return;
    const dotSlash: Gc<Ref<Pinned<Buf> | null>> = new Ref<Pinned<Buf> | null>(null);
    const r = caught(
      (): Pinned<ResolverResultResult> =>
        resolveEntryPoint(this.transpilerForTarget(target), pathSlice, new ToRef<Pinned<Buf> | null>(dotSlash)),
      ThrownBundlerErrorError,
    );
    if (r instanceof ThrownBundlerErrorError) return;
    this.incrementScanCounter();
    const sourceIndex = u32IntoIndexInt(this.graph.inputFiles.len >>> 0);
    const loader2 = this.requestedFileLoader(r.pathPair.primary, loader);
    const path = pinned(this.pathWithPrettyInitialized(r.pathPair.primary, target));
    this.pathToSourceIndexMap(target).put(pathSlice, sourceIndex);
    // OOM/capacity: fire-and-forget
    const row = pinned(BundledAst.emptyIn());
    this.graph.ast.approximateNewlineCount.push(row.approximateNewlineCount);
    this.graph.ast.nestedScopeSlotCounts.push(row.nestedScopeSlotCounts);
    this.graph.ast.exportsKind.push(row.exportsKind);
    this.graph.ast.moduleType.push(row.moduleType);
    this.graph.ast.importRecords.push(row.importRecords.moved());
    this.graph.ast.hashbang.push(row.hashbang);
    this.graph.ast.directives.push(row.directives);
    this.graph.ast.exportDefaultAliasOfImport.push(row.exportDefaultAliasOfImport);
    this.graph.ast.parts.push(row.parts.moved());
    this.graph.ast.urlForCss.push(row.urlForCss);
    this.graph.ast.symbols.push(row.symbols.moved());
    this.graph.ast.moduleScope.push(row.moduleScope.moved());
    this.graph.ast.charFreq.push(row.charFreq);
    this.graph.ast.exportsRef.push(row.exportsRef);
    this.graph.ast.moduleRef.push(row.moduleRef);
    this.graph.ast.wrapperRef.push(row.wrapperRef);
    this.graph.ast.topLevelAwaitKeyword.push(row.topLevelAwaitKeyword);
    this.graph.ast.tlaCheck.push(row.tlaCheck);
    this.graph.ast.namedImports.push(row.namedImports.moved());
    this.graph.ast.namedExports.push(row.namedExports.moved());
    this.graph.ast.exportStarImportRecords.push(row.exportStarImportRecords.moved());
    this.graph.ast.dynamicImportAliases.push(row.dynamicImportAliases.moved());
    this.graph.ast.topLevelSymbolsToParts.push(row.topLevelSymbolsToParts.moved());
    this.graph.ast.scopeUses.push(row.scopeUses);
    this.graph.ast.commonjsNamedExports.push(row.commonjsNamedExports.moved());
    this.graph.ast.redirectImportRecordIndex.push(row.redirectImportRecordIndex);
    this.graph.ast.target.push(row.target);
    this.graph.ast.tsEnums.push(row.tsEnums.moved());
    this.graph.ast.flags.push(row.flags);
    this.graph.ast.len++;
    const source = pinned(
      new Source(
        path.copy(),
        /* contents */ { kind: CowKind.Borrowed, value: NOTHING },
        /* identifierName */ { kind: CowKind.Borrowed, value: NOTHING },
        sourceIndex,
      ),
    );
    const sideEffects = r.primarySideEffectsData;
    const buffer = pinned(astAllocVec_U8());
    const row2 = pinned(
      new BundlerInputFile(
        source.moved(),
        /* secondaryPath */ astAllocVec_U8(),
        loader2,
        sideEffects,
        astAllocVec<AdditionalFile>(),
        /* uniqueKeyForAdditionalFile */ buffer.bytes(),
        /* contentHashForAdditionalFile */ 0n,
        bundlerInternalBitFlagsDefault(),
        /* keyLoader */ null,
      ),
    );
    this.graph.inputFiles.source.push(row2.source.moved());
    this.graph.inputFiles.secondaryPath.push(row2.secondaryPath.moved());
    this.graph.inputFiles.loader.push(row2.loader);
    this.graph.inputFiles.sideEffects.push(row2.sideEffects);
    this.graph.inputFiles.additionalFiles.push(row2.additionalFiles.moved());
    this.graph.inputFiles.uniqueKeyForAdditionalFile.push(row2.uniqueKeyForAdditionalFile);
    this.graph.inputFiles.contentHashForAdditionalFile.push(row2.contentHashForAdditionalFile);
    this.graph.inputFiles.flags.push(row2.flags);
    this.graph.inputFiles.keyLoader.push(row2.keyLoader);
    this.graph.inputFiles.len++;
    const task = ParseTask.init(r, path, sourceIndex, this);
    let taskLives = true;
    try {
      task.loader = loader2;
      task.knownTarget = target;
      task.jsx.development = this.transpilerForTarget(target).options.forcedJsxDevelopment();
      // Handle onLoad plugins as entry points
      taskLives = false;
      const task2 = this.enqueueOnLoadPluginIfNeeded(task);
      if (task2 !== null) {
        let task2Lives = true;
        try {
          if (loaderShouldCopyForBundling(loader2)) {
            const additionalFiles = multiArrayListItemsAdditionalFilesMut(this.graph.inputFiles)[sourceIndex];
            additionalFiles.push({ kind: AdditionalFileKind.SourceIndex, value: task2.sourceIndex });
            multiArrayListItemsSideEffectsMut(this.graph.inputFiles)[sourceIndex] = SideEffects.NoSideEffectsPureData;
            this.graph.estimatedFileLoaderCount = (this.graph.estimatedFileLoaderCount + 1) >>> 0;
          }
          task2Lives = false;
          this.graph.pool.schedule(task2);
        } finally {
          if (task2Lives) dropParseTask(task2);
        }
      }
      return;
    } finally {
      if (taskLives) dropParseTask(task);
    }
  }

  /** The dev server passes `Loader.Html` for the html file of a route: its extension need not be `.html`. */
  requestedFileLoader(path: Pinned<Path>, loader: Loader | null): Loader {
    "use inline";
    return loader ?? resolverPathLoader(path, this.transpiler.options.loaders) ?? Loader.File;
  }

  /** `loader`: see `requestedFileLoader`. */
  enqueueEntryItem(result: Pinned<ResolverResultResult>, isEntryPoint: boolean, target: Target, loader: Loader | null): u32 | null {
    return this.enqueueEntryItemImpl(result, isEntryPoint, target, loader, EntryPathSource.Resolver);
  }

  enqueueEntryItemImpl(
    result: Pinned<ResolverResultResult>,
    isEntryPoint: boolean,
    target: Target,
    loader: Loader | null,
    pathSource: EntryPathSource,
  ): u32 | null {
    const path = result.pathConst()!;
    // The path of a file in memory is its key in `files`, as the caller wrote it.
    if (pathSource === EntryPathSource.Resolver && !(this.fileMap !== null && this.fileMap.contains(path.text)))
      path.assertFilePathIsAbsolute();
    if (this.pathToSourceIndexMap(target).getPath(path) !== null) return null;
    this.incrementScanCounter();
    const sourceIndex = u32IntoIndexInt(this.graph.inputFiles.len >>> 0);
    const loader2 = this.requestedFileLoader(path, loader);
    const path2 = pinned(this.pathWithPrettyInitialized(path, target));
    this.pathToSourceIndexMap(target).putPath(path2, sourceIndex);
    // OOM/capacity: fire-and-forget
    const row = pinned(BundledAst.emptyIn());
    this.graph.ast.approximateNewlineCount.push(row.approximateNewlineCount);
    this.graph.ast.nestedScopeSlotCounts.push(row.nestedScopeSlotCounts);
    this.graph.ast.exportsKind.push(row.exportsKind);
    this.graph.ast.moduleType.push(row.moduleType);
    this.graph.ast.importRecords.push(row.importRecords.moved());
    this.graph.ast.hashbang.push(row.hashbang);
    this.graph.ast.directives.push(row.directives);
    this.graph.ast.exportDefaultAliasOfImport.push(row.exportDefaultAliasOfImport);
    this.graph.ast.parts.push(row.parts.moved());
    this.graph.ast.urlForCss.push(row.urlForCss);
    this.graph.ast.symbols.push(row.symbols.moved());
    this.graph.ast.moduleScope.push(row.moduleScope.moved());
    this.graph.ast.charFreq.push(row.charFreq);
    this.graph.ast.exportsRef.push(row.exportsRef);
    this.graph.ast.moduleRef.push(row.moduleRef);
    this.graph.ast.wrapperRef.push(row.wrapperRef);
    this.graph.ast.topLevelAwaitKeyword.push(row.topLevelAwaitKeyword);
    this.graph.ast.tlaCheck.push(row.tlaCheck);
    this.graph.ast.namedImports.push(row.namedImports.moved());
    this.graph.ast.namedExports.push(row.namedExports.moved());
    this.graph.ast.exportStarImportRecords.push(row.exportStarImportRecords.moved());
    this.graph.ast.dynamicImportAliases.push(row.dynamicImportAliases.moved());
    this.graph.ast.topLevelSymbolsToParts.push(row.topLevelSymbolsToParts.moved());
    this.graph.ast.scopeUses.push(row.scopeUses);
    this.graph.ast.commonjsNamedExports.push(row.commonjsNamedExports.moved());
    this.graph.ast.redirectImportRecordIndex.push(row.redirectImportRecordIndex);
    this.graph.ast.target.push(row.target);
    this.graph.ast.tsEnums.push(row.tsEnums.moved());
    this.graph.ast.flags.push(row.flags);
    this.graph.ast.len++;
    const sideEffects = result.primarySideEffectsData;
    const source = pinned(
      new Source(
        path2.copy(),
        /* contents */ { kind: CowKind.Borrowed, value: NOTHING },
        /* identifierName */ { kind: CowKind.Borrowed, value: NOTHING },
        sourceIndex,
      ),
    );
    const buffer = pinned(astAllocVec_U8());
    const row2 = pinned(
      new BundlerInputFile(
        source.moved(),
        /* secondaryPath */ astAllocVec_U8(),
        loader2,
        sideEffects,
        astAllocVec<AdditionalFile>(),
        /* uniqueKeyForAdditionalFile */ buffer.bytes(),
        /* contentHashForAdditionalFile */ 0n,
        bundlerInternalBitFlagsDefault(),
        /* keyLoader */ null,
      ),
    );
    this.graph.inputFiles.source.push(row2.source.moved());
    this.graph.inputFiles.secondaryPath.push(row2.secondaryPath.moved());
    this.graph.inputFiles.loader.push(row2.loader);
    this.graph.inputFiles.sideEffects.push(row2.sideEffects);
    this.graph.inputFiles.additionalFiles.push(row2.additionalFiles.moved());
    this.graph.inputFiles.uniqueKeyForAdditionalFile.push(row2.uniqueKeyForAdditionalFile);
    this.graph.inputFiles.contentHashForAdditionalFile.push(row2.contentHashForAdditionalFile);
    this.graph.inputFiles.flags.push(row2.flags);
    this.graph.inputFiles.keyLoader.push(row2.keyLoader);
    this.graph.inputFiles.len++;
    const taskPath = pinned(this.parseTaskPath(result, path2, target));
    const task = ParseTask.init(result, taskPath, sourceIndex, this);
    let taskLives = true;
    try {
      task.loader = loader2;
      task.isEntryPoint = isEntryPoint;
      task.knownTarget = target;
      task.jsx.development = this.transpilerForTarget(target).options.forcedJsxDevelopment();
      // Handle onLoad plugins as entry points
      taskLives = false;
      const task2 = this.enqueueOnLoadPluginIfNeeded(task);
      if (task2 !== null) {
        let task2Lives = true;
        try {
          if (loaderShouldCopyForBundling(loader2)) {
            const additionalFiles = multiArrayListItemsAdditionalFilesMut(this.graph.inputFiles)[sourceIndex];
            additionalFiles.push({ kind: AdditionalFileKind.SourceIndex, value: task2.sourceIndex });
            multiArrayListItemsSideEffectsMut(this.graph.inputFiles)[sourceIndex] = SideEffects.NoSideEffectsPureData;
            this.graph.estimatedFileLoaderCount = (this.graph.estimatedFileLoaderCount + 1) >>> 0;
          }
          task2Lives = false;
          this.graph.pool.schedule(task2);
        } finally {
          if (task2Lives) dropParseTask(task2);
        }
      }
      this.graph.entryPoints.push(indexInit<u32>(sourceIndex));
      return sourceIndex;
    } finally {
      if (taskLives) dropParseTask(task);
    }
  }

  /** `heap` is not freed when the BundleV2 drops */
  static init(
    transpiler: Transpiler,
    bakeOptions: BakeOptions | null,
    eventLoop: Gc<Ref<AnyEventLoop>> | null,
    threadPool: true | null,
  ): BundleV2 {
    "use inline";
    const this_ = BundleV2.initWithoutStartingThreads(transpiler, bakeOptions, eventLoop, threadPool);
    return this_;
  }

  /** Like `init`, for a bundle that may have nothing to parse: the pool starts each thread when there is a task for it. */
  static initWithoutStartingThreads(
    transpiler: Transpiler,
    bakeOptions: BakeOptions | null,
    eventLoop: Gc<Ref<AnyEventLoop>> | null,
    threadPool: true | null,
  ): BundleV2 {
    // The Box is heap-owned and dropped by the caller.
    transpiler.options.markBuiltinsAsExternal = targetIsBun(transpiler.options.target) || transpiler.options.target === Target.Node;
    transpiler.resolver.opts.markBuiltinsAsExternal = targetIsBun(transpiler.options.target) || transpiler.options.target === Target.Node;
    const graph = pinned(BundlerGraphGraph.new(ThreadPool.init(threadPool)));
    const jsPoster = eventLoop !== null ? anyEventLoopJsPoster(eventLoop.value) : null;
    const recordsAtPlugins = pinned(ArrayHashMap.new<u32, RecordsAtPlugins, AutoContext, typeof AutoContext>(AutoContext));
    const dynamicImportEntryPoints = pinned(ArrayHashMap.new<u32, true, AutoContext, typeof AutoContext>(AutoContext));
    const this_ = new BundleV2(
      transpiler,
      TargetTranspilers.default(),
      graph.moved(),
      /* framework */ null,
      eventLoop,
      /* hasAnyCssLocals */ 0,
      /* bytecodeOrder */ null,
      /* bunWatcher */ null,
      /* plugins */ null,
      /* completion */ null,
      jsPoster,
      /* pluginContext */ CONTEXT_ID_NONE,
      /* devServer */ null,
      /* fileMap */ null,
      /* sourceCodeLength */ 0,
      /* lateResolveQueue */ ModuleMap.default(OfBytes2),
      recordsAtPlugins.moved(),
      /* freeList */ new Vec<Bytes>(),
      /* uniqueKey */ 0n,
      dynamicImportEntryPoints.moved(),
      /* finalizers */ new Vec<ExternalFreeFunction>(),
      /* drainDeferTask */ DeferredBatchTask.default(),
      /* asynchronous */ false,
      /* hasAnyTopLevelAwaitModules */ false,
      new Vec<RequestedExports | null>(),
    );
    let thisLives = true;
    try {
      if (bakeOptions !== null) {
        this_.targetTranspilers.become(
          new TargetTranspilers({ kind: ClientTranspilerKind.Borrowed, value: bakeOptions.clientTranspiler }, bakeOptions.ssrTranspiler),
        );
        this_.framework = bakeOptions.framework;
        this_.plugins = bakeOptions.plugins;
        const plugins = this_.pluginsRef();
        if (plugins !== null) freezeFilters(plugins);
      }
      // Bake forbids tree-shaking since every export must always exist in
      // case a future module starts depending on it. The override is only
      // set by `Bun.build({ treeShaking })` for tests/debugging.
      const treeShaking = this_.transpiler.options.treeShakingOverride ?? this_.transpiler.options.outputFormat !== Format.InternalBakeDev;
      this_.transpiler.options.treeShaking = treeShaking;
      // Cross-chunk imports/exports are only generated for ESM (see
      // computeCrossChunkDependencies). Reject other formats up front
      // rather than panicking later. Matches esbuild.
      if (this_.transpiler.options.codeSplitting && this_.transpiler.options.outputFormat !== Format.Esm)
        this_.transpiler.log!.addError(null, LOC_EMPTY, 'Code splitting is currently only supported when format is set to "esm"');
      // Read now, once and in full (a pipe will do): a path that is wrong fails the build here, before anything
      // is parsed, not after the link.
      if (this_.transpiler.options.bytecode && compileModeIsExecutable(this_.transpiler.options.compileMode)) {
        const all = this_.transpiler.options.bytecodeOrder.all();
        const result = caught(() => BytecodeOrder.load(mappedList<Bytes, Bytes>(all, item => item).all()), ThrownU8sAndSysErrorError);
        if (!(result instanceof ThrownU8sAndSysErrorError)) {
          const [order, withoutHints] = result;
          const bytess = withoutHints.all();
          for (const [path, unusable] of bytess) {
            this_.transpiler.log!.addWarningFmt(null, LOC_EMPTY, `the bytecode order file ${asUtf8(path)} ${unusableWhy(unusable)}`);
          }
          this_.bytecodeOrder = order;
        } else {
          const path = result.error[0];
          const err = result.error[1];
          this_.transpiler.log!.addErrorFmt<Pinned<Source> | null>(
            null,
            LOC_EMPTY,
            `cannot read the bytecode order file ${asUtf8(path)}: ${displayed(err)}`,
          );
        }
      }
      thisLives = false;
      return this_;
    } finally {
      if (thisLives) dropBundleV2(this_);
    }
  }

  incrementScanCounter(): void {
    this.graph.pendingItems = (this.graph.pendingItems + 1) >>> 0;
  }

  decrementScanCounter(): void {
    "use inline";
    this.graph.pendingItems = (this.graph.pendingItems - 1) >>> 0;
    onAfterDecrementScanCounter(this);
  }

  onAfterDecrementScanCounter(): void {
    "use noinline";
    if (this.asynchronous && this.isDone()) {
      const server = this.devServer;
      if (server === null) unreachable();
      finishFromBakeDevServer(this, server);
    }
  }

  enqueueEntryPointsNormal(data: Lasting<Bytes[]>): void {
    this.enqueueEntryPointsCommon();
    // (variant != .dev_server)
    this.reserveSourceIndexesForBake();
    // Setup entry points
    const numEntryPoints = data.length;
    this.graph.entryPoints.reserve(numEntryPoints);
    this.graph.inputFiles.source.reserve(numEntryPoints);
    this.graph.inputFiles.secondaryPath.reserve(numEntryPoints);
    this.graph.inputFiles.loader.reserve(numEntryPoints);
    this.graph.inputFiles.sideEffects.reserve(numEntryPoints);
    this.graph.inputFiles.additionalFiles.reserve(numEntryPoints);
    this.graph.inputFiles.uniqueKeyForAdditionalFile.reserve(numEntryPoints);
    this.graph.inputFiles.contentHashForAdditionalFile.reserve(numEntryPoints);
    this.graph.inputFiles.flags.reserve(numEntryPoints);
    this.graph.inputFiles.keyLoader.reserve(numEntryPoints);
    for (const entryPoint of data) {
      if (this.enqueueEntryPointOnResolvePluginIfNeeded(entryPoint, this.transpiler.options.target, null, this.graph.entryPoints.length)) {
        // The entry point keeps its place in the order of the request until the answer lands.
        this.graph.entryPoints.push(INDEX_INVALID);
        continue;
      }
      this.enqueueUnmatchedEntryPoint(entryPoint);
    }
  }

  /** An entry point that no onResolve plugin resolves. */
  enqueueUnmatchedEntryPoint(entryPoint: Bytes): EntryPointModule {
    // Check FileMap first for in-memory entry points
    const fileMap = this.fileMap;
    if (fileMap !== null) {
      const fileMapResult = fileMap.resolve(NOTHING, entryPoint, ImportKind.EntryPointBuild);
      if (fileMapResult !== null) {
        const path = fileMapResult.pathConst();
        const target = path !== null ? this.targetOfEntryPoint(path) : this.transpiler.options.target;
        return this.enqueueEntryPointModule(fileMapResult, target);
      }
    }
    const dotSlash: Gc<Ref<Pinned<Buf> | null>> = new Ref<Pinned<Buf> | null>(null);
    const r = caught(
      (): Pinned<ResolverResultResult> => resolveEntryPoint(this.transpiler, entryPoint, new ToRef<Pinned<Buf> | null>(dotSlash)),
      ThrownBundlerErrorError,
    );
    if (r instanceof ThrownBundlerErrorError) return { kind: EntryPointModuleKind.None };
    const path = r.pathConst();
    const target = path !== null ? this.targetOfEntryPoint(path) : this.transpiler.options.target;
    return this.enqueueEntryPointModule(r, target);
  }

  enqueueEntryPointModule(resolved: Pinned<ResolverResultResult>, target: Target): EntryPointModule {
    if (this.enqueueEntryItem(resolved, true, target, null) !== null) return { kind: EntryPointModuleKind.New };
    const path = resolved.pathConst();
    const existing = path !== null ? this.pathToSourceIndexMap(target).getPath(path) : null;
    return existing !== null ? { kind: EntryPointModuleKind.Existing, value: existing } : { kind: EntryPointModuleKind.None };
  }

  /** An HTML entry point is a page for the browser, also when the build is for a server. */
  targetOfEntryPoint(path: Pinned<Path>): Target {
    const mainTarget = this.transpiler.options.target;
    if (targetIsServerSide(mainTarget) && resolverPathLoader(path, this.transpiler.options.loaders) === Loader.Html) {
      this.ensureClientTranspiler();
      return Target.Browser;
    }
    return mainTarget;
  }

  /** An onLoad plugin made something else of an HTML entry point: it is no page. See `targetOfEntryPoint`. */
  buildEntryPointForMainTarget(task: ParseTask): void {
    const mainTarget = this.transpiler.options.target;
    if (
      !task.isEntryPoint ||
      this.framework !== null ||
      this.devServer !== null ||
      task.knownTarget !== Target.Browser ||
      !targetIsServerSide(mainTarget) ||
      resolverPathLoader(task.path, this.transpiler.options.loaders) !== Loader.Html
    )
      return;
    const sourceIndex = task.sourceIndex;
    const path = pinned(multiArrayListItemsSource(this.graph.inputFiles)[sourceIndex].path.copy());
    // A server file imports the page: its manifest needs the page in the browser graph.
    if (this.pathToSourceIndexMap(mainTarget).getPath(path) !== null) return;
    this.pathToSourceIndexMap(Target.Browser).removePath(path);
    this.pathToSourceIndexMap(mainTarget).putPath(path, sourceIndex);
    task.knownTarget = mainTarget;
  }

  /** Puts the module of a plugin-routed entry point in the place held for it, or at the end of the list. */
  setEntryPoint(slot: u32, sourceIndex: Index): void {
    "use inline";
    if (slot < this.graph.entryPoints.length) {
      this.graph.entryPoints.room[slot] = sourceIndex;
      return;
    }
    this.graph.entryPoints.push(sourceIndex);
  }

  /**
   * The module of a plugin-routed entry point, which an import made first. It can be a barrel
   * with re-exports that no import asked for.
   */
  setExistingEntryPoint(slot: u32, sourceIndex: u32): void {
    "use inline";
    this.setEntryPoint(slot, indexInit<u32>(sourceIndex));
    requestEveryExport(this, sourceIndex);
    this.scheduleBarrelImportsAfterPluginResolve(sourceIndex);
  }

  /** An onResolve callback named the module of an entry point: `answer` holds its path. */
  enqueueAnsweredEntryPoint(record: Pinned<MiniImportRecord>, answer: Pinned<ResolverResultResult>): void {
    const path = pinned(answer.pathPair.primary.copy());
    const target = this.framework === null ? this.targetOfEntryPoint(path) : record.originalTarget;
    // A file that a plugin resolved the record to instead keeps its own loader.
    const recordLoader = record.loader;
    const loader = recordLoader !== null && isSame(path.text, record.specifier) ? recordLoader : null;
    let madeByImport: boolean = false;
    const result = caught(
      () => this.enqueueEntryItemImpl(answer, true, target, loader, EntryPathSource.OnResolvePlugin),
      ThrownBundlerErrorError,
    );
    let sourceIndex: u32;
    if (!(result instanceof ThrownBundlerErrorError) && result !== null) {
      const sourceIndex2 = result as u32;
      // It takes the place held for it, not the end of the list.
      if (this.graph.entryPoints.length > 0) this.graph.entryPoints.pop();
      sourceIndex = sourceIndex2;
    } else if (!(result instanceof ThrownBundlerErrorError) && result === null) {
      // An import made the module first. It is an entry point too.
      const sourceIndex2 = this.pathToSourceIndexMap(target).getPath(path);
      if (sourceIndex2 !== null) {
        madeByImport = true;
        sourceIndex = sourceIndex2;
      } else {
        return;
      }
    } else {
      return;
    }
    if (!this.graph.entryPoints.all().some(x => x === sourceIndex)) {
      const slot = record.importRecordIndex;
      if (madeByImport) this.setExistingEntryPoint(slot, sourceIndex);
      else this.setEntryPoint(slot, indexInit<u32>(sourceIndex));
    }
    // The name the entry point was asked for by names its output file.
    this.graph.entryPointOriginalNames.put(sourceIndex, record.specifier);
  }

  enqueueEntryPointsDevServer(files: Pinned<EntryPointList>, cssData: Pinned<ArrayHashMap<Index, boolean>>): void {
    this.enqueueEntryPointsCommon();
    const numEntryPoints = files.set.inner.count();
    this.graph.entryPoints.reserve(numEntryPoints);
    this.graph.inputFiles.source.reserve(numEntryPoints);
    this.graph.inputFiles.secondaryPath.reserve(numEntryPoints);
    this.graph.inputFiles.loader.reserve(numEntryPoints);
    this.graph.inputFiles.sideEffects.reserve(numEntryPoints);
    this.graph.inputFiles.additionalFiles.reserve(numEntryPoints);
    this.graph.inputFiles.uniqueKeyForAdditionalFile.reserve(numEntryPoints);
    this.graph.inputFiles.contentHashForAdditionalFile.reserve(numEntryPoints);
    this.graph.inputFiles.flags.reserve(numEntryPoints);
    this.graph.inputFiles.keyLoader.reserve(numEntryPoints);
    const all = files.set.inner.getKeys();
    const valuesBytes = files.set.inner.getValuesBytes();
    const count = Math.min(all.length, valuesBytes.length);
    for (let i = 0; i < count; i++) {
      const absPath = all[i];
      const flags = valuesBytes[i];
      const serverTarget = this.transpiler.options.target;
      const clientLoader = entryPointFlagsHtml(flags) ? Loader.Html : null;
      const targetsToCheck = new TargetCheck(entryPointFlagsClient(flags), Target.Browser, clientLoader);
      const targetsToCheck2 = new TargetCheck(entryPointFlagsServer(flags), serverTarget, null);
      const targetsToCheck3 = new TargetCheck(entryPointFlagsSsr(flags), Target.ServerComponentsSsr, null);
      let anyPluginMatched: boolean = false;
      for (const targetInfo of [targetsToCheck, targetsToCheck2, targetsToCheck3] as const) {
        if (targetInfo.shouldDispatch) {
          if (this.enqueueEntryPointOnResolvePluginIfNeeded(absPath, targetInfo.target, targetInfo.loader, null)) anyPluginMatched = true;
        }
      }
      if (anyPluginMatched) continue;
      // Fall back to normal resolution if no plugins matched
      const dotSlash: Gc<Ref<Pinned<Buf> | null>> = new Ref<Pinned<Buf> | null>(null);
      // Ensure we have the proper conditions set for client-side entrypoints.
      const transpiler =
        entryPointFlagsClient(flags) && !entryPointFlagsServer(flags) && !entryPointFlagsSsr(flags)
          ? this.transpilerForTarget(Target.Browser)
          : this.transpiler;
      const r = caught(
        (): Pinned<ResolverResultResult> => resolveEntryPoint(transpiler, absPath, new ToRef<Pinned<Buf> | null>(dotSlash)),
        ThrownBundlerErrorError,
      );
      if (r instanceof ThrownBundlerErrorError) {
        const err = r.error;
        const log = transpiler.log;
        const dev = this.devServer!;
        unfailing(
          () => dev.handleParseTaskFailure(err, entryPointFlagsClient(flags) ? Graph.Client : Graph.Server, absPath, log, this),
          ThrownBundlerErrorError,
        );
        log!.reset();
        continue;
      }
      if (entryPointFlagsClient(flags)) {
        const sourceIndex = this.enqueueEntryItem(r, true, Target.Browser, clientLoader);
        if (sourceIndex !== null) {
          if (entryPointFlagsCss(flags)) cssData.putNoClobber(indexInit<u32>(sourceIndex), false, u32Hash);
        }
      }
      if (entryPointFlagsServer(flags)) this.enqueueEntryItem(r, true, this.transpiler.options.target, null);
      if (entryPointFlagsSsr(flags)) this.enqueueEntryItem(r, true, Target.ServerComponentsSsr, null);
    }
  }

  enqueueEntryPointsBakeProduction(data: Pinned<EntryPointMap>): void {
    this.enqueueEntryPointsCommon();
    this.reserveSourceIndexesForBake();
    const numEntryPoints = data.files.count();
    this.graph.entryPoints.reserve(numEntryPoints);
    this.graph.inputFiles.source.reserve(numEntryPoints);
    this.graph.inputFiles.secondaryPath.reserve(numEntryPoints);
    this.graph.inputFiles.loader.reserve(numEntryPoints);
    this.graph.inputFiles.sideEffects.reserve(numEntryPoints);
    this.graph.inputFiles.additionalFiles.reserve(numEntryPoints);
    this.graph.inputFiles.uniqueKeyForAdditionalFile.reserve(numEntryPoints);
    this.graph.inputFiles.contentHashForAdditionalFile.reserve(numEntryPoints);
    this.graph.inputFiles.flags.reserve(numEntryPoints);
    this.graph.inputFiles.keyLoader.reserve(numEntryPoints);
    for (const key of data.files.getKeys()) {
      const absPath = key.getAbsPath();
      const target = key.side === Side.Client ? Target.Browser : this.transpiler.options.target;
      if (this.enqueueEntryPointOnResolvePluginIfNeeded(absPath, target, null, null)) continue;
      // no plugins matched
      const dotSlash: Gc<Ref<Pinned<Buf> | null>> = new Ref<Pinned<Buf> | null>(null);
      const r = caught(
        (): Pinned<ResolverResultResult> => resolveEntryPoint(this.transpiler, absPath, new ToRef<Pinned<Buf> | null>(dotSlash)),
        ThrownBundlerErrorError,
      );
      if (r instanceof ThrownBundlerErrorError) continue;
      // TODO: wrap client files so the exports arent preserved.
      if (this.enqueueEntryItem(r, true, target, null) === null) continue;
    }
  }

  /** Common prelude shared by all enqueue_entry_points_* variants: add the runtime task. */
  enqueueEntryPointsCommon(): void {
    // Add the runtime
    const rt = ParseTask.getRuntimeSource(this.transpiler.options.target);
    let rtPartLives = true;
    try {
      const source = rt.source;
      const buffer = pinned(astAllocVec_U8());
      const row = pinned(
        new BundlerInputFile(
          source.moved(),
          /* secondaryPath */ astAllocVec_U8(),
          Loader.Js,
          SideEffects.NoSideEffectsPureData,
          astAllocVec<AdditionalFile>(),
          /* uniqueKeyForAdditionalFile */ buffer.bytes(),
          /* contentHashForAdditionalFile */ 0n,
          bundlerInternalBitFlagsDefault(),
          /* keyLoader */ null,
        ),
      );
      this.graph.inputFiles.source.push(row.source.moved());
      this.graph.inputFiles.secondaryPath.push(row.secondaryPath.moved());
      this.graph.inputFiles.loader.push(row.loader);
      this.graph.inputFiles.sideEffects.push(row.sideEffects);
      this.graph.inputFiles.additionalFiles.push(row.additionalFiles.moved());
      this.graph.inputFiles.uniqueKeyForAdditionalFile.push(row.uniqueKeyForAdditionalFile);
      this.graph.inputFiles.contentHashForAdditionalFile.push(row.contentHashForAdditionalFile);
      this.graph.inputFiles.flags.push(row.flags);
      this.graph.inputFiles.keyLoader.push(row.keyLoader);
      this.graph.inputFiles.len++;
      // try this.graph.entry_points.append(arena, Index.runtime);
      // OOM/capacity: fire-and-forget
      const row2 = pinned(BundledAst.emptyIn());
      this.graph.ast.approximateNewlineCount.push(row2.approximateNewlineCount);
      this.graph.ast.nestedScopeSlotCounts.push(row2.nestedScopeSlotCounts);
      this.graph.ast.exportsKind.push(row2.exportsKind);
      this.graph.ast.moduleType.push(row2.moduleType);
      this.graph.ast.importRecords.push(row2.importRecords.moved());
      this.graph.ast.hashbang.push(row2.hashbang);
      this.graph.ast.directives.push(row2.directives);
      this.graph.ast.exportDefaultAliasOfImport.push(row2.exportDefaultAliasOfImport);
      this.graph.ast.parts.push(row2.parts.moved());
      this.graph.ast.urlForCss.push(row2.urlForCss);
      this.graph.ast.symbols.push(row2.symbols.moved());
      this.graph.ast.moduleScope.push(row2.moduleScope.moved());
      this.graph.ast.charFreq.push(row2.charFreq);
      this.graph.ast.exportsRef.push(row2.exportsRef);
      this.graph.ast.moduleRef.push(row2.moduleRef);
      this.graph.ast.wrapperRef.push(row2.wrapperRef);
      this.graph.ast.topLevelAwaitKeyword.push(row2.topLevelAwaitKeyword);
      this.graph.ast.tlaCheck.push(row2.tlaCheck);
      this.graph.ast.namedImports.push(row2.namedImports.moved());
      this.graph.ast.namedExports.push(row2.namedExports.moved());
      this.graph.ast.exportStarImportRecords.push(row2.exportStarImportRecords.moved());
      this.graph.ast.dynamicImportAliases.push(row2.dynamicImportAliases.moved());
      this.graph.ast.topLevelSymbolsToParts.push(row2.topLevelSymbolsToParts.moved());
      this.graph.ast.scopeUses.push(row2.scopeUses);
      this.graph.ast.commonjsNamedExports.push(row2.commonjsNamedExports.moved());
      this.graph.ast.redirectImportRecordIndex.push(row2.redirectImportRecordIndex);
      this.graph.ast.target.push(row2.target);
      this.graph.ast.tsEnums.push(row2.tsEnums.moved());
      this.graph.ast.flags.push(row2.flags);
      this.graph.ast.len++;
      this.pathToSourceIndexMap(this.transpiler.options.target).put(letters("bun:wrap"), INDEX_RUNTIME);
      rtPartLives = false;
      const runtimeParseTask = rt.parseTask;
      let runtimeParseTaskLives = true;
      try {
        runtimeParseTask.ctx = this;
        runtimeParseTask.loader = Loader.Js;
        this.incrementScanCounter();
        runtimeParseTaskLives = false;
        this.graph.pool.schedule(runtimeParseTask);
        return;
      } finally {
        if (runtimeParseTaskLives) dropParseTask(runtimeParseTask);
      }
    } finally {
      if (rtPartLives) dropParseTask(rt.parseTask);
    }
  }

  createLinkerGraph(): LinkerGraph {
    const linkerGraph = pinned(LinkerGraph.new());
    linkerGraph.ast.become(
      new MultiArrayListBundledAst(
        this.graph.ast.approximateNewlineCount.clone(),
        this.graph.ast.nestedScopeSlotCounts.clone(),
        this.graph.ast.exportsKind.clone(),
        this.graph.ast.moduleType.clone(),
        this.graph.ast.importRecords.clone(),
        this.graph.ast.hashbang.clone(),
        this.graph.ast.directives.clone(),
        this.graph.ast.exportDefaultAliasOfImport.clone(),
        this.graph.ast.parts.clone(),
        this.graph.ast.urlForCss.clone(),
        this.graph.ast.symbols.clone(),
        this.graph.ast.moduleScope.clone(),
        this.graph.ast.charFreq.clone(),
        this.graph.ast.exportsRef.clone(),
        this.graph.ast.moduleRef.clone(),
        this.graph.ast.wrapperRef.clone(),
        this.graph.ast.topLevelAwaitKeyword.clone(),
        this.graph.ast.tlaCheck.clone(),
        this.graph.ast.namedImports.clone(),
        this.graph.ast.namedExports.clone(),
        this.graph.ast.exportStarImportRecords.clone(),
        this.graph.ast.dynamicImportAliases.clone(),
        this.graph.ast.topLevelSymbolsToParts.clone(),
        this.graph.ast.scopeUses.clone(),
        this.graph.ast.commonjsNamedExports.clone(),
        this.graph.ast.redirectImportRecordIndex.clone(),
        this.graph.ast.target.clone(),
        this.graph.ast.tsEnums.clone(),
        this.graph.ast.flags.clone(),
        this.graph.ast.len,
      ),
    );
    for (const moduleScope of multiArrayListItemsModuleScopeMut(linkerGraph.ast)) {
      // `children` are arena-allocated `StoreRef<Scope>`s; we re-point
      // their `parent` BACKREF at the cloned module scope. `StoreRef`'s
      // safe `DerefMut` replaces the open-coded `unsafe { child.as_mut() }`.
      const parentPtr = storeRefFrom(moduleScope);
      const mut = vecSliceMut(moduleScope.children);
      for (let i = 0; i < mut.length; i++) storeRefAsPtr<Pinned<Scope>>(mut[i])!.parent = parentPtr;
      moduleScope.generated.become(moduleScope.generated.clone());
    }
    // Some parts of the AST are owned by worker allocators at this point.
    // Transfer ownership to the graph heap.
    linkerGraph.takeAstOwnership();
    return linkerGraph.moved();
  }

  /**
   * This generates the two asts for 'bun:bake/client' and 'bun:bake/server'. Both are generated
   * at the same time in one pass over the SCB list.
   */
  processServerComponentManifestFiles(): void {
    // If a server components is not configured, do nothing
    const fw = this.framework;
    if (fw === null) return;
    const sc = fw.serverComponents;
    if (sc === null) return;
    if (!this.graph.kitReferencedServerData && !this.graph.kitReferencedClientData) return;
    const hmr = this.transpiler.options.hotModuleReloading;
    const server = pinned(AstBuilder.init(SERVER_VIRTUAL_SOURCE.deref(), hmr));
    const client = pinned(AstBuilder.init(CLIENT_VIRTUAL_SOURCE.deref(), hmr));
    const serverManifestProps = pinned(new Vec<Pinned<Property>>());
    const clientManifestProps = pinned(new Vec<Pinned<Property>>());
    const scbs = this.graph.serverComponentBoundaries.list;
    const namedExportsArray = multiArrayListItemsNamedExports(this.graph.ast);
    const idString = server.newExpr(
      pinned(
        new EString(
          /* data */ letters("id"),
          /* next */ null,
          /* end */ null,
          /* ropeLen */ 0,
          /* preferTemplate */ false,
          /* isUtf16 */ false,
          /* tomlDatetime */ null,
        ),
      ),
      ownIntoDataStore,
    );
    const nameString = server.newExpr(
      pinned(
        new EString(
          /* data */ letters("name"),
          /* next */ null,
          /* end */ null,
          /* ropeLen */ 0,
          /* preferTemplate */ false,
          /* isUtf16 */ false,
          /* tomlDatetime */ null,
        ),
      ),
      ownIntoDataStore,
    );
    const chunksString = server.newExpr(
      pinned(
        new EString(
          /* data */ letters("chunks"),
          /* next */ null,
          /* end */ null,
          /* ropeLen */ 0,
          /* preferTemplate */ false,
          /* isUtf16 */ false,
          /* tomlDatetime */ null,
        ),
      ),
      ownIntoDataStore,
    );
    const specifierString = server.newExpr(
      pinned(
        new EString(
          /* data */ letters("specifier"),
          /* next */ null,
          /* end */ null,
          /* ropeLen */ 0,
          /* preferTemplate */ false,
          /* isUtf16 */ false,
          /* tomlDatetime */ null,
        ),
      ),
      ownIntoDataStore,
    );
    const emptyArray = server.newExpr(EArray.default(), ownIntoDataStore);
    const all = multiArrayListItemsUseDirective(scbs);
    const sourceIndex = serverComponentBoundaryMultiArrayListItemsSourceIndex(scbs);
    const count = Math.min(all.length, sourceIndex.length);
    const ssrSourceIndex = multiArrayListItemsSsrSourceIndex(scbs);
    const count2 = Math.min(count, ssrSourceIndex.length);
    for (let i = 0; i < count2; i++) {
      const use = all[i];
      const sourceId = sourceIndex[i];
      const ssrIndex = ssrSourceIndex[i];
      if (use === UseDirective.Client) {
        // TODO: this file is being generated far too early. we
        // don't know which exports are dead and which exports are
        // live. Tree-shaking figures that out. However, tree-shaking
        // happens after import binding, which would require this ast.
        //
        // The plan: change this to generate a stub ast which only has
        // `export const serverManifest = undefined;`, and then
        // re-generate this file later with the properly decided
        // manifest. However, I will probably reconsider how this
        // manifest is being generated when I write the whole
        // "production build" part of Bake.
        const keys = namedExportsArray[sourceId].inner.getKeys();
        const each = pinned(Property.default());
        const clientManifestItems = vecOf(madeTimes(keys.length, (): Pinned<Property> => each.copy())).all();
        if (!sc.separateSsrGraph) {
          TODO_PANIC[0] = 1;
          unreachable();
        }
        const clientPath = server.newExpr(
          pinned(
            new EString(
              /* data */ allocSliceCopy2(bytesNear(displayed(new UniqueKey(this.uniqueKey, QueryKind.Scb, sourceId)))),
              /* next */ null,
              /* end */ null,
              /* ropeLen */ 0,
              /* preferTemplate */ false,
              /* isUtf16 */ false,
              /* tomlDatetime */ null,
            ),
          ),
          ownIntoDataStore,
        );
        const ssrPath = server.newExpr(
          pinned(
            new EString(
              /* data */ allocSliceCopy2(bytesNear(displayed(new UniqueKey(this.uniqueKey, QueryKind.Scb, ssrIndex)))),
              /* next */ null,
              /* end */ null,
              /* ropeLen */ 0,
              /* preferTemplate */ false,
              /* isUtf16 */ false,
              /* tomlDatetime */ null,
            ),
          ),
          ownIntoDataStore,
        );
        const count = Math.min(keys.length, clientManifestItems.length);
        for (let i2 = 0; i2 < count; i2++) {
          const exportNameString = keys[i2];
          const clientItem = clientManifestItems[i2];
          const serverKeyString = allocSliceCopy2(
            bytesNear(`${displayed(new UniqueKey(this.uniqueKey, QueryKind.Scb, sourceId))}#${asUtf8(exportNameString)}`),
          );
          const exportName = server.newExpr(
            pinned(
              new EString(
                /* data */ exportNameString,
                /* next */ null,
                /* end */ null,
                /* ropeLen */ 0,
                /* preferTemplate */ false,
                /* isUtf16 */ false,
                /* tomlDatetime */ null,
              ),
            ),
            ownIntoDataStore,
          );
          // write dependencies on the underlying module, not the proxy
          const key = server.newExpr(
            pinned(
              new EString(
                /* data */ serverKeyString,
                /* next */ null,
                /* end */ null,
                /* ropeLen */ 0,
                /* preferTemplate */ false,
                /* isUtf16 */ false,
                /* tomlDatetime */ null,
              ),
            ),
            ownIntoDataStore,
          );
          const properties = pinned(
            vecFromIter_GPropertyGPropertys3([
              new Property(
                /* initializer */ null,
                PropertyKind.Normal,
                /* flags */ PROPERTY_NONE,
                /* classStaticBlock */ null,
                /* tsDecorators */ [],
                /* key */ idString,
                /* value */ clientPath,
                { kind: AstTsMetadataKind.MNone },
              ),
              new Property(
                /* initializer */ null,
                PropertyKind.Normal,
                /* flags */ PROPERTY_NONE,
                /* classStaticBlock */ null,
                /* tsDecorators */ [],
                /* key */ nameString,
                /* value */ exportName,
                { kind: AstTsMetadataKind.MNone },
              ),
              new Property(
                /* initializer */ null,
                PropertyKind.Normal,
                /* flags */ PROPERTY_NONE,
                /* classStaticBlock */ null,
                /* tsDecorators */ [],
                /* key */ chunksString,
                /* value */ emptyArray,
                { kind: AstTsMetadataKind.MNone },
              ),
            ]),
          );
          const value = server.newExpr(
            new EObject(
              properties.moved(),
              /* commaAfterSpread */ LOC_EMPTY,
              /* isSingleLine */ false,
              /* isParenthesized */ false,
              /* wasOriginallyMacro */ false,
              /* closeBraceLoc */ LOC_EMPTY,
            ),
            ownIntoDataStore,
          );
          serverManifestProps.push(
            new Property(
              /* initializer */ null,
              PropertyKind.Normal,
              /* flags */ PROPERTY_NONE,
              /* classStaticBlock */ null,
              /* tsDecorators */ [],
              key,
              value,
              { kind: AstTsMetadataKind.MNone },
            ),
          );
          const properties2 = pinned(
            vecFromIter_GPropertyGPropertys2([
              new Property(
                /* initializer */ null,
                PropertyKind.Normal,
                /* flags */ PROPERTY_NONE,
                /* classStaticBlock */ null,
                /* tsDecorators */ [],
                /* key */ nameString,
                /* value */ exportName,
                { kind: AstTsMetadataKind.MNone },
              ),
              new Property(
                /* initializer */ null,
                PropertyKind.Normal,
                /* flags */ PROPERTY_NONE,
                /* classStaticBlock */ null,
                /* tsDecorators */ [],
                /* key */ specifierString,
                /* value */ ssrPath,
                { kind: AstTsMetadataKind.MNone },
              ),
            ]),
          );
          const expr = server.newExpr(
            new EObject(
              properties2.moved(),
              /* commaAfterSpread */ LOC_EMPTY,
              /* isSingleLine */ false,
              /* isParenthesized */ false,
              /* wasOriginallyMacro */ false,
              /* closeBraceLoc */ LOC_EMPTY,
            ),
            ownIntoDataStore,
          );
          clientItem.become(
            new Property(
              /* initializer */ null,
              PropertyKind.Normal,
              /* flags */ PROPERTY_NONE,
              /* classStaticBlock */ null,
              /* tsDecorators */ [],
              /* key */ exportName,
              /* value */ expr,
              { kind: AstTsMetadataKind.MNone },
            ),
          );
        }
        const properties = pinned(vecFromIter_GPropertyBoxGPropertys(clientManifestItems));
        const value = server.newExpr(
          new EObject(
            properties.moved(),
            /* commaAfterSpread */ LOC_EMPTY,
            /* isSingleLine */ false,
            /* isParenthesized */ false,
            /* wasOriginallyMacro */ false,
            /* closeBraceLoc */ LOC_EMPTY,
          ),
          ownIntoDataStore,
        );
        clientManifestProps.push(
          new Property(
            /* initializer */ null,
            PropertyKind.Normal,
            /* flags */ PROPERTY_NONE,
            /* classStaticBlock */ null,
            /* tsDecorators */ [],
            /* key */ clientPath,
            value,
            { kind: AstTsMetadataKind.MNone },
          ),
        );
      } else {
        TODO_PANIC[0] = 1;
        unreachable();
      }
    }
    const serverManifestRef = server.newSymbol(AstSymbolKind.Other, letters("serverManifest"));
    const properties = pinned(vecFromIter2(serverManifestProps));
    const serverManifestValue = server.newExpr(
      new EObject(
        properties.moved(),
        /* commaAfterSpread */ LOC_EMPTY,
        /* isSingleLine */ false,
        /* isParenthesized */ false,
        /* wasOriginallyMacro */ false,
        /* closeBraceLoc */ LOC_EMPTY,
      ),
      ownIntoDataStore,
    );
    const decls = pinned(
      vecFromIter_DeclDecls1([new Decl(Binding.alloc(pinned(new Identifier(serverManifestRef)), LOC_EMPTY), serverManifestValue)]),
    );
    server.appendStmt(pinned(new Local(AstSKind.KConst, decls.moved(), /* isExport */ true, LocalOrigin.Normal)));
    const ssrManifestRef = server.newSymbol(AstSymbolKind.Other, letters("ssrManifest"));
    const properties2 = pinned(vecFromIter2(clientManifestProps));
    const ssrManifestValue = server.newExpr(
      new EObject(
        properties2.moved(),
        /* commaAfterSpread */ LOC_EMPTY,
        /* isSingleLine */ false,
        /* isParenthesized */ false,
        /* wasOriginallyMacro */ false,
        /* closeBraceLoc */ LOC_EMPTY,
      ),
      ownIntoDataStore,
    );
    const decls2 = pinned(
      vecFromIter_DeclDecls1([new Decl(Binding.alloc(pinned(new Identifier(ssrManifestRef)), LOC_EMPTY), ssrManifestValue)]),
    );
    server.appendStmt(pinned(new Local(AstSKind.KConst, decls2.moved(), /* isExport */ true, LocalOrigin.Normal)));
    const serverAst = pinned(server.toBundledAst(Target.Bun));
    const clientAst = pinned(client.toBundledAst(Target.Browser));
    this.graph.ast.approximateNewlineCount.room[INDEX_BAKE_SERVER_DATA] = serverAst.approximateNewlineCount;
    this.graph.ast.nestedScopeSlotCounts.room[INDEX_BAKE_SERVER_DATA] = serverAst.nestedScopeSlotCounts;
    this.graph.ast.exportsKind.room[INDEX_BAKE_SERVER_DATA] = serverAst.exportsKind;
    this.graph.ast.moduleType.room[INDEX_BAKE_SERVER_DATA] = serverAst.moduleType;
    this.graph.ast.importRecords.room[INDEX_BAKE_SERVER_DATA].become(serverAst.importRecords.moved());
    this.graph.ast.hashbang.room[INDEX_BAKE_SERVER_DATA] = serverAst.hashbang;
    this.graph.ast.directives.room[INDEX_BAKE_SERVER_DATA] = serverAst.directives;
    this.graph.ast.exportDefaultAliasOfImport.room[INDEX_BAKE_SERVER_DATA] = serverAst.exportDefaultAliasOfImport;
    this.graph.ast.parts.room[INDEX_BAKE_SERVER_DATA].become(serverAst.parts.moved());
    this.graph.ast.urlForCss.room[INDEX_BAKE_SERVER_DATA] = serverAst.urlForCss;
    this.graph.ast.symbols.room[INDEX_BAKE_SERVER_DATA] = pinned(serverAst.symbols.moved());
    this.graph.ast.moduleScope.room[INDEX_BAKE_SERVER_DATA].become(serverAst.moduleScope.moved());
    this.graph.ast.charFreq.room[INDEX_BAKE_SERVER_DATA] = serverAst.charFreq;
    this.graph.ast.exportsRef.room[INDEX_BAKE_SERVER_DATA] = serverAst.exportsRef;
    this.graph.ast.moduleRef.room[INDEX_BAKE_SERVER_DATA] = serverAst.moduleRef;
    this.graph.ast.wrapperRef.room[INDEX_BAKE_SERVER_DATA] = serverAst.wrapperRef;
    this.graph.ast.topLevelAwaitKeyword.room[INDEX_BAKE_SERVER_DATA] = serverAst.topLevelAwaitKeyword;
    this.graph.ast.tlaCheck.room[INDEX_BAKE_SERVER_DATA] = serverAst.tlaCheck;
    this.graph.ast.namedImports.room[INDEX_BAKE_SERVER_DATA].become(serverAst.namedImports.moved());
    this.graph.ast.namedExports.room[INDEX_BAKE_SERVER_DATA] = pinned(serverAst.namedExports.moved());
    this.graph.ast.exportStarImportRecords.room[INDEX_BAKE_SERVER_DATA].become(serverAst.exportStarImportRecords.moved());
    this.graph.ast.dynamicImportAliases.room[INDEX_BAKE_SERVER_DATA].become(serverAst.dynamicImportAliases.moved());
    this.graph.ast.topLevelSymbolsToParts.room[INDEX_BAKE_SERVER_DATA] = pinned(serverAst.topLevelSymbolsToParts.moved());
    this.graph.ast.scopeUses.room[INDEX_BAKE_SERVER_DATA] = serverAst.scopeUses;
    this.graph.ast.commonjsNamedExports.room[INDEX_BAKE_SERVER_DATA] = pinned(serverAst.commonjsNamedExports.moved());
    this.graph.ast.redirectImportRecordIndex.room[INDEX_BAKE_SERVER_DATA] = serverAst.redirectImportRecordIndex;
    this.graph.ast.target.room[INDEX_BAKE_SERVER_DATA] = serverAst.target;
    this.graph.ast.tsEnums.room[INDEX_BAKE_SERVER_DATA] = pinned(serverAst.tsEnums.moved());
    this.graph.ast.flags.room[INDEX_BAKE_SERVER_DATA] = serverAst.flags;
    this.graph.ast.approximateNewlineCount.room[INDEX_BAKE_CLIENT_DATA] = clientAst.approximateNewlineCount;
    this.graph.ast.nestedScopeSlotCounts.room[INDEX_BAKE_CLIENT_DATA] = clientAst.nestedScopeSlotCounts;
    this.graph.ast.exportsKind.room[INDEX_BAKE_CLIENT_DATA] = clientAst.exportsKind;
    this.graph.ast.moduleType.room[INDEX_BAKE_CLIENT_DATA] = clientAst.moduleType;
    this.graph.ast.importRecords.room[INDEX_BAKE_CLIENT_DATA].become(clientAst.importRecords.moved());
    this.graph.ast.hashbang.room[INDEX_BAKE_CLIENT_DATA] = clientAst.hashbang;
    this.graph.ast.directives.room[INDEX_BAKE_CLIENT_DATA] = clientAst.directives;
    this.graph.ast.exportDefaultAliasOfImport.room[INDEX_BAKE_CLIENT_DATA] = clientAst.exportDefaultAliasOfImport;
    this.graph.ast.parts.room[INDEX_BAKE_CLIENT_DATA].become(clientAst.parts.moved());
    this.graph.ast.urlForCss.room[INDEX_BAKE_CLIENT_DATA] = clientAst.urlForCss;
    this.graph.ast.symbols.room[INDEX_BAKE_CLIENT_DATA] = pinned(clientAst.symbols.moved());
    this.graph.ast.moduleScope.room[INDEX_BAKE_CLIENT_DATA].become(clientAst.moduleScope.moved());
    this.graph.ast.charFreq.room[INDEX_BAKE_CLIENT_DATA] = clientAst.charFreq;
    this.graph.ast.exportsRef.room[INDEX_BAKE_CLIENT_DATA] = clientAst.exportsRef;
    this.graph.ast.moduleRef.room[INDEX_BAKE_CLIENT_DATA] = clientAst.moduleRef;
    this.graph.ast.wrapperRef.room[INDEX_BAKE_CLIENT_DATA] = clientAst.wrapperRef;
    this.graph.ast.topLevelAwaitKeyword.room[INDEX_BAKE_CLIENT_DATA] = clientAst.topLevelAwaitKeyword;
    this.graph.ast.tlaCheck.room[INDEX_BAKE_CLIENT_DATA] = clientAst.tlaCheck;
    this.graph.ast.namedImports.room[INDEX_BAKE_CLIENT_DATA].become(clientAst.namedImports.moved());
    this.graph.ast.namedExports.room[INDEX_BAKE_CLIENT_DATA] = pinned(clientAst.namedExports.moved());
    this.graph.ast.exportStarImportRecords.room[INDEX_BAKE_CLIENT_DATA].become(clientAst.exportStarImportRecords.moved());
    this.graph.ast.dynamicImportAliases.room[INDEX_BAKE_CLIENT_DATA].become(clientAst.dynamicImportAliases.moved());
    this.graph.ast.topLevelSymbolsToParts.room[INDEX_BAKE_CLIENT_DATA] = pinned(clientAst.topLevelSymbolsToParts.moved());
    this.graph.ast.scopeUses.room[INDEX_BAKE_CLIENT_DATA] = clientAst.scopeUses;
    this.graph.ast.commonjsNamedExports.room[INDEX_BAKE_CLIENT_DATA] = pinned(clientAst.commonjsNamedExports.moved());
    this.graph.ast.redirectImportRecordIndex.room[INDEX_BAKE_CLIENT_DATA] = clientAst.redirectImportRecordIndex;
    this.graph.ast.target.room[INDEX_BAKE_CLIENT_DATA] = clientAst.target;
    this.graph.ast.tsEnums.room[INDEX_BAKE_CLIENT_DATA] = pinned(clientAst.tsEnums.moved());
    this.graph.ast.flags.room[INDEX_BAKE_CLIENT_DATA] = clientAst.flags;
  }

  enqueueParseTask2(
    source: Pinned<Source>,
    loader: Loader,
    knownTarget: Target,
    moduleType: ModuleType,
    tsconfigOptions: TsconfigOptions,
  ): u32 {
    const sourceIndex = indexInit<u32>(this.graph.ast.len);
    // OOM/capacity: fire-and-forget
    const row = pinned(BundledAst.emptyIn());
    this.graph.ast.approximateNewlineCount.push(row.approximateNewlineCount);
    this.graph.ast.nestedScopeSlotCounts.push(row.nestedScopeSlotCounts);
    this.graph.ast.exportsKind.push(row.exportsKind);
    this.graph.ast.moduleType.push(row.moduleType);
    this.graph.ast.importRecords.push(row.importRecords.moved());
    this.graph.ast.hashbang.push(row.hashbang);
    this.graph.ast.directives.push(row.directives);
    this.graph.ast.exportDefaultAliasOfImport.push(row.exportDefaultAliasOfImport);
    this.graph.ast.parts.push(row.parts.moved());
    this.graph.ast.urlForCss.push(row.urlForCss);
    this.graph.ast.symbols.push(row.symbols.moved());
    this.graph.ast.moduleScope.push(row.moduleScope.moved());
    this.graph.ast.charFreq.push(row.charFreq);
    this.graph.ast.exportsRef.push(row.exportsRef);
    this.graph.ast.moduleRef.push(row.moduleRef);
    this.graph.ast.wrapperRef.push(row.wrapperRef);
    this.graph.ast.topLevelAwaitKeyword.push(row.topLevelAwaitKeyword);
    this.graph.ast.tlaCheck.push(row.tlaCheck);
    this.graph.ast.namedImports.push(row.namedImports.moved());
    this.graph.ast.namedExports.push(row.namedExports.moved());
    this.graph.ast.exportStarImportRecords.push(row.exportStarImportRecords.moved());
    this.graph.ast.dynamicImportAliases.push(row.dynamicImportAliases.moved());
    this.graph.ast.topLevelSymbolsToParts.push(row.topLevelSymbolsToParts.moved());
    this.graph.ast.scopeUses.push(row.scopeUses);
    this.graph.ast.commonjsNamedExports.push(row.commonjsNamedExports.moved());
    this.graph.ast.redirectImportRecordIndex.push(row.redirectImportRecordIndex);
    this.graph.ast.target.push(row.target);
    this.graph.ast.tsEnums.push(row.tsEnums.moved());
    this.graph.ast.flags.push(row.flags);
    this.graph.ast.len++;
    const old = pinned(source.moved());
    source.become(Source.default());
    const sideEffects = loaderSideEffects(loader);
    const buffer = pinned(astAllocVec_U8());
    const row2 = pinned(
      new BundlerInputFile(
        /* source */ old.moved(),
        /* secondaryPath */ astAllocVec_U8(),
        loader,
        sideEffects,
        astAllocVec<AdditionalFile>(),
        /* uniqueKeyForAdditionalFile */ buffer.bytes(),
        /* contentHashForAdditionalFile */ 0n,
        bundlerInternalBitFlagsDefault(),
        /* keyLoader */ null,
      ),
    );
    this.graph.inputFiles.source.push(row2.source.moved());
    this.graph.inputFiles.secondaryPath.push(row2.secondaryPath.moved());
    this.graph.inputFiles.loader.push(row2.loader);
    this.graph.inputFiles.sideEffects.push(row2.sideEffects);
    this.graph.inputFiles.additionalFiles.push(row2.additionalFiles.moved());
    this.graph.inputFiles.uniqueKeyForAdditionalFile.push(row2.uniqueKeyForAdditionalFile);
    this.graph.inputFiles.contentHashForAdditionalFile.push(row2.contentHashForAdditionalFile);
    this.graph.inputFiles.flags.push(row2.flags);
    this.graph.inputFiles.keyLoader.push(row2.keyLoader);
    this.graph.inputFiles.len++;
    // `core::mem::take` moved the real `Source` into `graph.inputFiles`,
    // leaving `*source` as `Default`. Read path/contents back from the
    // graph's stored copy (where the data now lives for the rest of the
    // bundle pass) so the `ParseTask` below sees the actual source bytes.
    const stored = multiArrayListItemsSource(this.graph.inputFiles)[sourceIndex];
    // `pretty`/`namespace` MUST
    // be preserved here (the SCB `separate_ssr_graph=false` caller passes a
    // source whose path went through `pathWithPrettyInitialized`, and
    // `ParseTask.run` builds the `Source` from `task.path` then swaps it
    // back into `inputFiles`, so dropping `pretty` would surface the
    // absolute path as the dev-server module key).
    const taskPath = pinned(stored.path.copy());
    const contents = detachLifetime(stored.getContents());
    const jsx = tsconfigOptions.jsx;
    jsx.development = this.transpilerForTarget(knownTarget).options.forcedJsxDevelopment();
    const ctx = this;
    const path = pinned(taskPath.copy());
    const contentsOrFd: ContentsOrFd = { kind: ContentsOrFdKind.Contents, value: contents };
    const sourceIndex2 = indexInit<u32>(sourceIndex);
    const { emitDecoratorMetadata, experimentalDecorators, useDefineForClassFields } = tsconfigOptions;
    const task = new ParseTask(
      path.moved(),
      /* secondaryPathForCommonjsInterop */ null,
      contentsOrFd,
      EXTERNAL_FREE_FUNCTION_NONE,
      SideEffects.HasSideEffects,
      loader,
      jsx.moved(),
      sourceIndex2,
      new Task(taskCallback),
      new Task(ioTaskCallback),
      { kind: ParseTaskStageKind.NeedsSourceCode },
      knownTarget,
      moduleType,
      emitDecoratorMetadata,
      experimentalDecorators,
      useDefineForClassFields,
      ctx,
      /* packageVersion */ NOTHING,
      /* packageName */ NOTHING,
      /* isEntryPoint */ false,
      /* onLoadDecidesHtmlImport */ false,
    );
    let taskLives = true;
    try {
      this.incrementScanCounter();
      // Handle onLoad plugins
      taskLives = false;
      const task2 = this.enqueueOnLoadPluginIfNeeded(task);
      if (task2 !== null) {
        let task2Lives = true;
        try {
          if (loaderShouldCopyForBundling(loader)) {
            const additionalFiles = multiArrayListItemsAdditionalFilesMut(this.graph.inputFiles)[sourceIndex];
            additionalFiles.push({ kind: AdditionalFileKind.SourceIndex, value: sourceIndex });
            multiArrayListItemsSideEffectsMut(this.graph.inputFiles)[sourceIndex] = SideEffects.NoSideEffectsPureData;
            this.graph.estimatedFileLoaderCount = (this.graph.estimatedFileLoaderCount + 1) >>> 0;
          }
          task2Lives = false;
          this.graph.pool.schedule(task2);
        } finally {
          if (task2Lives) dropParseTask(task2);
        }
      }
      return sourceIndex;
    } finally {
      if (taskLives) dropParseTask(task);
    }
  }

  getAllDependencies(linkerGraph: Pinned<LinkerGraph>, reachableFiles: Lasting<Index[]>, fetcher: Pinned<DependenciesScanner>): void {
    // Find all external dependencies from reachable files
    const externalDeps = pinned(StringSet.new());
    const importRecords = multiArrayListItemsImportRecords(this.graph.ast);
    // Check for either node or bun builtins
    // We don't use the list from .bun because that includes third-party packages in some cases.
    const sources = multiArrayListItemsSource(this.graph.inputFiles);
    for (const sourceIndex of reachableFiles) {
      const records = importRecords[sourceIndex].all();
      // A package may import itself by name, which is not a dependency to install. The
      // resolver already read this directory while bundling, so this is a cache hit.
      const dirInfoIgnoreError = this.transpiler.resolver.readDirInfoIgnoreError(sources[sourceIndex].path.sourceDir());
      const packageJSON = dirInfoIgnoreError !== null ? dirInfoIgnoreError.get<Pinned<DirInfo>>().enclosingPackageJson : null;
      const ownName = packageJSON !== null ? packageJSON.name : NOTHING;
      for (const record of records) {
        if (!indexIsValid(record.sourceIndex) && record.tag === Tag.None) {
          const path = record.path.text;
          // Record the package name only: `lodash/debounce` is part of `lodash`.
          // An npm scope is never empty, so `@/x` can only be a tsconfig `paths`
          // alias that matched nothing.
          const name = Package.parseName(path);
          if (
            name !== null &&
            !isSame(name, ownName) &&
            !(Alias.has(path, Target.Node, false) || startsWithText(path, "bun:") || isText(path, "bun")) &&
            !(Alias.has(name, Target.Node, false) || startsWithText(name, "bun:") || isText(name, "bun")) &&
            !startsWithText(name, "@/") &&
            isNpmPackageNameIgnoreLength(name)
          )
            externalDeps.insert(name);
        }
      }
    }
    const result = pinned(
      new DependenciesScannerResult(/* dependencies */ externalDeps.moved(), reachableFiles, /* bundleV2 */ this, linkerGraph),
    );
    fetcher.analyzer.onAnalyze(result);
  }

  static generateFromCli(
    transpiler: Transpiler,
    eventLoop: Gc<Ref<AnyEventLoop>> | null,
    reachableFilesCount: Ref<usize>,
    minifyDuration: Ref<u64>,
    sourceCodeSize: Ref<u64>,
    fetcher: Pinned<DependenciesScanner> | null,
  ): BuildResult {
    const this_ = BundleV2.init(transpiler, null, eventLoop, null);
    try {
      this_.uniqueKey = generateUniqueKey();
      this_.bunWatcher = this_.transpiler.resolver.watcher;
      if (this_.transpiler.log!.hasErrors()) throw new ThrownBundlerErrorError({ kind: BundlerErrorErrorKind.BuildFailed });
      const entryPoints: Lasting<Bytes[]> | null = this_.transpiler.options.entryPoints;
      this_.enqueueEntryPointsNormal(entryPoints);
      // Like `runFromJsInNewThread`: drain the pool, then report entry point errors.
      this_.waitForParse();
      minifyDuration.value = wrapU64(wrapI64(wrapI64(nanoTimestamp().low) - wrapI64(startTime().low)) / wrapI64(NS_PER_MS));
      sourceCodeSize.value = u64(this_.sourceCodeLength);
      if (this_.transpiler.log!.hasErrors()) throw new ThrownBundlerErrorError({ kind: BundlerErrorErrorKind.BuildFailed });
      this_.failIfNoEntryPoints();
      this_.typeCheck();
      this_.scanForSecondaryPaths();
      this_.disambiguatePrettyPaths();
      this_.processServerComponentManifestFiles();
      const reachableFiles = this_.findReachableFiles();
      // - 1 for the runtime
      reachableFilesCount.value = Math.max(reachableFiles.length - 1, 0);
      const additionalOutputFiles = pinned(this_.processFilesToCopy(reachableFiles));
      this_.addServerComponentBoundariesAsExtraEntryPoints();
      const linkerGraph = pinned(this_.createLinkerGraph());
      linkerGraph.additionalOutputFiles.become(additionalOutputFiles);
      const linker = LinkerContext.load(this_, linkerGraph, reachableFiles);
      let linkerLives = true;
      try {
        const chunks = viaLinkError(() => linker.link(this_.transpiler.log!));
        // Do this at the very end, after processing all the imports/exports so that we can follow exports as needed.
        if (fetcher !== null) {
          linkerLives = false;
          const linkerGraph = pinned(linker.intoGraph());
          this_.getAllDependencies(linkerGraph, reachableFiles, fetcher);
          return new BuildResult(new Vec<Pinned<OutputFile>>(), null, null);
        }
        const outputFiles = pinned(generateChunksInParallel(linker, this_.transpiler.log!, chunks, false));
        // Generate metafile if requested (the CLI build command writes the files)
        let metafile: Bytes | null;
        if (linker.options.metafile) {
          const m = caught(() => generate(linker, chunks), ThrownBundlerErrorError);
          if (!(m instanceof ThrownBundlerErrorError)) {
            metafile = m;
          } else {
            const err = m.error;
            printTintedTo(
              Destination.Stderr,
              c => `${c.yellow}warn${c.r}${c.d}:${c.r} Failed to generate metafile: ${formatted(f => errorFmt(err, f))}\n`,
            );
            flush();
            metafile = null;
          }
        } else {
          metafile = null;
        }
        // Markdown is generated later by the CLI build command
        return new BuildResult(outputFiles.moved(), metafile, null);
      } finally {
        if (linkerLives) dropLinkerContext(linker);
      }
    } finally {
      dropBundleV2(this_);
    }
  }

  /**
   * Build only the parse graph for the given entry points and return the
   * BundleV2 instance. No linking or code generation is performed; this is
   * used by `bun test --changed` to walk import records and compute which
   * test entry points transitively depend on a given set of source files.
   *
   * The caller owns the returned BundleV2. Dupe anything needed out of
   * the graph and then drop it — the
   * AST columns (`Vec<Symbol>` / `Vec<Part>` / …) live on
   * the global heap, not in `graph.heap`, so leaving the bundle alive is
   * not a bounded arena leak. The
   * worker pool is owned (created with `threadPool: None`), so tearing
   * it down does not touch the runtime VM's parse threads.
   */
  static scanModuleGraphFromCli(transpiler: Transpiler, eventLoop: Gc<Ref<AnyEventLoop>> | null, entryPoints: Lasting<Bytes[]>): BundleV2 {
    const this_ = BundleV2.init(transpiler, null, eventLoop, null);
    let thisLives = true;
    try {
      this_.uniqueKey = generateUniqueKey();
      if (this_.transpiler.log!.hasErrors()) throw new ThrownBundlerErrorError({ kind: BundlerErrorErrorKind.BuildFailed });
      // enqueueEntryPoints schedules the runtime task before any fallible
      // allocation. If a later allocation fails we must still drain the
      // pool so workers aren't left holding pointers into the caller's
      // stack-allocated Transpiler.
      const result = failureOf(() => this_.enqueueEntryPointsNormal(entryPoints), ThrownBundlerErrorError);
      if (result instanceof ThrownBundlerErrorError) {
        const err = result.error;
        this_.waitForParse();
        throw new ThrownBundlerErrorError(err);
      }
      // Even if entry point resolution produced errors we still wait for
      // all enqueued parse tasks to finish so the graph is consistent.
      this_.waitForParse();
      thisLives = false;
      return this_;
    } finally {
      if (thisLives) dropBundleV2(this_);
    }
  }

  static generateFromBakeProductionCli(
    entryPoints: Pinned<EntryPointMap>,
    serverTranspiler: Transpiler,
    bakeOptions: BakeOptions,
    eventLoop: Gc<Ref<AnyEventLoop>> | null,
  ): Vec<Pinned<OutputFile>> {
    const this_ = BundleV2.init(serverTranspiler, bakeOptions, eventLoop, null);
    try {
      this_.uniqueKey = generateUniqueKey();
      if (this_.transpiler.log!.hasErrors()) throw new ThrownBundlerErrorError({ kind: BundlerErrorErrorKind.BuildFailed });
      this_.enqueueEntryPointsBakeProduction(entryPoints);
      // Drain the pool, then report entry point errors (as `generateFromCli` does).
      this_.waitForParse();
      if (this_.transpiler.log!.hasErrors()) throw new ThrownBundlerErrorError({ kind: BundlerErrorErrorKind.BuildFailed });
      this_.scanForSecondaryPaths();
      this_.disambiguatePrettyPaths();
      this_.processServerComponentManifestFiles();
      const reachableFiles = this_.findReachableFiles();
      const additionalOutputFiles = pinned(this_.processFilesToCopy(reachableFiles));
      this_.addServerComponentBoundariesAsExtraEntryPoints();
      const linkerGraph = pinned(this_.createLinkerGraph());
      linkerGraph.additionalOutputFiles.become(additionalOutputFiles);
      const linker = LinkerContext.load(this_, linkerGraph, reachableFiles);
      try {
        const chunks = viaLinkError(() => linker.link(this_.transpiler.log!));
        if (chunks.length === 0) return new Vec<Pinned<OutputFile>>();
        return generateChunksInParallel(linker, this_.transpiler.log!, chunks, false);
      } finally {
        dropLinkerContext(linker);
      }
    } finally {
      dropBundleV2(this_);
    }
  }

  addServerComponentBoundariesAsExtraEntryPoints(): void {
    // Prepare server component boundaries. Each boundary turns into two
    // entry points, a client entrypoint and a server entrypoint.
    //
    // TODO: This should be able to group components by the user specified
    // entry points. This way, using two component files in a route does not
    // create two separate chunks. (note: bake passes each route as an entrypoint)
    const scbs = this.graph.serverComponentBoundaries;
    this.graph.entryPoints.reserve(scbs.list.len * 2);
    const all = serverComponentBoundaryMultiArrayListItemsSourceIndex(scbs.list);
    const ssrSourceIndex = multiArrayListItemsSsrSourceIndex(scbs.list);
    const count = Math.min(all.length, ssrSourceIndex.length);
    for (let i = 0; i < count; i++) {
      const originalIndex = all[i];
      const ssrIndex = ssrSourceIndex[i];
      for (const idx of [originalIndex, ssrIndex] as const) this.graph.entryPoints.push(indexInit<u32>(idx));
    }
  }

  processFilesToCopy(reachableFiles: Lasting<Index[]>): Vec<Pinned<OutputFile>> {
    const additionalOutputFiles = pinned(new Vec<Pinned<OutputFile>>());
    if (this.graph.estimatedFileLoaderCount > 0) {
      const inputFiles = pinned(graphMultiArrayListSplitMut(this.graph.inputFiles));
      const uniqueKeyForAdditionalFiles = inputFiles.uniqueKeyForAdditionalFile;
      const contentHashesForAdditionalFiles = inputFiles.contentHashForAdditionalFile;
      const sources = inputFiles.source;
      const additionalFiles = inputFiles.additionalFiles;
      const loaders = inputFiles.loader;
      const targets = multiArrayListItemsTarget(this.graph.ast);
      let hasUnusableOutputPath: boolean = false;
      const isExecutable = compileModeIsExecutable(this.transpiler.options.compileMode);
      // Without an output directory the paths are only returned, so they can have any length.
      const opensOutputPaths = this.transpiler.resolver.opts.outputDir.length !== 0 || isExecutable;
      const templates = pinned(new Vec<[usize, Pinned<PathTemplate>]>());
      for (const reachableSource of reachableFiles) {
        const key = uniqueKeyForAdditionalFiles[reachableSource];
        if (key.length !== 0) {
          const loader = loaders[reachableSource];
          const target = targets[reachableSource];
          let template: Pinned<PathTemplate>;
          if (loader === Loader.Text) {
            // Text modules ignore `--asset-naming`: without `[hash]`
            // two same-named files would share one path.
            template = PathTemplate.from(PATH_TEMPLATE_ASSET);
          } else {
            const template2 =
              this.graph.htmlImports.length !== 0 && this.transpiler.options.assetNaming.length === 0
                ? pinned(PathTemplate.from(PATH_TEMPLATE_ASSET_WITH_TARGET))
                : pinned(PathTemplate.from(PATH_TEMPLATE_ASSET));
            const assetNaming = this.targetTranspilers.forTarget(this.transpiler, target).options.assetNaming;
            if (assetNaming.length !== 0) template2.data = kept(assetNaming);
            template = template2;
          }
          const source = sources[reachableSource];
          // TODO: outbase
          const relative = pinned(GenericPath.relative(this.transpiler.options.rootDir, source.path.text));
          const pathname = PathName.init(relative.asSlice());
          const buffer = pinned(Buf.of(pathname.base));
          template.placeholder.name = buffer.bytes();
          const buffer2 = pinned(Buf.of(pathname.dir));
          template.placeholder.dir = buffer2.bytes();
          // In an executable `node:fs` finds `D:/a/b.txt`, and not `./b.txt`.
          if (pathsIsAbsolute(relative.asSlice()) && !isExecutable) template.resolveDir(this.transpiler.options.rootDir);
          let ext = pathname.ext;
          if (ext.length !== 0 && ext[0] === ch(".")) ext = ext.subarray(1);
          const buffer3 = pinned(Buf.of(ext));
          template.placeholder.ext = buffer3.bytes();
          template.placeholder.replaceBackslashes();
          if (template.needs(PlaceholderField.Hash))
            template.placeholder.hash = template.contentHash(contentHashesForAdditionalFiles[reachableSource]);
          if (template.needs(PlaceholderField.Target)) template.placeholder.target = kept(targetNamingPlaceholder(target));
          templates.push([reachableSource, template]);
        }
      }
      // Two assets whose hashes differ only past `[hash]`'s width get wider names.
      const end = templates.length;
      const hashed = pinned(new Vec<usize>());
      for (let item = 0; item < end; item++) {
        if (templates.room[item][1].placeholder.hash === null) continue;
        hashed.push(item);
      }
      const names = mappedList<usize, ContentHash>(hashed.all(), item => templates.room[item][1].placeholder.hash!);
      while (ContentHash.widenToDistinguish(names.all())) {}
      const all = hashed.all();
      const contentHashs = names.all();
      const count = Math.min(all.length, contentHashs.length);
      for (let i = 0; i < count; i++) {
        const i2 = all[i];
        const name = contentHashs[i];
        templates.room[i2][1].placeholder.hash = name;
      }
      // The output path of a copied file -> its output file and its module.
      const copied = pinned(StringHashMap.default2<[u32, usize], typeof OfBytes3>(OfBytes3));
      const pathTemplates = templates.all();
      for (const [index, template] of pathTemplates) {
        const loader = loaders[index];
        const contentHash = contentHashesForAdditionalFiles[index];
        const v = pinned(new Buf());
        unfailing(() => template.print(v, !isExecutable), ThrownErrorError);
        toPortableInPlace(v.bytes());
        let outputPath = v.bytes();
        // One file under two `with { type }` loaders is two modules of the same bytes.
        const x = copied.inner.get(outputPath);
        if (x !== null) {
          const [outputFile, other] = x;
          if (contentHashesForAdditionalFiles[other] === contentHash && isSame(sources[other].path.text, sources[index].path.text)) {
            // An executable reads the loader of an embedded file when it runs.
            if (!isExecutable || loaders[other] === loader) {
              additionalFiles[index].push({ kind: AdditionalFileKind.OutputFile, value: outputFile });
              continue;
            }
            template.placeholder.hash = template.contentHash(wrapU64(~contentHash));
            const v = pinned(new Buf());
            unfailing(() => template.print(v, !isExecutable), ThrownErrorError);
            // Like a chunk's `finalRelPath`: `/`-separated on every platform.
            toPortableInPlace(v.bytes());
            outputPath = v.bytes();
          }
        }
        copied.put<typeof OfBytes3>(outputPath, [additionalOutputFiles.length, index]);
        const source = sources[index];
        if (opensOutputPaths && !template.checkOutputPath(this.transpiler.log!, source.path.pretty, outputPath)) {
          hasUnusableOutputPath = true;
          continue;
        }
        // Hand the existing `source.contents` buffer to the
        // OutputFile — no copy: move the contents
        // out instead of `toVec()`-cloning,
        // which is prohibitively expensive for large assets.
        const contentsLen = cowDeref_U8s(source.contents).length;
        const old = source.contents;
        source.contents = cowDefault_739<Bytes, Pinned<Buf>>(vecExprFlagsDefault);
        const contents = old.kind === CowKind.Owned ? old.value.bytes() : kept(old.value);
        const buffer = pinned(Buf.of(source.path.text));
        const sourceIndex = genericIndexToOptional(genericIndexInit(index >>> 0));
        const data: OptionsData = { kind: OptionsDataKind.Buffer, data: contents };
        const hash = template.contentHash(contentHashesForAdditionalFiles[index]);
        additionalOutputFiles.push(
          OutputFile.init(
            new BundlerOutputFileOptions(
              loader,
              Loader.File,
              hash,
              /* sourceMapIndex */ null,
              /* bytecodeIndex */ null,
              /* moduleInfoIndex */ null,
              outputPath,
              sourceIndex,
              /* size */ contentsLen,
              /* inputPath */ buffer.bytes(),
              /* displaySize */ 0,
              OutputKind.Asset,
              /* isExecutable */ false,
              data,
              Side.Client,
              /* entryPointIndex */ null,
              /* referencedCssChunks */ [],
              BakeExtra.default(),
            ),
          ),
        );
        additionalFiles[index].push({ kind: AdditionalFileKind.OutputFile, value: additionalOutputFiles.length - 1 });
      }
      if (hasUnusableOutputPath) throw new ThrownBundlerErrorError({ kind: BundlerErrorErrorKind.BuildFailed });
    }
    return additionalOutputFiles.moved();
  }

  /** See `dispatch::Turn.answerSent`. */
  answerSent(): void {
    "use inline";
    const completion = this.completion;
    if (completion !== null) completion.turn.answerSent();
  }

  answerTaken(): void {
    "use inline";
    const completion = this.completion;
    if (completion !== null) completion.turn.answerTaken();
  }

  onLoadAsync(load: Load): void {
    let loadLives = true;
    try {
      const owner = load.owner;
      if (owner.kind === LoadOwnerKind.Waiter) {
        owner.waiter.value.answerLoad(load.value);
        return;
      }
      this.answerSent();
      loadLives = false;
      const load2 = intoRaw_Load(load);
      // Dispatch to the loop that *owns* `BundleV2`.
      // For `Bun.build` this is a Mini loop running on the bundler thread, so
      // `onLoad` must land there — not on the JS plugin loop — or it will
      // mutate `graph` / allocate from `graph.heap` off-thread.
      const anyLoop = this.anyLoop();
      if (anyLoop.kind === AnyEventLoopKind.Js) {
        const answered = take(load2);
        const poster = this.jsPoster!;
        postToJsPostBoxed_LoadAnswered(poster, answered);
        return;
      }
      const mini = anyLoop.value;
      mini.enqueueTaskConcurrentWithExtraCtx(load2, onLoadMini, 0);
      return;
    } finally {
      if (loadLives) dropLoad(load);
    }
  }

  onResolveAsync(resolve: Resolve): void {
    const owner = resolve.owner;
    if (owner.kind === ResolveOwnerKind.Waiter) {
      owner.value.value.answerResolve(resolve.value);
      return;
    }
    this.answerSent();
    const resolve2 = intoRaw(resolve);
    // See `onLoadAsync` — must dispatch on the bundler's own loop.
    const anyLoop = this.anyLoop();
    if (anyLoop.kind === AnyEventLoopKind.Js) {
      const answered = take(resolve2);
      const poster = this.jsPoster!;
      postToJsPostBoxed_ResolveAnswered(poster, answered);
      return;
    }
    const mini = anyLoop.value;
    mini.enqueueTaskConcurrentWithExtraCtx(resolve2, onResolveMini, 0);
  }

  static onLoad(load: Load, this_: BundleV2): void {
    "use noinline";
    let loadPartLives = true;
    try {
      const owner = load.owner;
      if (owner.kind !== LoadOwnerKind.Bundle) unreachable();
      const parseTask = owner.value;
      loadPartLives = false;
      let parseTaskLives = true;
      try {
        const sourceIndex = parseTask.sourceIndex;
        const path = pinned(parseTask.path.copy());
        this_.graph.pluginRequests = (this_.graph.pluginRequests - 1) >>> 0;
        this_.answerTaken();
        if (load.calledDefer && load.deferEpoch === this_.graph.deferEpoch) {
          // Answered while `.defer()`red and before that batch was drained (cancelled, or a plugin
          // that did not wait): its unit is still parked in `deferredPending`; move it back so this
          // answer accounts for it like any other.
          this_.graph.deferredPending = (this_.graph.deferredPending - 1) >>> 0;
          this_.graph.pendingItems = (this_.graph.pendingItems + 1) >>> 0;
        }
        // `helpCatchMemoryIssues` was a mimalloc TLH probe; bumpalo has no equivalent.
        // `logMut()` returns an unbounded `&mut Log` (backref to the
        // arena/DevServer-owned log) so the `&mut this.graph.*` reborrows
        // below type-check without per-use-site `unsafe { &mut *log }`.
        const log = this_.transpiler.log!;
        // TODO: watcher
        const x = load.value;
        switch (x.kind) {
          case LoadValueKind.NoMatch: {
            const source = multiArrayListItemsSource(this_.graph.inputFiles)[sourceIndex];
            // If it's a file namespace, we should run it through the parser like normal.
            // The file could be on disk.
            if (source.path.isFile()) {
              if (parseTask.onLoadDecidesHtmlImport && !this_.htmlImportAfterOnLoad(parseTask)) {
                this_.decrementScanCounter();
                return;
              }
              // The enqueue site left the asset bookkeeping to the plugin's answer.
              const index = parseTask.sourceIndex;
              if (loaderShouldCopyForBundling(multiArrayListItemsLoader(this_.graph.inputFiles)[index])) {
                multiArrayListItemsSideEffectsMut(this_.graph.inputFiles)[index] = SideEffects.NoSideEffectsPureData;
                this_.graph.estimatedFileLoaderCount = (this_.graph.estimatedFileLoaderCount + 1) >>> 0;
              }
              parseTaskLives = false;
              this_.graph.pool.schedule(parseTask);
              return;
            }
            // When it's not a file, this is a build error and we should report it.
            // we have no way of loading non-files.
            log.addErrorFmt<Pinned<Source> | null>(
              source,
              LOC_EMPTY,
              `Could not load ${displayed(quote(source.path.pretty))}: it is in the namespace ${displayed(quote(source.path.namespace))}, and no onLoad plugin loaded it`,
            );
            // An error occurred, prevent spinning the event loop forever
            this_.decrementScanCounter();
            return;
          }
          case LoadValueKind.Success: {
            const code = x.value;
            // `code`: LoadSuccess { source_code, loader }
            if (code.loader === Loader.Html && parseTask.onLoadDecidesHtmlImport && !this_.htmlImportAfterOnLoad(parseTask)) {
              this_.decrementScanCounter();
              return;
            }
            const sourceIndex = parseTask.sourceIndex;
            // When a plugin returns a file loader, we always need to populate additional_files
            const shouldCopyForBundling = loaderShouldCopyForBundling(code.loader);
            if (shouldCopyForBundling) {
              const additionalFiles = multiArrayListItemsAdditionalFilesMut(this_.graph.inputFiles)[sourceIndex];
              additionalFiles.push({ kind: AdditionalFileKind.SourceIndex, value: sourceIndex });
              multiArrayListItemsSideEffectsMut(this_.graph.inputFiles)[sourceIndex] = SideEffects.NoSideEffectsPureData;
              this_.graph.estimatedFileLoaderCount = (this_.graph.estimatedFileLoaderCount + 1) >>> 0;
            }
            if (code.loader !== Loader.Html) this_.buildEntryPointForMainTarget(parseTask);
            const next = code.loader;
            multiArrayListItemsLoaderMut(this_.graph.inputFiles)[sourceIndex] = next;
            const flagsMut = multiArrayListItemsFlagsMut(this_.graph.inputFiles);
            flagsMut[sourceIndex] = flagsMut[sourceIndex] | INPUT_FILE_FLAGS_IS_LOADED_BY_PLUGIN;
            // For copied assets keep the bytes Owned in `source.contents`
            // so `processFilesToCopy` can `mem::take` them zero-copy
            // (it would otherwise clone the whole asset). For everything
            // else, park them in `freeList` (drained at the very end of
            // the bundle's drop) and borrow, so the per-file
            // teardown loop is a no-op for the common no-plugin path.
            const sourceCode = detachLifetimeRef(code.sourceCode);
            let cow: Cow<Bytes, Pinned<Buf>>;
            if (shouldCopyForBundling) {
              cow = { kind: CowKind.Owned, value: pinned(Buf.of(code.sourceCode)) };
            } else {
              this_.freeList.push(code.sourceCode);
              cow = { kind: CowKind.Borrowed, value: sourceCode };
            }
            multiArrayListItemsSourceMut(this_.graph.inputFiles)[sourceIndex].contents = cow;
            parseTask.loader = code.loader as Loader | null;
            parseTask.contentsOrFd = { kind: ContentsOrFdKind.Contents, value: sourceCode } as ContentsOrFd;
            parseTaskLives = false;
            this_.graph.pool.schedule(parseTask);
            const bunWatcher = this_.bunWatcher;
            if (bunWatcher !== null) {
              if (!this_.shouldAddWatcherPlugin(path.namespace, path.text)) return;
              // TODO: support explicit watchFiles array. this is not done
              // right now because DevServer requires a table to map
              // watched files and dirs to their respective dependants.
              let file: Pinned<File> | null;
              if (REQUIRES_FILE_DESCRIPTORS) {
                let file2: Pinned<File> | ThrownSysErrorError;
                try {
                  const self = pinned(GenericPath.fromU8(path.text));
                  file2 = File.open(self.asSlice(), WATCH_OPEN_FLAGS, 0);
                } catch (e) {
                  if (!(e instanceof ThrownSysErrorError)) throw e;
                  file2 = e;
                }
                if (!(file2 instanceof ThrownSysErrorError)) file = file2;
                else return;
              } else {
                file = null;
              }
              const file2 = file;
              let fileLives = true;
              try {
                // Failures to watch are intentionally ignored.
                let result: true | ThrownSysErrorError;
                try {
                  fileLives = false;
                  bunWatcher.addFile(file, path.text, int(wyhashHash(path.text) & 0xffffffffn));
                  result = true;
                } catch (e) {
                  if (!(e instanceof ThrownSysErrorError)) throw e;
                  result = e;
                }
                return;
              } finally {
                if (fileLives) {
                  if (file2 !== null) file2.drop();
                }
              }
            } else {
              return;
            }
            break;
          }
          case LoadValueKind.Err: {
            const msg = x.value;
            const dev = this_.devServer;
            if (dev !== null) {
              const source = multiArrayListItemsSource(this_.graph.inputFiles)[sourceIndex];
              // A stack-allocated Log object containing the singular message
              const kind = msg.kind;
              const tempLog = new Log(
                bitOf(kind === Kind0.Warn),
                bitOf(kind === Kind0.Err),
                vecOf([msg]),
                Level.Warn,
                /* lineColumnTracker */ null,
              );
              unfailing(
                () =>
                  dev.handleParseTaskFailure(
                    { kind: BundlerErrorErrorKind.Plugin },
                    targetBakeGraph(parseTask.knownTarget),
                    source.path.keyForIncrementalGraph(),
                    tempLog,
                    this_,
                  ),
                ThrownBundlerErrorError,
              );
            } else {
              const kind = msg.kind;
              log.msgs.push(msg);
              log.errors = (log.errors + bitOf(kind === Kind0.Err)) >>> 0;
              log.warnings = (log.warnings + bitOf(kind === Kind0.Warn)) >>> 0;
            }
            // An error occurred, prevent spinning the event loop forever
            this_.decrementScanCounter();
            return;
          }
          case LoadValueKind.Pending:
            unreachable();
        }
        unreachable();
      } finally {
        if (parseTaskLives) dropParseTask(parseTask);
      }
      unreachable();
    } finally {
      if (loadPartLives) dropLoadOwner(load.owner);
    }
    unreachable();
  }

  /** An onResolve answer gave an import record of this file its module. */
  recordPatchedByPluginAnswer(importerSourceIndex: u32): void {
    const atPlugins = this.recordsAtPlugins.getPtrMutU32(importerSourceIndex);
    if (atPlugins !== null) aim<RecordsAtPlugins>(atPlugins, aimed<RecordsAtPlugins>(atPlugins).withPatched(true));
  }

  /** Runs the barrel pass that skipped the plugin-routed records of the file (#40606), once all of them are back. */
  pluginAnswerDone(importerSourceIndex: u32): void {
    const atPlugins = this.recordsAtPlugins.getPtrMutU32(importerSourceIndex);
    if (atPlugins === null) return;
    aim<RecordsAtPlugins>(
      atPlugins,
      aimed<RecordsAtPlugins>(atPlugins).withPending((aimed<RecordsAtPlugins>(atPlugins).pending - 1) >>> 0),
    );
    if (aimed<RecordsAtPlugins>(atPlugins).pending > 0) return;
    const patched = aimed<RecordsAtPlugins>(atPlugins).patched;
    this.recordsAtPlugins.swapRemoveRecordsAtPlugins(importerSourceIndex);
    if (patched) this.scheduleBarrelImportsAfterPluginResolve(importerSourceIndex);
  }

  /** Re-run the idempotent barrel seeding pass after a plugin `onResolve` result patches a record that the importer's parse-completion pass saw unresolved and skipped (#40606). */
  scheduleBarrelImportsAfterPluginResolve(importerSourceIndex: u32): void {
    if (!this.isBarrelOptimizationEnabled()) return;
    if (importerSourceIndex >= this.graph.ast.len) return;
    const astTarget = multiArrayListItemsTarget(this.graph.ast)[importerSourceIndex];
    const scheduled = scheduleBarrelDeferredImports(this, importerSourceIndex, astTarget);
    // Barrel-scheduled parse tasks bypass the scan counter; account for them as `onParseTaskComplete` does.
    this.graph.pendingItems = (this.graph.pendingItems + scheduled) >>> 0;
  }

  static onResolve(resolve: Resolve, this_: BundleV2): void {
    "use noinline";
    this_.graph.pluginRequests = (this_.graph.pluginRequests - 1) >>> 0;
    this_.answerTaken();
    const importerSourceIndex = resolve.importRecord.importerSourceIndex;
    // Runs last: the decrement can finish a dev server bundle, which frees `this`.
    const this2 = pinned(
      guard<BundleV2>(this_, this3 => {
        // Before the decrement: the barrel pass can schedule parse tasks.
        this3.pluginAnswerDone(importerSourceIndex);
        this3.decrementScanCounter();
      }),
    );
    try {
      const this_ = this2.value;
      if (this_ === null) unreachable();
      // `helpCatchMemoryIssues` was a mimalloc TLH probe; bumpalo has no equivalent.
      const x = resolve.value;
      switch (x.kind) {
        case ResolveValueKind.NoMatch: {
          // If it's a file namespace, we should run it through the resolver like normal.
          //
          // The file could be on disk.
          if (isText(resolve.importRecord.namespace, "file")) {
            if (resolve.importRecord.kind === ImportKind.EntryPointBuild) {
              if (this_.framework === null) {
                // `Bun.build` and `bun build`: the entry point goes on as if no plugin matched it.
                const slot = resolve.importRecord.importRecordIndex;
                const result = caught(
                  (): EntryPointModule => this_.enqueueUnmatchedEntryPoint(resolve.importRecord.specifier),
                  ThrownBundlerErrorError,
                );
                if (!(result instanceof ThrownBundlerErrorError) && result.kind === EntryPointModuleKind.New) {
                  const sourceIndex = this_.graph.entryPoints.length > 0 ? this_.graph.entryPoints.pop() : null;
                  // Store the original entry point name for virtual entries that fall back to file resolution
                  if (sourceIndex !== null) {
                    // An import made the module first. It is an entry point too.
                    this_.setEntryPoint(slot, sourceIndex);
                  }
                } else if (!(result instanceof ThrownBundlerErrorError) && result.kind === EntryPointModuleKind.Existing) {
                  const index = result.value;
                  if (!this_.graph.entryPoints.all().some(x => x === index)) this_.setExistingEntryPoint(slot, index);
                }
                return;
              }
              const target = resolve.importRecord.originalTarget;
              const dotSlash: Gc<Ref<Pinned<Buf> | null>> = new Ref<Pinned<Buf> | null>(null);
              const resolved = caught(
                (): Pinned<ResolverResultResult> =>
                  resolveEntryPoint(
                    this_.transpilerForTarget(target),
                    resolve.importRecord.specifier,
                    new ToRef<Pinned<Buf> | null>(dotSlash),
                  ),
                ThrownBundlerErrorError,
              );
              if (!!(resolved instanceof ThrownBundlerErrorError)) return;
              const result2 = caught(
                (): u32 | null => this_.enqueueEntryItem(resolved, true, target, resolve.importRecord.loader),
                ThrownBundlerErrorError,
              );
              if (!!(result2 instanceof ThrownBundlerErrorError)) return;
              const sourceIndex: u32 | null = result2;
              if (sourceIndex !== null) this_.graph.entryPointOriginalNames.put(sourceIndex, resolve.importRecord.specifier);
              return;
            }
            const scheduled = this_.resolveRecordsOfParsedFile(
              resolve.importRecord.importerSourceIndex,
              resolve.importRecord.originalTarget,
              [resolve.importRecord.importRecordIndex],
              { kind: PluginAnswerKind.Declined },
            );
            this_.graph.pendingItems = (this_.graph.pendingItems + scheduled) >>> 0;
            this_.recordPatchedByPluginAnswer(resolve.importRecord.importerSourceIndex);
            return;
          }
          const ref = new Ref<DevServerHandle | null>(this_.devServer);
          const log = BundleV2.logForResolutionFailuresImpl(
            ref,
            this_.transpiler,
            resolve.importRecord.sourceFile,
            targetBakeGraph(resolve.importRecord.originalTarget),
          );
          this_.devServer = ref.value;
          // When it's not a file, this is an error and we should report it.
          //
          // We have no way of loading non-files.
          if (resolve.importRecord.kind === ImportKind.EntryPointBuild) {
            log.addErrorFmt<Pinned<Source> | null>(
              null,
              LOC_EMPTY,
              `Could not resolve ${displayed(quote(resolve.importRecord.specifier))}: it is in the namespace ${displayed(quote(resolve.importRecord.namespace))}, and no onResolve plugin resolved it`,
            );
            return;
          }
          const source = multiArrayListItemsSource(this_.graph.inputFiles)[resolve.importRecord.importerSourceIndex];
          const range = resolve.importRecord.range;
          log.addRangeErrorFmt(
            source,
            range,
            `Could not resolve ${displayed(quote(resolve.importRecord.specifier))}: it is in the namespace ${displayed(quote(resolve.importRecord.namespace))}, and no onResolve plugin resolved it`,
          );
          return;
        }
        case ResolveValueKind.Success: {
          const result = x.value;
          const path = pinned(Path.init(result.path));
          if (result.namespace.length === 0 || isText(result.namespace, "file")) path.namespace = letters("file");
          else path.namespace = result.namespace;
          const path2 = pinned(pathInArena(path));
          const target = resolve.importRecord.originalTarget;
          const isEntryPoint = resolve.importRecord.kind === ImportKind.EntryPointBuild;
          if (result.external) {
            if (isEntryPoint) {
              const log = this_.logForResolutionFailures(resolve.importRecord.sourceFile, targetBakeGraph(target));
              log.addErrorFmt<Pinned<Source> | null>(
                null,
                LOC_EMPTY,
                `The entry point ${displayed(quote(resolve.importRecord.specifier))} cannot be marked as external`,
              );
            } else {
              // Like esbuild, print the external import with the path the plugin returned.
              // Answers run as posted tasks, after the importer's records are on the graph.
              const at = resolve.importRecord.importRecordIndex;
              const importRecord = multiArrayListItemsImportRecordsMut(this_.graph.ast)[resolve.importRecord.importerSourceIndex].room[at];
              importRecord.path.become(path2);
              importRecord.flags = (importRecord.flags & ~FLAGS_AT_ON_RESOLVE_PLUGINS) >>> 0;
            }
            return;
          }
          // The resolver is not asked about the path of a plugin: no package.json or tsconfig.json settings.
          const pathPair = pinned(new PathPair(path2.copy(), null));
          const jsx = pinned(this_.transpilerForTarget(target).options.jsx.clone());
          const answer = pinned(
            new ResolverResultResult(
              pathPair.moved(),
              jsx.moved(),
              /* packageJson */ null,
              SideEffects.HasSideEffects,
              ModuleType.Unknown,
              /* dirnameFd */ FD_INVALID,
              /* fileFd */ FD_INVALID,
              resolverResultInternalBitFlagsDefault(),
            ),
          );
          if (isEntryPoint) {
            this_.enqueueAnsweredEntryPoint(resolve.importRecord, answer);
            return;
          }
          const scheduled = this_.resolveRecordsOfParsedFile(
            resolve.importRecord.importerSourceIndex,
            target,
            [resolve.importRecord.importRecordIndex],
            { kind: PluginAnswerKind.Path, value: answer },
          );
          this_.graph.pendingItems = (this_.graph.pendingItems + scheduled) >>> 0;
          this_.recordPatchedByPluginAnswer(resolve.importRecord.importerSourceIndex);
          return;
        }
        case ResolveValueKind.Err: {
          const err = x.value;
          const log = this_.logForResolutionFailures(resolve.importRecord.sourceFile, targetBakeGraph(resolve.importRecord.originalTarget));
          const kind = err.kind;
          log.msgs.push(err);
          log.errors = (log.errors + bitOf(kind === Kind0.Err)) >>> 0;
          log.warnings = (log.warnings + bitOf(kind === Kind0.Warn)) >>> 0;
          return;
        }
        case ResolveValueKind.Pending:
          unreachable();
      }
      unreachable();
    } finally {
      this2.drop_2();
    }
    unreachable();
  }

  runFromJsInNewThread(entryPoints: Lasting<Bytes[]>): void {
    "use inline";
    this.uniqueKey = generateUniqueKey();
    if (this.transpiler.log!.errors > 0) throw new ThrownBundlerErrorError({ kind: BundlerErrorErrorKind.BuildFailed });
    this.enqueueEntryPointsNormal(entryPoints);
  }

  finishFromJs(): BuildResult {
    // We must wait for all the parse tasks to complete, even if there are errors.
    this.waitForParse();
    if (this.transpiler.log!.errors > 0) throw new ThrownBundlerErrorError({ kind: BundlerErrorErrorKind.BuildFailed });
    this.failIfNoEntryPoints();
    this.typeCheck();
    this.scanForSecondaryPaths();
    this.disambiguatePrettyPaths();
    this.processServerComponentManifestFiles();
    const linkerGraph = pinned(this.createLinkerGraph());
    const reachableFiles = this.findReachableFiles();
    linkerGraph.additionalOutputFiles.become(this.processFilesToCopy(reachableFiles));
    this.addServerComponentBoundariesAsExtraEntryPoints();
    const linker = LinkerContext.load(this, linkerGraph, reachableFiles);
    try {
      const chunks = viaLinkError(() => linker.link(this.transpiler.log!));
      if (this.transpiler.log!.errors > 0) throw new ThrownBundlerErrorError({ kind: BundlerErrorErrorKind.BuildFailed });
      const outputFiles = pinned(generateChunksInParallel(linker, this.transpiler.log!, chunks, false));
      // Generate metafile if requested
      let metafile: Bytes | null;
      if (linker.options.metafile) {
        const m = caught(() => generate(linker, chunks), ThrownBundlerErrorError);
        if (!(m instanceof ThrownBundlerErrorError)) {
          metafile = m;
        } else {
          const err = m.error;
          const p = errorName(err);
          printTintedTo(Destination.Stderr, c => `${c.yellow}warn${c.r}${c.d}:${c.r} Failed to generate metafile: ${p}\n`);
          flush();
          metafile = null;
        }
      } else {
        metafile = null;
      }
      // Generate markdown if metafile was generated and path specified
      let metafileMarkdown: Bytes | null = null;
      if (metafile !== null) {
        const mf = metafile;
        if (this.transpiler.options.metafileMarkdownPath.length !== 0) {
          const m = caught(() => generateMarkdown(mf), ThrownBundlerErrorError);
          if (!(m instanceof ThrownBundlerErrorError)) {
            metafileMarkdown = m;
          } else {
            const err = m.error;
            printTintedTo(
              Destination.Stderr,
              c => `${c.yellow}warn${c.r}${c.d}:${c.r} Failed to generate metafile markdown: ${formatted(f => errorFmt(err, f))}\n`,
            );
            flush();
            metafileMarkdown = null;
          }
        }
      }
      // Write metafile outputs to disk and add them as OutputFiles.
      // Metafile paths are relative to outdir, like all other output files.
      const outdir = this.transpiler.resolver.opts.outputDir;
      if (this.transpiler.options.metafileJsonPath.length !== 0) {
        if (metafile !== null) {
          writeMetafileOutput(outputFiles, outdir, this.transpiler.options.metafileJsonPath, metafile, OutputKind.MetafileJson);
        }
      }
      if (this.transpiler.options.metafileMarkdownPath.length !== 0) {
        if (metafileMarkdown !== null) {
          writeMetafileOutput(
            outputFiles,
            outdir,
            this.transpiler.options.metafileMarkdownPath,
            metafileMarkdown,
            OutputKind.MetafileMarkdown,
          );
        }
      }
      return new BuildResult(outputFiles.moved(), metafile, metafileMarkdown);
    } finally {
      dropLinkerContext(linker);
    }
  }

  shouldAddWatcherPlugin(namespace: Bytes, path: Bytes): boolean {
    "use inline";
    return isText(namespace, "file") && pathsIsAbsolute(path) && this.shouldAddWatcher(path);
  }

  shouldAddWatcher(path: Bytes): boolean {
    "use inline";
    if (this.devServer !== null) return indexOf(path, letters("/node_modules/")) === null;
    // `bun build --watch` has always watched node_modules
    return true;
  }

  enqueueOnResolvePluginIfNeeded(
    sourceIndex: u32,
    importRecord: Pinned<ImportRecord>,
    sourceFile: Bytes,
    importRecordIndex: u32,
    originalTarget: Target,
    pluginAnswer: PluginAnswer,
  ): boolean {
    const plugins = this.pluginsRef();
    if (plugins !== null) {
      // The plugins get each record once.
      if (pluginAnswer.kind !== PluginAnswerKind.NotAsked) return false;
      // `ImportRecord.path` is `Path`; `has_any_matches`
      // takes the structurally-identical `Path`. Rebuild the
      // resolver-crate variant from the same backing slices (the FFI side
      // only reads `.text` / `.namespace`).
      const matchPath = pinned(Path.initWithNamespace(importRecord.path.text, importRecord.path.namespace));
      const made = FROZEN.lock();
      let frozen: Pinned<Frozen> | null;
      try {
        frozen = made.unsynchronizedValue.all().find(item => item.of === plugins) ?? null;
      } finally {
        made.drop();
      }
      if (frozen === null || frozen.hasMatch(matchPath, false)) {
        // This is where onResolve plugins are enqueued
        this.incrementScanCounter();
        importRecord.flags = (importRecord.flags | FLAGS_AT_ON_RESOLVE_PLUGINS) >>> 0;
        const atPlugins = pinned(this.recordsAtPlugins.getOrPutRecordsAtPlugins(sourceIndex));
        if (!atPlugins.foundExisting) aim<RecordsAtPlugins>(atPlugins.valuePtr, RecordsAtPlugins.default2());
        const to = atPlugins.valuePtr;
        aim<RecordsAtPlugins>(to, aimed<RecordsAtPlugins>(to).withPending((aimed<RecordsAtPlugins>(to).pending + 1) >>> 0));
        this.dispatchResolve(
          new MiniImportRecord(
            importRecord.kind,
            sourceFile,
            importRecord.path.namespace,
            /* specifier */ importRecord.path.text,
            sourceIndex,
            importRecordIndex,
            importRecord.range,
            originalTarget,
            /* loader */ null,
          ),
        );
        return true;
      }
    }
    return false;
  }

  /**
   * `loader`: see `requestedFileLoader`.
   * `slot`: the place in `graph.entryPoints` held for the module of the answer. `null`: the end.
   */
  enqueueEntryPointOnResolvePluginIfNeeded(entryPoint: Bytes, target: Target, loader: Loader | null, slot: usize | null): boolean {
    const plugins = this.pluginsRef();
    if (plugins !== null) {
      const tempPath = pinned(Path.init(entryPoint));
      tempPath.namespace = letters("file");
      const made = FROZEN.lock();
      let frozen: Pinned<Frozen> | null;
      try {
        frozen = made.unsynchronizedValue.all().find(item => item.of === plugins) ?? null;
      } finally {
        made.drop();
      }
      if (frozen === null || frozen.hasMatch(tempPath, false)) {
        this.incrementScanCounter();
        // No importer for entry points
        // Sentinel value for entry points
        this.dispatchResolve(
          new MiniImportRecord(
            ImportKind.EntryPointBuild,
            /* sourceFile */ NOTHING,
            /* namespace */ letters("file"),
            /* specifier */ allocSliceCopy2(entryPoint),
            /* importerSourceIndex */ 0xffffffff,
            /* importRecordIndex */ slot !== null ? slot >>> 0 : 0xffffffff,
            RANGE_NONE,
            target,
            loader,
          ),
        );
        return true;
      }
    }
    return false;
  }

  /** True when the import went to the onResolve plugins and an onLoad plugin has a filter for the file. */
  onLoadDecidesHtmlImport(pluginAnswer: PluginAnswer, path: Pinned<Path>): boolean {
    if (pluginAnswer.kind === PluginAnswerKind.NotAsked) return false;
    const pluginsRef = this.pluginsRef();
    if (pluginsRef !== null) {
      const made = FROZEN.lock();
      let frozen: Pinned<Frozen> | null;
      try {
        frozen = made.unsynchronizedValue.all().find(item => item.of === pluginsRef) ?? null;
      } finally {
        made.drop();
      }
      return frozen === null || frozen.hasMatch(path, true);
    }
    return false;
  }

  dispatchResolve(record: Pinned<MiniImportRecord>): void {
    "use inline";
    this.graph.pluginRequests = (this.graph.pluginRequests + 1) >>> 0;
    Resolve.dispatch(Resolve.init(this, record), this);
  }

  /** `null`: a `Load` took the task. Otherwise the caller schedules it. */
  enqueueOnLoadPluginIfNeeded(parse: ParseTask): ParseTask | null {
    let parseLives = true;
    try {
      const plugins = this.pluginsRef();
      if (plugins !== null) {
        const made = FROZEN.lock();
        let frozen: Pinned<Frozen> | null;
        try {
          frozen = made.unsynchronizedValue.all().find(item => item.of === plugins) ?? null;
        } finally {
          made.drop();
        }
        if (frozen === null || frozen.hasMatch(parse.path, true)) {
          // This is where onLoad plugins are enqueued
          parseLives = false;
          const owner: LoadOwner = { kind: LoadOwnerKind.Bundle, value: parse };
          let ownerLives = true;
          try {
            this.graph.pluginRequests = (this.graph.pluginRequests + 1) >>> 0;
            ownerLives = false;
            Load.dispatch(Load.init(this, owner), this);
            return null;
          } finally {
            if (ownerLives) dropLoadOwner(owner);
          }
        }
      }
      if (isText(parse.path.namespace, "dataurl")) {
        const dataUrl = caught(() => DataURL.parse(parse.path.text), ThrownParseDataURLError);
        if (!(!(dataUrl instanceof ThrownParseDataURLError) && dataUrl !== null)) {
          parseLives = false;
          return parse;
        }
        const maybeDecoded = caught((): Pinned<Buf> => dataUrl.decodeData(), ThrownDecodeDataError);
        if (!!(maybeDecoded instanceof ThrownDecodeDataError)) {
          parseLives = false;
          return parse;
        }
        // The SAME allocation is both tracked for free at `deinit` and
        // borrowed as the parse-task contents. `freeList` owns it for the
        // bundle's lifetime; `ParseTask` is strictly shorter-lived, so the
        // raw-slice borrow is sound. No clone, no leak.
        this.freeList.push(maybeDecoded.bytes());
        if (this.freeList.length === 0) unreachable();
        const decoded = detachLifetimeRef(this.freeList.room[this.freeList.length - 1]);
        parse.contentsOrFd = { kind: ContentsOrFdKind.Contents, value: decoded } as ContentsOrFd;
        const category = dataUrl.decodeMimeType().category;
        let loader: Loader;
        switch (category) {
          case Category.Javascript:
            loader = Loader.Js;
            break;
          case Category.Css:
            loader = Loader.Css;
            break;
          case Category.Json:
            loader = Loader.Json;
            break;
          default:
            loader = parse.loader ?? Loader.File;
        }
        parse.loader = loader as Loader | null;
      }
      parseLives = false;
      return parse;
    } finally {
      if (parseLives) dropParseTask(parse);
    }
  }

  /** A task reads the primary path, also when `active` (`Result.path`) is the secondary one. */
  parseTaskPath(result: Pinned<ResolverResultResult>, active: Pinned<Path>, target: Target): Path {
    if (result.pathPair.primary.isDisabled) {
      return unfailing(() => this.pathWithPrettyInitialized(result.pathPair.primary, target), ThrownBundlerErrorError).moved();
    }
    return active.copy();
  }

  pathWithPrettyInitialized(path: Pinned<Path>, target: Target): Path {
    "use inline";
    return genericPathWithPrettyInitialized(path, target, FileSystem.get().topLevelDir());
  }

  reserveSourceIndexesForBake(): void {
    const fw = this.framework;
    if (fw === null) return;
    if (fw.serverComponents === null) return;
    // Call this after
    this.graph.ast.approximateNewlineCount.reserve(2);
    this.graph.ast.nestedScopeSlotCounts.reserve(2);
    this.graph.ast.exportsKind.reserve(2);
    this.graph.ast.moduleType.reserve(2);
    this.graph.ast.importRecords.reserve(2);
    this.graph.ast.hashbang.reserve(2);
    this.graph.ast.directives.reserve(2);
    this.graph.ast.exportDefaultAliasOfImport.reserve(2);
    this.graph.ast.parts.reserve(2);
    this.graph.ast.urlForCss.reserve(2);
    this.graph.ast.symbols.reserve(2);
    this.graph.ast.moduleScope.reserve(2);
    this.graph.ast.charFreq.reserve(2);
    this.graph.ast.exportsRef.reserve(2);
    this.graph.ast.moduleRef.reserve(2);
    this.graph.ast.wrapperRef.reserve(2);
    this.graph.ast.topLevelAwaitKeyword.reserve(2);
    this.graph.ast.tlaCheck.reserve(2);
    this.graph.ast.namedImports.reserve(2);
    this.graph.ast.namedExports.reserve(2);
    this.graph.ast.exportStarImportRecords.reserve(2);
    this.graph.ast.dynamicImportAliases.reserve(2);
    this.graph.ast.topLevelSymbolsToParts.reserve(2);
    this.graph.ast.scopeUses.reserve(2);
    this.graph.ast.commonjsNamedExports.reserve(2);
    this.graph.ast.redirectImportRecordIndex.reserve(2);
    this.graph.ast.target.reserve(2);
    this.graph.ast.tsEnums.reserve(2);
    this.graph.ast.flags.reserve(2);
    this.graph.inputFiles.source.reserve(2);
    this.graph.inputFiles.secondaryPath.reserve(2);
    this.graph.inputFiles.loader.reserve(2);
    this.graph.inputFiles.sideEffects.reserve(2);
    this.graph.inputFiles.additionalFiles.reserve(2);
    this.graph.inputFiles.uniqueKeyForAdditionalFile.reserve(2);
    this.graph.inputFiles.contentHashForAdditionalFile.reserve(2);
    this.graph.inputFiles.flags.reserve(2);
    this.graph.inputFiles.keyLoader.reserve(2);
    // The statics are `LazyLock<Source>` and `Source` is not `Clone`, so
    // rebuild an owned `Source` from the static's clonable fields
    // (`path`, `index`).
    const path = pinned(SERVER_VIRTUAL_SOURCE.deref().path.copy());
    const index = SERVER_VIRTUAL_SOURCE.deref().index;
    const serverSource = pinned(
      new Source(
        path.moved(),
        /* contents */ { kind: CowKind.Borrowed, value: NOTHING },
        /* identifierName */ { kind: CowKind.Borrowed, value: NOTHING },
        index,
      ),
    );
    const path2 = pinned(CLIENT_VIRTUAL_SOURCE.deref().path.copy());
    const index2 = CLIENT_VIRTUAL_SOURCE.deref().index;
    const clientSource = pinned(
      new Source(
        path2.moved(),
        /* contents */ { kind: CowKind.Borrowed, value: NOTHING },
        /* identifierName */ { kind: CowKind.Borrowed, value: NOTHING },
        index2,
      ),
    );
    // OOM/capacity: fire-and-forget
    const buffer = pinned(astAllocVec_U8());
    const row = pinned(
      new BundlerInputFile(
        serverSource.moved(),
        /* secondaryPath */ astAllocVec_U8(),
        Loader.Js,
        SideEffects.NoSideEffectsPureData,
        astAllocVec<AdditionalFile>(),
        /* uniqueKeyForAdditionalFile */ buffer.bytes(),
        /* contentHashForAdditionalFile */ 0n,
        bundlerInternalBitFlagsDefault(),
        /* keyLoader */ null,
      ),
    );
    this.graph.inputFiles.source.push(row.source.moved());
    this.graph.inputFiles.secondaryPath.push(row.secondaryPath.moved());
    this.graph.inputFiles.loader.push(row.loader);
    this.graph.inputFiles.sideEffects.push(row.sideEffects);
    this.graph.inputFiles.additionalFiles.push(row.additionalFiles.moved());
    this.graph.inputFiles.uniqueKeyForAdditionalFile.push(row.uniqueKeyForAdditionalFile);
    this.graph.inputFiles.contentHashForAdditionalFile.push(row.contentHashForAdditionalFile);
    this.graph.inputFiles.flags.push(row.flags);
    this.graph.inputFiles.keyLoader.push(row.keyLoader);
    this.graph.inputFiles.len++;
    // OOM/capacity: fire-and-forget
    const buffer2 = pinned(astAllocVec_U8());
    const row2 = pinned(
      new BundlerInputFile(
        clientSource.moved(),
        /* secondaryPath */ astAllocVec_U8(),
        Loader.Js,
        SideEffects.NoSideEffectsPureData,
        astAllocVec<AdditionalFile>(),
        /* uniqueKeyForAdditionalFile */ buffer2.bytes(),
        /* contentHashForAdditionalFile */ 0n,
        bundlerInternalBitFlagsDefault(),
        /* keyLoader */ null,
      ),
    );
    this.graph.inputFiles.source.push(row2.source.moved());
    this.graph.inputFiles.secondaryPath.push(row2.secondaryPath.moved());
    this.graph.inputFiles.loader.push(row2.loader);
    this.graph.inputFiles.sideEffects.push(row2.sideEffects);
    this.graph.inputFiles.additionalFiles.push(row2.additionalFiles.moved());
    this.graph.inputFiles.uniqueKeyForAdditionalFile.push(row2.uniqueKeyForAdditionalFile);
    this.graph.inputFiles.contentHashForAdditionalFile.push(row2.contentHashForAdditionalFile);
    this.graph.inputFiles.flags.push(row2.flags);
    this.graph.inputFiles.keyLoader.push(row2.keyLoader);
    this.graph.inputFiles.len++;
    const row3 = pinned(BundledAst.emptyIn());
    this.graph.ast.approximateNewlineCount.push(row3.approximateNewlineCount);
    this.graph.ast.nestedScopeSlotCounts.push(row3.nestedScopeSlotCounts);
    this.graph.ast.exportsKind.push(row3.exportsKind);
    this.graph.ast.moduleType.push(row3.moduleType);
    this.graph.ast.importRecords.push(row3.importRecords.moved());
    this.graph.ast.hashbang.push(row3.hashbang);
    this.graph.ast.directives.push(row3.directives);
    this.graph.ast.exportDefaultAliasOfImport.push(row3.exportDefaultAliasOfImport);
    this.graph.ast.parts.push(row3.parts.moved());
    this.graph.ast.urlForCss.push(row3.urlForCss);
    this.graph.ast.symbols.push(row3.symbols.moved());
    this.graph.ast.moduleScope.push(row3.moduleScope.moved());
    this.graph.ast.charFreq.push(row3.charFreq);
    this.graph.ast.exportsRef.push(row3.exportsRef);
    this.graph.ast.moduleRef.push(row3.moduleRef);
    this.graph.ast.wrapperRef.push(row3.wrapperRef);
    this.graph.ast.topLevelAwaitKeyword.push(row3.topLevelAwaitKeyword);
    this.graph.ast.tlaCheck.push(row3.tlaCheck);
    this.graph.ast.namedImports.push(row3.namedImports.moved());
    this.graph.ast.namedExports.push(row3.namedExports.moved());
    this.graph.ast.exportStarImportRecords.push(row3.exportStarImportRecords.moved());
    this.graph.ast.dynamicImportAliases.push(row3.dynamicImportAliases.moved());
    this.graph.ast.topLevelSymbolsToParts.push(row3.topLevelSymbolsToParts.moved());
    this.graph.ast.scopeUses.push(row3.scopeUses);
    this.graph.ast.commonjsNamedExports.push(row3.commonjsNamedExports.moved());
    this.graph.ast.redirectImportRecordIndex.push(row3.redirectImportRecordIndex);
    this.graph.ast.target.push(row3.target);
    this.graph.ast.tsEnums.push(row3.tsEnums.moved());
    this.graph.ast.flags.push(row3.flags);
    this.graph.ast.len++;
    const row4 = pinned(BundledAst.emptyIn());
    this.graph.ast.approximateNewlineCount.push(row4.approximateNewlineCount);
    this.graph.ast.nestedScopeSlotCounts.push(row4.nestedScopeSlotCounts);
    this.graph.ast.exportsKind.push(row4.exportsKind);
    this.graph.ast.moduleType.push(row4.moduleType);
    this.graph.ast.importRecords.push(row4.importRecords.moved());
    this.graph.ast.hashbang.push(row4.hashbang);
    this.graph.ast.directives.push(row4.directives);
    this.graph.ast.exportDefaultAliasOfImport.push(row4.exportDefaultAliasOfImport);
    this.graph.ast.parts.push(row4.parts.moved());
    this.graph.ast.urlForCss.push(row4.urlForCss);
    this.graph.ast.symbols.push(row4.symbols.moved());
    this.graph.ast.moduleScope.push(row4.moduleScope.moved());
    this.graph.ast.charFreq.push(row4.charFreq);
    this.graph.ast.exportsRef.push(row4.exportsRef);
    this.graph.ast.moduleRef.push(row4.moduleRef);
    this.graph.ast.wrapperRef.push(row4.wrapperRef);
    this.graph.ast.topLevelAwaitKeyword.push(row4.topLevelAwaitKeyword);
    this.graph.ast.tlaCheck.push(row4.tlaCheck);
    this.graph.ast.namedImports.push(row4.namedImports.moved());
    this.graph.ast.namedExports.push(row4.namedExports.moved());
    this.graph.ast.exportStarImportRecords.push(row4.exportStarImportRecords.moved());
    this.graph.ast.dynamicImportAliases.push(row4.dynamicImportAliases.moved());
    this.graph.ast.topLevelSymbolsToParts.push(row4.topLevelSymbolsToParts.moved());
    this.graph.ast.scopeUses.push(row4.scopeUses);
    this.graph.ast.commonjsNamedExports.push(row4.commonjsNamedExports.moved());
    this.graph.ast.redirectImportRecordIndex.push(row4.redirectImportRecordIndex);
    this.graph.ast.target.push(row4.target);
    this.graph.ast.tsEnums.push(row4.tsEnums.moved());
    this.graph.ast.flags.push(row4.flags);
    this.graph.ast.len++;
  }

  /**
   * Returns true when barrel optimization is enabled. Barrel optimization
   * can apply to any package with sideEffects: false or listed in
   * optimize_imports, so it is always enabled during bundling.
   */
  isBarrelOptimizationEnabled(): boolean {
    return true;
  }

  static runResolutionForParseTask(
    parseResult: Pinned<BundlerParseTaskResult>,
    this_: BundleV2,
    resolveQueue: Pinned<ModuleMap<ParseTask, typeof OfBytes2>>,
  ): void {
    const r = parseResult.value;
    if (r.kind !== ResultValueKind.Success) unreachable();
    const result = r.value;
    // Capture these before resolveImportRecords, since on error we overwrite
    // parse_result.value (invalidating the `result` pointer).
    const sourceIndex = result.source.index;
    const target = result.ast.target;
    const room = pinned(
      new ResolveImportRecordCtx(result.ast.importRecords.all(), result.source, result.loader, target, /* onlyRecords */ null, {
        kind: PluginAnswerKind.NotAsked,
      }),
    );
    const lastError = this_.resolveImportRecords(room, resolveQueue);
    if (lastError !== null) {
      resolveQueue.clear();
      // A failed file's imports are not followed: the queue is cleared
      // above. That includes the records barrel optimization deferred, so
      // a later request must not un-defer them. (The graph row keeps only
      // the records: it has no `target` to resolve them against.)
      for (const record of result.ast.importRecords.all()) record.flags = (record.flags & ~FLAGS_IS_BARREL_DEFERRED) >>> 0;
      // Preserve the parsed import_records on the graph so any plugin
      // onResolve tasks already dispatched for *other* records in this
      // same file can still dereference
      // `graph.ast.items(.import_records)[importer_source_index]` when
      // they complete. Without this, the graph entry stays at
      // JSAst.empty and the deferred plugin callback index-out-of-
      // bounds crashes in BundleV2.onResolve. In a
      // non-dev build the linker never runs after this error
      // (`transpiler.log.errors > 0` aborts before link time). The
      // dev server does link with failed files, but it filters them
      // out by their empty `parts` list and never reads a failed
      // file's import_records, so saving them is safe.
      const x = pinned(result.ast.importRecords.taken());
      multiArrayListItemsImportRecordsMut(this_.graph.ast)[sourceIndex].become(x);
      // Drops `result.stylesheet` too: `finishFromBakeDevServer` treats an entry point that has one as parsed CSS.
      parseResult.value = {
        kind: ResultValueKind.Err,
        value: new ResultError(lastError, Step.Resolve, Log.init(), target, sourceIndex),
      } as ResultValue;
    }
  }

  /**
   * Resolve all unresolved import records for a module, or only `ctx.onlyRecords`.
   * Skips records that are already resolved (valid source_index), unused, or internal.
   * Adds the new modules to `resolveQueue`, returns any fatal error. Also used by `resolveRecordsOfParsedFile`.
   */
  resolveImportRecords(
    ctx: Pinned<ResolveImportRecordCtx>,
    resolveQueue: Pinned<ModuleMap<ParseTask, typeof OfBytes2>>,
  ): BundlerErrorError | null {
    const { source, loader } = ctx;
    const sourceDir = source.path.sourceDir();
    const onlyRecords = ctx.onlyRecords;
    let estimatedResolveQueueCount: usize = 0;
    for (const importRecord of ctx.importRecords) {
      if ((importRecord.flags & FLAGS_IS_INTERNAL) !== 0) {
        importRecord.tag = Tag.Runtime;
        importRecord.sourceIndex = INDEX_RUNTIME;
      }
      // For non-dev-server builds, barrel-deferred records need their
      // source_index cleared so they don't get linked. For dev server,
      // skip this — is_unused is also set by ConvertESMExportsForHmr
      // deduplication, and clearing those source_indices breaks module
      // identity (e.g., __esModule on ESM namespace objects).
      if ((importRecord.flags & FLAGS_IS_UNUSED) !== 0 && this.devServer === null) importRecord.sourceIndex = INDEX_INVALID;
      estimatedResolveQueueCount += bitOf(
        !(
          (importRecord.flags & FLAGS_IS_INTERNAL) !== 0 ||
          (importRecord.flags & FLAGS_IS_UNUSED) !== 0 ||
          indexIsValid(importRecord.sourceIndex)
        ),
      );
    }
    if (onlyRecords !== null) estimatedResolveQueueCount = Math.min(estimatedResolveQueueCount, onlyRecords.length);
    let lastError: BundlerErrorError | null = null;
    const forDevServer = this.devServer !== null;
    const importRecords = ctx.importRecords;
    outer: for (let i = 0; i < importRecords.length; i++) {
      const importRecord = importRecords[i];
      if (!onlySelectedRecord(onlyRecords, i)) continue;
      // Preserve original import specifier before resolution modifies path
      if (importRecord.originalPath.length === 0) importRecord.originalPath = importRecord.path.text;
      if (
        (importRecord.flags & FLAGS_IS_UNUSED) !== 0 ||
        (importRecord.flags & FLAGS_IS_INTERNAL) !== 0 ||
        indexIsValid(importRecord.sourceIndex)
      )
        continue;
      const fw = this.framework;
      if (fw !== null) {
        // In the dev server, the HMR runtime provides `bun:bake/client` and
        // `bun:bake/server` to every framework. A production build has their data only
        // with server components.
        if (fw.serverComponents !== null || this.devServer !== null) {
          const isServer = targetIsServerSide(ctx.target);
          const src = isServer ? SERVER_VIRTUAL_SOURCE : CLIENT_VIRTUAL_SOURCE;
          if (isSame(importRecord.path.text, src.deref().path.pretty)) {
            if (this.devServer !== null) {
              importRecord.flags = (importRecord.flags | FLAGS_IS_EXTERNAL_WITHOUT_SIDE_EFFECTS) >>> 0;
              importRecord.sourceIndex = INDEX_INVALID;
            } else {
              if (isServer) this.graph.kitReferencedServerData = true;
              else this.graph.kitReferencedClientData = true;
              importRecord.path.namespace = letters("bun");
              importRecord.sourceIndex = u32IntoIndexInt(src.deref().index);
            }
            // Don't resolve TypeScript types
            // Don't resolve the runtime
            // Don't resolve pre-resolved imports
            continue;
          }
        }
      }
      if (isText(importRecord.path.text, "bun:wrap")) {
        importRecord.path.namespace = letters("bun");
        importRecord.tag = Tag.Runtime;
        importRecord.path.text = letters("wrap");
        importRecord.sourceIndex = INDEX_RUNTIME;
        continue;
      }
      if (targetIsBun(ctx.target)) {
        const replacement = Alias.get(importRecord.path.text, Target.Bun, this.transpiler.options.rewriteJestForTests);
        if (replacement !== null) {
          // When bundling node builtins, remove the "node:" prefix.
          // This supports special use cases where the bundle is put
          // into a non-node module resolver that doesn't support
          // node's prefix. https://github.com/oven-sh/bun/issues/18545
          importRecord.path.text = replacement.nodeBuiltin && !replacement.nodeOnlyPrefix ? replacement.path.subarray(5) : replacement.path;
          importRecord.tag = replacement.tag;
          importRecord.sourceIndex = INDEX_INVALID;
          importRecord.flags = (importRecord.flags | FLAGS_IS_EXTERNAL_WITHOUT_SIDE_EFFECTS) >>> 0;
          continue;
        }
        if (startsWithText(importRecord.path.text, "bun:")) {
          const builtin = Alias.bunPrefixedBuiltin(importRecord.path.text);
          if (builtin !== null) importRecord.path.become(Path.init(builtin));
          importRecord.sourceIndex = INDEX_INVALID;
          importRecord.flags = (importRecord.flags | FLAGS_IS_EXTERNAL_WITHOUT_SIDE_EFFECTS) >>> 0;
          // don't link bun
          continue;
        }
      }
      // By default, we treat .sqlite files as external.
      if (importRecord.loader === Loader.Sqlite) {
        importRecord.flags = (importRecord.flags | FLAGS_IS_EXTERNAL_WITHOUT_SIDE_EFFECTS) >>> 0;
        continue;
      }
      if (importRecord.loader === Loader.SqliteEmbedded)
        importRecord.flags = (importRecord.flags | FLAGS_IS_EXTERNAL_WITHOUT_SIDE_EFFECTS) >>> 0;
      if (this.enqueueOnResolvePluginIfNeeded(source.index, importRecord, source.path.text, i >>> 0, ctx.target, ctx.pluginAnswer))
        continue;
      // `bakeGraph` is the imported file's graph. Resolution failures are logged under the importer's graph.
      let bakeGraph: Graph;
      let target: Target;
      if (importRecord.tag === Tag.BakeResolveToSsrGraph) {
        if (this.framework === null) {
          this.logForResolutionFailures(source.path.text, targetBakeGraph(ctx.target)).addErrorFmt<Pinned<Source> | null>(
            source,
            importRecord.range.loc,
            "The 'bunBakeGraph' import attribute cannot be used outside of a Bun Bake bundle",
          );
          continue;
        }
        const isSupported = this.framework.serverComponents !== null && this.framework.serverComponents.separateSsrGraph;
        if (!isSupported) {
          this.logForResolutionFailures(source.path.text, targetBakeGraph(ctx.target)).addErrorFmt<Pinned<Source> | null>(
            source,
            importRecord.range.loc,
            "Framework does not have a separate SSR graph to put this import into",
          );
          continue;
        }
        bakeGraph = Graph.Ssr;
        target = Target.ServerComponentsSsr;
      } else {
        bakeGraph = targetBakeGraph(ctx.target);
        target = ctx.target;
      }
      // Check the FileMap first for in-memory files
      const fileMap = this.fileMap;
      if (fileMap !== null) {
        if (ctx.pluginAnswer.kind !== PluginAnswerKind.Path) {
          const fileMapResult = fileMap.resolve(source.path.text, importRecord.path.text, importRecord.kind);
          if (fileMapResult !== null) {
            const pathPrimary = pinned(fileMapResult.pathPair.primary.copy());
            const pathLoader2 =
              resolverPathLoader(Path.init(pathPrimary.text), this.transpilerForTarget(target).options.loaders) ?? Loader.File;
            const importRecordLoader = importRecord.loader ?? pathLoader2;
            importRecord.loader = importRecordLoader;
            const keyLoader = importRecordKeyLoader(importRecord, pathLoader2, target, forDevServer);
            const id = this.pathToSourceIndexMap(target).getKeyed(pathPrimary, keyLoader);
            if (id !== null) {
              importRecord.sourceIndex = indexInit<u32>(id);
              continue;
            }
            const keyPath = pinned(pathPrimary.copy());
            const entryRefKeyed = resolveQueue.entryRefKeyed(keyPath, keyLoader);
            if (entryRefKeyed.kind === EntryRefKind.Occupied) {
              const task = entryRefKeyed.value;
              importRecord.path.become(task.path);
              continue;
            }
            const entry = entryRefKeyed.value;
            let htmlImport: HtmlImport;
            if (importRecordLoader !== Loader.Html || !targetIsServerSide(target) || this.devServer !== null) {
              htmlImport = HtmlImport.No;
            } else if (this.onLoadDecidesHtmlImport(ctx.pluginAnswer, pathPrimary)) {
              htmlImport = HtmlImport.AfterOnLoad;
            } else {
              if (importRecord.kind === ImportKind.Stmt) importRecord.kind = ImportKind.HtmlManifest as ImportKind;
              htmlImport = HtmlImport.Manifest;
            }
            // For virtual files, use the path text as-is (no relative path computation needed).
            pathPrimary.pretty = allocSliceCopy2(pathPrimary.text);
            importRecord.path.become(pathPrimary);
            fileMapResult.pathPair.primary.become(pathPrimary);
            // Use transpiler JSX options, applying force_node_env like the disk path does
            const options = this.transpilerForTarget(target).options;
            const jsx = pinned(options.jsx.clone());
            jsx.development = options.forcedJsxDevelopment();
            const resolveTask = ParseTask.init(fileMapResult, fileMapResult.pathPair.primary.copy(), INDEX_INVALID, this);
            let resolveTaskLives = true;
            try {
              resolveTask.knownTarget = htmlImport === HtmlImport.Manifest ? Target.Browser : target;
              switch (htmlImport) {
                case HtmlImport.No:
                  break;
                case HtmlImport.Manifest: {
                  let result: true | ThrownBundlerErrorError;
                  try {
                    this.generateServerHtmlModule(pathPrimary, target, importRecord);
                    result = true;
                  } catch (e) {
                    if (!(e instanceof ThrownBundlerErrorError)) throw e;
                    result = e;
                  }
                  if (result instanceof ThrownBundlerErrorError) unreachable();
                  break;
                }
                default:
                  resolveTask.onLoadDecidesHtmlImport = true;
                  break;
              }
              resolveTask.jsx.become(jsx);
              resolveTask.loader = importRecordLoader as Loader | null;
              resolveTask.sideEffects = SideEffects.HasSideEffects;
              resolveTaskLives = false;
              entry.insert(resolveTask);
              continue;
            } finally {
              if (resolveTaskLives) dropParseTask(resolveTask);
            }
          }
        }
      }
      let hadBustedDirCache: boolean = false;
      let resolveResult: Pinned<ResolverResultResult>;
      for (;;) {
        // The module that an onResolve callback named stands in for the resolver's answer.
        const pluginAnswer = ctx.pluginAnswer;
        let resolved: Pinned<ResolverResultResult> | ThrownResolverErrorError;
        if (pluginAnswer.kind === PluginAnswerKind.Path) {
          const answer = pluginAnswer.value;
          const old = pinned(answer.moved());
          answer.become(ResolverResultResult.default());
          resolved = old;
        } else {
          try {
            resolved = this.transpilerForTarget(target).resolver.resolveWithFramework(sourceDir, importRecord.path.text, importRecord.kind);
          } catch (e) {
            if (!(e instanceof ThrownResolverErrorError)) throw e;
            resolved = e;
          }
        }
        if (!(resolved instanceof ThrownResolverErrorError)) {
          resolveResult = resolved;
          break;
        }
        const err = resolved.error;
        const log = this.logForResolutionFailures(source.path.text, targetBakeGraph(ctx.target));
        // Only perform directory busting when hot-reloading is enabled
        if (err.kind === ResolverErrorErrorKind.ModuleNotFound) {
          if (this.bunWatcher !== null) {
            if (!hadBustedDirCache) {
              // Only re-query if we previously had something cached.
              if (
                this.transpilerForTarget(target).resolver.bustDirCacheFromSpecifier(
                  source.path.text,
                  importRecord.path.text,
                  importRecord.kind,
                )
              ) {
                hadBustedDirCache = true;
                continue;
              }
            }
            const dev = this.devServer;
            if (dev !== null) {
              // Tell DevServer about the resolution failure.
              // use the source file target not the altered one
              unfailing(
                () =>
                  dev.trackResolutionFailure(
                    source.path.text,
                    cowDeref_U8s(pathOfSpecifier(importRecord.path.text, importRecord.kind)),
                    targetBakeGraph(ctx.target),
                    loader,
                  ),
                ThrownBundlerErrorError,
              );
            }
          }
        }
        // Disable failing packages from being printed.
        // This may cause broken code to write.
        // However, doing this means we tell them all the resolve errors
        // Rather than just the first one.
        importRecord.path.isDisabled = true;
        importRecord.flags = (importRecord.flags | FLAGS_WAS_UNRESOLVED) >>> 0;
        if (err.kind === ResolverErrorErrorKind.ModuleNotFound) {
          if ((importRecord.flags & FLAGS_HANDLES_IMPORT_ERRORS) === 0 && !this.transpiler.options.ignoreModuleResolutionErrors) {
            lastError = errorFromResolverErrorError(err);
            if (isPackagePath(importRecord.path.text)) {
              if (ctx.target === Target.Browser && isNodeBuiltin(importRecord.path.text)) {
                log.addResolveErrorWithTextDupe(
                  source,
                  importRecord.range,
                  `Browser build cannot ${asUtf8(importKindErrorLabel(importRecord.kind))} Node.js builtin: "${asUtf8(importRecord.path.text)}"${this.devServer === null ? ". To use Node.js builtins, set target to 'node' or 'bun'" : ""}`,
                  importRecord.path.text,
                  importRecord.kind,
                );
              } else if (
                !targetIsBun(ctx.target) &&
                (isText(importRecord.path.text, "bun") || startsWithText(importRecord.path.text, "bun:"))
              ) {
                log.addResolveErrorWithTextDupe(
                  source,
                  importRecord.range,
                  `Browser build cannot ${asUtf8(importKindErrorLabel(importRecord.kind))} Bun builtin: "${asUtf8(importRecord.path.text)}"${this.devServer === null ? ". When bundling for Bun, set target to 'bun'" : ""}`,
                  importRecord.path.text,
                  importRecord.kind,
                );
              } else {
                log.addResolveErrorWithTextDupe(
                  source,
                  importRecord.range,
                  `Could not resolve: "${asUtf8(importRecord.path.text)}". Maybe you need to "bun install"?`,
                  importRecord.path.text,
                  importRecord.kind,
                );
              }
            } else {
              const topLevelDir = FileSystem.get().topLevelDir();
              const text = importRecord.path.text;
              const path = stripPrefixBytes(text, topLevelDir);
              const belowRoot = path !== null && loader === Loader.Html ? toPortable(path) : null;
              const specifierToUse = belowRoot !== null ? cowDeref_U8s(belowRoot) : text;
              log.addResolveErrorWithTextDupe(
                source,
                importRecord.range,
                `Could not resolve: "${asUtf8(specifierToUse)}"`,
                specifierToUse,
                importRecord.kind,
              );
            }
          }
        } else {
          const report = (importRecord.flags & FLAGS_HANDLES_IMPORT_ERRORS) === 0 && !this.transpiler.options.ignoreModuleResolutionErrors;
          const ours = logUnhandledResolveError(log, source, importRecord.range, err, importRecord.path.text, importRecord.kind, report);
          if (!ours || report) lastError = errorFromResolverErrorError(err);
        }
        continue outer;
      }
      // if there were errors, lets go ahead and collect them all
      if (lastError !== null) continue;
      const path = resolveResult.pathConst();
      if (path === null) {
        importRecord.path.isDisabled = true as boolean;
        importRecord.sourceIndex = INDEX_INVALID;
        continue;
      }
      if (resultFlagsIsExternal(resolveResult.flags)) {
        if (
          resultFlagsExternalKind(resolveResult.flags) === ExternalKind.ExternalRewritePath &&
          !isSame(resolveResult.pathPair.primary.text, importRecord.path.text)
        )
          importRecord.path.become(resolveResult.pathPair.primary);
        if (resolveResult.primarySideEffectsData !== SideEffects.HasSideEffects) {
          importRecord.flags = (importRecord.flags | FLAGS_IS_EXTERNAL_WITHOUT_SIDE_EFFECTS) >>> 0;
        } else {
          importRecord.flags = (importRecord.flags & ~FLAGS_IS_EXTERNAL_WITHOUT_SIDE_EFFECTS) >>> 0;
        }
        importRecord.flags = (importRecord.flags | FLAGS_IS_EXTERNAL) >>> 0;
        continue;
      }
      // A module in a plugin's namespace has no path that `require.resolve()` could give.
      if (importRecord.kind === ImportKind.RequireResolve && !path.isFile()) continue;
      let htmlImport = HtmlImport.No;
      const devServer = this.devServerHandle();
      if (devServer !== null) {
        const isHtmlImport =
          resolverPathLoader(path, this.transpiler.options.loaders) === Loader.Html &&
          (importRecord.loader === null || importRecord.loader === Loader.Html);
        if (isHtmlImport && this.onLoadDecidesHtmlImport(ctx.pluginAnswer, path)) {
          htmlImport = HtmlImport.AfterOnLoad;
        } else {
          if (isHtmlImport) {
            // This use case is currently not supported. This error
            // blocks an assertion failure because the DevServer
            // reserves the HTML file's spot in IncrementalGraph for the
            // route definition.
            const log = this.logForResolutionFailures(source.path.text, targetBakeGraph(ctx.target));
            log.addRangeErrorFmt(source, importRecord.range, DEV_SERVER_HTML_IMPORT_ERROR);
            continue;
          }
          if (loader !== Loader.Css) {
            importRecord.sourceIndex = INDEX_INVALID;
            // An onResolve callback can name a module that the watcher never reports: the cache cannot tell when it is stale.
            if (ctx.pluginAnswer.kind !== PluginAnswerKind.Path) {
              const entry = devServer.isFileCached(path.text, bakeGraph);
              if (entry !== null) {
                const rel = pinned(GenericPath.relative(FileSystem.get().topLevelDir(), path.text).intoPortable());
                // A cached JSON or text module is also an `Asset`, but it has no asset URL.
                done3: {
                  if (loader === Loader.Html && entry === CacheKind.Asset) {
                    const hash = devServer.assetHash(path.text);
                    if (hash !== null) {
                      // Overload `path.text` to point to the final URL
                      // This information cannot be queried while printing because a lock wouldn't get held.
                      importRecord.path.text = path.text;
                      importRecord.path.namespace = letters("file");
                      importRecord.path.pretty = allocSliceCopy2(
                        bytesNear(`${ASSET_PREFIX}/${bytesToHexLowerString(bytesOf64(hash))}${asUtf8(extension(path.text))}`),
                      );
                      importRecord.path.isDisabled = false as boolean;
                      break done3;
                    }
                  }
                  importRecord.path.text = path.text;
                  importRecord.path.pretty = allocSliceCopy2(rel.asSlice());
                  let result: Pinned<Path>;
                  try {
                    result = this.pathWithPrettyInitialized(path, target);
                  } catch (e) {
                    if (!(e instanceof ThrownBundlerErrorError)) throw e;
                    unreachable();
                  }
                  importRecord.path.become(result);
                  if (loader === Loader.Html || entry === CacheKind.Css) importRecord.path.isDisabled = true as boolean;
                }
                continue;
              }
            }
          }
        }
      }
      const pathLoader2 = resolverPathLoader(path, this.transpilerForTarget(target).options.loaders) ?? Loader.File;
      let importRecordLoader: Loader;
      block: {
        const resolvedLoader = importRecord.loader ?? pathLoader2;
        // When an HTML file references a URL asset (e.g. <link rel="manifest" href="./manifest.json" />),
        // the file must be copied to the output directory as-is. If the resolved loader would
        // parse/transform the file (e.g. .json, .toml) rather than copy it, force the .file loader
        // so that `shouldCopyForBundling()` returns true and the asset is emitted.
        // Only do this for HTML sources — CSS url() imports should retain their original behavior.
        if (
          loader === Loader.Html &&
          importRecord.kind === ImportKind.Url &&
          !loaderShouldCopyForBundling(resolvedLoader) &&
          !loaderIsJavascriptLike(resolvedLoader) &&
          !loaderIsCss(resolvedLoader) &&
          resolvedLoader !== Loader.Html
        ) {
          importRecordLoader = Loader.File;
          // Do not use cached files for CSS.
          break block;
        }
        if (resolvedLoader === Loader.C && importRecord.kind === ImportKind.Url) {
          importRecordLoader = Loader.File;
          break block;
        }
        importRecordLoader = resolvedLoader;
        break block;
      }
      importRecord.loader = importRecordLoader as Loader | null;
      if (importRecordLoader === Loader.Html && targetIsServerSide(target) && this.devServer === null)
        htmlImport = HtmlImport.Manifest as HtmlImport;
      const keyLoader = importRecordKeyLoader(importRecord, pathLoader2, target, forDevServer);
      const id = this.pathToSourceIndexMap(target).getKeyed(path, keyLoader);
      if (id !== null) {
        if (this.devServer !== null && loader !== Loader.Html) {
          importRecord.path.become(multiArrayListItemsSource(this.graph.inputFiles)[id].path.copy());
        } else {
          importRecord.sourceIndex = indexInit<u32>(id);
        }
        continue;
      }
      if (htmlImport === HtmlImport.Manifest) {
        if (this.onLoadDecidesHtmlImport(ctx.pluginAnswer, path)) {
          htmlImport = HtmlImport.AfterOnLoad;
        } else if (importRecord.kind === ImportKind.Stmt) {
          // The linker wraps or splits what a `require()` or an `import()` loads, and looks at its kind for that.
          importRecord.kind = ImportKind.HtmlManifest as ImportKind;
        }
      }
      const entryRefKeyed = resolveQueue.entryRefKeyed(path, keyLoader);
      if (entryRefKeyed.kind === EntryRefKind.Occupied) {
        const task = entryRefKeyed.value;
        importRecord.path.become(task.path);
        continue;
      }
      const entry = entryRefKeyed.value;
      const jsxDevelopment = this.transpilerForTarget(target).options.forcedJsxDevelopment();
      let result: Pinned<Path>;
      try {
        result = this.pathWithPrettyInitialized(path, target);
      } catch (e) {
        if (!(e instanceof ThrownBundlerErrorError)) throw e;
        unreachable();
      }
      importRecord.path.become(result);
      const resolveTask = ParseTask.init(
        resolveResult,
        this.parseTaskPath(resolveResult, importRecord.path.copy(), target),
        INDEX_INVALID,
        this,
      );
      let resolveTaskLives = true;
      try {
        resolveTask.knownTarget =
          htmlImport === HtmlImport.Manifest || importRecord.kind === ImportKind.HtmlManifest ? Target.Browser : target;
        resolveTask.jsx.become(resolveResult.jsx.clone());
        resolveTask.jsx.development = jsxDevelopment;
        resolveTask.loader = importRecordLoader as Loader | null;
        const secondary = resolveResult.pathPair.secondary;
        if (secondary !== null) {
          if (!secondary.isDisabled && secondary !== path && !isSame(secondary.text, path.text))
            resolveTask.secondaryPathForCommonjsInterop = secondary.copy();
        }
        switch (htmlImport) {
          case HtmlImport.No:
            break;
          case HtmlImport.Manifest: {
            // `path` can still lack its pretty form.
            const page = pinned(importRecord.path.copy());
            try {
              this.generateServerHtmlModule(page, target, importRecord);
            } catch (e) {
              if (!(e instanceof ThrownBundlerErrorError)) throw e;
              unreachable();
            }
            break;
          }
          default:
            resolveTask.onLoadDecidesHtmlImport = true;
            break;
        }
        resolveTaskLives = false;
        entry.insert(resolveTask);
      } finally {
        if (resolveTaskLives) dropParseTask(resolveTask);
      }
    }
    return lastError;
  }

  /**
   * Process a resolve queue: create input file slots and schedule parse tasks.
   * Returns the number of newly scheduled tasks (for pending_items accounting).
   */
  processResolveQueue(resolveQueue: Pinned<ModuleMap<ParseTask, typeof OfBytes2>>, target: Target, importerSourceIndex: u32): i32 {
    let diff: i32 = 0;
    const selfPtr: BundleV2 | null = this;
    const devServerIsNone = this.devServer === null;
    const iterator = pinned(resolveQueue.files.byPath.inner.drain());
    const byLoader = resolveQueue.files.byLoader;
    const count = bitOf(byLoader !== null);
    const namespaces: Pinned<
      StringHashMap<Pinned<Table<ParseTask, typeof OfBytes2>>, Vec<Pinned<Table<ParseTask, typeof OfBytes2>>>, typeof OfBytes2>
    > | null = resolveQueue.namespaces;
    const count2 = bitOf(namespaces !== null);
    const all = pinned(new Vec<[Bytes, Bytes, Loader | null, ParseTask]>());
    try {
      for (let next = iterator.next(); next !== null; next = iterator.next()) {
        const f = (given: [Bytes, ParseTask]): [Bytes, Loader | null, ParseTask] => {
          const text = given[0];
          return [text, null, given[1]];
        };
        const f2 = (given: [Bytes, Loader | null, ParseTask]): [Bytes, Bytes, Loader | null, ParseTask] => {
          const [text, loader] = given;
          return [NOTHING, text, loader, given[2]];
        };
        all.push(f2(f(next)));
      }
    } finally {
      dropHashbrownMapDrainStringHashMapKeyBoxParseTask(iterator);
    }
    for (let i = 0; i < count; i++) {
      const byLoader2 = byLoader!;
      for (let i2 = 0; i2 < 23; i2++) {
        const loader = i2 as Loader;
        const map = byLoader2[i2];
        const iterator = pinned(map.inner.drain());
        try {
          for (let next = iterator.next(); next !== null; next = iterator.next()) {
            const f = (given: [Bytes, ParseTask]): [Bytes, Loader | null, ParseTask] => {
              const text = given[0];
              return [text, loader, given[1]];
            };
            const f2 = (given: [Bytes, Loader | null, ParseTask]): [Bytes, Bytes, Loader | null, ParseTask] => {
              const [text, givenLoader] = given;
              return [NOTHING, text, givenLoader, given[2]];
            };
            all.push(f2(f(next)));
          }
        } finally {
          dropHashbrownMapDrainStringHashMapKeyBoxParseTask(iterator);
        }
      }
    }
    for (let i = 0; i < count2; i++) {
      const namespaces2 = namespaces!;
      const iterator = pinned(namespaces2.inner.iterMut());
      for (let next = iterator.next(); next !== null; next = iterator.next()) {
        const [namespace, table] = next;
        const drain = pinned(table.byPath.inner.drain());
        const byLoader = table.byLoader;
        const count = bitOf(byLoader !== null);
        try {
          for (let next = drain.next(); next !== null; next = drain.next()) {
            const f = (given: [Bytes, ParseTask]): [Bytes, Loader | null, ParseTask] => {
              const text = given[0];
              return [text, null, given[1]];
            };
            const f2 = (given: [Bytes, Loader | null, ParseTask]): [Bytes, Bytes, Loader | null, ParseTask] => {
              const [text, loader] = given;
              return [namespace, text, loader, given[2]];
            };
            all.push(f2(f(next)));
          }
        } finally {
          dropHashbrownMapDrainStringHashMapKeyBoxParseTask(drain);
        }
        for (let i2 = 0; i2 < count; i2++) {
          const byLoader2 = byLoader!;
          for (let i3 = 0; i3 < 23; i3++) {
            const loader = i3 as Loader;
            const map = byLoader2[i3];
            const iterator = pinned(map.inner.drain());
            try {
              for (let next = iterator.next(); next !== null; next = iterator.next()) {
                const f = (given: [Bytes, ParseTask]): [Bytes, Loader | null, ParseTask] => {
                  const text = given[0];
                  return [text, loader, given[1]];
                };
                const f2 = (given: [Bytes, Loader | null, ParseTask]): [Bytes, Bytes, Loader | null, ParseTask] => {
                  const [text, givenLoader] = given;
                  return [namespace, text, givenLoader, given[2]];
                };
                all.push(f2(f(next)));
              }
            } finally {
              dropHashbrownMapDrainStringHashMapKeyBoxParseTask(iterator);
            }
          }
        }
      }
    }
    for (const [keyNamespace, keyText, keyLoader, newTask] of all.all()) {
      let newTask2Lives = true;
      try {
        const loader = newTask.loader ?? resolverPathLoader(newTask.path, this.transpiler.options.loaders) ?? Loader.File;
        const isHtmlEntrypoint =
          loader === Loader.Html && targetIsServerSide(target) && devServerIsNone && !newTask.onLoadDecidesHtmlImport;
        const map = isHtmlEntrypoint ? this.graph.buildGraphs[Target.Browser] : this.graph.buildGraphs[target];
        const existing = map.getOrPutKey(keyNamespace, keyText, keyLoader);
        if (!existing.foundExisting) {
          const secondaryPath = newTask.secondaryPathForCommonjsInterop;
          const source = pinned(Source.initEmptyFile(newTask.path.text));
          const sideEffects = newTask.sideEffects;
          const secondaryPath2 = secondaryPath !== null ? pinned(astAllocVecFromSlice_U8(secondaryPath.text)) : pinned(astAllocVec_U8());
          const buffer = pinned(astAllocVec_U8());
          const newInputFile = pinned(
            new BundlerInputFile(
              source.moved(),
              secondaryPath2.moved(),
              Loader.File,
              sideEffects,
              astAllocVec<AdditionalFile>(),
              /* uniqueKeyForAdditionalFile */ buffer.bytes(),
              /* contentHashForAdditionalFile */ 0n,
              bundlerInternalBitFlagsDefault(),
              keyLoader,
            ),
          );
          this.graph.hasAnySecondaryPaths = this.graph.hasAnySecondaryPaths || newInputFile.secondaryPath.length !== 0;
          this.graph.hasAnyKeyLoaders = this.graph.hasAnyKeyLoaders || keyLoader !== null;
          newInputFile.source.index = this.graph.inputFiles.len >>> 0;
          newInputFile.source.path.become(newTask.path);
          newInputFile.loader = loader;
          const newSourceIndex = newInputFile.source.index;
          newTask.sourceIndex = newSourceIndex;
          newTask.ctx = selfPtr;
          aim<u32>(existing.valuePtr, newTask.sourceIndex);
          diff = (diff + 1) | 0;
          this.graph.inputFiles.source.push(newInputFile.source.moved());
          this.graph.inputFiles.secondaryPath.push(newInputFile.secondaryPath.moved());
          this.graph.inputFiles.loader.push(newInputFile.loader);
          this.graph.inputFiles.sideEffects.push(newInputFile.sideEffects);
          this.graph.inputFiles.additionalFiles.push(newInputFile.additionalFiles.moved());
          this.graph.inputFiles.uniqueKeyForAdditionalFile.push(newInputFile.uniqueKeyForAdditionalFile);
          this.graph.inputFiles.contentHashForAdditionalFile.push(newInputFile.contentHashForAdditionalFile);
          this.graph.inputFiles.flags.push(newInputFile.flags);
          this.graph.inputFiles.keyLoader.push(newInputFile.keyLoader);
          this.graph.inputFiles.len++;
          // OOM/capacity: fire-and-forget
          const row = pinned(BundledAst.emptyIn());
          this.graph.ast.approximateNewlineCount.push(row.approximateNewlineCount);
          this.graph.ast.nestedScopeSlotCounts.push(row.nestedScopeSlotCounts);
          this.graph.ast.exportsKind.push(row.exportsKind);
          this.graph.ast.moduleType.push(row.moduleType);
          this.graph.ast.importRecords.push(row.importRecords.moved());
          this.graph.ast.hashbang.push(row.hashbang);
          this.graph.ast.directives.push(row.directives);
          this.graph.ast.exportDefaultAliasOfImport.push(row.exportDefaultAliasOfImport);
          this.graph.ast.parts.push(row.parts.moved());
          this.graph.ast.urlForCss.push(row.urlForCss);
          this.graph.ast.symbols.push(row.symbols.moved());
          this.graph.ast.moduleScope.push(row.moduleScope.moved());
          this.graph.ast.charFreq.push(row.charFreq);
          this.graph.ast.exportsRef.push(row.exportsRef);
          this.graph.ast.moduleRef.push(row.moduleRef);
          this.graph.ast.wrapperRef.push(row.wrapperRef);
          this.graph.ast.topLevelAwaitKeyword.push(row.topLevelAwaitKeyword);
          this.graph.ast.tlaCheck.push(row.tlaCheck);
          this.graph.ast.namedImports.push(row.namedImports.moved());
          this.graph.ast.namedExports.push(row.namedExports.moved());
          this.graph.ast.exportStarImportRecords.push(row.exportStarImportRecords.moved());
          this.graph.ast.dynamicImportAliases.push(row.dynamicImportAliases.moved());
          this.graph.ast.topLevelSymbolsToParts.push(row.topLevelSymbolsToParts.moved());
          this.graph.ast.scopeUses.push(row.scopeUses);
          this.graph.ast.commonjsNamedExports.push(row.commonjsNamedExports.moved());
          this.graph.ast.redirectImportRecordIndex.push(row.redirectImportRecordIndex);
          this.graph.ast.target.push(row.target);
          this.graph.ast.tsEnums.push(row.tsEnums.moved());
          this.graph.ast.flags.push(row.flags);
          this.graph.ast.len++;
          if (isHtmlEntrypoint) {
            this.ensureClientTranspiler();
            this.graph.entryPoints.push(newSourceIndex);
          }
          newTask2Lives = false;
          const newTask2 = this.enqueueOnLoadPluginIfNeeded(newTask);
          if (newTask2 === null) continue;
          let newTask3Lives = true;
          try {
            if (loaderShouldCopyForBundling(loader)) {
              const additionalFiles = multiArrayListItemsAdditionalFilesMut(this.graph.inputFiles)[importerSourceIndex];
              additionalFiles.push({ kind: AdditionalFileKind.SourceIndex, value: newTask2.sourceIndex });
              multiArrayListItemsSideEffectsMut(this.graph.inputFiles)[newTask2.sourceIndex] =
                SideEffects.NoSideEffectsPureData as SideEffects;
              this.graph.estimatedFileLoaderCount = (this.graph.estimatedFileLoaderCount + 1) >>> 0;
            }
            newTask3Lives = false;
            this.graph.pool.schedule(newTask2);
          } finally {
            if (newTask3Lives) dropParseTask(newTask2);
          }
        } else if (loaderShouldCopyForBundling(loader)) {
          const existingIdx = aimed<u32>(existing.valuePtr);
          const additionalFiles = multiArrayListItemsAdditionalFilesMut(this.graph.inputFiles)[importerSourceIndex];
          additionalFiles.push({ kind: AdditionalFileKind.SourceIndex, value: existingIdx });
          this.graph.estimatedFileLoaderCount = (this.graph.estimatedFileLoaderCount + 1) >>> 0;
        }
      } finally {
        if (newTask2Lives) dropParseTask(newTask);
      }
    }
    return diff;
  }

  /**
   * Patch source_index on import records from pathToSourceIndexMap. Called after
   * processResolveQueue has registered new modules.
   */
  patchImportRecordSourceIndices(importRecords: Pinned<Vec<Pinned<ImportRecord>>>, ctx: Pinned<PatchImportRecordsCtx>): void {
    // Borrowck rejects holding a `&this.graph` alias
    // across the `&mut self.graph.build_graphs[...]` borrow
    // below, so address the disjoint `self.graph.*` fields directly instead.
    const inputFileLoaders = multiArrayListItemsLoader(this.graph.inputFiles);
    const saveImportRecordSourceIndex =
      ctx.onlyRecords !== null || this.devServer === null || ctx.loader === Loader.Html || loaderIsCss(ctx.loader);
    // Inlined `this.pathToSourceIndexMap(ctx.target)` (== `&mut self.graph.build_graphs[target]`)
    // so borrowck sees it as disjoint from `this.graph.inputFiles` above.
    const at = ctx.target;
    const pathToSourceIndexMap = this.graph.buildGraphs[at];
    const importRecords2 = importRecords.all();
    const only = ctx.onlyRecords;
    if (only === null) {
      for (let i = 0; i < importRecords2.length; i++) {
        const record = importRecords2[i];
        const loader = record.loader;
        const keyLoader = loader !== null && (record.flags & FLAGS_KEYED_BY_LOADER) !== 0 ? loader : null;
        const sourceIndex = pathToSourceIndexMap.getKeyed(record.path, keyLoader);
        if (sourceIndex !== null && (record.flags & (FLAGS_AT_ON_RESOLVE_PLUGINS | FLAGS_IS_EXTERNAL)) === 0) {
          if (saveImportRecordSourceIndex || loaderIsCss(inputFileLoaders[sourceIndex])) record.sourceIndex = sourceIndex;
          const compare = getRedirectId(ctx.redirectImportRecordIndex);
          if (compare !== null) {
            if (compare === i >>> 0) pathToSourceIndexMap.putKeyed(ctx.sourcePath, ctx.sourceKeyLoader, sourceIndex);
          }
        }
      }
      return;
    }
    for (const item of only) {
      const record = importRecords2[item];
      const loader = record.loader;
      const keyLoader = loader !== null && (record.flags & FLAGS_KEYED_BY_LOADER) !== 0 ? loader : null;
      const sourceIndex = pathToSourceIndexMap.getKeyed(record.path, keyLoader);
      if (sourceIndex !== null && (record.flags & (FLAGS_AT_ON_RESOLVE_PLUGINS | FLAGS_IS_EXTERNAL)) === 0) {
        if (saveImportRecordSourceIndex || loaderIsCss(inputFileLoaders[sourceIndex])) record.sourceIndex = sourceIndex;
        const compare = getRedirectId(ctx.redirectImportRecordIndex);
        if (compare !== null) {
          // OOM-only Result
          if (compare === item >>> 0) pathToSourceIndexMap.putKeyed(ctx.sourcePath, ctx.sourceKeyLoader, sourceIndex);
        }
      }
    }
  }

  /** The late pass for `records` of a parsed file (ascending; the one record of a plugin answer). Returns the number of new parse tasks. */
  resolveRecordsOfParsedFile(importer: u32, target: Target, records: Lasting<u32[]>, pluginAnswer: PluginAnswer): i32 {
    const loader = multiArrayListItemsLoader(this.graph.inputFiles)[importer];
    // Move the records out so the `&mut self` calls below don't alias `graph.ast`.
    const all = multiArrayListItemsImportRecordsMut(this.graph.ast);
    const importRecords = pinned(all[importer].moved());
    all[importer].become(new Vec<Pinned<ImportRecord>>());
    const declined = pluginAnswer.kind === PluginAnswerKind.Declined;
    // The record that the plugins answered.
    let answered: usize | null;
    if (pluginAnswer.kind === PluginAnswerKind.NotAsked) {
      answered = null;
    } else {
      const i = records[0];
      if (i >= importRecords.length) {
        multiArrayListItemsImportRecordsMut(this.graph.ast)[importer].become(importRecords);
        return 0;
      }
      const record = importRecords.room[i];
      record.flags = (record.flags & ~FLAGS_AT_ON_RESOLVE_PLUGINS) >>> 0;
      answered = i;
    }
    // A copy: the row stays in place, because the pass reads it when a file imports itself.
    const row = multiArrayListItemsSource(this.graph.inputFiles)[importer];
    const source = pinned(
      new Source(
        row.path.copy(),
        { kind: CowKind.Borrowed, value: detachLifetime<Bytes>(row.getContents()) },
        /* identifierName */ { kind: CowKind.Borrowed, value: NOTHING },
        row.index,
      ),
    );
    let passRecords: Lasting<Pinned<ImportRecord>[]>;
    let onlyRecords: Lasting<u32[]> | null;
    if (answered !== null) {
      // The plugins answered one record: the pass visits it alone.
      passRecords = subarray(importRecords.room, answered, answered + 1);
      onlyRecords = null;
    } else {
      passRecords = importRecords.all();
      onlyRecords = records;
    }
    // One queue serves every late pass: most of them add no module, or one.
    const resolveQueue = pinned(this.lateResolveQueue.moved());
    this.lateResolveQueue.become(ModuleMap.default<ParseTask, typeof OfBytes2>(OfBytes2));
    let old2Lives = true;
    try {
      const lastError = this.resolveImportRecords(
        pinned(new ResolveImportRecordCtx(/* importRecords */ passRecords, source, loader, target, onlyRecords, pluginAnswer)),
        resolveQueue,
      );
      const scheduled = this.processResolveQueue(resolveQueue, target, importer);
      resolveQueue.clear();
      old2Lives = false;
      dropModuleMapBoxParseTask(this.lateResolveQueue);
      this.lateResolveQueue.become(resolveQueue);
      // The pass gave the answered record a module that exists. Its path is still the specifier as written, which can name another module.
      const hasModule = answered !== null && indexIsValid(importRecords.room[answered].sourceIndex);
      if (!hasModule)
        this.patchImportRecordSourceIndices(
          importRecords,
          new PatchImportRecordsCtx(
            source.path.copy(),
            /* sourceKeyLoader */ multiArrayListItemsKeyLoader(this.graph.inputFiles)[importer],
            loader,
            target,
            answered !== null ? multiArrayListItemsRedirectImportRecordIndex(this.graph.ast)[importer] : 0xffffffff,
            records,
          ),
        );
      if (answered !== null) {
        // The dev server links failed files too, and skips a file that has no parts.
        if (lastError !== null && this.devServer !== null) multiArrayListItemsPartsMut(this.graph.ast)[importer];
        const baseIndex = importRecords.room[answered].sourceIndex;
        if (declined && scheduled > 0 && indexIsValid(baseIndex)) {
          const madeLoader = multiArrayListItemsLoader(this.graph.inputFiles)[baseIndex];
          const madePath = pinned(multiArrayListItemsSource(this.graph.inputFiles)[baseIndex].path.copy());
          const madeKeyLoader = multiArrayListItemsKeyLoader(this.graph.inputFiles)[baseIndex];
          this.shareStylesheetSourceIndexAcrossGraphs(target, madeLoader, madePath, madeKeyLoader, baseIndex);
        }
      }
      multiArrayListItemsImportRecordsMut(this.graph.ast)[importer].become(importRecords);
      return scheduled;
    } finally {
      if (old2Lives) dropModuleMapBoxParseTask(resolveQueue);
    }
  }

  /** The lazy export of a page's manifest, for the row `sourceIndex`: what a server-side import of an HTML file points at. */
  htmlImportManifestAst(path: Pinned<Path>, sourceIndex: u32, target: Target): [Pinned<Source>, Pinned<BundledAst>] {
    const emptyHtmlFileSource = alloc<Pinned<Source>>(
      new Source(
        path.copy(),
        /* contents */ { kind: CowKind.Borrowed, value: NOTHING },
        /* identifierName */ { kind: CowKind.Borrowed, value: NOTHING },
        sourceIndex,
      ),
    );
    const jsParserOptions = pinned(ParseParseEntryOptions.init(this.transpilerForTarget(target).options.jsx.clone(), Loader.Html));
    jsParserOptions.bundle = true;
    const uniqueKey = allocSliceCopy2(
      bytesNear(displayed(new UniqueKey(this.uniqueKey, QueryKind.HtmlImport, this.graph.htmlImports.length))),
    );
    // Extract raw pointers so the `&mut self` borrow from
    // `transpilerForTarget` doesn't overlap `this.arena()` below.
    const transpiler = this.transpilerForTarget(target);
    const definePtr: Pinned<Define> | null = transpiler.options.define;
    const logPtr = transpiler.log;
    // We replace this runtime API call's ref later via .link on the Symbol.
    const via$bundlerErrorErrorFromJsParserErrorError$ThrownJsParserErrorError2: Pinned<Ast> | null = viaJsParserError(() =>
      newLazyExportAst(
        definePtr,
        jsParserOptions,
        logPtr!,
        Expr.init(
          pinned(
            new EString(
              /* data */ uniqueKey,
              /* next */ null,
              /* end */ null,
              /* ropeLen */ 0,
              /* preferTemplate */ false,
              /* isUtf16 */ false,
              /* tomlDatetime */ null,
            ),
          ),
          LOC_EMPTY,
          ownIntoDataStore,
        ),
        emptyHtmlFileSource,
        letters("__jsonParse"),
      ),
    );
    if (via$bundlerErrorErrorFromJsParserErrorError$ThrownJsParserErrorError2 === null) {
      throw new ThrownBundlerErrorError({ kind: BundlerErrorErrorKind.ParserError });
    }
    const astForHtmlEntrypoint = pinned(BundledAst.init(via$bundlerErrorErrorFromJsParserErrorError$ThrownJsParserErrorError2));
    return [emptyHtmlFileSource, astForHtmlEntrypoint];
  }

  generateServerHtmlModule(path: Pinned<Path>, target: Target, importRecord: Pinned<ImportRecord>): void {
    // Create a separate "virtual" module that becomes the manifest later on, and add it to the graph.
    const fakeSourceIndex = this.graph.inputFiles.len >>> 0;
    const [emptyHtmlFileSource, astForHtmlEntrypoint]: [Pinned<Source>, Pinned<BundledAst>] = this.htmlImportManifestAst(
      path,
      fakeSourceIndex,
      target,
    );
    const source = pinned(emptyHtmlFileSource.clone());
    const buffer = pinned(astAllocVec_U8());
    const fakeInputFile = pinned(
      new BundlerInputFile(
        source.moved(),
        /* secondaryPath */ astAllocVec_U8(),
        Loader.File,
        SideEffects.NoSideEffectsPureData,
        astAllocVec<AdditionalFile>(),
        /* uniqueKeyForAdditionalFile */ buffer.bytes(),
        /* contentHashForAdditionalFile */ 0n,
        bundlerInternalBitFlagsDefault(),
        /* keyLoader */ null,
      ),
    );
    this.graph.inputFiles.source.push(fakeInputFile.source.moved());
    this.graph.inputFiles.secondaryPath.push(fakeInputFile.secondaryPath.moved());
    this.graph.inputFiles.loader.push(fakeInputFile.loader);
    this.graph.inputFiles.sideEffects.push(fakeInputFile.sideEffects);
    this.graph.inputFiles.additionalFiles.push(fakeInputFile.additionalFiles.moved());
    this.graph.inputFiles.uniqueKeyForAdditionalFile.push(fakeInputFile.uniqueKeyForAdditionalFile);
    this.graph.inputFiles.contentHashForAdditionalFile.push(fakeInputFile.contentHashForAdditionalFile);
    this.graph.inputFiles.flags.push(fakeInputFile.flags);
    this.graph.inputFiles.keyLoader.push(fakeInputFile.keyLoader);
    this.graph.inputFiles.len++;
    // OOM/capacity: fire-and-forget
    this.graph.ast.approximateNewlineCount.push(astForHtmlEntrypoint.approximateNewlineCount);
    this.graph.ast.nestedScopeSlotCounts.push(astForHtmlEntrypoint.nestedScopeSlotCounts);
    this.graph.ast.exportsKind.push(astForHtmlEntrypoint.exportsKind);
    this.graph.ast.moduleType.push(astForHtmlEntrypoint.moduleType);
    this.graph.ast.importRecords.push(astForHtmlEntrypoint.importRecords.moved());
    this.graph.ast.hashbang.push(astForHtmlEntrypoint.hashbang);
    this.graph.ast.directives.push(astForHtmlEntrypoint.directives);
    this.graph.ast.exportDefaultAliasOfImport.push(astForHtmlEntrypoint.exportDefaultAliasOfImport);
    this.graph.ast.parts.push(astForHtmlEntrypoint.parts.moved());
    this.graph.ast.urlForCss.push(astForHtmlEntrypoint.urlForCss);
    this.graph.ast.symbols.push(astForHtmlEntrypoint.symbols.moved());
    this.graph.ast.moduleScope.push(astForHtmlEntrypoint.moduleScope.moved());
    this.graph.ast.charFreq.push(astForHtmlEntrypoint.charFreq);
    this.graph.ast.exportsRef.push(astForHtmlEntrypoint.exportsRef);
    this.graph.ast.moduleRef.push(astForHtmlEntrypoint.moduleRef);
    this.graph.ast.wrapperRef.push(astForHtmlEntrypoint.wrapperRef);
    this.graph.ast.topLevelAwaitKeyword.push(astForHtmlEntrypoint.topLevelAwaitKeyword);
    this.graph.ast.tlaCheck.push(astForHtmlEntrypoint.tlaCheck);
    this.graph.ast.namedImports.push(astForHtmlEntrypoint.namedImports.moved());
    this.graph.ast.namedExports.push(astForHtmlEntrypoint.namedExports.moved());
    this.graph.ast.exportStarImportRecords.push(astForHtmlEntrypoint.exportStarImportRecords.moved());
    this.graph.ast.dynamicImportAliases.push(astForHtmlEntrypoint.dynamicImportAliases.moved());
    this.graph.ast.topLevelSymbolsToParts.push(astForHtmlEntrypoint.topLevelSymbolsToParts.moved());
    this.graph.ast.scopeUses.push(astForHtmlEntrypoint.scopeUses);
    this.graph.ast.commonjsNamedExports.push(astForHtmlEntrypoint.commonjsNamedExports.moved());
    this.graph.ast.redirectImportRecordIndex.push(astForHtmlEntrypoint.redirectImportRecordIndex);
    this.graph.ast.target.push(astForHtmlEntrypoint.target);
    this.graph.ast.tsEnums.push(astForHtmlEntrypoint.tsEnums.moved());
    this.graph.ast.flags.push(astForHtmlEntrypoint.flags);
    this.graph.ast.len++;
    importRecord.sourceIndex = indexInit<u32>(fakeSourceIndex);
    // OOM-only Result
    this.pathToSourceIndexMap(target).putPath(path, fakeSourceIndex);
    this.graph.htmlImports.push(fakeSourceIndex);
    this.ensureClientTranspiler();
  }

  /** An onLoad plugin left an imported HTML file HTML: makes the manifest (server build) or reports the dev server error. False: nothing to schedule. */
  htmlImportAfterOnLoad(task: ParseTask): boolean {
    task.onLoadDecidesHtmlImport = false;
    const { sourceIndex: manifestIndex, knownTarget: target } = task;
    const path = pinned(multiArrayListItemsSource(this.graph.inputFiles)[manifestIndex].path.copy());
    const sideEffects = task.sideEffects;
    // The imports that waited: the records that point at the row.
    const isDevServer = this.devServer !== null;
    const waited = pinned(new Vec<[usize, Range]>());
    const all = multiArrayListItemsImportRecordsMut(this.graph.ast);
    for (let importer = 0; importer < all.length; importer++) {
      const records = all[importer];
      for (const record of records.all()) {
        if (record.sourceIndex !== manifestIndex) continue;
        if (isDevServer) {
          record.sourceIndex = INDEX_INVALID;
          waited.push([importer, record.range]);
        } else if (record.kind === ImportKind.Stmt) {
          record.kind = ImportKind.HtmlManifest;
        }
      }
    }
    if (isDevServer) {
      const ranges = waited.all();
      for (const [importer, range] of ranges) {
        const importerPath = multiArrayListItemsSource(this.graph.inputFiles)[importer].path.text;
        const importerGraph = targetBakeGraph(multiArrayListItemsTarget(this.graph.ast)[importer]);
        const ref = new Ref<DevServerHandle | null>(this.devServer);
        const log = BundleV2.logForResolutionFailuresImpl(ref, this.transpiler, importerPath, importerGraph);
        this.devServer = ref.value;
        log.addRangeErrorFmt(multiArrayListItemsSource(this.graph.inputFiles)[importer], range, DEV_SERVER_HTML_IMPORT_ERROR);
      }
      // The file has no module. A later import of it makes a new row and gets the same error.
      this.graph.pathToSourceIndexMap(target).removePath(path);
      return false;
    }
    const result = caught(() => this.htmlImportManifestAst(path, manifestIndex, target), ThrownBundlerErrorError);
    if (!!(result instanceof ThrownBundlerErrorError)) return true;
    const manifestAst = result[1];
    this.graph.ast.approximateNewlineCount.room[manifestIndex] = manifestAst.approximateNewlineCount;
    this.graph.ast.nestedScopeSlotCounts.room[manifestIndex] = manifestAst.nestedScopeSlotCounts;
    this.graph.ast.exportsKind.room[manifestIndex] = manifestAst.exportsKind;
    this.graph.ast.moduleType.room[manifestIndex] = manifestAst.moduleType;
    this.graph.ast.importRecords.room[manifestIndex].become(manifestAst.importRecords.moved());
    this.graph.ast.hashbang.room[manifestIndex] = manifestAst.hashbang;
    this.graph.ast.directives.room[manifestIndex] = manifestAst.directives;
    this.graph.ast.exportDefaultAliasOfImport.room[manifestIndex] = manifestAst.exportDefaultAliasOfImport;
    this.graph.ast.parts.room[manifestIndex].become(manifestAst.parts.moved());
    this.graph.ast.urlForCss.room[manifestIndex] = manifestAst.urlForCss;
    this.graph.ast.symbols.room[manifestIndex] = pinned(manifestAst.symbols.moved());
    this.graph.ast.moduleScope.room[manifestIndex].become(manifestAst.moduleScope.moved());
    this.graph.ast.charFreq.room[manifestIndex] = manifestAst.charFreq;
    this.graph.ast.exportsRef.room[manifestIndex] = manifestAst.exportsRef;
    this.graph.ast.moduleRef.room[manifestIndex] = manifestAst.moduleRef;
    this.graph.ast.wrapperRef.room[manifestIndex] = manifestAst.wrapperRef;
    this.graph.ast.topLevelAwaitKeyword.room[manifestIndex] = manifestAst.topLevelAwaitKeyword;
    this.graph.ast.tlaCheck.room[manifestIndex] = manifestAst.tlaCheck;
    this.graph.ast.namedImports.room[manifestIndex].become(manifestAst.namedImports.moved());
    this.graph.ast.namedExports.room[manifestIndex] = pinned(manifestAst.namedExports.moved());
    this.graph.ast.exportStarImportRecords.room[manifestIndex].become(manifestAst.exportStarImportRecords.moved());
    this.graph.ast.dynamicImportAliases.room[manifestIndex].become(manifestAst.dynamicImportAliases.moved());
    this.graph.ast.topLevelSymbolsToParts.room[manifestIndex] = pinned(manifestAst.topLevelSymbolsToParts.moved());
    this.graph.ast.scopeUses.room[manifestIndex] = manifestAst.scopeUses;
    this.graph.ast.commonjsNamedExports.room[manifestIndex] = pinned(manifestAst.commonjsNamedExports.moved());
    this.graph.ast.redirectImportRecordIndex.room[manifestIndex] = manifestAst.redirectImportRecordIndex;
    this.graph.ast.target.room[manifestIndex] = manifestAst.target;
    this.graph.ast.tsEnums.room[manifestIndex] = pinned(manifestAst.tsEnums.moved());
    this.graph.ast.flags.room[manifestIndex] = manifestAst.flags;
    multiArrayListItemsSideEffectsMut(this.graph.inputFiles)[manifestIndex] = SideEffects.NoSideEffectsPureData;
    multiArrayListItemsLoaderMut(this.graph.inputFiles)[manifestIndex] = Loader.File;
    this.graph.htmlImports.push(manifestIndex);
    this.ensureClientTranspiler();
    const pageIndex = this.graph.inputFiles.len >>> 0;
    const entry = this.graph.pathToSourceIndexMap(Target.Browser).getOrPutPath(path);
    if (entry.foundExisting) return false;
    aim<u32>(entry.valuePtr, pageIndex);
    const source = pinned(
      new Source(
        path.copy(),
        /* contents */ { kind: CowKind.Borrowed, value: NOTHING },
        /* identifierName */ { kind: CowKind.Borrowed, value: NOTHING },
        pageIndex,
      ),
    );
    const buffer = pinned(astAllocVec_U8());
    const row = pinned(
      new BundlerInputFile(
        source.moved(),
        /* secondaryPath */ astAllocVec_U8(),
        Loader.Html,
        sideEffects,
        astAllocVec<AdditionalFile>(),
        /* uniqueKeyForAdditionalFile */ buffer.bytes(),
        /* contentHashForAdditionalFile */ 0n,
        bundlerInternalBitFlagsDefault(),
        /* keyLoader */ null,
      ),
    );
    this.graph.inputFiles.source.push(row.source.moved());
    this.graph.inputFiles.secondaryPath.push(row.secondaryPath.moved());
    this.graph.inputFiles.loader.push(row.loader);
    this.graph.inputFiles.sideEffects.push(row.sideEffects);
    this.graph.inputFiles.additionalFiles.push(row.additionalFiles.moved());
    this.graph.inputFiles.uniqueKeyForAdditionalFile.push(row.uniqueKeyForAdditionalFile);
    this.graph.inputFiles.contentHashForAdditionalFile.push(row.contentHashForAdditionalFile);
    this.graph.inputFiles.flags.push(row.flags);
    this.graph.inputFiles.keyLoader.push(row.keyLoader);
    this.graph.inputFiles.len++;
    // OOM/capacity: fire-and-forget
    const row2 = pinned(BundledAst.emptyIn());
    this.graph.ast.approximateNewlineCount.push(row2.approximateNewlineCount);
    this.graph.ast.nestedScopeSlotCounts.push(row2.nestedScopeSlotCounts);
    this.graph.ast.exportsKind.push(row2.exportsKind);
    this.graph.ast.moduleType.push(row2.moduleType);
    this.graph.ast.importRecords.push(row2.importRecords.moved());
    this.graph.ast.hashbang.push(row2.hashbang);
    this.graph.ast.directives.push(row2.directives);
    this.graph.ast.exportDefaultAliasOfImport.push(row2.exportDefaultAliasOfImport);
    this.graph.ast.parts.push(row2.parts.moved());
    this.graph.ast.urlForCss.push(row2.urlForCss);
    this.graph.ast.symbols.push(row2.symbols.moved());
    this.graph.ast.moduleScope.push(row2.moduleScope.moved());
    this.graph.ast.charFreq.push(row2.charFreq);
    this.graph.ast.exportsRef.push(row2.exportsRef);
    this.graph.ast.moduleRef.push(row2.moduleRef);
    this.graph.ast.wrapperRef.push(row2.wrapperRef);
    this.graph.ast.topLevelAwaitKeyword.push(row2.topLevelAwaitKeyword);
    this.graph.ast.tlaCheck.push(row2.tlaCheck);
    this.graph.ast.namedImports.push(row2.namedImports.moved());
    this.graph.ast.namedExports.push(row2.namedExports.moved());
    this.graph.ast.exportStarImportRecords.push(row2.exportStarImportRecords.moved());
    this.graph.ast.dynamicImportAliases.push(row2.dynamicImportAliases.moved());
    this.graph.ast.topLevelSymbolsToParts.push(row2.topLevelSymbolsToParts.moved());
    this.graph.ast.scopeUses.push(row2.scopeUses);
    this.graph.ast.commonjsNamedExports.push(row2.commonjsNamedExports.moved());
    this.graph.ast.redirectImportRecordIndex.push(row2.redirectImportRecordIndex);
    this.graph.ast.target.push(row2.target);
    this.graph.ast.tsEnums.push(row2.tsEnums.moved());
    this.graph.ast.flags.push(row2.flags);
    this.graph.ast.len++;
    this.graph.entryPoints.push(pageIndex);
    task.sourceIndex = pageIndex;
    task.knownTarget = Target.Browser;
    return true;
  }

  /**
   * A load handed to the plugins called `.defer()`: its scan-counter unit is parked in
   * `deferredPending` until the deferred batch runs or its answer arrives. Bundle thread.
   */
  onNotifyDefer(): void {
    this.answerTaken();
    this.graph.deferredPending = (this.graph.deferredPending + 1) >>> 0;
    this.decrementScanCounter();
  }

  static onParseTaskComplete(parseResult: Pinned<BundlerParseTaskResult>, this_: BundleV2): void {
    "use noinline";
    let parseResultPartLives = true;
    try {
      // Borrowck rejects holding a `&this.graph` alias
      // across the `this.*` method calls below (each takes
      // `&mut BundleV2`), so re-borrow `this.graph` at each use site instead.
      if (parseResult.external.function_ !== null) {
        const source = resultValueSourceIndex(parseResult.value);
        const loader = multiArrayListItemsLoader(this_.graph.inputFiles)[source];
        // `InputFile.arena` column dropped in the Rust port;
        // stash the finalizer regardless so plugin-owned bytes are freed.
        const old = parseResult.external;
        parseResult.external = ExternalFreeFunction.default();
        this_.finalizers.push(old);
      }
      let diff: i32 = -1;
      // The pending-items adjustment is
      // hoisted to tail position (see end of fn) so a deferred closure doesn't
      // double-borrow `graph`/`this`.
      const resolveQueue = pinned(ModuleMap.default<ParseTask, typeof OfBytes2>(OfBytes2));
      try {
        let processLog: boolean = true;
        if (parseResult.value.kind === ResultValueKind.Success) {
          applyBarrelOptimization(this_, parseResult);
          BundleV2.runResolutionForParseTask(parseResult, this_, resolveQueue);
          if ((parseResult.value as ResultValue).kind === ResultValueKind.Err) processLog = false;
        }
        // To minimize contention, watchers are appended on the bundle thread.
        const bunWatcher = this_.bunWatcher;
        if (bunWatcher !== null) {
          if (this_.devServer === null) {
            for (const header of parseResult.headersToWatch.all()) bunWatcher.addFileByPathSlow(header.bytes());
          }
          const file = parseResult.fileToWatch;
          parseResult.fileToWatch = null as MaybeOwnedFile | null;
          if (file !== null) {
            const file2 = file;
            let oldLives = true;
            try {
              const sourceIndex = resultValueSourceIndex(parseResult.value);
              const sourcePath = multiArrayListItemsSource(this_.graph.inputFiles)[sourceIndex].path.text;
              if (this_.shouldAddWatcher(sourcePath)) {
                const maybeOwnedFile = file;
                if (maybeOwnedFile.kind === MaybeOwnedFileKind.Borrowed) {
                  bunWatcher.addFileByPathSlow(sourcePath);
                } else {
                  const file = maybeOwnedFile.value;
                  oldLives = false;
                  let file2Lives = true;
                  try {
                    const hash = int(wyhashHash(sourcePath) & 0xffffffffn);
                    const path = asInternedPath(sourcePath);
                    let x: true | ThrownSysErrorError;
                    if (path !== null) {
                      try {
                        file2Lives = false;
                        bunWatcher.addFileStatic(file, path, hash);
                        x = true;
                      } catch (e) {
                        if (!(e instanceof ThrownSysErrorError)) throw e;
                        x = e;
                      }
                    } else {
                      try {
                        file2Lives = false;
                        bunWatcher.addFile(file, sourcePath, hash);
                        x = true;
                      } catch (e) {
                        if (!(e instanceof ThrownSysErrorError)) throw e;
                        x = e;
                      }
                    }
                  } finally {
                    if (file2Lives) file.drop();
                  }
                }
              }
            } finally {
              if (oldLives) dropMaybeOwnedFile(file2);
            }
          }
        }
        // By value: `value` must drop before `onAfterDecrementScanCounter`, which can free the bundle.
        const emptySourceIndex = parseResult.value;
        switch (emptySourceIndex.kind) {
          case ResultValueKind.Empty: {
            const emptySourceIndex2 = emptySourceIndex.sourceIndex;
            multiArrayListItemsSideEffectsMut(this_.graph.inputFiles)[emptySourceIndex2] = SideEffects.NoSideEffectsEmptyAst;
            break;
          }
          case ResultValueKind.Success: {
            const result = emptySourceIndex.value;
            parseResultPartLives = false;
            appendTo(result.log, this_.transpiler.log!);
            this_.hasAnyTopLevelAwaitModules = this_.hasAnyTopLevelAwaitModules || !result.ast.topLevelAwaitKeyword.isEmpty();
            // Warning: `inputFiles` and `ast` arrays may resize in this function call
            // It is not safe to cache slices from them.
            const resultSourceIndex = result.source.index;
            multiArrayListItemsSourceMut(this_.graph.inputFiles)[resultSourceIndex].swapWith(result.source);
            // `onLoad` (copy-for-bundling path) parks plugin asset bytes
            // as `Cow.Owned` directly in this slot and gives the ParseTask
            // a borrowed alias. The full-Source swap just moved that owner
            // into `result.source`; move it back for `processFilesToCopy`.
            if (result.loader === Loader.C) {
              const sideEffects = multiArrayListItemsSideEffectsMut(this_.graph.inputFiles);
              sideEffects[resultSourceIndex] = result.sideEffects;
            } else {
              if (result.source.contents.kind === CowKind.Owned) {
                const sourceMut = multiArrayListItemsSourceMut(this_.graph.inputFiles);
                const old = sourceMut[resultSourceIndex].contents;
                sourceMut[resultSourceIndex].contents = result.source.contents as Cow<Bytes, Pinned<Buf>>;
                result.source.contents = old;
              }
            }
            // Borrowck forbids holding `&input_files.source[i]` while writing
            // other `inputFiles` columns through the MultiArrayList accessor
            // methods (each takes `&mut inputFiles`), so copy out the
            // path text now and re-borrow `source` per-use below.
            const sourcePathText = multiArrayListItemsSource(this_.graph.inputFiles)[resultSourceIndex].path.text;
            const more =
              resultSourceIndex !== 0
                ? cowDeref_U8s(multiArrayListItemsSource(this_.graph.inputFiles)[resultSourceIndex].contents).length
                : 0;
            this_.sourceCodeLength += more;
            const buffer = pinned(astAllocVecFromSlice_U8(result.uniqueKeyForAdditionalFile));
            multiArrayListItemsUniqueKeyForAdditionalFileMut(this_.graph.inputFiles)[resultSourceIndex] = buffer.bytes();
            const next = result.contentHashForAdditionalFile;
            multiArrayListItemsContentHashForAdditionalFileMut(this_.graph.inputFiles)[resultSourceIndex] = next;
            // `processResolveQueue` only counts `shouldCopyForBundling()`
            // loaders, and a zero count skips `processFilesToCopy`.
            if (result.uniqueKeyForAdditionalFile.length !== 0 && result.loader === Loader.Text)
              this_.graph.estimatedFileLoaderCount = (this_.graph.estimatedFileLoaderCount + 1) >>> 0;
            if (result.uniqueKeyForAdditionalFile.length !== 0 && loaderShouldCopyForBundling(result.loader)) {
              const dev = this_.devServer;
              if (dev !== null) {
                const source = multiArrayListItemsSource(this_.graph.inputFiles)[resultSourceIndex];
                unfailing(
                  () => dev.putOrOverwriteAsset(source.path, cowDeref_U8s(source.contents), result.contentHashForAdditionalFile),
                  ThrownBundlerErrorError,
                );
              }
            }
            // Record which loader we used for this file
            const nextLoader = result.loader;
            multiArrayListItemsLoaderMut(this_.graph.inputFiles)[resultSourceIndex] = nextLoader;
            const stylesheet = result.stylesheet;
            if (stylesheet !== null) {
              this_.graph.cssFileCount = (this_.graph.cssFileCount + 1) >>> 0;
              cssAstsPut(this_.graph.cssAsts, resultSourceIndex, stylesheet);
            }
            const more2 = this_.processResolveQueue(resolveQueue, result.ast.target, resultSourceIndex);
            diff = (diff + more2) | 0;
            const importRecords = pinned(result.ast.importRecords.taken());
            this_.patchImportRecordSourceIndices(
              importRecords,
              new PatchImportRecordsCtx(
                multiArrayListItemsSource(this_.graph.inputFiles)[resultSourceIndex].path.copy(),
                /* sourceKeyLoader */ multiArrayListItemsKeyLoader(this_.graph.inputFiles)[resultSourceIndex],
                result.loader,
                result.ast.target,
                result.ast.redirectImportRecordIndex,
                /* onlyRecords */ null,
              ),
            );
            // Set is_export_star_target for barrel optimization.
            // In dev server mode, source_index is not saved on JS import
            // records, so fall back to resolving via the path map.
            // split-borrow `Graph` fields directly so the
            // `&build_graphs[target]` lookup doesn't lock out
            // `inputFiles.items_flags_mut()` (disjoint columns).
            const resultAstTarget = result.ast.target;
            for (const starRecordIdx of result.ast.exportStarImportRecords.all()) {
              if (starRecordIdx < importRecords.length) {
                const starIr = importRecords.room[starRecordIdx];
                let resolvedIndex: u32;
                if (indexIsValid(starIr.sourceIndex)) {
                  resolvedIndex = starIr.sourceIndex;
                } else {
                  const idx = this_.graph.buildGraphs[resultAstTarget].getPath(starIr.path);
                  if (idx !== null) resolvedIndex = idx;
                  else continue;
                }
                const flagsMut = multiArrayListItemsFlagsMut(this_.graph.inputFiles);
                flagsMut[resolvedIndex] = flagsMut[resolvedIndex] | INPUT_FILE_FLAGS_IS_EXPORT_STAR_TARGET;
              }
            }
            result.ast.importRecords.become(importRecords);
            // `result.ast` is moved into `graph.ast` and `result.source` was
            // swapped earlier, so snapshot the data the use-directive block
            // needs *before* the move. Only paid for files that hit the SCB gate.
            let holds = result.useDirective !== UseDirective.None;
            if (holds) {
              const separate = this_.framework!.serverComponents!.separateSsrGraph;
              const isClient = result.useDirective === UseDirective.Client;
              const isBrowser = resultAstTarget === Target.Browser;
              holds = separate ? isClient === isBrowser : isClient !== isBrowser;
            }
            const namedExportsForScb: Pinned<StringArrayHashMap<NamedExport>> | null = holds ? result.ast.namedExports.clone() : null;
            const row = result.ast;
            this_.graph.ast.approximateNewlineCount.room[resultSourceIndex] = row.approximateNewlineCount;
            this_.graph.ast.nestedScopeSlotCounts.room[resultSourceIndex] = row.nestedScopeSlotCounts;
            this_.graph.ast.exportsKind.room[resultSourceIndex] = row.exportsKind;
            this_.graph.ast.moduleType.room[resultSourceIndex] = row.moduleType;
            this_.graph.ast.importRecords.room[resultSourceIndex].become(row.importRecords.moved());
            this_.graph.ast.hashbang.room[resultSourceIndex] = row.hashbang;
            this_.graph.ast.directives.room[resultSourceIndex] = row.directives;
            this_.graph.ast.exportDefaultAliasOfImport.room[resultSourceIndex] = row.exportDefaultAliasOfImport;
            this_.graph.ast.parts.room[resultSourceIndex].become(row.parts.moved());
            this_.graph.ast.urlForCss.room[resultSourceIndex] = row.urlForCss;
            this_.graph.ast.symbols.room[resultSourceIndex] = pinned(row.symbols.moved());
            this_.graph.ast.moduleScope.room[resultSourceIndex].become(row.moduleScope.moved());
            this_.graph.ast.charFreq.room[resultSourceIndex] = row.charFreq;
            this_.graph.ast.exportsRef.room[resultSourceIndex] = row.exportsRef;
            this_.graph.ast.moduleRef.room[resultSourceIndex] = row.moduleRef;
            this_.graph.ast.wrapperRef.room[resultSourceIndex] = row.wrapperRef;
            this_.graph.ast.topLevelAwaitKeyword.room[resultSourceIndex] = row.topLevelAwaitKeyword;
            this_.graph.ast.tlaCheck.room[resultSourceIndex] = row.tlaCheck;
            this_.graph.ast.namedImports.room[resultSourceIndex].become(row.namedImports.moved());
            this_.graph.ast.namedExports.room[resultSourceIndex] = pinned(row.namedExports.moved());
            this_.graph.ast.exportStarImportRecords.room[resultSourceIndex].become(row.exportStarImportRecords.moved());
            this_.graph.ast.dynamicImportAliases.room[resultSourceIndex].become(row.dynamicImportAliases.moved());
            this_.graph.ast.topLevelSymbolsToParts.room[resultSourceIndex] = pinned(row.topLevelSymbolsToParts.moved());
            this_.graph.ast.scopeUses.room[resultSourceIndex] = row.scopeUses;
            this_.graph.ast.commonjsNamedExports.room[resultSourceIndex] = pinned(row.commonjsNamedExports.moved());
            this_.graph.ast.redirectImportRecordIndex.room[resultSourceIndex] = row.redirectImportRecordIndex;
            this_.graph.ast.target.room[resultSourceIndex] = row.target;
            this_.graph.ast.tsEnums.room[resultSourceIndex] = pinned(row.tsEnums.moved());
            this_.graph.ast.flags.room[resultSourceIndex] = row.flags;
            // Barrel optimization: eagerly record import requests and
            // un-defer barrel records that are now needed.
            if (this_.isBarrelOptimizationEnabled()) {
              const more = scheduleBarrelDeferredImports(this_, resultSourceIndex, resultAstTarget);
              diff = (diff + more) | 0;
            }
            if (namedExportsForScb !== null) {
              if (result.useDirective === UseDirective.Server) {
                TODO_PANIC[0] = 1;
                unreachable();
              }
              const separateSsrGraph = this_.framework!.serverComponents!.separateSsrGraph;
              // `result.source` was swapped into
              // `graph.inputFiles` earlier; re-borrow it from the SoA
              // and `.clone()` where an owned copy is needed.
              const sourceLoader = multiArrayListItemsLoader(this_.graph.inputFiles)[resultSourceIndex];
              const sourceModuleType = multiArrayListItemsModuleType(this_.graph.ast)[resultSourceIndex];
              const old = result.clientCopyOptions;
              result.clientCopyOptions = null;
              const tsconfigOptions = old !== null ? old : boxed<TsconfigOptions>(TsconfigOptions.default());
              const tsconfigOptions2 = tsconfigOptions.value;
              let referenceSourceIndex: u32;
              let ssrIndex: u32;
              if (separateSsrGraph) {
                // Enqueue two files, one in server graph, one in ssr graph.
                const otherSource = pinned(multiArrayListItemsSource(this_.graph.inputFiles)[resultSourceIndex].clone());
                const scbSource = pinned(multiArrayListItemsSource(this_.graph.inputFiles)[resultSourceIndex].clone());
                const referenceSourceIndex2 = bundleV2EnqueueServerComponentGeneratedFile(
                  this_,
                  { kind: DataKind.ClientReferenceProxy, value: new ReferenceProxy(otherSource, namedExportsForScb) },
                  scbSource,
                );
                const ssrSource = pinned(multiArrayListItemsSource(this_.graph.inputFiles)[resultSourceIndex].clone());
                // `pathWithPrettyInitialized` takes/returns
                // `Fs.Path` (`Path`); bridge through
                // `fs_path_from_logger`/`fs_path_to_logger` until the
                // three `Path` mirrors unify.
                ssrSource.path.pretty = ssrSource.path.text;
                const path: Pinned<Path> = unfailing(
                  () => this_.pathWithPrettyInitialized(ssrSource.path, Target.ServerComponentsSsr),
                  ThrownBundlerErrorError,
                );
                ssrSource.path.become(path);
                const ssrIndex2 = this_.enqueueParseTask2(
                  ssrSource,
                  sourceLoader,
                  Target.ServerComponentsSsr,
                  sourceModuleType,
                  tsconfigOptions2,
                );
                referenceSourceIndex = referenceSourceIndex2;
                ssrIndex = ssrIndex2;
              } else {
                // Enqueue only one file
                const serverSource = pinned(multiArrayListItemsSource(this_.graph.inputFiles)[resultSourceIndex].clone());
                serverSource.path.pretty = serverSource.path.text;
                const serverTarget = this_.transpiler.options.target;
                const path: Pinned<Path> = unfailing(
                  () => this_.pathWithPrettyInitialized(serverSource.path, serverTarget),
                  ThrownBundlerErrorError,
                );
                serverSource.path.become(path);
                const serverIndex = this_.enqueueParseTask2(serverSource, sourceLoader, Target.Browser, sourceModuleType, tsconfigOptions2);
                referenceSourceIndex = serverIndex;
                ssrIndex = INDEX_INVALID;
              }
              const sourceKeyLoader = multiArrayListItemsKeyLoader(this_.graph.inputFiles)[resultSourceIndex];
              const sourcePath = pinned(multiArrayListItemsSource(this_.graph.inputFiles)[resultSourceIndex].path.copy());
              this_.graph.pathToSourceIndexMap(resultAstTarget).putKeyed(sourcePath, sourceKeyLoader, referenceSourceIndex);
              this_.graph.serverComponentBoundaries.put(resultSourceIndex, result.useDirective, referenceSourceIndex, ssrIndex);
            }
            break;
          }
          case ResultValueKind.Err: {
            const err = emptySourceIndex.value;
            if (processLog) {
              const devServer = this_.devServer;
              if (devServer !== null) {
                // Copy out the path slice so the `inputFiles`
                // borrow ends before we coerce `this` to `*mut _`.
                const absPath = multiArrayListItemsSource(this_.graph.inputFiles)[err.sourceIndex].path.text;
                unfailing(
                  () => devServer.handleParseTaskFailure(err.err, targetBakeGraph(err.target), absPath, err.log, this_),
                  ThrownBundlerErrorError,
                );
              } else if (err.log.msgs.length !== 0) {
                appendTo(err.log, this_.transpiler.log!);
              } else {
                const step = err.step;
                let failedTo: string;
                switch (step) {
                  case Step.Pending:
                    failedTo = "read";
                    break;
                  case Step.Parse:
                    failedTo = "parse";
                    break;
                  default:
                    failedTo = "resolve the imports of";
                    break;
                }
                const path = multiArrayListItemsSource(this_.graph.inputFiles)[err.sourceIndex].path.pretty;
                this_.transpiler.log!.addErrorFmt<Pinned<Source> | null>(
                  null,
                  LOC_EMPTY,
                  `Could not ${failedTo} ${displayed(quote(path))}: ${formatted(f => describedFmt(errorName(err.err), f))}`,
                );
              }
            }
            break;
          }
        }
        // `defer { graph.pending_items += diff; if diff < 0 on_after_decrement }`
        const x = (this_.graph.pendingItems + diff) | 0;
        this_.graph.pendingItems = x;
        if (diff < 0) {
          onAfterDecrementScanCounter(this_);
          return;
        }
        return;
      } finally {
        dropModuleMapBoxParseTask(resolveQueue);
      }
    } finally {
      if (parseResult.fileToWatch !== null) dropMaybeOwnedFile(parseResult.fileToWatch);
    }
  }
}

/** For the files whose target is not the one of `BundleV2.transpiler`. */
class TargetTranspilers implements Value {
  constructor(
    /** For the browser's files of a server-side build. */
    public client: ClientTranspiler | null,
    /** See `bake.Framework.ServerComponents.separateSsrGraph`. */
    public ssr: Transpiler | null,
  ) {}

  become(this: Pinned<TargetTranspilers>, other: TargetTranspilers): void {
    this.client = other.client;
    this.ssr = other.ssr;
  }

  static default(): TargetTranspilers {
    return new TargetTranspilers(null, null);
  }

  getClient(this: Pinned<TargetTranspilers>): Transpiler | null {
    const client2 = this.client;
    if (client2 !== null) {
      const transpiler = client2.kind === ClientTranspilerKind.Borrowed ? client2.value : client2.value;
      return transpiler;
    }
    return null;
  }

  ensureClient(this: Pinned<TargetTranspilers>, main: Transpiler): Transpiler {
    if (this.client === null) {
      const client = caught(() => BundleV2.createClientTranspiler(main), ThrownBundlerErrorError);
      if (client instanceof ThrownBundlerErrorError) unreachable();
      const clientTranspiler: ClientTranspiler = { kind: ClientTranspilerKind.Owned, value: client };
      this.client = clientTranspiler as ClientTranspiler | null;
    }
    const client = this.client!;
    if (client.kind === ClientTranspilerKind.Borrowed) return client.value;
    return client.value;
  }

  /** `BundleV2.transpilerForTarget`, borrowing only these fields. */
  forTarget(this: Pinned<TargetTranspilers>, main: Transpiler, target: Target): Transpiler {
    if (target === Target.Browser && targetIsServerSide(main.options.target)) return this.ensureClient(main);
    if (target === Target.ServerComponentsSsr) return this.ssr ?? main;
    return main;
  }
}

const enum ClientTranspilerKind {
  Borrowed,
  Owned,
}
type ClientTranspiler =
  | { readonly kind: ClientTranspilerKind.Borrowed; readonly value: Transpiler }
  | { readonly kind: ClientTranspilerKind.Owned; readonly value: Transpiler };

/** The key loader of a record's module (see `ModuleMap`). */
function importRecordKeyLoader(
  importRecord: Pinned<ImportRecord>,
  pathLoader: Loader,
  target: Target,
  forDevServer: boolean,
): Loader | null {
  const loader = importRecord.loader ?? pathLoader;
  // `with { type: "json" }` on package.json or tsconfig.json, which are jsonc by default, is not a second module.
  // Neither is `with { type: "js" }` on a .js file, which is jsx by default, nor another language of a script.
  const isPathLoader =
    loader === pathLoader ||
    ((loader === Loader.Json || loader === Loader.Jsonc) && (pathLoader === Loader.Json || pathLoader === Loader.Jsonc)) ||
    (loaderIsJavascriptLike(loader) && loaderIsJavascriptLike(pathLoader));
  // The dev server's incremental graph is keyed by path alone.
  // The linker finds a server-side HTML import's manifest and browser entry point by bare path.
  const barePathOnly = forDevServer || (loader === Loader.Html && targetIsServerSide(target));
  if (barePathOnly || isPathLoader) return null;
  importRecord.flags = (importRecord.flags | FLAGS_KEYED_BY_LOADER) >>> 0;
  return loader;
}

export function multiArrayListItemsGeneratedOffset(self: Pinned<MultiArrayListCompileResultForSourceMap>): Lasting<LineColumnOffset[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.generatedOffset.all();
}

export function multiArrayListItemsSourceIndex(self: Pinned<MultiArrayListCompileResultForSourceMap>): Lasting<u32[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.sourceIndex.all();
}

export function multiArrayListItemsSourceMapChunk(
  self: Pinned<MultiArrayListCompileResultForSourceMap>,
): Lasting<Pinned<SourcemapChunkChunk>[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.sourceMapChunk.all();
}

export class BakeOptions implements Value {
  constructor(
    readonly framework: Pinned<Framework>,
    readonly clientTranspiler: Transpiler,
    /** `Some` with a separate SSR graph. */
    readonly ssrTranspiler: Transpiler | null,
    readonly plugins: JSObject | null,
  ) {}
}

export const enum Side {
  Client,
  Server,
}

export const enum Graph {
  Client,
  Server,
  Ssr,
}

export function FromFrom(g: Graph): string {
  "use inline";
  switch (g) {
    case Graph.Client:
      return "client";
    case Graph.Server:
      return "server";
    default:
      return "ssr";
  }
}

export function sideGraph(self: Side): Graph {
  "use inline";
  if (self === Side.Client) return Graph.Client;
  return Graph.Server;
}

/** The type of `CacheEntry.kind`. */
export const enum CacheKind {
  Unknown,
  Js,
  Asset,
  Css,
}

/** INTERNAL_PREFIX ++ "/asset" = "/_bun/asset". */
export const ASSET_PREFIX: string = "/_bun/asset";

/**
 * TYPE_ONLY moved
 * down to bundler (T5); bake (in runtime, T6) constructs values of this type.
 */
export const enum BuiltInModuleKind {
  Import,
  /** `Cow.Borrowed` is one of Bun's embedded sources. */
  Code,
}
export type BuiltInModule =
  | { readonly kind: BuiltInModuleKind.Import; readonly value: Cow<Bytes, Pinned<Buf>> }
  | { readonly kind: BuiltInModuleKind.Code; readonly value: Cow<Bytes, Pinned<Buf>> };

/** `EntryPointList` flags. */
type EntryPointFlags = u8;

const ENTRY_POINT_FLAGS_CLIENT: u8 = 1 << 0;

const ENTRY_POINT_FLAGS_SERVER: u8 = 1 << 1;

const ENTRY_POINT_FLAGS_SSR: u8 = 1 << 2;

/** When set, `.CLIENT` is also set. */
const ENTRY_POINT_FLAGS_CSS: u8 = 1 << 3;

/** The html file of a route. When set, `.CLIENT` is also set. */
const ENTRY_POINT_FLAGS_HTML: u8 = 1 << 4;

function entryPointFlagsClient(self: EntryPointFlags): boolean {
  return (self & ENTRY_POINT_FLAGS_CLIENT) !== 0;
}

function entryPointFlagsServer(self: EntryPointFlags): boolean {
  return (self & ENTRY_POINT_FLAGS_SERVER) !== 0;
}

function entryPointFlagsSsr(self: EntryPointFlags): boolean {
  return (self & ENTRY_POINT_FLAGS_SSR) !== 0;
}

function entryPointFlagsCss(self: EntryPointFlags): boolean {
  return (self & ENTRY_POINT_FLAGS_CSS) !== 0;
}

function entryPointFlagsHtml(self: EntryPointFlags): boolean {
  return (self & ENTRY_POINT_FLAGS_HTML) !== 0;
}

/**
 * TYPE_ONLY moved down; bundler
 * reads `.set` (count/keys/values) in `enqueueEntryPointsDevServer`.
 */
export class EntryPointList implements Value {
  constructor(readonly set: Inline<Pinned<StringArrayHashMap<EntryPointFlags, Buf>>>) {}

  static empty(): EntryPointList {
    return new EntryPointList(StringArrayHashMap.new(StringArrayHashMap.default2_2));
  }
}

/**
 * TYPE_ONLY subset of the `Framework` fields
 * the bundler/parser actually consult; `fileSystemRouterTypes`
 * stays in T6 because only `bake::router` reads it.
 */
export class Framework implements Value {
  constructor(
    readonly builtInModules: Inline<Pinned<StringArrayHashMap<BuiltInModule>>>,
    /** Mirrors `Framework.serverComponents`. */
    readonly serverComponents: Pinned<ServerComponents> | null,
    /**
     * Mirrors `Framework.reactFastRefresh` — read by the parser
     * (`js_parser/ast/Parser.rs:1997` resolves `framework.react_fast_refresh
     * .import_source`) when `features.react_fast_refresh` is on.
     */
    readonly reactFastRefresh: ReactFastRefresh | null,
    /**
     * The routers with `clientPages`. In the browser build, the files under them lose
     * their router's `serverExports`, and the imports that only those use.
     */
    readonly clientPageDirs: Inline<Pinned<Vec<ClientPageDir>>>,
  ) {}

  /**
   * Construct the bundler-side TYPE_ONLY view. Called from
   * `Framework.asBundlerView`; the
   * runtime owns the canonical `bake.Framework` and projects the
   * fields the bundler reads.
   */
  static new(
    builtInModules: Pinned<StringArrayHashMap<BuiltInModule>>,
    serverComponents: Pinned<ServerComponents> | null,
    reactFastRefresh: ReactFastRefresh | null,
    clientPageDirs: Pinned<Vec<ClientPageDir>>,
  ): Framework {
    "use inline";
    return new Framework(builtInModules.moved(), serverComponents, reactFastRefresh, clientPageDirs.moved());
  }

  /**
   * The `serverExports` of the `clientPages` router whose folder holds `path`: the
   * deepest, when the folders of routers are nested.
   */
  clientPageServerExports(this: Pinned<Framework>, path: Bytes): Lasting<Bytes[]> | null {
    const all = this.clientPageDirs.all();
    let best: ClientPageDir | null = null;
    let top: usize | null = null;
    for (const item of all) {
      if (!(path.length > item.dir.length && startsWith(path, item.dir) && isSep(path[item.dir.length]))) continue;
      const key = item.dir.length;
      if (top === null || orderOf(key, top) >= 0) {
        best = item;
        top = key;
      }
    }
    return best !== null ? best.serverExports.all() : null;
  }
}

export class ClientPageDir implements Value {
  constructor(
    /** Absolute. */
    readonly dir: Bytes,
    readonly serverExports: Pinned<Vec<Bytes>>,
  ) {}
}

/**
 * `Framework.ServerComponents` — full string
 * surface so the parser-side projection (ParseTask.rs `runWithSourceCode`)
 * can forward user-configured `serverRegisterServerReference` /
 * `clientRegisterServerReference` instead of hardcoding defaults.
 */
export class ServerComponents implements Value {
  constructor(
    public separateSsrGraph: boolean,
    readonly serverRuntimeImport: Bytes,
    readonly serverRegisterClientReference: Bytes,
  ) {}
}

export class ReactFastRefresh implements Value {
  constructor(readonly importSource: Bytes) {}
}

/**
 * `bake.client.js`, the dev-server client runtime. It is shipped to the
 * browser rather than run by Bun, so release builds embed it compressed;
 * this is the one place it is inflated (`bake` reads it through here too).
 */
function bakeClientJs(): Bytes {
  "use inline";
  const withNul = bakeClientJsWithNul();
  return withNul.subarray(0, withNul.length - 1);
}

/** `bakeClientJs` followed by a NUL byte. */
export function bakeClientJsWithNul(): Bytes {
  makeOnce(COPY, 0, () => {
    makeOnce(BAKE_CLIENT_JS_WITH_NUL_CELL, 0, () => FILE_BAKE_CLIENT_JS);
    const s = BAKE_CLIENT_JS_WITH_NUL_CELL[0]!;
    const copy_ = pinned(new Buf(s.length + 1));
    copy_.addText(s);
    copy_.push(0);
    return copy_.bytes();
  });
  catchUp();
  const bytes = COPY[0]!;
  return bytes;
}

/**
 * MOVE_DOWN bake→bundler:
 * the codegen'd `bake.client.js` / `bake.server.js` are loaded via
 * `runtime_embed_file!` (same per-site `OnceLock<String>` cache
 * `js_parser/runtime.rs` uses for `runtime.out.js`), so the storage lives
 * HERE — no upward link to `bun_runtime`. `bake` keeps its
 * own `&'static ZStr` flavour for JSC/C++ handoff; this bundler-side copy
 * only needs `&[u8]` for the chunk preamble + sourcemap line skip, so the
 * NUL-termination dance is unnecessary. Per-side `OnceLock<HmrRuntime>`
 * memoizes the `\n` count (`runtime_embed_file!` already caches the file
 * load, this caches the `init` scan so repeat calls are a `Copy`).
 */
export function getHmrRuntime(side: Side): Bytes {
  if (side === Side.Client) {
    makeOnce(CLIENT, 0, () => bakeClientJs());
    catchUp();
    return CLIENT[0]!;
  }
  // Server runtime is loaded once; non-eager.
  makeOnce(SERVER, 0, () => {
    makeOnce(GET_HMR_RUNTIME_CELL, 0, () => FILE_BAKE_SERVER_JS);
    const s = GET_HMR_RUNTIME_CELL[0]!;
    return bytesNear(s);
  });
  catchUp();
  return SERVER[0]!;
}

const CLIENT: Lasting<(Bytes | null)[]> = only<Bytes | null>(null);

const SERVER: Lasting<(Bytes | null)[]> = only<Bytes | null>(null);

/**
 * `Source` is not `const`-constructible (owns a `fs::Path`), so these
 * are lazy statics.
 */
const SERVER_VIRTUAL_SOURCE: Pinned<LazyLock<Pinned<Source>, Pinned<Source> | null, Pinned<Source>>> = new LazyLock<
  Pinned<Source>,
  Pinned<Source> | null,
  Pinned<Source>
>(null, () =>
  pinned(
    new Source(
      new Path(
        /* pretty */ letters("bun:bake/server"),
        /* text */ letters("_bun/bake/server"),
        /* namespace */ letters("bun"),
        /* isDisabled */ false,
        /* isSymlink */ true,
      ),
      /* contents */ { kind: CowKind.Borrowed, value: NOTHING },
      /* identifierName */ { kind: CowKind.Borrowed, value: NOTHING },
      INDEX_BAKE_SERVER_DATA,
    ),
  ),
);

const CLIENT_VIRTUAL_SOURCE: Pinned<LazyLock<Pinned<Source>, Pinned<Source> | null, Pinned<Source>>> = new LazyLock<
  Pinned<Source>,
  Pinned<Source> | null,
  Pinned<Source>
>(null, () =>
  pinned(
    new Source(
      new Path(
        /* pretty */ letters("bun:bake/client"),
        /* text */ letters("_bun/bake/client"),
        /* namespace */ letters("bun"),
        /* isDisabled */ false,
        /* isSymlink */ true,
      ),
      /* contents */ { kind: CowKind.Borrowed, value: NOTHING },
      /* identifierName */ { kind: CowKind.Borrowed, value: NOTHING },
      INDEX_BAKE_CLIENT_DATA,
    ),
  ),
);

/**
 * `OpaqueFileId` is the insertion index into `EntryPointMap.files`.
 * This is the same newtype as `router::OpaqueFileId`; the
 * bake crate re-exports that one and converts via `.get()` only at
 * the FFI boundary.
 */
export type OpaqueFileId = u32;

function opaqueFileIdInit(i: u32): OpaqueFileId {
  return i;
}

/**
 * `EntryPointMap.InputFile`. The `Hash`/`Eq` impls below are content-based
 * (not byte-layout) — store a
 * `RawSlice` and let `bun_ptr` encapsulate the unsafe re-borrow.
 * `RawSlice<u8>: Send + Sync`, so no manual auto-trait impls are needed.
 */
export class InputFile implements Value {
  constructor(
    readonly absPath: Bytes,
    readonly side: Side,
  ) {}

  eq(other: InputFile): boolean {
    "use inline";
    return this.eq2(other);
  }

  static init(absPath: Bytes, side: Side): InputFile {
    return new InputFile(absPath, side);
  }

  getAbsPath(): Bytes {
    "use inline";
    // Backing allocation is owned by `EntryPointMap.ownedPaths`
    // (duped on insert) and outlives every key stored in `files`.
    return this.absPath;
  }

  hash(state: Pinned<FxHasher>): void {
    "use inline";
    state.write(this.getAbsPath());
    state.writeU8(this.side);
  }

  eq2(other: InputFile): boolean {
    "use inline";
    return this.side === other.side && isSame(this.getAbsPath(), other.getAbsPath());
  }
}

export class EntryPointMap implements Value {
  constructor(
    public root: Bytes,
    /** `OpaqueFileId` is the insertion index into this map. */
    readonly files: Inline<Pinned<ArrayHashMap<InputFile, u32>>>,
    /**
     * Owned backing storage for the duped path bytes that `InputFile`
     * keys point into (raw ptr+len) — kept here so the allocations
     * drop with the map (no `Box.leak`).
     */
    readonly ownedPaths: Inline<Pinned<Vec<Bytes>>>,
  ) {}

  moved(): EntryPointMap {
    return new EntryPointMap(this.root, this.files.moved(), this.ownedPaths.moved());
  }

  become(this: Pinned<EntryPointMap>, other: EntryPointMap): void {
    this.root = other.root;
    this.files.become(other.files);
    this.ownedPaths.become(other.ownedPaths);
  }

  static default(): EntryPointMap {
    "use inline";
    return new EntryPointMap(
      NOTHING,
      ArrayHashMap.default2<InputFile, u32, AutoContext, typeof AutoContext>(AutoContext),
      new Vec<Bytes>(),
    );
  }

  /**
   * Mirrors `getOrPutEntryPoint`. Dupes `absPath` on first insert
   * (owned by `ownedPaths`; `Box` heap address is stable across the
   * move so the raw key pointer stays valid).
   */
  getOrPutEntryPoint(this: Pinned<EntryPointMap>, absPath: Bytes, side: Side): OpaqueFileId {
    const probe = InputFile.init(absPath, side);
    const index = this.files.getIndex(probe, throughhash2_void, ownEq2);
    if (index !== null) return opaqueFileIdInit(index >>> 0);
    const owned = kept(absPath);
    const key = InputFile.init(owned, side);
    this.ownedPaths.push(owned);
    const index2 = this.files.count();
    // Value is the post-bundle output index; left as a placeholder until
    // the bundle is indexed.
    this.files.putNoClobber(key, genericIndexInit(0), throughhash2_void);
    return opaqueFileIdInit(index2 >>> 0);
  }
}

/**
 * `Plugin.drainDeferred` — resolve every onLoad
 * `.defer()` promise. The
 * only bundler caller (`DeferredBatch.runOnJsThread`)
 * ignores failures, so the void FFI call is the observable
 * behaviour at this tier.
 */
export function pluginDrainDeferred(self: JSObject, rejected: boolean): void {
  "use inline";
  unitTaken(callInternal("JSBundlerPlugin__drainDeferred", [pluginGiven(self), boolGiven(rejected)]));
}

function pluginMatchOnLoad(self: JSObject, load: Load): void {
  let loadLives = true;
  try {
    const path = pinned(loadOwnerPath(load.owner));
    const namespace = path.namespace;
    const namespaceString = namespace.length === 0 ? CoreString.staticString("file") : cloneUtf8(namespace);
    const pathString = cloneUtf8(path.text);
    const { defaultLoader, owner: x } = load;
    const isServerSide = x.kind !== LoadOwnerKind.Bundle || targetIsServerSide(x.value.knownTarget);
    loadLives = false;
    unitTaken(
      callInternal("JSBundlerPlugin__matchOnLoad", [
        modelOutsidePluginGiven(self),
        stringGiven2(namespaceString),
        stringGiven2(pathString),
        modelOutsideBoxGiven(load),
        u8Given(defaultLoader),
        boolGiven(isServerSide),
      ]),
    );
    return;
  } finally {
    if (loadLives) dropLoad(load);
  }
}

function pluginMatchOnResolve(self: JSObject, resolve: Resolve): void {
  const record = resolve.importRecord;
  const namespaceString =
    record.namespace.length === 0 || isText(record.namespace, "file") ? CoreString.staticString("file") : cloneUtf8(record.namespace);
  const pathString = cloneUtf8(record.specifier);
  const importerString = cloneUtf8(record.sourceFile);
  const kind = record.kind;
  unitTaken(
    callInternal("JSBundlerPlugin__matchOnResolve", [
      modelOutsidePluginGiven(self),
      stringGiven2(namespaceString),
      stringGiven2(pathString),
      stringGiven2(importerString),
      boxGiven(resolve),
      u8Given(kind),
    ]),
  );
}

/**
 * Mirrors `JSBundler.FileMap` — virtual in-memory files for the build.
 * The bundler only ever reads `.slice()`, so the moved-down map
 * stores raw bytes.
 * `bun_runtime`'s `fromJs` parses JS values via `BlobOrStringOrBuffer`
 * in async (owning-copy) mode and inserts the extracted bytes here.
 */
export class FileMap implements Value {
  constructor(readonly map: Inline<Pinned<StringHashMap<Bytes, Vec<Bytes>, typeof OfBytes3>>>) {}

  become(this: Pinned<FileMap>, other: FileMap): void {
    this.map.become(other.map);
  }

  moved(): FileMap {
    return new FileMap(this.map.moved());
  }

  static default(): FileMap {
    return new FileMap(StringHashMap.default2(OfBytes3));
  }

  /** A key has forward slashes, but in names that the disk has. On Windows its drive letter is uppercase. */
  static key(path: Bytes): Cow<Bytes, Pinned<Buf>> {
    const converted = toPortable(path);
    const cow = converted.kind === CowKind.Borrowed ? convertedSpelling(converted.value, fromPortableRooted) : converted;
    return cow;
  }

  getKeyValue(this: Pinned<FileMap>, specifier: Bytes): [Bytes, Bytes] | null {
    if (this.map.inner.isEmpty()) return null;
    const keyValue = this.map.inner.getKeyValue(cowDeref_U8s(FileMap.key(specifier)));
    if (keyValue === null) return null;
    const [key, value] = keyValue;
    return [key, value];
  }

  get(this: Pinned<FileMap>, specifier: Bytes): Bytes | null {
    "use inline";
    const keyValue = this.getKeyValue(specifier);
    return keyValue !== null ? keyValue[1] : null;
  }

  contains(this: Pinned<FileMap>, specifier: Bytes): boolean {
    return this.getKeyValue(specifier) !== null;
  }

  /**
   * Returns a `resolver::Result` for a file in the map, or `null` if
   * not found. Handles direct key matches and relative specifiers
   * joined against `dirname(sourceFile)` (with Windows
   * drive-letter / separator normalization).
   *
   * The result borrows a copy of the matched key in `arena`, not the map's key storage.
   */
  resolve(this: Pinned<FileMap>, sourceFile: Bytes, specifier: Bytes, kind: ImportKind): Pinned<ResolverResultResult> | null {
    if (this.map.inner.isEmpty()) return null;
    // Direct key match. Return the map-owned key, not the parameter.
    const keyValue = this.getKeyValue(specifier);
    if (keyValue !== null) {
      const key = keyValue[0];
      return FileMap.resultForKey(allocSliceCopy2(key));
    }
    if (specifier.length === 0 || pathsPortableIsAbsolute(specifier)) return null;
    // A key keeps the root it was written with: `/a` on Windows, `C:/a` on POSIX.
    const base = pathsPortableIsAbsolute(sourceFile) ? NOTHING : FileSystem.get().topLevelDir();
    const cow = pathOfSpecifier(specifier, kind);
    const parts = cowDeref_U8s(cow);
    const joined = pinned(GenericPath.resolve([base, sourceFile, letters(".."), parts]));
    joined.copyTrailingSepFrom(cowDeref_U8s(cow));
    const keyValue2 = this.getKeyValue(joined.asSlice());
    if (keyValue2 === null) return null;
    const key = keyValue2[0];
    return FileMap.resultForKey(allocSliceCopy2(key));
  }

  static resultForKey(key: Bytes): ResolverResultResult {
    "use inline";
    return new ResolverResultResult(
      new PathPair(Path.initWithNamespace(key, letters("file")), null),
      /* jsx */ Pragma.default().moved(),
      /* packageJson */ null,
      SideEffects.HasSideEffects,
      ModuleType.Unknown,
      /* dirnameFd */ FD_INVALID,
      /* fileFd */ FD_INVALID,
      resolverResultInternalBitFlagsDefault(),
    );
  }
}

/** Snapshot of an import record handed to onResolve plugins. */
export class MiniImportRecord implements Value {
  constructor(
    readonly kind: ImportKind,
    public sourceFile: Bytes,
    readonly namespace: Bytes,
    readonly specifier: Bytes,
    readonly importerSourceIndex: u32,
    /** For an entry point: the place held for it in `graph.entryPoints`, or `u32::MAX`. */
    readonly importRecordIndex: u32,
    readonly range: Range,
    readonly originalTarget: Target,
    /** Set for the html file of a dev server route, see `BundleV2.requestedFileLoader`. */
    readonly loader: Loader | null,
  ) {}

  moved(): MiniImportRecord {
    return new MiniImportRecord(
      this.kind,
      this.sourceFile,
      this.namespace,
      this.specifier,
      this.importerSourceIndex,
      this.importRecordIndex,
      this.range,
      this.originalTarget,
      this.loader,
    );
  }
}

/** Mirrors `JSBundler.Resolve.Value.success` payload. */
export class ResolveSuccess implements Value {
  constructor(
    readonly path: Bytes,
    readonly namespace: Bytes,
    readonly external: boolean,
  ) {}
}

/** Mirrors `JSBundler.Resolve.Value` (`union(enum)`). */
export const enum ResolveValueKind {
  Err,
  Success,
  NoMatch,
  Pending,
}
export type ResolveValue =
  | { readonly kind: ResolveValueKind.Err; readonly value: Msg }
  | { readonly kind: ResolveValueKind.Success; readonly value: ResolveSuccess }
  | { readonly kind: ResolveValueKind.NoMatch }
  | { readonly kind: ResolveValueKind.Pending };

function cancelledMsg(file: Bytes): Msg {
  "use inline";
  return new Msg(
    Kind0.Err,
    new AstData(
      { kind: CowKind.Borrowed, value: BUN_BUILD_WAS },
      new Location(
        kept(file),
        /* namespace */ letters("file"),
        /* lineText */ null,
        /* length */ 0,
        /* offset */ 0,
        /* line */ -1,
        /* column */ -1,
      ),
    ),
    { kind: AstMetadataKind.Build },
    /* notes */ [],
    /* redactSensitiveInformation */ false,
  );
}

export const enum ResolveOwnerKind {
  Bundle,
  Waiter,
}
export type ResolveOwner =
  { readonly kind: ResolveOwnerKind.Bundle } | { readonly kind: ResolveOwnerKind.Waiter; readonly value: Gc<Ref<PluginWaiter>> };

/**
 * Both `js_task` and `task`
 * are the real lower-tier `bun_event_loop` types, so `dispatch()` /
 * `runOnJsThread()` are implemented inherently (no T6 hook).
 */
export class Resolve {
  constructor(
    readonly bv2: BundleV2 | null,
    readonly importRecord: Inline<Pinned<MiniImportRecord>>,
    public value: ResolveValue,
    public owner: ResolveOwner,
  ) {}

  static get TAG(): 5 {
    return 5;
  }

  context(): ContextId {
    return this.bv2!.pluginContext;
  }

  static get TAG2(): 3 {
    return 3;
  }

  /**
   * The hop to the plugins' VM was released unrun by that VM's teardown (its thread): the
   * plugins will never see the request, so it is answered here — as cancelled — and handed
   * back to the bundle thread, which is waiting for it.
   */
  static releaseUnrun(self: Resolve): void {
    Resolve.answerCancelled(self);
  }

  /** A step of the bundle. */
  context2(): ContextId {
    return CONTEXT_ID_NONE;
  }

  run(): void {
    "use inline";
    const bv = this.bv2!;
    BundleV2.onResolve(this, bv);
  }

  static init(bv: BundleV2, record: Pinned<MiniImportRecord>): Resolve {
    "use inline";
    return new Resolve(bv, record.moved(), { kind: ResolveValueKind.Pending }, { kind: ResolveOwnerKind.Bundle });
  }

  /**
   * Hands the request over to the plugins' (JS) thread, which answers it exactly once — the
   * `onResolve` chain's answer, or "cancelled" once that VM is shutting down — unless the pass
   * is already cancelled: then it is never handed over and the bundle thread answers it itself,
   * through its own queue like every other answer (not here, mid-caller).
   */
  static dispatch(self: Resolve, bv: BundleV2): void {
    if (bv.graph.cancelled) {
      Resolve.answerCancelled(self);
      return;
    }
    postToJsPostBoxed_Resolve(bv.jsLoopForPlugins(), self);
  }

  /**
   * The plugins can no longer answer this request (their VM is shutting down, or the pass
   * was cancelled before it was handed over): answer it as cancelled, from whichever thread
   * holds it, through the bundle thread's queue like every other answer.
   */
  static answerCancelled(self: Resolve): void {
    self.value = { kind: ResolveValueKind.Err, value: cancelledMsg(self.importRecord.sourceFile) } as ResolveValue;
    self.bv2!.onResolveAsync(self);
  }

  static runOnJsThread(self: Resolve): void {
    const plugins = self.bv2!.pluginsMut();
    pluginMatchOnResolve(plugins!, self);
  }
}

/** Mirrors `JSBundler.Load.Value.success` payload. */
export class LoadSuccess implements Value {
  constructor(
    readonly sourceCode: Bytes,
    readonly loader: Loader,
  ) {}
}

/** Mirrors `JSBundler.Load.Value` (`union(enum)`). */
export const enum LoadValueKind {
  Err,
  Success,
  Pending,
  NoMatch,
}
export type LoadValue =
  | { readonly kind: LoadValueKind.Err; readonly value: Msg }
  | { readonly kind: LoadValueKind.Success; readonly value: LoadSuccess }
  | { readonly kind: LoadValueKind.Pending }
  | { readonly kind: LoadValueKind.NoMatch };

/** Who gets the answer, and what names the file. */
export const enum LoadOwnerKind {
  Bundle,
  Waiter,
}
export type LoadOwner =
  | { readonly kind: LoadOwnerKind.Bundle; readonly value: ParseTask }
  | { readonly kind: LoadOwnerKind.Waiter; readonly waiter: Gc<Ref<PluginWaiter>>; readonly path: Bytes; readonly namespace: Bytes };

export function loadOwnerPath(self: LoadOwner): Path {
  if (self.kind === LoadOwnerKind.Bundle) return self.value.path.copy();
  return Path.initWithNamespace(self.path, self.namespace);
}

/** Task driving an onLoad plugin invocation for one source file. */
export class Load {
  constructor(
    readonly bv2: BundleV2 | null,
    readonly defaultLoader: Loader,
    public value: LoadValue,
    readonly owner: LoadOwner,
    /** Defer may only be called once. */
    public calledDefer: boolean,
    /** The `Graph.deferEpoch` that a `.defer()` falls in: it cannot end while this load is pending. */
    readonly deferEpoch: u32,
  ) {}

  static get TAG(): 6 {
    return 6;
  }

  context(): ContextId {
    return this.bv2!.pluginContext;
  }

  static get TAG2(): 4 {
    return 4;
  }

  static init(bv: BundleV2, owner: LoadOwner): Load {
    let ownerLives = true;
    try {
      const defaultLoader = resolverPathLoader(loadOwnerPath(owner), bv.transpiler.options.loaders) ?? Loader.Js;
      const loadValue: LoadValue = { kind: LoadValueKind.Pending };
      ownerLives = false;
      return new Load(bv, defaultLoader, loadValue, owner, /* calledDefer */ false, bv.graph.deferEpoch);
    } finally {
      if (ownerLives) dropLoadOwner(owner);
    }
  }

  /**
   * Hops to the JS thread to call the `onLoad` plugin chain —
   * unless the pass is already cancelled: see `Resolve.dispatch`.
   */
  static dispatch(self: Load, bv: BundleV2): void {
    let selfLives = true;
    try {
      if (bv.graph.cancelled) {
        selfLives = false;
        Load.answerCancelled(self);
        return;
      }
      selfLives = false;
      let selfLives2 = true;
      try {
        const jsLoopForPlugins = bv.jsLoopForPlugins();
        selfLives2 = false;
        postToJsPostBoxed(jsLoopForPlugins, self);
        return;
      } finally {
        if (selfLives2) dropLoad(self);
      }
    } finally {
      if (selfLives) dropLoad(self);
    }
  }

  /** As `Resolve.answerCancelled`. */
  static answerCancelled(self: Load): void {
    let selfLives = true;
    try {
      self.value = { kind: LoadValueKind.Err, value: cancelledMsg(pinned(loadOwnerPath(self.owner)).text) } as LoadValue;
      selfLives = false;
      self.bv2!.onLoadAsync(self);
      return;
    } finally {
      if (selfLives) dropLoad(self);
    }
  }

  static runOnJsThread(self: Load): void {
    let selfLives = true;
    try {
      const plugins = self.bv2!.pluginsMut();
      selfLives = false;
      pluginMatchOnLoad(plugins!, self);
      return;
    } finally {
      if (selfLives) dropLoad(self);
    }
  }

  /** As `Resolve.releaseUnrun`. */
  static releaseUnrun(self: Load): void {
    "use inline";
    Load.answerCancelled(self);
  }

  /** As `ResolveAnswered::releaseUnrun`. */
  static releaseUnrun2(self: Load): void {
    "use inline";
    try {
      return;
    } finally {
      dropLoadAnswered(self);
    }
  }

  /** A step of the bundle. */
  context2(): ContextId {
    return CONTEXT_ID_NONE;
  }

  run(): void {
    "use inline";
    const bv = this.bv2!;
    BundleV2.onLoad(this, bv);
  }
}

const ReachableFiles: Pinned<ScopedLogger> = ScopedLogger.new("ReachableFiles", Visibility.Visible);

/**
 * A plugin `.defer()`red a [`Load`]: the notice to the loop that runs the bundle, when
 * that is a JS loop.
 */
export class LoadDeferred implements Value {
  constructor(readonly value: BundleV2 | null) {}

  static get TAG(): 7 {
    return 7;
  }

  /** A step of the bundle. */
  static context(given: LoadDeferred): ContextId {
    return CONTEXT_ID_NONE;
  }

  /** SAFETY: it is queued once, for the bundle's thread, ahead of the answer to `load`. */
  static new(load: Load): LoadDeferred {
    return new LoadDeferred(load.bv2);
  }

  run(): void {
    "use noinline";
    this.value!.onNotifyDefer();
  }
}

/** Owns a `JSC.BytecodeLinkEncoder`. Lives and dies on the thread that created it (it uses that thread's bytecode VM). */
export class BytecodeLinkEncoderHandle implements Value {
  unused: u8 = 0;

  moved(): BytecodeLinkEncoderHandle {
    return new BytecodeLinkEncoderHandle();
  }

  static new(order: BytecodeOrder): BytecodeLinkEncoderHandle {
    absent("bun_jsc::cached_bytecode::__bun_jsc_bytecode_link_encoder_new");
  }

  /**
   * Same arguments as `generateCachedBytecode`, and what an order file calls the chunk's code; false on a
   * parse error. A module's position among the successful calls is its index into `finish()`'s lists.
   */
  addModule(
    this: Pinned<BytecodeLinkEncoderHandle>,
    format: Format,
    source: Bytes,
    sourceProviderUrl: CoreString,
    depth: u32,
    optimize: boolean,
    names: FunctionIdentities | null,
  ): boolean {
    absent("bun_jsc::cached_bytecode::__bun_jsc_bytecode_link_encoder_add_module");
  }

  /**
   * An internal module (this executable's, or with `targetSourceStamp` another executable's) as its
   * builtins section has it, as one more module of the link.
   */
  addInternalModule(
    this: Pinned<BytecodeLinkEncoderHandle>,
    id: u32,
    module: Module,
    targetSourceStamp: u32 | null,
    depth: u32,
    names: FunctionIdentities | null,
  ): boolean {
    "use inline";
    const names2 = CodeNamesRef.from(names);
    if (targetSourceStamp !== null) absent("bun_jsc::cached_bytecode::__bun_jsc_bytecode_link_encoder_add_internal_module_from_source");
    absent("bun_jsc::cached_bytecode::__bun_jsc_bytecode_link_encoder_add_internal_module");
  }

  finish(this: Pinned<BytecodeLinkEncoderHandle>): Pinned<LinkedPayload> | null {
    absent("bun_jsc::cached_bytecode::__bun_jsc_bytecode_link_encoder_finish");
  }
}

export function generateInternalModuleBytecode(id: u32, depth: u32, externalStrings: true | null): Bytes | null {
  absent("bun_jsc::cached_bytecode::__bun_jsc_generate_internal_module_bytecode");
}

export function generateInternalModuleBytecodeFromSource(
  module: Module,
  sourceStamp: u32,
  depth: u32,
  externalStrings: true | null,
): Bytes | null {
  absent("bun_jsc::cached_bytecode::__bun_jsc_generate_internal_module_bytecode_from_source");
}

/** How a `Bun.build` reaches the VM that called it, which owns the plugins. */
export class CompletionHandle implements Value {
  constructor(
    /** That VM is shutting down: stop waiting for the plugins' answers and fail the build. */
    readonly cancelled: Lasting<boolean[]>,
    readonly poster: PostToJs,
    readonly turn: Turn,
  ) {}

  isCancelled(): boolean {
    "use inline";
    return Ordered.load(this.cancelled, 0);
  }

  waitForPlugins<R>(wait: () => R): R {
    "use inline";
    this.turn.waitBegins();
    const result = wait();
    this.turn.waitEnds();
    return result;
  }

  waitForPluginsVoid(wait: () => void): void {
    "use inline";
    this.turn.waitBegins();
    wait();
    this.turn.waitEnds();
  }
}

/**
 * Logs resolver errors that `resolve()` returns without writing to any
 * log so `hasErrors()` actually fires. Returns `true` when `err` is one
 * of those.
 */
function logUnhandledResolveError(
  log: Log,
  source: Pinned<Source> | null,
  range: Range,
  err: ResolverErrorError,
  specifier: Bytes,
  kind: ImportKind,
  report: boolean,
): boolean {
  "use cold";
  if (err.kind === ResolverErrorErrorKind.InvalidDataURL) {
    if (report) {
      log.addResolveErrorWithTextDupe(source, range, `Could not resolve data URL: "${asUtf8(specifier)}"`, specifier, kind);
    }
    return true;
  }
  // Other errors are logged by the resolver before it returns Failure.
  return false;
}

class ReachableFileVisitor implements Value {
  constructor(
    readonly reachable: Inline<Pinned<Vec<Index>>>,
    readonly visited: Inline<Pinned<DynamicBitSet>>,
    readonly allImportRecords: Lasting<Pinned<Vec<Pinned<ImportRecord>>>[]>,
    readonly allLoaders: Lasting<Loader[]>,
    readonly allUrlsForCss: Lasting<Bytes[]>,
    readonly redirects: Lasting<u32[]>,
    readonly dynamicImportEntryPoints: Pinned<ArrayHashMap<u32, true>>,
    readonly splitRequire: boolean,
    readonly allExportsKinds: Lasting<ExportsKind[]>,
    readonly allTargets: Lasting<Target[]>,
    /** Files which are Server Component Boundaries */
    readonly scbBitset: Pinned<DynamicBitSet> | null,
    readonly scbList: Pinned<List>,
    /** Files inlined in CSS whose output path a JS or HTML importer or their own entry point chunk prints */
    readonly additionalFilesNeededOutsideCss: Pinned<DynamicBitSet>,
    /** Files which are imported by CSS and inlined in CSS */
    readonly additionalFilesImportedByCssAndInlined: Pinned<DynamicBitSet>,
    readonly stack: Inline<Pinned<Vec<ReachFrame>>>,
  ) {}

  visit<CHECK_DYNAMIC_IMPORTS extends Exact<boolean>>(
    this: Pinned<ReachableFileVisitor>,
    sourceIndex: Index,
    wasDynamicImport: boolean,
    checkDynamicImports: CHECK_DYNAMIC_IMPORTS,
  ): void {
    this.stack.push({ kind: ReachFrameKind.Enter, sourceIndex, wasDynamicImport });
    while (this.stack.length > 0) {
      const frame = this.stack.pop();
      if (frame.kind === ReachFrameKind.Leave) {
        const { sourceIndex, wasDynamicImport } = frame;
        // Each file must come after its dependencies
        this.reachable.push(sourceIndex);
        if (checkDynamicImports && wasDynamicImport) this.dynamicImportEntryPoints.putAutoContext(sourceIndex, true);
        continue;
      }
      const { sourceIndex, wasDynamicImport } = frame;
      const wasDynamicImport2 = wasDynamicImport;
      if (indexIsInvalid(sourceIndex)) continue;
      if (this.visited.isSet(sourceIndex)) {
        if (checkDynamicImports && wasDynamicImport2) this.dynamicImportEntryPoints.putAutoContext(sourceIndex, true);
        continue;
      }
      this.visited.set(sourceIndex);
      const mark = this.stack.length;
      const scbBitset = this.scbBitset;
      if (scbBitset !== null) {
        if (scbBitset.isSet(sourceIndex)) {
          const scbIndex = this.scbList.getIndex(sourceIndex)!;
          this.stack.push({
            kind: ReachFrameKind.Enter,
            sourceIndex: indexInit<u32>(multiArrayListItemsReferenceSourceIndex(this.scbList.list)[scbIndex]),
            wasDynamicImport: false,
          });
          this.stack.push({
            kind: ReachFrameKind.Enter,
            sourceIndex: indexInit<u32>(multiArrayListItemsSsrSourceIndex(this.scbList.list)[scbIndex]),
            wasDynamicImport: false,
          });
        }
      }
      const isCss = loaderIsCss(this.allLoaders[sourceIndex]);
      let hasRedirect: boolean = false;
      // when there are no import records, v index will be invalid
      if (sourceIndex < this.allImportRecords.length) {
        const importRecordsLen = this.allImportRecords[sourceIndex].length;
        for (let irIdx = 0; irIdx < importRecordsLen; irIdx++) {
          const importRecord = this.allImportRecords[sourceIndex].room[irIdx];
          let otherSource: Index = importRecord.sourceIndex;
          if (indexIsValid(otherSource)) {
            let redirectCount: usize = 0;
            for (;;) {
              const redirectId = getRedirectId(this.redirects[otherSource]);
              if (redirectId === null) break;
              const otherImportRecords = this.allImportRecords[otherSource].all();
              const otherImportRecord = otherImportRecords[redirectId];
              const otherSrcIdx = otherImportRecord.sourceIndex;
              const otherPath = pinned(otherImportRecord.path.copy());
              const importRecord = this.allImportRecords[sourceIndex].room[irIdx];
              importRecord.sourceIndex = otherSrcIdx;
              importRecord.path.become(otherPath);
              otherSource = otherSrcIdx;
              if (redirectCount === REACHABLE_FILE_VISITOR_MAX_REDIRECTS) {
                importRecord.path.isDisabled = true;
                importRecord.sourceIndex = INDEX_INVALID;
                break;
              }
              // Handle redirects to a builtin or external module
              // https://github.com/oven-sh/bun/issues/3764
              if (!indexIsValid(otherSource)) break;
              redirectCount++;
            }
            const importRecord = this.allImportRecords[sourceIndex].room[irIdx];
            // Mark who imports a file whose URL is inlined for CSS
            const isInlined = indexIsValid(importRecord.sourceIndex) && this.allUrlsForCss[importRecord.sourceIndex].length !== 0;
            if (isCss && isInlined) this.additionalFilesImportedByCssAndInlined.set(importRecord.sourceIndex);
            else if (isInlined) this.additionalFilesNeededOutsideCss.set(importRecord.sourceIndex);
            const nextSource = importRecord.sourceIndex;
            // The importing file's own target decides: a server
            // build's browser-side files cannot call `import.meta.require`.
            const targetIsBun2 = this.splitRequire && targetIsBun(this.allTargets[sourceIndex]);
            let wasDynamicImport: boolean = checkDynamicImports && importKindCanBeLazyChunk(importRecord.kind, targetIsBun2);
            // A `require()` splits only when it targets another ES
            // module; the flag is the linker's and printer's signal.
            if (wasDynamicImport && importRecord.kind === ImportKind.Require) {
              wasDynamicImport =
                indexIsValid(nextSource) && nextSource !== sourceIndex && this.allExportsKinds[nextSource] === ExportsKind.Esm;
              if (wasDynamicImport) importRecord.flags = (importRecord.flags | FLAGS_CROSS_CHUNK_REQUIRE) >>> 0;
            }
            this.stack.push({ kind: ReachFrameKind.Enter, sourceIndex: nextSource, wasDynamicImport });
          }
        }
        // Redirects replace the source file with another file
        const redirectId = getRedirectId(this.redirects[sourceIndex]);
        if (redirectId !== null) {
          const redirectSourceIndex = this.allImportRecords[sourceIndex].room[redirectId].sourceIndex;
          this.stack.push({
            kind: ReachFrameKind.Enter,
            sourceIndex: u32IntoIndexInt(redirectSourceIndex),
            wasDynamicImport: wasDynamicImport2,
          });
          hasRedirect = true;
        }
      }
      if (!hasRedirect) this.stack.push({ kind: ReachFrameKind.Leave, sourceIndex, wasDynamicImport: wasDynamicImport2 });
      reversePart(this.stack.room, mark, this.stack.length);
    }
  }
}

const enum ReachFrameKind {
  Enter,
  Leave,
}
type ReachFrame =
  | { readonly kind: ReachFrameKind.Enter; readonly sourceIndex: Index; readonly wasDynamicImport: boolean }
  | { readonly kind: ReachFrameKind.Leave; readonly sourceIndex: Index; readonly wasDynamicImport: boolean };

const REACHABLE_FILE_VISITOR_MAX_REDIRECTS: usize = 64;

const BAKE_CLIENT_JS_WITH_NUL_CELL: Lasting<(string | null)[]> = only<string | null>(newOnce<string>());

const GET_HMR_RUNTIME_CELL: Lasting<(string | null)[]> = only<string | null>(newOnce<string>());

class TargetCheck implements Value {
  constructor(
    readonly shouldDispatch: boolean,
    readonly target: Target,
    readonly loader: Loader | null,
  ) {}
}

/**
 * Enqueue a ServerComponentParseTask.
 * `sourceWithoutIndex` is copied and assigned a new source index. That index is returned.
 */
function bundleV2EnqueueServerComponentGeneratedFile(self: BundleV2, data: BundlerData, sourceWithoutIndex: Pinned<Source>): u32 {
  "use alone";
  const sourceIndex = self.graph.inputFiles.len;
  sourceWithoutIndex.index = sourceIndex >>> 0;
  // `Source: !Clone` — manually dup the (all-Clone) fields.
  const x = pinned(sourceWithoutIndex.path.copy());
  const contents = sourceWithoutIndex.contents;
  const cow: Cow<Bytes, Pinned<Buf>> = contents.kind === CowKind.Borrowed
    ? { kind: CowKind.Borrowed, value: contents.value }
    : { kind: CowKind.Owned, value: pinned(Buf.of(contents.value.bytes())) };
  const identifierName = sourceWithoutIndex.identifierName;
  const identifierNameCow: Cow<Bytes, Pinned<Buf>> = identifierName.kind === CowKind.Borrowed
    ? { kind: CowKind.Borrowed, value: identifierName.value }
    : { kind: CowKind.Owned, value: pinned(Buf.of(identifierName.value.bytes())) };
  const taskSource = pinned(new Source(/* path */ x.moved(), /* contents */ cow, identifierNameCow, sourceWithoutIndex.index));
  const buffer = pinned(astAllocVec_U8());
  const row = pinned(
    new BundlerInputFile(
      sourceWithoutIndex.moved(),
      /* secondaryPath */ astAllocVec_U8(),
      Loader.Js,
      SideEffects.HasSideEffects,
      astAllocVec<AdditionalFile>(),
      /* uniqueKeyForAdditionalFile */ buffer.bytes(),
      /* contentHashForAdditionalFile */ 0n,
      bundlerInternalBitFlagsDefault(),
      /* keyLoader */ null,
    ),
  );
  self.graph.inputFiles.source.push(row.source.moved());
  self.graph.inputFiles.secondaryPath.push(row.secondaryPath.moved());
  self.graph.inputFiles.loader.push(row.loader);
  self.graph.inputFiles.sideEffects.push(row.sideEffects);
  self.graph.inputFiles.additionalFiles.push(row.additionalFiles.moved());
  self.graph.inputFiles.uniqueKeyForAdditionalFile.push(row.uniqueKeyForAdditionalFile);
  self.graph.inputFiles.contentHashForAdditionalFile.push(row.contentHashForAdditionalFile);
  self.graph.inputFiles.flags.push(row.flags);
  self.graph.inputFiles.keyLoader.push(row.keyLoader);
  self.graph.inputFiles.len++;
  // OOM/capacity: fire-and-forget
  const row2 = pinned(BundledAst.emptyIn());
  self.graph.ast.approximateNewlineCount.push(row2.approximateNewlineCount);
  self.graph.ast.nestedScopeSlotCounts.push(row2.nestedScopeSlotCounts);
  self.graph.ast.exportsKind.push(row2.exportsKind);
  self.graph.ast.moduleType.push(row2.moduleType);
  self.graph.ast.importRecords.push(row2.importRecords.moved());
  self.graph.ast.hashbang.push(row2.hashbang);
  self.graph.ast.directives.push(row2.directives);
  self.graph.ast.exportDefaultAliasOfImport.push(row2.exportDefaultAliasOfImport);
  self.graph.ast.parts.push(row2.parts.moved());
  self.graph.ast.urlForCss.push(row2.urlForCss);
  self.graph.ast.symbols.push(row2.symbols.moved());
  self.graph.ast.moduleScope.push(row2.moduleScope.moved());
  self.graph.ast.charFreq.push(row2.charFreq);
  self.graph.ast.exportsRef.push(row2.exportsRef);
  self.graph.ast.moduleRef.push(row2.moduleRef);
  self.graph.ast.wrapperRef.push(row2.wrapperRef);
  self.graph.ast.topLevelAwaitKeyword.push(row2.topLevelAwaitKeyword);
  self.graph.ast.tlaCheck.push(row2.tlaCheck);
  self.graph.ast.namedImports.push(row2.namedImports.moved());
  self.graph.ast.namedExports.push(row2.namedExports.moved());
  self.graph.ast.exportStarImportRecords.push(row2.exportStarImportRecords.moved());
  self.graph.ast.dynamicImportAliases.push(row2.dynamicImportAliases.moved());
  self.graph.ast.topLevelSymbolsToParts.push(row2.topLevelSymbolsToParts.moved());
  self.graph.ast.scopeUses.push(row2.scopeUses);
  self.graph.ast.commonjsNamedExports.push(row2.commonjsNamedExports.moved());
  self.graph.ast.redirectImportRecordIndex.push(row2.redirectImportRecordIndex);
  self.graph.ast.target.push(row2.target);
  self.graph.ast.tsEnums.push(row2.tsEnums.moved());
  self.graph.ast.flags.push(row2.flags);
  self.graph.ast.len++;
  // The pool's callback takes the box back.
  // `..Default.default()` supplies `task: ThreadPoolTask { callback: task_callback_wrap }`.
  const ctx = self;
  const task = intoRaw(new ServerComponentParseTask(new Task(taskCallbackWrap), data, ctx, taskSource.moved()));
  self.incrementScanCounter();
  task!.task.owner = task!;
  const batch = pinned(Batch.from(task!.task));
  threadPoolSchedule(batch);
  return sourceIndex;
}

export class DependenciesScanner implements Value {
  constructor(
    readonly analyzer: OnDependenciesAnalyze,
    public entryPoints: Lasting<Bytes[]>,
  ) {}
}

export class DependenciesScannerResult implements Value {
  constructor(
    readonly dependencies: Inline<Pinned<StringSet>>,
    readonly reachableFiles: Lasting<Index[]>,
    readonly bundleV2: BundleV2,
    readonly linkerGraph: Pinned<LinkerGraph>,
  ) {}
}

function onLoadMini(load: Load | null, this_: BundleV2 | null): void {
  "use inline";
  const load2 = take(load);
  const this2 = this_!;
  const { owner, value } = load2;
  const isPlain = owner.kind === LoadOwnerKind.Bundle && !owner.value.onLoadDecidesHtmlImport && value.kind !== LoadValueKind.Err;
  if (!answers.areLed || !isPlain) return BundleV2.onLoad(load2, this2);
  const size = value.kind === LoadValueKind.Success ? value.value.sourceCode.length : 0;
  leadAnswer(this2.graph.pool.generation, size, () => BundleV2.onLoad(load2, this2));
}

function onResolveMini(resolve: Resolve | null, this_: BundleV2 | null): void {
  "use inline";
  const resolve2 = take(resolve);
  const this2 = this_!;
  const isPlain = resolve2.importRecord.kind !== ImportKind.EntryPointBuild && resolve2.value.kind !== ResolveValueKind.Err;
  if (!answers.areLed || !isPlain) return BundleV2.onResolve(resolve2, this2);
  leadAnswer(this2.graph.pool.generation, 0, () => BundleV2.onResolve(resolve2, this2));
}

/**
 * Writes a metafile (JSON or markdown) to disk and appends it to the output_files list.
 * Metafile paths are relative to outdir, like all other output files.
 */
export function writeMetafileOutput(
  outputFiles: Pinned<Vec<Pinned<OutputFile>>>,
  outdir: Bytes,
  filePath: Bytes,
  content: Bytes,
  outputKind: OutputKind,
): void {
  if (outdir.length !== 0) {
    // Open the output directory and write the metafile relative to it,
    // routed through `File`.
    let result: Pinned<GenericPath<Pinned<HeapBackend>>> | ThrownNameTooLong;
    try {
      result = GenericPath.join([outdir, filePath]).checkLen();
    } catch (e) {
      if (!(e instanceof ThrownNameTooLong)) throw e;
      result = e;
    }
    let written: true | ThrownSysErrorError;
    if (!(result instanceof ThrownNameTooLong)) {
      const joined = result;
      const parent = joined.dirname();
      if (parent !== null) failureOf(() => mkdirRecursive(parent), ThrownSysErrorError);
      const result2 = failureOf(() => File.writeFileFd(fdCwd(), joined.asSlice(), content), ThrownSysErrorError);
      written = result2;
    } else {
      written = new ThrownSysErrorError(SysErrorError.fromCode(SystemErrno.ENAMETOOLONG, TAG_open));
    }
    if (!!(written instanceof ThrownSysErrorError)) {
      const err = written.error;
      printTintedTo(
        Destination.Stderr,
        c => `${c.yellow}warn${c.r}${c.d}:${c.r} Failed to write metafile to '${asUtf8(filePath)}': ${displayed(err)}\n`,
      );
      flush();
    }
  }
  // Add as OutputFile so it appears in result.outputs
  const isJson = outputKind === OutputKind.MetafileJson;
  outputFiles.push(
    OutputFile.init(
      new BundlerOutputFileOptions(
        isJson ? Loader.Json : Loader.File,
        isJson ? Loader.Json : Loader.File,
        /* hash */ null,
        /* sourceMapIndex */ null,
        /* bytecodeIndex */ null,
        /* moduleInfoIndex */ null,
        /* outputPath */ kept(filePath),
        /* sourceIndex */ 0xffffffff,
        /* size */ null,
        /* inputPath */ kept(isJson ? letters("metafile.json") : letters("metafile.md")),
        /* displaySize */ 0,
        outputKind,
        /* isExecutable */ false,
        { kind: OptionsDataKind.Saved, value: content.length },
        /* side */ null,
        /* entryPointIndex */ null,
        /* referencedCssChunks */ [],
        BakeExtra.default(),
      ),
    ),
  );
}

/** Dev Server uses this instead to run a subset of the transpiler, and to run it asynchronously. */
export function bundleV2StartFromBakeDevServer(self: BundleV2, bakeEntryPoints: Pinned<EntryPointList>): DevServerInput {
  "use alone";
  self.uniqueKey = generateUniqueKey();
  const ctx = pinned(new DevServerInput(ArrayHashMap.new<Index, boolean, AutoContext, typeof AutoContext>(AutoContext)));
  self.enqueueEntryPointsDevServer(bakeEntryPoints, ctx.cssEntryPoints);
  return ctx.moved();
}

export function bundleV2FinishFromBakeDevServer(self: BundleV2, devServer: DevServerHandle): void {
  "use alone";
  const start = devServer.currentBundleStartData()!;
  self.dynamicImportEntryPoints.become(ArrayHashMap.new<u32, true, AutoContext, typeof AutoContext>(AutoContext));
  const htmlFiles = pinned(ArrayHashMap.new<Index, true, AutoContext, typeof AutoContext>(AutoContext));
  // Separate non-failing files into two lists: JS and CSS
  let jsReachableFiles: Lasting<Index[]>;
  const cssFileCount = self.graph.cssFileCount;
  const cssTotalFiles = pinned(roomy<u32>(cssFileCount));
  start.cssEntryPoints.reserve(cssFileCount);
  const jsFiles = pinned(roomy<u32>(self.graph.ast.len - cssFileCount - 1));
  const end = self.graph.ast.len;
  for (let index = 1; index < end; index++) {
    const ast = pinned(bundledAstMultiArrayListSplitMut(self.graph.ast));
    const loaders = multiArrayListItemsLoader(self.graph.inputFiles);
    const sources = multiArrayListItemsSource(self.graph.inputFiles);
    const importRecords = ast.importRecords[index];
    const target = ast.target[index];
    // Dev Server proceeds even with failed files.
    // These files are filtered out via the lack of any parts.
    //
    // Actual empty files will contain a part exporting an empty object.
    if (ast.parts[index].length !== 0) {
      if ((index < self.graph.cssAsts.length ? self.graph.cssAsts.room[index] : null) !== null) {
        // CSS has restrictions on what files can be imported.
        // This means the file can become an error after
        // resolution, which is not usually the case.
        cssTotalFiles.push(indexInit<u32>(index));
        const log = Log.init();
        if (
          LinkerContext.scanCssImports(index, importRecords.all(), self.graph.cssAsts, sources, loaders, log) ===
          ScanCssImportsResult.Errors
        ) {
          // TODO: it could be possible for a plugin to change
          // the type of loader from whatever it was into a
          // css-compatible loader.
          try {
            devServer.handleParseTaskFailure(
              { kind: BundlerErrorErrorKind.InvalidCssImport },
              Graph.Client,
              sources[index].path.text,
              log,
              self,
            );
          } catch (e) {
            if (!(e instanceof ThrownBundlerErrorError)) throw e;
            givenUp();
          }
          // Since there is an error, do not treat it as a
          // valid CSS chunk.
          start.cssEntryPoints.swapRemoveIndex(indexInit<u32>(index));
        }
      } else {
        // HTML files are special cased because they correspond
        // to routes in DevServer. They have a JS chunk too,
        // derived off of the import record list.
        // Part liveness for HMR is seeded after `LinkerContext.load`
        // (every part of every JS file is marked live).
        if (loaders[index] === Loader.Html) {
          htmlFiles.putTrue(indexInit<u32>(index), true, autoContextHash_BaseIndex, autoContextEql_BaseIndex);
        } else {
          jsFiles.push(indexInit<u32>(index));
        }
        // Discover all CSS roots.
        for (const record of importRecords.all()) {
          if (!indexIsValid(record.sourceIndex)) continue;
          if (loaders[record.sourceIndex] !== Loader.Css) continue;
          if (ast.parts[record.sourceIndex].length === 0) {
            record.sourceIndex = INDEX_INVALID;
            // The importer isn't bundled again when the stylesheet is fixed, so its
            // output must treat this import the same as a stylesheet that didn't fail.
            record.path.isDisabled = true;
            continue;
          }
          const gop = pinned(start.cssEntryPoints.getOrPutIndex(record.sourceIndex));
          if (target !== Target.Browser) aim<boolean>(gop.valuePtr, true);
          else if (!gop.foundExisting) aim<boolean>(gop.valuePtr, false);
        }
      }
    } else {
      // Treat empty CSS files for removal.
      start.cssEntryPoints.swapRemoveIndex(indexInit<u32>(index));
    }
  }
  // Find CSS entry points. Originally, this was computed up front, but
  // failed files do not remember their loader, and plugins can
  // asynchronously decide a file is CSS.
  const css = self.graph.cssAsts;
  for (const entryPoint of self.graph.entryPoints.all()) {
    if ((entryPoint < css.length ? css.room[entryPoint] : null) !== null)
      start.cssEntryPoints.put(indexInit<u32>(entryPoint), false, autoContextHash_BaseIndex, autoContextEql_BaseIndex);
  }
  jsReachableFiles = allocSliceCopy(jsFiles.all());
  // HMR skips most of the linker! All linking errors are converted into
  // runtime errors to avoid a more complicated dependency graph. For
  // example, if you remove an exported symbol, we only rebuild the
  // changed file, then detect the missing export at runtime.
  //
  // Additionally, notice that we run this code generation even if we have
  // files that failed. This allows having a large build graph (importing
  // a new npm dependency), where one file that fails doesnt prevent the
  // passing files to get cached in the incremental graph.
  // The linker still has to be initialized as code generation expects
  // much of its state to be valid memory, even if empty.
  let linkerGraph: Pinned<LinkerGraph>;
  try {
    linkerGraph = self.createLinkerGraph();
  } catch (e) {
    if (!(e instanceof ThrownBundlerErrorError)) throw e;
    givenUp();
  }
  let linker: LinkerContext;
  try {
    linker = LinkerContext.load(self, linkerGraph, jsReachableFiles);
  } catch (e) {
    if (!(e instanceof ThrownBundlerErrorError)) throw e;
    givenUp();
  }
  let result2Lives = true;
  try {
    // HMR skips tree-shaking, so size and seed the part-liveness bitsets
    // here: every part of every JS file is considered live.
    const partsCol = multiArrayListItemsParts(linker.graph.ast);
    const partsLive = pinned(roomy<AutoBitSet>(partsCol.length));
    for (const parts of partsCol) partsLive.push(autoBitSetInitEmpty(parts.length));
    for (const idx of jsReachableFiles) partsLive.room[idx] = autoBitSetSetAll(partsLive.room[idx], true);
    linker.graph.partsLive.become(partsLive);
    // Compute line offset tables and quoted contents, used in source maps.
    // Quoted contents will be default-allocated
    // will create a memory leak
    linker.computeDataForSourceMap();
    // Generate chunks
    const jsPartRanges = allocSliceFillDefault<typeof PartRange, PartRange>(jsReachableFiles.length, PartRange);
    const parts = multiArrayListItemsParts(self.graph.ast);
    const count = Math.min(jsReachableFiles.length, jsPartRanges.length);
    for (let i = 0; i < count; i++) {
      const sourceIndex = jsReachableFiles[i];
      jsPartRanges[i] = new PartRange(sourceIndex, 0, parts[sourceIndex].length);
    }
    const chunks = pinned(roomy<Pinned<BundlerChunkChunk>>(1 + start.cssEntryPoints.count() + htmlFiles.count()));
    // First is a chunk to contain all JavaScript modules.
    const point = entryPointEntryPoint(0, 0);
    const all = mappedList<Index, u32>(jsReachableFiles, item => item);
    const list = pinned(vecOf(jsPartRanges.slice()));
    const content: Content = {
      kind: ContentKind.Javascript,
      value: new JavaScriptChunk(
        /* filesInChunkOrder */ all.all(),
        /* partsInChunkInOrder */ list.all(),
        /* reachedChunksInOrder */ [],
        /* exportsToOtherChunks */ ArrayHashMap.default2<AstRef, true, AutoContext, typeof AutoContext>(AutoContext),
        /* importsFromOtherChunks */ ArrayHashMap.default2<u32, Pinned<Vec<CrossChunkImportItem>>, AutoContext, typeof AutoContext>(
          AutoContext,
        ),
        new Vec<Stmt>(),
        new Vec<Stmt>(),
        /* cssChunks */ [],
        /* moduleInfoBytes */ null,
        /* moduleInfo */ null,
      ),
    };
    const outputSourceMap = pinned(SourceMapPieces.init());
    chunks.push(
      new BundlerChunkChunk(
        /* uniqueKey */ NOTHING,
        /* idKey */ NOTHING,
        /* filesWithPartsInChunk */ ArrayHashMap.new<u32, usize, AutoContext, typeof AutoContext>(AutoContext),
        /* entryBits */ autoBitSetInitEmpty(0),
        /* finalRelPath */ NOTHING,
        PathTemplate.default(),
        new Vec<ChunkImport>(),
        content,
        point,
        outputSourceMap.moved(),
        intermediateOutputDefault(),
        /* isolatedHash */ 0xffffffffffffffffn,
        chunkRenamerDefault(),
        /* nestedScopesToRename */ new Vec<[u32, Pinned<Scope> | null]>(),
        /* compileResultsForChunk */ [],
        /* finalOutputSize */ 0,
        bundlerChunkInternalBitFlagsDefault(),
      ),
    );
    // Then all the distinct CSS bundles (these are JS->CSS, not CSS->CSS)
    const cssTooDeep = pinned(new Vec<[u32, CssImportChainTooDeep]>());
    for (const entryPoint of start.cssEntryPoints.getKeys()) {
      let cssImportOrders: Pinned<Vec<Pinned<CssImportOrder>>> | ThrownCssImportChainTooDeep;
      try {
        cssImportOrders = findImportedFilesInCssOrder(linker, [entryPoint]);
      } catch (e) {
        if (!(e instanceof ThrownCssImportChainTooDeep)) throw e;
        cssImportOrders = e;
      }
      if (!(cssImportOrders instanceof ThrownCssImportChainTooDeep)) {
        chunks.push(
          new BundlerChunkChunk(
            /* uniqueKey */ NOTHING,
            /* idKey */ NOTHING,
            /* filesWithPartsInChunk */ ArrayHashMap.new<u32, usize, AutoContext, typeof AutoContext>(AutoContext),
            /* entryBits */ autoBitSetInitEmpty(0),
            /* finalRelPath */ NOTHING,
            PathTemplate.default(),
            new Vec<ChunkImport>(),
            { kind: ContentKind.Css, value: new CssChunk(cssImportOrders.moved()) },
            entryPointNonEntryPoint(entryPoint, entryPoint),
            /* outputSourceMap */ SourceMapPieces.init(),
            intermediateOutputDefault(),
            /* isolatedHash */ 0xffffffffffffffffn,
            chunkRenamerDefault(),
            /* nestedScopesToRename */ new Vec<[u32, Pinned<Scope> | null]>(),
            /* compileResultsForChunk */ [],
            /* finalOutputSize */ 0,
            bundlerChunkInternalBitFlagsDefault(),
          ),
        );
      } else {
        const tooDeep = cssImportOrders.error;
        cssTooDeep.push([entryPoint, tooDeep]);
      }
    }
    // Then all HTML files
    for (const sourceIndex of htmlFiles.getKeys()) {
      chunks.push(
        new BundlerChunkChunk(
          /* uniqueKey */ NOTHING,
          /* idKey */ NOTHING,
          /* filesWithPartsInChunk */ ArrayHashMap.new<u32, usize, AutoContext, typeof AutoContext>(AutoContext),
          /* entryBits */ autoBitSetInitEmpty(0),
          /* finalRelPath */ NOTHING,
          PathTemplate.default(),
          new Vec<ChunkImport>(),
          { kind: ContentKind.Html },
          entryPointNonEntryPoint(sourceIndex, sourceIndex),
          /* outputSourceMap */ SourceMapPieces.init(),
          intermediateOutputDefault(),
          /* isolatedHash */ 0xffffffffffffffffn,
          chunkRenamerDefault(),
          /* nestedScopesToRename */ new Vec<[u32, Pinned<Scope> | null]>(),
          /* compileResultsForChunk */ [],
          /* finalOutputSize */ 0,
          bundlerChunkInternalBitFlagsDefault(),
        ),
      );
    }
    let outputFiles: Pinned<Vec<Pinned<OutputFile>>>;
    try {
      outputFiles = pinned(generateChunksInParallel(linker, self.transpiler.log!, chunks.all(), true));
    } catch (e) {
      if (!(e instanceof ThrownBundlerErrorError)) throw e;
      givenUp();
    }
    // Nothing reads it after printing.
    chunks.room[0].renamer = chunkRenamerDefault();
    result2Lives = false;
    const linkerGraph = pinned(linker.intoGraph());
    // An `@import` chain that is too deep has no chunk. It is reported like an invalid import.
    const cssImportChainTooDeeps = cssTooDeep.all();
    for (const [entryPoint, tooDeep] of cssImportChainTooDeeps) {
      const sources = multiArrayListItemsSource(self.graph.inputFiles);
      const log = Log.init();
      tooDeep.addToLog(sources, log);
      try {
        devServer.handleParseTaskFailure(
          { kind: BundlerErrorErrorKind.InvalidCssImport },
          Graph.Client,
          sources[entryPoint].path.text,
          log,
          self,
        );
      } catch (e) {
        if (!(e instanceof ThrownBundlerErrorError)) throw e;
        givenUp();
      }
      start.cssEntryPoints.orderedRemove(entryPoint, autoContextHash_BaseIndex, autoContextEql_BaseIndex);
    }
    try {
      const old = pinned(start.cssEntryPoints.moved());
      start.cssEntryPoints.become(ArrayHashMap.default2<Index, boolean, AutoContext, typeof AutoContext>(AutoContext));
      devServer.finalizeBundle(self, new DevServerOutput(chunks, linkerGraph, old));
    } catch (e) {
      if (!(e instanceof ThrownBundlerErrorError)) throw e;
      givenUp();
    }
    return;
  } finally {
    if (result2Lives) dropLinkerContext(linker);
  }
}

/** What `resolveImportRecords` makes of the import of an HTML file. */
const enum HtmlImport {
  /** An import like any other. */
  No,
  /** Server build: the import is the manifest of the page, an entry point of the browser graph. */
  Manifest,
  /** The file gets an ordinary row, and `BundleV2.onLoad` decides: see `onLoadDecidesHtmlImport`. */
  AfterOnLoad,
}

const DEV_SERVER_HTML_IMPORT_ERROR: string = "Browser builds cannot import HTML files.";

/** Who named the path of an entry point. */
const enum EntryPathSource {
  /** The path is absolute, or a key of `files`. */
  Resolver,
  /** The path can be anything. */
  OnResolvePlugin,
}

/** What `enqueueUnmatchedEntryPoint` found for an entry point. */
const enum EntryPointModuleKind {
  /** `enqueueEntryItem` made the module and added it to `graph.entryPoints`. */
  New,
  /** Another import or entry point made the module. */
  Existing,
  None,
}
type EntryPointModule =
  | { readonly kind: EntryPointModuleKind.New }
  | { readonly kind: EntryPointModuleKind.Existing; readonly value: u32 }
  | { readonly kind: EntryPointModuleKind.None };

/** What the `onResolve` plugins said about the import record of a pass. */
export const enum PluginAnswerKind {
  /** The plugins have not seen the records of this pass. */
  NotAsked,
  /** Every callback returned nothing for the one record of this pass. It resolves like any other record. */
  Declined,
  /** A callback named the module of the one record of this pass. This stands in for the resolver's answer. */
  Path,
}
export type PluginAnswer =
  | { readonly kind: PluginAnswerKind.NotAsked }
  | { readonly kind: PluginAnswerKind.Declined }
  | { readonly kind: PluginAnswerKind.Path; readonly value: Pinned<ResolverResultResult> };

class ResolveImportRecordCtx implements Value {
  constructor(
    public importRecords: Lasting<Pinned<ImportRecord>[]>,
    readonly source: Pinned<Source>,
    readonly loader: Loader,
    readonly target: Target,
    /** See `onlySelectedRecord`. */
    readonly onlyRecords: Lasting<u32[]> | null,
    public pluginAnswer: PluginAnswer,
  ) {}
}

/**
 * `onlyRecords`: barrel un-deferral passes the ascending indices of the records
 * it just un-deferred. A missing `sourceIndex` does not mean a record is still
 * unresolved (external, failed, or waiting for an onResolve plugin).
 */
function onlySelectedRecord(onlyRecords: Lasting<u32[]> | null, recordIndex: usize): boolean {
  "use inline";
  if (onlyRecords === null) return true;
  const key = recordIndex >>> 0;
  return !(searchBy(onlyRecords, x => orderOf(x, key)) instanceof ThrownUsize);
}

/**
 * Argument struct for `patchImportRecordSourceIndices` — pulled out so the
 * borrow of `importRecords` (a column of `graph.ast`) doesn't overlap the
 * `&mut self` the body needs for `pathToSourceIndexMap`.
 */
class PatchImportRecordsCtx implements Value {
  constructor(
    readonly sourcePath: Inline<Pinned<Path>>,
    readonly sourceKeyLoader: Loader | null,
    readonly loader: Loader,
    readonly target: Target,
    readonly redirectImportRecordIndex: u32,
    /**
     * See `onlySelectedRecord`. `Some` also saves the source indices regardless
     * of dev_server/loader: the barrel BFS follows them.
     */
    readonly onlyRecords: Lasting<u32[]> | null,
  ) {}
}

export class PartRange implements Value {
  constructor(
    readonly sourceIndex: Index,
    readonly partIndexBegin: u32,
    readonly partIndexEnd: u32,
  ) {}

  withPartIndexEnd(value: u32): PartRange {
    "use inline";
    return new PartRange(this.sourceIndex, this.partIndexBegin, value);
  }

  static default(): PartRange {
    return PartRange.default2();
  }

  static default2(): PartRange {
    return new PartRange(indexDefault(), 0, 0);
  }
}

export class StableRef implements Value {
  constructor(
    readonly stableSourceIndex: u32,
    readonly ref: AstRef,
  ) {}

  static isLessThan(given: true, a: StableRef, b: StableRef): boolean {
    "use inline";
    const aIdx = a.stableSourceIndex;
    const bIdx = b.stableSourceIndex;
    return aIdx < bIdx || (aIdx === bIdx && refInnerIndex(a.ref) < refInnerIndex(b.ref));
  }
}

export class ImportTracker implements Value {
  constructor(
    readonly sourceIndex: Index,
    readonly nameLoc: Loc,
    readonly importRef: AstRef,
  ) {}

  withImportRef(value: AstRef): ImportTracker {
    "use inline";
    return new ImportTracker(this.sourceIndex, this.nameLoc, value);
  }

  withSourceIndex(value: Index): ImportTracker {
    "use inline";
    return new ImportTracker(value, this.nameLoc, this.importRef);
  }

  static default(): ImportTracker {
    return new ImportTracker(indexDefault(), locDefault(), refDefault());
  }
}

export const enum CompileResultKind {
  Javascript,
  Css,
  Html,
}
export type CompileResult =
  | {
      readonly kind: CompileResultKind.Javascript;
      readonly sourceIndex: u32;
      readonly result: PrintResult;
      readonly moduleInfo: Pinned<ModuleInfo> | null;
    }
  | {
      readonly kind: CompileResultKind.Css;
      readonly result: Bytes | ThrownBundlerErrorError;
      readonly sourceIndex: u32;
      readonly sourceMap: Pinned<SourcemapChunkChunk> | null;
    }
  | { readonly kind: CompileResultKind.Html; readonly sourceIndex: u32; readonly code: Bytes; readonly scriptInjectionOffset: u32 };

export function compileResultSourceIndex(self: CompileResult): u32 {
  return self.sourceIndex;
}

export function compileResultCode(self: CompileResult): Bytes {
  switch (self.kind) {
    case CompileResultKind.Javascript: {
      const result = self.result;
      if (result.kind === PrintResultKind.Result) return result.value.code;
      return NOTHING;
    }
    case CompileResultKind.Css: {
      const result = self.result;
      if (!(result instanceof ThrownBundlerErrorError)) return result;
      return NOTHING;
    }
    case CompileResultKind.Html:
      return self.code;
  }
}

export function compileResultIntoCode(self: CompileResult): Bytes {
  switch (self.kind) {
    case CompileResultKind.Javascript: {
      const result = self.result;
      if (result.kind === PrintResultKind.Result) return result.value.code;
      return NOTHING;
    }
    case CompileResultKind.Css: {
      const bytes = self.result;
      try {
        if (bytes instanceof ThrownBundlerErrorError) throw bytes;
        return bytes;
      } catch (e) {
        if (!(e instanceof ThrownBundlerErrorError)) throw e;
        return NOTHING;
      }
    }
    case CompileResultKind.Html:
      return self.code;
  }
}

export function compileResultSourceMapChunk(self: CompileResult): Pinned<SourcemapChunkChunk> | null {
  switch (self.kind) {
    case CompileResultKind.Javascript: {
      const result = self.result;
      if (result.kind === PrintResultKind.Result) return result.value.sourceMap;
      return null;
    }
    case CompileResultKind.Css:
      return self.sourceMap;
    case CompileResultKind.Html:
      return null;
  }
}

export function compileResultDefault(): CompileResult {
  return {
    kind: CompileResultKind.Javascript,
    sourceIndex: 0,
    result: { kind: PrintResultKind.Result, value: new PrintResultSuccess(OF_TEXT_TABLE, null) },
    moduleInfo: null,
  };
}

export class CompileResultForSourceMap implements Value {
  constructor(
    readonly sourceMapChunk: Pinned<SourcemapChunkChunk>,
    readonly generatedOffset: LineColumnOffset,
    readonly sourceIndex: u32,
  ) {}
}

export class ContentHasher implements Value {
  constructor(public hasher: XxHash64) {}

  static default(): ContentHasher {
    return new ContentHasher(xxHash64StreamingDefault());
  }

  write(this: Pinned<ContentHasher>, bytes: Bytes): void {
    this.writeLength(bytes.length);
    this.writeMore(bytes);
  }

  /** Of what the next calls of `writeMore` give */
  writeLength(this: Pinned<ContentHasher>, length: usize): void {
    "use inline";
    this.writeMore(bytesOf64(u64(length)));
  }

  writeMore(this: Pinned<ContentHasher>, bytes: Bytes): void {
    "use inline";
    const ref = new Ref<XxHash64>(this.hasher);
    xxHash64StreamingUpdate(ref, bytes);
    this.hasher = ref.value;
  }

  static run(bytes: Bytes): u64 {
    "use inline";
    const h = pinned(ContentHasher.default());
    h.write(bytes);
    return h.digest();
  }

  writeInts(this: Pinned<ContentHasher>, i: Lasting<u32[]>): void {
    const ref = new Ref<XxHash64>(this.hasher);
    xxHash64StreamingUpdate(
      ref,
      storedAll(i, 4, (bytes, to, at) => {
        store32(to, at, (load32(to, at) | bytes) >>> 0);
      }),
    );
    this.hasher = ref.value;
  }

  digest(this: Pinned<ContentHasher>): u64 {
    return xxHash64StreamingDigest(this.hasher);
  }
}

export const enum WrapKind {
  None,
  Cjs,
  Esm,
}

export function targetFromHashbang(buffer: Bytes): Target | null {
  "use inline";
  if (buffer.length > HB.length && startsWith(buffer, HB)) {
    const item = buffer[HB.length];
    if (item === 10 || item === ch(" ")) return Target.Bun;
  }
  return null;
}

const HB: Bytes = bytesOf("#!/usr/bin/env bun");

export function genericPathWithPrettyInitialized(path: Pinned<Path>, target: Target, topLevelDir: Bytes): Path {
  const isNode = isText(path.namespace, "node");
  if (isNode && (hasPrefix(path.text, IMPORT_PATH) || !pathsIsAbsolute(path.text))) return pathInArena(path);
  // `pretty` is only displayed, never opened, so it can be longer than MAX_PATH_BYTES.
  const ssrPrefix = target === Target.ServerComponentsSsr ? letters("ssr:") : NOTHING;
  const prefixed = pinned(new Buf());
  const pathClone = pinned(path.copy());
  let rel: Pinned<GenericPath<Pinned<HeapBackend>>>;
  let pretty: Bytes;
  if (path.isFile() || isNode) {
    rel = GenericPath.relative(topLevelDir, path.text).intoPortable();
    rel.prepend(ssrPrefix);
    pretty = rel.asSlice();
  } else {
    prefixed.reserve(ssrPrefix.length + path.namespace.length + 1 + path.text.length);
    prefixed.add(ssrPrefix);
    pushEscapedNamespace(prefixed, path.namespace);
    prefixed.push(ch(":"));
    prefixed.add(path.text);
    pretty = prefixed.bytes();
  }
  pathClone.pretty = pretty;
  return viaResolverError(() => pathDupeAllocFixPretty(pathClone)).moved();
}

/** `pretty` stays an alias of `text` if it is one: some readers compare the pointers. */
function pathInArena(path: Pinned<Path>): Path {
  const text = allocSliceCopy2(path.text);
  return new Path(
    addressOfBytes(path.pretty) === addressOfBytes(path.text) ? text : allocSliceCopy2(path.pretty),
    text,
    allocSliceCopy2(path.namespace),
    path.isDisabled,
    path.isSymlink,
  );
}

function pushEscapedNamespace(out: Pinned<Buf>, namespace: Bytes): void {
  let rest = namespace;
  for (;;) {
    const i = immutableIndexOfChar(rest, ch(":"));
    if (i === null) break;
    out.add(rest.subarray(0, i));
    out.addShort(0x3a3an, 2);
    rest = rest.subarray(i + 1);
  }
  out.add(rest);
}

export const enum ImportTrackerStatus {
  /** The imported file has no matching export */
  NoMatch,
  /** The imported file has a matching export */
  Found,
  /** The imported file is CommonJS and has unknown exports */
  Cjs,
  /** The import is missing but there is a dynamic fallback object */
  DynamicFallback,
  /**
   * The import is missing but there is a dynamic fallback object
   * and the file was originally CommonJS.
   */
  DynamicFallbackInteropDefault,
  /** The import was treated as a CommonJS import but the file is known to have no exports */
  CjsWithoutExports,
  /**
   * The imported file was disabled by mapping it to false in the "browser"
   * field of package.json
   */
  Disabled,
  /** The imported file is external and has unknown exports */
  External,
  /** This is a missing re-export in a TypeScript file, so it's probably a type */
  ProbablyTypescriptType,
}

export class ImportTrackerIterator implements Value {
  constructor(
    readonly status: ImportTrackerStatus,
    readonly value: ImportTracker,
    /** `potentiallyAmbiguousExportStarRefs` of the export that was found. */
    readonly importData: Lasting<ImportData[]>,
    /**
     * `Found` an `export default X` where `X` is an import in that file
     * (`Ast.exportDefaultAliasOfImport`).
     */
    readonly defaultAliasOf: AstRef,
  ) {}
}

function getRedirectId(id: u32): u32 | null {
  "use inline";
  if (id === 0xffffffff) return null;
  return id;
}

/** The lifetime of this structure is tied to the bundler's arena */
export class DevServerInput implements Value {
  constructor(readonly cssEntryPoints: Inline<Pinned<ArrayHashMap<Index, boolean>>>) {}

  moved(): DevServerInput {
    return new DevServerInput(this.cssEntryPoints.moved());
  }
}

/** The lifetime of this structure is tied to the bundler's arena */
export class DevServerOutput implements Value {
  constructor(
    readonly chunks: Pinned<Vec<Pinned<BundlerChunkChunk>>>,
    readonly linkerGraph: Pinned<LinkerGraph>,
    readonly cssFileList: Pinned<ArrayHashMap<Index, boolean>>,
  ) {}
}

export function generateUniqueKey(): u64 {
  "use inline";
  const key: u64 = fastRandom() & 0xfffffffffffffffn;
  // without this check, putting unique_key in an object key would
  // sometimes get converted to an identifier. ensuring it starts
  // with a number forces that optimization off.
  return key;
}

/** Result of a `Bun.build` invocation handed back to the JS thread. */
export class BuildResult implements Value {
  constructor(
    readonly outputFiles: Inline<Pinned<Vec<Pinned<OutputFile>>>>,
    readonly metafile: Bytes | null,
    readonly metafileMarkdown: Bytes | null,
  ) {}
}

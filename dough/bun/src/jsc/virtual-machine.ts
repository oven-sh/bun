"use on demand";
import type { JSObject } from "../../../bun/rust/script.ts";
import { Buf, concat, oneByte, stripPrefix } from "../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, endsWith, isSame, isText, kept, startsWith, startsWithText } from "../../rust/bytes.ts";
import { Ref, caught, failureOf, holdsFor, orNull, unfailing, unreachable } from "../../rust/core.ts";
import { Formatter, displayed, formatted, tinted, usizeOfFloat } from "../../rust/formatting.ts";
import { asUtf8 } from "../../rust/highway.ts";
import { allFrom, either, positionFrom } from "../../rust/lists.ts";
import { type Aim, Ptr, ToPlace, aimed, boxed } from "../../rust/pointers.ts";
import { absent, nanoseconds } from "../../rust/system.ts";
import { beginOnce, endOnce, makeOnce, takeLock } from "../../rust/threads.ts";
import { Pulled, Vec, filled, only, pinned, vecOf } from "../../rust/vec.ts";
import { Wide } from "../../rust/wide.ts";
import { Ordered, Relaxed, addressOfElement, bitOf, catchUp, ch, letters, subarray, u64 } from "dough";
import {
  BakeCreateProdGlobal,
  ExternalString,
  Places,
  ThrownBundlerErrorError,
  Transpiler,
  VersionTag as SemverVersionTag,
  VersionType,
  Zig__GlobalObject__create,
  runtimeHooks,
  virtualMachineGet,
  virtualMachineRunsMacros,
  virtualMachineUnhandledRejection,
  virtualMachineWaitForPromise,
  waiterThreadPosixSetShouldUseWaiterThread,
} from "../ahead.ts";
import {
  Data,
  ImportKind,
  Kind0,
  Log,
  type Metadata,
  MetadataKind,
  MetadataResolve,
  Msg,
  RANGE_NONE,
  type Source,
  babyStringIn,
  rangeData,
} from "../ast/index.ts";
import type { Loader as LoaderLoader } from "../ast/loader.ts";
import { Target } from "../ast/target.ts";
import { encodeAppend, encodeLen } from "../base64/index.ts";
import { CodeGenerationFromStrings, codeGenerationFromStringsByFlags } from "../bun-core/code-generation.ts";
import {
  BUN_FEATURE_FLAG_DISABLE_ASYNC_TRANSPILER,
  BUN_FEATURE_FLAG_DISABLE_ISOLATION_SOURCE_CACHE,
  NODE_CHANNEL_FD,
  NODE_CHANNEL_SERIALIZATION_MODE,
} from "../bun-core/env-var.ts";
import { ThrownErrorError } from "../bun-core/error.ts";
import type { ExternalShared } from "../bun-core/external-shared.ts";
import { ThrownParseIntError, parseInt, quote } from "../bun-core/fmt.ts";
import { JsError, ThrownJsError, handleOom } from "../bun-core/global.ts";
import { isAllAscii } from "../bun-core/index.ts";
import { Destination, disableBufferingScope, enableAnsiColorsStdout, printTintedTo, resetTerminalAll } from "../bun-core/output.ts";
import { hasPrefixComptime, indexOfCharUsize } from "../bun-core/string/immutable.ts";
import {
  CoreString,
  STRING_ALLOCATION_LIMIT,
  STRING_VIEW_EMPTY,
  StringImpl,
  newStringView,
  stringViewFromBytes,
  utf8BytesSlice,
} from "../bun-core/string/index.ts";
import { MutableString } from "../bun-core/string/mutable-string.ts";
import {
  MAX_PATH_BYTES,
  type Ordinal,
  type Write,
  argv as bunCoreUtilArgv,
  argvIter,
  argvLen,
  isBootstrapFlag,
  newMutex,
  zStrFromSliceWithNul,
} from "../bun-core/util.ts";
import { ServerEntryPoint } from "../bundler/entry-points.ts";
import { Linker } from "../bundler/linker.ts";
import {
  BundleOptions as BundlerOptionsBundleOptions,
  CompileTargetBuiltinsKind,
  ESMConditions,
  Env,
  ResolveFileExtensions,
  ResolveFileExtensionsGroup,
  TransformResult,
} from "../bundler/options.ts";
import type { OutputFile } from "../bundler/output-file.ts";
import {
  BunApplyStackTraceLimitOption,
  BunEvictUnfinishedModules,
  BunPreExecutionBootstrap,
  JSMockDidBeginTestFile,
} from "../codegen/cpp.ts";
import {
  ArrayHashMap,
  ArrayHashMapRefPtrProcessUnitByAddress,
  AutoContext,
  BoxedSliceContext,
  StringArrayHashMap,
  StringContext,
  StringHashMap,
  StringSet,
  arrayHashMapI32StrongStrongAutoContextDefault_Default,
  stringArrayHashMapCustomLoaderStringContextDefault_Default,
} from "../collections/array-hash-map.ts";
import {
  type IdentityContext,
  OfIdentityContextU32,
  OfIdentityContextU64,
  identityContextCtxEql_U32,
} from "../collections/identity-context.ts";
import { LinearFifo } from "../collections/index.ts";
import {
  type AutoHashContext,
  HashMap as ZigHashMapHashMap,
  type MapEntry,
  MapEntryKind,
  OfAutoHashContext22,
  OfAutoHashContext25,
  OfAutoHashContext27,
  autoHashContextCtxEql_U8s,
  autoHashContextCtxEql_VecU8,
  autoHashContextCtxHash_VecU8,
  zigHashMapHashMapU32ExternalSharedWTFStringImplStructIdentityContextU32Default_Default,
} from "../collections/zig-hash-map.ts";
import {
  i32TryFromTryFrom,
  i32TryFromWide,
  optionBoxU8sDefault,
  usizeTryFromTryFrom,
  usizeTryFromWide,
  vecBoxFnDefault,
  vecBoxU8sDefault,
} from "../common/answers.ts";
import { OfBytes2, OfBytes3, OfMaybeVoids } from "../common/manuals.ts";
import { ThrownStopped, ThrownStringTooLong, ThrownSystemTimeError } from "../common/records.ts";
import { ownDrop } from "../common/traits.ts";
import type { Loader as DotenvEnvLoaderLoader } from "../dotenv/env-loader.ts";
import { SystemErrno } from "../errno/linux-errno.ts";
import { DeferredTaskQueue } from "../event-loop/deferred-task-queue.ts";
import { xxHash32Hash } from "../hash/xxhash.ts";
import type { Builder, SSLConfig } from "../http/ssl-config.ts";
import type { PackageManagerAsAutoInstaller } from "../install/auto-installer.ts";
import type { PackageManager } from "../install/package-manager/process-dependency-list.ts";
import { Define, type DefineData, type DotDefine, NAMESPACE_WITH_COLON, isMacroPath } from "../js-parser/index.ts";
import { AllowUnresolvedKind } from "../js-parser/parser.ts";
import { ErrorKind as JsPrinterErrorErrorKind, ThrownJsPrinterErrorError } from "../js-printer/error.ts";
import { type ModuleInfo, OnSourceMapChunk } from "../js-printer/index.ts";
import {
  Bun__AOT__allowsCodeFromDisk,
  canLoadUnusedLibraryModules,
  entryModuleKey,
  findEntryPointBySourcePath,
  moduleKey,
  runsInPlace,
} from "./compiled-program.ts";
import { Colon, type ErrorDisplayLevel, errorDisplayLevelFormatter } from "./console-object.ts";
import { type Debugger as Debugger_Debugger, Mode } from "./debugger.ts";
import {
  ErrorKind as JscErrorErrorKind,
  type JscErrorError,
  ThrownJscErrorError,
  errorFromBundlerErrorError,
  errorFromErrorError,
  errorFromResolverErrorError,
  errorName,
  viaError,
} from "./error.ts";
import {
  type EventLoopEnterGuard,
  type EventLoopEnterNoCheckpointGuard,
  ThrownTopLevelWaitError,
  TopLevelWaitError,
  eventLoopEnterScope,
  eventLoopEnterScopeWithoutCheckpoint,
  topLevelWaitErrorFmt,
} from "./event-loop.ts";
import { fromJsHostCallGeneric_UnitFn } from "./host-fn.ts";
import { type JsException, logToJs, viaJsError } from "./index.ts";
import {
  jsGlobalObjectCreateErrorInstance,
  jsGlobalObjectDeleteModuleRegistryEntry,
  jsGlobalObjectHasException,
  jsGlobalObjectHasOnLoad,
  jsGlobalObjectHasPlugins,
  jsGlobalObjectReload,
  jsGlobalObjectTakeException,
} from "./jsglobal-object.ts";
import { jsModuleLoaderResolveAndLoadAndEvaluateModule } from "./jsmodule-loader.ts";
import {
  Status,
  jsPromiseRejectedPromise,
  jsPromiseRejectedPromiseWithCaughtException,
  jsPromiseResolvedPromise,
  jsPromiseResult,
  jsPromiseSetHandled,
  jsPromiseStatus,
  jsPromiseToJs,
} from "./jspromise.ts";
import { ModuleLoader, aliasCfg, exposedInternalTag, onLoadNamespaceAndPath } from "./module-loader.ts";
import type { CustomLoader } from "./node-module-module.ts";
import { didNotRestart, emitWatchKillSignalBeforeReload } from "./posix-signal-handle.ts";
import { ProcessAutoKiller } from "./process-auto-killer.ts";
import type { ProxyEnvSnapshot, RareData, StdioStore } from "./rare-data.ts";
import { ResolveMessage } from "./resolve-message.ts";
import { type PrintedAst, ResolvedSource } from "./resolved-source.ts";
import type { RuntimeTranspilerCache } from "./runtime-transpiler-cache.ts";
import { RuntimeTranspilerStore } from "./runtime-transpiler-store.ts";
import { SavedSourceMap, type SavedSourceMapValue } from "./saved-source-map.ts";
import { Optional, type Strong } from "./strong.ts";
import { Store } from "./webcore-types.ts";
import { LineColumn } from "./zig-stack-frame.ts";
import type { WTFStringImplStruct } from "../model/alloc.ts";
import { CowKind, cowDeref_U8s } from "../model/alloc/borrow.ts";
import { VecDeque } from "../model/alloc/collections/vec-deque.ts";
import { flush } from "../model/core/output.ts";
import { EncodedSlice, cloneLatin1, cloneUtf8, maxLength } from "../model/core/string.ts";
import { newOnce, reloadProcess } from "../model/core/util.ts";
import { HashMap as MapHashMap } from "../model/hashbrown/map.ts";
import { create as jscBuildMessageCreate } from "../model/jsc/build-message.ts";
import { isCompiledModule, refusesCodeAt, useImage } from "../model/jsc/compiled-program.ts";
import { bunVm, createAggregateError } from "../model/jsc/js-global-object.ts";
import { JSVALUE_UNDEFINED, JSValue, ThrownJSValue } from "../model/jsc/js-value.ts";
import { persistNow } from "../model/jsc/node-compile-cache.ts";
import { create as jscResolveMessageCreate } from "../model/jsc/resolve-message.ts";
import { type ScriptExecutionContext, scriptExecutionContextRoot } from "../model/jsc/script-execution-context.ts";
import type { ZigException } from "../model/jsc/zig-exception.ts";
import type { ZigStackTrace } from "../model/jsc/zig-stack-trace.ts";
import { dirWithTrailingSlash } from "../model/paths/fs.ts";
import { resolveAndAutoInstall } from "../model/resolver/resolver.ts";
import {
  Bun__Process__resetArgv,
  EventLoop,
  Process__dispatchOnBeforeExit,
  virtualMachineAutoTick,
  virtualMachineAutoTickActive,
  virtualMachineEndPreloads,
  virtualMachineEnsureDebugger,
  virtualMachineGarbageCollect,
  virtualMachineIsEventLoopAlive,
  virtualMachineLoadMain,
  virtualMachineLoadMainAfterPreloads,
  virtualMachineRunErrorHandler,
} from "../model/runtime/test-runner.ts";
import { UNIX_EPOCH } from "../model/std/time.ts";
import { Loop } from "../model/uws-sys/loop-.ts";
import { CompileTarget } from "../options-types/compile-target.ts";
import { type Debugger as OptionsTypesContextDebugger, HotReload, debuggerDefault } from "../options-types/context.ts";
import { GlobalCache } from "../options-types/global-cache.ts";
import { isBunStandaloneFilePath } from "../options-types/index.ts";
import { ImportSource, MemberListKind, Pragma } from "../options-types/jsx.ts";
import { TARGET_Bun, TransformOptions } from "../options-types/schema.ts";
import { PathName, basename, dirnameOrRoot, isAbsolute } from "../paths/index.ts";
import { GenericPath } from "../paths/path.ts";
import { pathBufferPoolGet } from "../paths/path-buffer-pool.ts";
import { type RefPtr, jsCellDefault, jsCellDefault2, newJsCell, newJsCell3 } from "../ptr/index.ts";
import { dropArrayHashMapRefPtrProcessUnitByAddress } from "../ptr/members.ts";
import { Alias, setExposeInternalsEnabled } from "../resolve-builtins/hardcoded-module.ts";
import { CacheSet, FileSystem, dirnameStoreAppend } from "../resolver/index.ts";
import { IMPORT_PATH } from "../resolver/node-fallbacks.ts";
import {
  BundleOptions as ResolverOptionsBundleOptions,
  Conditions,
  ExtensionOrder,
  ExtensionOrderGroup,
  ExternalModules,
  type WildcardPattern,
} from "../resolver/options.ts";
import { Resolver, pathOfSpecifier } from "../resolver/resolver.ts";
import { type Result, ResultUnionKind } from "../resolver/result.ts";
import { directoriesOfImporter, rootOnDisk } from "../resolver/standalone-module-graph.ts";
import { JsonCache } from "../resolver/tsconfig-json.ts";
import type { Chunk } from "../sourcemap/chunk.ts";
import { ThrownSourcemapErrorError } from "../sourcemap/error.ts";
import type { SourceContentHandling } from "../sourcemap/index.ts";
import { Lookup } from "../sourcemap/mapping.ts";
import type { Process } from "../spawn/process.ts";
import type { StandaloneModuleGraph } from "../standalone-graph/compiled-program.ts";
import { StandaloneModuleGraphStandaloneModuleGraphAsStandaloneModuleGraph } from "../standalone-graph/standalone-module-graph.ts";
import { ThrownSysErrorError } from "../sys/error.ts";
import { chdir, getcwdZ } from "../sys/index.ts";
import { GuardedBy } from "../threading/guarded.ts";
import { RwLockOptionZigHashMapHashMapVecU8U8sAutoHashContext } from "../threading/index.ts";
import { Mutex } from "../threading/mutex.ts";
import { runRemovableBody2 } from "../trim/removable-features/index.ts";
import { OwnedURL, URL } from "../url/index.ts";
import { type OwnedWatcher, WatcherImplWatcher } from "../watcher/watcher.ts";

const IT_ISN_T: Bytes = letters(
  'it isn\'t in this executable, and a relative path is only looked up there. To embed a file, import it by a constant path or pass it to bun compile as another entry point. For a data file you can also write its folder or its extension in the path, as in "./data/" + name or name + ".json". An absolute path loads a data file from disk.',
);

export class RuntimeSourceMapHandlerAsOnSourceMapChunk extends OnSourceMapChunk {
  constructor(readonly it: Gc<Ref<RuntimeSourceMapHandler>>) {
    super();
  }

  onSourceMapChunk(
    a: Pinned<Chunk>,
    b: Pinned<Source>,
    c: Pinned<MutableString>,
    d: Pinned<ModuleInfo> | null,
  ): true | ThrownJsPrinterErrorError {
    return this.it.value.onSourceMapChunk(a, b, c, d);
  }
}

export class ToIsHandlingUncaughtExceptionOfVirtualMachine extends Ptr<boolean> {
  constructor(private readonly it: VirtualMachine) {
    super();
  }

  get(): boolean {
    return this.it.isHandlingUncaughtException;
  }

  set(x: boolean): void {
    this.it.isHandlingUncaughtException = x;
  }
}

function dropJsCellArrayHashMapRefPtrProcessUnitByAddress(arrayHashMap: Pinned<ArrayHashMapRefPtrProcessUnitByAddress>): void {
  dropArrayHashMapRefPtrProcessUnitByAddress(arrayHashMap);
}

function dropJsCellOptionOwnedWatcher(ownedWatcher: Pinned<OwnedWatcher> | null): void {
  if (ownedWatcher !== null) {
    if (ownedWatcher !== null) ownedWatcher.drop();
  }
}

function dropProcessAutoKiller(processAutoKiller: Pinned<ProcessAutoKiller>): void {
  dropJsCellArrayHashMapRefPtrProcessUnitByAddress(processAutoKiller.processes);
}

function dropRareData(rareData: Pinned<RareData>): void {
  for (const item of rareData.stdio) if (item !== null) dropStdioStore(item);
}

function dropStdioStore(stdioStore: StdioStore): void {
  stdioStore.store.drop(Store);
}

const has_bun_garbage_collector_flag_enabled: Lasting<boolean[]> = only<boolean>(false);
export const isBunTest: Lasting<boolean[]> = only<boolean>(false);
const SYNTHETIC_ALLOCATION_LIMIT: Lasting<usize[]> = only<usize>(0xffffffff);
const OUT: Bytes = kept(letters("/[eval]\u0000"));
const RESOLVE_OUT_1: Bytes = kept(letters("/[stdin]\u0000"));
const Z: Bytes = zStrFromSliceWithNul(OUT);
const RESOLVE_Z_1: Bytes = zStrFromSliceWithNul(RESOLVE_OUT_1);

/**
 * Downstream-compat alias: lib.rs previously exposed `virtualMachine::InitOptions`.
 * Carries the cross-tier subset of `Options` that `init` and
 * `RuntimeHooks.initRuntimeState` need. `transformOptions`/`debugger`
 * live in `bun_options_types` (already a dep of `bun_jsc`), so they thread
 * through here instead of being dropped at the CLI call-site.
 */
export class InitOptions implements Value {
  constructor(
    /** The CLI's `api.TransformOptions`, for `Transpiler.init`. */
    readonly transformOptions: Inline<Pinned<TransformOptions>>,
    /** Consumed by `RuntimeHooks.initRuntimeState` → `configureDebugger`. */
    readonly debugger_: OptionsTypesContextDebugger,
    /** Used instead of `instance()`. Outlives the VM. */
    readonly envLoader: Pinned<DotenvEnvLoaderLoader> | null,
    readonly graph: Pinned<StandaloneModuleGraph> | null,
    /** `--install=...`; the resolver needs it before `configureLinker()` caches package.json. */
    readonly globalCache: GlobalCache,
    readonly smol: boolean,
    readonly evalMode: boolean,
    readonly isMainThread: boolean,
    /** The arguments of the program. */
    readonly argv: Lasting<Bytes[]>,
    /**
     * Forwarded to `Zig__GlobalObject__create` so the C++ ZigGlobalObject is
     * created with its `WebCore::Worker*` already wired. `null` for the
     * main-thread / bake paths.
     */
    readonly workerPtr: unknown,
    /**
     * Debugger script-execution-context id. Main thread = 1, workers receive
     * `WebWorker::execution_context_id`; `null` lets `init` derive it from
     * `isMainThread` (matches the previous behaviour for non-worker init).
     */
    readonly contextId: i32 | null,
    /**
     * Forwarded as `miniMode` to `Zig__GlobalObject__create`. For the
     * main-thread path this is `smol`; for workers it is `WebWorker::mini`.
     */
    readonly miniMode: boolean,
  ) {}
}

/** What the VM runs as the program. */
export const enum MainEntryPoint {
  /** The user's file, through the `bun:main` wrapper. */
  File,
  Compiled,
  /** A file that is not compiled into an executable that runs only what is. The loader gets its path and answers for it. */
  OutsideExecutable,
  /** `bun ./index.html`: `src/js/internal/html.ts` serves the pages. */
  Html,
  /**
   * `bun bake`: `src/js/internal/bake.ts` serves the app in the working directory. There is no
   * entry module, so `main` is `null`.
   */
  Bake,
}

export class VirtualMachine {
  constructor(
    public global: true | null,
    public transpiler: Transpiler,
    /** `null` when hot reload is disabled. */
    public bunWatcher: Pinned<OwnedWatcher> | null,
    public log: Log | null,
    /**
     * Path of the entry module: the user's module that runs first. `null` when there is none, as
     * for `bun bake`, where the program is a built-in module (`mainEntryPoint`). BACKREF —
     * borrows process-argv, the resolver's
     * process-lifetime `dirnameStore`/`filenameStore`, the standalone module
     * graph, or (for workers) the owning `WebWorker.unresolved_specifier`; in
     * every case the storage outlives this VM but is not Rust-`'static`.
     * `RawSlice` carries the BACKREF outlives-holder invariant — read via
     * `main()`.
     */
    public main: Bytes | null,
    public mainEntryPoint: MainEntryPoint,
    public didLookForServer: boolean,
    public mainResolvedPath: CoreString,
    public mainHash: u32,
    /** Set if code overrides Bun.main to a custom value. */
    readonly overriddenMain: Inline<Pinned<Optional>>,
    /**
     * `bun bake`: the plugins of `bake.config.ts`, a JS array. The dev server loads them after the
     * `[serve.static] plugins` of bunfig.toml.
     */
    readonly bakeConfigPlugins: Inline<Pinned<Optional>>,
    /** The names of `bakeConfigPlugins`. */
    public bakeConfigPluginNames: Lasting<Bytes[]>,
    /**
     * `bun bake`: the next `Bun.serve()` (its own) adds the routers of a framework: the one in
     * `bakeFramework`, or the default React framework. That call clears it.
     */
    public bakePages: boolean,
    /**
     * `bun bake`: the `framework` object of a plugin in `bake.config.ts`, as for the `app` option of
     * `Bun.serve()`. Empty for the default React framework.
     */
    readonly bakeFramework: Inline<Pinned<Optional>>,
    /** Synthetic `bun:main` wrapper source. */
    readonly entryPoint: Inline<Pinned<ServerEntryPoint>>,
    readonly origin: Inline<Pinned<URL>>,
    /**
     * Opaque per-VM `bun_runtime` state (boxed `timer::All` +
     * `Body.Value.HiveAllocator` + …). Set by
     * `RuntimeHooks.initRuntimeState` in `init`; reclaimed by
     * `RuntimeHooks.deinit_runtime_state` on drop. Null when no high
     * tier is installed (e.g. `bun_jsc` unit tests).
     *
     * Note: the per-VM timer state and body-value pool live inside this box —
     * both types are owned by `bun_runtime` (forward dep). Access goes through
     * `RuntimeHooks.timer_insert` / `RuntimeHooks.body_value_hive_ref`.
     */
    public runtimeState: unknown,
    readonly preload: Inline<Pinned<Vec<Bytes>>>,
    public standaloneModuleGraph: Pinned<StandaloneModuleGraph> | null,
    public findsEntryPointsByPath: boolean,
    public smol: boolean,
    public dnsResultOrder: u8,
    /** `--hot` / `--watch` mode this VM runs under. */
    public hotReload: HotReload,
    public jscVm: true | null,
    /** hide bun:wrap from stack traces */
    public hideBunStackframes: boolean,
    public isShuttingDown: boolean,
    public isMainThread: boolean,
    readonly exitHandler: Inline<Pinned<ExitHandler>>,
    public defaultTlsRejectUnauthorized: boolean | null,
    readonly sourceMappings: Inline<Pinned<SavedSourceMap>>,
    public hasLoaded: boolean,
    readonly macros: Inline<Pinned<ArrayHashMap<i32, Pinned<Strong>>>>,
    readonly autoKiller: Inline<Pinned<ProcessAutoKiller>>,
    public hasAnyMacroRemappings: boolean,
    public isFromDevserver: boolean,
    /** Used by bun:test to set global hooks for beforeAll, beforeEach, etc. */
    public isInPreload: boolean,
    /** `Watcher.getHash()` of the preload script currently loading. */
    public preloadHash: u32,
    /** True if `loadPreloads` kept the preload list for a reload that was deferred while it ran. */
    public preloadsKeptForReload: boolean,
    readonly transpilerStore: Inline<Pinned<RuntimeTranspilerStore>>,
    public argv: Lasting<Bytes[]>,
    public eventLoop: EventLoop,
    /** See `refCountedString`. By hash. */
    readonly refStrings: Inline<
      Pinned<ZigHashMapHashMap<u32, ExternalShared<Pinned<WTFStringImplStruct>>, IdentityContext<u32>, typeof OfIdentityContextU32>>
    >,
    public rareData: Pinned<RareData> | null,
    readonly pendingInternalPromise: Inline<Pinned<Optional>>,
    public pendingInternalPromiseReportedAt: u32,
    public hotReloadDeferred: boolean,
    public onUnhandledRejection: (a: VirtualMachine, b: JSValue) => void,
    public onUnhandledRejectionCtx: unknown | null,
    public onUnhandledRejectionExceptionList: Pinned<Vec<JsException>> | null,
    public unhandledErrorCounter: usize,
    /**
     * `bun test`: what is running is a test or a hook of Vitest's. There, an error that a `process` listener takes is
     * not the runner's, and arrays of different lengths are never equal.
     */
    public isRunningVitestEntry: boolean,
    /**
     * When set, `print_error_instance_body` calls this with the remapped
     * `ZigException` (same lifecycle as the GitHub Actions annotation hook),
     * so observers can read name/message/stack without re-running the
     * formatter. Installed by `bun test --reporter=junit`.
     */
    public onPrintErrorZigException: ((a: Pinned<ZigException>) => void) | null,
    public isHandlingUncaughtException: boolean,
    public exitOnUncaughtException: boolean,
    /** An earlier `--hot` run ended with an unhandled error. Its `beforeExit` listeners are still registered. */
    public hotRunFailed: boolean,
    /** The watcher's loop turned after an unhandled error, so that error did not stop the timers. */
    public timersRanAfterError: boolean,
    public aggressiveGarbageCollection: GCLevel,
    readonly moduleLoader: Inline<Pinned<ModuleLoader>>,
    /** Kept between calls of `Bun.TOML.parse` and its siblings. */
    public textFormatArena: true | null,
    /**
     * The `WebWorker` whose thread this VM runs on (`null` on the main thread).
     * The thread holds a ref on it for its whole life.
     */
    public worker: unknown | null,
    public pendingIpc: PendingIpc | null,
    public hotReloadCounter: u32,
    public debugger_: Pinned<Debugger_Debugger> | null,
    /** Set when a `bun test` test or hook finishes. The next microtask drain with no JS on the stack runs the next one. */
    public hasPendingTestStep: boolean,
    /** A set of extensions that exist in the require.extensions map. */
    readonly commonjsCustomExtensions: Inline<Pinned<StringArrayHashMap<CustomLoader>>>,
    public hasMutatedBuiltInExtensions: u32,
    /**
     * Owns what script running in this VM's global opens. `bun test --isolate`
     * stops it at every file swap.
     */
    public rootContext: ScriptExecutionContext,
    public isInOnResolve: boolean,
    public testIsolationEnabled: boolean,
    /**
     * Counts `bun test --isolate` file swaps. The realm's context keeps its identifier across
     * them, so a timer or pool job of the realm's remembers the count it was made under: one
     * made under an earlier count is the finished file's, and is dropped.
     */
    public testIsolationGeneration: u32,
    readonly testIsolationState: Inline<Pinned<TestIsolationState>>,
  ) {}

  become(other: VirtualMachine): void {
    this.global = other.global;
    this.transpiler.become(other.transpiler);
    this.bunWatcher = other.bunWatcher;
    this.log = other.log;
    this.main = other.main;
    this.mainEntryPoint = other.mainEntryPoint;
    this.didLookForServer = other.didLookForServer;
    this.mainResolvedPath.become(other.mainResolvedPath);
    this.mainHash = other.mainHash;
    this.overriddenMain.become(other.overriddenMain);
    this.bakeConfigPlugins.become(other.bakeConfigPlugins);
    this.bakeConfigPluginNames = other.bakeConfigPluginNames;
    this.bakePages = other.bakePages;
    this.bakeFramework.become(other.bakeFramework);
    this.entryPoint.become(other.entryPoint);
    this.origin.become(other.origin);
    this.runtimeState = other.runtimeState;
    this.preload.become(other.preload);
    this.standaloneModuleGraph = other.standaloneModuleGraph;
    this.findsEntryPointsByPath = other.findsEntryPointsByPath;
    this.smol = other.smol;
    this.dnsResultOrder = other.dnsResultOrder;
    this.hotReload = other.hotReload;
    this.jscVm = other.jscVm;
    this.hideBunStackframes = other.hideBunStackframes;
    this.isShuttingDown = other.isShuttingDown;
    this.isMainThread = other.isMainThread;
    this.exitHandler.become(other.exitHandler);
    this.defaultTlsRejectUnauthorized = other.defaultTlsRejectUnauthorized;
    this.sourceMappings.become(other.sourceMappings);
    this.hasLoaded = other.hasLoaded;
    this.macros.become(other.macros);
    this.autoKiller.become(other.autoKiller);
    this.hasAnyMacroRemappings = other.hasAnyMacroRemappings;
    this.isFromDevserver = other.isFromDevserver;
    this.isInPreload = other.isInPreload;
    this.preloadHash = other.preloadHash;
    this.preloadsKeptForReload = other.preloadsKeptForReload;
    this.transpilerStore.become(other.transpilerStore);
    this.argv = other.argv;
    this.eventLoop.become(other.eventLoop);
    this.refStrings.become(other.refStrings);
    this.rareData = other.rareData;
    this.pendingInternalPromise.become(other.pendingInternalPromise);
    this.pendingInternalPromiseReportedAt = other.pendingInternalPromiseReportedAt;
    this.hotReloadDeferred = other.hotReloadDeferred;
    this.onUnhandledRejection = other.onUnhandledRejection;
    this.onUnhandledRejectionCtx = other.onUnhandledRejectionCtx;
    this.onUnhandledRejectionExceptionList = other.onUnhandledRejectionExceptionList;
    this.unhandledErrorCounter = other.unhandledErrorCounter;
    this.isRunningVitestEntry = other.isRunningVitestEntry;
    this.onPrintErrorZigException = other.onPrintErrorZigException;
    this.isHandlingUncaughtException = other.isHandlingUncaughtException;
    this.exitOnUncaughtException = other.exitOnUncaughtException;
    this.hotRunFailed = other.hotRunFailed;
    this.timersRanAfterError = other.timersRanAfterError;
    this.aggressiveGarbageCollection = other.aggressiveGarbageCollection;
    this.moduleLoader.become(other.moduleLoader);
    this.textFormatArena = other.textFormatArena;
    this.worker = other.worker;
    this.pendingIpc = other.pendingIpc;
    this.hotReloadCounter = other.hotReloadCounter;
    this.debugger_ = other.debugger_;
    this.hasPendingTestStep = other.hasPendingTestStep;
    this.commonjsCustomExtensions.become(other.commonjsCustomExtensions);
    this.hasMutatedBuiltInExtensions = other.hasMutatedBuiltInExtensions;
    this.rootContext = other.rootContext;
    this.isInOnResolve = other.isInOnResolve;
    this.testIsolationEnabled = other.testIsolationEnabled;
    this.testIsolationGeneration = other.testIsolationGeneration;
    this.testIsolationState.become(other.testIsolationState);
  }

  dropSelf(): void {
    dropJsCellOptionOwnedWatcher(this.bunWatcher);
    dropProcessAutoKiller(this.autoKiller);
    const rareData = this.rareData;
    if (rareData !== null) dropRareData(rareData);
  }

  /** `eventLoop` type-erased, for the handles of the crates that cannot name it. */
  eventLoopPtr(): unknown {
    return this.eventLoop;
  }

  /** `eventLoop().enter()` now, `.exit()` on drop. */
  enterEventLoopScope(): Pinned<EventLoopEnterGuard> {
    return eventLoopEnterScope(this.eventLoop);
  }

  /**
   * `eventLoop().enter()` now, `.exitWithoutCheckpoint()` on drop, for a
   * dispatcher that drains microtasks itself: see
   * `EventLoop.enter_scope_without_checkpoint`.
   */
  enterEventLoopScopeWithoutCheckpoint(): Pinned<EventLoopEnterNoCheckpointGuard> {
    return eventLoopEnterScopeWithoutCheckpoint(this.eventLoop);
  }

  /** `vm.transpiler.env`, which lasts at least as long as the VM. */
  envLoader(): Pinned<DotenvEnvLoaderLoader> {
    return this.transpiler.env!;
  }

  /** The process-lifetime resolver `FileSystem` singleton. */
  fs(): Pinned<FileSystem> {
    return FileSystem.get();
  }

  /** The process cwd string. */
  topLevelDir(): Bytes {
    return this.fs().topLevelDir();
  }

  /** The log that `init` was lent. */
  logRef(): Log | null {
    "use inline";
    // Reborrow `&mut Log` → `&Log`; the single `unsafe` deref lives in
    // `logMut()` (set-once `Option<NonNull>` accessor pattern).
    return this.logMut();
  }

  /** Safe `&mut bun_ast::Log` accessor. See `logRef`. */
  logMut(): Log | null {
    "use inline";
    const log = this.log;
    if (log !== null) return log;
    return null;
  }

  /** For `printWithSourceMap`. */
  sourceMapHandler(cache: Pinned<RuntimeTranspilerCache>): RuntimeSourceMapHandler {
    return new RuntimeSourceMapHandler(this.sourceMappings, this.debugger_, cache);
  }

  getIsMainThread(): boolean {
    return this.worker === null;
  }

  wakeup(): void {
    this.eventLoop.wakeup();
  }

  unhandledRejectionScope(): UnhandledRejectionScope {
    return new UnhandledRejectionScope(this.onUnhandledRejectionCtx, this.onUnhandledRejection, this.unhandledErrorCounter);
  }

  /**
   * `Bun.gc(force)` and `gc()`. Whoever asks for a synchronous collection reads the footprint next: what the collection
   * freed goes back to the OS now, not whenever the allocator's purge delay has passed.
   */
  garbageCollectFromJs(sync: boolean): usize {
    "use inline";
    const size = virtualMachineGarbageCollect(this, sync);
    return size;
  }

  autoGarbageCollect(): void {
    "use inline";
    if (this.aggressiveGarbageCollection !== GCLevel.None) {
      virtualMachineGarbageCollect(this, (this.aggressiveGarbageCollection as GCLevel) === GCLevel.Aggressive);
    }
  }

  /**
   * RAII form of `autoGarbageCollect`: returns a guard that calls
   * `autoGarbageCollect()` when it goes out of scope.
   */
  autoGcOnDrop(): AutoGcOnDrop {
    return new AutoGcOnDrop();
  }

  enqueueTask(task: () => void): void {
    this.eventLoop.enqueueTask(task);
  }

  tick(): void {
    this.eventLoop.tick();
  }

  drainMicrotasks(): void {
    "use inline";
    failureOf(() => this.eventLoop.drainMicrotasks(), ThrownStopped);
  }

  isWatcherEnabled(): boolean {
    return this.bunWatcher !== null;
  }

  /** Thin setter so callers don't need `.with` plumbing on the thread-local. */
  static setIsMainThreadVm(value: boolean): void {
    "use inline";
    const mine = IS_MAIN_THREAD_VM();
    mine.value = value;
  }

  onBeforeExit(): void {
    // Node only emits 'beforeExit' on a natural drain; a fatal uncaught
    // exception that brought us here is an implicit process.exit(1). Arm
    // the hard-exit flag ourselves since we're skipping the dispatch that
    // would have set it, so a throw from an 'exit' listener still stops
    // subsequent listeners.
    if (this.unhandledErrorCounter > 0 || this.hotRunFailed) {
      this.exitOnUncaughtException = true;
      return;
    }
    ExitHandler.dispatchOnBeforeExit(this);
    let dispatch: boolean = false;
    for (;;) {
      while (virtualMachineIsEventLoopAlive(this)) {
        // A stop requested meanwhile (worker.terminate(), or process.exit()
        // from a listener) ends the drain, as it ends the worker's main
        // loop: what is still in flight is cancelled by teardown, and its
        // completions would no longer be delivered to release the loop.
        this.tick();
        virtualMachineAutoTickActive(this);
        dispatch = true;
      }
      // Same guards as on entry: a fatal throw or a stop requested during
      // the inner drain must not re-dispatch. The main-thread case already
      // hard-exits via `exitOnUncaughtException`; this covers workers.
      if (dispatch && this.unhandledErrorCounter === 0) {
        ExitHandler.dispatchOnBeforeExit(this);
        dispatch = false;
        if (virtualMachineIsEventLoopAlive(this)) continue;
      }
      return;
    }
  }

  /**
   * `VirtualMachine.init(opts)` — allocate + wire the per-thread VM.
   *
   * Note: every step that names a `bun_runtime` / `bun_webcore` type
   * (`Timer.All.init`, `Body.Value.HiveAllocator`, `configureDebugger`) is
   * dispatched through `RuntimeHooks.initRuntimeState` so `bun_jsc` does
   * not name those types directly. `log` outlives what the VM runs.
   */
  static init(log: Log | null, opts: Pinned<InitOptions>): VirtualMachine {
    nanoseconds(true);
    getOriginTimestamp();
    const contextId = opts.contextId ?? (opts.isMainThread ? 1 : 0x7fffffff);
    const graph = opts.graph;
    if (graph !== null) {
      let isSet = false;
      const turn = beginOnce(addressOfElement(STANDALONE_MODULE_GRAPH, 0));
      try {
        if (STANDALONE_MODULE_GRAPH[0] === null) {
          STANDALONE_MODULE_GRAPH[0] = graph as Pinned<StandaloneModuleGraph> | null;
          isSet = true;
        }
      } finally {
        endOnce(turn);
      }
    }
    // Saves a `mi_heap_new`/`mi_heap_destroy` pair.
    makeOnce(MAIN_HEAP, 0, () => true);
    catchUp();
    const args = pinned(opts.transformOptions.moved());
    opts.transformOptions.become(TransformOptions.default());
    const preserveSymlinks = args.preserveSymlinks ?? false;
    args.target = TARGET_Bun;
    const optsEnvLoader = opts.envLoader;
    const envLoader: Pinned<DotenvEnvLoaderLoader> | null | undefined = optsEnvLoader !== null ? optsEnvLoader : undefined;
    let transpiler: Transpiler;
    try {
      try {
        transpiler = Transpiler.init(log, args, envLoader);
      } catch (e) {
        if (!(e instanceof ThrownBundlerErrorError)) throw e;
        throw new ThrownBundlerErrorError(e.error);
      }
    } catch (e) {
      if (!(e instanceof ThrownBundlerErrorError)) throw e;
      throw new ThrownJscErrorError(errorFromBundlerErrorError(e.error));
    }
    const this_ =
      boxed<VirtualMachine | null>(
        new VirtualMachine(
          /* global */ null,
          new Transpiler(
            new BundlerOptionsBundleOptions(
              /* footer */ { kind: CowKind.Borrowed, value: NOTHING },
              /* banner */ { kind: CowKind.Borrowed, value: NOTHING },
              new Define(
                /* identifiers */ new StringHashMap<Pinned<DefineData>, Vec<Pinned<DefineData>>, typeof OfBytes3>(
                  new MapHashMap<Bytes, Pinned<DefineData>, typeof OfBytes3>(
                    Places.new(),
                    /* keys */ new Vec<Bytes>(),
                    /* values */ new Vec<Pinned<DefineData>>(),
                    /* ofK */ OfBytes3,
                  ),
                ),
                /* dots */ new StringHashMap<Pinned<Vec<Pinned<DotDefine>>>, Vec<Pinned<Vec<Pinned<DotDefine>>>>, typeof OfBytes3>(
                  new MapHashMap<Bytes, Pinned<Vec<Pinned<DotDefine>>>, typeof OfBytes3>(
                    Places.new(),
                    /* keys */ new Vec<Bytes>(),
                    /* values */ new Vec<Pinned<Vec<Pinned<DotDefine>>>>(),
                    /* ofK */ OfBytes3,
                  ),
                ),
                /* dotsFilter */ new Array<u64>(64).fill(0n),
                /* dropDebugger */ false,
                /* userHash */ null,
              ),
              /* drop */ [],
              /* bundlerFeatureFlags */ null,
              new StringArrayHashMap<LoaderLoader>(
                new ArrayHashMap<Bytes, LoaderLoader, BoxedSliceContext>(
                  /* keys */ new Vec<Bytes>(),
                  /* values */ new Vec<LoaderLoader>(),
                  /* hashes */ new Vec<u32>(),
                  /* index */ null,
                  /* ctx */ new BoxedSliceContext(new StringContext()),
                ),
                new StringContext(),
              ),
              new Pragma(
                /* factory */ { kind: MemberListKind.Static, value: [] },
                /* fragment */ { kind: MemberListKind.Static, value: [] },
                0,
                new ImportSource({ kind: CowKind.Borrowed, value: NOTHING }, { kind: CowKind.Borrowed, value: NOTHING }),
                /* classicImportSource */ { kind: CowKind.Borrowed, value: NOTHING },
                /* packageName */ { kind: CowKind.Borrowed, value: NOTHING },
                /* development */ false,
                /* parse */ false,
                /* sideEffects */ false,
              ),
              /* emitDecoratorMetadata */ false,
              /* experimentalDecorators */ false,
              /* useDefineForClassFields */ false,
              /* autoImportJsx */ false,
              /* allowRuntime */ false,
              /* trimUnusedImports */ null,
              /* markBuiltinsAsExternal */ false,
              /* serverComponents */ false,
              /* hotModuleReloading */ false,
              /* reactFastRefresh */ false,
              0,
              /* reactCompilerParseTestPragmas */ false,
              /* reactCompilerFilter */ null,
              /* inject */ null,
              /* origin */ new OwnedURL(NOTHING),
              /* outputDir */ NOTHING,
              /* rootDir */ NOTHING,
              /* preserveSymlinks */ false,
              /* preserveExtensions */ false,
              /* production */ false,
              0,
              /* tsconfigOverride */ null,
              0,
              /* mainFields */ [],
              /* log */ null,
              new ExternalModules(
                new Vec<WildcardPattern>(),
                new StringSet(
                  new StringArrayHashMap<true>(
                    new ArrayHashMap<Bytes, true, BoxedSliceContext>(
                      /* keys */ new Vec<Bytes>(),
                      /* values */ new Vec<true>(),
                      /* hashes */ new Vec<u32>(),
                      /* index */ null,
                      /* ctx */ new BoxedSliceContext(new StringContext()),
                    ),
                    new StringContext(),
                  ),
                ),
                new StringSet(
                  new StringArrayHashMap<true>(
                    new ArrayHashMap<Bytes, true, BoxedSliceContext>(
                      /* keys */ new Vec<Bytes>(),
                      /* values */ new Vec<true>(),
                      /* hashes */ new Vec<u32>(),
                      /* index */ null,
                      /* ctx */ new BoxedSliceContext(new StringContext()),
                    ),
                    new StringContext(),
                  ),
                ),
              ),
              { kind: AllowUnresolvedKind.All },
              /* entryPoints */ [],
              /* entryNaming */ NOTHING,
              /* assetNaming */ NOTHING,
              /* chunkNaming */ NOTHING,
              /* publicPath */ NOTHING,
              /* extensionOrder */ new ResolveFileExtensions(
                new ResolveFileExtensionsGroup([], []),
                new ResolveFileExtensionsGroup([], []),
              ),
              /* mainFieldExtensionOrder */ [],
              /* extraCjsExtensions */ [],
              /* outExtensions */ new StringHashMap<Bytes, Vec<Bytes>, typeof OfBytes2>(
                new MapHashMap<Bytes, Bytes, typeof OfBytes2>(
                  Places.new(),
                  /* keys */ new Vec<Bytes>(),
                  /* values */ new Vec<Bytes>(),
                  /* ofK */ OfBytes2,
                ),
              ),
              0,
              /* definesLoaded */ false,
              new Env(0, /* prefix */ NOTHING, /* files */ [], /* disableDefaultEnvFiles */ false),
              new TransformOptions(
                /* jsx */ null,
                /* tsconfigOverride */ null,
                /* origin */ null,
                /* absoluteWorkingDir */ null,
                /* define */ null,
                /* drop */ new Vec<Bytes>(),
                /* featureFlags */ new Vec<Bytes>(),
                /* preserveSymlinks */ null,
                /* entryPoints */ new Vec<Bytes>(),
                /* outputDir */ null,
                /* external */ new Vec<Bytes>(),
                /* loaders */ null,
                /* mainFields */ new Vec<Bytes>(),
                /* target */ null,
                /* envFiles */ new Vec<Bytes>(),
                /* disableDefaultEnvFiles */ false,
                /* extensionOrder */ new Vec<Bytes>(),
                /* port */ null,
                /* logLevel */ null,
                /* sourceMap */ null,
                /* conditions */ new Vec<Bytes>(),
                /* packages */ null,
                /* ignoreDceAnnotations */ false,
                /* servePlugins */ null,
                /* serveMinifySyntax */ null,
                /* serveMinifyWhitespace */ null,
                /* serveMinifyIdentifiers */ null,
                /* serveEnvBehavior */ 0,
                /* serveEnvPrefix */ null,
                /* serveSplitting */ false,
                /* servePublicPath */ null,
                /* serveHmr */ null,
                /* serveDefine */ null,
                /* serveSourcemap */ null,
                /* allowAddons */ null,
                /* allowFfiCc */ null,
                /* bunfigPath */ NOTHING,
              ),
              /* polyfillNodeGlobals */ false,
              /* transformOnly */ false,
              /* loadTsconfigJson */ false,
              /* loadPackageJson */ false,
              /* rewriteJestForTests */ false,
              /* vitestGlobals */ false,
              /* testFileImportsVitest */ false,
              /* ownTestGlobals */ 0,
              /* macroRemap */ new StringArrayHashMap<Pinned<StringArrayHashMap<Bytes>>>(
                new ArrayHashMap<Bytes, Pinned<StringArrayHashMap<Bytes>>, BoxedSliceContext>(
                  /* keys */ new Vec<Bytes>(),
                  /* values */ new Vec<Pinned<StringArrayHashMap<Bytes>>>(),
                  /* hashes */ new Vec<u32>(),
                  /* index */ null,
                  /* ctx */ new BoxedSliceContext(new StringContext()),
                ),
                new StringContext(),
              ),
              /* noMacros */ false,
              new ESMConditions(
                /* default_ */ new StringArrayHashMap<true>(
                  new ArrayHashMap<Bytes, true, BoxedSliceContext>(
                    /* keys */ new Vec<Bytes>(),
                    /* values */ new Vec<true>(),
                    /* hashes */ new Vec<u32>(),
                    /* index */ null,
                    /* ctx */ new BoxedSliceContext(new StringContext()),
                  ),
                  new StringContext(),
                ),
                /* import_ */ new StringArrayHashMap<true>(
                  new ArrayHashMap<Bytes, true, BoxedSliceContext>(
                    /* keys */ new Vec<Bytes>(),
                    /* values */ new Vec<true>(),
                    /* hashes */ new Vec<u32>(),
                    /* index */ null,
                    /* ctx */ new BoxedSliceContext(new StringContext()),
                  ),
                  new StringContext(),
                ),
                /* require */ new StringArrayHashMap<true>(
                  new ArrayHashMap<Bytes, true, BoxedSliceContext>(
                    /* keys */ new Vec<Bytes>(),
                    /* values */ new Vec<true>(),
                    /* hashes */ new Vec<u32>(),
                    /* index */ null,
                    /* ctx */ new BoxedSliceContext(new StringContext()),
                  ),
                  new StringContext(),
                ),
                /* style */ new StringArrayHashMap<true>(
                  new ArrayHashMap<Bytes, true, BoxedSliceContext>(
                    /* keys */ new Vec<Bytes>(),
                    /* values */ new Vec<true>(),
                    /* hashes */ new Vec<u32>(),
                    /* index */ null,
                    /* ctx */ new BoxedSliceContext(new StringContext()),
                  ),
                  new StringContext(),
                ),
              ),
              /* treeShaking */ false,
              /* treeShakingOverride */ null,
              /* codeSplitting */ false,
              /* splitRequire */ false,
              0,
              0,
              /* disableTranspilation */ false,
              0,
              /* installPreference */ 0,
              /* install */ null,
              /* inlining */ false,
              /* inlineEntrypointImportMetaMain */ false,
              /* minifyWhitespace */ false,
              /* minifySyntax */ false,
              /* isLibrary */ false,
              /* minifyIdentifiers */ false,
              /* keepNames */ false,
              /* deadCodeElimination */ false,
              /* replMode */ false,
              /* cssChunking */ false,
              /* minChunkSize */ null,
              /* foldChunks */ false,
              /* modulePreload */ false,
              /* typeCheck */ null,
              /* customConditions */ new Vec<Bytes>(),
              /* ignoreDceAnnotations */ false,
              /* emitDceAnnotations */ false,
              /* deprecatedNamespaceObjectSetters */ false,
              /* bytecode */ false,
              /* bytecodeDepth */ 0,
              /* optimizeBytecode */ false,
              /* bytecodeOrder */ new Vec<Bytes>(),
              { kind: CompileTargetBuiltinsKind.Host },
              /* targetOfC */ new CompileTarget(
                /* os */ 0,
                0,
                /* baseline */ false,
                new VersionType<u64>(
                  /* major */ 0n,
                  /* minor */ 0n,
                  /* patch */ 0n,
                  new SemverVersionTag(new ExternalString([0n], 0n), new ExternalString([0n], 0n)),
                ),
                0,
              ),
              /* codeCoverage */ false,
              /* defersRequires */ false,
              /* debugger_ */ false,
              0,
              /* compileEntryPointName */ NOTHING,
              /* metafile */ false,
              /* metafileJsonPath */ NOTHING,
              /* metafileMarkdownPath */ NOTHING,
              /* devServer */ null,
              /* framework */ null,
              /* servePlugins */ null,
              /* bunfigPath */ NOTHING,
              /* unwrapCommonjsPackages */ [],
              /* supportsMultipleOutputs */ false,
              0,
              /* ignoreModuleResolutionErrors */ false,
              /* optimizeImports */ null,
            ),
            /* log */ null,
            new TransformResult([], [], NOTHING),
            new Resolver(
              /* opts */ new ResolverOptionsBundleOptions(
                0,
                0,
                new Pragma(
                  /* factory */ { kind: MemberListKind.Static, value: [] },
                  /* fragment */ { kind: MemberListKind.Static, value: [] },
                  0,
                  new ImportSource({ kind: CowKind.Borrowed, value: NOTHING }, { kind: CowKind.Borrowed, value: NOTHING }),
                  /* classicImportSource */ { kind: CowKind.Borrowed, value: NOTHING },
                  /* packageName */ { kind: CowKind.Borrowed, value: NOTHING },
                  /* development */ false,
                  /* parse */ false,
                  /* sideEffects */ false,
                ),
                new ExtensionOrder(
                  /* default_ */ new ExtensionOrderGroup([], []),
                  /* nodeModules */ new ExtensionOrderGroup([], []),
                  /* requiredByPackage */ [],
                  /* css */ [],
                ),
                new Conditions(
                  new StringArrayHashMap<true>(
                    new ArrayHashMap<Bytes, true, BoxedSliceContext>(
                      /* keys */ new Vec<Bytes>(),
                      /* values */ new Vec<true>(),
                      /* hashes */ new Vec<u32>(),
                      /* index */ null,
                      /* ctx */ new BoxedSliceContext(new StringContext()),
                    ),
                    new StringContext(),
                  ),
                  new StringArrayHashMap<true>(
                    new ArrayHashMap<Bytes, true, BoxedSliceContext>(
                      /* keys */ new Vec<Bytes>(),
                      /* values */ new Vec<true>(),
                      /* hashes */ new Vec<u32>(),
                      /* index */ null,
                      /* ctx */ new BoxedSliceContext(new StringContext()),
                    ),
                    new StringContext(),
                  ),
                  new StringArrayHashMap<true>(
                    new ArrayHashMap<Bytes, true, BoxedSliceContext>(
                      /* keys */ new Vec<Bytes>(),
                      /* values */ new Vec<true>(),
                      /* hashes */ new Vec<u32>(),
                      /* index */ null,
                      /* ctx */ new BoxedSliceContext(new StringContext()),
                    ),
                    new StringContext(),
                  ),
                ),
                new ExternalModules(
                  new Vec<WildcardPattern>(),
                  new StringSet(
                    new StringArrayHashMap<true>(
                      new ArrayHashMap<Bytes, true, BoxedSliceContext>(
                        /* keys */ new Vec<Bytes>(),
                        /* values */ new Vec<true>(),
                        /* hashes */ new Vec<u32>(),
                        /* index */ null,
                        /* ctx */ new BoxedSliceContext(new StringContext()),
                      ),
                      new StringContext(),
                    ),
                  ),
                  new StringSet(
                    new StringArrayHashMap<true>(
                      new ArrayHashMap<Bytes, true, BoxedSliceContext>(
                        /* keys */ new Vec<Bytes>(),
                        /* values */ new Vec<true>(),
                        /* hashes */ new Vec<u32>(),
                        /* index */ null,
                        /* ctx */ new BoxedSliceContext(new StringContext()),
                      ),
                      new StringContext(),
                    ),
                  ),
                ),
                /* extraCjsExtensions */ [],
                /* framework */ null,
                0,
                /* install */ null,
                /* loadPackageJson */ false,
                /* loadTsconfigJson */ false,
                /* mainFieldExtensionOrder */ [],
                /* mainFields */ [],
                /* mainFieldsIsDefault */ false,
                /* markBuiltinsAsExternal */ false,
                /* polyfillNodeGlobals */ false,
                /* installPreference */ 0,
                /* preserveSymlinks */ false,
                /* rewriteJestForTests */ false,
                /* tsconfigOverride */ null,
                /* tsconfigOverrideJson */ undefined,
                0,
                /* outputDir */ NOTHING,
                /* rootDir */ NOTHING,
                /* compile */ false,
                /* supportsMultipleOutputs */ false,
              ),
              /* fs */ null,
              new Log(/* warnings */ 0, /* errors */ 0, new Vec<Msg>(), 0, /* lineColumnTracker */ null),
              /* extensionOrder */ 0,
              /* timer */ 0n,
              /* careAboutBinFolder */ false,
              /* careAboutScripts */ false,
              /* careAboutBrowserField */ false,
              /* debugLogs */ null,
              /* elapsed */ 0n,
              /* watcher */ null,
              new CacheSet(new JsonCache(null)),
              /* generation */ 0,
              /* packageManager */ null,
              /* envLoader */ null,
              /* storeFd */ false,
              /* standaloneModuleGraph */ null,
              /* outfileOfBuild */ null,
              new Mutex(0),
              /* dirCache */ null,
              /* preferModuleField */ false,
              /* customDirPaths */ null,
              /* resolvesForCodeFromDisk */ false,
              /* packagesOfCodeFromDisk */ new Vec<Bytes>(),
              /* esmFailure */ null,
            ),
            new Vec<Pinned<OutputFile>>(),
            /* resolveResults */ new ZigHashMapHashMap<u64, true, AutoHashContext, typeof OfAutoHashContext22>(
              /* metadata */ new Buf(),
              /* slots */ new Vec<[u64, true] | null>(),
              /* size */ 0,
              /* available */ 0,
              /* ofC */ OfAutoHashContext22,
            ),
            /* resolveQueue */ new VecDeque<Pinned<Result>>(new Vec<Pinned<Result>>(), 0),
            /* elapsed */ 0n,
            new Linker(null),
            /* env */ null,
          ),
          /* bunWatcher */ null,
          /* log */ null,
          /* main */ null,
          0,
          /* didLookForServer */ false,
          /* mainResolvedPath */ new CoreString(
            0,
            new StringImpl(new EncodedSlice(/* bytes */ NOTHING, /* units */ null, /* isUtf8 */ false, /* len */ 0), null),
          ),
          /* mainHash */ 0,
          /* overriddenMain */ new Optional(undefined),
          /* bakeConfigPlugins */ new Optional(undefined),
          /* bakeConfigPluginNames */ [],
          /* bakePages */ false,
          /* bakeFramework */ new Optional(undefined),
          new ServerEntryPoint(),
          /* origin */ new URL(
            /* hash */ NOTHING,
            /* host */ NOTHING,
            /* hostname */ NOTHING,
            /* href */ NOTHING,
            /* origin */ NOTHING,
            /* password */ NOTHING,
            /* pathname */ NOTHING,
            /* path */ NOTHING,
            /* port */ NOTHING,
            /* protocol */ NOTHING,
            /* search */ NOTHING,
            /* username */ NOTHING,
            0,
          ),
          /* runtimeState */ null,
          /* preload */ new Vec<Bytes>(),
          /* standaloneModuleGraph */ null,
          /* findsEntryPointsByPath */ false,
          /* smol */ false,
          /* dnsResultOrder */ 0,
          0,
          /* jscVm */ null,
          /* hideBunStackframes */ false,
          /* isShuttingDown */ false,
          /* isMainThread */ false,
          new ExitHandler(0, false, false),
          /* defaultTlsRejectUnauthorized */ null,
          /* sourceMappings */ new SavedSourceMap(
            new GuardedBy<
              Pinned<ZigHashMapHashMap<u64, SavedSourceMapValue, IdentityContext<u64>, typeof OfIdentityContextU64>>,
              ZigHashMapHashMap<u64, SavedSourceMapValue, IdentityContext<u64>, typeof OfIdentityContextU64>
            >(
              new ZigHashMapHashMap<u64, SavedSourceMapValue, IdentityContext<u64>, typeof OfIdentityContextU64>(
                /* metadata */ new Buf(),
                /* slots */ new Vec<[u64, SavedSourceMapValue] | null>(),
                /* size */ 0,
                /* available */ 0,
                /* ofC */ OfIdentityContextU64,
              ),
              new Mutex(0),
            ),
          ),
          /* hasLoaded */ false,
          /* macros */ new ArrayHashMap<i32, Pinned<Strong>>(
            /* keys */ new Vec<i32>(),
            /* values */ new Vec<Pinned<Strong>>(),
            /* hashes */ new Vec<u32>(),
            /* index */ null,
            /* ctx */ new AutoContext(),
          ),
          new ProcessAutoKiller(
            new ArrayHashMapRefPtrProcessUnitByAddress(
              /* keys */ new Vec<Pinned<RefPtr<Process>>>(),
              /* values */ new Vec<true>(),
              /* hashes */ new Vec<u32>(),
              /* index */ null,
            ),
            false,
            false,
          ),
          /* hasAnyMacroRemappings */ false,
          /* isFromDevserver */ false,
          /* isInPreload */ false,
          /* preloadHash */ 0,
          /* preloadsKeptForReload */ false,
          new RuntimeTranspilerStore(false),
          /* argv */ [],
          new EventLoop(
            new DeferredTaskQueue(
              new ArrayHashMap<unknown | null, (a: unknown) => boolean>(
                /* keys */ new Vec<unknown | null>(),
                /* values */ new Vec<(a: unknown) => boolean>(),
                /* hashes */ new Vec<u32>(),
                /* index */ null,
                /* ctx */ new AutoContext(),
              ),
              /* postedSinceRun */ false,
              /* cursor */ 0,
              /* passes */ 0,
            ),
            new LinearFifo<() => void, Lasting<((() => void) | null)[]>, typeof OfMaybeVoids>(
              /* buf */ [],
              /* head */ 0,
              /* count */ 0,
              /* ofB */ OfMaybeVoids,
            ),
          ),
          /* refStrings */ new ZigHashMapHashMap<
            u32,
            ExternalShared<Pinned<WTFStringImplStruct>>,
            IdentityContext<u32>,
            typeof OfIdentityContextU32
          >(
            /* metadata */ new Buf(),
            /* slots */ new Vec<[u32, ExternalShared<Pinned<WTFStringImplStruct>>] | null>(),
            /* size */ 0,
            /* available */ 0,
            /* ofC */ OfIdentityContextU32,
          ),
          /* rareData */ null,
          /* pendingInternalPromise */ new Optional(undefined),
          /* pendingInternalPromiseReportedAt */ 0,
          /* hotReloadDeferred */ false,
          /* onUnhandledRejection */ () => unreachable(),
          /* onUnhandledRejectionCtx */ null,
          /* onUnhandledRejectionExceptionList */ null,
          /* unhandledErrorCounter */ 0,
          /* isRunningVitestEntry */ false,
          /* onPrintErrorZigException */ null,
          /* isHandlingUncaughtException */ false,
          /* exitOnUncaughtException */ false,
          /* hotRunFailed */ false,
          /* timersRanAfterError */ false,
          /* aggressiveGarbageCollection */ 0,
          new ModuleLoader(
            /* transpileSourceCodeArena */ null,
            /* sourceCodePrinter */ null,
            /* evalSource */ null,
            /* interactiveEvalScript */ null,
          ),
          /* textFormatArena */ null,
          /* worker */ null,
          /* pendingIpc */ null,
          /* hotReloadCounter */ 0,
          /* debugger_ */ null,
          /* hasPendingTestStep */ false,
          /* commonjsCustomExtensions */ new StringArrayHashMap<CustomLoader>(
            new ArrayHashMap<Bytes, CustomLoader, BoxedSliceContext>(
              /* keys */ new Vec<Bytes>(),
              /* values */ new Vec<CustomLoader>(),
              /* hashes */ new Vec<u32>(),
              /* index */ null,
              /* ctx */ new BoxedSliceContext(new StringContext()),
            ),
            new StringContext(),
          ),
          /* hasMutatedBuiltInExtensions */ 0,
          /* rootContext */ 0,
          /* isInOnResolve */ false,
          /* testIsolationEnabled */ false,
          /* testIsolationGeneration */ 0,
          new TestIsolationState(
            /* savedCwd */ null,
            /* timeZone */ null,
            /* proxyEnv */ null,
            /* syntheticAllocationLimit */ null,
            /* sharesGlobal */ false,
            /* fileContext */ 0,
            /* atRetirement */ new Vec<() => void>(),
          ),
        ),
      ).value ??
      new VirtualMachine(
        /* global */ null,
        new Transpiler(
          new BundlerOptionsBundleOptions(
            /* footer */ { kind: CowKind.Borrowed, value: NOTHING },
            /* banner */ { kind: CowKind.Borrowed, value: NOTHING },
            new Define(
              /* identifiers */ new StringHashMap<Pinned<DefineData>, Vec<Pinned<DefineData>>, typeof OfBytes3>(
                new MapHashMap<Bytes, Pinned<DefineData>, typeof OfBytes3>(
                  Places.new(),
                  /* keys */ new Vec<Bytes>(),
                  /* values */ new Vec<Pinned<DefineData>>(),
                  /* ofK */ OfBytes3,
                ),
              ),
              /* dots */ new StringHashMap<Pinned<Vec<Pinned<DotDefine>>>, Vec<Pinned<Vec<Pinned<DotDefine>>>>, typeof OfBytes3>(
                new MapHashMap<Bytes, Pinned<Vec<Pinned<DotDefine>>>, typeof OfBytes3>(
                  Places.new(),
                  /* keys */ new Vec<Bytes>(),
                  /* values */ new Vec<Pinned<Vec<Pinned<DotDefine>>>>(),
                  /* ofK */ OfBytes3,
                ),
              ),
              /* dotsFilter */ new Array<u64>(64).fill(0n),
              /* dropDebugger */ false,
              /* userHash */ null,
            ),
            /* drop */ [],
            /* bundlerFeatureFlags */ null,
            new StringArrayHashMap<LoaderLoader>(
              new ArrayHashMap<Bytes, LoaderLoader, BoxedSliceContext>(
                /* keys */ new Vec<Bytes>(),
                /* values */ new Vec<LoaderLoader>(),
                /* hashes */ new Vec<u32>(),
                /* index */ null,
                /* ctx */ new BoxedSliceContext(new StringContext()),
              ),
              new StringContext(),
            ),
            new Pragma(
              /* factory */ { kind: MemberListKind.Static, value: [] },
              /* fragment */ { kind: MemberListKind.Static, value: [] },
              0,
              new ImportSource({ kind: CowKind.Borrowed, value: NOTHING }, { kind: CowKind.Borrowed, value: NOTHING }),
              /* classicImportSource */ { kind: CowKind.Borrowed, value: NOTHING },
              /* packageName */ { kind: CowKind.Borrowed, value: NOTHING },
              /* development */ false,
              /* parse */ false,
              /* sideEffects */ false,
            ),
            /* emitDecoratorMetadata */ false,
            /* experimentalDecorators */ false,
            /* useDefineForClassFields */ false,
            /* autoImportJsx */ false,
            /* allowRuntime */ false,
            /* trimUnusedImports */ null,
            /* markBuiltinsAsExternal */ false,
            /* serverComponents */ false,
            /* hotModuleReloading */ false,
            /* reactFastRefresh */ false,
            0,
            /* reactCompilerParseTestPragmas */ false,
            /* reactCompilerFilter */ null,
            /* inject */ null,
            /* origin */ new OwnedURL(NOTHING),
            /* outputDir */ NOTHING,
            /* rootDir */ NOTHING,
            /* preserveSymlinks */ false,
            /* preserveExtensions */ false,
            /* production */ false,
            0,
            /* tsconfigOverride */ null,
            0,
            /* mainFields */ [],
            /* log */ null,
            new ExternalModules(
              new Vec<WildcardPattern>(),
              new StringSet(
                new StringArrayHashMap<true>(
                  new ArrayHashMap<Bytes, true, BoxedSliceContext>(
                    /* keys */ new Vec<Bytes>(),
                    /* values */ new Vec<true>(),
                    /* hashes */ new Vec<u32>(),
                    /* index */ null,
                    /* ctx */ new BoxedSliceContext(new StringContext()),
                  ),
                  new StringContext(),
                ),
              ),
              new StringSet(
                new StringArrayHashMap<true>(
                  new ArrayHashMap<Bytes, true, BoxedSliceContext>(
                    /* keys */ new Vec<Bytes>(),
                    /* values */ new Vec<true>(),
                    /* hashes */ new Vec<u32>(),
                    /* index */ null,
                    /* ctx */ new BoxedSliceContext(new StringContext()),
                  ),
                  new StringContext(),
                ),
              ),
            ),
            { kind: AllowUnresolvedKind.All },
            /* entryPoints */ [],
            /* entryNaming */ NOTHING,
            /* assetNaming */ NOTHING,
            /* chunkNaming */ NOTHING,
            /* publicPath */ NOTHING,
            /* extensionOrder */ new ResolveFileExtensions(new ResolveFileExtensionsGroup([], []), new ResolveFileExtensionsGroup([], [])),
            /* mainFieldExtensionOrder */ [],
            /* extraCjsExtensions */ [],
            /* outExtensions */ new StringHashMap<Bytes, Vec<Bytes>, typeof OfBytes2>(
              new MapHashMap<Bytes, Bytes, typeof OfBytes2>(
                Places.new(),
                /* keys */ new Vec<Bytes>(),
                /* values */ new Vec<Bytes>(),
                /* ofK */ OfBytes2,
              ),
            ),
            0,
            /* definesLoaded */ false,
            new Env(0, /* prefix */ NOTHING, /* files */ [], /* disableDefaultEnvFiles */ false),
            new TransformOptions(
              /* jsx */ null,
              /* tsconfigOverride */ null,
              /* origin */ null,
              /* absoluteWorkingDir */ null,
              /* define */ null,
              /* drop */ new Vec<Bytes>(),
              /* featureFlags */ new Vec<Bytes>(),
              /* preserveSymlinks */ null,
              /* entryPoints */ new Vec<Bytes>(),
              /* outputDir */ null,
              /* external */ new Vec<Bytes>(),
              /* loaders */ null,
              /* mainFields */ new Vec<Bytes>(),
              /* target */ null,
              /* envFiles */ new Vec<Bytes>(),
              /* disableDefaultEnvFiles */ false,
              /* extensionOrder */ new Vec<Bytes>(),
              /* port */ null,
              /* logLevel */ null,
              /* sourceMap */ null,
              /* conditions */ new Vec<Bytes>(),
              /* packages */ null,
              /* ignoreDceAnnotations */ false,
              /* servePlugins */ null,
              /* serveMinifySyntax */ null,
              /* serveMinifyWhitespace */ null,
              /* serveMinifyIdentifiers */ null,
              /* serveEnvBehavior */ 0,
              /* serveEnvPrefix */ null,
              /* serveSplitting */ false,
              /* servePublicPath */ null,
              /* serveHmr */ null,
              /* serveDefine */ null,
              /* serveSourcemap */ null,
              /* allowAddons */ null,
              /* allowFfiCc */ null,
              /* bunfigPath */ NOTHING,
            ),
            /* polyfillNodeGlobals */ false,
            /* transformOnly */ false,
            /* loadTsconfigJson */ false,
            /* loadPackageJson */ false,
            /* rewriteJestForTests */ false,
            /* vitestGlobals */ false,
            /* testFileImportsVitest */ false,
            /* ownTestGlobals */ 0,
            /* macroRemap */ new StringArrayHashMap<Pinned<StringArrayHashMap<Bytes>>>(
              new ArrayHashMap<Bytes, Pinned<StringArrayHashMap<Bytes>>, BoxedSliceContext>(
                /* keys */ new Vec<Bytes>(),
                /* values */ new Vec<Pinned<StringArrayHashMap<Bytes>>>(),
                /* hashes */ new Vec<u32>(),
                /* index */ null,
                /* ctx */ new BoxedSliceContext(new StringContext()),
              ),
              new StringContext(),
            ),
            /* noMacros */ false,
            new ESMConditions(
              /* default_ */ new StringArrayHashMap<true>(
                new ArrayHashMap<Bytes, true, BoxedSliceContext>(
                  /* keys */ new Vec<Bytes>(),
                  /* values */ new Vec<true>(),
                  /* hashes */ new Vec<u32>(),
                  /* index */ null,
                  /* ctx */ new BoxedSliceContext(new StringContext()),
                ),
                new StringContext(),
              ),
              /* import_ */ new StringArrayHashMap<true>(
                new ArrayHashMap<Bytes, true, BoxedSliceContext>(
                  /* keys */ new Vec<Bytes>(),
                  /* values */ new Vec<true>(),
                  /* hashes */ new Vec<u32>(),
                  /* index */ null,
                  /* ctx */ new BoxedSliceContext(new StringContext()),
                ),
                new StringContext(),
              ),
              /* require */ new StringArrayHashMap<true>(
                new ArrayHashMap<Bytes, true, BoxedSliceContext>(
                  /* keys */ new Vec<Bytes>(),
                  /* values */ new Vec<true>(),
                  /* hashes */ new Vec<u32>(),
                  /* index */ null,
                  /* ctx */ new BoxedSliceContext(new StringContext()),
                ),
                new StringContext(),
              ),
              /* style */ new StringArrayHashMap<true>(
                new ArrayHashMap<Bytes, true, BoxedSliceContext>(
                  /* keys */ new Vec<Bytes>(),
                  /* values */ new Vec<true>(),
                  /* hashes */ new Vec<u32>(),
                  /* index */ null,
                  /* ctx */ new BoxedSliceContext(new StringContext()),
                ),
                new StringContext(),
              ),
            ),
            /* treeShaking */ false,
            /* treeShakingOverride */ null,
            /* codeSplitting */ false,
            /* splitRequire */ false,
            0,
            0,
            /* disableTranspilation */ false,
            0,
            /* installPreference */ 0,
            /* install */ null,
            /* inlining */ false,
            /* inlineEntrypointImportMetaMain */ false,
            /* minifyWhitespace */ false,
            /* minifySyntax */ false,
            /* isLibrary */ false,
            /* minifyIdentifiers */ false,
            /* keepNames */ false,
            /* deadCodeElimination */ false,
            /* replMode */ false,
            /* cssChunking */ false,
            /* minChunkSize */ null,
            /* foldChunks */ false,
            /* modulePreload */ false,
            /* typeCheck */ null,
            /* customConditions */ new Vec<Bytes>(),
            /* ignoreDceAnnotations */ false,
            /* emitDceAnnotations */ false,
            /* deprecatedNamespaceObjectSetters */ false,
            /* bytecode */ false,
            /* bytecodeDepth */ 0,
            /* optimizeBytecode */ false,
            /* bytecodeOrder */ new Vec<Bytes>(),
            { kind: CompileTargetBuiltinsKind.Host },
            /* targetOfC */ new CompileTarget(
              /* os */ 0,
              0,
              /* baseline */ false,
              new VersionType<u64>(
                /* major */ 0n,
                /* minor */ 0n,
                /* patch */ 0n,
                new SemverVersionTag(new ExternalString([0n], 0n), new ExternalString([0n], 0n)),
              ),
              0,
            ),
            /* codeCoverage */ false,
            /* defersRequires */ false,
            /* debugger_ */ false,
            0,
            /* compileEntryPointName */ NOTHING,
            /* metafile */ false,
            /* metafileJsonPath */ NOTHING,
            /* metafileMarkdownPath */ NOTHING,
            /* devServer */ null,
            /* framework */ null,
            /* servePlugins */ null,
            /* bunfigPath */ NOTHING,
            /* unwrapCommonjsPackages */ [],
            /* supportsMultipleOutputs */ false,
            0,
            /* ignoreModuleResolutionErrors */ false,
            /* optimizeImports */ null,
          ),
          /* log */ null,
          new TransformResult([], [], NOTHING),
          new Resolver(
            /* opts */ new ResolverOptionsBundleOptions(
              0,
              0,
              new Pragma(
                /* factory */ { kind: MemberListKind.Static, value: [] },
                /* fragment */ { kind: MemberListKind.Static, value: [] },
                0,
                new ImportSource({ kind: CowKind.Borrowed, value: NOTHING }, { kind: CowKind.Borrowed, value: NOTHING }),
                /* classicImportSource */ { kind: CowKind.Borrowed, value: NOTHING },
                /* packageName */ { kind: CowKind.Borrowed, value: NOTHING },
                /* development */ false,
                /* parse */ false,
                /* sideEffects */ false,
              ),
              new ExtensionOrder(
                /* default_ */ new ExtensionOrderGroup([], []),
                /* nodeModules */ new ExtensionOrderGroup([], []),
                /* requiredByPackage */ [],
                /* css */ [],
              ),
              new Conditions(
                new StringArrayHashMap<true>(
                  new ArrayHashMap<Bytes, true, BoxedSliceContext>(
                    /* keys */ new Vec<Bytes>(),
                    /* values */ new Vec<true>(),
                    /* hashes */ new Vec<u32>(),
                    /* index */ null,
                    /* ctx */ new BoxedSliceContext(new StringContext()),
                  ),
                  new StringContext(),
                ),
                new StringArrayHashMap<true>(
                  new ArrayHashMap<Bytes, true, BoxedSliceContext>(
                    /* keys */ new Vec<Bytes>(),
                    /* values */ new Vec<true>(),
                    /* hashes */ new Vec<u32>(),
                    /* index */ null,
                    /* ctx */ new BoxedSliceContext(new StringContext()),
                  ),
                  new StringContext(),
                ),
                new StringArrayHashMap<true>(
                  new ArrayHashMap<Bytes, true, BoxedSliceContext>(
                    /* keys */ new Vec<Bytes>(),
                    /* values */ new Vec<true>(),
                    /* hashes */ new Vec<u32>(),
                    /* index */ null,
                    /* ctx */ new BoxedSliceContext(new StringContext()),
                  ),
                  new StringContext(),
                ),
              ),
              new ExternalModules(
                new Vec<WildcardPattern>(),
                new StringSet(
                  new StringArrayHashMap<true>(
                    new ArrayHashMap<Bytes, true, BoxedSliceContext>(
                      /* keys */ new Vec<Bytes>(),
                      /* values */ new Vec<true>(),
                      /* hashes */ new Vec<u32>(),
                      /* index */ null,
                      /* ctx */ new BoxedSliceContext(new StringContext()),
                    ),
                    new StringContext(),
                  ),
                ),
                new StringSet(
                  new StringArrayHashMap<true>(
                    new ArrayHashMap<Bytes, true, BoxedSliceContext>(
                      /* keys */ new Vec<Bytes>(),
                      /* values */ new Vec<true>(),
                      /* hashes */ new Vec<u32>(),
                      /* index */ null,
                      /* ctx */ new BoxedSliceContext(new StringContext()),
                    ),
                    new StringContext(),
                  ),
                ),
              ),
              /* extraCjsExtensions */ [],
              /* framework */ null,
              0,
              /* install */ null,
              /* loadPackageJson */ false,
              /* loadTsconfigJson */ false,
              /* mainFieldExtensionOrder */ [],
              /* mainFields */ [],
              /* mainFieldsIsDefault */ false,
              /* markBuiltinsAsExternal */ false,
              /* polyfillNodeGlobals */ false,
              /* installPreference */ 0,
              /* preserveSymlinks */ false,
              /* rewriteJestForTests */ false,
              /* tsconfigOverride */ null,
              /* tsconfigOverrideJson */ undefined,
              0,
              /* outputDir */ NOTHING,
              /* rootDir */ NOTHING,
              /* compile */ false,
              /* supportsMultipleOutputs */ false,
            ),
            /* fs */ null,
            new Log(/* warnings */ 0, /* errors */ 0, new Vec<Msg>(), 0, /* lineColumnTracker */ null),
            /* extensionOrder */ 0,
            /* timer */ 0n,
            /* careAboutBinFolder */ false,
            /* careAboutScripts */ false,
            /* careAboutBrowserField */ false,
            /* debugLogs */ null,
            /* elapsed */ 0n,
            /* watcher */ null,
            new CacheSet(new JsonCache(null)),
            /* generation */ 0,
            /* packageManager */ null,
            /* envLoader */ null,
            /* storeFd */ false,
            /* standaloneModuleGraph */ null,
            /* outfileOfBuild */ null,
            new Mutex(0),
            /* dirCache */ null,
            /* preferModuleField */ false,
            /* customDirPaths */ null,
            /* resolvesForCodeFromDisk */ false,
            /* packagesOfCodeFromDisk */ new Vec<Bytes>(),
            /* esmFailure */ null,
          ),
          new Vec<Pinned<OutputFile>>(),
          /* resolveResults */ new ZigHashMapHashMap<u64, true, AutoHashContext, typeof OfAutoHashContext22>(
            /* metadata */ new Buf(),
            /* slots */ new Vec<[u64, true] | null>(),
            /* size */ 0,
            /* available */ 0,
            /* ofC */ OfAutoHashContext22,
          ),
          /* resolveQueue */ new VecDeque<Pinned<Result>>(new Vec<Pinned<Result>>(), 0),
          /* elapsed */ 0n,
          new Linker(null),
          /* env */ null,
        ),
        /* bunWatcher */ null,
        /* log */ null,
        /* main */ null,
        0,
        /* didLookForServer */ false,
        /* mainResolvedPath */ new CoreString(
          0,
          new StringImpl(new EncodedSlice(/* bytes */ NOTHING, /* units */ null, /* isUtf8 */ false, /* len */ 0), null),
        ),
        /* mainHash */ 0,
        /* overriddenMain */ new Optional(undefined),
        /* bakeConfigPlugins */ new Optional(undefined),
        /* bakeConfigPluginNames */ [],
        /* bakePages */ false,
        /* bakeFramework */ new Optional(undefined),
        new ServerEntryPoint(),
        /* origin */ new URL(
          /* hash */ NOTHING,
          /* host */ NOTHING,
          /* hostname */ NOTHING,
          /* href */ NOTHING,
          /* origin */ NOTHING,
          /* password */ NOTHING,
          /* pathname */ NOTHING,
          /* path */ NOTHING,
          /* port */ NOTHING,
          /* protocol */ NOTHING,
          /* search */ NOTHING,
          /* username */ NOTHING,
          0,
        ),
        /* runtimeState */ null,
        /* preload */ new Vec<Bytes>(),
        /* standaloneModuleGraph */ null,
        /* findsEntryPointsByPath */ false,
        /* smol */ false,
        /* dnsResultOrder */ 0,
        0,
        /* jscVm */ null,
        /* hideBunStackframes */ false,
        /* isShuttingDown */ false,
        /* isMainThread */ false,
        new ExitHandler(0, false, false),
        /* defaultTlsRejectUnauthorized */ null,
        /* sourceMappings */ new SavedSourceMap(
          new GuardedBy<
            Pinned<ZigHashMapHashMap<u64, SavedSourceMapValue, IdentityContext<u64>, typeof OfIdentityContextU64>>,
            ZigHashMapHashMap<u64, SavedSourceMapValue, IdentityContext<u64>, typeof OfIdentityContextU64>
          >(
            new ZigHashMapHashMap<u64, SavedSourceMapValue, IdentityContext<u64>, typeof OfIdentityContextU64>(
              /* metadata */ new Buf(),
              /* slots */ new Vec<[u64, SavedSourceMapValue] | null>(),
              /* size */ 0,
              /* available */ 0,
              /* ofC */ OfIdentityContextU64,
            ),
            new Mutex(0),
          ),
        ),
        /* hasLoaded */ false,
        /* macros */ new ArrayHashMap<i32, Pinned<Strong>>(
          /* keys */ new Vec<i32>(),
          /* values */ new Vec<Pinned<Strong>>(),
          /* hashes */ new Vec<u32>(),
          /* index */ null,
          /* ctx */ new AutoContext(),
        ),
        new ProcessAutoKiller(
          new ArrayHashMapRefPtrProcessUnitByAddress(
            /* keys */ new Vec<Pinned<RefPtr<Process>>>(),
            /* values */ new Vec<true>(),
            /* hashes */ new Vec<u32>(),
            /* index */ null,
          ),
          false,
          false,
        ),
        /* hasAnyMacroRemappings */ false,
        /* isFromDevserver */ false,
        /* isInPreload */ false,
        /* preloadHash */ 0,
        /* preloadsKeptForReload */ false,
        new RuntimeTranspilerStore(false),
        /* argv */ [],
        new EventLoop(
          new DeferredTaskQueue(
            new ArrayHashMap<unknown | null, (a: unknown) => boolean>(
              /* keys */ new Vec<unknown | null>(),
              /* values */ new Vec<(a: unknown) => boolean>(),
              /* hashes */ new Vec<u32>(),
              /* index */ null,
              /* ctx */ new AutoContext(),
            ),
            /* postedSinceRun */ false,
            /* cursor */ 0,
            /* passes */ 0,
          ),
          new LinearFifo<() => void, Lasting<((() => void) | null)[]>, typeof OfMaybeVoids>(
            /* buf */ [],
            /* head */ 0,
            /* count */ 0,
            /* ofB */ OfMaybeVoids,
          ),
        ),
        /* refStrings */ new ZigHashMapHashMap<
          u32,
          ExternalShared<Pinned<WTFStringImplStruct>>,
          IdentityContext<u32>,
          typeof OfIdentityContextU32
        >(
          /* metadata */ new Buf(),
          /* slots */ new Vec<[u32, ExternalShared<Pinned<WTFStringImplStruct>>] | null>(),
          /* size */ 0,
          /* available */ 0,
          /* ofC */ OfIdentityContextU32,
        ),
        /* rareData */ null,
        /* pendingInternalPromise */ new Optional(undefined),
        /* pendingInternalPromiseReportedAt */ 0,
        /* hotReloadDeferred */ false,
        /* onUnhandledRejection */ () => unreachable(),
        /* onUnhandledRejectionCtx */ null,
        /* onUnhandledRejectionExceptionList */ null,
        /* unhandledErrorCounter */ 0,
        /* isRunningVitestEntry */ false,
        /* onPrintErrorZigException */ null,
        /* isHandlingUncaughtException */ false,
        /* exitOnUncaughtException */ false,
        /* hotRunFailed */ false,
        /* timersRanAfterError */ false,
        /* aggressiveGarbageCollection */ 0,
        new ModuleLoader(
          /* transpileSourceCodeArena */ null,
          /* sourceCodePrinter */ null,
          /* evalSource */ null,
          /* interactiveEvalScript */ null,
        ),
        /* textFormatArena */ null,
        /* worker */ null,
        /* pendingIpc */ null,
        /* hotReloadCounter */ 0,
        /* debugger_ */ null,
        /* hasPendingTestStep */ false,
        /* commonjsCustomExtensions */ new StringArrayHashMap<CustomLoader>(
          new ArrayHashMap<Bytes, CustomLoader, BoxedSliceContext>(
            /* keys */ new Vec<Bytes>(),
            /* values */ new Vec<CustomLoader>(),
            /* hashes */ new Vec<u32>(),
            /* index */ null,
            /* ctx */ new BoxedSliceContext(new StringContext()),
          ),
          new StringContext(),
        ),
        /* hasMutatedBuiltInExtensions */ 0,
        /* rootContext */ 0,
        /* isInOnResolve */ false,
        /* testIsolationEnabled */ false,
        /* testIsolationGeneration */ 0,
        new TestIsolationState(
          /* savedCwd */ null,
          /* timeZone */ null,
          /* proxyEnv */ null,
          /* syntheticAllocationLimit */ null,
          /* sharesGlobal */ false,
          /* fileContext */ 0,
          /* atRetirement */ new Vec<() => void>(),
        ),
      );
    const eventLoop = EventLoop.new(this_);
    eventLoop.tasks.ensureUnusedCapacity(64);
    // Not `hotReloadCounter`'s 0, or a reload that races the first load drops its error.
    const x = newJsCell<Transpiler>(transpiler);
    const bunWatcher = newJsCell3<Pinned<OwnedWatcher> | null, OwnedWatcher>(null, ownDrop);
    const main = newJsCell<Bytes | null>(null);
    const mainResolvedPath = newJsCell<CoreString>(CoreString.EMPTY());
    const x2 = jsCellDefault(Optional.default2);
    const x3 = jsCellDefault(Optional.default2);
    const bakeConfigPluginNames: Lasting<Bytes[]> = [];
    const x4 = jsCellDefault(Optional.default2);
    const x5 = jsCellDefault(ServerEntryPoint.default);
    const optsGraph = opts.graph;
    const graph2 = opts.graph;
    let findsEntryPointsByPath: boolean;
    if (graph2 !== null) {
      const standaloneModuleGraphCompiledProgram = graph2.standaloneModuleGraphCompiledProgram();
      findsEntryPointsByPath =
        standaloneModuleGraphCompiledProgram !== null && standaloneModuleGraphCompiledProgram.entryPoints.length !== 0;
    } else {
      findsEntryPointsByPath = false;
    }
    const vm = new VirtualMachine(
      /* global */ null,
      /* transpiler */ x,
      bunWatcher,
      log,
      main,
      MainEntryPoint.File,
      /* didLookForServer */ false,
      mainResolvedPath,
      /* mainHash */ 0,
      /* overriddenMain */ x2.moved(),
      /* bakeConfigPlugins */ x3.moved(),
      bakeConfigPluginNames,
      /* bakePages */ false,
      /* bakeFramework */ x4.moved(),
      /* entryPoint */ x5.moved(),
      /* origin */ URL.default(),
      /* runtimeState */ null,
      /* preload */ jsCellDefault2<Pinned<Vec<Bytes>>>(vecBoxU8sDefault),
      /* standaloneModuleGraph */ optsGraph,
      findsEntryPointsByPath,
      opts.smol,
      /* dnsResultOrder */ 0,
      HotReload.None,
      /* jscVm */ null,
      /* hideBunStackframes */ true,
      /* isShuttingDown */ false,
      opts.isMainThread,
      ExitHandler.default().moved(),
      /* defaultTlsRejectUnauthorized */ null,
      /* sourceMappings */ SavedSourceMap.default().moved(),
      /* hasLoaded */ false,
      /* macros */ jsCellDefault<Pinned<ArrayHashMap<i32, Pinned<Strong>>>>(arrayHashMapI32StrongStrongAutoContextDefault_Default).moved(),
      ProcessAutoKiller.default().moved(),
      /* hasAnyMacroRemappings */ false,
      /* isFromDevserver */ false,
      /* isInPreload */ false,
      /* preloadHash */ 0,
      /* preloadsKeptForReload */ false,
      RuntimeTranspilerStore.init().moved(),
      opts.argv,
      eventLoop,
      /* refStrings */ jsCellDefault<
        Pinned<ZigHashMapHashMap<u32, ExternalShared<Pinned<WTFStringImplStruct>>, IdentityContext<u32>, typeof OfIdentityContextU32>>
      >(zigHashMapHashMapU32ExternalSharedWTFStringImplStructIdentityContextU32Default_Default).moved(),
      /* rareData */ null,
      /* pendingInternalPromise */ jsCellDefault<Pinned<Optional>>(Optional.default2).moved(),
      /* pendingInternalPromiseReportedAt */ 0xffffffff,
      /* hotReloadDeferred */ false,
      virtualMachineDefaultOnUnhandledRejection,
      /* onUnhandledRejectionCtx */ null,
      /* onUnhandledRejectionExceptionList */ null,
      /* unhandledErrorCounter */ 0,
      /* isRunningVitestEntry */ false,
      /* onPrintErrorZigException */ null,
      /* isHandlingUncaughtException */ false,
      /* exitOnUncaughtException */ false,
      /* hotRunFailed */ false,
      /* timersRanAfterError */ false,
      /* aggressiveGarbageCollection */ GCLevel.None,
      ModuleLoader.default().moved(),
      /* textFormatArena */ null,
      /* worker */ null,
      /* pendingIpc */ null,
      /* hotReloadCounter */ 0,
      /* debugger_ */ null,
      /* hasPendingTestStep */ false,
      /* commonjsCustomExtensions */ jsCellDefault<Pinned<StringArrayHashMap<CustomLoader>>>(
        stringArrayHashMapCustomLoaderStringContextDefault_Default,
      ).moved(),
      /* hasMutatedBuiltInExtensions */ 0,
      /* rootContext */ scriptExecutionContextRoot(),
      /* isInOnResolve */ false,
      /* testIsolationEnabled */ false,
      /* testIsolationGeneration */ 0,
      TestIsolationState.default().moved(),
    );
    this_.become(vm);
    const mine = VM();
    mine.value = this_;
    if (opts.isMainThread) Relaxed.store(MAIN_THREAD_VM, 0, this_);
    const t = this_.transpiler;
    t.options.emitDceAnnotations = false;
    t.options.globalCache = opts.globalCache;
    t.resolver.opts.globalCache = opts.globalCache;
    t.resolver.opts.preserveSymlinks = preserveSymlinks;
    t.resolver.preferModuleField = false;
    // Before the global object, whose creation arms `WTFTimer`s on `RuntimeState.timer`.
    const hooks = runtimeHooks();
    if (hooks !== null) this_.runtimeState = hooks.initRuntimeState(this_, opts);
    // JSGlobalObject creation. `ensure_waker()` must run before the FFI.
    if (opts.isMainThread) {
      const graph = standaloneModuleGraph();
      if (graph !== null) useImage(graph);
    }
    const global = Zig__GlobalObject__create(contextId, opts.miniMode, opts.evalMode, opts.workerPtr);
    // Sets the bound for a thread that skipped it at start (`configure_thread_no_js`).
    this_.global = global;
    this_.jscVm = true as true | null;
    // `uws.Loop.get().internal_loop_data.jsc_vm
    // = vm.jsc_vm` — must run AFTER `jsc_vm` is set so C/uws callbacks can
    // recover the JSC VM via `internalLoopData`.
    const uwsLoop = Loop.get();
    uwsLoop.internalLoopData = null;
    // `ParentDeathWatchdog` install for the main thread.
    // Must run AFTER `ensure_waker()` (above) has set `eventLoopHandle`,
    // since on macOS the kqueue registration resolves the platform loop via
    // `loop_ctx → uws_loop()`. No-op off macOS / when `--no-orphans`
    // is not enabled. `initWithModuleGraph` / `initBake` route through
    // here with their caller's `isMainThread`; `init_worker` passes
    // `false` so workers never arm the watchdog.
    if (opts.smol) IS_SMOL_MODE[0] = true;
    // `Bun__standaloneInternalModuleBytecode` serves the executable's embedded bytecode to every VM in the
    // process, so every VM needs the executable's string table (the debugger thread's VM included).
    const graph3 = standaloneModuleGraph();
    return this_;
  }

  /**
   * The path of the entry module, `null` when there is none (see `main` field doc).
   *
   * # Safety (callers)
   * The slice borrows storage that outlives this VM (process-argv,
   * resolver string store, standalone graph, or the owning `WebWorker`);
   * see the field doc. Never freed by the VM.
   */
  getMain(): Bytes | null {
    "use inline";
    // `main` is a `RawSlice` whose storage outlives this VM (BACKREF — see
    // field doc); the invariant is encapsulated in `RawSlice::slice`.
    return this.main;
  }

  /**
   * Set the entry-point path, or `null` for no entry module. Caller guarantees `path`'s storage
   * outlives this VM (BACKREF — see `main` field doc).
   */
  setMain(path: Bytes | null): void {
    "use inline";
    this.main = path;
    this.mainHash = path !== null ? WatcherImplWatcher.getHash(path) : 0;
  }

  /**
   * `reloadEntryPoint(entryPath)` — set `main`, generate the synthetic
   * `bun:main` entry, run preloads, and kick off module evaluation.
   * `entryPath` is `null` for a built-in entry point with no entry module (`bun bake`).
   */
  reloadEntryPoint(entryPath: Bytes | null): JSObject {
    const entryPath2 = entryPath !== null ? entryModuleKey(entryPath) : null;
    this.hasLoaded = false;
    this.setMain(entryPath2);
    const value = CoreString.EMPTY();
    this.mainResolvedPath.swapWith(value);
    const value2 = Optional.default2();
    this.overriddenMain.swapWith(value2);
    const hooks = runtimeHooks();
    failureOf(() => virtualMachineEnsureDebugger(this, true), ThrownJscErrorError);
    // Node.js `--trace-*` and `--stack-trace-limit` flags need
    // `internal/process/pre_execution` to run before any user code.
    // `reloadEntryPoint` is the single funnel for the main entry,
    // workers, and `-e` evals, so this covers them all. Gated on a cheap
    // argv scan so the zero-flag path costs nothing; the module registry
    // caches the evaluation, so hot reloads and worker re-entries are
    // no-ops after the first call.
    //
    // Process argv is identical on every thread, so a worker spawned with
    // an explicit `execArgv: ['--trace-*']` from an untraced parent would
    // be missed by the global scan — also scan this VM's own worker
    // execArgv. (The JS side re-reads `process.execArgv`, so an explicit
    // empty execArgv under a traced parent stays a no-op there.)
    const mainThreadVm = Ordered.load(MAIN_THREAD_VM, 0);
    const programArgumentCount =
      this.standaloneModuleGraph === null || mainThreadVm === null ? 0 : this.isMainThread ? this.argv.length : mainThreadVm.argv.length;
    const argv = bunCoreUtilArgv();
    const iterator = argvIter(argv);
    const most = Math.max(argvLen(argv) - programArgumentCount, 0);
    let needsPreExecution: boolean = false;
    let count = 0;
    while (count < most) {
      const next = iterator.next();
      if (next === null) break;
      count++;
      if (isBootstrapFlag(next)) {
        needsPreExecution = true;
        break;
      }
    }
    if (needsPreExecution && canLoadUnusedLibraryModules()) {
      // The C++ side catches and reports any JS exception thrown while
      // evaluating `internal/process/pre_execution`.
      BunPreExecutionBootstrap();
    } else if (needsPreExecution) {
      BunApplyStackTraceLimitOption();
    }
    const mainEntryPoint = this.mainEntryPoint;
    if (
      mainEntryPoint === MainEntryPoint.File ||
      mainEntryPoint === MainEntryPoint.Compiled ||
      mainEntryPoint === MainEntryPoint.OutsideExecutable
    )
      this.mainEntryPoint =
        entryPath2 !== null && isCompiledModule(entryPath2)
          ? MainEntryPoint.Compiled
          : entryPath2 !== null && refusesCodeAt(entryPath2)
            ? MainEntryPoint.OutsideExecutable
            : MainEntryPoint.File;
    this.hasLoaded = this.mainEntryPoint === MainEntryPoint.Compiled && runsInPlace();
    this.didLookForServer = false;
    if (this.mainEntryPoint === MainEntryPoint.File && entryPath2 !== null) {
      const watch = this.isWatcherEnabled();
      try {
        this.entryPoint.generate(watch, entryPath2);
      } catch (e) {
        if (!(e instanceof ThrownBundlerErrorError)) throw e;
        throw new ThrownJscErrorError({ kind: JscErrorErrorKind.ServerEntryPointGenerate });
      }
    }
    if (!this.transpiler.options.disableTranspilation && this.preload.length !== 0) {
      if (hooks !== null) return hooks.loadPreloads(this, AfterPreloads.Main);
    }
    return virtualMachineLoadMain(this);
  }

  loadAfterPreloads(then: AfterPreloads): JSObject {
    switch (then) {
      case AfterPreloads.Main:
        return virtualMachineLoadMainAfterPreloads(this);
      case AfterPreloads.TestFile:
        return this.loadTestFile();
      default: {
        const loaded = jsPromiseResolvedPromise(JSVALUE_UNDEFINED);
        this.setPendingInternalPromise(loaded);
        return loaded;
      }
    }
  }

  /**
   * `loadEntryPoint(entryPath)` — `reloadEntryPoint` + spin until the
   * returned promise settles.
   */
  loadEntryPoint(entryPath: Bytes | null): JSObject {
    const promise = this.reloadEntryPoint(entryPath);
    // pending_internal_promise can change if hot module reloading is enabled
    if (this.isWatcherEnabled()) {
      for (let p = this.getPendingInternalPromise(); p !== null; p = this.getPendingInternalPromise()) {
        if (jsPromiseStatus(p) !== Status.Pending) break;
        this.eventLoop.tick();
        const p2 = this.getPendingInternalPromise();
        if (p2 === null) break;
        if (jsPromiseStatus(p2) === Status.Pending) virtualMachineAutoTick(this);
      }
    } else {
      if (jsPromiseStatus(promise) === Status.Rejected) return promise;
      failureOf(() => virtualMachineWaitForPromise(this, promise), ThrownStopped);
    }
    return this.getPendingInternalPromise() ?? promise;
  }

  /** Whether TLS certificate verification is enforced, from the cached override or the env loader. */
  getTlsRejectUnauthorized(): boolean {
    const v = this.defaultTlsRejectUnauthorized;
    if (v !== null) return v;
    return this.transpiler.env!.getTlsRejectUnauthorized();
  }

  /** Fills what `given` leaves out from `NODE_TLS_REJECT_UNAUTHORIZED` (clients only), `tls.DEFAULT_CIPHERS` and `tls.setDefaultCACertificates()`. */
  tlsConfig(given: Pinned<Builder>, isServer: boolean): Pinned<SSLConfig> {
    "use inline";
    const rejectUnauthorized = given.rejectUnauthorized ?? (isServer || this.getTlsRejectUnauthorized());
    return given.build(rejectUnauthorized, null, null);
  }

  /** Applies env-derived runtime settings and adopts `NODE_CHANNEL_FD` for IPC. */
  loadExtraEnv(): void {
    const map = this.transpiler.env!.map;
    if (map.get(letters("BUN_SHOW_BUN_STACKFRAMES")) !== null) this.hideBunStackframes = false;
    if (BUN_FEATURE_FLAG_DISABLE_ASYNC_TRANSPILER.get() ?? false) this.transpilerStore.enabled = false;
    // `Loader.loadProcess` skips these, so read them from the process environment.
    // Workers and macros have no process.send().
    if (this.getIsMainThread() && !virtualMachineRunsMacros(this)) {
      const fdS = NODE_CHANNEL_FD.get();
      if (fdS !== null) {
        NODE_CHANNEL_SERIALIZATION_MODE.get();
        const result: i32 | null = orNull(() => parseInt<i32>(fdS, 10, i32TryFromTryFrom, i32TryFromWide), ThrownParseIntError);
        if (result !== null && result >= 0) {
          map.get(letters("NODE_UNIQUE_ID")) !== null;
          this.pendingIpc = new PendingIpc();
        } else {
          printTintedTo(
            Destination.Stderr,
            c => `${c.yellow}warn${c.r}${c.d}:${c.r} Failed to parse IPC channel number '${asUtf8(fdS)}'\n`,
          );
          flush();
        }
      }
    }
    // Node.js checks if this is set to "1" and no other value
    const value = map.get(letters("NODE_PRESERVE_SYMLINKS"));
    if (value !== null) this.transpiler.resolver.opts.preserveSymlinks = isText(value, "1");
    const gcLevel = map.get(letters("BUN_GARBAGE_COLLECTOR_LEVEL"));
    if (gcLevel !== null) {
      // Reuse this flag for other things to avoid unnecessary hashtable
      // lookups on start for obscure flags which we do not want others to
      // depend on.
      // Only allowed for testing
      if (map.get(letters("BUN_FEATURE_FLAG_FORCE_WAITER_THREAD")) !== null) waiterThreadPosixSetShouldUseWaiterThread();
      if (map.get(letters("BUN_FEATURE_FLAG_INTERNAL_FOR_TESTING")) !== null) setExposeInternalsEnabled(true);
      if (isText(gcLevel, "1")) {
        this.aggressiveGarbageCollection = GCLevel.Mild;
        has_bun_garbage_collector_flag_enabled[0] = true;
      } else if (isText(gcLevel, "2")) {
        this.aggressiveGarbageCollection = GCLevel.Aggressive;
        has_bun_garbage_collector_flag_enabled[0] = true;
      }
      const value = map.get(letters("BUN_FEATURE_FLAG_SYNTHETIC_MEMORY_LIMIT"));
      if (value !== null) {
        const limit: usize | null = orNull(() => parseInt<usize>(value, 10, usizeTryFromTryFrom, usizeTryFromWide), ThrownParseIntError);
        if (limit !== null) {
          SYNTHETIC_ALLOCATION_LIMIT[0] = limit;
          STRING_ALLOCATION_LIMIT[0] = limit;
          return;
        }
        unreachable();
      }
    }
  }

  /**
   * The promise of the latest load of the entry point. `--hot` looks at it on every tick,
   * long after it has settled and the module loader has let go of it.
   */
  getPendingInternalPromise(): JSObject | null {
    const x = this.pendingInternalPromise.get();
    if (x === null) return null;
    const cell = x.toCell();
    if (cell === undefined) return null;
    return cell!;
  }

  setPendingInternalPromise(promise: JSObject | null): void {
    const slot = this.pendingInternalPromise;
    if (promise !== null) slot.set(jsPromiseToJs(promise));
    else slot.clearWithoutDeallocation();
  }

  /** After a hot reload, surfaces the entry-point promise's rejection (if any) and re-arms the watcher. */
  reportExceptionInHotReloadedModuleIfNeeded(): void {
    outer: for (let promise = this.getPendingInternalPromise(); promise !== null; promise = this.getPendingInternalPromise()) {
      switch (jsPromiseStatus(promise)) {
        case Status.Pending:
          break outer;
        case Status.Rejected:
          if (this.pendingInternalPromiseReportedAt !== this.hotReloadCounter) {
            this.pendingInternalPromiseReportedAt = this.hotReloadCounter;
            virtualMachineUnhandledRejection(this, jsPromiseResult(promise), jsPromiseToJs(promise));
            jsPromiseSetHandled(promise);
          }
          break;
        default:
          break;
      }
      if (!this.hotReloadDeferred) break;
      this.reload();
      // This reload wasn't started by a task, so run its microtasks here before the loop sleeps.
      this.tick();
    }
    this.addMainToWatcherIfNeeded();
  }

  /** Adds the main entry point to the file watcher when watch mode is enabled. */
  addMainToWatcherIfNeeded(): void {
    const main = this.getMain();
    if (main !== null) this.addToWatcherIfNeeded(main);
  }

  /**
   * Adds a file that the module loader has not loaded to the file watcher when watch mode is
   * enabled.
   */
  addToWatcherIfNeeded(path: Bytes): void {
    "use inline";
    const watcher = this.bunWatcher;
    if (watcher !== null) watcher.value.addFileByPathSlow(path);
  }

  /**
   * `bun_resolver` holds the manager as an opaque forward-decl (it cannot
   * depend on `bunInstall`). `bun_jsc` *can*, so cast the opaque back to
   * the concrete `bunInstall::PackageManager` here — the resolver's
   * `PackageManager` is exactly that struct, just type-erased at a lower
   * tier.
   *
   * Panics when the lazy init fails. Only for `bun:internal-for-testing`'s `parseLockfile`.
   */
  packageManager(): PackageManager | null {
    const result = unfailing(() => this.transpiler.getPackageManager(), ThrownBundlerErrorError);
    return result !== null ? (result as PackageManagerAsAutoInstaller).it : null;
  }

  /**
   * Starts the process again with the same arguments, as `--watch` does on a change. Emits the
   * `--watch-kill-signal` JS handlers first, like node. On Windows, this needs the watcher-manager
   * parent (`become_watcher_manager`). Returns only when the restart failed and
   * `mayReturn` is true; the error is printed.
   */
  restartProcess(mayReturn: boolean): void {
    emitWatchKillSignalBeforeReload();
    const shouldClearTerminal = !this.envLoader().hasSetNoClearTerminalOnReload(!enableAnsiColorsStdout());
    // execve will not reach on_exit; flush the compile cache here like
    // node's child does via AtExit(FlushCompileCache) on every restart.
    persistNow();
    flush();
    runRemovableBody2(
      () => {
        reloadProcess(shouldClearTerminal, mayReturn);
      },
      () => {
        absent("bun_removable_features::state::abort_for_removed_feature");
      },
      293,
    );
    didNotRestart();
  }

  /** Performs a hot reload: re-evaluates the entry point once any pending entry-point load settles. */
  reload(): void {
    if (this.hotReload === HotReload.Watch) {
      // Watch reload replaces the process: never defer on a pending
      // entry promise (node restarts regardless of child state).
      this.restartProcess(false);
      unreachable();
    }
    const p = this.getPendingInternalPromise();
    if (p !== null) {
      switch (jsPromiseStatus(p)) {
        case Status.Pending:
          this.hotReloadDeferred = true;
          return;
        case Status.Rejected:
          if (this.pendingInternalPromiseReportedAt !== this.hotReloadCounter) {
            this.hotReloadDeferred = true;
            return;
          }
          break;
        default:
          break;
      }
    }
    this.hotReloadDeferred = false;
    const shouldClearTerminal = !this.envLoader().hasSetNoClearTerminalOnReload(!enableAnsiColorsStdout());
    if (shouldClearTerminal) {
      flush();
      using unbuffered = disableBufferingScope();
      resetTerminalAll();
    }
    // The hook walks the VM's cron-job list and detaches each job from
    // the old global so the new global can re-register them post-reload.
    const hooks = runtimeHooks();
    if (hooks !== null) hooks.cronClearAllReload();
    // `JSGlobalObject::reload` drains microtasks + collects async + clears
    // the JSC module loader registry.
    unfailing(() => jsGlobalObjectReload(), ThrownJsError);
    // An unhandled error stops all timers. The next run starts them again, without those of the failed run.
    // On Windows they fire, error or not.
    const timersRan = this.timersRanAfterError;
    this.timersRanAfterError = false;
    const old = this.unhandledErrorCounter;
    this.unhandledErrorCounter = 0;
    let cancel: CancelHotRunTimers;
    if (old === 0) {
      cancel = CancelHotRunTimers.None;
    } else {
      this.hotRunFailed = true;
      this.exitHandler.exitCode = 0;
      if (timersRan) cancel = CancelHotRunTimers.Intervals;
      else cancel = CancelHotRunTimers.All;
    }
    const hooks2 = runtimeHooks();
    if (hooks2 !== null) hooks2.endHotRunTimers(this, cancel);
    this.hotReloadCounter = (this.hotReloadCounter + 1) >>> 0;
    // The first load has yet to start.
    const debugger2 = this.debugger_;
    if (debugger2 !== null && debugger2.mustBlockUntilConnected) return;
    // reload_entry_point() stores into pending_internal_promise whenever it returns a promise.
    const result = caught(() => this.reloadEntryPoint(this.getMain()), ThrownJscErrorError);
    if (result instanceof ThrownJscErrorError) {
      const err = result.error;
      caught(() => this.rejectFailedLoad(err), ThrownJsError);
    }
  }

  /** Sets the entry promise to a rejected promise when a load fails without returning one. */
  rejectFailedLoad(err: JscErrorError): JSObject {
    "use cold";
    let reason: JSValue | ThrownJsError;
    if (jsGlobalObjectHasException()) {
      reason = new ThrownJsError(JsError.Thrown);
    } else {
      const log = this.logMut();
      if (log !== null && log.hasErrors()) {
        const reason2 = caught(() => logToJs(log, "Failed to load"), ThrownJsError);
        log.reset();
        reason = reason2;
      } else {
        reason = jsGlobalObjectCreateErrorInstance(`Could not load the entry point: ${errorName(err)}`);
      }
    }
    let rejected: JSObject | ThrownJsError;
    if (!(reason instanceof ThrownJsError)) {
      rejected = jsPromiseRejectedPromise(reason);
    } else {
      const thrown = reason.error;
      rejected = caught((): JSObject => jsPromiseRejectedPromiseWithCaughtException(thrown), ThrownJsError);
    }
    if (rejected instanceof ThrownJsError) throw rejected;
    // The run loop reports the entry promise's rejection, so keep it out of the unhandled rejection tracker.
    jsPromiseSetHandled(rejected);
    this.setPendingInternalPromise(rejected);
    return rejected;
  }

  /** Ticks the event loop until no tasks keep it alive. */
  waitForTasks(): void {
    while (virtualMachineIsEventLoopAlive(this)) {
      this.eventLoop.tick();
      if (virtualMachineIsEventLoopAlive(this)) virtualMachineAutoTick(this);
    }
  }

  /**
   * Note: shares ~90% with `init`; the differences are (a) the
   * transpiler is built without `Config.configureTransformOptionsForBunVM`,
   * (b) `standaloneModuleGraph` is mandatory and propagated into the
   * resolver, (c) `configureLinkerWithAutoJSX(false)` instead of
   * `configureLinker()`. Rather than re-open-code the 80-line struct init,
   * we route through `init` and patch the deltas.
   */
  static initWithModuleGraph(log: Log | null, opts: Pinned<Options>): VirtualMachine {
    const graph = opts.graph!;
    const initOpts = pinned(
      new InitOptions(
        /* transformOptions */ opts.args.moved(),
        debuggerDefault(),
        opts.envLoader,
        graph,
        GlobalCache.disable,
        opts.smol,
        /* evalMode */ false,
        opts.isMainThread,
        opts.argv,
        /* workerPtr */ null,
        /* contextId */ null,
        /* miniMode */ opts.smol,
      ),
    );
    const vm = VirtualMachine.init(log, initOpts);
    vm.transpiler.resolver.standaloneModuleGraph = new StandaloneModuleGraphStandaloneModuleGraphAsStandaloneModuleGraph(graph);
    // Avoid reading from tsconfig.json & package.json when in standalone mode
    vm.transpiler.configureLinkerWithAutoJsx(false);
    const given = opts.smol;
    IS_SMOL_MODE[0] = given;
    return vm;
  }

  /** Creates a `VirtualMachine` configured for the bake (dev server) runtime. */
  static initBake(log: Log | null, opts: Pinned<Options>): VirtualMachine {
    const initOpts = pinned(
      new InitOptions(
        /* transformOptions */ opts.args.moved(),
        debuggerDefault(),
        opts.envLoader,
        /* graph */ null,
        GlobalCache.disable,
        opts.smol,
        /* evalMode */ false,
        opts.isMainThread,
        opts.argv,
        /* workerPtr */ null,
        /* contextId */ null,
        /* miniMode */ opts.smol,
      ),
    );
    // Note: shares the console / log / event-loop wiring with `init`;
    // the only delta is the global is created via `BakeCreateProdGlobal`
    // instead of `ZigGlobalObject__create`. Route through `init` then
    // swap the global.
    const vm = VirtualMachine.init(log, initOpts);
    const newGlobal = BakeCreateProdGlobal();
    vm.global = newGlobal;
    vm.jscVm = true;
    const loop = Loop.get();
    loop.internalLoopData = null;
    if (opts.smol) IS_SMOL_MODE[0] = true;
    return vm;
  }

  /**
   * Whether what is made of a file on disk is static code (`ResolvedSource.isStatic`). A standalone executable is
   * stored in itself, so to it a file on disk is not part of the program. A test run is compiled in place from such files.
   */
  static isFileOnDiskStatic(inStandaloneExecutable: boolean, path: Bytes): boolean {
    const runsTestsInPlace =
      isBunTest[0] && Bun__AOT__allowsCodeFromDisk() && codeGenerationFromStringsByFlags() !== CodeGenerationFromStrings.Strict;
    return (!inStandaloneExecutable || runsTestsInPlace) && !startsWithText(path, "data:");
  }

  /** Builds a `ResolvedSource` backed by a ref-counted copy of `code` interned in the VM's ref-string map. */
  refCountedResolvedSource(ast: PrintedAst, code: Bytes, specifier: CoreString, sourceUrl: Bytes): Pinned<ResolvedSource> {
    // refCountedString will panic if the code is empty
    if (code.length === 0) {
      const base = ResolvedSource.printed(ast, CoreString.default());
      return new ResolvedSource(
        base.sourceCode,
        specifier.createIfDifferent(sourceUrl),
        base.isCommonjsModule,
        base.cjsCustomExtensionIndex,
        base.jsvalueForExport,
        base.tag,
        base.alreadyBundled,
        base.dependsOnMoreThanSource,
      );
    }
    const source = CoreString.adoptWtfImpl(this.refCountedString(code).intoRaw());
    const base = ResolvedSource.printed(ast, source);
    return new ResolvedSource(
      base.sourceCode,
      specifier.createIfDifferent(sourceUrl),
      base.isCommonjsModule,
      base.cjsCustomExtensionIndex,
      base.jsvalueForExport,
      base.tag,
      base.alreadyBundled,
      base.dependsOnMoreThanSource,
    );
  }

  /** Interns `input` as Latin-1 for as long as the VM lives. */
  refCountedString(input: Bytes): ExternalShared<Pinned<WTFStringImplStruct>> {
    const hash = xxHash32Hash(0, input);
    const refStrings = this.refStrings;
    const entry: MapEntry<
      u32,
      ExternalShared<Pinned<WTFStringImplStruct>>,
      IdentityContext<u32>,
      typeof OfIdentityContextU32
    > = refStrings.entry(hash, identityContextCtxEql_U32);
    let externalShared: ExternalShared<Pinned<WTFStringImplStruct>>;
    switch (entry.kind) {
      case MapEntryKind.Occupied:
        externalShared = entry.value.get().clone();
        break;
      case MapEntryKind.Vacant: {
        if (input.length > maxLength()) throw new ThrownStringTooLong(true);
        const v = entry.value;
        const string_ = cloneLatin1(input).intoWtf();
        if (string_ === null) unreachable();
        const idx = v.map.getOrPutSlot_2(v.key, identityContextCtxEql_U32)[0];
        v.map.slots.room[idx] = [v.key, string_];
        const slot = v.map.slots.room[idx];
        if (slot === null) unreachable();
        externalShared = slot[1].clone();
        break;
      }
    }
    return externalShared;
  }

  /**
   * Note: `isAFilePath` is a runtime
   * arg to avoid duplicating the body for both monomorphizations.
   */
  resolve(
    ret: Pinned<ResolveFunctionResult>,
    specifier: Bytes,
    source: Bytes,
    isEsm: boolean,
    isAFilePath: boolean,
    globalCache: GlobalCache,
  ): void {
    // `Runtime.Runtime.Imports.{alt_name, Name}` are both `"bun:wrap"`
    // (see js_parser/runtime.rs).
    if (isText(basename(specifier), "bun:wrap")) {
      ret.path = letters("bun:wrap");
      return;
    }
    if (startsWith(specifier, NAMESPACE_WITH_COLON)) {
      ret.path = specifier;
      return;
    }
    if (startsWith(specifier, IMPORT_PATH)) {
      ret.path = specifier;
      return;
    }
    const result = Alias.get(specifier, Target.Bun, aliasCfg());
    if (result !== null) {
      ret.path = result.path;
      return;
    }
    if (this.moduleLoader.evalSource !== null && (endsWith(specifier, Z) || endsWith(specifier, RESOLVE_Z_1))) {
      ret.path = specifier;
      return;
    }
    const blobId = stripPrefix(specifier, "blob:");
    if (blobId !== null) {
      // `WebCore.ObjectURLRegistry` lives in `bun_runtime`; routed
      // through `RuntimeHooks.hasBlobUrl`.
      const hooks = runtimeHooks();
      const x = hooks !== null ? hooks.hasBlobUrl(blobId) : null;
      const has = x ?? false;
      if (has) {
        ret.path = specifier;
        return;
      }
      throw new ThrownJscErrorError({ kind: JscErrorErrorKind.ModuleNotFound });
    }
    const isSpecialSource = isSame(source, MAIN_FILE_NAME) || isMacroPath(source);
    let queryString = NOTHING;
    const ref = new Ref<Bytes>(queryString);
    const normalizedSpecifier = normalizeSpecifierForResolution(specifier, ref);
    queryString = ref.value;
    const topLevelDir = this.topLevelDir();
    const sourceToUse = !isSpecialSource ? (isAFilePath ? dirWithTrailingSlash(PathName.init(source)) : source) : topLevelDir;
    const isShared =
      this.transpiler.options.defersRequires &&
      this.transpiler.resolver.customDirPaths === null &&
      this.transpiler.options.macroRemap.inner.count() === 0 &&
      !this.findsEntryPointsByPath &&
      this.hasMutatedBuiltInExtensions === 0 &&
      this.commonjsCustomExtensions.inner.len() === 0 &&
      isAbsolute(sourceToUse);
    const shared: Pinned<Buf> | null = isShared ? newSharedResolution(sourceToUse, normalizedSpecifier, isEsm) : null;
    const path: Bytes | null = shared !== null ? sharedResolutionGet(shared) : null;
    if (path !== null) {
      ret.path = path;
      ret.queryString = queryString;
      return;
    }
    // A `loop`
    // returning the resolver result; `retryOnNotFound` is consumed on
    // the first miss.
    let retryOnNotFound = isAbsolute(sourceToUse);
    const bustDirCache = (dir: Bytes): boolean => {
      return this.transpiler.resolver.bustDirCache(dir);
    };
    let result2: Pinned<Result>;
    outer: for (;;) {
      const importKind = isEsm ? ImportKind.Stmt : ImportKind.Require;
      const r = resolveAndAutoInstall(this.transpiler.resolver, sourceToUse, normalizedSpecifier, importKind, globalCache);
      switch (r.kind) {
        case ResultUnionKind.Success:
          result2 = r.value;
          break outer;
        case ResultUnionKind.Failure:
          throw new ThrownJscErrorError(errorFromResolverErrorError(r.value));
        case ResultUnionKind.NotFound: {
          // Not found on disk. Look it up in the executable.
          const t = this.transpiler;
          const old = t.resolver.resolvesForCodeFromDisk;
          t.resolver.resolvesForCodeFromDisk = false;
          if (old) continue;
          if (!retryOnNotFound) {
            const chai = this.resolveChaiNextToVitest(normalizedSpecifier, sourceToUse, importKind);
            if (chai !== null) {
              result2 = chai;
              break outer;
            }
            throw new ThrownJscErrorError({ kind: JscErrorErrorKind.ModuleNotFound });
          }
          retryOnNotFound = false;
          const path = pathOfSpecifier(normalizedSpecifier, importKind);
          const bustParentFrom = (base: Bytes): boolean => {
            const parts = cowDeref_U8s(path);
            const self = pinned(GenericPath.resolve([topLevelDir, base, parts, letters("..")]));
            return bustDirCache(self.asSlice());
          };
          let busted: boolean;
          if (isAbsolute(normalizedSpecifier)) {
            // `loadAsFile` caches the listing under the specifier's own slashes, so bust that key too.
            const asSpelled = dirnameOrRoot(normalizedSpecifier);
            busted = either(bustDirCache(asSpelled), bustParentFrom(sourceToUse));
          } else {
            let bustedWorkingDirectory: boolean = false;
            // The folder of a module of an executable stands for a folder on disk, and that is where the resolver has looked.
            const isInExecutable = isBunStandaloneFilePath(sourceToUse);
            const graph = this.standaloneModuleGraph;
            let folderOnDisk: Pinned<Buf> | null;
            if (graph !== null && isInExecutable) {
              const root = rootOnDisk(graph);
              const base = root !== null ? root.bytes() : topLevelDir;
              const list = pinned(directoriesOfImporter(graph, sourceToUse, base));
              const folders = new Pulled<Pinned<Buf>>(vecOf<Pinned<Buf>>(list.all()).all());
              const t = this.transpiler;
              let found: Pinned<Buf> | null = null;
              while (!!folders.has()) {
                const it = folders.take();
                if (t.resolver.readDirInfoIgnoreError(it.bytes()) !== null) {
                  found = it;
                  break;
                }
              }
              // From there the resolver has gone on to the working directory.
              if (found !== null) bustedWorkingDirectory = bustParentFrom(topLevelDir);
              folderOnDisk = found ?? Buf.of(topLevelDir);
            } else {
              folderOnDisk = null;
            }
            busted = bustParentFrom(folderOnDisk !== null ? folderOnDisk.bytes() : sourceToUse) || bustedWorkingDirectory;
          }
          // Only re-query if we previously had something cached.
          if (busted) continue;
          throw new ThrownJscErrorError({ kind: JscErrorErrorKind.ModuleNotFound });
        }
      }
    }
    if (!virtualMachineRunsMacros(this))
      this.hasAnyMacroRemappings = this.hasAnyMacroRemappings || this.transpiler.options.macroRemap.inner.count() > 0;
    ret.queryString = queryString;
    const resultPath = result2.pathConst();
    if (resultPath === null) throw new ThrownJscErrorError({ kind: JscErrorErrorKind.ModuleNotFound });
    ret.path = resultPath.text;
    if (shared !== null) sharedResolutionSet(shared, ret.path);
    if (this.findsEntryPointsByPath) {
      const entry = findEntryPointBySourcePath(ret.path);
      if (entry !== null) ret.path = moduleKey(entry);
    }
  }

  /** `import { assert } from "vitest"` imports "chai". pnpm links it next to vitest, not into the project's node_modules. */
  resolveChaiNextToVitest(specifier: Bytes, sourceDir: Bytes, kind: ImportKind): Pinned<Result> | null {
    if (!isText(specifier, "chai") || !this.transpiler.options.rewriteJestForTests) return null;
    const resolve = (dir: Bytes, name: Bytes): Pinned<Result> | null => {
      const globalCache = GlobalCache.disable;
      const found = resolveAndAutoInstall(this.transpiler.resolver, dir, name, kind, globalCache);
      if (found.kind === ResultUnionKind.Success) return found.value;
      return null;
    };
    const vitest = resolve(sourceDir, letters("vitest/package.json"));
    if (vitest === null) return null;
    const pathConst = vitest.pathConst();
    if (pathConst === null) return null;
    const vitestDir = dirWithTrailingSlash(PathName.init(pathConst.text));
    return resolve(vitestDir, letters("chai"));
  }

  /** Whether the importing module at `source` is a file that the executable loaded from disk. */
  isCodeFromDisk(source: Bytes): boolean {
    const graph = this.standaloneModuleGraph;
    const program = graph !== null ? graph.standaloneModuleGraphCompiledProgram() : null;
    return (
      program !== null &&
      program.allowsCodeFromDisk &&
      !program.preservesSourcePaths &&
      isAbsolute(source) &&
      !isBunStandaloneFilePath(source)
    );
  }

  static resolveWithoutOnResolve<IS_A_FILE_PATH extends Exact<boolean>>(
    specifier: CoreString,
    source: CoreString,
    queryString: CoreString | null,
    mode: ResolveMode,
    globalCache: GlobalCache,
    isAFilePath: IS_A_FILE_PATH,
  ): CoreString | ThrownJSValue {
    // `data:` URLs carry the module source inline and never touch the
    // filesystem, so the path-length cap does not apply to them.
    if (isAFilePath && specifier.getLength() > MAX_LEN && !specifier.startsWithAscii(letters("data:"))) {
      const specifierUtf8 = specifier.toUtf8();
      const sourceUtf8 = source.toUtf8();
      const importKind = resolveModeImportKind(mode);
      const printed = pinned(
        ResolveMessage.fmt(
          utf8BytesSlice(specifierUtf8),
          utf8BytesSlice(sourceUtf8),
          { kind: JscErrorErrorKind.Sys, value: SystemErrno.ENAMETOOLONG },
          importKind,
        ),
      );
      const data = rangeData(null, RANGE_NONE, printed);
      const msg = new Msg(Kind0.Err, data, { kind: MetadataKind.Build }, /* notes */ [], /* redactSensitiveInformation */ false);
      return new ThrownJSValue(jscResolveMessageCreate(msg, utf8BytesSlice(sourceUtf8)));
    }
    const result = ResolveFunctionResult.default();
    const jscVm = bunVm();
    // Bare/`node:` builtins: answer from the alias table before paying for UTF-8 copies and the resolver.
    // (Alias names are ASCII, so the Latin-1 bytes are the UTF-8 bytes whenever they can match.)
    if (specifier.is8bit()) {
      const hardcoded = Alias.get(specifier.latin1(), Target.Bun, aliasCfg());
      if (hardcoded !== null)
        return mode === ResolveMode.RequireResolve && hardcoded.nodeBuiltin ? specifier.clone() : CoreString.static(hardcoded.path);
    }
    const specifierUtf8 = specifier.toUtf8();
    const sourceUtf8 = source.toUtf8();
    const hardcoded = Alias.get(utf8BytesSlice(specifierUtf8), Target.Bun, aliasCfg());
    if (hardcoded !== null)
      return mode === ResolveMode.RequireResolve && hardcoded.nodeBuiltin ? specifier.clone() : CoreString.static(hardcoded.path);
    // Node's `--expose-internals`.
    if (exposedInternalTag(utf8BytesSlice(specifierUtf8)) !== null) return specifier.clone();
    // (One letter is a Windows drive.)
    if (jsGlobalObjectHasPlugins()) {
      const loadNamespaceAndPath = onLoadNamespaceAndPath(utf8BytesSlice(specifierUtf8));
      if (loadNamespaceAndPath !== null && loadNamespaceAndPath[0].length > 1 && jsGlobalObjectHasOnLoad(utf8BytesSlice(specifierUtf8)))
        return specifier.clone();
    }
    // Swap in a fresh log so resolver errors don't pollute the VM's main log.
    // `vm.log` is set in `init` and never cleared.
    const oldLog = jscVm.log!;
    const oldTranspilerLog = jscVm.transpiler.log;
    const log = Log.default2();
    const logPtr: Log | null = log;
    jscVm.log = logPtr;
    jscVm.transpiler.setLog(logPtr);
    const pm = jscVm.transpiler.resolver.packageManager;
    if (pm !== null) (pm as PackageManagerAsAutoInstaller).it.log = logPtr;
    // Note: the restore must fire on every exit
    // (including `?` from `ResolveMessage.create` below), so the VM's
    // `log` cannot be left pointing at the dropped stack `log`.
    using restore = pinned(new RestoreLog(jscVm, oldLog, oldTranspilerLog));
    if (mode === ResolveMode.Esm) {
      const isFromDisk = jscVm.isCodeFromDisk(utf8BytesSlice(sourceUtf8));
      jscVm.transpiler.resolver.resolvesForCodeFromDisk = isFromDisk;
    }
    const resolveResult = failureOf(
      () =>
        jscVm.resolve(
          result,
          utf8BytesSlice(specifierUtf8),
          normalizeSource(utf8BytesSlice(sourceUtf8)),
          resolveModeIsEsm(mode),
          isAFilePath,
          globalCache,
        ),
      ThrownJscErrorError,
    );
    if (mode === ResolveMode.Esm) jscVm.transpiler.resolver.resolvesForCodeFromDisk = false;
    if (resolveResult instanceof ThrownJscErrorError) {
      const err = resolveResult.error;
      const importKind = resolveModeImportKind(mode);
      // Find a `.resolve`-metadata msg if the log has one.
      const all = log.msgs.all();
      const resolveMsgIndex = positionFrom(0, all.length, i => {
        const m = all[i];
        return m.metadata.kind === MetadataKind.Resolve;
      });
      let msg: Msg;
      if (resolveMsgIndex !== null) {
        msg = log.msgs.room[resolveMsgIndex].clone();
      } else {
        const printed = pinned(ResolveMessage.fmt(utf8BytesSlice(specifierUtf8), utf8BytesSlice(sourceUtf8), err, importKind));
        const data = rangeData<Pinned<Buf>>(null, RANGE_NONE, printed.clone());
        const metadata: Metadata = {
          kind: MetadataKind.Resolve,
          value: new MetadataResolve(babyStringIn(printed.bytes(), utf8BytesSlice(specifierUtf8)), importKind),
        };
        msg = new Msg(Kind0.Err, data, metadata, /* notes */ [], /* redactSensitiveInformation */ false);
      }
      // `log` dies with this frame. Deduplicated: `_resolve`'s retry can log a failure twice.
      const old = msg.notes;
      msg.notes = [];
      const notes = pinned(vecOf(old));
      const msgs = log.msgs.all();
      for (let i = 0; i < msgs.length; i++) {
        const logged = msgs[i];
        const holds = resolveMsgIndex === i || !(logged.kind === Kind0.Err || logged.kind === Kind0.Warn);
        if (holds || notes.all().some(x => isSame(cowDeref_U8s(x.text), cowDeref_U8s(logged.data.text)))) continue;
        notes.push(logged.data.clone());
      }
      // The message is that of `bun run`, which finds the file beside the importer. What helps here is another thing.
      const importer = normalizeSource(utf8BytesSlice(sourceUtf8));
      const folder = isAFilePath ? dirWithTrailingSlash(PathName.init(importer)) : importer;
      if (jscVm.transpiler.resolver.looksInExecutableAlone(folder, utf8BytesSlice(specifierUtf8))) {
        notes.push(new Data({ kind: CowKind.Borrowed, value: IT_ISN_T }, null));
      }
      msg.notes = notes.all();
      return new ThrownJSValue(jscResolveMessageCreate(msg, utf8BytesSlice(sourceUtf8)));
    }
    if (queryString !== null) queryString.become(cloneUtf8(result.queryString));
    return cloneUtf8(result.path);
  }

  /** Deletes the synthetic main-entry module from the module registry. */
  clearEntryPoint(): void {
    if (this.getMain() === null) return;
    const str = EncodedSlice.latin1(MAIN_FILE_NAME);
    jsGlobalObjectDeleteModuleRegistryEntry(str);
  }

  /** Whether the per-test-isolation source provider cache is active. */
  useIsolationSourceProviderCache(): boolean {
    "use inline";
    return this.testIsolationEnabled && !(BUN_FEATURE_FLAG_DISABLE_ISOLATION_SOURCE_CACHE.get() ?? false);
  }

  hasGlobalsOfVitest(): boolean {
    "use inline";
    const options = this.transpiler.options;
    return options.vitestGlobals || options.testFileImportsVitest;
  }

  /** Resets entry-point state and re-loads `entryPath` for the test runner, returning the load promise. */
  reloadEntryPointForTestRunner(entryPath: Bytes): JSObject {
    const entryPath2 = entryModuleKey(entryPath);
    this.hasLoaded = runsInPlace() && isCompiledModule(entryPath2);
    this.setMain(entryPath2);
    const value = CoreString.EMPTY();
    this.mainResolvedPath.swapWith(value);
    const value2 = Optional.default2();
    this.overriddenMain.swapWith(value2);
    if (this.testIsolationState.sharesGlobal) Bun__Process__resetArgv();
    failureOf(() => virtualMachineEnsureDebugger(this, true), ThrownJscErrorError);
    if (!this.transpiler.options.disableTranspilation) {
      const hooks = runtimeHooks();
      if (hooks !== null) return hooks.loadPreloads(this, AfterPreloads.TestFile);
    }
    return this.loadTestFile();
  }

  loadTestFile(): JSObject {
    // After the preloads, so the modules they loaded still count as loaded by a preload.
    JSMockDidBeginTestFile();
    const main = this.getMain()!;
    const mainStr = stringViewFromBytes(main);
    const promise2 = jsModuleLoaderResolveAndLoadAndEvaluateModule(mainStr);
    let promise: JSObject;
    if (promise2 !== null) {
      promise = promise2;
    } else {
      // Not resolving is this file's failure, like not loading.
      const rejected = viaJsError(() => jsPromiseRejectedPromiseWithCaughtException(JsError.Thrown));
      // Like the loader's: whoever loads the file reports it, not the rejection tracker.
      jsPromiseSetHandled(rejected);
      promise = rejected;
    }
    this.setPendingInternalPromise(promise);
    return promise;
  }

  /** Waits for `pendingInternalPromise` to settle. If it never can, replaces it with a rejected promise and returns that. */
  waitForTestRunnerLoad(file: Bytes): JSObject | null {
    // pending_internal_promise can change if hot module reloading is enabled
    let waited: true | ThrownTopLevelWaitError;
    try {
      this.eventLoop.waitAtTopLevel(() => {
        const jsPromise = this.getPendingInternalPromise();
        return jsPromise === null || jsPromiseStatus(jsPromise) !== Status.Pending;
      });
      waited = true;
    } catch (e) {
      if (!(e instanceof ThrownTopLevelWaitError)) throw e;
      waited = e;
    }
    if (!(waited instanceof ThrownTopLevelWaitError && waited.error === TopLevelWaitError.NothingLeft)) return null;
    const nothingLeft = waited.error;
    let module: string;
    if (this.isInPreload) {
      virtualMachineEndPreloads(this);
      module = "A preload";
    } else {
      module = displayed(quote(file));
    }
    const notes = BunEvictUnfinishedModules();
    const rejected = jsPromiseRejectedPromise(
      jsGlobalObjectCreateErrorInstance(
        `${module} never finished loading\nnote: ${formatted(f => topLevelWaitErrorFmt(nothingLeft, f))}${formatted(f => notes.fmt2(f))}`,
      ),
    );
    // The caller reports it, so keep it away from the unhandled-rejection tracker.
    jsPromiseSetHandled(rejected);
    this.setPendingInternalPromise(rejected);
    return rejected;
  }

  /** Loads a test-file entry point and waits for the load promise to settle. */
  loadEntryPointForTestRunner(entryPath: Bytes): JSObject {
    const promise = this.reloadEntryPointForTestRunner(entryPath);
    if (!this.isWatcherEnabled() && jsPromiseStatus(promise) === Status.Rejected) return promise;
    const rejected = this.waitForTestRunnerLoad(entryPath);
    if (rejected !== null) return rejected;
    // Pre-arm the waker so this settled-promise tick cannot park (#36450).
    this.wakeup();
    virtualMachineAutoTick(this);
    return this.getPendingInternalPromise()!;
  }

  setProcessCwd(to: Bytes): void {
    const fs = this.fs();
    chdir(to);
    const buf = pinned(pathBufferPoolGet());
    try {
      const cwd2 = caught(() => getcwdZ(buf.buf), ThrownSysErrorError);
      if (cwd2 instanceof ThrownSysErrorError) {
        const err = cwd2.error;
        let result2: true | ThrownSysErrorError;
        try {
          const self = pinned(GenericPath.fromU8(fs.topLevelDir()));
          chdir(self.asSlice());
          result2 = true;
        } catch (e) {
          if (!(e instanceof ThrownSysErrorError)) throw e;
          result2 = e;
        }
        throw new ThrownSysErrorError(err);
      }
      const cwd = pinned(GenericPath.fromU8(cwd2));
      cwd.pushTrailingSepHeapBackend();
      fs.setTopLevelDir(VirtualMachine.internCwd(fs, cwd.asSlice()));
      return;
    } finally {
      buf.drop();
    }
  }

  /**
   * Returns a `'static` copy of `cwd`. Other threads keep slices of the cwd, so a published one
   * is never overwritten or freed.
   */
  static internCwd(fs: Pinned<FileSystem>, cwd: Bytes): Bytes {
    takeLock();
    if (CACHE.value === null) CACHE.value = ZigHashMapHashMap.default2(OfAutoHashContext25);
    const cache = CACHE.value;
    const keyValue = cache.getKeyValue(cwd);
    if (keyValue !== null) {
      const interned = keyValue[0];
      return interned;
    }
    const interned = handleOom(dirnameStoreAppend(true, cwd));
    cache.insertTrue(interned, true, autoHashContextCtxEql_U8s);
    return interned;
  }

  static printStackTrace(writer: Write, trace: ZigStackTrace, allowAnsiColors: boolean): void {
    const stack = trace.frames;
    if (stack.length === 0) return;
    const vm = virtualMachineGet();
    const origin = vm.isFromDevserver ? vm.origin : null;
    const dir = vm.topLevelDir();
    for (const frame of stack) {
      const fileSlice = frame.sourceUrl.toUtf8();
      const funcSlice = frame.functionName.toUtf8();
      const file = utf8BytesSlice(fileSlice);
      const func = utf8BytesSlice(funcSlice);
      if (file.length === 0 && func.length === 0) continue;
      // Format into a scratch `String` to probe whether the formatter
      // emits anything.
      let probe: string = "";
      probe = probe + `${displayed(frame.nameFormatter(false))}`;
      const hasName = probe !== "";
      // Route through `prettyFmt!` with a local wrapper that
      // dispatches on the runtime `allowAnsiColors` flag.
      if (hasName && !frame.position.isInvalid()) {
        viaError(() =>
          writer.writeFmt(
            tinted(
              allowAnsiColors,
              c =>
                `${c.r}      ${c.d}at ${c.r}${displayed(frame.nameFormatter(allowAnsiColors))}${c.d} (${c.r}${displayed(frame.sourceUrlFormatter(dir, origin, LineColumn.Include, allowAnsiColors))}${c.d})${c.r}\n`,
            ),
          ),
        );
      } else if (!frame.position.isInvalid()) {
        viaError(() =>
          writer.writeFmt(
            tinted(
              allowAnsiColors,
              c => `${c.r}      ${c.d}at ${c.r}${displayed(frame.sourceUrlFormatter(dir, origin, LineColumn.Include, allowAnsiColors))}\n`,
            ),
          ),
        );
      } else if (hasName) {
        viaError(() =>
          writer.writeFmt(
            tinted(allowAnsiColors, c => `${c.r}      ${c.d}at ${c.r}${displayed(frame.nameFormatter(allowAnsiColors))}${c.d}\n`),
          ),
        );
      } else {
        viaError(() =>
          writer.writeFmt(
            tinted(
              allowAnsiColors,
              c =>
                `${c.r}      ${c.d}at ${c.r}${displayed(frame.sourceUrlFormatter(dir, origin, LineColumn.Include, allowAnsiColors))}${c.d}\n`,
            ),
          ),
        );
      }
    }
  }

  static printErrorNameAndMessage(
    name: CoreString,
    message: CoreString,
    isBrowserError: boolean,
    optionalCode: Bytes | null,
    writer: Write,
    allowAnsiColor: boolean,
    errorDisplayLevel: ErrorDisplayLevel,
  ): void {
    if (isBrowserError) viaError(() => writer.writeAll(letters("\u001b[31mfrontend\u001b[0m ")));
    if (!name.isEmpty() && !message.isEmpty()) {
      let displayName: CoreString;
      let displayMessage: CoreString;
      if (name.eqAscii(letters("Error"))) {
        block: {
          if (optionalCode !== null) {
            if (isAllAscii(optionalCode)) {
              let hasPrefix: boolean;
              if (message.isUtf16()) {
                const msgChars = message.utf16();
                const holds =
                  msgChars.length > optionalCode.length + 2 + 1 &&
                  holdsFor(Math.min(optionalCode.length, msgChars.length), count =>
                    allFrom(0, count, i => optionalCode[i] === msgChars[i]),
                  );
                hasPrefix = holds && msgChars[optionalCode.length] === 58 && msgChars[optionalCode.length + 1] === 32;
              } else {
                const msgChars = message.latin1();
                hasPrefix =
                  msgChars.length > optionalCode.length + 2 + 1 &&
                  isSame(msgChars.subarray(0, optionalCode.length), optionalCode) &&
                  msgChars[optionalCode.length] === ch(":") &&
                  msgChars[optionalCode.length + 1] === ch(" ");
              }
              if (hasPrefix) {
                displayName = stringViewFromBytes(optionalCode);
                displayMessage = message.substring(optionalCode.length + 2);
                break block;
              }
            }
          }
          displayName = STRING_VIEW_EMPTY();
          displayMessage = newStringView(message);
        }
      } else {
        displayName = newStringView(name);
        displayMessage = newStringView(message);
      }
      try {
        const formatter = new Formatter();
        errorDisplayLevelFormatter(errorDisplayLevel, displayName, allowAnsiColor, Colon.IncludeColon).fmt(formatter);
        const formatter2 = new Formatter();
        displayMessage.fmt(formatter2);
        writer.writeFmt(tinted(allowAnsiColor, c => `${formatter.text}${c.b}${formatter2.text}${c.r}\n`));
      } catch (e) {
        if (!(e instanceof ThrownErrorError)) throw e;
        throw new ThrownJscErrorError(errorFromErrorError(e.error));
      }
    } else if (!name.isEmpty()) {
      viaError(() =>
        writer.writeFmt(`${displayed(errorDisplayLevelFormatter(errorDisplayLevel, name, allowAnsiColor, Colon.IncludeColon))}\n`),
      );
    } else if (!message.isEmpty()) {
      viaError(() =>
        writer.writeFmt(
          tinted(
            allowAnsiColor,
            c =>
              `${displayed(errorDisplayLevelFormatter(errorDisplayLevel, CoreString.EMPTY(), allowAnsiColor, Colon.IncludeColon))}${c.b}${formatted(f => message.fmt2(f))}${c.r}\n`,
          ),
        ),
      );
    } else {
      viaError(() =>
        writer.writeFmt(
          `${displayed(errorDisplayLevelFormatter(errorDisplayLevel, CoreString.EMPTY(), allowAnsiColor, Colon.ExcludeColon))}\n`,
        ),
      );
    }
  }

  /** Looks up the source-map mapping for `path` at `line:column`. */
  resolveSourceMapping(path: Bytes, line: Ordinal, column: Ordinal, sourceHandling: SourceContentHandling): Lookup | null {
    const lookup = this.sourceMappings.resolveMapping(path, line, column, sourceHandling);
    if (lookup !== null) return lookup;
    const standaloneModuleGraph = this.standaloneModuleGraph;
    if (standaloneModuleGraph === null) return null;
    const file = standaloneModuleGraph.find(path);
    if (file === null) return null;
    const map = file.loadSourcemap();
    if (map === null) return null;
    this.sourceMappings.putParsed(path, map);
    const mapping = map.findMapping(line, column);
    if (mapping === null) return null;
    return new Lookup(mapping, map, null);
  }
}

export class TestIsolationState implements Value {
  constructor(
    public savedCwd: Bytes | null,
    /**
     * The time zone the test runner applied at startup (`TZ`, default
     * `Etc/UTC`). Empty means no override (local time). With `--isolate`, re-applied
     * after every file so a `process.env.TZ` write stays with the file that made it.
     */
    public timeZone: Bytes | null,
    /**
     * The proxy env keys as the env map held them at startup, restored after
     * every file. See `rareData::ProxyEnvSnapshot`.
     */
    public proxyEnv: Pinned<ProxyEnvSnapshot> | null,
    /**
     * The synthetic allocation limit at startup, restored after every file.
     * `setSyntheticAllocationLimitForTesting` lowers it process-wide.
     */
    public syntheticAllocationLimit: usize | null,
    /** `--isolate=modules`: all files share one global object, and each gets its own `Bun.ModuleGraph`. */
    public sharesGlobal: boolean,
    /** The context of the running file's graph. Its callbacks run in this context. */
    public fileContext: u32,
    /**
     * What the outgoing file gives back once its realm is retired. See
     * `VirtualMachine.release_at_retirement`.
     */
    readonly atRetirement: Inline<Pinned<Vec<() => void>>>,
  ) {}

  moved(): TestIsolationState {
    return new TestIsolationState(
      this.savedCwd,
      this.timeZone,
      this.proxyEnv,
      this.syntheticAllocationLimit,
      this.sharesGlobal,
      this.fileContext,
      this.atRetirement.moved(),
    );
  }

  become(this: Pinned<TestIsolationState>, other: TestIsolationState): void {
    this.savedCwd = other.savedCwd;
    this.timeZone = other.timeZone;
    this.proxyEnv = other.proxyEnv;
    this.syntheticAllocationLimit = other.syntheticAllocationLimit;
    this.sharesGlobal = other.sharesGlobal;
    this.fileContext = other.fileContext;
    this.atRetirement.become(other.atRetirement);
  }

  static default(): Pinned<TestIsolationState> {
    "use inline";
    return new TestIsolationState(
      /* savedCwd */ jsCellDefault<Bytes | null>(optionBoxU8sDefault),
      /* timeZone */ null,
      /* proxyEnv */ null,
      /* syntheticAllocationLimit */ null,
      /* sharesGlobal */ false,
      /* fileContext */ 0,
      /* atRetirement */ jsCellDefault2<Pinned<Vec<() => void>>>(vecBoxFnDefault),
    );
  }
}

/**
 * The `bun build --compile` executable's embedded module graph, if this
 * process is one: set when the first VM is created with it, the same for
 * every VM after.
 */
const STANDALONE_MODULE_GRAPH: Lasting<(Pinned<StandaloneModuleGraph> | null)[]> = only<Pinned<StandaloneModuleGraph> | null>(null);

/** See `STANDALONE_MODULE_GRAPH`. Any thread. */
export function standaloneModuleGraph(): Pinned<StandaloneModuleGraph> | null {
  return STANDALONE_MODULE_GRAPH[0] ?? null;
}

export const enum GCLevel {
  None,
  Mild,
  Aggressive,
}

export class UnhandledRejectionScope implements Value {
  constructor(
    readonly ctx: unknown | null,
    readonly onUnhandledRejection: (a: VirtualMachine, b: JSValue) => void,
    readonly count: usize,
  ) {}

  withApply(vm: VirtualMachine): void {
    "use inline";
    vm.onUnhandledRejection = this.onUnhandledRejection;
    vm.onUnhandledRejectionCtx = this.ctx;
    vm.unhandledErrorCounter = this.count;
  }
}

const MAIN_THREAD_VM: Lasting<(VirtualMachine | null)[]> = only<VirtualMachine | null>(null);

let VIRTUAL_MACHINE_VM_HERE: PerThread<Gc<Ref<VirtualMachine | null | undefined>> | null> = null;
export function VM(): Gc<Ref<VirtualMachine | null | undefined>> {
  return (VIRTUAL_MACHINE_VM_HERE ??= boxed(undefined));
}

let IS_MAIN_THREAD_VM_HERE: PerThread<Gc<Ref<boolean>> | null> = null;
export function IS_MAIN_THREAD_VM(): Gc<Ref<boolean>> {
  return (IS_MAIN_THREAD_VM_HERE ??= boxed(false));
}

const IS_SMOL_MODE: Lasting<boolean[]> = only<boolean>(false);

export class ExitHandler implements Value {
  constructor(
    public exitCode: u8,
    /** `bun test` sets this at the end of a run unless `node:test` APIs were used: jest and vitest never fire a test file's `process.on('exit')` listeners. */
    public skipExitListeners: boolean,
    /**
     * `process.exit()`, a fatal error or the end of a `bun test` run, as opposed to the event loop running dry.
     * See `VirtualMachine.exit_tears_down_napi_envs`.
     */
    public requested: boolean,
  ) {}

  moved(): ExitHandler {
    return new ExitHandler(this.exitCode, this.skipExitListeners, this.requested);
  }

  become(this: Pinned<ExitHandler>, other: ExitHandler): void {
    this.exitCode = other.exitCode;
    this.skipExitListeners = other.skipExitListeners;
    this.requested = other.requested;
  }

  static default(): Pinned<ExitHandler> {
    return new ExitHandler(0, false, false);
  }

  static dispatchOnBeforeExit(vm: VirtualMachine): void {
    const exitCode = vm.exitHandler.exitCode;
    let result: true | ThrownJsError;
    try {
      fromJsHostCallGeneric_UnitFn(() => {
        Process__dispatchOnBeforeExit(exitCode);
      });
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      result = e;
    }
  }
}

const MAIN_FILE_NAME: Bytes = bytesOf("bun:main");

/**
 * Instead of storing timestamp as a i128, we store it as a u64.
 * We subtract the timestamp from Jan 1, 2000 (Y2K)
 */
const ORIGIN_RELATIVE_EPOCH: Wide = new Wide(0xd234ccf52430000n, 0n);

/**
 * RAII guard returned by `VirtualMachine.autoGcOnDrop`. Calls
 * `VirtualMachine.autoGarbageCollect` when dropped.
 */
class AutoGcOnDrop implements Value {}

function virtualMachineDefaultOnUnhandledRejection(this_: VirtualMachine, value: JSValue): void {
  const onUnhandledRejectionExceptionList = this_.onUnhandledRejectionExceptionList;
  const list: Pinned<Vec<JsException>> | null = onUnhandledRejectionExceptionList !== null ? onUnhandledRejectionExceptionList : null;
  virtualMachineRunErrorHandler(this_, value, list);
}

/** Which of its timers a `--hot` run takes with it. */
export const enum CancelHotRunTimers {
  None,
  /** A `setTimeout` may be the next step of an earlier run's loop. */
  Intervals,
  All,
}

/** What to load once the preloads have loaded. */
export const enum AfterPreloads {
  Main,
  TestFile,
  Nothing,
}

/** In the order of the discriminants. */
export const AFTER_PRELOADS_ALL: [AfterPreloads, AfterPreloads, AfterPreloads] = [
  AfterPreloads.Main,
  AfterPreloads.TestFile,
  AfterPreloads.Nothing,
];

export class RuntimeHooks implements Value {
  unused: u8 = 0;

  constructor(
    /**
     * `bun.api.Timer.All.init()` + `Body.Value.HiveAllocator.init()` +
     * `configureDebugger()` — everything `init()` does that names a
     * `bun_runtime` type. Called once, before the global object exists.
     */
    readonly initRuntimeState: (a: VirtualMachine, b: Pinned<InitOptions>) => unknown,
    /** Starts the `--preload` scripts. The promise covers them and `then`. */
    readonly loadPreloads: (a: VirtualMachine, b: AfterPreloads) => JSObject,
    /** `ObjectURLRegistry` lookup. Registry lives in `webcore`. */
    readonly hasBlobUrl: (a: Bytes) => boolean,
    /** `moduleKeys::nameOfText` of the text behind an object URL. */
    readonly nameTextOfBlobUrl: (a: Bytes, b: VirtualMachine) => Pinned<Buf> | null,
    /**
     * `blob()` of a `Response` or `Request`. If
     * `value` downcasts to a `Response` or `Request` (both live in
     * `webcore`), return its body Blob wrapped in a resolved
     * Promise; `Ok(None)` to fall through to the `Blob`/`BuildMessage`/
     * `ResolveMessage` arms in `Macro.Conversion.visit`.
     */
    readonly bodyMixinGetBlob: (a: JSValue) => JSValue | null,
    /** Stops the in-process cron jobs. The reloaded script registers them again. */
    readonly cronClearAllReload: () => void,
    /** A `--hot` run ends, before `hotReloadCounter` moves on. The timers of the runs before it are kept. */
    readonly endHotRunTimers: (a: VirtualMachine, b: CancelHotRunTimers) => void,
  ) {}
}

function getOriginTimestamp(): u64 {
  // Subtract the Y2K epoch so the timestamp fits in a u64 (nanoseconds).
  const wide = new Wide(0n, 0n);
  let now: Wide;
  try {
    const falseNanoseconds = nanoseconds(false);
    if (!(falseNanoseconds >= UNIX_EPOCH)) throw new ThrownSystemTimeError(true);
    now = new Wide(falseNanoseconds - UNIX_EPOCH, 0n);
  } catch (e) {
    if (!(e instanceof ThrownSystemTimeError)) throw e;
    now = wide;
  }
  const sub = now.sub(ORIGIN_RELATIVE_EPOCH);
  const wide2 = new Wide(0n, 0n);
  return ((wide2.isLess(sub) ? -1 : bitOf(sub.isLess(wide2))) < 0 ? sub : wide2).low;
}

const MAIN_HEAP: Lasting<(true | null)[]> = only<true | null>(newOnce<true>());

/**
 * Synthesize a JS `BuildMessage` / `ResolveMessage` / `AggregateError` from
 * the parser `log` for a failed fetch, so the import promise rejects with a
 * real Error instead of `undefined`.
 */
export function processFetchLog(specifier: CoreString, referrer: CoreString, log: Log, err: JscErrorError): JSValue {
  // Helper: on error, swap in the pending exception value.
  const take = (r: JSValue | ThrownJsError): JSValue => {
    try {
      if (r instanceof ThrownJsError) throw r;
      return r;
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      return jsGlobalObjectTakeException(e.error);
    }
  };
  // `ResolveMessage.create` takes raw `&[u8]` and stores them verbatim, so
  // we must convert to UTF-8 here.
  const referrerUtf8 = referrer.toUtf8();
  const msgToJs = (msg: Msg): JSValue => {
    const metadata = msg.metadata;
    const x =
      metadata.kind === MetadataKind.Build || metadata.kind === MetadataKind.TypeScript
        ? caught(() => jscBuildMessageCreate(msg), ThrownJsError)
        : caught(() => jscResolveMessageCreate(msg, utf8BytesSlice(referrerUtf8)), ThrownJsError);
    return take(x);
  };
  const x = log.msgs.length;
  if (x === 0) {
    const data = rangeData<Pinned<Buf>>(
      null,
      RANGE_NONE,
      Buf.ofText(`${errorName(err)} while building ${formatted(f => specifier.fmt2(f))}`),
    );
    const msg = new Msg(Kind0.Err, data, { kind: MetadataKind.Build }, /* notes */ [], /* redactSensitiveInformation */ false);
    return take(caught((): JSValue => jscBuildMessageCreate(msg), ThrownJsError));
  }
  if (x === 1) {
    // Note: `Msg` is not `Copy`, so move it out — the caller deinits
    // the log immediately after, so consuming the vec is sound.
    const msg = log.msgs.swapRemove(0);
    return msgToJs(msg);
  }
  // On-stack array: the conservative GC stack scan is the only
  // thing keeping these wrappers alive until
  // `createAggregateError` stores them. A heap `Vec` is invisible
  // to that scan, so a GC triggered by a later `create` could sweep
  // the earlier cells and free their native
  // `BuildMessage`/`ResolveMessage` out from under us.
  const errorsStack = filled(256, JSValue.default());
  const len = Math.min(log.msgs.length, 0x100);
  const all = log.msgs.drain(0, len).all();
  for (let i = 0; i < all.length; i++) {
    const msg = all[i];
    const next = msgToJs(msg);
    errorsStack[i] = next;
  }
  return take(
    caught(
      (): JSValue => createAggregateError(subarray(errorsStack, 0, len), `${len} errors building "${formatted(f => specifier.fmt2(f))}"`),
      ThrownJsError,
    ),
  );
}

/** Holds fields of the VM, not the VM: the transpiler's worker threads print too. */
export class RuntimeSourceMapHandler implements Value {
  constructor(
    readonly sourceMappings: Pinned<SavedSourceMap>,
    readonly debugger_: Pinned<Debugger_Debugger> | null,
    readonly cache: Pinned<RuntimeTranspilerCache>,
  ) {}

  onSourceMapChunk(
    chunk: Pinned<Chunk>,
    source: Pinned<Source>,
    output: Pinned<MutableString>,
    moduleInfo: Pinned<ModuleInfo> | null,
  ): true | ThrownJsPrinterErrorError {
    const result = this.cache.put(output.list.bytes(), chunk.buffer.list.bytes(), moduleInfo);
    if (result instanceof ThrownJsPrinterErrorError) return result;
    const d = this.debugger_;
    const wantsInlineSourceMap = d !== null && d.mode !== Mode.Connect;
    // Take the inline-sourcemap path only when a
    // debugger is present AND it is *not* in `.connect` mode — `.connect`
    // (VSCode-extension) clients fall through to the `sourceMappings`
    // fast-path handler.
    if (!wantsInlineSourceMap) return this.sourceMappings.putMappings(source, chunk.buffer);
    return this.appendInlineSourceMap(chunk, source, output);
  }

  /**
   * When the inspector is enabled, we want to generate an inline sourcemap.
   * And, for now, we also store it in `sourceMappings` like normal.
   * This is hideously expensive memory-wise...
   */
  appendInlineSourceMap(chunk: Pinned<Chunk>, source: Pinned<Source>, output: Pinned<MutableString>): true | ThrownJsPrinterErrorError {
    const tempJsonBuffer = MutableString.initEmpty();
    // `defer tempJsonBuffer.deinit()` → Drop.
    let e: ThrownSourcemapErrorError;
    const result = chunk.printSourceMapContentsFromInternal(source, tempJsonBuffer, true);
    if (result instanceof ThrownSourcemapErrorError) {
      e = result;
      return new ThrownJsPrinterErrorError({ kind: JsPrinterErrorErrorKind.WriteFailed });
    }

    // TODO: do we need to %-encode the path?
    const sourceUrlLen = source.path.text.length;
    const prefixLen = SOURCE_MAP_URL_PREFIX_START.length + SOURCE_MAPPING_URL.length + sourceUrlLen;
    if (this.sourceMappings.putMappings(source, chunk.buffer) instanceof ThrownJsPrinterErrorError) {
      return new ThrownJsPrinterErrorError({ kind: JsPrinterErrorErrorKind.WriteFailed });
    }

    const len = encodeLen(tempJsonBuffer.list.bytes());
    output.growIfNeeded(len + prefixLen + 2);
    output.appendAssumeCapacity(letters("\n"));
    output.appendAssumeCapacity(SOURCE_MAP_URL_PREFIX_START);
    encodeAppend(output.list, tempJsonBuffer.list.bytes());
    output.appendAssumeCapacity(SOURCE_MAPPING_URL);
    // TODO: do we need to %-encode the path?
    output.appendAssumeCapacity(source.path.text);
    output.append(letters("\n"));
    return true;
  }
}

const SOURCE_MAP_URL_PREFIX_START: Bytes = bytesOf("//# sourceMappingURL=data:application/json;base64,");
const SOURCE_MAPPING_URL: Bytes = bytesOf("\n//# sourceURL=");

/** `allocator` dropped per §Allocators (global mimalloc). */
export class Options implements Value {
  constructor(
    readonly args: Inline<Pinned<TransformOptions>>,
    readonly envLoader: Pinned<DotenvEnvLoaderLoader> | null,
    readonly smol: boolean,
    readonly graph: Pinned<StandaloneModuleGraph> | null,
    readonly isMainThread: boolean,
    readonly argv: Lasting<Bytes[]>,
  ) {}
}

/**
 * Inherited IPC channel recorded at env load; consumed by `bun_runtime`'s
 * `ipc_host::get_ipc_instance` when JS first attaches a listener.
 */
class PendingIpc implements Value {}

/** Caller intent for runtime module resolution. */
export const enum ResolveMode {
  Esm,
  Require,
  /** `require.resolve()`: returns the bare specifier for Node builtins. */
  RequireResolve,
  /** `import.meta.resolve()`, `Bun.resolveSync()`: ESM resolution that loads nothing. */
  EsmResolve,
}

function resolveModeIsEsm(self: ResolveMode): boolean {
  "use inline";
  if (self === ResolveMode.Esm || self === ResolveMode.EsmResolve) return true;
  return false;
}

function resolveModeImportKind(self: ResolveMode): ImportKind {
  "use inline";
  switch (self) {
    case ResolveMode.Esm:
    case ResolveMode.EsmResolve:
      return ImportKind.Stmt;
    case ResolveMode.Require:
      return ImportKind.Require;
    default:
      return ImportKind.RequireResolve;
  }
}

/** Output slot for module resolution: the resolved path and query string. */
class ResolveFunctionResult implements Value {
  constructor(
    public path: Bytes,
    public queryString: Bytes,
  ) {}

  static default(): Pinned<ResolveFunctionResult> {
    return new ResolveFunctionResult(NOTHING, NOTHING);
  }
}

const SHARED_RESOLUTIONS: Pinned<RwLockOptionZigHashMapHashMapVecU8U8sAutoHashContext> =
  RwLockOptionZigHashMapHashMapVecU8U8sAutoHashContext.new(null);

function newSharedResolution(directory: Bytes, specifier: Bytes, isEsm: boolean): Buf {
  "use inline";
  return isAbsolute(specifier)
    ? concat(oneByte(bitOf(isEsm)), specifier)
    : concat(oneByte(bitOf(isEsm)), directory, letters("\u0000"), specifier);
}

function sharedResolutionGet(self: Pinned<Buf>): Bytes | null {
  using made = SHARED_RESOLUTIONS.read();
  const hashMap = made.value;
  if (hashMap === null) return null;
  return hashMap.get(self, autoHashContextCtxHash_VecU8, autoHashContextCtxEql_VecU8);
}

function sharedResolutionSet(self: Pinned<Buf>, path: Bytes): void {
  if (!isAbsolute(path)) return;
  const all = SHARED_RESOLUTIONS.write();
  try {
    if (all.value === null) all.value = ZigHashMapHashMap.default2(OfAutoHashContext27);
    const all2 = all.value;
    // `$Bun_defer` requires what it has resolved.
    const itself = all2.entry(pinned(newSharedResolution(NOTHING, path, false)), autoHashContextCtxEql_VecU8);
    let bytes: Aim<Bytes>;
    if (itself.kind === MapEntryKind.Occupied) {
      const o = itself.value;
      const at = o.idx;
      const slot = o.map.slots.room[at];
      if (slot === null) unreachable();
      bytes = new ToPlace<Bytes>(
        () => slot[1],
        bytes2 => {
          o.map.slots.room[at] = [slot[0], bytes2];
        },
      );
    } else {
      const v = itself.value;
      const all = kept(path);
      const idx = v.map.getOrPutSlot_5(v.key)[0];
      v.map.slots.room[idx] = [v.key, all];
      const slot = v.map.slots.room[idx];
      if (slot === null) unreachable();
      bytes = new ToPlace<Bytes>(
        () => slot[1],
        bytes2 => {
          v.map.slots.room[idx] = [slot[0], bytes2];
        },
      );
    }
    const path2 = aimed<Bytes>(bytes);
    all2.insert_5(self, path2);
    return;
  } finally {
    all.drop2();
  }
}

function normalizeSpecifierForResolution(specifier_: Bytes, queryString: Ref<Bytes>): Bytes {
  // In a `data:` URL everything after the comma is the payload; a `?` is
  // part of the data, not a query string.
  if (hasPrefixComptime(specifier_, letters("data:"))) return specifier_;
  const i = indexOfCharUsize(specifier_, ch("?"));
  if (i !== null) {
    queryString.value = specifier_.subarray(i);
    return specifier_.subarray(0, i);
  }
  return specifier_;
}

function normalizeSource(source: Bytes): Bytes {
  "use inline";
  const rest = stripPrefix(source, "file://");
  if (rest !== null) return rest;
  return source;
}

const MAX_LEN: usize = usizeOfFloat(MAX_PATH_BYTES * 1.5);

class RestoreLog implements Value {
  unused: u8 = 0;

  constructor(
    readonly vm: VirtualMachine,
    readonly oldLog: Log,
    readonly oldTranspilerLog: Log | null,
  ) {}

  drop(this: Pinned<RestoreLog>): void {
    const jscVm = this.vm;
    jscVm.log = this.oldLog;
    const t = jscVm.transpiler;
    t.log = this.oldTranspilerLog;
    t.resolver.log = this.oldLog;
    t.linker.log = this.oldLog;
    // `_resolve` may have lazily created the PM with
    // `pm.log = resolver.log` (our stack `log`), so restore even
    // if it was `null` when we swapped.
    const pm = jscVm.transpiler.resolver.packageManager;
    if (pm !== null) (pm as PackageManagerAsAutoInstaller).it.log = this.oldLog;
  }

  [Symbol.dispose](this: Pinned<RestoreLog>): void {
    "use inline";
    this.drop();
  }
}

const CACHE: Gc<Ref<Pinned<ZigHashMapHashMap<Bytes, true, AutoHashContext, typeof OfAutoHashContext25>> | null>> = new Ref<Pinned<
  ZigHashMapHashMap<Bytes, true, AutoHashContext, typeof OfAutoHashContext25>
> | null>(newMutex<Pinned<ZigHashMapHashMap<Bytes, true, AutoHashContext, typeof OfAutoHashContext25>> | null>(null));

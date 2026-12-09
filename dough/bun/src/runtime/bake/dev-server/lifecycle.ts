"use on demand";
import { Buf, bytesOf64, zeros } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, kept } from "../../../../rust/bytes.ts";
import { Ref, caught, failureOf, unfailing, unreachable } from "../../../../rust/core.ts";
import { boxed } from "../../../../rust/pointers.ts";
import { Vec, madeTimes, mappedList, pinned, roomy } from "../../../../rust/vec.ts";
import { Relaxed, bitOf, u64 } from "dough";
import { type Level, Log, type Msg } from "../../../ast/index.ts";
import type { Loader } from "../../../ast/loader.ts";
import type { ReactCompilerMode } from "../../../ast/runtime.ts";
import type { Target } from "../../../ast/target.ts";
import { CodeGenerationFromStrings, codeGenerationFromStrings } from "../../../bun-core/code-generation.ts";
import { type Architecture, GIT_SHA_SHORT, IS_MAC, type OperatingSystem } from "../../../bun-core/env.ts";
import { BUN_ASSUME_PERFECT_INCREMENTAL } from "../../../bun-core/env-var.ts";
import { ThrownErrorError } from "../../../bun-core/error.ts";
import type { ExternalShared } from "../../../bun-core/external-shared.ts";
import { bytesToHexLower } from "../../../bun-core/fmt.ts";
import { DEV_SERVER, ThrownJsError } from "../../../bun-core/global.ts";
import { CoreString, StringImpl, type Utf8Bytes, utf8BytesAsRef, utf8BytesSlice } from "../../../bun-core/string/index.ts";
import { Timespec, genericIndexInit, writeAnyToHasher, writeAnyToHasher_WyhashI64 } from "../../../bun-core/util.ts";
import { type BuiltInModule, BuiltInModuleKind, Graph, Side } from "../../../bundler/bundle-v2.ts";
import { ServerEntryPoint } from "../../../bundler/entry-points.ts";
import { Linker } from "../../../bundler/linker.ts";
import {
  BundleOptions as BundlerOptionsBundleOptions,
  type CompileMode,
  CompileTargetBuiltinsKind,
  ESMConditions,
  Env,
  type ImportPathFormat,
  type PackagesOption,
  ResolveFileExtensions,
  ResolveFileExtensionsGroup,
  type SourceMapOption,
  TransformResult,
} from "../../../bundler/options.ts";
import type { OutputFile } from "../../../bundler/output-file.ts";
import { Transpiler } from "../../../bundler/transpiler.ts";
import {
  ArrayHashMap,
  ArrayHashMapRefPtrProcessUnitByAddress,
  AutoContext,
  BoxedSliceContext,
  StringArrayHashMap,
  StringContext,
  StringHashMap,
  StringSet,
  autoContextEql_U32,
  autoContextHash_U32,
} from "../../../collections/array-hash-map.ts";
import { DynamicBitSet } from "../../../collections/bit-set.ts";
import { type IdentityContext, OfIdentityContextU32, OfIdentityContextU64 } from "../../../collections/identity-context.ts";
import { LinearFifo, LinearFifo2, MultiArrayListWatchItem } from "../../../collections/index.ts";
import {
  type AutoHashContext,
  HashMap as ZigHashMapHashMap,
  OfAutoHashContext11,
  OfAutoHashContext22,
} from "../../../collections/zig-hash-map.ts";
import { OfBytes2, OfBytes3, OfMaybeVoids } from "../../../common/manuals.ts";
import { dropDevServer, put16 } from "../../../common/members.ts";
import { INIT_TABLE } from "../../../common/tables.ts";
import type { DotEnvBehavior } from "../../../dotenv/env-loader.ts";
import { DeferredTaskQueue } from "../../../event-loop/deferred-task-queue.ts";
import {
  EventLoopTimer,
  OwnedTimer,
  type State as EventLoopEventLoopTimerState,
  Tag as EventLoopEventLoopTimerTag,
} from "../../../event-loop/event-loop-timer.ts";
import { Define, type DefineData, type DotDefine } from "../../../js-parser/index.ts";
import { AllowUnresolvedKind } from "../../../js-parser/parser.ts";
import { logToJsAggregateError } from "../../../jsc/index.ts";
import {
  jsGlobalObjectTakeException,
  jsGlobalObjectThrowError,
  jsGlobalObjectThrowError_WatcherErrorError,
  jsGlobalObjectThrowValue,
} from "../../../jsc/jsglobal-object.ts";
import { jsValueGet2, jsValueIsObject } from "../../../jsc/jsvalue.ts";
import { ModuleLoader } from "../../../jsc/module-loader.ts";
import type { CustomLoader } from "../../../jsc/node-module-module.ts";
import { ProcessAutoKiller } from "../../../jsc/process-auto-killer.ts";
import { RuntimeTranspilerStore } from "../../../jsc/runtime-transpiler-store.ts";
import { SavedSourceMap, type SavedSourceMapValue } from "../../../jsc/saved-source-map.ts";
import { Optional, type Strong } from "../../../jsc/strong.ts";
import { ExitHandler, TestIsolationState, VirtualMachine } from "../../../jsc/virtual-machine.ts";
import type { WTFStringImplStruct } from "../../../model/alloc.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { VecDeque } from "../../../model/alloc/collections/vec-deque.ts";
import { BoundedArrayAligned } from "../../../model/core/bounded-array.ts";
import { EncodedSlice, createStaticExternal } from "../../../model/core/string.ts";
import { selfExePath } from "../../../model/core/util.ts";
import { Places } from "../../../model/entry.ts";
import { HashMap as MapHashMap } from "../../../model/hashbrown/map.ts";
import type { JSValue } from "../../../model/jsc/js-value.ts";
import { bakeLoadInitialServerCode } from "../../../model/runtime/bake/dev-server/server-hmr-ffi.ts";
import { EventLoop, virtualMachinePrintErrorLikeObjectToConsole } from "../../../model/runtime/test-runner.ts";
import { anyWebSocketClose } from "../../../model/uws-sys/web-socket.ts";
import { start } from "../../../model/watcher/watcher-impl.ts";
import type { ForceNodeEnv, Format } from "../../../options-types/bundle-enums.ts";
import { CompileTarget, type Libc } from "../../../options-types/compile-target.ts";
import type { GlobalCache } from "../../../options-types/global-cache.ts";
import { ImportSource, MemberListKind, Pragma, type Runtime } from "../../../options-types/jsx.ts";
import type { OfflineMode } from "../../../options-types/offline-mode.ts";
import { TransformOptions } from "../../../options-types/schema.ts";
import { withoutTrailingSep } from "../../../paths/index.ts";
import { GenericPath } from "../../../paths/path.ts";
import { BackRef, type RefPtr } from "../../../ptr/index.ts";
import type { DirInfo } from "../../../resolver/dir-info.ts";
import { ThrownResolverErrorError, errorErrNameName as resolverErrorErrorErrNameName } from "../../../resolver/error.ts";
import { CacheSet, FileSystem } from "../../../resolver/index.ts";
import {
  BundleOptions as ResolverOptionsBundleOptions,
  Conditions,
  type ExtOrder,
  ExtensionOrder,
  ExtensionOrderGroup,
  ExternalModules,
  type Packages,
  type WildcardPattern,
} from "../../../resolver/options.ts";
import { Resolver } from "../../../resolver/resolver.ts";
import type { Result } from "../../../resolver/result.ts";
import { JsonCache } from "../../../resolver/tsconfig-json.ts";
import type { BuildConfigSubset } from "../config/bundler.ts";
import { type FileSystemRouterType, Framework } from "../config/framework.ts";
import { Assets } from "./assets.ts";
import { EntryPointList, type RouteIndexAndRecurseFlag, newRouteIndexAndRecurseFlag } from "./bundle.ts";
import { List, handlerFail } from "./deferred-request.ts";
import { type Dep, DirectoryWatchStore, type Entry as DevServerDirectoryWatchStoreEntry } from "./directory-watch-store.ts";
import { HTMLRouter } from "./ensure-route.ts";
import { drainCurrentBundleRequests } from "./finalize.ts";
import type { HmrSocket } from "./hmr-socket.ts";
import { HotReloadEvent, PendingReloadEvent, PendingState } from "./hot-reload-event.ts";
import {
  type CurrentChunkSourceMapData,
  type Edge,
  type EdgeLists,
  type File,
  Graphs,
  IncrementalGraph,
  RouteKind,
} from "./incremental-graph.ts";
import {
  DEV_SERVER_DEINIT_COUNT_FOR_TESTING,
  IncrementalResult,
  NextBundle,
  type Options,
  PluginState,
  type Plugins,
  PluginsKind,
  type TestingBatchEvents,
  TestingBatchEventsKind,
  vm,
} from "./index.ts";
import { DevServer } from "./render.ts";
import type { RouteBundle } from "./route-bundle.ts";
import { toOpaqueFileId } from "./router-glue.ts";
import type { OwnerPacked, SerializedFailure } from "./serialized-failure.ts";
import { type Entry as DevServerSourceMapStoreEntry, type Key, SourceMapStore, type WeakRef } from "./source-map-store.ts";
import { WatchContext, WatchContextAsWatcherContext } from "./watch.ts";
import { getHmrRuntime } from "../hmr-runtime.ts";
import { Mode } from "../index.ts";
import { FrameworkRouter, type RouterRoute, Type, insertionContextWrap } from "../router/index.ts";
import { EffectiveUrlContext, type EncodedPattern } from "../router/pattern.ts";
import {
  ThrownRuntimeErrorError,
  errorErrNameName as runtimeErrorErrorErrNameName,
  via_jsErrorFromRuntimeErrorError_ThrownRuntimeErrorError,
} from "../../error.ts";
import type { Route } from "../../server/htmlbundle.ts";
import type { StaticRoute } from "../../server/static-route.ts";
import { ExternalString } from "../../../semver/index.ts";
import { Tag as SemverVersionTag, VersionType } from "../../../semver/version.ts";
import type { Process } from "../../../spawn/process.ts";
import { ThrownSysErrorError } from "../../../sys/error.ts";
import { CloseOnDrop, stat as sysStat } from "../../../sys/index.ts";
import { statMtime } from "../../../sys/posix-stat.ts";
import { GuardedBy } from "../../../threading/guarded.ts";
import { Mutex } from "../../../threading/mutex.ts";
import { OwnedURL, URL } from "../../../url/index.ts";
import { ThrownWatcherErrorError } from "../../../watcher/error.ts";
import { INotifyWatcher } from "../../../watcher/inotify-watcher.ts";
import { OwnedWatcher, State as WatcherState, type WatchItemKind, WatcherImplWatcher } from "../../../watcher/watcher.ts";
import { Wyhash } from "../../../wyhash/index.ts";

/** DevServer is stored on the heap, storing its allocator. */
export function init(options: Options): DevServer {
  "use noinline";
  let optionsLives = true;
  let optionsPartLives = true;
  let optionsPartLives2 = true;
  try {
    // Note: `Features.dev_server +|= 1` (saturating add). AtomicUsize has
    // no `saturating_inc`; on a 64-bit counter overflow is unreachable, so a
    // relaxed `fetch_add(1)` is equivalent in practice.
    let was: usize = DEV_SERVER[0];
    let isDone = false;
    while (!isDone) {
      const old = Relaxed.compareExchange(DEV_SERVER, 0, was, was + 1);
      isDone = old === was;
      was = old;
    }
    const serverComponents = options.framework.serverComponents;
    const separateSsrGraph = serverComponents !== null && serverComponents.separateSsrGraph;
    const root = withoutTrailingSep(options.root);
    const genericAction = "Failed to start the development server";
    // FileSystem is a process-lifetime singleton; `init` interns the path into
    // the `DirnameStore` (process-lifetime arena) so no caller-side leak is
    // needed for the `'static` it stores.
    const result = caught(() => FileSystem.init(root), ThrownResolverErrorError);
    if (result instanceof ThrownResolverErrorError) {
      const err = result.error;
      throw new ThrownJsError(jsGlobalObjectThrowError(err, genericAction, resolverErrorErrorErrNameName));
    }
    const fs = result as Pinned<FileSystem> | null;
    const topLevelDir = FileSystem.get().topLevelDir();
    const unresolvedView = options.framework.asBundlerView();
    const log = Log.init();
    const initTranspiler = (renderer: Graph, bundlerOptions: Pinned<BuildConfigSubset>): Transpiler => {
      try {
        return options.framework.initTranspiler(log, Mode.Development, renderer, unresolvedView, bundlerOptions);
      } catch (e) {
        if (!(e instanceof ThrownRuntimeErrorError)) throw e;
        throw new ThrownJsError(jsGlobalObjectThrowError(e.error, genericAction, runtimeErrorErrorErrNameName));
      }
    };
    const serverTranspiler = initTranspiler(Graph.Server, options.bundlerOptions.server);
    const clientTranspiler = initTranspiler(Graph.Client, options.bundlerOptions.client);
    const ssrTranspiler = separateSsrGraph ? initTranspiler(Graph.Ssr, options.bundlerOptions.ssr) : null;
    const slot: Gc<Ref<DevServer | null>> = boxed(
      new DevServer(
        /* inspectorServerId */ 0,
        /* configurationHashKey */ new Uint8Array(16),
        /* vm */ new BackRef<VirtualMachine, VirtualMachine>(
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
                new StringArrayHashMap<Loader>(
                  new ArrayHashMap<Bytes, Loader, BoxedSliceContext>(
                    /* keys */ new Vec<Bytes>(),
                    /* values */ new Vec<Loader>(),
                    /* hashes */ new Vec<u32>(),
                    /* index */ null,
                    /* ctx */ new BoxedSliceContext(new StringContext()),
                  ),
                  new StringContext(),
                ),
                new Pragma(
                  /* factory */ { kind: MemberListKind.Static, value: [] },
                  /* fragment */ { kind: MemberListKind.Static, value: [] },
                  0 as Runtime,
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
                0 as ReactCompilerMode,
                /* reactCompilerParseTestPragmas */ false,
                /* reactCompilerFilter */ null,
                /* inject */ null,
                /* origin */ new OwnedURL(NOTHING),
                /* outputDir */ NOTHING,
                /* rootDir */ NOTHING,
                /* preserveSymlinks */ false,
                /* preserveExtensions */ false,
                /* production */ false,
                0 as Format,
                /* tsconfigOverride */ null,
                0 as Target,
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
                0 as ImportPathFormat,
                /* definesLoaded */ false,
                new Env(0 as DotEnvBehavior, /* prefix */ NOTHING, /* files */ [], /* disableDefaultEnvFiles */ false),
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
                  /* serveEnvBehavior */ 0 as DotEnvBehavior,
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
                0 as SourceMapOption,
                0 as PackagesOption,
                /* disableTranspilation */ false,
                0 as GlobalCache,
                /* installPreference */ 0 as OfflineMode,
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
                  /* os */ 0 as OperatingSystem,
                  0 as Architecture,
                  /* baseline */ false,
                  new VersionType<u64>(
                    /* major */ 0n,
                    /* minor */ 0n,
                    /* patch */ 0n,
                    new SemverVersionTag(new ExternalString([0n], 0n), new ExternalString([0n], 0n)),
                  ),
                  0 as Libc,
                ),
                /* codeCoverage */ false,
                /* defersRequires */ false,
                /* debugger_ */ false,
                0 as CompileMode,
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
                0 as ForceNodeEnv,
                /* ignoreModuleResolutionErrors */ false,
                /* optimizeImports */ null,
              ),
              /* log */ null,
              new TransformResult([], [], NOTHING),
              new Resolver(
                /* opts */ new ResolverOptionsBundleOptions(
                  0 as Target,
                  0 as Packages,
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
        ),
        /* server */ null,
        new FrameworkRouter(
          /* root */ NOTHING,
          /* types */ [],
          /* routes */ new Vec<Pinned<RouterRoute>>(),
          /* staticRoutes */ new StringArrayHashMap<u32>(
            new ArrayHashMap<Bytes, u32, BoxedSliceContext>(
              /* keys */ new Vec<Bytes>(),
              /* values */ new Vec<u32>(),
              /* hashes */ new Vec<u32>(),
              /* index */ null,
              /* ctx */ new BoxedSliceContext(new StringContext()),
            ),
            new StringContext(),
          ),
          /* dynamicRoutes */ new ArrayHashMap<Pinned<EncodedPattern>, u32, EffectiveUrlContext>(
            /* keys */ new Vec<Pinned<EncodedPattern>>(),
            /* values */ new Vec<u32>(),
            /* hashes */ new Vec<u32>(),
            /* index */ null,
            /* ctx */ new EffectiveUrlContext(),
          ),
          /* partPayloads */ new Buf(),
        ),
        new Vec<Pinned<RouteBundle>>(),
        new Graphs(
          /* root */ NOTHING,
          new IncrementalGraph<Side.Client>(
            /* bundledFiles */ new StringArrayHashMap<Pinned<File>>(
              new ArrayHashMap<Bytes, Pinned<File>, BoxedSliceContext>(
                /* keys */ new Vec<Bytes>(),
                /* values */ new Vec<Pinned<File>>(),
                /* hashes */ new Vec<u32>(),
                /* index */ null,
                /* ctx */ new BoxedSliceContext(new StringContext()),
              ),
              new StringContext(),
            ),
            /* staleFiles */ new DynamicBitSet(0, []),
            new Vec<EdgeLists>(),
            /* edges */ new Vec<Pinned<Edge<Side.Client>>>(),
            /* edgesFreeList */ new Vec<u32>(),
            /* currentChunkLen */ 0,
            /* currentChunkParts */ new Vec<u32>(),
            /* currentChunkCode */ new Vec<Bytes>(),
            /* currentChunkSourceMaps */ new Vec<CurrentChunkSourceMapData>(),
            /* currentCssFiles */ new Vec<u64>(),
            Side.Client,
          ),
          new IncrementalGraph<Side.Server>(
            /* bundledFiles */ new StringArrayHashMap<Pinned<File>>(
              new ArrayHashMap<Bytes, Pinned<File>, BoxedSliceContext>(
                /* keys */ new Vec<Bytes>(),
                /* values */ new Vec<Pinned<File>>(),
                /* hashes */ new Vec<u32>(),
                /* index */ null,
                /* ctx */ new BoxedSliceContext(new StringContext()),
              ),
              new StringContext(),
            ),
            /* staleFiles */ new DynamicBitSet(0, []),
            new Vec<EdgeLists>(),
            /* edges */ new Vec<Pinned<Edge<Side.Server>>>(),
            /* edgesFreeList */ new Vec<u32>(),
            /* currentChunkLen */ 0,
            /* currentChunkParts */ new Vec<u32>(),
            /* currentChunkCode */ new Vec<Bytes>(),
            /* currentChunkSourceMaps */ new Vec<CurrentChunkSourceMapData>(),
            /* currentCssFiles */ new Vec<u64>(),
            Side.Server,
          ),
          new IncrementalResult(
            /* frameworkRoutesAffected */ new Vec<u32>(),
            /* htmlRoutesSoftAffected */ new Vec<u32>(),
            /* htmlRoutesHardAffected */ new Vec<u32>(),
            /* hadAdjustedEdges */ false,
            /* clientComponentsAdded */ new Vec<u32>(),
            /* clientComponentsRemoved */ new Vec<u32>(),
            /* failuresRemoved */ new Vec<Pinned<SerializedFailure>>(),
            /* clientComponentsAffected */ new Vec<u32>(),
            /* failuresAdded */ new Vec<Pinned<SerializedFailure>>(),
          ),
          /* routeLookup */ new ArrayHashMap<u32, RouteIndexAndRecurseFlag>(
            /* keys */ new Vec<u32>(),
            /* values */ new Vec<u32>(),
            /* hashes */ new Vec<u32>(),
            /* index */ null,
            /* ctx */ new AutoContext(),
          ),
          new Assets(
            /* pathMap */ new StringArrayHashMap<u32>(
              new ArrayHashMap<Bytes, u32, BoxedSliceContext>(
                /* keys */ new Vec<Bytes>(),
                /* values */ new Vec<u32>(),
                /* hashes */ new Vec<u32>(),
                /* index */ null,
                /* ctx */ new BoxedSliceContext(new StringContext()),
              ),
              new StringContext(),
            ),
            /* files */ new ArrayHashMap<u64, Pinned<RefPtr<Pinned<StaticRoute>>>>(
              /* keys */ new Vec<u64>(),
              /* values */ new Vec<Pinned<RefPtr<Pinned<StaticRoute>>>>(),
              /* hashes */ new Vec<u32>(),
              /* index */ null,
              /* ctx */ new AutoContext(),
            ),
            /* refs */ new Vec<u32>(),
            /* needsReindex */ false,
          ),
          /* bundlingFailures */ new ArrayHashMap<OwnerPacked, Pinned<SerializedFailure>>(
            /* keys */ new Vec<u32>(),
            /* values */ new Vec<Pinned<SerializedFailure>>(),
            /* hashes */ new Vec<u32>(),
            /* index */ null,
            /* ctx */ new AutoContext(),
          ),
        ),
        /* barrelFilesWithDeferrals */ new StringArrayHashMap<true>(
          new ArrayHashMap<Bytes, true, BoxedSliceContext>(
            /* keys */ new Vec<Bytes>(),
            /* values */ new Vec<true>(),
            /* hashes */ new Vec<u32>(),
            /* index */ null,
            /* ctx */ new BoxedSliceContext(new StringContext()),
          ),
          new StringContext(),
        ),
        /* barrelNeededExports */ new StringArrayHashMap<Pinned<StringHashMap<true, Vec<true>, typeof OfBytes3>>>(
          new ArrayHashMap<Bytes, Pinned<StringHashMap<true, Vec<true>, typeof OfBytes3>>, BoxedSliceContext>(
            /* keys */ new Vec<Bytes>(),
            /* values */ new Vec<Pinned<StringHashMap<true, Vec<true>, typeof OfBytes3>>>(),
            /* hashes */ new Vec<u32>(),
            /* index */ null,
            /* ctx */ new BoxedSliceContext(new StringContext()),
          ),
          new StringContext(),
        ),
        new HTMLRouter(
          new StringHashMap<Pinned<RefPtr<Pinned<Route>>>, Vec<Pinned<RefPtr<Pinned<Route>>>>, typeof OfBytes3>(
            new MapHashMap<Bytes, Pinned<RefPtr<Pinned<Route>>>, typeof OfBytes3>(
              Places.new(),
              /* keys */ new Vec<Bytes>(),
              /* values */ new Vec<Pinned<RefPtr<Pinned<Route>>>>(),
              /* ofK */ OfBytes3,
            ),
          ),
          null,
        ),
        new SourceMapStore(
          new ArrayHashMap<Key, Pinned<DevServerSourceMapStoreEntry>>(
            /* keys */ new Vec<u64>(),
            /* values */ new Vec<Pinned<DevServerSourceMapStoreEntry>>(),
            /* hashes */ new Vec<u32>(),
            /* index */ null,
            /* ctx */ new AutoContext(),
          ),
          new LinearFifo2<WeakRef, Lasting<(WeakRef | null)[]>, 16>(
            /* buf */ madeTimes<WeakRef | null>(16, (): WeakRef | null => null).slice(),
            /* head */ 0,
            /* count */ 0,
            /* n */ 16,
          ),
          new OwnedTimer(new EventLoopTimer(new Timespec(0n, 0n), 0, 0)),
        ),
        /* frontendOnly */ false,
        /* hasTailwindPluginHack */ null,
        /* serverFetchFunctionCallback */ new Optional(undefined),
        /* serverRegisterUpdateCallback */ new Optional(undefined),
        /* bunWatcher */ new OwnedWatcher(
          new WatcherImplWatcher(
            /* platform */ new INotifyWatcher(new CloseOnDrop(0), new CloseOnDrop(0), 0),
            new GuardedBy<Pinned<WatcherState>, WatcherState>(
              new WatcherState(
                new MultiArrayListWatchItem(
                  /* filePath */ new Vec<Cow<Bytes, Pinned<Buf>>>(),
                  /* hash */ new Vec<u32>(),
                  /* file */ new Vec<Pinned<CloseOnDrop> | null>(),
                  /* parentHash */ new Vec<u32>(),
                  new Vec<WatchItemKind>(),
                  /* eventlistIndex */ new Vec<i32>(),
                  /* len */ 0,
                ),
                new BoundedArrayAligned<u32, 8096>(new Vec<u32>(), 8096),
                null,
              ),
              new Mutex(0),
            ),
            /* cwd */ NOTHING,
            /* running */ false,
          ),
        ),
        /* directoryWatchers */ new DirectoryWatchStore(
          new StringArrayHashMap<DevServerDirectoryWatchStoreEntry>(
            new ArrayHashMap<Bytes, DevServerDirectoryWatchStoreEntry, BoxedSliceContext>(
              /* keys */ new Vec<Bytes>(),
              /* values */ new Vec<DevServerDirectoryWatchStoreEntry>(),
              /* hashes */ new Vec<u32>(),
              /* index */ null,
              /* ctx */ new BoxedSliceContext(new StringContext()),
            ),
            new StringContext(),
          ),
          new Vec<Pinned<Dep>>(),
          new Vec<u32>(),
        ),
        new PendingReloadEvent(
          null,
          new GuardedBy<Pinned<PendingState>, PendingState>(
            new PendingState(
              new HotReloadEvent(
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
                new Buf(),
              ),
              0n,
              false,
            ),
            new Mutex(0),
          ),
        ),
        /* spareReloadEvent */ new HotReloadEvent(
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
          new Buf(),
        ),
        { kind: TestingBatchEventsKind.Disabled },
        /* generation */ 0,
        /* bundlesSinceLastError */ 0,
        new Framework(
          /* isBuiltInReact */ false,
          new Vec<Pinned<FileSystemRouterType>>(),
          /* serverComponents */ null,
          /* reactFastRefresh */ null,
          /* builtInModules */ new StringArrayHashMap<BuiltInModule>(
            new ArrayHashMap<Bytes, BuiltInModule, BoxedSliceContext>(
              /* keys */ new Vec<Bytes>(),
              /* values */ new Vec<BuiltInModule>(),
              /* hashes */ new Vec<u32>(),
              /* index */ null,
              /* ctx */ new BoxedSliceContext(new StringContext()),
            ),
            new StringContext(),
          ),
        ),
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
            new StringArrayHashMap<Loader>(
              new ArrayHashMap<Bytes, Loader, BoxedSliceContext>(
                /* keys */ new Vec<Bytes>(),
                /* values */ new Vec<Loader>(),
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
            new StringArrayHashMap<Loader>(
              new ArrayHashMap<Bytes, Loader, BoxedSliceContext>(
                /* keys */ new Vec<Bytes>(),
                /* values */ new Vec<Loader>(),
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
            0 as SourceMapOption,
            0 as PackagesOption,
            /* disableTranspilation */ false,
            0 as GlobalCache,
            /* installPreference */ 0 as OfflineMode,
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
              /* os */ 0 as OperatingSystem,
              0 as Architecture,
              /* baseline */ false,
              new VersionType<u64>(
                /* major */ 0n,
                /* minor */ 0n,
                /* patch */ 0n,
                new SemverVersionTag(new ExternalString([0n], 0n), new ExternalString([0n], 0n)),
              ),
              0 as Libc,
            ),
            /* codeCoverage */ false,
            /* defersRequires */ false,
            /* debugger_ */ false,
            0 as CompileMode,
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
            0 as ForceNodeEnv,
            /* ignoreModuleResolutionErrors */ false,
            /* optimizeImports */ null,
          ),
          /* log */ null,
          new TransformResult([], [], NOTHING),
          new Resolver(
            /* opts */ new ResolverOptionsBundleOptions(
              0 as Target,
              0 as Packages,
              new Pragma(
                /* factory */ { kind: MemberListKind.Static, value: [] },
                /* fragment */ { kind: MemberListKind.Static, value: [] },
                0 as Runtime,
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
              0 as GlobalCache,
              /* install */ null,
              /* loadPackageJson */ false,
              /* loadTsconfigJson */ false,
              /* mainFieldExtensionOrder */ [],
              /* mainFields */ [],
              /* mainFieldsIsDefault */ false,
              /* markBuiltinsAsExternal */ false,
              /* polyfillNodeGlobals */ false,
              /* installPreference */ 0 as OfflineMode,
              /* preserveSymlinks */ false,
              /* rewriteJestForTests */ false,
              /* tsconfigOverride */ null,
              /* tsconfigOverrideJson */ undefined,
              0 as ForceNodeEnv,
              /* outputDir */ NOTHING,
              /* rootDir */ NOTHING,
              /* compile */ false,
              /* supportsMultipleOutputs */ false,
            ),
            /* fs */ null,
            new Log(/* warnings */ 0, /* errors */ 0, new Vec<Msg>(), 0 as Level, /* lineColumnTracker */ null),
            /* extensionOrder */ 0 as ExtOrder,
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
        /* ssrTranspiler */ null,
        new Log(/* warnings */ 0, /* errors */ 0, new Vec<Msg>(), 0 as Level, /* lineColumnTracker */ null),
        0 as PluginState,
        /* plugins */ null,
        /* currentBundle */ null,
        new NextBundle(
          new ArrayHashMap<u32, true>(
            /* keys */ new Vec<u32>(),
            /* values */ new Vec<true>(),
            /* hashes */ new Vec<u32>(),
            /* index */ null,
            /* ctx */ new AutoContext(),
          ),
          false,
          new List(null),
        ),
        /* activeWebsocketConnections */ new ZigHashMapHashMap<Pinned<HmrSocket> | null, true, AutoHashContext, typeof OfAutoHashContext11>(
          /* metadata */ new Buf(),
          /* slots */ new Vec<[Pinned<HmrSocket> | null, true] | null>(),
          /* size */ 0,
          /* available */ 0,
          /* ofC */ OfAutoHashContext11,
        ),
        /* emitIncrementalVisualizerEvents */ 0,
        /* emitMemoryVisualizerEvents */ 0,
        /* memoryVisualizerTimer */ new OwnedTimer(
          new EventLoopTimer(new Timespec(0n, 0n), 0 as EventLoopEventLoopTimerTag, 0 as EventLoopEventLoopTimerState),
        ),
        /* assumePerfectIncrementalBundling */ false,
        /* broadcastConsoleLogFromBrowserToServer */ false,
      ),
    );
    const pendingReloadEvent = PendingReloadEvent.new(slot.value);
    const watchContext = pinned(new WatchContext(pendingReloadEvent));
    const result2 = caught(
      () => WatcherImplWatcher.init(new WatchContextAsWatcherContext(watchContext), topLevelDir),
      ThrownWatcherErrorError,
    );
    if (result2 instanceof ThrownWatcherErrorError) {
      const err = result2.error;
      throw new ThrownJsError(
        jsGlobalObjectThrowError_WatcherErrorError(err, "Failed to start the file watcher of the development server"),
      );
    }
    const w = result2 as Pinned<OwnedWatcher>;
    let bunWatcherLives = true;
    try {
      // TODO paper clover:
      // Placeholder: the router is built once the framework is resolved.
      const inspectorServerId = genericIndexInit<i32>(0);
      const zeros2 = zeros(16);
      const vm = BackRef.new(options.vm);
      const frameworkRouter = pinned(
        new FrameworkRouter(
          kept(root),
          /* types */ [],
          /* routes */ new Vec<Pinned<RouterRoute>>(),
          /* staticRoutes */ StringArrayHashMap.default2(),
          /* dynamicRoutes */ ArrayHashMap.default2<Pinned<EncodedPattern>, u32, EffectiveUrlContext, typeof EffectiveUrlContext>(
            EffectiveUrlContext,
          ),
          /* partPayloads */ new Buf(),
        ),
      );
      const graphs = pinned(
        new Graphs(
          kept(root),
          IncrementalGraph.default(Side.Client).moved(),
          IncrementalGraph.default(Side.Server).moved(),
          IncrementalResult.EMPTY().moved(),
          /* routeLookup */ ArrayHashMap.default2<u32, RouteIndexAndRecurseFlag, AutoContext, typeof AutoContext>(AutoContext),
          Assets.default().moved(),
          /* bundlingFailures */ ArrayHashMap.default2<OwnerPacked, Pinned<SerializedFailure>, AutoContext, typeof AutoContext>(
            AutoContext,
          ),
        ),
      );
      const empty = HTMLRouter.empty();
      const sourceMaps = SourceMapStore.empty();
      const frontendOnly = options.framework.fileSystemRouterTypes.length === 0;
      const empty2 = Optional.empty();
      const empty3 = Optional.empty();
      bunWatcherLives = false;
      const x = DirectoryWatchStore.default();
      const x2 = HotReloadEvent.default();
      const testingBatchEvents: TestingBatchEvents = { kind: TestingBatchEventsKind.Disabled };
      const framework = options.framework;
      optionsPartLives2 = false;
      const plugin = options.bundlerOptions.plugin;
      const plugins: Plugins | null = plugin !== null ? { kind: PluginsKind.Owned, value: plugin } : null;
      const nextBundle = pinned(
        new NextBundle(ArrayHashMap.default2<u32, true, AutoContext, typeof AutoContext>(AutoContext), false, List.default().moved()),
      );
      const memoryVisualizerTimer = OwnedTimer.initPaused(EventLoopEventLoopTimerTag.DevServerMemoryVisualizerTick);
      const assumePerfectIncrementalBundling = BUN_ASSUME_PERFECT_INCREMENTAL.get() ?? IS_MAC;
      const broadcastConsoleLogFromBrowserToServer = options.broadcastConsoleLogFromBrowserToServer;
      const slotDev = slot.value!;
      slotDev.become(
        new DevServer(
          inspectorServerId,
          /* configurationHashKey */ zeros2.slice(),
          vm,
          /* server */ null,
          frameworkRouter.moved(),
          new Vec<Pinned<RouteBundle>>(),
          graphs.moved(),
          /* barrelFilesWithDeferrals */ StringArrayHashMap.default2(),
          /* barrelNeededExports */ StringArrayHashMap.default2(),
          /* htmlRouter */ empty.moved(),
          sourceMaps,
          frontendOnly,
          /* hasTailwindPluginHack */ null,
          /* serverFetchFunctionCallback */ empty2.moved(),
          /* serverRegisterUpdateCallback */ empty3.moved(),
          w.moved(),
          /* directoryWatchers */ x.moved(),
          pendingReloadEvent,
          /* spareReloadEvent */ x2.moved(),
          testingBatchEvents,
          /* generation */ 0,
          /* bundlesSinceLastError */ 0,
          framework.moved(),
          serverTranspiler,
          clientTranspiler,
          ssrTranspiler,
          log,
          PluginState.Unknown,
          plugins,
          /* currentBundle */ null,
          nextBundle.moved(),
          /* activeWebsocketConnections */ ZigHashMapHashMap.default2(OfAutoHashContext11),
          /* emitIncrementalVisualizerEvents */ 0,
          /* emitMemoryVisualizerEvents */ 0,
          memoryVisualizerTimer,
          assumePerfectIncrementalBundling,
          broadcastConsoleLogFromBrowserToServer,
        ),
      );
      let itLives = true;
      try {
        const devPtr: DevServer | null = slotDev;
        const result = failureOf(() => start(slotDev.bunWatcher.value), ThrownWatcherErrorError);
        if (result instanceof ThrownWatcherErrorError) {
          const err = result.error;
          throw new ThrownJsError(
            jsGlobalObjectThrowError_WatcherErrorError(err, "Failed to start the file watcher thread of the development server"),
          );
        }
        const watcher: Pinned<WatcherImplWatcher> | null = slotDev.bunWatcher.value;
        // The transpilers still point at the local that `log` moved out of.
        const log: Log | null = slotDev.log;
        const all: Lasting<Transpiler[]> = [slotDev.serverTranspiler, slotDev.clientTranspiler];
        const ssrTranspiler = slotDev.ssrTranspiler;
        const transpilers: Lasting<Transpiler[]> = ssrTranspiler !== null ? [ssrTranspiler] : [];
        for (const transpiler of all) {
          transpiler.setLog(log);
          transpiler.options.log = log;
          transpiler.options.devServer = devPtr;
          transpiler.resolver.watcher = watcher;
        }
        for (const transpiler of transpilers) {
          transpiler.setLog(log);
          transpiler.options.log = log;
          transpiler.options.devServer = devPtr;
          transpiler.resolver.watcher = watcher;
        }
        const result2 = failureOf(
          () => slotDev.framework.resolve(slotDev.serverTranspiler.resolver, slotDev.clientTranspiler.resolver),
          ThrownRuntimeErrorError,
        );
        if (result2 instanceof ThrownRuntimeErrorError) {
          if (slotDev.framework.isBuiltInReact) Framework.addReactInstallCommandNote(slotDev.log);
          throw new ThrownJsError(jsGlobalObjectThrowValue(logToJsAggregateError(slotDev.log, "Framework is missing required files!")));
        }
        // `unresolvedView` is a snapshot of the framework, so the
        // transpilers do not see the resolved
        // `serverRuntimeImport` / `reactFastRefresh.importSource`;
        // re-project after resolve so parser-generated imports (e.g.
        // `serverRuntimeImportSource` in `wrap_exports_for_client_reference`) see
        // absolute paths instead of the user's relative `"./framework/server.ts"`.
        const resolvedView = slotDev.framework.asBundlerView();
        const transpilers2: Lasting<Transpiler[]> = [slotDev.serverTranspiler, slotDev.clientTranspiler];
        const slotDevSsrTranspiler = slotDev.ssrTranspiler;
        const transpilers3: Lasting<Transpiler[]> = slotDevSsrTranspiler !== null ? [slotDevSsrTranspiler] : [];
        for (const transpiler of transpilers2) transpiler.options.framework = resolvedView;
        for (const transpiler of transpilers3) transpiler.options.framework = resolvedView;
        const h = Wyhash.init(128n);
        if (IS_MAC) {
          const stat = caught(() => sysStat(unfailing(() => selfExePath(), ThrownErrorError)), ThrownSysErrorError);
          if (stat instanceof ThrownSysErrorError) unreachable();
          // Debug-only cache-bust key.
          writeAnyToHasher_WyhashI64(h, statMtime(stat).sec);
          h.update(getHmrRuntime(Side.Client).code);
          h.update(getHmrRuntime(Side.Server).code);
        } else {
          h.update(bytesOf(GIT_SHA_SHORT));
        }
        for (const fsr of slotDev.framework.fileSystemRouterTypes.all()) {
          writeAnyToHasher(h, bitOf(fsr.allowLayouts));
          writeAnyToHasher(h, bitOf(fsr.ignoreUnderscores));
          h.update(utf8BytesSlice(fsr.entryServer));
          h.update(INIT_TABLE);
          const utf8Bytes = fsr.entryClient;
          const bytes = utf8Bytes !== null ? utf8BytesSlice(utf8Bytes) : null;
          h.update(bytes ?? NOTHING);
          h.update(INIT_TABLE);
          h.update(utf8BytesSlice(fsr.prefix));
          h.update(INIT_TABLE);
          h.update(utf8BytesSlice(fsr.root));
          h.update(INIT_TABLE);
          for (const ext of fsr.extensions.all()) {
            h.update(utf8BytesSlice(ext));
            h.update(INIT_TABLE);
          }
          h.update(INIT_TABLE);
          for (const dir of fsr.ignoreDirs.all()) {
            h.update(utf8BytesSlice(dir));
            h.update(INIT_TABLE);
          }
          h.update(INIT_TABLE);
        }
        const sc = slotDev.framework.serverComponents;
        if (sc !== null) {
          writeAnyToHasher(h, 1);
          writeAnyToHasher(h, bitOf(sc.separateSsrGraph));
          h.update(utf8BytesSlice(sc.clientRegisterServerReference));
          h.update(INIT_TABLE);
          h.update(utf8BytesSlice(sc.serverRegisterClientReference));
          h.update(INIT_TABLE);
          h.update(utf8BytesSlice(sc.serverRegisterServerReference));
          h.update(INIT_TABLE);
          h.update(utf8BytesSlice(sc.serverRuntimeImport));
          h.update(INIT_TABLE);
        } else {
          writeAnyToHasher(h, 0);
        }
        const rfr = slotDev.framework.reactFastRefresh;
        if (rfr !== null) {
          writeAnyToHasher(h, 1);
          h.update(utf8BytesSlice(rfr.importSource));
        } else {
          writeAnyToHasher(h, 0);
        }
        const keys = slotDev.framework.builtInModules.inner.getKeys();
        const values = slotDev.framework.builtInModules.inner.getValues<BuiltInModule, Vec<BuiltInModule>, BuiltInModule>();
        const count = Math.min(keys.length, values.length);
        for (let i = 0; i < count; i++) {
          const k = keys[i];
          const v = values[i];
          h.update(k);
          h.update(INIT_TABLE);
          // Hash the active tag, then the payload.
          // `BuiltInModule` has no `.tag()`/`.dataSlice()`;
          // shim locally with a match (upstream type — cannot add inherent methods).
          let tag: u8;
          let data: Bytes;
          if (v.kind === BuiltInModuleKind.Import) {
            const d = v.value;
            tag = 0;
            data = cowDeref_U8s(d);
          } else {
            const d = v.value;
            tag = 1;
            data = cowDeref_U8s(d);
          }
          writeAnyToHasher(h, tag);
          h.update(data);
          h.update(INIT_TABLE);
        }
        h.update(INIT_TABLE);
        const out = zeros(16);
        bytesToHexLower(bytesOf64(h.final()), out);
        const bytes = kept(out);
        put16(slotDev.configurationHashKey, 0, bytes);
        // Add react fast refresh if needed. This is the first file on the client side,
        // as it will be referred to by index.
        const slotDevRfr = slotDev.framework.reactFastRefresh;
        if (slotDevRfr !== null) {
          // `debug_assert!` does not evaluate its argument in release. Hoist
          // the side-effecting `insertStale`
          // out so the refresh runtime is registered at index 0 in all builds.
          const idx = slotDev.graphs.insertStale(utf8BytesSlice(slotDevRfr.importSource), Graph.Client);
        }
        if (!slotDev.frontendOnly) initServerRuntime(slotDev);
        // Initialize FrameworkRouter
        let frameworkRouter: Pinned<FrameworkRouter>;
        const types = pinned(roomy<Pinned<Type>>(slotDev.framework.fileSystemRouterTypes.length));
        for (const fsr of slotDev.framework.fileSystemRouterTypes.all()) {
          const joinedRoot = pinned(GenericPath.resolve([slotDev.graphs.root, utf8BytesSlice(fsr.root)]));
          const entry = slotDev.serverTranspiler.resolver.readDirInfoIgnoreError(joinedRoot.asSlice());
          if (entry === null) continue;
          const serverFile = slotDev.graphs.insertStaleExtraSideServer(utf8BytesSlice(fsr.entryServer), Graph.Server, RouteKind.Route);
          // Types with a missing root were skipped above, so this can differ from the index in the config.
          const typeIndex = genericIndexInit<u8>(types.length);
          const absRoot = kept(withoutTrailingSep(entry.get<Pinned<DirInfo>>().absPath));
          const ignoreUnderscores = fsr.ignoreUnderscores;
          const ignoreDirs = mappedList<Utf8Bytes, Bytes>(fsr.ignoreDirs.all(), item => kept(utf8BytesAsRef(item))).all();
          const extensions = mappedList<Utf8Bytes, Bytes>(fsr.extensions.all(), item => kept(utf8BytesAsRef(item))).all();
          const { entryClient: client, style, allowLayouts, clientPages } = fsr;
          const serverFile2 = toOpaqueFileId(serverFile);
          const clientFile = client !== null ? toOpaqueFileId(slotDev.graphs.insertStale(utf8BytesSlice(client), Graph.Client)) : null;
          const serverFileString = Optional.empty();
          types.push(
            new Type(
              absRoot,
              ignoreUnderscores,
              ignoreDirs,
              extensions,
              style,
              allowLayouts,
              clientPages,
              clientFile,
              serverFile2,
              serverFileString.moved(),
            ),
          );
          slotDev.graphs.routeLookup.put(
            serverFile,
            newRouteIndexAndRecurseFlag(Type.rootRouteIndex(typeIndex), true),
            autoContextHash_U32,
            autoContextEql_U32,
          );
        }
        frameworkRouter = FrameworkRouter.initEmpty(slotDev.graphs.root, types.all());
        slotDev.router.become(frameworkRouter);
        // TODO: move scanning to be one tick after server startup. this way the
        // line saying the server is ready shows quicker, and route errors show up
        // after that line.
        via_jsErrorFromRuntimeErrorError_ThrownRuntimeErrorError(() => scanInitialRoutes(slotDev));
        itLives = false;
        return slotDev;
      } finally {
        if (itLives) dropDevServer(slotDev);
      }
    } finally {
      if (bunWatcherLives) w.drop();
    }
  } finally {
    if (optionsLives) {
      if (optionsPartLives) {
        if (optionsPartLives2) {
          if (options.bundlerOptions.plugin !== null) options.bundlerOptions.plugin.drop();
        }
      }
    }
  }
  unreachable();
}

export function devServerDrop(self: DevServer): void {
  // For a usize test counter, wrapping at usize::MAX is unreachable in
  // practice, so a plain fetch_add is fine.
  let was: usize = DEV_SERVER_DEINIT_COUNT_FOR_TESTING[0];
  let isDone = false;
  while (!isDone) {
    const old = Relaxed.compareExchange(DEV_SERVER_DEINIT_COUNT_FOR_TESTING, 0, was, was + 1);
    isDone = old === was;
    was = old;
  }
  // Exhaustiveness check: destructuring without `..` fails to compile when a field is added,
  // removed, or renamed, forcing this Drop to be reviewed. All bindings
  // are `_` so nothing is moved; cleanup not done explicitly below
  // happens via the implicit field drops after this body returns.
  // WebSockets should be deinitialized before other parts.
  const old = pinned(self.activeWebsocketConnections.moved());
  self.activeWebsocketConnections.become(
    ZigHashMapHashMap.default2<Pinned<HmrSocket> | null, true, AutoHashContext, typeof OfAutoHashContext11>(OfAutoHashContext11),
  );
  const iterator = pinned(old.keys());
  for (let s = iterator.next_2(); s !== undefined; s = iterator.next_2()) {
    const socket = s!;
    socket.release(self);
    socket.dev = null;
    const websocket = socket.underlying;
    if (websocket !== null) anyWebSocketClose(websocket);
  }
  // The map's `Drop` runs `SerializedFailure.drop` for each value.
  // impossible to de-initialize this state correctly.
  const currentBundle = self.currentBundle;
  if (currentBundle !== null) drainCurrentBundleRequests(currentBundle);
  for (let r = self.nextBundle.requests.popFirst(); r !== null; r = self.nextBundle.requests.popFirst()) {
    const handler = r.slot().value.takeHandler();
    handlerFail(handler);
  }
  for (const value of self.sourceMaps.entries.getValues<
    Pinned<DevServerSourceMapStoreEntry>,
    Vec<Pinned<DevServerSourceMapStoreEntry>>,
    Pinned<DevServerSourceMapStoreEntry>
  >()) {
  }
  self.pendingReloadEvent.detach();
  // self.magic = undefined — no Rust equivalent; freed memory.
  const testingBatchEvents = self.testingBatchEvents;
  if (testingBatchEvents.kind === TestingBatchEventsKind.Enabled || testingBatchEvents.kind === TestingBatchEventsKind.ReleaseAfterBundle) {
    testingBatchEvents.value.entryPoints.become(EntryPointList.empty());
  }
}

function initServerRuntime(self: DevServer): void {
  const runtime = createStaticExternal(getHmrRuntime(Side.Server).code);
  // `this.global()` returns `&'static`, decoupled from `&self` — it's
  // held across the `&mut self` field assignments below.
  vm(self);
  let result: JSValue | ThrownJsError;
  try {
    const serverComponents = self.framework.serverComponents;
    result = bakeLoadInitialServerCode(runtime, serverComponents !== null && serverComponents.separateSsrGraph);
  } catch (e) {
    if (!(e instanceof ThrownJsError)) throw e;
    result = e;
  }
  if (result instanceof ThrownJsError) {
    if (result instanceof ThrownJsError) {
      const err = result.error;
      if (codeGenerationFromStrings() === CodeGenerationFromStrings.Strict) throw new ThrownJsError(err);
    }
    if (!(result instanceof ThrownJsError)) unreachable();
    const err = result.error;
    virtualMachinePrintErrorLikeObjectToConsole(vm(self), jsGlobalObjectTakeException(err));
    unreachable();
  }
  let interface_: JSValue;
  // Nothing says that what the dev server bundles is static code.
  interface_ = result;
  if (!jsValueIsObject(interface_)) unreachable();
  let result2: JSValue | null | undefined;
  try {
    result2 = jsValueGet2(interface_, "handleRequest");
  } catch (e) {
    if (!(e instanceof ThrownJsError)) throw e;
    result2 = undefined;
  }
  const x = result2 !== undefined ? result2 : null;
  if (x === null) unreachable();
  self.serverFetchFunctionCallback.become(Optional.create(x));
  let result3: JSValue | null | undefined;
  try {
    result3 = jsValueGet2(interface_, "registerUpdate");
  } catch (e) {
    if (!(e instanceof ThrownJsError)) throw e;
    result3 = undefined;
  }
  const x2 = result3 !== undefined ? result3 : null;
  if (x2 === null) unreachable();
  self.serverRegisterUpdateCallback.become(Optional.create(x2));
}

/** Deferred one tick so that the server can be up faster */
function scanInitialRoutes(self: DevServer): void {
  self.router.scanAll(self.serverTranspiler.resolver, insertionContextWrap(self.graphs));
  self.graphs.server.ensureStaleBitCapacity(true);
  self.graphs.client.ensureStaleBitCapacity(true);
}

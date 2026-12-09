"use on demand";
import type { JSObject } from "../../../bun/rust/script.ts";
import { Buf, stripPrefix } from "../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, endsWith, endsWithText, isSame, isText, startsWith, startsWithText } from "../../rust/bytes.ts";
import { Ref, caught, orNull, unreachable } from "../../rust/core.ts";
import { displayed, formatted, numberIsFinite, usizeOfFloat } from "../../rust/formatting.ts";
import { asUtf8 } from "../../rust/highway.ts";
import { u64OfFloat } from "../../rust/integers.ts";
import { at3 } from "../../rust/lists.ts";
import { boxed } from "../../rust/pointers.ts";
import { absent } from "../../rust/system.ts";
import { Vec, pinned } from "../../rust/vec.ts";
import { Relaxed, ch, letters, rawEquals, u64 } from "dough";
import {
  HTMLBundle,
  JestRunner,
  Phase,
  SCOPE_ID_ROOT,
  TestScheduleEntryKind,
  WrappedWriterMutDynWrite,
  bunTestCloneActiveStrong,
  compiledEntryPointImportsVitest,
  defineVitestGlobals,
  formatterAmfPrintAs,
  jestPrettyFormatPrintAsymmetricMatcher,
  ownGlobals,
} from "../ahead.ts";
import { i32IntoIndexInt } from "../ast/base.ts";
import { ImportKind, LOC_EMPTY, Log, Source } from "../ast/index.ts";
import { Loader as LoaderLoader, loaderFromString, loaderIsJavaScriptLike, loaderIsTypeScript } from "../ast/loader.ts";
import { ThrownToJSError, ToJSError, storeRefAsPtr } from "../ast/nodes.ts";
import type { SExpr } from "../ast/s.ts";
import { DataKind } from "../ast/stmt.ts";
import { describedFmt_U8s } from "../bun-core/comptime-string-map.ts";
import { formatJsonStringLatin1 } from "../bun-core/fmt.ts";
import {
  JsError,
  ThrownJsError,
  VIRTUAL_MODULES,
  handleOom,
  handleOom_U8sResolverErrorError,
  intoRaw_RuntimeState,
} from "../bun-core/global.ts";
import { contains, hasPrefixComptime, indexOfCharUsize } from "../bun-core/string/immutable.ts";
import { CoreString, encodedSliceToUtf8, stringViewFromBytes, utf8BytesSlice } from "../bun-core/string/index.ts";
import { MutableString } from "../bun-core/string/mutable-string.ts";
import { FD_INVALID, type Write, fdCwd, ioWriteFmt_DynWrite, writeWriteAll } from "../bun-core/util.ts";
import { ModuleInfoDeserialized, moduleInfoIntoDeserialized } from "../bundler/analyze-transpiled-module.ts";
import { FailureKind, Host, ThrownCssModuleGraphFailure, loadExports, read } from "../bundler/css-module-graph.ts";
import { ErrorKind as BundlerErrorErrorKind, ThrownBundlerErrorError } from "../bundler/error.ts";
import { ImportPathFormat, importSuffixFind, importSuffixLoader, importSuffixModule } from "../bundler/options.ts";
import {
  AlreadyBundledKind,
  ParseOptions,
  type Transpiler,
  alreadyBundledDefault,
  alreadyBundledIntoBytecode,
  alreadyBundledIsCommonJs,
} from "../bundler/transpiler.ts";
import { ERROR_CODE_ERR_MODULE_NOT_FOUND } from "../codegen/error-code.generated.ts";
import { StringArrayHashMap } from "../collections/array-hash-map.ts";
import { type AutoHashContext, HashMap, OfAutoHashContext25, autoHashContextCtxEql_U8s } from "../collections/zig-hash-map.ts";
import { dropWebcoreTypesBlob } from "../common/members.ts";
import { ThrownStringTooLong } from "../common/records.ts";
import { isModulePath } from "../css/css-modules.ts";
import type { PackageManagerAsAutoInstaller } from "../install/auto-installer.ts";
import { exprJscExprToJs } from "../js-parser-jsc/expr-jsc.ts";
import type { ThrownJsPrinterErrorError } from "../js-printer/error.ts";
import { BufferWriter, Format, ModuleInfo, Writer } from "../js-printer/index.ts";
import { ArrayBuffer } from "../jsc/array-buffer.ts";
import { createUtf8ForJs, parseDate, stringIntoJs } from "../jsc/bun-string-jsc.ts";
import { compiledProgram, isFileInExecutable } from "../jsc/compiled-program.ts";
import type { JscFormatter } from "../jsc/console-object.ts";
import { TestType } from "../jsc/debugger.ts";
import {
  ErrorKind as JscErrorErrorKind,
  type JscErrorError,
  ThrownJscErrorError,
  errorErrNameName,
  errorFrom as errorErrorFrom,
  errorFromBundlerErrorError as jscErrorErrorFromBundlerErrorError,
  errorFromErrorError,
  errorFromInstallErrorError,
  errorFromResolverErrorError,
  errorFromSystemErrno,
  errorFromToJSError,
} from "../jsc/error.ts";
import {
  RESOLVED_SOURCE_TAG_CommonJsCustomExtension,
  RESOLVED_SOURCE_TAG_Esm,
  RESOLVED_SOURCE_TAG_ExportDefaultObject,
  RESOLVED_SOURCE_TAG_ExportDefaultOnly,
  RESOLVED_SOURCE_TAG_ExportsObject,
  RESOLVED_SOURCE_TAG_Javascript,
  RESOLVED_SOURCE_TAG_JsonForObjectLoader,
  RESOLVED_SOURCE_TAG_PackageJsonTypeCommonjs,
  RESOLVED_SOURCE_TAG_PackageJsonTypeModule,
  type ResolvedSourceTag,
  errorFrom as jscErrorFrom,
  resolvedSourceTagDefault,
  viaJsError as jscViaJsError,
} from "../jsc/index.ts";
import {
  jsGlobalObjectErr,
  jsGlobalObjectTakeError,
  jsGlobalObjectThrowError,
  jsGlobalObjectThrowOutOfMemory,
  jsGlobalObjectThrowStackOverflow,
  jsGlobalObjectThrowStringTooLong,
  jsGlobalObjectThrowTypeError,
} from "../jsc/jsglobal-object.ts";
import { jsModuleLoaderImport } from "../jsc/jsmodule-loader.ts";
import {
  jsPromiseCreate,
  jsPromisePipeFrom,
  jsPromiseReject,
  jsPromiseRejectedPromiseWithCaughtException,
  jsPromiseSetHandled,
  jsPromiseToJs,
} from "../jsc/jspromise.ts";
import {
  jsValueAsNumber,
  jsValueCreateArrayFromSlice,
  jsValueCreateEmptyObject,
  jsValueGetDirectIndex,
  jsValuePut,
  jsValuePutMayBeIndex,
  jsValueThenWithValue,
} from "../jsc/jsvalue.ts";
import { FetchFlags, fetchFlagsDisableTranspiling } from "../jsc/module-loader.ts";
import { CustomLoaderKind, findLongestRegisteredExtension } from "../jsc/node-module-module.ts";
import { Bytecode, PrintedAst, ResolvedSource } from "../jsc/resolved-source.ts";
import {
  ModuleType as JscRuntimeTranspilerCacheModuleType,
  RuntimeTranspilerCache,
  RuntimeTranspilerCacheAsTranspilerCache,
} from "../jsc/runtime-transpiler-cache.ts";
import { setBreakPointOnFirstLine } from "../jsc/runtime-transpiler-store.ts";
import {
  AFTER_PRELOADS_ALL,
  type AfterPreloads,
  type InitOptions,
  RuntimeHooks,
  RuntimeSourceMapHandlerAsOnSourceMapChunk,
  VirtualMachine,
  processFetchLog,
} from "../jsc/virtual-machine.ts";
import type { Blob } from "../jsc/webcore-types.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../model/alloc/borrow.ts";
import { nameOfText } from "../model/aot-interface/module-keys.ts";
import { type EncodedSlice, cloneLatin1, cloneUtf8 } from "../model/core/string.ts";
import { Bun__onRejectPreload, Bun__onResolvePreload } from "../model/jsc/bindgen/made.ts";
import { isCompiledModule, willRunPreloads } from "../model/jsc/compiled-program.ts";
import { reportTestFoundWithLocation } from "../model/jsc/debugger.ts";
import { errorableOk } from "../model/jsc/errorable.ts";
import { bunVm, toJsValue } from "../model/jsc/js-global-object.ts";
import { JSValue, ThrownJSValue } from "../model/jsc/js-value.ts";
import { virtualMachineGet } from "../model/jsc/virtual-machine.ts";
import { isRemoved } from "../model/removable-features/state.ts";
import { resolveAndAutoInstall } from "../model/resolver/resolver.ts";
import { stopAllForReload } from "../model/runtime/api/cron.ts";
import { bodyMixinGetBlob, configureDebugger, endHotRunTimers, hasBlobUrl, moduleTypeOf } from "../model/runtime/jsc-hooks.ts";
import { virtualMachineEndPreloads } from "../model/runtime/test-runner.ts";
import { allInit } from "../model/runtime/timer.ts";
import { objectURLRegistryResolveAndDupe } from "../model/runtime/webcore/object-url-registry.ts";
import { type ScopeGuard, guard } from "../model/scopeguard.ts";
import { LocalKey2 } from "../model/std/thread/local.ts";
import { ModuleType as BundleEnumsModuleType, loaderFromApi } from "../options-types/bundle-enums.ts";
import { HotReload } from "../options-types/context.ts";
import { GlobalCache } from "../options-types/global-cache.ts";
import { isBunStandaloneFilePath } from "../options-types/index.ts";
import { Loader as SchemaLoader } from "../options-types/schema.ts";
import { Path, extension, isAbsolute, isSep } from "../paths/index.ts";
import { GenericPath } from "../paths/path.ts";
import { type BackRef, cellWithTaken, jsCellDefault_OptionMemoryPressureWatcher, newJsCell } from "../ptr/index.ts";
import type { DirInfo } from "../resolver/dir-info.ts";
import { ThrownResolverErrorError, errorName } from "../resolver/error.ts";
import { FileSystem, filenameStoreAppendSlice, filenameStoreAsInterned, filenameStoreInstance } from "../resolver/index.ts";
import { IMPORT_PATH, contentsFromPath } from "../resolver/node-fallbacks.ts";
import type { PackageJSON } from "../resolver/package-json.ts";
import { type Result, type ResultUnion, ResultUnionKind } from "../resolver/result.ts";
import { getPublicPathWithAssetPrefix } from "./api/bun-object.ts";
import {
  ErrorKind as RuntimeErrorErrorKind,
  type RuntimeErrorError,
  ThrownRuntimeErrorError,
  errorFromBundlerErrorError as runtimeErrorErrorFromBundlerErrorError,
  errorFromJsError,
  viaBundlerError,
  viaJsError as errorViaJsError,
} from "./error.ts";
import type { MemoryPressureWatcher } from "./node/memory-pressure.ts";
import type { NodeFS } from "./node/node-fs.ts";
import type { BaseScope, ScopeId, TestScheduleEntry } from "./test-runner/bun-test.ts";
import type { Pass } from "./test-runner/expect-deferred.ts";
import type { TestRunner } from "./test-runner/jest.ts";
import { blobGetLoader } from "./webcore/blob.ts";
import { isBlobUrl } from "./webcore/object-urlregistry.ts";
import { StandaloneModuleGraph, findWrittenCode, findWrittenFile } from "../standalone-graph/compiled-program.ts";
import { type SysErrorError, ThrownSysErrorError } from "../sys/error.ts";
import { File as SysFileFile } from "../sys/file.ts";
import { R_OK, access } from "../sys/index.ts";
import { Feature } from "../trim/removable-features/index.ts";
import type { URL } from "../url/index.ts";
import { REQUIRES_FILE_DESCRIPTORS, WATCH_OPEN_FLAGS, WatcherImplWatcher } from "../watcher/watcher.ts";

const THIS_FILE_IS: Bytes = letters(
  '/** This file is used when a .wasm file is ran.\n *  The transpiled contents of `./node/wasi.js` is pasted into the top of this file.\n */\nimport { WASI } from "node:wasi";\n\nconst filePath = process.argv.at(1);\nif (!filePath) {\n  var err = new Error("To run a wasm file with Bun, the first argument must be a path to a .wasm file");\n  err.name = "WasmFileNotFound";\n  throw err;\n}\n\n// The module specifier is the resolved path to the wasm file\n\nvar {\n  WASM_CWD = process.cwd(),\n  WASM_ROOT_DIR = "/",\n  WASM_ENV_STR = undefined,\n  WASM_USE_ASYNC_INIT = "1",\n} = process.env;\n\nvar env = process.env;\nif (WASM_ENV_STR?.length) {\n  env = JSON.parse(WASM_ENV_STR);\n}\n\nconst wasi = new WASI({\n  args: process.argv.slice(1),\n  env,\n  preopens: {\n    ".": WASM_CWD || process.cwd(),\n    "/": WASM_ROOT_DIR || "/",\n  },\n});\n\nlet source = globalThis.wasmSourceBytes;\nif (!source) {\n  const fs = import.meta.require("fs");\n  const file = import.meta.path;\n  source = fs.readFileSync(file);\n}\n\nconst wasm = await WebAssembly.compile(source);\n\nconst instance = !Number(WASM_USE_ASYNC_INIT)\n  ? new WebAssembly.Instance(wasm, wasi.getImports(wasm))\n  : await WebAssembly.instantiate(wasm, wasi.getImports(wasm));\n\nwasi.start(instance);\n\nprocess.reallyExit(0);\n',
);

class CssModuleHostAsHost_2 extends Host {
  constructor(readonly it: Gc<Ref<VirtualMachine>>) {
    super();
  }

  transpiler(): Transpiler {
    return cssModuleHostTranspiler(this.it);
  }

  watch(a: Bytes): void {
    cssModuleHostWatch(this.it, a);
  }

  intern(a: Bytes): Bytes | null {
    return cssModuleHostIntern(this.it, a);
  }
}

let TRANSPILE_PATH_INTERN_HERE: PerThread<Pinned<
  LocalKey2<Pinned<HashMap<Bytes, true, AutoHashContext, typeof OfAutoHashContext25>>>
> | null> = null;
function TRANSPILE_PATH_INTERN(): Pinned<LocalKey2<Pinned<HashMap<Bytes, true, AutoHashContext, typeof OfAutoHashContext25>>>> {
  return (TRANSPILE_PATH_INTERN_HERE ??= pinned(
    new LocalKey2<Pinned<HashMap<Bytes, true, AutoHashContext, typeof OfAutoHashContext25>>>(atFirst().moved()),
  ));
}

const WHAT_LOADING_GIVES_TABLE: Inline<Lasting<Loaded[]>, 23> = [0, 0, 0, 0, 2, 2, 2, 2, 2, 0, 0, 2, 2, 2, 0, 1, 1, 1, 2, 2, 0, 2, 0];

/**
 * High-tier per-VM state. Boxed + leaked in `initRuntimeState`; the raw
 * pointer is returned to `bun_jsc` as `RuntimeState` (`*mut c_void`) **and**
 * cached thread-locally so host calls can recover it without the VM.
 *
 * The low-tier `VirtualMachine` carries `()`
 * placeholders for these fields (see the placeholder field comments in
 * `VirtualMachine.rs`); until those slots widen to `*mut c_void`, the
 * thread-local is the recovery path.
 */
export class RuntimeState {
  constructor(
    /** setTimeout/setInterval heap. */
    public timer: boolean,
    /** Set in the VM that runs the files of `bun test`. */
    public testRunner: Pinned<TestRunner> | null,
    /** Innermost entered `Pass`, borrowed from a caller's stack frame; `EnteredPass.drop` pops it. */
    public matcherPass: Pinned<Pass> | null,
    /** Installed while `process.on("memoryPressure", ...)` has a listener. */
    readonly memoryPressureWatcher: MemoryPressureWatcher | null,
  ) {}
}

function atFirst(): Pinned<HashMap<Bytes, true, AutoHashContext, typeof OfAutoHashContext25>> {
  return HashMap.new(OfAutoHashContext25);
}

/** One `RuntimeState` per JS thread, cleared by `deinit_runtime_state`. */
let RUNTIME_STATE_HERE: PerThread<Gc<Ref<RuntimeState | null>> | null> = null;
function RUNTIME_STATE(): Gc<Ref<RuntimeState | null>> {
  return (RUNTIME_STATE_HERE ??= boxed(null));
}

/** This thread's `RuntimeState`. Every JS host call runs with one installed. */
export function runtimeState(): RuntimeState {
  "use inline";
  const mine = RUNTIME_STATE();
  const state = mine.value;
  return state!;
}

/** `runtimeState` for hooks that also run without one. */
export function tryRuntimeState(): RuntimeState | null {
  "use inline";
  const mine = RUNTIME_STATE();
  return mine.value !== null ? runtimeState() : null;
}

/** `runtimeState` without the thread-local. */
export function runtimeStateOf(vm: VirtualMachine): RuntimeState {
  "use inline";
  const state = vm.runtimeState as RuntimeState | null;
  return state!;
}

/**
 * Timer state + body hive-allocator + debugger configuration — everything
 * VM init does that names a `bun_runtime` type.
 */
function initRuntimeState(vm: VirtualMachine, opts: Pinned<InitOptions>): unknown {
  // `Box.new(ManuallyDrop::new(HiveAllocator::init()))` still builds the
  // ~100 KB pool in a stack temporary before moving it into the box (see
  // `HiveArray.newBoxed`). Allocate it on the heap and initialize it in
  // place instead — only the occupancy bitset is written.
  const timer = allInit();
  newJsCell<Pinned<NodeFS> | null>(null);
  const state = intoRaw_RuntimeState(
    new RuntimeState(timer, /* testRunner */ null, /* matcherPass */ null, jsCellDefault_OptionMemoryPressureWatcher()),
  );
  const mine = RUNTIME_STATE();
  mine.value = state;
  const t = vm.transpiler;
  // With a module graph, `applyStandaloneRuntimeFlags` has yet to apply `compile.autoloadTsconfig: false`.
  const graph = opts.graph;
  const readsTsconfig = graph === null || (graph.compiledProgram !== null && graph.compiledProgram.allowsCodeFromDisk);
  if (!readsTsconfig) t.configureLinkerWithAutoJsx(false);
  else t.configureLinker();
  // Note: the main-thread `ParentDeathWatchdog.installOnEventLoop` call
  // does NOT live in this hook — `initRuntimeState` fires BEFORE
  // `ensure_waker()` sets `vm.eventLoopHandle`, so on macOS the kqueue
  // registration would `.expect("uws event_loop_handle is null")`-panic.
  // The call is inlined in `VirtualMachine.init` itself, immediately after
  // the `internalLoopData.jscVm` write; `bun_jsc` already depends on
  // `bun_io` so no layering
  // break.
  // Worker init routes through this same hook but must not configure a
  // debugger, so gate on `workerPtr` to keep `vm.debugger == None` for
  // workers.
  if (opts.workerPtr === null) configureDebugger(vm, opts.debugger_);
  return state;
}

/**
 * Imports each `--preload` script once the one before has loaded, and loads `then` after the last. The promise
 * rejects like the first script that fails, or else settles like the load of `then`.
 */
function loadPreloads(vm: VirtualMachine, then: AfterPreloads): JSObject {
  "use gate";
  vm.isInPreload = true;
  willRunPreloads();
  const options = vm.transpiler.options;
  if (options.rewriteJestForTests && options.vitestGlobals) {
    try {
      try {
        defineVitestGlobals();
      } catch (e) {
        if (!(e instanceof ThrownJsError)) throw e;
        virtualMachineEndPreloads(vm);
        throw new ThrownJsError(e.error);
      }
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      throw new ThrownJscErrorError({ kind: JscErrorErrorKind.JSError });
    }
  }
  const load = jsPromiseCreate();
  // The caller reports the error, so don't also report it as an unhandled rejection.
  jsPromiseSetHandled(load);
  return continueLoad(vm, load, 0, FileSystem.get().topLevelDir(), then);
}

/** Returns `load` if there is a preload left, or else the promise of what comes after them. */
function continueLoad(vm: VirtualMachine, load: JSObject, index: usize, topLevelDir: Bytes, then: AfterPreloads): JSObject {
  if (index < vm.preload.length) {
    const preload = vm.preload.room[index];
    const start = (): void => {
      const js = jsPromiseToJs(load);
      const x = JSValue.jsNumber(index + 1);
      const via$jscErrorErrorFromJsError$ThrownJsError2: JSValue = jscViaJsError(() => ArrayBuffer.createUint8Array(topLevelDir));
      const pending = JSValue.jsNumber(then);
      const pending2 = jscViaJsError(() => jsValueCreateArrayFromSlice([js, x, via$jscErrorErrorFromJsError$ThrownJsError2, pending]));
      jsValueThenWithValue(jsPromiseToJs(importPreload(vm, preload, topLevelDir)), pending2, Bun__onResolvePreload, Bun__onRejectPreload);
    };
    try {
      start();
    } catch (e) {
      if (!(e instanceof ThrownJscErrorError)) throw e;
      virtualMachineEndPreloads(vm);
      throw new ThrownJscErrorError(e.error);
    }
    vm.setPendingInternalPromise(load);
    return load;
  }
  const keptForThisRun = virtualMachineEndPreloads(vm);
  const transpiler: Transpiler | null = vm.transpiler;
  // Under --isolate each test file gets
  // a fresh global, so preloads must re-execute for every file. Otherwise,
  // only load preloads once.
  // If another reload was deferred while this reload's preloads ran, keep the list once so it can rerun them.
  vm.preloadsKeptForReload = vm.hotReloadDeferred && vm.hotReloadCounter !== 0 && !keptForThisRun;
  // `Vec.clear` drops the `Box<[u8]>`
  // payloads but keeps capacity.
  if (!vm.testIsolationEnabled && !vm.preloadsKeptForReload) vm.preload.length = 0;
  transpiler.options.testFileImportsVitest = false;
  if (transpiler.options.rewriteJestForTests) {
    let ownTestGlobals: u32;
    try {
      ownTestGlobals = ownGlobals();
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      throw new ThrownJscErrorError({ kind: JscErrorErrorKind.JSError });
    }
    transpiler.options.ownTestGlobals = ownTestGlobals;
  }
  return vm.loadAfterPreloads(then);
}

/** `null` if `bun test` gave up on it. */
function currentLoad(vm: VirtualMachine, load: JSValue): JSObject | null {
  "use inline";
  const jsPromise = vm.getPendingInternalPromise();
  return jsPromise !== null && jsPromiseToJs(jsPromise).eq2(load) ? jsPromise : null;
}

export function onResolvePreload(given: JSValue, pending: JSValue): void {
  const vm = bunVm();
  const get = (i: u32): JSValue => jsValueGetDirectIndex(pending, i);
  const load = currentLoad(vm, get(0));
  if (load === null) return;
  const index = usizeOfFloat(jsValueAsNumber(get(1)));
  const topLevelDir = get(2).asArrayBuffer()!;
  const then = at3(AFTER_PRELOADS_ALL, usizeOfFloat(jsValueAsNumber(get(3))));
  let next: JSObject;
  try {
    next = continueLoad(vm, load, index, topLevelDir.byteSlice(), then);
  } catch (e) {
    if (!(e instanceof ThrownJscErrorError)) throw e;
    next = vm.rejectFailedLoad(e.error);
  }
  if (next !== load) jsPromisePipeFrom(load, next);
}

export function onRejectPreload(error: JSValue, pending: JSValue): void {
  const vm = bunVm();
  const load = currentLoad(vm, jsValueGetDirectIndex(pending, 0));
  if (load === null) return;
  virtualMachineEndPreloads(vm);
  jsPromiseReject(load, error);
}

/**
 * Error mapping: resolver `Failure` returns the resolver error,
 * `NotFound` returns `error.ModuleNotFound`,
 * `JSModuleLoader.import` throwing returns a rejected promise.
 */
function importPreload(vm: VirtualMachine, preloadSlice: Bytes, topLevelDir: Bytes): JSObject {
  const transpiler: Transpiler | null = vm.transpiler;
  const globalCache = vm.standaloneModuleGraph === null ? GlobalCache.read_only : GlobalCache.disable;
  // Strip "file://".
  const normalized = stripPrefix(preloadSlice, "file://") ?? preloadSlice;
  // node: builtin specifiers bypass the file resolver — JSModuleLoader
  // resolves them internally, so `bun --import node:*` works like Node's.
  let moduleName: CoreString;
  if (startsWithText(normalized, "node:")) {
    moduleName = stringViewFromBytes(normalized);
  } else {
    // ── resolve ─────────────────────────────────────────────────────
    const r: ResultUnion = resolveAndAutoInstall(transpiler.resolver, topLevelDir, normalized, ImportKind.Stmt, globalCache);
    let result: Pinned<Result>;
    switch (r.kind) {
      case ResultUnionKind.Success:
        result = r.value;
        break;
      case ResultUnionKind.Failure: {
        const e = r.value;
        const log = vm.log;
        if (log !== null) {
          log.addErrorFmt<Pinned<Source> | null>(
            null,
            LOC_EMPTY,
            `could not resolve the preload ${displayed(formatJsonStringLatin1(preloadSlice))}: ${errorName(e)}`,
          );
        }
        throw new ThrownJscErrorError(errorFromResolverErrorError(e));
      }
      case ResultUnionKind.NotFound: {
        const log = vm.log;
        if (log !== null) {
          log.addErrorFmt<Pinned<Source> | null>(null, LOC_EMPTY, `preload not found: ${displayed(formatJsonStringLatin1(preloadSlice))}`);
        }
        throw new ThrownJscErrorError({ kind: JscErrorErrorKind.ModuleNotFound });
      }
    }
    // ── import ──────────────────────────────────────────────────────
    const pathText = result.path()!.text;
    vm.preloadHash = WatcherImplWatcher.getHash(pathText);
    const importsVitest = compiledEntryPointImportsVitest(pathText);
    transpiler.options.testFileImportsVitest = importsVitest;
    moduleName = stringViewFromBytes(pathText);
  }
  // Report a preload that fails to resolve the same way as one that fails to load.
  try {
    try {
      return jsModuleLoaderImport(moduleName);
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      return jsPromiseRejectedPromiseWithCaughtException(e.error);
    }
  } catch (e) {
    if (!(e instanceof ThrownJsError)) throw e;
    throw new ThrownJscErrorError(jscErrorFrom(e.error));
  }
}

function nameTextOfBlobUrl(blobId: Bytes, vm: VirtualMachine): Pinned<Buf> | null {
  const blob = objectURLRegistryResolveAndDupe(blobId);
  if (blob === null) return null;
  let xLives = true;
  try {
    const loader2 = blobGetLoader(blob, vm);
    const loader = loader2 !== null && !blob.needsToReadFile() ? loader2 : null;
    return loader !== null ? nameOfText(loader, blob.sharedView()) : null;
  } finally {
    if (xLives) dropWebcoreTypesBlob(blob);
  }
}

/** The static `RuntimeHooks` instance handed to `bun_jsc`. */
export const __BUN_RUNTIME_HOOKS: Pinned<RuntimeHooks> = new RuntimeHooks(
  initRuntimeState,
  loadPreloads,
  hasBlobUrl,
  nameTextOfBlobUrl,
  bodyMixinGetBlob,
  /* cronClearAllReload */ stopAllForReload,
  endHotRunTimers,
);

/**
 * `TestReporterAgent.retroactivelyReportDiscoveredTests(agent, nextTestId)`.
 * When `TestReporter.enable` arrives after test
 * collection has started, walk the already-discovered scope tree, assign
 * debugger test IDs, and emit `reportTestFoundWithLocation` for each.
 * Returns `nextTestId` advanced past every ID assigned (the caller writes
 * it back into `TestReporterAgent.nextTestId`).
 */
export function retroactivelyReportDiscoveredTests(nextTestId: i32): i32 {
  const activeFile = bunTestCloneActiveStrong();
  if (activeFile === null) return nextTestId;
  let activeFileLives = true;
  try {
    // Only report if we're in collection or execution phase (tests have been
    // discovered).
    const phase = activeFile.it.value.phase;
    if (!(phase === Phase.Collection || phase === Phase.Execution)) return nextTestId;
    // Get the file path for source location info.
    const sourceUrl = stringViewFromBytes(activeFile.it.value.file.path);
    let maxId: i32 = nextTestId;
    // Use an explicit stack because describe() can nest to any depth.
    const pending = pinned(new Vec<[TestScheduleEntry, i32]>());
    const pushChildren = (pending: Pinned<Vec<[TestScheduleEntry, i32]>>, scope: ScopeId, id: i32): void => {
      const entries = activeFile.it.value.scope(scope).entries;
      cellWithTaken(entries, entries2 => {
        const all = entries2.all();
        for (let i = all.length - 1; i >= 0; i--) pending.push([all[i], id]);
      });
    };
    pushChildren(pending, SCOPE_ID_ROOT, -1);
    while (pending.length > 0) {
      const [entry, parentId] = pending.pop();
      let base: Pinned<BaseScope>;
      let testType: TestType;
      if (entry.kind === TestScheduleEntryKind.Describe) {
        const id = entry.value;
        base = activeFile.it.value.scope(id).base;
        testType = TestType.Describe;
      } else {
        const id = entry.value;
        base = activeFile.it.value.entry(id).base;
        testType = TestType.Test;
      }
      if (base.testIdForDebugger === 0) {
        maxId = (maxId + 1) | 0;
        // Assign the ID so start/end events will fire during execution.
        base.testIdForDebugger = maxId;
        const name = stringViewFromBytes(base.name ?? letters("(unnamed)"));
        reportTestFoundWithLocation(maxId, name, testType, parentId, sourceUrl, base.lineNo | 0);
      }
      if (entry.kind === TestScheduleEntryKind.Describe) pushChildren(pending, entry.value, base.testIdForDebugger);
    }
    return maxId;
  } finally {
    if (activeFileLives) activeFile.drop();
  }
}

/**
 * `Jest.runner.?.bun_test_root.onBeforePrint()` — flush the test reporter's
 * line state before user `console.log` output interleaves with it.
 */
export function consoleOnBeforePrint(): void {
  "use inline";
  const runner = JestRunner();
  if (runner !== null) runner.bunTestRoot.onBeforePrint();
}

export function consolePrintAsymmetricMatcher<C extends Exact<boolean>>(
  formatter: Pinned<JscFormatter>,
  writer_: Write,
  value: JSValue,
  c: C,
): boolean {
  "use noinline";
  // `writer_` is `&mut dyn bun_io::Write`; wrap once more so the
  // (sized) `&mut dyn bun_io::Write` satisfies `WrappedWriter<W>`'s
  // `W: bun_io::Write` bound via the blanket `impl Write for &mut W`.
  const wrapped = WrappedWriterMutDynWrite.new(writer_);
  return jestPrettyFormatPrintAsymmetricMatcher<Pinned<JscFormatter>, Write, C, WrappedWriterMutDynWrite>(
    formatter,
    wrapped,
    value,
    c,
    (formatterFormatter, tag, w, v, cell) => formatterAmfPrintAs(formatterFormatter, tag, w, v, cell, c),
    writeWriteAll,
    ioWriteFmt_DynWrite,
  );
}

function toJscFetchError(err: RuntimeErrorError): JscErrorError {
  switch (err.kind) {
    case RuntimeErrorErrorKind.Jsc:
      return err.value;
    case RuntimeErrorErrorKind.Bundler:
      return jscErrorErrorFromBundlerErrorError(err.value);
    case RuntimeErrorErrorKind.Resolver:
      return errorFromResolverErrorError(err.value);
    case RuntimeErrorErrorKind.Install:
      return errorFromInstallErrorError(err.value);
    case RuntimeErrorErrorKind.Core:
      return errorFromErrorError(err.value);
    case RuntimeErrorErrorKind.Sys:
      return errorFromSystemErrno(err.value);
    case RuntimeErrorErrorKind.Alloc:
      return errorErrorFrom();
    case RuntimeErrorErrorKind.ModuleNotFound:
      return { kind: JscErrorErrorKind.ModuleNotFound };
    case RuntimeErrorErrorKind.WriteFailed:
      return { kind: JscErrorErrorKind.WriteFailed };
    case RuntimeErrorErrorKind.JSError:
    case RuntimeErrorErrorKind.Js:
      return { kind: JscErrorErrorKind.JSError };
    default:
      return { kind: JscErrorErrorKind.ParseError };
  }
}

/**
 * Shared guard for the two parse-failure exits: register the module with the
 * Node compile cache (Unknown module type maps to CJS, matching Node).
 */
function noteCompileCacheParseFailure(path: Pinned<Path>, loader: LoaderLoader, moduleType: BundleEnumsModuleType): void {
  "use inline";
}

class TranspileArgs implements Value {
  constructor(
    public specifier: Bytes,
    readonly referrer: Bytes,
    readonly inputSpecifier: CoreString,
    readonly log: Log,
    readonly virtualSource: Pinned<Source> | null,
    readonly flags: FetchFlags,
    readonly extra: Pinned<TranspileExtra>,
  ) {}
}

class TranspileExtra implements Value {
  constructor(
    readonly path: Inline<Pinned<Path>>,
    /** `Cell`s so the `.wasm` re-entry can change them and recurse. */
    public loader: LoaderLoader,
    public moduleType: BundleEnumsModuleType,
  ) {}
}

/**
 * `ModuleLoader.transpileSourceCode(...)` — the runtime-transpiler path:
 * read file → `Transpiler.parse`
 * → `js_printer::print` → `ResolvedSource`.
 */
function transpileSourceCode(jscVm: VirtualMachine, args: Pinned<TranspileArgs>): Pinned<ResolvedSource> {
  "use inline";
  const resolvedSource = transpileSourceCodeOfAnyProvenance(jscVm, args);
  isInputStatic(jscVm, args);
  return resolvedSource;
}

export function createHtmlBundle(path: Bytes): JSValue {
  "use noinline";
  const htmlBundle = HTMLBundle.init(path);
  return HTMLBundle.toJs(htmlBundle);
}

/** Whether what is transpiled is static code (`ResolvedSource.isStatic`), so that what is made of it is. */
function isInputStatic(vm: VirtualMachine, args: Pinned<TranspileArgs>): boolean {
  const path = args.extra.path;
  const source = args.virtualSource;
  if (source !== null) {
    // The program itself, from `-e` or stdin. Any other is a plugin's text or a blob.
    const evalSource = vm.moduleLoader.evalSource;
    return evalSource !== null && evalSource === source;
  }
  return VirtualMachine.isFileOnDiskStatic(vm.standaloneModuleGraph !== null, path.text);
}

/** The body of `transpileSourceCode`, which says whether the result is static code. */
function transpileSourceCodeOfAnyProvenance(jscVm: VirtualMachine, args: Pinned<TranspileArgs>): Pinned<ResolvedSource> {
  const extra = args.extra;
  const { path, loader, moduleType } = extra;
  const disableTranspilying = fetchFlagsDisableTranspiling(args.flags);
  const { specifier, referrer, inputSpecifier } = args;
  // ── disable_transpiling fast-path for non-JS-like loaders ───────────────
  if (disableTranspilying) {
    let javaScriptLike = loaderIsJavaScriptLike(loader);
    if (!javaScriptLike) {
      switch (loader) {
        case LoaderLoader.Toml:
        case LoaderLoader.Yaml:
        case LoaderLoader.Json5:
        case LoaderLoader.Xml:
        case LoaderLoader.Text:
        case LoaderLoader.Json:
        case LoaderLoader.Jsonc:
          javaScriptLike = true;
          break;
        default:
          javaScriptLike = false;
      }
    }
    if (!javaScriptLike) {
      const sourceUrl = inputSpecifier.createIfDifferent(path.text);
      return new ResolvedSource(
        /* sourceCode */ CoreString.default(),
        sourceUrl,
        /* isCommonjsModule */ false,
        /* cjsCustomExtensionIndex */ JSValue.default(),
        JSValue.default(),
        resolvedSourceTagDefault(),
        /* alreadyBundled */ false,
        /* dependsOnMoreThanSource */ false,
      );
    }
  }
  switch (loader) {
    case LoaderLoader.Js:
    case LoaderLoader.Jsx:
    case LoaderLoader.Ts:
    case LoaderLoader.Tsx:
    case LoaderLoader.Json:
    case LoaderLoader.Jsonc:
    case LoaderLoader.Toml:
    case LoaderLoader.Yaml:
    case LoaderLoader.Json5:
    case LoaderLoader.Xml:
    case LoaderLoader.Text:
    case LoaderLoader.Md: {
      // ────────────────────────────────────────────────────────────────────
      // JS-like + JSON/TOML/YAML/text/md — the parse→print path.
      // ────────────────────────────────────────────────────────────────────
      // `ASTMemoryAllocator::Scope`.
      // `Transpiler.resetStore`. Inline only the
      // block-store half; `AstAlloc` gets its own per-transpile state
      // below, so the side module's long-lived state is not touched.
      const hash = WatcherImplWatcher.getHash(path.text);
      const main = jscVm.getMain();
      const mainHash = jscVm.mainHash;
      const isMain = main !== null && main.length === path.text.length && mainHash === hash && isSame(main, path.text);
      const isPreload = jscVm.isInPreload && jscVm.preloadHash === hash;
      // ── Arena take/give-back ────────────────────────────────────────
      // Reuse the per-VM arena. `give_back_arena` is cleared on the
      // ParseError path, which leaves it for the caller to inspect.
      // Captured before `arena` moves into `arenaGuard` (the Box
      // interior is address-stable across the move).
      const old = jscVm.moduleLoader.transpileSourceCodeArena;
      jscVm.moduleLoader.transpileSourceCodeArena = null;
      // Note: a scopeguard so `?`-early-returns still run the cleanup.
      const arenaGuard: Pinned<
        ScopeGuard<[VirtualMachine, true, boolean, FetchFlags], (a: [VirtualMachine, true, boolean, FetchFlags]) => void>
      > = guard<[VirtualMachine, true, boolean, FetchFlags]>([jscVm, true, true, args.flags], ([givenJscVm, , giveBack, flags]) => {
        if (!giveBack) {
          // When `give_back_arena == false`, ownership is held past
          // `processFetchLog` so log spans pointing into the
          // arena stay valid. The ParseError path that flips
          // `give_back=false` is LIVE: the caller
          // (`Bun__transpileFile` → `processFetchLog`, spec
          // :1112-1114) reads `log` entries whose spans point
          // into arena-owned source bytes. Freeing here would be
          // a use-after-free.
          //
          // Park the `Box<Arena>` in the per-VM slot
          // UN-reset. `Bun__transpileFile`'s `_reset_arena` guard
          // (`ModuleLoader.reset_arena`) runs after
          // `processFetchLog` and resets/reclaims it then —
          // matching the spec lifetime.
          givenJscVm.moduleLoader.transpileSourceCodeArena = true as true | null;
          return;
        }
        if (flags !== FetchFlags.PrintSource) {
          // See `MimallocArena::reset_retain_with_limit`
          // for why this is a no-op-until-limit rather
          // than a bump-pointer reset (each fresh
          // `mi_heap`'s first alloc pays
          // `mi_arena_pages_alloc` → bitmap memset).
          //
          // PERF NOTE: the over-limit branch of this is
          // `MimallocArena::reset()` = `mi_heap_destroy`
          // + `mi_heap_new`, and `mi_heap_destroy` is
          // the costly half (per-page free-list/bitmap
          // teardown, plus `_mi_stats_merge_from`'s
          // `mi_stats_t` walk when stats are compiled in).
          // Because `AstAlloc::deallocate` is a no-op (the
          // AST graph is abandoned, not freed — see the
          // `Expr.Data.cloneIn` aliasing invariant in
          // `ast_alloc.rs`), this heap's footprint only
          // *grows* across retained modules, so a tight
          // cap means a `mi_heap_destroy` every few
          // modules — and `next lint` transpiles a few
          // hundred. `mi_heap_collect` can't substitute:
          // it only returns *empty* pages, and there are
          // none while the dead AST blocks pin them. So
          // the lever is the cap: raise it to the spec's
          // 8 MB (matching every other
          // `reset_retain_with_limit` call site) so the
          // common case retains the warm heap and the
          // destroy fires ~4× less often. This re-adds the
          // ~6 MB anon-rw mid-run footprint that commit
          // bfe6056b1e8e shaved off by going to 2 MB —
          // accepted: the lint/create-next RSS budget has
          // headroom, and the
          // per-destroy CPU is the bigger lever.
          if (givenJscVm.smol) {
          }
        }
        givenJscVm.moduleLoader.transpileSourceCodeArena = true;
      });
      try {
        // Per-transpile `AstAlloc` state spilling into the transpile
        // arena. Declared after `arenaGuard` so it drops before the
        // guard can reset that heap.
        const cache = RuntimeTranspilerCache.default();
        // ── Swap `vm.transpiler.log` (and linker/resolver/pm logs) ──────
        // `parseMaybeReturnFileOnly` writes diagnostics
        // to `vm.transpiler.log`; the per-call `args.log` is what
        // `Bun__transpileFile` later passes to `processFetchLog`
        //. Without this swap, parse errors land in the
        // VM's stale log and the user-visible error formatting reads an
        // empty buffer.
        // Note: `vm.transpiler` is already read live below
        // (`.resetStore()`, `.linker`, `.log` at :338) so the original
        // "uninitialized Transpiler" gate was stale.
        // `transpiler.log` is never null (set in `Transpiler.init`).
        const oldLog = jscVm.transpiler.log;
        const oldLogNn = oldLog!;
        const argsLogNn = args.log;
        const transpiler: Transpiler | null = jscVm.transpiler;
        transpiler.log = args.log;
        transpiler.resolver.log = argsLogNn;
        transpiler.linker.log = args.log;
        const pm = transpiler.resolver.packageManager;
        if (pm !== null) (pm as PackageManagerAsAutoInstaller).it.log = args.log;
        const logGuard = pinned(
          guard<Transpiler | null, Transpiler | null | undefined>(transpiler, transpiler2 => {
            transpiler2!.log = oldLog;
            transpiler2!.resolver.log = oldLogNn;
            transpiler2!.linker.log = oldLog;
            const pm = transpiler2!.resolver.packageManager;
            if (pm !== null) {
              (pm as PackageManagerAsAutoInstaller).it.log = oldLog;
              return;
            }
          }),
        );
        try {
          const isNodeOverride = startsWith(specifier, IMPORT_PATH);
          const hasAnyMacroRemappings = jscVm.hasAnyMacroRemappings;
          let macroRemappings: Pinned<StringArrayHashMap<Pinned<StringArrayHashMap<Bytes>>>>;
          if (!hasAnyMacroRemappings || isNodeOverride) {
            macroRemappings = StringArrayHashMap.default2();
          } else {
            // Note: `MacroMap`'s value type
            // (`StringArrayHashMap<Box<[u8]>>`) has only the fallible
            // `clone() -> Result<_, AllocError>` (no trait `Clone`), so
            // the outer map can't be `clone()`d generically. Re-key
            // shallowly here matching `transpiler` and treat
            // the inner OOM as a process-fatal alloc failure.
            const src = jscVm.transpiler.options.macroRemap;
            if (src.inner.isEmpty()) {
              // Hot path: a module with no `--define`/`with { type: "macro" }`
              // remappings skips the per-entry re-key + per-value fallible
              // `clone()` entirely.
              macroRemappings = StringArrayHashMap.default2();
            } else {
              const m = pinned(StringArrayHashMap.default2<Pinned<StringArrayHashMap<Bytes>>>());
              const all = src.inner.keys.all();
              const stringArrayHashMaps = src.inner.values.all();
              const count = Math.min(all.length, stringArrayHashMaps.length);
              for (let i = 0; i < count; i++) {
                const k = all[i];
                const v = stringArrayHashMaps[i];
                m.insert(k, handleOom<Pinned<StringArrayHashMap<Bytes>>>(v.clone_3()));
              }
              macroRemappings = m;
            }
          }
          // Only JS-like loaders get the cjs/esm wrapper hint.
          const loader2 = loader;
          const moduleTypeOnlyForWrappables =
            loader2 === LoaderLoader.Js || loader2 === LoaderLoader.Jsx || loader2 === LoaderLoader.Ts || loader2 === LoaderLoader.Tsx
              ? moduleType
              : BundleEnumsModuleType.Unknown;
          const inputFile: Gc<Ref<Pinned<SysFileFile> | null>> = new Ref<Pinned<SysFileFile> | null>(null);
          try {
            // ── Node-fallback virtual source ────────────────────────────────
            let virtualSource = args.virtualSource;
            let fallbackSource: Pinned<Source>;
            if (isNodeOverride) {
              const code = contentsFromPath(specifier);
              if (code !== null) {
                const fallbackPath = pinned(Path.initWithNamespace(specifier, letters("node")));
                fallbackSource = new Source(
                  fallbackPath.copy(),
                  /* contents */ { kind: CowKind.Borrowed, value: code },
                  /* identifierName */ { kind: CowKind.Borrowed, value: NOTHING },
                  i32IntoIndexInt(0),
                );
                virtualSource = fallbackSource;
              }
            }
            // ════════════════════════════════════════════════════════════════
            // Transpiler::parse — the read-file step happens inside
            // `parseMaybeReturnFileOnly` (it opens `path` itself when
            // `virtualSource` is `null`).
            // ════════════════════════════════════════════════════════════════
            // Keep the one-shot
            // `setBreakPointOnFirstLine()` last so it is only
            // consumed when the other conditions hold.
            const setBreakpointOnFirstLine =
              isMain && jscVm.debugger_ !== null && jscVm.debugger_.setBreakpointOnFirstLine && setBreakPointOnFirstLine();
            const options = jscVm.transpiler.options;
            const dataUrlBody = pinned(new Buf());
            // Strip the CJS wrapper for the eval/stdin
            // entry point.
            const path2 = pinned(path.copy());
            const jsx = pinned(options.jsx.clone());
            const { emitDecoratorMetadata, experimentalDecorators, useDefineForClassFields } = options;
            const injectJestGlobals = options.rewriteJestForTests;
            const isTestEntryPoint = (isMain || isPreload) && options.rewriteJestForTests;
            const runtimeTranspilerCache =
              !disableTranspilying && !RuntimeTranspilerCache.isDisabledByEnv() ? new RuntimeTranspilerCacheAsTranspilerCache(cache) : null;
            const removeCjsModuleWrapper = isMain && jscVm.moduleLoader.evalSource !== null;
            const parseOptions = pinned(
              new ParseOptions(
                /* dirnameFd */ FD_INVALID,
                /* fileDescriptor */ null,
                /* openedFile */ inputFile,
                path2.moved(),
                loader,
                jsx.moved(),
                macroRemappings.moved(),
                /* macroLastArgument */ null,
                virtualSource,
                dataUrlBody,
                /* replaceExports */ StringArrayHashMap.default2(),
                injectJestGlobals,
                isTestEntryPoint,
                setBreakpointOnFirstLine,
                emitDecoratorMetadata,
                experimentalDecorators,
                useDefineForClassFields,
                removeCjsModuleWrapper,
                /* dontBundleTwice */ true,
                /* allowCommonjs */ true,
                moduleTypeOnlyForWrappables,
                runtimeTranspilerCache,
                /* keepJsonAndTomlAsOneStatement */ true,
                /* allowBytecodeCache */ true,
              ),
            );
            const own = jscVm.transpiler.findAotPackageConfig(parseOptions.path.text, loader);
            if (own !== null) parseOptions.applyAotPackageConfig(own);
            // Both the file-only and transpiled arms hit the same
            // `parseInternal` body, so
            // dispatch at runtime via the const-generic bool.
            const returnFileOnly = disableTranspilying || loader === LoaderLoader.Json;
            const parseResult = returnFileOnly
              ? transpiler.parseMaybeReturnFileOnly(parseOptions, null, true)
              : transpiler.parseMaybeReturnFileOnly(parseOptions, null, false);
            // The block moves the whole `Option`, so its borrow of `dataUrlBody` ends with the print.
            if (parseResult === null) {
              // Register with watcher even on parse failure.
              if (!disableTranspilying) maybeWatchFile(jscVm, inputFile, isNodeOverride, path, hash);
              // give_back_arena = false
              const virtualMachine = arenaGuard.value;
              if (virtualMachine === null) unreachable();
              arenaGuard.value = [virtualMachine[0], virtualMachine[1], false, virtualMachine[3]];
              // Node compile cache: record the failed module so exit-time
              // persist logs the "was not initialized" skip (Node parity).
              noteCompileCacheParseFailure(path, loader, moduleType);
              throw new ThrownRuntimeErrorError({ kind: RuntimeErrorErrorKind.ParseError });
            }
            // `.wasm` discovered post-parse: recurse with
            // the parsed source as virtual.
            if (parseResult.loader === LoaderLoader.Wasm) {
              const wasmExtra = pinned(new TranspileExtra(path.copy(), LoaderLoader.Wasm, BundleEnumsModuleType.Unknown));
              // Re-enter with `&parseResult.source` as `virtualSource`.
              return transpileSourceCode(
                jscVm,
                new TranspileArgs(args.specifier, args.referrer, args.inputSpecifier, args.log, parseResult.source, args.flags, wasmExtra),
              );
            }
            // Register with watcher on success too.
            if (!disableTranspilying) maybeWatchFile(jscVm, inputFile, isNodeOverride, path, hash);
            if (transpiler.log!.errors > 0) {
              const virtualMachine = arenaGuard.value;
              if (virtualMachine === null) unreachable();
              arenaGuard.value = [virtualMachine[0], virtualMachine[1], false, virtualMachine[3]];
              // Node compile cache: record the failed module so exit-time
              // persist logs the "was not initialized" skip (Node parity).
              noteCompileCacheParseFailure(path, loader, moduleType);
              throw new ThrownRuntimeErrorError({ kind: RuntimeErrorErrorKind.ParseError });
            }
            // Set before the early returns below (cache hit, `// @bun`):
            // every later module load is gated on this flag.
            if (isMain && !disableTranspilying) jscVm.hasLoaded = true;
            const isBunTest = jscVm.transpiler.options.rewriteJestForTests;
            if ((isMain || isPreload) && !disableTranspilying && isBunTest) {
              const importsVitest = cache.importsVitest() || parseResult.ast.importRecords.all().some(x => isText(x.path.text, "vitest"));
              transpiler.options.testFileImportsVitest = importsVitest;
            }
            const source = parseResult.source;
            // Raw JSON: hand the source bytes straight to JSC.
            if (loader === LoaderLoader.Json) {
              const sourceCode = cloneUtf8(cowDeref_U8s(source.contents));
              const sourceUrl = inputSpecifier.createIfDifferent(path.text);
              const tag = RESOLVED_SOURCE_TAG_JsonForObjectLoader;
              return new ResolvedSource(
                sourceCode,
                sourceUrl,
                /* isCommonjsModule */ false,
                /* cjsCustomExtensionIndex */ JSValue.default(),
                JSValue.default(),
                tag,
                /* alreadyBundled */ false,
                /* dependsOnMoreThanSource */ false,
              );
            }
            // disable_transpiling: return raw source.
            if (disableTranspilying) {
              if (args.flags !== FetchFlags.PrintSource) unreachable();
              const sourceCode = cloneUtf8(cowDeref_U8s(source.contents));
              const sourceUrl = inputSpecifier.createIfDifferent(path.text);
              return new ResolvedSource(
                sourceCode,
                sourceUrl,
                /* isCommonjsModule */ false,
                /* cjsCustomExtensionIndex */ JSValue.default(),
                JSValue.default(),
                resolvedSourceTagDefault(),
                /* alreadyBundled */ false,
                /* dependsOnMoreThanSource */ false,
              );
            }
            if (loader === LoaderLoader.Text && compiledProgram() !== null) {
              const jsvalueForExport = caught(() => stringIntoJs(cloneUtf8(cowDeref_U8s(parseResult.source.contents))), ThrownJsError);
              if (!!(jsvalueForExport instanceof ThrownJsError)) throw new ThrownRuntimeErrorError(errorFromJsError(JsError.Thrown));
              const sourceUrl = inputSpecifier.createIfDifferent(path.text);
              const tag = RESOLVED_SOURCE_TAG_ExportDefaultOnly;
              return new ResolvedSource(
                /* sourceCode */ CoreString.default(),
                sourceUrl,
                /* isCommonjsModule */ false,
                /* cjsCustomExtensionIndex */ JSValue.default(),
                jsvalueForExport,
                tag,
                /* alreadyBundled */ false,
                /* dependsOnMoreThanSource */ false,
              );
            }
            // JSON/TOML/YAML/JSON5/XML: export as a JS object.
            switch (loader as LoaderLoader) {
              case LoaderLoader.Json:
              case LoaderLoader.Jsonc:
              case LoaderLoader.Toml:
              case LoaderLoader.Yaml:
              case LoaderLoader.Json5:
              case LoaderLoader.Xml: {
                let jsvalueForExport: JSValue;
                if (parseResult.empty) {
                  jsvalueForExport = jsValueCreateEmptyObject(0);
                } else {
                  // `ast.parts.at(0).stmts[0].data.s_expr.value.toJS(...)`
                  // — `Expr` lives in `bun_js_parser` (no JSC dep), so
                  // the JS materialization is the `bun_js_parser_jsc`
                  // extension fn.
                  const stmt = parseResult.ast.parts.room[0].stmts[0];
                  const data = stmt.data;
                  if (data.kind !== DataKind.SExpr) unreachable();
                  const sExpr = data.value;
                  // Parser guarantees JSON/TOML/YAML produce a single
                  // `SExpr` part; anything else is a parser bug.
                  const result = caught(() => exprJscExprToJs(storeRefAsPtr<Pinned<SExpr>>(sExpr)!.value), ThrownToJSError);
                  if (!(result instanceof ThrownToJSError)) {
                    const v = result as JSValue;
                    jsvalueForExport = v;
                  } else {
                    const e = result.error;
                    throw new ThrownRuntimeErrorError(
                      errorFromJsError(
                        e === ToJSError.JSError
                          ? JsError.Thrown
                          : e === ToJSError.OutOfMemory
                            ? jsGlobalObjectThrowOutOfMemory()
                            : jsGlobalObjectThrowError<JscErrorError>(
                                errorFromToJSError(e),
                                "Failed to convert the module to JavaScript",
                                errorErrNameName,
                              ),
                      ),
                    );
                  }
                }
                const sourceUrl = inputSpecifier.createIfDifferent(path.text);
                const tag = RESOLVED_SOURCE_TAG_ExportsObject;
                return new ResolvedSource(
                  /* sourceCode */ CoreString.default(),
                  sourceUrl,
                  /* isCommonjsModule */ false,
                  /* cjsCustomExtensionIndex */ JSValue.default(),
                  jsvalueForExport,
                  tag,
                  /* alreadyBundled */ false,
                  /* dependsOnMoreThanSource */ false,
                );
              }
            }
            // already-bundled (bytecode cache hit).
            if (parseResult.alreadyBundled.kind !== AlreadyBundledKind.None) {
              // The bytes live
              // in `AlreadyBundled::Bytecode(Box<[u8]>)`, which would drop
              // when `parseResult` drops on return — UAF on the C++ side.
              // Move the variant out and `heap::alloc` so ownership
              // transfers to C++ exactly as in the spec.
              const alreadyBundled = parseResult.alreadyBundled;
              parseResult.alreadyBundled = alreadyBundledDefault();
              const isCommonjsModule = alreadyBundledIsCommonJs(alreadyBundled);
              const bytecodeCache = Bytecode.owned(alreadyBundledIntoBytecode(alreadyBundled));
              const sourceCode = cloneLatin1(cowDeref_U8s(source.contents));
              const sourceUrl = inputSpecifier.createIfDifferent(path.text);
              return new ResolvedSource(
                sourceCode,
                sourceUrl,
                isCommonjsModule,
                /* cjsCustomExtensionIndex */ JSValue.default(),
                JSValue.default(),
                resolvedSourceTagDefault(),
                /* alreadyBundled */ true,
                /* dependsOnMoreThanSource */ false,
              );
            }
            // Empty .cjs/.cts: synthetic `(function(){})`.
            if (parseResult.empty as boolean) {
              if (loader === LoaderLoader.Js || loader === LoaderLoader.Ts) {
                const ext = extension(source.path.text);
                if (isText(ext, ".cjs") || isText(ext, ".cts")) {
                  const sourceCode = CoreString.staticString("(function(){})");
                  const sourceUrl = inputSpecifier.createIfDifferent(path.text);
                  const tag = RESOLVED_SOURCE_TAG_Javascript;
                  return new ResolvedSource(
                    sourceCode,
                    sourceUrl,
                    /* isCommonjsModule */ true,
                    /* cjsCustomExtensionIndex */ JSValue.default(),
                    JSValue.default(),
                    tag,
                    /* alreadyBundled */ false,
                    /* dependsOnMoreThanSource */ false,
                  );
                }
              }
            }
            // RuntimeTranspilerCache hit: skip print.
            const entry = cache.entry;
            cache.entry = null;
            if (entry !== null) {
              // Register the cached sourcemap so error
              // stacks remap to original positions even on a cache hit.
              let result: true | ThrownJsPrinterErrorError;
              const old = entry.sourcemap;
              entry.sourcemap = NOTHING;
              result = jscVm.sourceMappings.putMappings(source, new MutableString(Buf.of(old)));
              // Rebuild the cached ESM record for the
              // isolation source-provider cache (same shape as
              // `RuntimeTranspilerStore`).
              const moduleInfo =
                jscVm.useIsolationSourceProviderCache() &&
                entry.metadata.moduleType !== JscRuntimeTranspilerCacheModuleType.Cjs &&
                entry.esmRecord.length !== 0
                  ? ModuleInfoDeserialized.createFromCachedRecord(entry.esmRecord)
                  : null;
              // Node compile cache hook (transpiler-cache-hit path); must
              // read `outputCode` before it is consumed below. UTF-16
              // output would hash differently than the print path — skip.
              const isCommonjsModule = entry.metadata.moduleType === JscRuntimeTranspilerCacheModuleType.Cjs;
              const sourceCode = entry.outputCode;
              entry.outputCode = CoreString.default();
              // When the cached entry was detected as
              // CJS but lives inside a `"type":"module"` package, emit
              // `package_json_type_module` so the C++ loader applies the
              // correct evaluation context on cache hits.
              let tag: ResolvedSourceTag;
              if (isCommonjsModule && source.path.isFile()) {
                const dirInfo = caught(() => transpiler.resolver.readDirInfo(source.path.getName().dir), ThrownResolverErrorError);
                let pkg: Pinned<PackageJSON> | null;
                if (!(dirInfo instanceof ThrownResolverErrorError) && dirInfo !== null) {
                  const packageJson = dirInfo.get<Pinned<DirInfo>>().packageJson;
                  const enclosingPackageJson = dirInfo.get<Pinned<DirInfo>>().enclosingPackageJson;
                  pkg = packageJson ?? enclosingPackageJson;
                } else {
                  pkg = null;
                }
                if (pkg !== null && pkg.moduleType === BundleEnumsModuleType.Esm) tag = RESOLVED_SOURCE_TAG_PackageJsonTypeModule;
                else tag = RESOLVED_SOURCE_TAG_Javascript;
              } else {
                tag = RESOLVED_SOURCE_TAG_Javascript;
              }
              const sourceUrl = inputSpecifier.createIfDifferent(path.text);
              return new ResolvedSource(
                sourceCode,
                sourceUrl,
                isCommonjsModule,
                /* cjsCustomExtensionIndex */ JSValue.default(),
                JSValue.default(),
                tag,
                /* alreadyBundled */ false,
                /* dependsOnMoreThanSource */ false,
              );
            }
            // Link import records.
            viaBundlerError(() =>
              transpiler!.linker.link(transpiler!.options, path, parseResult, jscVm.origin, ImportPathFormat.AbsolutePath, true),
            );
            const printedAst = PrintedAst.new(parseResult.ast);
            const isCommonjsModule = printedAst.isCommonjsModule;
            // Collect the ESM record while printing, for the isolation
            // source-provider cache (same shape as `RuntimeTranspilerStore`).
            let moduleInfo: Pinned<ModuleInfo> | null =
              jscVm.useIsolationSourceProviderCache() && !isCommonjsModule && loaderIsJavaScriptLike(loader)
                ? ModuleInfo.create(loaderIsTypeScript(loader))
                : null;
            // Propagate top-level-await to the
            // cached module record (see the matching note in
            // RuntimeTranspilerStore.rs for why this matters under
            // --isolate / --parallel).
            if (moduleInfo !== null) moduleInfo.flags.hasTla = !parseResult.ast.topLevelAwaitKeyword.isEmpty();
            // ── js_printer::print ───────────────────────────────────────
            const old = jscVm.moduleLoader.sourceCodePrinter;
            jscVm.moduleLoader.sourceCodePrinter = null as Pinned<Writer> | null;
            const printer = pinned(
              guard<Pinned<Writer>>(old ?? pinned(Writer.default()), printer2 => {
                jscVm.moduleLoader.sourceCodePrinter = printer2;
              }),
            );
            try {
              printer.value!.ctx.reset();
              const mapper = jscVm.sourceMapHandler(cache);
              // The arena of the AST, not that of the VM's transpiler.
              let printResult: usize | ThrownBundlerErrorError;
              try {
                if (arenaGuard.value === null) unreachable();
                printResult = jscVm.transpiler.printWithSourceMap(
                  parseResult,
                  printer.value!,
                  Format.EsmAscii,
                  new RuntimeSourceMapHandlerAsOnSourceMapChunk(boxed(mapper)),
                  moduleInfo,
                );
              } catch (e) {
                if (!(e instanceof ThrownBundlerErrorError)) throw e;
                printResult = e;
              }
              // The printer never took ownership of `moduleInfo`;
              // drop it here mirroring the async-path error arm.
              if (printResult instanceof ThrownBundlerErrorError) moduleInfo = null as Pinned<ModuleInfo> | null;
              try {
                const result = printResult as usize | ThrownBundlerErrorError;
                if (result instanceof ThrownBundlerErrorError) throw result;
              } catch (e) {
                if (!(e instanceof ThrownBundlerErrorError)) throw e;
                throw new ThrownRuntimeErrorError(runtimeErrorErrorFromBundlerErrorError(e.error));
              }
              // `moduleInfo.asDeserialized()`: finalize the printer-filled
              // record into the FFI shape `Zig::SourceProvider` takes.
              const moduleInfo3 = moduleInfo !== null ? moduleInfoIntoDeserialized(moduleInfo) : null;
              // Watcher path uses ref-counted source.
              if (jscVm.isWatcherEnabled()) {
                const written = printer.value!.ctx.getWritten();
                try {
                  try {
                    return jscVm.refCountedResolvedSource(printedAst, written, inputSpecifier, path.text);
                  } catch (e) {
                    if (!(e instanceof ThrownStringTooLong)) throw e;
                    throw new ThrownJsError(jsGlobalObjectThrowStringTooLong());
                  }
                } catch (e) {
                  if (!(e instanceof ThrownJsError)) throw e;
                  throw new ThrownRuntimeErrorError(errorFromJsError(e.error));
                }
              }
              // Final ResolvedSource.
              const loader2 = loader as LoaderLoader;
              let tag: ResolvedSourceTag;
              switch (loader2) {
                case LoaderLoader.Json:
                case LoaderLoader.Jsonc:
                  tag = RESOLVED_SOURCE_TAG_JsonForObjectLoader;
                  break;
                case LoaderLoader.Js:
                case LoaderLoader.Jsx:
                case LoaderLoader.Ts:
                case LoaderLoader.Tsx: {
                  // A `.cjs` under `"type":"module"` still tags as `PackageJsonTypeModule`.
                  const dir: Bytes = path.getName().dir;
                  let moduleType_: BundleEnumsModuleType;
                  if (path.isFile() && isAbsolute(dir)) {
                    const result = caught(() => transpiler!.resolver.readDirInfo(dir), ThrownResolverErrorError);
                    if (!(result instanceof ThrownResolverErrorError) && result !== null) {
                      const dirInfo = result as BackRef<Pinned<DirInfo>, Pinned<DirInfo>>;
                      const packageJson = dirInfo.get<Pinned<DirInfo>>().packageJson;
                      const enclosingPackageJson = dirInfo.get<Pinned<DirInfo>>().enclosingPackageJson;
                      const packageJSON = packageJson ?? enclosingPackageJson;
                      moduleType_ = packageJSON !== null ? packageJSON.moduleType : moduleType;
                    } else {
                      moduleType_ = moduleType;
                    }
                  } else {
                    moduleType_ = moduleType;
                  }
                  const moduleType2 = moduleType_ as BundleEnumsModuleType;
                  if (moduleType2 === BundleEnumsModuleType.Esm) tag = RESOLVED_SOURCE_TAG_PackageJsonTypeModule;
                  else if (moduleType2 === BundleEnumsModuleType.Cjs) tag = RESOLVED_SOURCE_TAG_PackageJsonTypeCommonjs;
                  else tag = RESOLVED_SOURCE_TAG_Javascript;
                  break;
                }
                default:
                  tag = RESOLVED_SOURCE_TAG_Javascript;
              }
              // Node compile cache hook (sync transpile path). `fetch` copies
              // `written`; the printer may be replaced below.
              const written = printer.value!.ctx.getWritten();
              const writtenLen = written.length;
              const sourceCode = cloneLatin1(written);
              // `printer.ctx.buffer.deinit()`: release the
              // large/--smol print buffer now instead of holding it until the
              // next transpile. Replacing the printer drops the old buffer
              // (same shape as RuntimeTranspilerStore).
              if (writtenLen > 0x200000 || jscVm.smol) printer.value!.become(Writer.init(BufferWriter.init()));
              const base = ResolvedSource.printed(printedAst, sourceCode);
              return new ResolvedSource(
                base.sourceCode,
                /* sourceUrl */ inputSpecifier.createIfDifferent(path.text),
                base.isCommonjsModule,
                base.cjsCustomExtensionIndex,
                base.jsvalueForExport,
                tag,
                base.alreadyBundled,
                base.dependsOnMoreThanSource,
              );
            } finally {
              printer.drop();
            }
          } finally {
            if (inputFile.value !== null) inputFile.value.drop();
          }
        } finally {
          logGuard.drop_4();
        }
        unreachable();
      } finally {
        arenaGuard.drop();
      }
      unreachable();
    }
    case LoaderLoader.Napi:
    case LoaderLoader.C:
      // The `.node` fast-paths in `moduleLoaderFetch` / `overridableRequire`
      // only match module keys that literally end in `.node`, so `?query`
      // suffixes and `--loader <ext>:napi` mappings still reach here.
      throw new ThrownRuntimeErrorError(
        errorFromJsError(jsGlobalObjectThrowTypeError("To load Node-API modules, use require() or process.dlopen instead of import.")),
      );
    case LoaderLoader.Wasm: {
      // ────────────────────────────────────────────────────────────────────
      // .wasm
      // ────────────────────────────────────────────────────────────────────
      const main = jscVm.getMain();
      if (isText(referrer, "undefined") && main !== null && isSame(main, path.text)) {
        // Stash the WASM bytes on
        // `globalThis.wasmSourceBytes` so the wasi runner avoids
        // reading the file twice.
        const source = args.virtualSource;
        if (source !== null) {
          const jsValue = toJsValue();
          const via$runtimeErrorErrorFromJsError$ThrownJsError2: JSValue = errorViaJsError(() =>
            ArrayBuffer.createUint8Array(cowDeref_U8s(source.contents)),
          );
          jsValuePut<Bytes>(jsValue, letters("wasmSourceBytes"), via$runtimeErrorErrorFromJsError$ThrownJsError2);
        }
        const sourceCode = CoreString.static(THIS_FILE_IS);
        const sourceUrl = inputSpecifier.createIfDifferent(path.text);
        const tag = RESOLVED_SOURCE_TAG_Esm;
        return new ResolvedSource(
          sourceCode,
          sourceUrl,
          /* isCommonjsModule */ false,
          /* cjsCustomExtensionIndex */ JSValue.default(),
          JSValue.default(),
          tag,
          /* alreadyBundled */ false,
          /* dependsOnMoreThanSource */ false,
        );
      }
      // Recurse as `.file`.
      extra.loader = LoaderLoader.File;
      extra.moduleType = BundleEnumsModuleType.Unknown;
      return transpileSourceCode(jscVm, args);
    }
    case LoaderLoader.Sqlite:
    case LoaderLoader.SqliteEmbedded: {
      // ────────────────────────────────────────────────────────────────────
      // .sqlite / .sqlite_embedded
      // ────────────────────────────────────────────────────────────────────
      const hot = jscVm.hotReload === HotReload.Hot;
      const sqliteModuleSourceCodeString = hot ? SQLITE_MODULE_SOURCE_HOT : SQLITE_MODULE_SOURCE;
      const sourceCode = cloneUtf8(sqliteModuleSourceCodeString);
      const sourceUrl = inputSpecifier.createIfDifferent(path.text);
      const tag = RESOLVED_SOURCE_TAG_Esm;
      return new ResolvedSource(
        sourceCode,
        sourceUrl,
        /* isCommonjsModule */ false,
        /* cjsCustomExtensionIndex */ JSValue.default(),
        JSValue.default(),
        tag,
        /* alreadyBundled */ false,
        /* dependsOnMoreThanSource */ false,
      );
    }
    case LoaderLoader.Html: {
      // ────────────────────────────────────────────────────────────────────
      // .html
      // ────────────────────────────────────────────────────────────────────
      if (disableTranspilying) {
        const sourceUrl = inputSpecifier.createIfDifferent(path.text);
        const tag = RESOLVED_SOURCE_TAG_Esm;
        return new ResolvedSource(
          /* sourceCode */ CoreString.default(),
          sourceUrl,
          /* isCommonjsModule */ false,
          /* cjsCustomExtensionIndex */ JSValue.default(),
          JSValue.default(),
          tag,
          /* alreadyBundled */ false,
          /* dependsOnMoreThanSource */ false,
        );
      }
      if (isRemoved(Feature.Bundler)) absent("bun_runtime::removed_feature::throw_for_removed_feature");
      const htmlBundle = createHtmlBundle(path.text);
      const sourceUrl = inputSpecifier.createIfDifferent(path.text);
      const tag = RESOLVED_SOURCE_TAG_ExportDefaultObject;
      return new ResolvedSource(
        /* sourceCode */ CoreString.default(),
        sourceUrl,
        /* isCommonjsModule */ false,
        /* cjsCustomExtensionIndex */ JSValue.default(),
        /* jsvalueForExport */ htmlBundle,
        tag,
        /* alreadyBundled */ false,
        /* dependsOnMoreThanSource */ false,
      );
    }
    default: {
      // ────────────────────────────────────────────────────────────────────
      // Everything else — file loader: `export default <path>`.
      // ────────────────────────────────────────────────────────────────────
      if (disableTranspilying) {
        const sourceUrl = inputSpecifier.createIfDifferent(path.text);
        const tag = RESOLVED_SOURCE_TAG_Esm;
        return new ResolvedSource(
          /* sourceCode */ CoreString.default(),
          sourceUrl,
          /* isCommonjsModule */ false,
          /* cjsCustomExtensionIndex */ JSValue.default(),
          JSValue.default(),
          tag,
          /* alreadyBundled */ false,
          /* dependsOnMoreThanSource */ false,
        );
      }
      if ((args.virtualSource as Pinned<Source> | null) === null) autoWatchFile(jscVm, path.text);
      // `export default <path string>`.
      if ((loader as LoaderLoader) === LoaderLoader.Css) {
        if (isModulePath(path.text)) {
          if (isRemoved(Feature.Bundler)) absent("bun_runtime::removed_feature::throw_for_removed_feature");
          const exports = cssModuleExports(jscVm, path.text, args.virtualSource, args.log);
          const sourceUrl = inputSpecifier.createIfDifferent(path.text);
          const tag = RESOLVED_SOURCE_TAG_ExportsObject;
          return new ResolvedSource(
            /* sourceCode */ CoreString.default(),
            sourceUrl,
            /* isCommonjsModule */ false,
            /* cjsCustomExtensionIndex */ JSValue.default(),
            /* jsvalueForExport */ exports,
            tag,
            /* alreadyBundled */ false,
            /* dependsOnMoreThanSource */ false,
          );
        }
        // The bundler emits `{}` as the JS stub for a plain CSS import
        // (esbuild parity); match that here instead of leaking the file path
        // as the default export.
        const jsvalueForExport = jsValueCreateEmptyObject(0);
        const sourceUrl = inputSpecifier.createIfDifferent(path.text);
        const tag = RESOLVED_SOURCE_TAG_ExportDefaultObject;
        return new ResolvedSource(
          /* sourceCode */ CoreString.default(),
          sourceUrl,
          /* isCommonjsModule */ false,
          /* cjsCustomExtensionIndex */ JSValue.default(),
          jsvalueForExport,
          tag,
          /* alreadyBundled */ false,
          /* dependsOnMoreThanSource */ false,
        );
      }
      let value: JSValue;
      if (!jscVm.origin.isEmpty()) {
        // Rewrite `specifier` against `vm.origin` so
        // importing an asset via the file loader yields the public URL,
        // not the absolute filesystem path.
        const publicPath = pinned(new Buf());
        const origin = jscVm.origin;
        const topLevelDir = FileSystem.get().topLevelDir();
        getPublicPathWithAssetPrefix(specifier, topLevelDir, origin, NOTHING, publicPath);
        try {
          value = createUtf8ForJs(publicPath.bytes());
        } catch (e) {
          if (!(e instanceof ThrownJsError)) throw e;
          throw new ThrownRuntimeErrorError({ kind: RuntimeErrorErrorKind.JSError });
        }
      } else {
        try {
          value = createUtf8ForJs(path.text);
        } catch (e) {
          if (!(e instanceof ThrownJsError)) throw e;
          throw new ThrownRuntimeErrorError({ kind: RuntimeErrorErrorKind.JSError });
        }
      }
      const sourceUrl = inputSpecifier.createIfDifferent(path.text);
      const tag = RESOLVED_SOURCE_TAG_ExportDefaultObject;
      return new ResolvedSource(
        /* sourceCode */ CoreString.default(),
        sourceUrl,
        /* isCommonjsModule */ false,
        /* cjsCustomExtensionIndex */ JSValue.default(),
        value,
        tag,
        /* alreadyBundled */ false,
        /* dependsOnMoreThanSource */ false,
      );
    }
  }
}

/**
 * Register the just-opened file
 * with the dev-server watcher (if enabled, absolute, and not in
 * `node_modules`). Factored out of the two call sites.
 */
export function maybeWatchFile(
  jscVm: VirtualMachine,
  inputFile: Ref<Pinned<SysFileFile> | null>,
  isNodeOverride: boolean,
  path: Pinned<Path>,
  hash: u32,
): void {
  const watcher = jscVm.bunWatcher;
  if (watcher === null) return;
  if (inputFile.value === null) return;
  if (isNodeOverride || !isAbsolute(path.text) || contains(path.text, letters("node_modules"))) return;
  let result: true | ThrownSysErrorError;
  try {
    const old = inputFile.value;
    inputFile.value = null;
    watcher.value.addFile(old, path.text, hash);
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    result = e;
  }
}

/** Like `maybeWatchFile`, for a file the transpiler didn't open itself. */
function autoWatchFile(jscVm: VirtualMachine, pathText: Bytes): void {
  const watcher = jscVm.bunWatcher;
  if (watcher === null) return;
  if (!isAbsolute(pathText) || contains(pathText, letters("node_modules"))) return;
  // kqueue watchers need a file descriptor to receive event notifications on it; inotify/win32 watch by path.
  let file: Pinned<SysFileFile> | null;
  if (REQUIRES_FILE_DESCRIPTORS) {
    const path = pinned(GenericPath.fromU8(pathText));
    const file2 = caught(() => SysFileFile.open(path.asSlice(), WATCH_OPEN_FLAGS, 0), ThrownSysErrorError);
    if (!(file2 instanceof ThrownSysErrorError)) file = file2;
    else return;
  } else {
    file = null;
  }
  const file2 = file;
  let fileLives = true;
  try {
    const hash = WatcherImplWatcher.getHash(pathText);
    let result: true | ThrownSysErrorError;
    try {
      fileLives = false;
      watcher.value.addFile(file, pathText, hash);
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
}

function cssModuleHostTranspiler(self: Ref<VirtualMachine>): Transpiler {
  return self.value.transpiler;
}

function cssModuleHostWatch(self: Ref<VirtualMachine>, path: Bytes): void {
  autoWatchFile(self.value, path);
}

function cssModuleHostIntern(self: Ref<VirtualMachine>, path: Bytes): Bytes | null {
  return internTranspilePath(path);
}

/** Builds the same object `Bun.build` emits as the CSS module's default export. */
function cssModuleExports(jscVm: VirtualMachine, pathText: Bytes, virtualSource: Pinned<Source> | null, log: Log): JSValue {
  "use cold";
  let contents: Cow<Bytes, Pinned<Buf>>;
  if (virtualSource !== null) {
    contents = { kind: CowKind.Borrowed, value: cowDeref_U8s(virtualSource.contents) };
  } else {
    const buf = read(pathText, log);
    if (buf === null) throw new ThrownRuntimeErrorError({ kind: RuntimeErrorErrorKind.ParseError });
    contents = { kind: CowKind.Owned, value: buf };
  }
  let exports: Pinned<Vec<[Pinned<Buf>, Pinned<Buf>]>> | ThrownCssModuleGraphFailure;
  try {
    exports = loadExports(new CssModuleHostAsHost_2(new Ref<VirtualMachine>(jscVm)), pathText, cowDeref_U8s(contents));
  } catch (e) {
    if (!(e instanceof ThrownCssModuleGraphFailure)) throw e;
    exports = e;
  }
  if (exports instanceof ThrownCssModuleGraphFailure) {
    if (exports instanceof ThrownCssModuleGraphFailure && exports.error.kind === FailureKind.StackOverflow)
      throw new ThrownRuntimeErrorError(errorFromJsError(jsGlobalObjectThrowStackOverflow()));
    if (!(exports instanceof ThrownCssModuleGraphFailure && exports.error.kind === FailureKind.Path)) unreachable();
    const error = exports.error.value;
    throw new ThrownRuntimeErrorError(runtimeErrorErrorFromBundlerErrorError(error));
  }
  const object = jsValueCreateEmptyObject(exports.length);
  const all = exports.all();
  for (const [name, value] of all) {
    errorViaJsError(() =>
      jsValuePutMayBeIndex(
        object,
        cloneUtf8(name.bytes()),
        errorViaJsError(() => createUtf8ForJs(value.bytes())),
      ),
    );
  }
  return object;
}

const SQLITE_MODULE_SOURCE_HOT: Bytes = bytesOf(
  "// Generated code\nimport {Database} from 'bun:sqlite';\nconst {path} = import.meta;\n\n// Don't reload the database if it's already loaded\nconst registry = (globalThis[Symbol.for(\"bun:sqlite:hot\")] ??= new Map());\n\nexport let db = registry.get(path);\nexport const __esModule = true;\nif (!db) {\n   // Load the database\n   db = new Database(path);\n   registry.set(path, db);\n}\n\nexport default db;\n",
);

const SQLITE_MODULE_SOURCE: Bytes = bytesOf(
  "// Generated code\nimport {Database} from 'bun:sqlite';\nexport const db = new Database(import.meta.path);\n\nexport const __esModule = true;\nexport default db;\n",
);

/**
 * Maps the wire `Api::Loader` (`#[repr(u8)]`, `_none = 254`) discriminant that
 * crosses the C++ boundary as `forceLoader: u8` to the runtime
 * `Loader`. Exhaustive match (any unknown tag — including 0, which
 * `api::Loader` never uses — collapses to `null`).
 */
function forceLoaderFromApiU8(apiLoader: u8): LoaderLoader | null {
  switch (apiLoader) {
    case 1:
      return LoaderLoader.Jsx;
    case 2:
      return LoaderLoader.Js;
    case 3:
      return LoaderLoader.Ts;
    case 4:
      return LoaderLoader.Tsx;
    case 5:
      return LoaderLoader.Css;
    case 6:
      return LoaderLoader.File;
    case 7:
      return LoaderLoader.Json;
    case 8:
      return LoaderLoader.Jsonc;
    case 9:
      return LoaderLoader.Toml;
    case 10:
      return LoaderLoader.Wasm;
    case 11:
      return LoaderLoader.Napi;
    case 12:
      return LoaderLoader.Base64;
    case 13:
      return LoaderLoader.Dataurl;
    case 14:
      return LoaderLoader.Text;
    case 15:
      return LoaderLoader.Bunsh;
    case 16:
      return LoaderLoader.Sqlite;
    case 17:
      return LoaderLoader.SqliteEmbedded;
    case 18:
      return LoaderLoader.Html;
    case 19:
      return LoaderLoader.Yaml;
    case 20:
      return LoaderLoader.Json5;
    case 21:
      return LoaderLoader.Md;
    case 22:
      return LoaderLoader.Xml;
    case 23:
      return LoaderLoader.C;
    default:
      // 254 = `_none`; everything else is open-tail.
      return null;
  }
}

/**
 * `Fs.Path.loader(&jscVm.transpiler.options.loaders)` — re-spelt against
 * `LoaderHashTable` (= `StringArrayHashMap<bun_ast::Loader>`).
 */
export function loaderForPath(path: Pinned<Path>, loaders: Pinned<StringArrayHashMap<LoaderLoader>>): LoaderLoader | null {
  if (path.isDataUrl()) return LoaderLoader.Dataurl;
  const name = path.getName();
  const ext = name.ext;
  const result = loaders.get(ext) ?? loaderFromString(ext);
  if (result === null || result === LoaderLoader.Json) {
    const str = name.filename;
    if (isText(str, "package.json") || isText(str, "bun.lock")) return LoaderLoader.Jsonc;
    if (endsWithText(str, ".jsonc")) return LoaderLoader.Jsonc;
    if ((startsWithText(str, "tsconfig.") || startsWithText(str, "jsconfig.")) && endsWithText(str, ".json")) return LoaderLoader.Jsonc;
  }
  return result;
}

/**
 * Strip the VM's origin
 * host/path prefix and split off the `?query`.
 */
function normalizeSpecifierForLoader(origin: Pinned<URL>, slice_: Bytes): [Bytes, Bytes, Bytes] {
  let slice = slice_;
  if (slice.length === 0) return [slice, slice, NOTHING];
  // In a `data:` URL everything after the comma is the payload; a `?` is
  // part of the data, not a query string.
  if (hasPrefixComptime(slice, letters("data:"))) return [slice, slice, NOTHING];
  const { host, path: opath } = origin;
  if (startsWith(slice, host)) slice = slice.subarray(host.length);
  if (opath.length > 1 && startsWith(slice, opath)) slice = slice.subarray(opath.length);
  const specifier = slice;
  let query = NOTHING;
  const i = indexOfCharUsize(slice, ch("?"));
  if (i !== null) {
    query = slice.subarray(i);
    slice = slice.subarray(0, i);
  }
  return [slice, specifier, query];
}

/** Result of `getLoaderAndVirtualSource`. */
class LoaderResult implements Value {
  constructor(
    public loader: LoaderLoader | null,
    readonly virtualSource: Pinned<Source> | null,
    readonly path: Inline<Pinned<Path>>,
    readonly isMain: boolean,
    /** The specifier is an object URL. */
    readonly isBlob: boolean,
    readonly specifier: Bytes,
    /** Always `null` for non-JS-like loaders (not needed there). */
    readonly packageJson: Pinned<PackageJSON> | null,
  ) {}
}

function getLoaderAndVirtualSource(
  specifierStr: Bytes,
  jscVm: VirtualMachine,
  virtualSourceToUse: Ref<Pinned<Source> | null>,
  sourceBlob: Ref<Blob | null>,
  typeAttributeStr: Bytes | null,
): Pinned<LoaderResult> {
  const [normalizedFilePathFromSpecifier, specifier, query] = normalizeSpecifierForLoader(jscVm.origin, specifierStr);
  let path: Pinned<Path> = Path.init(normalizedFilePathFromSpecifier);
  // A `data:` URL has no file name. What follows its last "." is part of the module's text.
  let loader: LoaderLoader | null = startsWithText(path.text, "data:") ? null : loaderForPath(path, jscVm.transpiler.options.loaders);
  let virtualSource: Pinned<Source> | null = null;
  const attributeLoader = typeAttributeStr !== null ? loaderFromString(typeAttributeStr) : null;
  const suffix = attributeLoader !== null ? null : importSuffixFind(query, loader);
  // Synthetic `[eval]`/`[stdin]` source.
  const evalSource = jscVm.moduleLoader.evalSource;
  if (evalSource !== null) {
    const isEval = specifier.length > EVAL.length && endsWith(specifier, EVAL) && isSep(specifier[specifier.length - EVAL.length - 1]);
    const isStdin = specifier.length > STDIN.length && endsWith(specifier, STDIN) && isSep(specifier[specifier.length - STDIN.length - 1]);
    if (isEval || isStdin) {
      virtualSource = evalSource as Pinned<Source> | null;
      loader = LoaderLoader.Tsx;
    }
  }
  // `blob:` ObjectURL → in-memory virtual source.
  const isBlob = isBlobUrl(specifier);
  if (isBlob) {
    const blob = objectURLRegistryResolveAndDupe(specifier.subarray(5));
    if (blob !== null) {
      // The caller's slot keeps the blob alive for `'a`.
      sourceBlob.value = blob as Blob | null;
      const sourceBlobBlob = sourceBlob.value!;
      loader = blobGetLoader(sourceBlobBlob, jscVm);
      // "file:" loader makes no sense for blobs, so default to tsx.
      const filename = sourceBlobBlob.storePath();
      if (filename !== null) {
        // Only treat it as a file if it is a `Bun.file()`.
        if (sourceBlobBlob.needsToReadFile()) path = Path.init(filename);
      }
      if (!sourceBlobBlob.needsToReadFile()) {
        virtualSourceToUse.value = Source.initPathString(path.text, sourceBlobBlob.sharedView());
        virtualSource = virtualSourceToUse.value!;
      }
    } else {
      throw new ThrownRuntimeErrorError({ kind: RuntimeErrorErrorKind.BlobNotFound });
    }
  } else {
    const module: Pinned<Source> | null = suffix !== null ? importSuffixModule(suffix, path.text, specifier) : null;
    if (module !== null) {
      virtualSourceToUse.value = module as Pinned<Source> | null;
      virtualSource = virtualSourceToUse.value;
      path = Path.init(specifier);
    } else {
      done3: {
        if (virtualSource === null) {
          const loader2 = attributeLoader ?? (suffix !== null ? importSuffixLoader(suffix) : null);
          const loader3 = loader2 ?? loader;
          const written =
            loader3 !== null &&
            (loader3 === LoaderLoader.Json ||
              loader3 === LoaderLoader.Jsonc ||
              loader3 === LoaderLoader.Json5 ||
              loader3 === LoaderLoader.Toml ||
              loader3 === LoaderLoader.Yaml ||
              loader3 === LoaderLoader.Xml ||
              loader3 === LoaderLoader.Md ||
              loader3 === LoaderLoader.Text ||
              loader3 === LoaderLoader.Css)
              ? findWrittenFile(path.text)
              : findWrittenCode(path.text);
          if (written !== null) {
            const contents = caught((): Pinned<Buf> => SysFileFile.readFromFd(fdCwd(), written), ThrownSysErrorError);
            if (!(contents instanceof ThrownSysErrorError)) {
              // What the program has written is on the disk.
              virtualSourceToUse.value = new Source(
                Path.init(path.text),
                { kind: CowKind.Owned, value: contents },
                /* identifierName */ { kind: CowKind.Borrowed, value: NOTHING },
                i32IntoIndexInt(0),
              );
              virtualSource = virtualSourceToUse.value;
              break done3;
            }
          }
        }
        if (virtualSource === null) {
          const graph = StandaloneModuleGraph.getRef();
          const file = graph !== null ? (graph.findAtSourcePath(path.text) ?? graph.findAssetUnderRoot(path.text)) : null;
          if (file !== null) {
            // An executable compiled in place serves an embedded file that is no longer on disk, on every load of the module.
            // Any other compiled program serves what is embedded under its own root.
            const path2 = pinned(Path.init(path.text));
            const contents: Cow<Bytes, Pinned<Buf>> = { kind: CowKind.Borrowed, value: file.utf8Contents() };
            virtualSourceToUse.value = new Source(
              path2.moved(),
              contents,
              /* identifierName */ { kind: CowKind.Borrowed, value: NOTHING },
              i32IntoIndexInt(0),
            );
            virtualSource = virtualSourceToUse.value;
          }
        }
      }
    }
  }
  const loader2 = attributeLoader ?? (suffix !== null ? importSuffixLoader(suffix) : null);
  loader = loader2 ?? loader;
  const main = jscVm.getMain();
  const isMain =
    (main !== null && isSame(main, specifier)) || (jscVm.isInPreload && jscVm.preloadHash === WatcherImplWatcher.getHash(specifier));
  // package.json sniff for `.js`/`.ts` module-type.
  const isJsLike = loader !== null ? loaderIsJavaScriptLike(loader) : true;
  const packageJson: Pinned<PackageJSON> | null = isJsLike ? packageJsonOf(jscVm, path) : null;
  return new LoaderResult(loader, virtualSource, path.copy(), isMain, isBlob, specifier, packageJson);
}

const EVAL: Bytes = bytesOf("[eval]");
const STDIN: Bytes = bytesOf("[stdin]");

function packageJsonOf(jscVm: VirtualMachine, path: Pinned<Path>): Pinned<PackageJSON> | null {
  const dir = path.getName().dir;
  if (!isAbsolute(dir)) return null;
  const dirInfo = caught(() => jscVm.transpiler.resolver.readDirInfo(dir), ThrownResolverErrorError);
  if (!(dirInfo instanceof ThrownResolverErrorError) && dirInfo !== null) {
    const packageJson = dirInfo.get<Pinned<DirInfo>>().packageJson;
    const enclosingPackageJson = dirInfo.get<Pinned<DirInfo>>().enclosingPackageJson;
    return packageJson ?? enclosingPackageJson;
  }
  return null;
}

/** Interns `value` into the process-lifetime `FilenameStore`, once per distinct content. */
function internTranspilePath(value: Bytes): Bytes {
  // Fast path: `value` already lives in the process-lifetime `FilenameStore`
  // backing arena (resolver-interned, or a prior `internTranspilePath`
  // result) — no hash, no probe, no append.
  filenameStoreInstance();
  const interned = filenameStoreAsInterned(true, value);
  if (interned !== null) return interned;
  const f = (cell: Pinned<HashMap<Bytes, true, AutoHashContext, typeof OfAutoHashContext25>>): Bytes => {
    const keyValue = cell.getKeyValue(value);
    if (keyValue !== null) {
      const interned = keyValue[0];
      return interned;
    }
    let result: Bytes | ThrownResolverErrorError;
    try {
      filenameStoreInstance();
      result = filenameStoreAppendSlice(true, value);
    } catch (e) {
      if (!(e instanceof ThrownResolverErrorError)) throw e;
      result = e;
    }
    const interned = handleOom_U8sResolverErrorError(result);
    cell.insertTrue(interned, true, autoHashContextCtxEql_U8s);
    return interned;
  };
  return f(TRANSPILE_PATH_INTERN().value);
}

/** What loading a file with a loader gives. */
const enum Loaded {
  /** The file runs code of its own. */
  Code,
  /** An object of Bun's with methods: a database, a page. */
  HostObject,
  /** Strings, numbers, plain objects and arrays. */
  Data,
}

function whatLoadingGives(loader: LoaderLoader): Loaded {
  return WHAT_LOADING_GIVES_TABLE[loader];
}

/** What reading `path` answers where no file can be read there. */
function unreadableFileError(specifier: CoreString, referrer: CoreString, log: Log, path: Bytes): JSValue | null {
  const pathZ = pinned(GenericPath.fromU8(path));
  let result: Pinned<SysErrorError> | null;
  try {
    access(pathZ.asSlice(), R_OK);
    result = null;
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    result = e.error;
  }
  if (result === null) return null;
  const error = result;
  log.addErrorFmt<Pinned<Source> | null>(
    null,
    LOC_EMPTY,
    `Could not read "${asUtf8(path)}": ${formatted(f => describedFmt_U8s(error.getName(), f))}`,
  );
  return processFetchLog(specifier, referrer, log, { kind: JscErrorErrorKind.ModuleNotFound });
}

function loaderRefusalError(
  specifier: CoreString,
  referrer: CoreString,
  isCommonjsRequire: boolean,
  loader: LoaderLoader,
  lr: Pinned<LoaderResult>,
  log: Log,
): JSValue | null {
  const refusal = refusalOfWhatLoadingGives(specifier, isCommonjsRequire, loader);
  if (refusal === null) return null;
  const isReadFromDisk =
    loaderIsJavaScriptLike(loader) &&
    lr.virtualSource === null &&
    !startsWithText(lr.path.text, "data:") &&
    !isBunStandaloneFilePath(lr.path.text) &&
    !isCompiledModule(lr.path.text);
  if (isReadFromDisk) {
    const error = unreadableFileError(specifier, referrer, log, lr.path.text);
    if (error !== null) return error;
  }
  return refusal;
}

function refusalOfWhatLoadingGives(specifier: CoreString, isCommonjsRequire: boolean, loader: LoaderLoader): JSValue | null {
  if (compiledProgram() === null) return null;
  const changed: JSValue | null = null as JSValue | null;
  if (changed !== null) return changed;
  const loaded = whatLoadingGives(loader);
  if (loaded === Loaded.Data) return null;
  // Whether an executable holds a native addon is a matter of how it is packaged, which a test run cannot know.
  if (loader === LoaderLoader.Napi && isFileInExecutable(specifier)) return null;
  const refusal = (loaded as Loaded) === Loaded.Code ? null : null;
  return refusal;
}

/** Modules that must always transpile on-thread (see `Bun__transpileFile`). */
const ALWAYS_SYNC_MODULES: Lasting<Bytes[]> = [letters("reflect-metadata")];

export function transpileFile(
  jscVm: VirtualMachine,
  specifier: CoreString,
  referrer: CoreString,
  typeAttribute: CoreString | null,
  ret: Ref<Pinned<ResolvedSource> | ThrownJSValue>,
  allowPromise: boolean,
  isCommonjsRequire: boolean,
  forceLoader: u8,
  moduleLoader: JSValue,
): unknown {
  "use noinline";
  const forceLoaderType = forceLoaderFromApiU8(forceLoader);
  // Create a fresh parse log.
  // Note: per §Allocators the explicit allocator threads are dropped.
  const log = Log.init();
  const specifier2 = specifier.toUtf8();
  const referrerSlice = referrer.toUtf8();
  const typeAttributeStr = typeAttribute !== null ? typeAttribute.asUtf8() : null;
  let virtualSourceToUse: Pinned<Source> | null = null;
  let sourceBlob: Blob | null = null;
  try {
    let result: Pinned<LoaderResult> | ThrownRuntimeErrorError;
    try {
      const ref = new Ref<Pinned<Source> | null>(virtualSourceToUse);
      const ref2 = new Ref<Blob | null>(sourceBlob);
      try {
        result = getLoaderAndVirtualSource(utf8BytesSlice(specifier2), jscVm, ref, ref2, typeAttributeStr);
      } finally {
        virtualSourceToUse = ref.value;
        sourceBlob = ref2.value;
      }
    } catch (e) {
      if (!(e instanceof ThrownRuntimeErrorError)) throw e;
      result = e;
    }
    if (result instanceof ThrownRuntimeErrorError) {
      const js = jsGlobalObjectErr(ERROR_CODE_ERR_MODULE_NOT_FOUND, "Blob not found").toJs();
      let resolvedSource: Pinned<ResolvedSource> | ThrownJSValue;
      try {
        resolvedSource = new ThrownJSValue(js);
      } catch (e) {
        if (!(e instanceof ThrownJSValue)) throw e;
        resolvedSource = e;
      }
      ret.value = resolvedSource;
      return null;
    }
    const lr = result;
    const hadBlob = lr.isBlob;
    // ── force_loader / require.extensions override ──────────────────────────
    if (forceLoaderType !== null) {
      // Note: `@branchHint(.unlikely)` dropped (no stable Rust equiv).
      lr.loader = forceLoaderType as LoaderLoader | null;
    } else if (isCommonjsRequire && jscVm.hasMutatedBuiltInExtensions > 0) {
      const entry = findLongestRegisteredExtension(jscVm, utf8BytesSlice(specifier2));
      if (entry !== null) {
        const customLoader = entry;
        if (customLoader.kind === CustomLoaderKind.Loader) {
          lr.loader = customLoader.value;
        } else {
          const strong = customLoader.value;
          let resolvedSource: Pinned<ResolvedSource> | ThrownJSValue;
          try {
            const cjsCustomExtensionIndex = strong.get();
            const tag = RESOLVED_SOURCE_TAG_CommonJsCustomExtension;
            resolvedSource = errorableOk(
              new ResolvedSource(
                /* sourceCode */ CoreString.default(),
                /* sourceUrl */ CoreString.default(),
                /* isCommonjsModule */ false,
                cjsCustomExtensionIndex,
                JSValue.default(),
                tag,
                /* alreadyBundled */ false,
                /* dependsOnMoreThanSource */ false,
              ),
            );
          } catch (e) {
            if (!(e instanceof ThrownJSValue)) throw e;
            resolvedSource = e;
          }
          ret.value = resolvedSource;
          return null;
        }
      }
    }
    const loader = lr.loader;
    if (loader !== null) {
      const error = loaderRefusalError(specifier, referrer, isCommonjsRequire, loader, lr, log);
      if (error !== null) {
        let resolvedSource: Pinned<ResolvedSource> | ThrownJSValue;
        try {
          resolvedSource = new ThrownJSValue(error);
        } catch (e) {
          if (!(e instanceof ThrownJSValue)) throw e;
          resolvedSource = e;
        }
        ret.value = resolvedSource;
        return null;
      }
    }
    const moduleType = moduleTypeOf(lr.path, lr.packageJson);
    const pkg = lr.packageJson;
    const pkgName = pkg !== null ? (pkg.name.length !== 0 ? pkg.name : null) : null;
    // ── Concurrent-transpiler dispatch (`transpile_async:` block) ───────────
    // We only run the transpiler concurrently when we can — today that's import statements and
    // import expressions. Node compile cache: lazily initialize from env on the first fetch.
    block: {
      const concurrentLoader = lr.loader ?? LoaderLoader.File;
      const { hasLoaded, isInPreload } = jscVm;
      const storeEnabled = jscVm.transpilerStore.enabled;
      if (
        !hadBlob &&
        lr.virtualSource === null &&
        allowPromise &&
        (hasLoaded || isInPreload) &&
        loaderIsJavaScriptLike(concurrentLoader) &&
        !lr.isMain &&
        storeEnabled
      ) {
        // With the Node compile cache enabled, transpile on-thread so the
        // fetch hook sees every module.
        // Disgusting workaround: polyfills like
        // `reflect-metadata` are CJS-with-side-effects that other ESM
        // depends on synchronously, so they must transpile on-thread.
        if (pkgName !== null) {
          for (const alwaysSync of ALWAYS_SYNC_MODULES) if (isSame(pkgName, alwaysSync)) break block;
        }
        jscVm.transpiler.findAotPackageConfig(lr.path.text, concurrentLoader);
        absent("bun_jsc::runtime_transpiler_store::transpile");
      }
    }
    // ── Synchronous-loader fallback ────────────────────────────────────────
    // Note: hoisted out of `unwrap_or_else` into a
    // labelled block so the `CustomLoader.Custom` arm can write `*ret` and
    // `return null` — a closure cannot perform a non-local return.
    let synchronousLoader: LoaderLoader;
    block2: {
      const l = lr.loader;
      if (l !== null) {
        synchronousLoader = l;
        break block2;
      }
      const { hasLoaded, isInPreload } = jscVm;
      if (hasLoaded || isInPreload) {
        // Extensionless files in this context are treated as the JS loader.
        if (lr.path.getName().ext.length === 0 || startsWithText(lr.path.text, "data:")) {
          synchronousLoader = LoaderLoader.Tsx;
          break block2;
        }
        // Unknown extensions are to be treated as file loader.
        if (isCommonjsRequire) {
          if (jscVm.commonjsCustomExtensions.inner.len() > 0 && jscVm.hasMutatedBuiltInExtensions === 0) {
            const entry = findLongestRegisteredExtension(jscVm, lr.path.text);
            if (entry !== null) {
              const customLoader = entry;
              if (customLoader.kind === CustomLoaderKind.Loader) {
                synchronousLoader = customLoader.value;
                break block2;
              }
              const strong = customLoader.value;
              let resolvedSource: Pinned<ResolvedSource> | ThrownJSValue;
              try {
                const cjsCustomExtensionIndex = strong.get();
                const tag = RESOLVED_SOURCE_TAG_CommonJsCustomExtension;
                resolvedSource = errorableOk(
                  new ResolvedSource(
                    /* sourceCode */ CoreString.default(),
                    /* sourceUrl */ CoreString.default(),
                    /* isCommonjsModule */ false,
                    cjsCustomExtensionIndex,
                    JSValue.default(),
                    tag,
                    /* alreadyBundled */ false,
                    /* dependsOnMoreThanSource */ false,
                  ),
                );
              } catch (e) {
                if (!(e instanceof ThrownJSValue)) throw e;
                resolvedSource = e;
              }
              ret.value = resolvedSource;
              return null;
            }
          }
          // For Node.js compatibility, requiring a file with an unknown
          // extension is treated as a JS file.
          synchronousLoader = LoaderLoader.Ts;
          break block2;
        }
        // For ESM, Bun treats unknown extensions as the file loader.
        synchronousLoader = LoaderLoader.File;
      } else {
        // Unless it's potentially the main module — important so that
        // `bun run ./foo-i-have-no-extension` works.
        synchronousLoader = LoaderLoader.Tsx;
      }
    }
    if (lr.loader === null) {
      const error = loaderRefusalError(specifier, referrer, isCommonjsRequire, synchronousLoader, lr, log);
      if (error !== null) {
        let resolvedSource: Pinned<ResolvedSource> | ThrownJSValue;
        try {
          resolvedSource = new ThrownJSValue(error);
        } catch (e) {
          if (!(e instanceof ThrownJSValue)) throw e;
          resolvedSource = e;
        }
        ret.value = resolvedSource;
        // Reset the module loader's arena on scope exit.
        return null;
      }
    }
    // ── `ModuleLoader.transpileSourceCode(...)` ─────────────────────────────
    const extra = pinned(new TranspileExtra(lr.path.copy(), synchronousLoader, moduleType));
    const args = pinned(
      new TranspileArgs(lr.specifier, utf8BytesSlice(referrerSlice), specifier, log, lr.virtualSource, FetchFlags.Transpile, extra),
    );
    const resolved = caught(() => transpileSourceCode(jscVm, args), ThrownRuntimeErrorError);
    if (!(resolved instanceof ThrownRuntimeErrorError)) {
      const result = caught((): Pinned<ResolvedSource> => errorableOk(resolved), ThrownJSValue);
      ret.value = result;
    } else {
      const err = resolved.error;
      const value = transpileErrorValue(specifier, referrer, log, err);
      if (value !== null) {
        let resolvedSource: Pinned<ResolvedSource> | ThrownJSValue;
        try {
          resolvedSource = new ThrownJSValue(value);
        } catch (e) {
          if (!(e instanceof ThrownJSValue)) throw e;
          resolvedSource = e;
        }
        ret.value = resolvedSource;
      }
    }
    return null;
  } finally {
    if (sourceBlob !== null) dropWebcoreTypesBlob(sourceBlob);
  }
}

/**
 * The JS value a failed transpile should reject with, or `null` for a plugin
 * error (the plugin already threw).
 */
function transpileErrorValue(specifier: CoreString, referrer: CoreString, log: Log, err: RuntimeErrorError): JSValue | null {
  // `take_error` unwraps the JSC::Exception to its inner value; the C++
  // caller re-wraps via `JSC.Exception::create`, so storing the raw
  // Exception here would double-wrap and trip
  // `ASSERT(!value.inherits<Exception>())` in JSPromise::reject.
  if (err.kind === RuntimeErrorErrorKind.Bundler && err.value.kind === BundlerErrorErrorKind.Plugin) return null;
  if (
    err.kind === RuntimeErrorErrorKind.JSError ||
    err.kind === RuntimeErrorErrorKind.Js ||
    (err.kind === RuntimeErrorErrorKind.Bundler && err.value.kind === BundlerErrorErrorKind.Js)
  )
    return jsGlobalObjectTakeError(JsError.Thrown);
  return processFetchLog(specifier, referrer, log, toJscFetchError(err));
}

/**
 * What `bun test --coverage` runs of the file at `path` with the text `source`: what the transpiler prints. Its source map is saved as for a
 * file that is loaded.
 */
export function transpileAsLoaded(path: Bytes, source: Bytes): Pinned<ResolvedSource> | null {
  const jscVm = bunVm();
  const virtualSource = pinned(Source.initPathString(path, source));
  const log = Log.init();
  const fsPath = pinned(Path.init(path));
  const loader = jscVm.transpiler.options.loaders.get(fsPath.getName().ext);
  if (loader === null) return null;
  if (!loaderIsJavaScriptLike(loader)) return null;
  const extra = pinned(new TranspileExtra(fsPath.copy(), loader, BundleEnumsModuleType.Unknown));
  const specifier = stringViewFromBytes(path);
  const args = pinned(
    new TranspileArgs(/* specifier */ path, /* referrer */ NOTHING, specifier, log, virtualSource, FetchFlags.Transpile, extra),
  );
  return orNull(() => transpileSourceCode(jscVm, args), ThrownRuntimeErrorError);
}

/** Transpiles plugin-provided source, writing the result into `ret`. */
export function Bun__transpileVirtualModule(
  specifierStr: CoreString,
  referrerStr: CoreString,
  sourceCode: EncodedSlice,
  loader_: SchemaLoader,
  ret: Ref<Pinned<ResolvedSource> | ThrownJSValue>,
): boolean {
  const jscVm = bunVm();
  const specifierSlice = specifierStr.toUtf8();
  const specifier = utf8BytesSlice(specifierSlice);
  const sourceCodeSlice = encodedSliceToUtf8(sourceCode);
  const referrerSlice = referrerStr.toUtf8();
  const virtualSource = pinned(Source.initPathString(specifier, utf8BytesSlice(sourceCodeSlice)));
  const log = Log.init();
  const path = pinned(Path.init(specifier));
  // Pick the loader: the explicit API loader if given, else by file
  // extension, else `.js` for the main module / `.file` otherwise.
  let loader: LoaderLoader;
  if (loader_ !== SchemaLoader._none) {
    loader = loaderFromApi(loader_);
  } else {
    const opt = jscVm.transpiler.options.loaders.get(path.getName().ext);
    if (opt !== null) {
      loader = opt;
    } else {
      // Reset the module loader's arena on scope exit.
      const main = jscVm.getMain();
      loader = main !== null && isSame(specifier, main) ? LoaderLoader.Js : LoaderLoader.File;
    }
  }
  const moduleType = loaderIsJavaScriptLike(loader) ? moduleTypeOf(path, packageJsonOf(jscVm, path)) : BundleEnumsModuleType.Unknown;
  // ── `ModuleLoader.transpileSourceCode(...)` ─────────────────────────────
  const extra = pinned(new TranspileExtra(path.copy(), loader, moduleType));
  const args = pinned(
    new TranspileArgs(
      specifier,
      utf8BytesSlice(referrerSlice),
      /* inputSpecifier */ specifierStr,
      log,
      virtualSource,
      FetchFlags.Transpile,
      extra,
    ),
  );
  const resolved = caught(() => transpileSourceCode(jscVm, args), ThrownRuntimeErrorError);
  if (!(resolved instanceof ThrownRuntimeErrorError)) {
    const result2 = caught((): Pinned<ResolvedSource> => errorableOk(resolved), ThrownJSValue);
    ret.value = result2;
    let was: usize = VIRTUAL_MODULES[0];
    let isDone = false;
    while (!isDone) {
      const old = Relaxed.compareExchange(VIRTUAL_MODULES, 0, was, was + 1);
      isDone = old === was;
      was = old;
    }
    return true;
  }
  const err = resolved.error;
  const value = transpileErrorValue(specifierStr, referrerStr, log, err);
  if (value !== null) {
    let resolvedSource: Pinned<ResolvedSource> | ThrownJSValue;
    try {
      resolvedSource = new ThrownJSValue(value);
    } catch (e) {
      if (!(e instanceof ThrownJSValue)) throw e;
      resolvedSource = e;
    }
    ret.value = resolvedSource;
  }
  return true;
}

/**
 * `dateForHeader`: wrap the header bytes in a
 * `bun.String`, call `String.parseDate(&s, vm.global)`, return the integer
 * value if finite and non-negative, else `null`. Lives in this crate (callers
 * are `server::FileRoute` / `server::StaticRoute`) so `bun_uws_sys` (T0) has
 * no upward hook into `bun_jsc`.
 */
export function parseHttpDate(value: Bytes): u64 | null {
  virtualMachineGet();
  const string_ = stringViewFromBytes(value);
  // The only callers — FileRoute / static
  // routes — treat a throw the same as "header absent / unparsable", so
  // swallow `JsError` here and surface `null`.
  const dateF64 = caught(() => parseDate(string_), ThrownJsError);
  if (!!(dateF64 instanceof ThrownJsError)) return null;
  if (rawEquals(dateF64, dateF64) && numberIsFinite(+dateF64) && dateF64 >= 0) return u64OfFloat(dateF64);
  return null;
}

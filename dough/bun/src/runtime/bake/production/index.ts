"use on demand";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, isText, kept } from "../../../../rust/bytes.ts";
import { Ref, caught, failureOf, unreachable } from "../../../../rust/core.ts";
import { displayed } from "../../../../rust/formatting.ts";
import { addAsUtf8, asUtf8 } from "../../../../rust/highway.ts";
import { callInternal } from "../../../../rust/script.ts";
import { makeOnce } from "../../../../rust/threads.ts";
import { Vec, madeTimes, mappedList, only, pinned, roomy, vecOf } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { ImportKind } from "../../../ast/index.ts";
import { loaderIsCss } from "../../../ast/loader.ts";
import { ThrownErrorError } from "../../../bun-core/error.ts";
import { quote } from "../../../bun-core/fmt.ts";
import { JsError, ThrownJsError, crash } from "../../../bun-core/global.ts";
import { Destination, err as outputErr, errorName, printTintedTo, printTo } from "../../../bun-core/output.ts";
import { CoreString, type Utf8Bytes, stringViewFromBytes, utf8BytesSlice } from "../../../bun-core/string/index.ts";
import { genericIndexGet, genericIndexInit, getcwd } from "../../../bun-core/util.ts";
import { BakeOptions, BundleV2, EntryPointMap, Graph, type InputFile, type OpaqueFileId, Side } from "../../../bundler/bundle-v2.ts";
import { ThrownBundlerErrorError, errorErrNameName } from "../../../bundler/error.ts";
import { OutputKind } from "../../../bundler/index.ts";
import { type OutputFile, bakeRouteKindIsFullyStatic } from "../../../bundler/output-file.ts";
import type { Transpiler } from "../../../bundler/transpiler.ts";
import { ArrayHashMap, AutoContext, StringArrayHashMap } from "../../../collections/array-hash-map.ts";
import { ThrownStopped } from "../../../common/records.ts";
import { DOT_ENV_BEHAVIOR_LoadAllWithoutInlining, Loader, setInstance } from "../../../dotenv/env-loader.ts";
import { loadEnv } from "../../../http/async-http.ts";
import { createUtf8ForJs, stringIntoJs, stringToJs } from "../../../jsc/bun-string-jsc.ts";
import { stoppedThrow } from "../../../jsc/event-loop.ts";
import {
  jsGlobalObjectTakeException,
  jsGlobalObjectThrow,
  jsGlobalObjectThrowInvalidArguments,
  jsGlobalObjectThrowValue,
} from "../../../jsc/jsglobal-object.ts";
import { jsModuleLoaderLoadAndEvaluateModule } from "../../../jsc/jsmodule-loader.ts";
import { UnwrapMode, UnwrappedKind, jsPromiseSetHandled, jsPromiseUnwrap } from "../../../jsc/jspromise.ts";
import {
  jsValueCreateArrayFromIter_RevIterU8sU8sFn,
  jsValueCreateEmptyArray,
  jsValueGet2,
  jsValueIsCallable,
  jsValueIsObject,
  jsValuePutIndex,
  jsValueToError,
} from "../../../jsc/jsvalue.ts";
import { Optional } from "../../../jsc/strong.ts";
import { IS_MAIN_THREAD_VM, Options, VirtualMachine } from "../../../jsc/virtual-machine.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { exit } from "../../../model/core.ts";
import { errorWriter, flush } from "../../../model/core/output.ts";
import { cloneUtf8, threadIsolatedCopy } from "../../../model/core/string.ts";
import { type AnyEventLoop, anyEventLoopJs } from "../../../model/event-loop/any-event-loop.ts";
import { JSVALUE_NULL, JSValue } from "../../../model/jsc/js-value.ts";
import { virtualMachineWaitForPromise } from "../../../model/jsc/virtual-machine.ts";
import { jsPromiseTaken, modelOutsideStringGiven } from "../../../model/outside.ts";
import { bakeGetOnModuleNamespace } from "../../../model/runtime/bake/production/ffi.ts";
import {
  virtualMachineGlobalExit,
  virtualMachineOnExit,
  virtualMachinePrintErrorLikeObjectToConsole,
} from "../../../model/runtime/test-runner.ts";
import { guard } from "../../../model/scopeguard.ts";
import { type ContextData, HotReload, MacroOptionsKind } from "../../../options-types/context.ts";
import { OfflineMode } from "../../../options-types/offline-mode.ts";
import { isPackagePath, withoutLeadingDotSlash, withoutTrailingSep } from "../../../paths/index.ts";
import { GenericPath } from "../../../paths/path.ts";
import { pathBufferPoolGet } from "../../../paths/path-buffer-pool.ts";
import type { DirInfo } from "../../../resolver/dir-info.ts";
import {
  ErrorKind as ResolverErrorErrorKind,
  ThrownResolverErrorError,
  errorErrNameName as resolverErrorErrNameName,
} from "../../../resolver/error.ts";
import type { Result } from "../../../resolver/result.ts";
import type { BuildConfigSubset } from "../config/bundler.ts";
import { Framework } from "../config/framework.ts";
import { UserOptions } from "../config/index.ts";
import { Mode, printWarning } from "../index.ts";
import { RouteScan } from "./entry-points.ts";
import { bakeGetDefaultExportFromModule } from "./ffi.ts";
import { PerThreadPerThread, newTypeAndFlags } from "./per-thread.ts";
import { FrameworkRouter, Type, insertionContextWrap_RouteScan } from "../router/index.ts";
import { patternBufferEmpty, PartKind } from "../router/pattern.ts";
import {
  ErrorKind as RuntimeErrorErrorKind,
  type RuntimeErrorError,
  ThrownRuntimeErrorError,
  errorFromBundlerErrorError,
  errorFromSysErrorError,
  viaBundlerError,
  viaJscError,
} from "../../error.ts";
import { dropSplitBundlerOptions } from "../../members.ts";
import { Dir, OpenDirOptions } from "../../../sys/dir.ts";
import { ThrownSysErrorError } from "../../../sys/error.ts";

/**
 * Local shim: `Error` has no `From<bun_jsc::JsError>` (tier-0 cannot
 * depend on tier-6). Map every JS-side failure to the `"JSError"` sentinel the
 * caller already pattern-matches on.
 */
export function jsErr(given: JsError): RuntimeErrorError {
  return { kind: RuntimeErrorErrorKind.JSError };
}

const DOTENV_SINGLETON: Lasting<(Pinned<Loader> | null)[]> = only<Pinned<Loader> | null>(null);

export function buildCommand(ctx: ContextData): void {
  printWarning();
  if (ctx.args.entryPoints.length > 1) {
    printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} bun build --app only accepts one entrypoint\n`);
    crash();
  }
  if (ctx.debug.hotReload !== HotReload.None) {
    printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} Instead of using --watch, use 'bun run'\n`);
    crash();
  }
  const cwdBuf = pinned(pathBufferPoolGet());
  try {
    const cwd = caught(() => getcwd(cwdBuf.buf), ThrownErrorError);
    if (cwd instanceof ThrownErrorError) {
      const err = cwd.error;
      outputErr(errorName(err), "Could not query current working directory");
      crash();
    }
    const cwd3 = kept(cwd);
    // Create a VM + global for loading the config file, plugins, and
    // performing build time prerendering.
    const x = pinned(ctx.args.clone());
    const list = pinned(vecOf(ctx.passthrough.all().map(x => kept(x))));
    const vmOptions = pinned(
      new Options(
        /* args */ x.moved(),
        /* envLoader */ null,
        ctx.runtimeOptions.smol,
        /* graph */ null,
        /* isMainThread */ false,
        /* argv */ list.all(),
      ),
    );
    const vm = viaJscError(() => VirtualMachine.initBake(ctx.log, vmOptions));
    const value = pinned(vecOf(ctx.preloads.all().map(x => kept(x))));
    vm.preload.become(value);
    const b = vm.transpiler;
    // `BundleOptions.install` is `Option<NonNull<_>>`, so no
    // lifetime-extension cast is needed.
    const installPtr = ctx.install;
    b.options.install = installPtr;
    b.resolver.opts.install = installPtr;
    b.resolver.opts.globalCache = ctx.debug.globalCache;
    const offline = ctx.debug.offlineModeSetting ?? OfflineMode.Online;
    b.resolver.opts.installPreference = offline;
    b.options.globalCache = b.resolver.opts.globalCache;
    b.options.installPreference = offline;
    b.resolver.envLoader = b.env;
    b.options.minifyIdentifiers = ctx.bundlerOptions.minifyIdentifiers;
    b.options.minifyWhitespace = ctx.bundlerOptions.minifyWhitespace;
    b.options.ignoreDceAnnotations = ctx.bundlerOptions.ignoreDceAnnotations;
    // Note: `BundleOptions` has no
    // `minifyIdentifiers`/`minifyWhitespace` fields; resolver.opts does
    // not carry them (the resolver never reads them).
    b.options.env.behavior = DOT_ENV_BEHAVIOR_LoadAllWithoutInlining;
    const macros = ctx.debug.macros;
    switch (macros.kind) {
      case MacroOptionsKind.Disable:
        vm.transpiler.options.noMacros = true;
        break;
      case MacroOptionsKind.Map: {
        const macros2 = macros.value;
        // Note: the two map types are nominally
        // distinct (`ArrayHashMap<Box<[u8]>, ArrayHashMap<Box<[u8]>, Box<[u8]>>>`
        // vs `StringArrayHashMap<StringArrayHashMap<Box<[u8]>>>`), so
        // rebuild the resolver-shaped map by cloning value bytes.
        const remap = pinned(StringArrayHashMap.default2<Pinned<StringArrayHashMap<Bytes>>>());
        const all = macros2.keys.all();
        const arrayHashMaps = macros2.values.all();
        const count = Math.min(all.length, arrayHashMaps.length);
        for (let i = 0; i < count; i++) {
          const pkg = all[i];
          const inner = arrayHashMaps[i];
          const entry = pinned(StringArrayHashMap.default2<Bytes>());
          const bytess = inner.keys.all();
          const innerBytess = inner.values.all();
          const count2 = Math.min(bytess.length, innerBytess.length);
          for (let i2 = 0; i2 < count2; i2++) {
            const importName = bytess[i2];
            const path = innerBytess[i2];
            entry.insert(importName, kept(path));
          }
          remap.insert(pkg, entry);
        }
        vm.transpiler.options.macroRemap.become(remap);
        break;
      }
      case MacroOptionsKind.Unspecified:
        break;
    }
    const result2 = failureOf(() => vm.transpiler.configureDefines(), ThrownBundlerErrorError);
    if (result2 instanceof ThrownBundlerErrorError) failWithBuildError(vm);
    // `vm.log` was set from `ctx.log` above (non-null, process-lifetime);
    // `logMut()` is the safe accessor encapsulating the NonNull deref.
    loadEnv(vm.logMut()!, vm.envLoader());
    vm.loadExtraEnv();
    vm.isMainThread = true;
    // Declaration order matters: `_api_lock` is bound before `pt` so LIFO drop
    // detaches `pt` (a JSC FFI call) *while the API lock is still held*, then
    // releases the lock.
    const mine = IS_MAIN_THREAD_VM();
    mine.value = true;
    // Note: `PerThread` owns its data. Start with an empty placeholder so Drop
    // (which detaches the C++-side per-thread pointer) runs in this frame's
    // LIFO order — under the API lock.
    const pt = PerThreadPerThread.placeholder(vm);
    const result3 = failureOf(() => buildWithVm(ctx, cwd3, pt), ThrownRuntimeErrorError);
    if (result3 instanceof ThrownRuntimeErrorError && result3.error.kind === RuntimeErrorErrorKind.JSError) {
      const errValue = jsGlobalObjectTakeException(JsError.Thrown);
      virtualMachinePrintErrorLikeObjectToConsole(vm, jsValueToError(errValue) ?? errValue);
      if (vm.exitHandler.exitCode === 0) vm.exitHandler.exitCode = 1;
      virtualMachineOnExit(vm);
      virtualMachineGlobalExit(vm);
    }
    if (result3 instanceof ThrownRuntimeErrorError) throw result3;
    return;
  } finally {
    cwdBuf.drop();
  }
}

/**
 * Ported inline from `bun.bun_js.failWithBuildError` to avoid the
 * `bun_runtime → bun (binary)` dep cycle (PORTING.md §Forbidden: dep-cycle
 * fixes via fn-ptr hooks — move/port the code instead).
 */
function failWithBuildError(vm: VirtualMachine): never {
  "use cold";
  // `vm.log` is the process-lifetime ctx.log set in build_command;
  // `logRef()` is the safe accessor encapsulating the NonNull deref.
  const log = vm.logRef();
  if (log !== null) log.print(errorWriter());
  exit(1);
}

function writeSourcemapToDisk(
  file: Pinned<OutputFile>,
  bundledOutputs: Lasting<Pinned<OutputFile>[]>,
  sourceMaps: Pinned<StringArrayHashMap<u32>>,
): void {
  // don't call this if the file does not have sourcemaps!
  // TODO: should we just write the sourcemaps to disk?
  const sourceMapIndex = file.sourceMapIndex;
  const withoutPrefix = withoutLeadingDotSlash(file.destPath);
  const key = pinned(new Buf(6 + withoutPrefix.length));
  key.addShort(0x2f3a656b6162n, 6);
  addAsUtf8(key, withoutPrefix);
  sourceMaps.put(key.bytes(), genericIndexInit(sourceMapIndex));
}

function buildWithVm(ctx: ContextData, cwd: Bytes, pt: Pinned<PerThreadPerThread>): void {
  const vm = pt.vm;
  printTo(Destination.Stderr, `Loading configuration\n`);
  // allocator = bun.default_allocator — dropped per §Allocators
  flush();
  let unresolvedConfigEntryPoint: Pinned<Buf> =
    ctx.args.entryPoints.length !== 0 ? Buf.of(ctx.args.entryPoints.room[0]) : Buf.ofText("./bun.app");
  if (isPackagePath(unresolvedConfigEntryPoint.bytes())) {
    const prefixed = pinned(new Buf(2 + unresolvedConfigEntryPoint.length));
    prefixed.addShort(0x2f2en, 2);
    prefixed.add(unresolvedConfigEntryPoint.bytes());
    unresolvedConfigEntryPoint = prefixed;
  }
  let result: Pinned<Result> | ThrownResolverErrorError;
  try {
    result = vm.transpiler.resolver.resolve(cwd, unresolvedConfigEntryPoint.bytes(), ImportKind.EntryPointBuild);
  } catch (e) {
    if (!(e instanceof ThrownResolverErrorError)) throw e;
    result = e;
  }
  if (result instanceof ThrownResolverErrorError) {
    const err = result.error;
    if (err.kind === ResolverErrorErrorKind.ModuleNotFound) {
      if (ctx.args.entryPoints.length === 0) {
        // Onboarding message
        outputErr(
          resolverErrorErrNameName(err),
          "'bun build --app' cannot find your application's config file\n\nThe default location for this is `bun.app.ts`",
        );
        crash();
      }
    }
    outputErr(resolverErrorErrNameName(err), "could not resolve application config file '{}'", [
      asUtf8(unresolvedConfigEntryPoint.bytes()),
    ]);
    crash();
  }
  const r = result;
  const configEntryPointString = cloneUtf8(r.pathConst()!.text);
  const configPromise = jsModuleLoaderLoadAndEvaluateModule(configEntryPointString);
  if (configPromise === null) throw new ThrownRuntimeErrorError({ kind: RuntimeErrorErrorKind.JSError });
  jsPromiseSetHandled(configPromise);
  try {
    virtualMachineWaitForPromise(vm, configPromise);
  } catch (e) {
    if (!(e instanceof ThrownStopped)) throw e;
    throw new ThrownRuntimeErrorError(jsErr(stoppedThrow()));
  }
  const unwrapped = jsPromiseUnwrap(configPromise, UnwrapMode.MarkHandled);
  let options: Pinned<UserOptions>;
  switch (unwrapped.kind) {
    case UnwrappedKind.Pending:
      unreachable();
    case UnwrappedKind.Fulfilled: {
      let default_: JSValue;
      try {
        const serverRenderFuncs = viaJsError(() => stringToJs(configEntryPointString));
        default_ = bakeGetDefaultExportFromModule(serverRenderFuncs);
      } catch (e) {
        if (!(e instanceof ThrownJsError)) throw e;
        throw new ThrownRuntimeErrorError(jsErr(e.error));
      }
      if (!jsValueIsObject(default_)) {
        //bun.com/docs/ssg",
        throw new ThrownRuntimeErrorError(
          jsErr(
            jsGlobalObjectThrowInvalidArguments(
              'Your config file\'s default export must be an object.\n\nExample:\n  export default {\n    app: {\n      framework: "react",\n    }\n  }\n\nLearn more at https://bun.com/docs/ssg',
            ),
          ),
        );
      }
      let result: JSValue | null;
      try {
        result = jsValueGet2(default_, "app");
      } catch (e) {
        if (!(e instanceof ThrownJsError)) throw e;
        throw new ThrownRuntimeErrorError(jsErr(e.error));
      }
      if (result === null) {
        //bun.com/docs/ssg",
        throw new ThrownRuntimeErrorError(
          jsErr(
            jsGlobalObjectThrowInvalidArguments(
              'Your config file\'s default export must contain an "app" property.\n\nExample:\n  export default {\n    app: {\n      framework: "react",\n    }\n  }\n\nLearn more at https://bun.com/docs/ssg',
            ),
          ),
        );
      }
      const app = result;
      options = viaJsError(() => UserOptions.fromJs(app));
      break;
    }
    case UnwrappedKind.Rejected: {
      const err = unwrapped.value;
      throw new ThrownRuntimeErrorError(jsErr(jsGlobalObjectThrowValue(jsValueToError(err) ?? err)));
    }
  }
  let optionsLives = true;
  let optionsPartLives = true;
  try {
    const setup = options.bundlerOptions.pluginSetup.get();
    if (setup !== null) {
      const setup2 = setup.asPromise()!;
      jsPromiseSetHandled(setup2);
      try {
        virtualMachineWaitForPromise(vm, setup2);
      } catch (e) {
        if (!(e instanceof ThrownStopped)) throw e;
        throw new ThrownRuntimeErrorError(jsErr(stoppedThrow()));
      }
      const unwrapped = jsPromiseUnwrap(setup2, UnwrapMode.MarkHandled);
      if (unwrapped.kind === UnwrappedKind.Rejected) {
        const err = unwrapped.value;
        throw new ThrownRuntimeErrorError(jsErr(jsGlobalObjectThrowValue(err)));
      }
    }
    const framework = options.framework;
    const serverComponents = framework.serverComponents;
    const separateSsrGraph = serverComponents !== null && serverComponents.separateSsrGraph;
    // this is probably wrong
    // Note: process-lifetime dotenv singleton owned via `OnceLock`
    // (PORTING.md §Forbidden: no leaking).
    makeOnce(DOTENV_SINGLETON, 0, () => pinned(Loader.init()));
    const backing = DOTENV_SINGLETON[0]!;
    backing.map.put(letters("NODE_ENV"), letters("production"));
    setInstance(backing);
    // `vm.log` is set from `ctx.log` (non-null, process-lifetime);
    // `logMut()` is the safe accessor encapsulating the NonNull deref.
    const vmLog = vm.logMut()!;
    const unresolvedView = framework.asBundlerView();
    const initTranspiler = (renderer: Graph, bundlerOptions: Pinned<BuildConfigSubset>): Transpiler =>
      framework.initTranspiler(vmLog, Mode.ProductionStatic, renderer, unresolvedView, bundlerOptions);
    const serverTranspiler = initTranspiler(Graph.Server, options.bundlerOptions.server);
    const clientTranspiler = initTranspiler(Graph.Client, options.bundlerOptions.client);
    const ssrTranspiler = separateSsrGraph ? initTranspiler(Graph.Ssr, options.bundlerOptions.ssr) : null;
    if (ctx.bundlerOptions.bakeDebugDisableMinify) {
      const targets = pinned(vecOf([clientTranspiler, serverTranspiler]));
      if (ssrTranspiler !== null) targets.push(ssrTranspiler);
      for (const transpiler of targets.all()) {
        transpiler.options.minifySyntax = false;
        transpiler.options.minifyIdentifiers = false;
        transpiler.options.minifyWhitespace = false;
        // Note: `BundleOptions` carries no naming
        // templates; the canonical fields live on `transpiler.options`
        // (bun_bundler::options::BundleOptions).
        transpiler.options.entryNaming = letters("_bun/[dir]/[name].[hash].[ext]");
        transpiler.options.chunkNaming = letters("_bun/[dir]/[name].[hash].chunk.[ext]");
        transpiler.options.assetNaming = letters("_bun/[dir]/[name].[hash].asset.[ext]");
      }
    }
    // these share pointers right now, so setting NODE_ENV == production on one should affect all
    const result = failureOf(() => framework.resolve(serverTranspiler.resolver, clientTranspiler.resolver), ThrownRuntimeErrorError);
    if (result instanceof ThrownRuntimeErrorError) {
      if (framework.isBuiltInReact) Framework.addReactInstallCommandNote(serverTranspiler.log!);
      printTintedTo(
        Destination.Stderr,
        c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} Failed to resolve all imports required by the framework\n`,
      );
      flush();
      serverTranspiler.log!.print(errorWriter());
      crash();
    }
    // Only the dev server puts the pages in the browser build and gives the client entry `route`.
    if (framework.fileSystemRouterTypes.all().some(x => x.clientPages)) {
      printTintedTo(
        Destination.Stderr,
        c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} 'fileSystemRouterTypes[n].clientPages' is not supported in a production build yet\n`,
      );
      flush();
      crash();
    }
    printTo(Destination.Stderr, `Bundling routes\n`);
    flush();
    // trailing slash
    const self = pinned(GenericPath.resolve([cwd, letters("dist")]));
    const rootDirPath = kept(self.asSlice());
    const routerTypes = pinned(roomy<Pinned<Type>>(framework.fileSystemRouterTypes.length));
    const entryPoints = pinned(
      new EntryPointMap(kept(cwd), ArrayHashMap.default2<InputFile, u32, AutoContext, typeof AutoContext>(AutoContext), new Vec<Bytes>()),
    );
    for (const fsr of framework.fileSystemRouterTypes.all()) {
      const joinedRoot = pinned(GenericPath.resolve([cwd, utf8BytesSlice(fsr.root)]));
      const entry = serverTranspiler.resolver.readDirInfoIgnoreError(joinedRoot.asSlice());
      if (entry === null) continue;
      const serverFile2: OpaqueFileId = viaBundlerError(() => entryPoints.getOrPutEntryPoint(utf8BytesSlice(fsr.entryServer), Side.Server));
      const client = fsr.entryClient;
      const clientFile: OpaqueFileId | null =
        client !== null ? viaBundlerError(() => entryPoints.getOrPutEntryPoint(utf8BytesSlice(client), Side.Client)) : null;
      const absRoot = kept(withoutTrailingSep(entry.get<Pinned<DirInfo>>().absPath));
      const ignoreUnderscores = fsr.ignoreUnderscores;
      const ignoreDirs = mappedList<Utf8Bytes, Bytes>(fsr.ignoreDirs.all(), item => kept(utf8BytesSlice(item))).all();
      const extensions = mappedList<Utf8Bytes, Bytes>(fsr.extensions.all(), item => kept(utf8BytesSlice(item))).all();
      const { style, allowLayouts, clientPages } = fsr;
      const serverFile = genericIndexInit<u32>(serverFile2);
      const clientFile2: u32 | null = clientFile !== null ? genericIndexInit<u32>(clientFile) : null;
      const serverFileString = Optional.empty();
      routerTypes.push(
        new Type(
          absRoot,
          ignoreUnderscores,
          ignoreDirs,
          extensions,
          style,
          allowLayouts,
          clientPages,
          clientFile2,
          serverFile,
          serverFileString.moved(),
        ),
      );
    }
    const router = FrameworkRouter.initEmpty(cwd, routerTypes.all());
    const routeScan: Gc<Ref<Pinned<RouteScan>>> = new Ref<Pinned<RouteScan>>(new RouteScan(entryPoints, 0));
    router.scanAll(serverTranspiler.resolver, insertionContextWrap_RouteScan(routeScan.value));
    if (routeScan.value.invalidRoutes > 0) crash();
    // `bake::Framework` is the runtime-side superset; the bundler reads only
    // `builtInModules` / `serverComponents` / `reactFastRefresh`
    // via its lower-tier `bake_types::Framework` view.
    // (The two Framework types could only merge if `FileSystemRouterType` /
    // `router::Style` moved down to bun_bundler.)
    const bundlerFramework = framework.asBundlerView();
    // Propagate via `?`. Do NOT
    // catch-and-exit here: the bake path expects this call to succeed for
    // valid inputs, and any `BuildFailed` indicates a bug upstream
    // (in the bundler), not a user-facing diagnostic to swallow.
    // Construct the `AnyEventLoop` enum
    // value (NOT a pointer-cast: the bundler matches on its discriminant).
    // Lives in this block's stack frame, outliving the bundle call.
    const anyLoop: Gc<Ref<AnyEventLoop>> = new Ref<AnyEventLoop>(anyEventLoopJs(vm.eventLoopPtr()));
    let bundledOutputsList: Pinned<Vec<Pinned<OutputFile>>>;
    try {
      const plugin = options.bundlerOptions.plugin;
      bundledOutputsList = BundleV2.generateFromBakeProductionCli(
        entryPoints,
        serverTranspiler,
        new BakeOptions(bundlerFramework, clientTranspiler, ssrTranspiler, plugin !== null ? plugin.value : null),
        anyLoop,
      );
    } catch (e) {
      if (!(e instanceof ThrownBundlerErrorError)) throw e;
      throw new ThrownRuntimeErrorError(errorFromBundlerErrorError(e.error));
    }
    if (bundledOutputsList.length === 0) {
      printTo(Destination.Stdout, `done\n`);
      flush();
      return;
    }
    printTo(Destination.Stderr, `Rendering routes\n`);
    flush();
    // mkdir -p + open.
    let kept2: Pinned<Dir> | null = null;
    let rootDir2: Pinned<Dir>;
    try {
      try {
        const made = Dir.cwd();
        kept2 = made;
        rootDir2 = made.makeOpenPath(letters("dist"), OpenDirOptions.default());
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        throw new ThrownRuntimeErrorError(errorFromSysErrorError(e.error));
      }
    } finally {
      if (kept2 !== null) kept2.drop();
    }
    using rootDir: Pinned<Dir> = rootDir2;
    let maybeRuntimeFileIndex: u32 | null = null;
    let cssChunksCount: usize = 0;
    let cssChunksFirst: usize = 0;
    const each = CoreString.DEAD();
    const moduleKeys = pinned(vecOf(madeTimes(entryPoints.files.count(), () => each.clone())));
    // Index all bundled outputs.
    // Client files go to disk.
    // Server files get loaded in memory.
    // Populate indexes in `entryPoints` to be looked up during prerendering
    const outputModuleMap = pinned(StringArrayHashMap.default2<u32>());
    const sourceMaps = pinned(StringArrayHashMap.default2<u32>());
    const outputIndexes = entryPoints.files.valuesMut();
    const outputFiles = bundledOutputsList.all();
    for (let i = 0; i < outputFiles.length; i++) {
      const file = outputFiles[i];
      if (loaderIsCss(file.loader)) {
        if (cssChunksCount === 0) cssChunksFirst = i;
        else cssChunksFirst = Math.min(cssChunksFirst, i);
        cssChunksCount++;
      }
      const entryPoint = file.entryPointIndex;
      if (entryPoint !== null) {
        if (entryPoint < outputIndexes.length) outputIndexes[entryPoint] = genericIndexInit(i);
      }
      // The output file which contains the runtime (Index.runtime, contains
      // wrapper functions like `__esm`) is marked as server side, but it is
      // also used by client
      if (file.bakeExtra.bakeIsRuntime) maybeRuntimeFileIndex = i as u32 | null;
      // TODO: Maybe not do all the disk-writing in 1 thread?
      const side = file.side;
      if (side === null) continue;
      if (side === Side.Client) {
        // Client-side resources will be written to disk for usage on the client side
        let result: true | ThrownBundlerErrorError;
        try {
          file.writeToDisk(rootDir2.fd);
          result = true;
        } catch (e) {
          if (!(e instanceof ThrownBundlerErrorError)) throw e;
          result = e;
        }
        if (result instanceof ThrownBundlerErrorError) {
          const err = result.error;
          outputErr(errorErrNameName(err), "Failed to write {} to output directory", [displayed(quote(file.destPath))]);
        }
      } else {
        if (ctx.bundlerOptions.bakeDebugDumpServer) {
          let result: true | ThrownBundlerErrorError;
          try {
            file.writeToDisk(rootDir2.fd);
            result = true;
          } catch (e) {
            if (!(e instanceof ThrownBundlerErrorError)) throw e;
            result = e;
          }
          if (result instanceof ThrownBundlerErrorError) {
            const err = result.error;
            outputErr(errorErrNameName(err), "Failed to write {} to output directory", [displayed(quote(file.destPath))]);
          }
        }
        // If the file has a sourcemap, store it so we can put it on
        // `PerThread` so we can provide sourcemapped stacktraces for
        // server components.
        if (file.sourceMapIndex !== 0xffffffff) writeSourcemapToDisk(file, bundledOutputsList.all(), sourceMaps);
        switch (file.outputKind) {
          case OutputKind.EntryPoint:
          case OutputKind.Chunk: {
            const withoutPrefix = withoutLeadingDotSlash(file.destPath);
            const entryPointIndex = file.entryPointIndex;
            if (entryPointIndex !== null) {
              if (entryPointIndex < moduleKeys.length) {
                const str = CoreString.createFormat(`bake:/${asUtf8(withoutPrefix)}`);
                const next = threadIsolatedCopy(str);
                moduleKeys.room[entryPointIndex].become(next);
              }
            }
            const key = pinned(new Buf(6 + withoutPrefix.length));
            key.addShort(0x2f3a656b6162n, 6);
            addAsUtf8(key, withoutPrefix);
            outputModuleMap.put(key.bytes(), genericIndexInit(i));
            break;
          }
          case OutputKind.Asset:
          case OutputKind.Bytecode:
          case OutputKind.Sourcemap:
          case OutputKind.ModuleInfo:
          case OutputKind.BuiltinBytecode:
          case OutputKind.BytecodeStringTable:
          case OutputKind.BytecodePayload:
          case OutputKind.ModuleInfoStringTable:
          case OutputKind.PrelinkedModuleGraph:
            break;
          default:
            break;
        }
      }
      // TODO: should we just write the sourcemaps to disk?
      if (file.sourceMapIndex !== 0xffffffff) writeSourcemapToDisk(file, bundledOutputsList.all(), sourceMaps);
    }
    // Write the runtime file to disk if there are any client chunks. The runtime
    // file doesn't exist if no bundled module uses its helpers.
    if (maybeRuntimeFileIndex !== null) {
      const anyClientChunks = bundledOutputsList
        .all()
        .some(x => x.side === Side.Client && !isText(cowDeref_U8s(x.srcPath), "bun-framework-react/client.tsx"));
      if (anyClientChunks) {
        const runtimeFile = bundledOutputsList.room[maybeRuntimeFileIndex];
        let result: true | ThrownBundlerErrorError;
        try {
          runtimeFile.writeToDisk(rootDir2.fd);
          result = true;
        } catch (e) {
          if (!(e instanceof ThrownBundlerErrorError)) throw e;
          result = e;
        }
        if (result instanceof ThrownBundlerErrorError) {
          const err = result.error;
          outputErr(errorErrNameName(err), "Failed to write {} to output directory", [displayed(quote(runtimeFile.destPath))]);
        }
      }
    }
    pt.become(PerThreadPerThread.init(pt.vm, entryPoints, bundledOutputsList, moduleKeys, outputModuleMap, sourceMaps));
    pt.attach();
    // Static site generator
    const serverRenderFuncs = viaJsError(() => jsValueCreateEmptyArray(router.types.length));
    const serverParamFuncs = viaJsError(() => jsValueCreateEmptyArray(router.types.length));
    const clientEntryUrls = viaJsError(() => jsValueCreateEmptyArray(router.types.length));
    const types = router.types;
    for (let i = 0; i < types.length; i++) {
      const routerType = types[i];
      const clientFile = routerType.clientFile;
      if (clientFile !== null) {
        const str = viaJsError(() => stringIntoJs(CoreString.createFormat(`/${asUtf8(pt.outputFile(clientFile).destPath)}`)));
        try {
          jsValuePutIndex(clientEntryUrls, i, str);
        } catch (e) {
          if (!(e instanceof ThrownJsError)) throw e;
          throw new ThrownRuntimeErrorError(jsErr(e.error));
        }
      } else {
        try {
          jsValuePutIndex(clientEntryUrls, i, JSVALUE_NULL);
        } catch (e) {
          if (!(e instanceof ThrownJsError)) throw e;
          throw new ThrownRuntimeErrorError(jsErr(e.error));
        }
      }
      const serverFile = routerType.serverFile;
      const serverEntryPoint = pt.loadBundledModule(serverFile);
      const str = viaJsError(() => bakeGetOnModuleNamespace(serverEntryPoint, letters("prerender")));
      if (!jsValueIsCallable(str)) {
        printTintedTo(
          Destination.Stderr,
          c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} Framework does not support static site generation\n`,
        );
        const self2 = pinned(GenericPath.relative(cwd, pt.inputFile(serverFile).getAbsPath()));
        const p = quote(self2.asSlice());
        printTintedTo(
          Destination.Stderr,
          c =>
            `${c.blue}note${c.r}${c.d}:${c.r} The file ${displayed(p)} is missing the "prerender" export, which defines how to generate static files.\n`,
        );
        crash();
      }
      let serverParamFunc: JSValue;
      if (router.dynamicRoutes.count() > 0) {
        const f = viaJsError(() => bakeGetOnModuleNamespace(serverEntryPoint, letters("getParams")));
        if (!jsValueIsCallable(f)) {
          printTintedTo(
            Destination.Stderr,
            c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} Framework does not support static site generation\n`,
          );
          const self2 = pinned(GenericPath.relative(cwd, pt.inputFile(serverFile).getAbsPath()));
          const p = quote(self2.asSlice());
          printTintedTo(
            Destination.Stderr,
            c =>
              `${c.blue}note${c.r}${c.d}:${c.r} The file ${displayed(p)} is missing the "getParams" export, which defines how to generate static files.\n`,
          );
          crash();
        }
        serverParamFunc = f;
      } else {
        serverParamFunc = JSVALUE_NULL;
      }
      try {
        jsValuePutIndex(serverRenderFuncs, i, str);
      } catch (e) {
        if (!(e instanceof ThrownJsError)) throw e;
        throw new ThrownRuntimeErrorError(jsErr(e.error));
      }
      try {
        jsValuePutIndex(serverParamFuncs, i, serverParamFunc);
      } catch (e) {
        if (!(e instanceof ThrownJsError)) throw e;
        throw new ThrownRuntimeErrorError(jsErr(e.error));
      }
    }
    const navigatableRoutes = pinned(new Vec<u32>());
    const routes = router.routes.all();
    for (let i = 0; i < routes.length; i++) {
      const route = routes[i];
      if (route.filePage === null) continue;
      navigatableRoutes.push(genericIndexInit(i));
    }
    // These strings live only in this heap Vec until the route arrays below
    // store them; the conservative GC stack scan cannot see a heap buffer, so
    // keep each one protected (module evaluation below can trigger GC).
    const cssChunkJsStrings = pinned(roomy<JSValue>(cssChunksCount));
    const to = cssChunksFirst + cssChunksCount;
    for (let i = cssChunksFirst; i < to; i++) {
      const outputFile = pt.bundledOutputs.room[i];
      // CSS chunks must be in contiguous order!!
      // Route URL patterns with parameter placeholders.
      // Examples: "/", "/about", "/blog/:slug", "/products/:category/:id"
      const str = viaJsError(() => stringIntoJs(CoreString.createFormat(`/${asUtf8(outputFile.destPath)}`)));
      cssChunkJsStrings.push(str);
    }
    const str = viaJsError(() => jsValueCreateEmptyArray(navigatableRoutes.length));
    // File indices for each route's components (page, layouts).
    // Example: [2, 5, 0] = page at index 2, layout at 5, root layout at 0
    const f = viaJsError(() => jsValueCreateEmptyArray(navigatableRoutes.length));
    // Router type index (lower 8 bits) and flags (upper 24 bits).
    // Example: 0x00000001 = router type 1, no flags
    const routeTypeAndFlags = viaJsError(() => jsValueCreateEmptyArray(navigatableRoutes.length));
    // Source file paths relative to project root.
    // Examples: "pages/index.tsx", "pages/blog/[slug].tsx"
    const routeSourceFiles = viaJsError(() => jsValueCreateEmptyArray(navigatableRoutes.length));
    // Parameter names for dynamic routes (reversed order), null for static routes.
    // Examples: ["slug"] for /blog/[slug], ["id", "category"] for /products/[category]/[id]
    const routeParamInfo = viaJsError(() => jsValueCreateEmptyArray(navigatableRoutes.length));
    // CSS chunk URLs for each route.
    // Example: ["/assets/main.css", "/assets/blog.css"]
    const routeStyleReferences = viaJsError(() => jsValueCreateEmptyArray(navigatableRoutes.length));
    const paramsBuf = pinned(new Vec<Bytes>());
    const all = navigatableRoutes.all();
    for (let navIndex = 0; navIndex < all.length; navIndex++) {
      const routeIndex = all[navIndex];
      const paramsGuard = pinned(
        guard<Pinned<Vec<Bytes>>>(paramsBuf, b => {
          b.length = 0;
        }),
      );
      try {
        const paramsBuf = paramsGuard.value;
        if (paramsBuf === null) unreachable();
        const pattern = patternBufferEmpty();
        const route = router.routePtr(routeIndex);
        const mainFileRouteIndex = route.filePage!;
        let fileCount: u32 = 1;
        let next: u32 | null = routeIndex;
        for (;;) {
          if (next === null) break;
          const current = router.routePtr(next);
          const part = router.partOf(current);
          pattern.prependPart(part);
          matched: {
            let name: Bytes;
            switch (part.kind) {
              case PartKind.Param:
                name = part.value;
                break;
              case PartKind.CatchAll:
                name = part.value;
                break;
              case PartKind.CatchAllOptional:
                throw new ThrownRuntimeErrorError(
                  jsErr(jsGlobalObjectThrow("catch-all routes are not supported in static site generation")),
                );
              case PartKind.Text:
              case PartKind.Group:
                break matched;
            }
            paramsBuf.push(name);
          }
          if (current.fileLayout !== null) fileCount = (fileCount + 1) >>> 0;
          next = current.parent;
        }
        // Fill styles and file_list
        let styles: JSValue;
        try {
          styles = jsValueCreateEmptyArray(cssChunksCount);
        } catch (e) {
          if (!(e instanceof ThrownJsError)) throw e;
          throw new ThrownRuntimeErrorError(jsErr(e.error));
        }
        let fileList: JSValue;
        try {
          fileList = jsValueCreateEmptyArray(fileCount);
        } catch (e) {
          if (!(e instanceof ThrownJsError)) throw e;
          throw new ThrownRuntimeErrorError(jsErr(e.error));
        }
        next = route.parent;
        fileCount = 1;
        let cssFileCount: u32 = 0;
        try {
          const paramInfoArray = viaJsError(() => pt.preloadBundledModule(mainFileRouteIndex));
          jsValuePutIndex(fileList, 0, paramInfoArray);
        } catch (e) {
          if (!(e instanceof ThrownJsError)) throw e;
          throw new ThrownRuntimeErrorError(jsErr(e.error));
        }
        for (const ref of pt.outputFile(mainFileRouteIndex).referencedCssChunks) {
          try {
            jsValuePutIndex(styles, cssFileCount, cssChunkJsStrings.room[genericIndexGet<u32>(ref) - cssChunksFirst]);
          } catch (e) {
            if (!(e instanceof ThrownJsError)) throw e;
            throw new ThrownRuntimeErrorError(jsErr(e.error));
          }
          cssFileCount = (cssFileCount + 1) >>> 0;
        }
        const file = route.fileLayout;
        if (file !== null) {
          try {
            const paramInfoArray = viaJsError(() => pt.preloadBundledModule(file));
            jsValuePutIndex(fileList, fileCount, paramInfoArray);
          } catch (e) {
            if (!(e instanceof ThrownJsError)) throw e;
            throw new ThrownRuntimeErrorError(jsErr(e.error));
          }
          for (const ref of pt.outputFile(file).referencedCssChunks) {
            try {
              jsValuePutIndex(styles, cssFileCount, cssChunkJsStrings.room[genericIndexGet<u32>(ref) - cssChunksFirst]);
            } catch (e) {
              if (!(e instanceof ThrownJsError)) throw e;
              throw new ThrownRuntimeErrorError(jsErr(e.error));
            }
            cssFileCount = (cssFileCount + 1) >>> 0;
          }
          fileCount = (fileCount + 1) >>> 0;
        }
        for (;;) {
          if (next === null) break;
          const parent = router.routePtr(next);
          const file = parent.fileLayout;
          if (file !== null) {
            try {
              const paramInfoArray = viaJsError(() => pt.preloadBundledModule(file));
              jsValuePutIndex(fileList, fileCount, paramInfoArray);
            } catch (e) {
              if (!(e instanceof ThrownJsError)) throw e;
              throw new ThrownRuntimeErrorError(jsErr(e.error));
            }
            for (const ref of pt.outputFile(file).referencedCssChunks) {
              try {
                jsValuePutIndex(styles, cssFileCount, cssChunkJsStrings.room[genericIndexGet<u32>(ref) - cssChunksFirst]);
              } catch (e) {
                if (!(e instanceof ThrownJsError)) throw e;
                throw new ThrownRuntimeErrorError(jsErr(e.error));
              }
              cssFileCount = (cssFileCount + 1) >>> 0;
            }
            fileCount = (fileCount + 1) >>> 0;
          }
          next = parent.parent;
        }
        // Init the items
        const patternString = cloneUtf8(pattern.slice());
        try {
          const paramInfoArray = viaJsError(() => stringIntoJs(patternString));
          jsValuePutIndex(str, navIndex, paramInfoArray);
        } catch (e) {
          if (!(e instanceof ThrownJsError)) throw e;
          throw new ThrownRuntimeErrorError(jsErr(e.error));
        }
        const self2 = pinned(GenericPath.relative(cwd, pt.inputFile(mainFileRouteIndex).getAbsPath()));
        const srcPath = cloneUtf8(self2.asSlice());
        try {
          const paramInfoArray = viaJsError(() => stringIntoJs(srcPath));
          jsValuePutIndex(routeSourceFiles, navIndex, paramInfoArray);
        } catch (e) {
          if (!(e instanceof ThrownJsError)) throw e;
          throw new ThrownRuntimeErrorError(jsErr(e.error));
        }
        try {
          jsValuePutIndex(f, navIndex, fileList);
        } catch (e) {
          if (!(e instanceof ThrownJsError)) throw e;
          throw new ThrownRuntimeErrorError(jsErr(e.error));
        }
        try {
          jsValuePutIndex(
            routeTypeAndFlags,
            navIndex,
            JSValue.jsNumberFromInt32(
              newTypeAndFlags(genericIndexGet(route.type), bakeRouteKindIsFullyStatic(pt.outputFile(mainFileRouteIndex).bakeExtra.route)),
            ),
          );
        } catch (e) {
          if (!(e instanceof ThrownJsError)) throw e;
          throw new ThrownRuntimeErrorError(jsErr(e.error));
        }
        if (paramsBuf.length !== 0) {
          // reverse-index fill ≡ forward fill over `.iter().rev()`
          // (slice iterators are ExactSize + DoubleEnded).
          const paramInfoArray = viaJsError(() =>
            jsValueCreateArrayFromIter_RevIterU8sU8sFn(paramsBuf.all(), param => createUtf8ForJs(param)),
          );
          try {
            jsValuePutIndex(routeParamInfo, navIndex, paramInfoArray);
          } catch (e) {
            if (!(e instanceof ThrownJsError)) throw e;
            throw new ThrownRuntimeErrorError(jsErr(e.error));
          }
        } else {
          try {
            jsValuePutIndex(routeParamInfo, navIndex, JSVALUE_NULL);
          } catch (e) {
            if (!(e instanceof ThrownJsError)) throw e;
            throw new ThrownRuntimeErrorError(jsErr(e.error));
          }
        }
        try {
          jsValuePutIndex(routeStyleReferences, navIndex, styles);
        } catch (e) {
          if (!(e instanceof ThrownJsError)) throw e;
          throw new ThrownRuntimeErrorError(jsErr(e.error));
        }
      } finally {
        paramsGuard.drop();
      }
    }
    const renderPromise = jsPromiseTaken(
      callInternal("BakeRenderRoutesForProdStatic", [
        modelOutsideStringGiven(stringViewFromBytes(rootDirPath)),
        pt.allServerFiles!.get().given(),
        serverRenderFuncs.given(),
        serverParamFuncs.given(),
        clientEntryUrls.given(),
        str.given(),
        f.given(),
        routeTypeAndFlags.given(),
        routeSourceFiles.given(),
        routeParamInfo.given(),
        routeStyleReferences.given(),
      ]),
    );
    jsPromiseSetHandled(renderPromise);
    try {
      virtualMachineWaitForPromise(vm, renderPromise);
    } catch (e) {
      if (!(e instanceof ThrownStopped)) throw e;
      throw new ThrownRuntimeErrorError(jsErr(stoppedThrow()));
    }
    const unwrapped = jsPromiseUnwrap(renderPromise, UnwrapMode.MarkHandled);
    switch (unwrapped.kind) {
      case UnwrappedKind.Pending:
        unreachable();
      case UnwrappedKind.Fulfilled:
        printTo(Destination.Stdout, `done\n`);
        flush();
        break;
      case UnwrappedKind.Rejected: {
        const err = unwrapped.value;
        throw new ThrownRuntimeErrorError(jsErr(jsGlobalObjectThrowValue(err)));
      }
    }
    vm.waitForTasks();
    return;
  } finally {
    if (optionsLives) {
      if (optionsPartLives) dropSplitBundlerOptions(options.bundlerOptions);
    }
  }
}

export function viaJsError<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownJsError)) throw e;
    throw new ThrownRuntimeErrorError(jsErr(e.error));
  }
}

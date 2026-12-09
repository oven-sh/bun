"use on demand";
import type { JSObject } from "../../../../bun/rust/script.ts";
import { Buf, zeros } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, endsWithText, isSame, isText, kept, startsWithText } from "../../../rust/bytes.ts";
import { Ref, caught, unreachable } from "../../../rust/core.ts";
import { displayed, formatted, numberIsFinite, tinted, u32OfFloat } from "../../../rust/formatting.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { type Aim, Ptr } from "../../../rust/pointers.ts";
import { callInternal } from "../../../rust/script.ts";
import { absent } from "../../../rust/system.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { Wide } from "../../../rust/wide.ts";
import { ch, letters, rawEquals, u64 } from "dough";
import {
  COMPILE_AOT_KEYS,
  CompileFlags,
  OptionErrorKind,
  ThrownOptionError,
  TrimFlags,
  compileOptionsResolve as resolve,
  misplacedKey,
  optionErrorWriteMessage,
  prependCodeGenerationFlag as cliCompileOptionsPrependCodeGenerationFlag,
} from "../../ahead.ts";
import { Data, Kind0, Location, Log, MetadataKind, Msg } from "../../ast/index.ts";
import { FromFrom as LoaderFromFrom, type Loader as LoaderLoader } from "../../ast/loader.ts";
import { ReactCompilerMode } from "../../ast/runtime.ts";
import { Target, targetmapGet } from "../../ast/target.ts";
import { copyLowercase } from "../../bun-alloc/index.ts";
import { type ContentHash, OutOfRangeOptions, f64TypeName } from "../../bun-core/fmt.ts";
import { JsError, ThrownJsError, take } from "../../bun-core/global.ts";
import { prettyBufFmt, strIntoPrettyBuf } from "../../bun-core/output.ts";
import { CoreString, type Utf8Bytes, Utf8BytesKind, utf8BytesSlice } from "../../bun-core/string/index.ts";
import { MutableString } from "../../bun-core/string/mutable-string.ts";
import { type Fd, fdCwd, zBoxAsZstr, zBoxFromBytes } from "../../bun-core/util.ts";
import { compileTargetFromJs, compileTargetFromSlice } from "../../bundler-jsc/options-jsc.ts";
import { expandEntryPoints } from "../../bundler/aot/options.ts";
import {
  type BundleV2,
  FileMap,
  Load,
  LoadDeferred,
  LoadOwnerKind,
  LoadSuccess,
  type LoadValue,
  LoadValueKind,
  Resolve,
  ResolveSuccess,
  type ResolveValue,
  ResolveValueKind,
  loadOwnerPath,
} from "../../bundler/bundle-v2.ts";
import { FromFrom as BundlerFromFrom, type OutputKind } from "../../bundler/index.ts";
import {
  type PACKAGESOPTIONMAP,
  PACKAGES_OPTION_MAP,
  PATH_TEMPLATE_ASSET,
  PATH_TEMPLATE_CHUNK,
  PATH_TEMPLATE_FILE,
  PackagesOption,
  PathTemplate,
  type SOURCEMAPOPTIONMAP,
  SOURCE_MAP_OPTION_MAP,
  SourceMapOption,
  defaultRootDir,
  findUnterminatedPlaceholder,
} from "../../bundler/options.ts";
import { jsBuildArtifactFromJs } from "../../codegen/generated-bindgen-bun-runtime.ts";
import { StringSet } from "../../collections/array-hash-map.ts";
import { StringMap } from "../../collections/string-map.ts";
import type { OfBytes3 } from "../../common/manuals.ts";
import { dropLoad } from "../../common/members.ts";
import {
  DOT_ENV_BEHAVIOR_Disable,
  DOT_ENV_BEHAVIOR_LoadAll,
  type DotEnvBehavior,
  dotEnvBehaviorParseStr,
} from "../../dotenv/env-loader.ts";
import type { AsFmt } from "../../io/write.ts";
import { fromJsHostCall } from "../../jsc/host-fn.ts";
import { IntegerRange, type WrapperGuard, indented as jscIndented } from "../../jsc/index.ts";
import { JSArrayIterator } from "../../jsc/jsarray-iterator.ts";
import {
  jsGlobalObjectClearExceptionExceptTermination,
  jsGlobalObjectCreateOutOfMemoryError,
  jsGlobalObjectHasPendingTerminationException,
  jsGlobalObjectTakeError,
  jsGlobalObjectTakeException,
  jsGlobalObjectThrow,
  jsGlobalObjectThrowInvalidArguments,
  jsGlobalObjectThrowInvalidPropertyType,
  jsGlobalObjectThrowInvalidPropertyTypeValue,
  jsGlobalObjectThrowRangeError,
  jsGlobalObjectValidateIntegerRange,
} from "../../jsc/jsglobal-object.ts";
import {
  Strong,
  jsPromiseAsValue,
  jsPromiseCreate,
  jsPromiseReject,
  jsPromiseRejectWithAsyncStack,
  jsPromiseToJs,
} from "../../jsc/jspromise.ts";
import { JSPropertyIteratorOptions } from "../../jsc/jsproperty-iterator.ts";
import { jsStringViewToUtf8 } from "../../jsc/jsstring.ts";
import { jsTypeIsArray, jsTypeIsStringLike } from "../../jsc/jstype.ts";
import {
  jsValueArrayIterator,
  jsValueAsNumber,
  jsValueCreateArrayFromSlice,
  jsValueFromBoolean,
  jsValueGet2,
  jsValueGetArray,
  jsValueGetBooleanLoose,
  jsValueGetBooleanStrict,
  jsValueGetDirectIndex,
  jsValueGetFunction_U8s5,
  jsValueGetLength,
  jsValueGetOptionalEnumFromMap_Format__ComptimeStringMapFORMATMAP,
  jsValueGetOptionalInt,
  jsValueGetOptionalSlice,
  jsValueGetOwn,
  jsValueGetOwnArray,
  jsValueGetOwnObject,
  jsValueGetOwnTruthy,
  jsValueGetTruthy,
  jsValueIsArray,
  jsValueIsEmptyOrUndefinedOrNull,
  jsValueIsObject,
  jsValueIsString,
  jsValueIsTerminationException,
  jsValueThenWithValue,
  jsValueToBoolean,
  jsValueToBunString,
  jsValueToEnumFromMap_Format__ComptimeStringMapFORMATMAP,
  jsValueToUtf8,
} from "../../jsc/jsvalue.ts";
import type { AbortCause } from "../../jsc/script-execution-context.ts";
import { CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { msgFromJs } from "../../model/ast-jsc.ts";
import { topLevelDir } from "../../model/core.ts";
import { AnyEventLoopKind, postTask_LoadDeferred } from "../../model/event-loop/any-event-loop.ts";
import { Bun__JSBundler__onRejectSetup, Bun__JSBundler__onResolveSetup } from "../../model/jsc/bindgen/made.ts";
import { toJsHostCall } from "../../model/jsc/host-fn.ts";
import { bunVm } from "../../model/jsc/js-global-object.ts";
import { JSPropertyIterator } from "../../model/jsc/js-property-iterator.ts";
import { JSVALUE_FALSE, JSVALUE_NULL, JSVALUE_TRUE, JSVALUE_UNDEFINED, JSValue } from "../../model/jsc/js-value.ts";
import { isAllowedToUseInternalTestingApis } from "../../model/jsc/module-loader.ts";
import { AbortHandle, type ScriptExecutionContext, scriptExecutionContextId } from "../../model/jsc/script-execution-context.ts";
import { topExceptionScopeReturnIfException } from "../../model/jsc/top-exception-scope.ts";
import { virtualMachineContextOfCaller, virtualMachineGet, virtualMachineRunsMacros } from "../../model/jsc/virtual-machine.ts";
import { bunPluginTargetGiven, pluginGiven, modelOutsidePluginGiven, ptrPluginTaken, unitTaken } from "../../model/outside.ts";
import { removalOf } from "../../model/removable-features/state.ts";
import { blobOrStringOrBufferFromJs, fromJsToOwnedSlice } from "../../model/runtime/node/types.ts";
import type { AotOptions } from "../../options-types/aot-options.ts";
import {
  type FORMATMAP,
  FORMAT_MAP,
  ForceNodeEnv,
  Format,
  type LOADERAPINAMES,
  LOADER_API_NAMES,
  loaderFromApi,
} from "../../options-types/bundle-enums.ts";
import { CompileTarget } from "../../options-types/compile-target.ts";
import { Runtime, runtimemapGet } from "../../options-types/jsx.ts";
import { Jsx, JsxRuntime, type Loader as SchemaLoader, LoaderMap, loaderFromRaw } from "../../options-types/schema.ts";
import { TrimRequest } from "../../options-types/trim.ts";
import { basename, dirname, hasTrailingSep, stem, withoutLeadingSep, withoutTrailingSep } from "../../paths/index.ts";
import { pathBufferPoolGet } from "../../paths/path-buffer-pool.ts";
import { fromPortable } from "../../paths/portable.ts";
import { RefPtr, deref, destroy_ParkedBuild } from "../../ptr/index.ts";
import { FileSystem } from "../../resolver/index.ts";
import { park, unpark } from "./bundle-thread.ts";
import { type BuildOwner, BuildOwnerKind, JSBundleCompletionTask } from "./js-bundle-completion-task.ts";
import { PARKED_BUILD_TAG, type Tag, create, takeHeld } from "./native-promise-context.ts";
import { RequestOrigin } from "../cli/compile-command.ts";
import type { OptionError } from "../cli/compile-options.ts";
import type { PrettyFormatFormatter } from "../test-runner/pretty-format.ts";
import { OfU32 } from "../../sema/atom.ts";
import { targetBasePublicPath } from "../../standalone-graph/standalone-module-graph.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import { File } from "../../sys/file.ts";
import { ExistsAtType, existsAtType, getFdPath, openDirAt, typedSpelling } from "../../sys/index.ts";
import { Feature, Removal, removableBodyDefinition } from "../../trim/removable-features/index.ts";

class ToRefCountOfParkedBuild extends Ptr<u32> {
  constructor(private readonly it: ParkedBuild) {
    super();
  }

  get(): u32 {
    return this.it.refCount;
  }

  set(x: u32): void {
    this.it.refCount = x;
  }
}

/**
 * `options::JSX.Runtime` → `api::JsxRuntime` (only the reverse `From`
 * exists upstream).
 */
function jsxRuntimeToApi(r: Runtime): JsxRuntime {
  "use inline";
  switch (r) {
    case Runtime._None:
      return JsxRuntime._none;
    case Runtime.Automatic:
      return JsxRuntime.Automatic;
    default:
      return JsxRuntime.Classic;
  }
}

/**
 * Parse the `files` option from JavaScript.
 * Expected format: `Record<string, string | Blob | File | TypedArray | ArrayBuffer>`.
 * The bytes are copied: the bundler runs on a separate thread and must not
 * borrow JS heap memory.
 */
function fileMapFromJs(files: JSObject): Pinned<FileMap> {
  const this_ = pinned(FileMap.default());
  // errdefer this.deinit() — `FileMap` (Box<[u8]> values) drops on `?`.
  const filesIter = pinned(
    JSPropertyIterator.init(
      files,
      new JSPropertyIteratorOptions(
        /* skipEmptyName */ true,
        /* includeValue */ true,
        /* ownPropertiesOnly */ true,
        /* onlyNonIndexProperties */ false,
      ),
    ),
  );
  for (let item = filesIter.next(); item !== null; item = filesIter.next()) {
    const [prop, propertyValue] = item;
    const blobOrString = blobOrStringOrBufferFromJs(propertyValue);
    if (blobOrString === null) {
      throw new ThrownJsError(
        jsGlobalObjectThrowInvalidArguments("Expected file content to be a string, Blob, File, TypedArray, or ArrayBuffer"),
      );
    }
    // Copy the bytes into the lower-tier map so no JSC handle crosses threads.
    const bytes = kept(blobOrString);
    const path = pinned(prop.toOwnedSlice());
    this_.map.putAssumeCapacity<typeof OfBytes3>(cowDeref_U8s(FileMap.key(path.bytes())), bytes);
  }
  return this_;
}

export class Config implements Value {
  constructor(
    public target: Target,
    readonly entryPoints: Inline<Pinned<StringSet>>,
    public reactFastRefresh: boolean,
    public reactCompiler: ReactCompilerMode,
    public reactCompilerParseTestPragmas: boolean,
    public reactCompilerOutputMode: ReactCompilerMode | null,
    readonly define: Inline<Pinned<StringMap>>,
    public loaders: Pinned<LoaderMap> | null,
    readonly dir: Inline<Pinned<MutableString>>,
    readonly outdir: Inline<Pinned<MutableString>>,
    readonly rootdir: Inline<Pinned<MutableString>>,
    readonly tsconfigOverride: Inline<Pinned<MutableString>>,
    readonly jsx: Inline<Pinned<Jsx>>,
    public forceNodeEnv: ForceNodeEnv,
    public codeSplitting: boolean,
    public splitRequire: boolean,
    readonly minify: Inline<Pinned<Minify>>,
    public noMacros: boolean,
    public ignoreDceAnnotations: boolean,
    public emitDceAnnotations: boolean | null,
    public deprecatedNamespaceObjectSetters: boolean,
    public treeShaking: boolean | null,
    readonly names: Inline<Pinned<Names>>,
    readonly external: Inline<Pinned<StringSet>>,
    public allowUnresolved: Pinned<StringSet> | null,
    public sourceMap: SourceMapOption,
    readonly publicPath: Inline<Pinned<MutableString>>,
    readonly conditions: Inline<Pinned<StringSet>>,
    public packages: PackagesOption,
    public format: Format,
    public bytecode: boolean,
    public bytecodeDepth: u32,
    public optimizeBytecode: boolean,
    readonly banner: Inline<Pinned<MutableString>>,
    readonly footer: Inline<Pinned<MutableString>>,
    /** Path to write JSON metafile (if specified via metafile object) - TEST: moved here */
    readonly metafileJsonPath: Inline<Pinned<MutableString>>,
    /** Path to write markdown metafile (if specified via metafile object) - TEST: moved here */
    readonly metafileMarkdownPath: Inline<Pinned<MutableString>>,
    readonly cssChunking: boolean,
    /** `minChunkSize`: see `BundleOptions.minChunkSize`. */
    public minChunkSize: u64 | null,
    /** `foldChunksForTesting`, read only where `bun:internal-for-testing` resolves: see `BundleOptions.foldChunks`. */
    public foldChunks: boolean,
    public modulePreload: boolean,
    /** `check`: see `BundleOptions.typeCheck`. */
    public check_: boolean,
    public dts: boolean,
    readonly drop: Inline<Pinned<StringSet>>,
    readonly features: Inline<Pinned<StringSet>>,
    public throwOnError: boolean,
    public envBehavior: DotEnvBehavior,
    readonly envPrefix: Inline<Pinned<MutableString>>,
    public compile: Pinned<CompileOptions> | null,
    /**
     * In-memory files that can be used as entrypoints or imported.
     * These files do not need to exist on disk.
     */
    readonly files: Inline<Pinned<FileMap>>,
    /** Generate metafile (JSON module graph) */
    public metafile: boolean,
    /**
     * Package names whose barrel files should be optimized.
     * Named imports from these packages will only load the submodules
     * that are actually used instead of parsing all re-exported submodules.
     */
    readonly optimizeImports: Inline<Pinned<StringSet>>,
  ) {}

  moved(): Config {
    return new Config(
      this.target,
      this.entryPoints.moved(),
      this.reactFastRefresh,
      this.reactCompiler,
      this.reactCompilerParseTestPragmas,
      this.reactCompilerOutputMode,
      this.define.moved(),
      this.loaders,
      this.dir.moved(),
      this.outdir.moved(),
      this.rootdir.moved(),
      this.tsconfigOverride.moved(),
      this.jsx.moved(),
      this.forceNodeEnv,
      this.codeSplitting,
      this.splitRequire,
      this.minify.moved(),
      this.noMacros,
      this.ignoreDceAnnotations,
      this.emitDceAnnotations,
      this.deprecatedNamespaceObjectSetters,
      this.treeShaking,
      this.names.moved(),
      this.external.moved(),
      this.allowUnresolved,
      this.sourceMap,
      this.publicPath.moved(),
      this.conditions.moved(),
      this.packages,
      this.format,
      this.bytecode,
      this.bytecodeDepth,
      this.optimizeBytecode,
      this.banner.moved(),
      this.footer.moved(),
      this.metafileJsonPath.moved(),
      this.metafileMarkdownPath.moved(),
      this.cssChunking,
      this.minChunkSize,
      this.foldChunks,
      this.modulePreload,
      this.check_,
      this.dts,
      this.drop.moved(),
      this.features.moved(),
      this.throwOnError,
      this.envBehavior,
      this.envPrefix.moved(),
      this.compile,
      this.files.moved(),
      this.metafile,
      this.optimizeImports.moved(),
    );
  }

  static default(): Pinned<Config> {
    // Default to development mode like old Pragma
    return new Config(
      Target.Browser,
      /* entryPoints */ StringSet.default(),
      /* reactFastRefresh */ false,
      ReactCompilerMode.Disabled,
      /* reactCompilerParseTestPragmas */ false,
      /* reactCompilerOutputMode */ null,
      /* define */ StringMap.init(false),
      /* loaders */ null,
      /* dir */ MutableString.default().moved(),
      /* outdir */ MutableString.default().moved(),
      /* rootdir */ MutableString.default().moved(),
      /* tsconfigOverride */ MutableString.default().moved(),
      new Jsx(
        /* factory */ NOTHING,
        JsxRuntime.Automatic,
        /* fragment */ NOTHING,
        /* development */ true,
        /* importSource */ NOTHING,
        /* sideEffects */ false,
      ),
      ForceNodeEnv.Unspecified,
      /* codeSplitting */ false,
      /* splitRequire */ true,
      Minify.default().moved(),
      /* noMacros */ false,
      /* ignoreDceAnnotations */ false,
      /* emitDceAnnotations */ null,
      /* deprecatedNamespaceObjectSetters */ true,
      /* treeShaking */ null,
      Names.default().moved(),
      /* external */ StringSet.default(),
      /* allowUnresolved */ null,
      SourceMapOption.None,
      /* publicPath */ MutableString.default().moved(),
      /* conditions */ StringSet.default(),
      PackagesOption.Bundle,
      Format.Esm,
      /* bytecode */ false,
      /* bytecodeDepth */ 0xffffffff,
      /* optimizeBytecode */ true,
      /* banner */ MutableString.default().moved(),
      /* footer */ MutableString.default().moved(),
      /* metafileJsonPath */ MutableString.default().moved(),
      /* metafileMarkdownPath */ MutableString.default().moved(),
      /* cssChunking */ false,
      /* minChunkSize */ null,
      /* foldChunks */ true,
      /* modulePreload */ true,
      /* check_ */ false,
      /* dts */ false,
      /* drop */ StringSet.default(),
      /* features */ StringSet.default(),
      /* throwOnError */ true,
      DOT_ENV_BEHAVIOR_Disable,
      /* envPrefix */ MutableString.default().moved(),
      /* compile */ null,
      /* files */ FileMap.default(),
      /* metafile */ false,
      /* optimizeImports */ StringSet.default(),
    );
  }

  static forTarget(target: JSValue): Pinned<Config> {
    // Config implements Drop, so functional-record-update from Default::default()
    // is rejected by rustc (E0509). Construct default then mutate instead.
    const this_ = Config.default();
    // `define` defaults to `StringMap.init(false)`; only the flag differs.
    // errdefer this.deinit(allocator) — handled by `impl Drop for Config` on `?` paths.
    if (!target.isUndefinedOrNull()) {
      if (!jsValueIsString(target)) throw new ThrownJsError(jsGlobalObjectThrowInvalidPropertyType(letters("target"), "string", target));
      const slice = jsValueToUtf8(target);
      if (startsWithText(utf8BytesSlice(slice), "bun-")) {
        const compileTarget = compileTargetFromSlice(utf8BytesSlice(slice));
        this_.compile = new CompileOptions(
          compileTarget.moved(),
          /* execArgv */ MutableString.default().moved(),
          /* executablePath */ MutableString.default().moved(),
          /* windowsHideConsole */ false,
          /* windowsIconPath */ MutableString.default().moved(),
          /* windowsTitle */ MutableString.default().moved(),
          /* windowsPublisher */ MutableString.default().moved(),
          /* windowsVersion */ MutableString.default().moved(),
          /* windowsDescription */ MutableString.default().moved(),
          /* windowsCopyright */ MutableString.default().moved(),
          /* outfile */ MutableString.default().moved(),
          /* assets */ new Vec<Bytes>(),
          /* autoloadDotenv */ true,
          /* autoloadBunfig */ true,
          /* autoloadTsconfig */ false,
          /* autoloadPackageJson */ false,
          /* jitPolicy */ Math.fround(1),
          /* bytecodeOrder */ new Vec<Bytes>(),
          /* aot */ null,
          TrimRequest.default().moved(),
        );
        this_.target = Target.Bun;
      } else {
        const t = targetmapGet(utf8BytesSlice(slice));
        if (t === null) {
          throw new ThrownJsError(
            jsGlobalObjectThrowInvalidArguments(
              `Expected target to be one of 'browser', 'node', 'bun', 'macro', or 'bun-<target>', got ${asUtf8(utf8BytesSlice(slice))}`,
            ),
          );
        }
        this_.target = t;
      }
    }
    return this_;
  }

  /** Stops at a `setup()` or `onStart()` callback that has not finished, and returns its promise. */
  setUpPlugins(
    this: Pinned<Config>,
    config: JSValue,
    iter: Pinned<JSArrayIterator>,
    onstartPromiseArray: JSValue,
    plugins: Ref<Pinned<OwnedPlugin> | null>,
  ): JSValue | null {
    for (let plugin = iter.next(); plugin !== null; plugin = iter.next()) {
      if (!jsValueIsObject(plugin)) throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("Expected plugin to be an object"));
      const slice = jsValueGetOptionalSlice(plugin, letters("name"));
      if (slice !== null) {
        if (utf8BytesSlice(slice).length === 0) {
          throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("Expected plugin to have a non-empty name"));
        }
      } else {
        throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("Expected plugin to have a name"));
      }
      const function_ = jsValueGetFunction_U8s5(plugin, letters("setup"));
      if (function_ === null) throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("Expected plugin to have a setup() function"));
      if (plugins.value === null) {
        const target = this.target;
        plugins.value = OwnedPlugin.new(
          target === Target.Bun || target === Target.BunMacro
            ? BunPluginTarget.Bun
            : target === Target.Node
              ? BunPluginTarget.Node
              : BunPluginTarget.Browser,
        );
      }
      const bunPlugins = plugins.value;
      const pluginResult = pluginAddPlugin(bunPlugins.value, function_, config, onstartPromiseArray, iter.i === iter.len, false);
      if (pluginResult.asPromise() !== null) return pluginResult;
      onstartPromiseArray = pluginResult;
    }
    return null;
  }

  /** `target` is `config.target` from before the plugins were set up. */
  static fromJs(config: JSValue, target: JSValue): Pinned<Config> {
    const this_ = Config.forTarget(target);
    const didSetTarget = !target.isUndefinedOrNull();
    const macrosFlag = jsValueGetBooleanLoose(config, "macros");
    if (macrosFlag !== null) this_.noMacros = !macrosFlag;
    const bytecode = jsValueGetBooleanLoose(config, "bytecode");
    if (bytecode !== null) {
      this_.bytecode = bytecode;
      if (bytecode) {
        // Default to CJS for bytecode, since esm doesn't really work yet.
        this_.format = Format.Cjs;
        if (didSetTarget && this_.target !== Target.Bun && this_.bytecode)
          throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("target must be 'bun' when bytecode is true"));
        this_.target = Target.Bun;
      }
    }
    const value = jsValueGet2(config, "bytecodeDepth");
    if (value !== null) {
      if (value.isNumber()) {
        const number2 = jsValueAsNumber(value);
        if (!rawEquals(number2, number2))
          throw new ThrownJsError(jsGlobalObjectThrowInvalidPropertyTypeValue(letters("bytecodeDepth"), letters("integer"), value));
      }
      this_.bytecodeDepth = jsGlobalObjectValidateIntegerRange<u32, typeof OfU32>(
        value,
        0xffffffff,
        new IntegerRange(new Wide(0n, 0n), new Wide(0xffffffffn, 0n), letters("bytecodeDepth")),
        OfU32,
      );
    }
    const optimize = jsValueGetTruthy(config, "optimize");
    if (optimize !== null) {
      if (!jsValueIsObject(optimize)) throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("Expected optimize to be an object"));
      const bytecode = jsValueGetBooleanLoose(optimize, "bytecode");
      if (bytecode !== null) this_.optimizeBytecode = bytecode;
    }
    const reactFastRefresh = jsValueGetBooleanLoose(config, "reactFastRefresh");
    if (reactFastRefresh !== null) this_.reactFastRefresh = reactFastRefresh;
    const reactCompiler = jsValueGetBooleanLoose(config, "reactCompiler");
    if (reactCompiler !== null) this_.reactCompiler = reactCompiler ? ReactCompilerMode.Client : ReactCompilerMode.Disabled;
    const v = jsValueGetBooleanLoose(config, "reactCompilerParseTestPragmas");
    if (v !== null) this_.reactCompilerParseTestPragmas = v;
    const slice = jsValueGetOptionalSlice(config, letters("reactCompilerOutputMode"));
    if (slice !== null) {
      const other = utf8BytesSlice(slice);
      let reactCompilerMode: ReactCompilerMode;
      if (isText(other, "ssr")) {
        reactCompilerMode = ReactCompilerMode.Ssr;
      } else if (isText(other, "client")) {
        reactCompilerMode = ReactCompilerMode.Client;
      } else {
        throw new ThrownJsError(
          jsGlobalObjectThrowInvalidArguments(`Expected reactCompilerOutputMode to be 'client' or 'ssr', got ${asUtf8(other)}`),
        );
      }
      this_.reactCompilerOutputMode = reactCompilerMode as ReactCompilerMode | null;
    }
    let hasOutDir: boolean = false;
    const configSlice = jsValueGetOptionalSlice(config, letters("outdir"));
    if (configSlice !== null) {
      this_.outdir.appendSliceExact(utf8BytesSlice(configSlice));
      hasOutDir = true;
    }
    const slice2 = jsValueGetOptionalSlice(config, letters("tsconfig"));
    if (slice2 !== null) {
      const cwd = topLevelDir();
      const path = typedSpelling(cwd, utf8BytesSlice(slice2), fromPortable);
      this_.tsconfigOverride.appendSliceExact(cowDeref_U8s(path));
    }
    const slice3 = jsValueGetOptionalSlice(config, letters("banner"));
    if (slice3 !== null) this_.banner.appendSliceExact(utf8BytesSlice(slice3));
    const slice4 = jsValueGetOptionalSlice(config, letters("footer"));
    if (slice4 !== null) this_.footer.appendSliceExact(utf8BytesSlice(slice4));
    const sourceMapJs = jsValueGetTruthy(config, "sourcemap");
    if (sourceMapJs !== null) {
      if (sourceMapJs.isBoolean()) {
        if (sourceMapJs.eq2(JSVALUE_TRUE)) this_.sourceMap = hasOutDir ? SourceMapOption.Linked : SourceMapOption.Inline;
      } else if (!jsValueIsEmptyOrUndefinedOrNull(sourceMapJs)) {
        this_.sourceMap = jsValueToEnumFromMap_Format__ComptimeStringMapFORMATMAP<SourceMapOption, SOURCEMAPOPTIONMAP>(
          sourceMapJs,
          "sourcemap",
          SOURCE_MAP_OPTION_MAP,
          '"none", "linked", "inline", "external"',
        );
      }
    }
    const env = jsValueGet2(config, "env");
    if (env !== null) {
      if (!env.isUndefined()) {
        if (env.eq2(JSVALUE_NULL) || env.eq2(JSVALUE_FALSE) || (env.isNumber() && jsValueAsNumber(env) === 0)) {
          this_.envBehavior = DOT_ENV_BEHAVIOR_Disable;
        } else if (env.eq2(JSVALUE_TRUE) || (env.isNumber() && jsValueAsNumber(env) === 1)) {
          this_.envBehavior = DOT_ENV_BEHAVIOR_LoadAll;
        } else if (jsValueIsString(env)) {
          const slice2 = jsValueToUtf8(env);
          const str = dotEnvBehaviorParseStr(utf8BytesSlice(slice2));
          if (str !== null) {
            const [behavior, prefix] = str;
            this_.envBehavior = behavior;
            if (prefix !== null) this_.envPrefix.appendSliceExact(prefix);
          } else {
            throw new ThrownJsError(
              jsGlobalObjectThrowInvalidArguments("env must be 'inline', 'disable', or a string with a '*' character"),
            );
          }
        } else {
          throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("env must be 'inline', 'disable', or a string with a '*' character"));
        }
      }
    }
    const packages = jsValueGetOptionalEnumFromMap_Format__ComptimeStringMapFORMATMAP<PackagesOption, PACKAGESOPTIONMAP>(
      config,
      "packages",
      PACKAGES_OPTION_MAP,
      '"bundle", "external"',
    );
    if (packages !== null) this_.packages = packages;
    // Parse JSX configuration
    const jsxValue = jsValueGetTruthy(config, "jsx");
    if (jsxValue !== null) {
      if (!jsValueIsObject(jsxValue)) throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("jsx must be an object"));
      const jsxValueSlice = jsValueGetOptionalSlice(jsxValue, letters("runtime"));
      if (jsxValueSlice !== null) {
        const strLower = zeros(128);
        const len = Math.min(utf8BytesSlice(jsxValueSlice).length, 128);
        copyLowercase(utf8BytesSlice(jsxValueSlice).subarray(0, len), strLower.subarray(0, len));
        const runtime = runtimemapGet(strLower.subarray(0, len));
        if (runtime !== null) {
          this_.jsx.runtime = jsxRuntimeToApi(runtime.runtime);
          const dev = runtime.development;
          if (dev !== null) this_.jsx.development = dev;
        } else {
          throw new ThrownJsError(
            jsGlobalObjectThrowInvalidArguments(
              `Invalid jsx.runtime: '${asUtf8(utf8BytesSlice(jsxValueSlice))}'. Must be one of: 'classic', 'automatic', 'react', 'react-jsx', or 'react-jsxdev'`,
            ),
          );
        }
      }
      const slice2 = jsValueGetOptionalSlice(jsxValue, letters("factory"));
      if (slice2 !== null) {
        const all = utf8BytesSlice(slice2);
        this_.jsx.factory = kept(all);
      }
      const slice3 = jsValueGetOptionalSlice(jsxValue, letters("fragment"));
      if (slice3 !== null) {
        const all = utf8BytesSlice(slice3);
        this_.jsx.fragment = kept(all);
      }
      const slice4 = jsValueGetOptionalSlice(jsxValue, letters("importSource"));
      if (slice4 !== null) {
        const all = utf8BytesSlice(slice4);
        this_.jsx.importSource = kept(all);
      }
      const dev = jsValueGetBooleanLoose(jsxValue, "development");
      if (dev !== null) this_.jsx.development = dev;
      const val = jsValueGetBooleanLoose(jsxValue, "sideEffects");
      if (val !== null) this_.jsx.sideEffects = val;
    }
    const format = jsValueGetOptionalEnumFromMap_Format__ComptimeStringMapFORMATMAP<Format, FORMATMAP>(
      config,
      "format",
      FORMAT_MAP,
      '"esm", "cjs", "iife"',
    );
    if (format !== null) {
      this_.format = format;
      if (this_.bytecode && format !== Format.Cjs && format !== Format.Esm)
        throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("format must be 'cjs' or 'esm' when bytecode is true."));
    }
    const hot = jsValueGetBooleanLoose(config, "splitting");
    if (hot !== null) this_.codeSplitting = hot;
    const splitRequire = jsValueGetBooleanLoose(config, "splitRequire");
    if (splitRequire !== null) this_.splitRequire = splitRequire;
    const modulePreload = jsValueGetBooleanLoose(config, "modulePreload");
    if (modulePreload !== null) this_.modulePreload = modulePreload;
    const check_ = jsValueGetBooleanLoose(config, "check");
    if (check_ !== null) {
      if (check_) ensureTypeChecker("check");
      this_.check_ = check_;
    }
    const dts = jsValueGetBooleanLoose(config, "dts");
    if (dts !== null) {
      if (dts) ensureTypeChecker("dts");
      this_.dts = dts;
    }
    if (isAllowedToUseInternalTestingApis()) {
      const foldChunks = jsValueGetBooleanLoose(config, "foldChunksForTesting");
      if (foldChunks !== null) this_.foldChunks = foldChunks;
    }
    const minChunkSize = jsValueGetOptionalInt(config, "minChunkSize");
    if (minChunkSize !== null) {
      if (minChunkSize > 0n && !this_.codeSplitting)
        throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("minChunkSize requires splitting to be true."));
      this_.minChunkSize = minChunkSize as u64 | null;
    }
    const minify = jsValueGetTruthy(config, "minify");
    if (minify !== null) {
      if (minify.isBoolean()) {
        const whitespace = jsValueToBoolean(minify);
        this_.minify.whitespace = whitespace;
        this_.minify.syntax = whitespace;
        this_.minify.identifiers = whitespace;
      } else if (jsValueIsObject(minify)) {
        const whitespace = jsValueGetBooleanLoose(minify, "whitespace");
        if (whitespace !== null) this_.minify.whitespace = whitespace;
        const syntax = jsValueGetBooleanLoose(minify, "syntax");
        if (syntax !== null) this_.minify.syntax = syntax;
        const syntax2 = jsValueGetBooleanLoose(minify, "identifiers");
        if (syntax2 !== null) this_.minify.identifiers = syntax2;
        const keepNames = jsValueGetBooleanLoose(minify, "keepNames");
        if (keepNames !== null) this_.minify.keepNames = keepNames;
      } else {
        throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("Expected minify to be a boolean or an object"));
      }
    }
    const entryPointsOpt = jsValueGetArray(config, "entrypoints") ?? jsValueGetArray(config, "entryPoints");
    if (entryPointsOpt !== null) {
      const iter = jsValueArrayIterator(entryPointsOpt);
      for (let entryPoint = iter.next(); entryPoint !== null; entryPoint = iter.next()) {
        const slice2 = jsValueToUtf8(entryPoint);
        this_.entryPoints.insert(utf8BytesSlice(slice2));
      }
    } else {
      throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("Expected entrypoints to be an array of strings"));
    }
    // Parse the files option for in-memory files
    const filesObj = jsValueGetOwnObject(config, "files");
    if (filesObj !== null) this_.files.become(fileMapFromJs(filesObj));
    const flag = jsValueGetBooleanLoose(config, "deprecatedNamespaceObjectSetters");
    if (flag !== null) this_.deprecatedNamespaceObjectSetters = flag;
    const flag2 = jsValueGetBooleanLoose(config, "emitDCEAnnotations");
    if (flag2 !== null) this_.emitDceAnnotations = flag2 as boolean | null;
    const flag3 = jsValueGetBooleanLoose(config, "ignoreDCEAnnotations");
    if (flag3 !== null) this_.ignoreDceAnnotations = flag3;
    const flag4 = jsValueGetBooleanLoose(config, "treeShaking");
    if (flag4 !== null) this_.treeShaking = flag4 as boolean | null;
    const conditionsValue = jsValueGetTruthy(config, "conditions");
    if (conditionsValue !== null) {
      if (jsValueIsString(conditionsValue)) {
        const slice2 = jsValueToUtf8(conditionsValue);
        this_.conditions.insert(utf8BytesSlice(slice2));
      } else if (jsTypeIsArray(conditionsValue.jsType())) {
        const iter = jsValueArrayIterator(conditionsValue);
        for (let entryPoint = iter.next(); entryPoint !== null; entryPoint = iter.next()) {
          const slice2 = jsValueToUtf8(entryPoint);
          this_.conditions.insert(utf8BytesSlice(slice2));
        }
      } else {
        throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("Expected conditions to be an array of strings"));
      }
    }
    // `compile.aot`, which is read further down, derives the root from the expanded entry points.
    let isRootWritten: boolean = false;
    let derivedRootError: string | null = null;
    let path: Utf8Bytes;
    block2: {
      const configSlice = jsValueGetOptionalSlice(config, letters("root"));
      if (configSlice !== null) {
        isRootWritten = true;
        path = configSlice;
        break block2;
      }
      const entryPoints = this_.entryPoints.keys();
      // Check if all entry points are in the FileMap - if so, use cwd
      if (!this_.files.map.inner.isEmpty()) {
        let allInFilemap: boolean = true;
        for (const ep of entryPoints) {
          if (!this_.files.contains(ep)) {
            allInFilemap = false;
            break;
          }
        }
        if (allInFilemap) {
          path = { kind: Utf8BytesKind.Borrowed, value: letters(".") };
          break block2;
        }
      }
      let bytes: Bytes;
      done: {
        if (entryPoints.length === 1) {
          const dir = entryPoints[0];
          if (isOwnRootDir(dir)) {
            bytes = withoutTrailingSep(dir);
            break done;
          }
        }
        bytes = defaultRootDir(entryPoints);
      }
      path = { kind: Utf8BytesKind.Borrowed, value: bytes };
      break block2;
    }
    let d: Fd | ThrownSysErrorError;
    try {
      d = openDirAt(fdCwd(), utf8BytesSlice(path));
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      d = e;
    }
    if (d instanceof ThrownSysErrorError) {
      const err = d.error;
      const message = `${asUtf8(err.getName())}: failed to open root directory: ${asUtf8(utf8BytesSlice(path))}`;
      if (isRootWritten || !asksForAot(config)) throw new ThrownJsError(jsGlobalObjectThrow(message));
      derivedRootError = message;
    } else {
      const dir: Pinned<File> = File.fromFd(d);
      using dir2: Pinned<File> = dir;
      const rootdirBuf = pinned(pathBufferPoolGet());
      try {
        const rootdir = caught(() => getFdPath(dir.handle, rootdirBuf.buf), ThrownSysErrorError);
        if (rootdir instanceof ThrownSysErrorError) {
          const err = rootdir.error;
          throw new ThrownJsError(
            jsGlobalObjectThrow(`${asUtf8(err.getName())}: failed to get full root directory path: ${asUtf8(utf8BytesSlice(path))}`),
          );
        }
        this_.rootdir.appendSliceExact(rootdir);
      } finally {
        rootdirBuf.drop();
      }
    }
    const externals = jsValueGetOwnArray(config, "external");
    if (externals !== null) {
      const iter = jsValueArrayIterator(externals);
      for (let entryPoint = iter.next(); entryPoint !== null; entryPoint = iter.next()) {
        const slice2 = jsValueToUtf8(entryPoint);
        this_.external.insert(utf8BytesSlice(slice2));
      }
    }
    const allowUnresolvedVal = jsValueGetOwn(config, CoreString.staticString("allowUnresolved"));
    if (allowUnresolvedVal !== null) {
      if (!allowUnresolvedVal.isUndefined() && !allowUnresolvedVal.isNull()) {
        if (!(allowUnresolvedVal.isCell() && jsTypeIsArray(allowUnresolvedVal.jsType())))
          throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("allowUnresolved must be an array"));
        this_.allowUnresolved = StringSet.default();
        if (jsValueGetLength(allowUnresolvedVal) > 0n) {
          const iter = jsValueArrayIterator(allowUnresolvedVal);
          for (let entry = iter.next(); entry !== null; entry = iter.next()) {
            const slice2 = jsValueToUtf8(entry);
            this_.allowUnresolved!.insert(utf8BytesSlice(slice2));
          }
        }
      }
    }
    const drops = jsValueGetOwnArray(config, "drop");
    if (drops !== null) {
      const iter = jsValueArrayIterator(drops);
      for (let entry = iter.next(); entry !== null; entry = iter.next()) {
        const slice2 = jsValueToUtf8(entry);
        this_.drop.insert(utf8BytesSlice(slice2));
      }
    }
    const features = jsValueGetOwnArray(config, "features");
    if (features !== null) {
      const iter = jsValueArrayIterator(features);
      for (let entry = iter.next(); entry !== null; entry = iter.next()) {
        const slice2 = jsValueToUtf8(entry);
        this_.features.insert(utf8BytesSlice(slice2));
      }
    }
    const optimizeImports = jsValueGetOwnArray(config, "optimizeImports");
    if (optimizeImports !== null) {
      const iter = jsValueArrayIterator(optimizeImports);
      for (let entry = iter.next(); entry !== null; entry = iter.next()) {
        const slice2 = jsValueToUtf8(entry);
        this_.optimizeImports.insert(utf8BytesSlice(slice2));
      }
    }
    const slice5 = jsValueGetOptionalSlice(config, letters("publicPath"));
    if (slice5 !== null) this_.publicPath.appendSliceExact(utf8BytesSlice(slice5));
    const naming = jsValueGetTruthy(config, "naming");
    if (naming !== null) {
      const withDotSlash = (s: Bytes): Bytes => {
        if (startsWithText(s, "./")) return kept(s);
        const buf = pinned(new Buf(2 + s.length));
        buf.addShort(0x2f2en, 2);
        buf.add(s);
        return buf.bytes();
      };
      const validate = (option: string, s: Bytes): void => {
        const unterminatedPlaceholder = findUnterminatedPlaceholder(s);
        if (unterminatedPlaceholder !== null) {
          const [pos, tail] = unterminatedPlaceholder;
          throw new ThrownJsError(
            jsGlobalObjectThrowInvalidArguments(`${option}: unterminated "${asUtf8(tail)}" placeholder (missing "]") at position ${pos}`),
          );
        }
      };
      if (jsValueIsString(naming)) {
        const configSlice = jsValueGetOptionalSlice(config, letters("naming"));
        if (configSlice !== null) {
          validate("naming", utf8BytesSlice(configSlice));
          this_.names.entryPoint.data = withDotSlash(utf8BytesSlice(configSlice));
        }
      } else if (jsValueIsObject(naming)) {
        const namingSlice = jsValueGetOptionalSlice(naming, letters("entry"));
        if (namingSlice !== null) {
          validate("naming.entry", utf8BytesSlice(namingSlice));
          this_.names.entryPoint.data = withDotSlash(utf8BytesSlice(namingSlice));
        }
        const slice2 = jsValueGetOptionalSlice(naming, letters("chunk"));
        if (slice2 !== null) {
          validate("naming.chunk", utf8BytesSlice(slice2));
          this_.names.chunk.data = withDotSlash(utf8BytesSlice(slice2));
        }
        const slice3 = jsValueGetOptionalSlice(naming, letters("asset"));
        if (slice3 !== null) {
          validate("naming.asset", utf8BytesSlice(slice3));
          this_.names.asset.data = withDotSlash(utf8BytesSlice(slice3));
        }
      } else {
        throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("Expected naming to be a string or an object"));
      }
    }
    const define = jsValueGetOwnObject(config, "define");
    if (define !== null) {
      const defineIter = pinned(
        JSPropertyIterator.init(
          define,
          new JSPropertyIteratorOptions(
            /* skipEmptyName */ true,
            /* includeValue */ true,
            /* ownPropertiesOnly */ true,
            /* onlyNonIndexProperties */ false,
          ),
        ),
      );
      for (let item = defineIter.next(); item !== null; item = defineIter.next()) {
        const [prop, propertyValue] = item;
        const valueType = propertyValue.jsType();
        if (!jsTypeIsStringLike(valueType)) {
          throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments(`define "${displayed(prop)}" must be a JSON string`));
        }
        const val = propertyValue.toJsStringView();
        const key = pinned(prop.toOwnedSlice());
        const utf8Bytes = jsStringViewToUtf8(val);
        // .insert clones the value, but not the key
        this_.define.insert(key.bytes(), utf8BytesSlice(utf8Bytes).length === 0 ? letters('""') : utf8BytesSlice(utf8Bytes));
      }
    }
    const loaders = jsValueGetOwnObject(config, "loader");
    if (loaders !== null) {
      const loaderIter = pinned(
        JSPropertyIterator.init(
          loaders,
          new JSPropertyIteratorOptions(
            /* skipEmptyName */ true,
            /* includeValue */ true,
            /* ownPropertiesOnly */ true,
            /* onlyNonIndexProperties */ false,
          ),
        ),
      );
      // `loaderIter.i` is the property position, not a dense index of yielded
      // entries. With `skip_empty_name = true` (or a skipped property getter),
      // writing at `loaderIter.i` would leave earlier slots uninitialized and
      // later freed as garbage. Use ArrayLists so the stored slice is always
      // exactly what was appended.
      const loaderNames = pinned(new Vec<Bytes>());
      // errdefer: Vec<Box<[u8]>> drops automatically
      const loaderValues = pinned(new Vec<SchemaLoader>());
      loaderNames.reserve(loaderIter.len);
      loaderValues.reserve(loaderIter.len);
      for (let item = loaderIter.next(); item !== null; item = loaderIter.next()) {
        const [prop, value] = item;
        const propSlice = prop.toUtf82();
        if (!startsWithText(utf8BytesSlice(propSlice), ".") || prop.getLength() < 2)
          throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("loader property names must be file extensions, such as '.txt'"));
        loaderValues.push(
          jsValueToEnumFromMap_Format__ComptimeStringMapFORMATMAP<SchemaLoader, LOADERAPINAMES>(
            value,
            "loader",
            LOADER_API_NAMES,
            '"js", "jsx", "ts", "tsx", "css", "file", "json", "toml", "wasm", "napi", "base64", "dataurl", "text", "html"',
          ),
        );
        const buffer = pinned(prop.toOwnedSlice());
        loaderNames.push(buffer.bytes());
      }
      this_.loaders = new LoaderMap(loaderNames.moved(), loaderValues.moved());
    }
    const flag5 = jsValueGetBooleanStrict(config, "throw");
    if (flag5 !== null) this_.throwOnError = flag5;
    // Parse metafile option: boolean | string | { json?: string, markdown?: string }
    const metafileValue = jsValueGetOwn(config, CoreString.staticString("metafile"));
    if (metafileValue !== null) {
      if (metafileValue.isBoolean()) {
        this_.metafile = metafileValue.eq2(JSVALUE_TRUE);
      } else if (jsValueIsString(metafileValue)) {
        // metafile: "path/to/meta.json" - shorthand for { json: "..." }
        this_.metafile = true;
        const slice2 = jsValueToUtf8(metafileValue);
        this_.metafileJsonPath.appendSliceExact(utf8BytesSlice(slice2));
      } else if (jsValueIsObject(metafileValue)) {
        // metafile: { json?: string, markdown?: string }
        this_.metafile = true;
        const metafileValueSlice = jsValueGetOptionalSlice(metafileValue, letters("json"));
        if (metafileValueSlice !== null) this_.metafileJsonPath.appendSliceExact(utf8BytesSlice(metafileValueSlice));
        const slice2 = jsValueGetOptionalSlice(metafileValue, letters("markdown"));
        if (slice2 !== null) this_.metafileMarkdownPath.appendSliceExact(utf8BytesSlice(slice2));
      } else if (!metafileValue.isUndefinedOrNull()) {
        throw new ThrownJsError(
          jsGlobalObjectThrowInvalidArguments("Expected metafile to be a boolean, string, or object with json/markdown paths"),
        );
      }
    }
    for (const key of COMPILE_AOT_KEYS) {
      if (jsValueGet2(config, key) !== null) {
        const error = misplacedKey(bytesOf(key), false);
        if (error !== null) throw new ThrownJsError(throwOptionError(error));
      }
    }
    const compile2 = this_.compile;
    const compileOptions = CompileOptions.fromJs(config, compile2 !== null ? compile2.compileTarget.copy() : null);
    if (compileOptions !== null) {
      const [compile, raw] = compileOptions;
      this_.compile = compile;
      const compile2 = this_.compile;
      const flags = raw.compileFlags(compile2, this_.sourceMap, this_.check_);
      const settings = viaOptionError(() => resolve(flags));
      compile2.aot = settings.aot;
      compile2.trim.become(settings.trim);
    }
    const compile = this_.compile;
    if (compile !== null) {
      // When compile + target=browser + all HTML entrypoints, produce standalone HTML.
      // Otherwise, default to bun executable compile.
      let hasAllHtmlEntrypoints: boolean;
      block2: {
        if (this_.entryPoints.count() === 0) {
          hasAllHtmlEntrypoints = false;
          break block2;
        }
        for (const ep of this_.entryPoints.keys()) {
          if (!endsWithText(ep, ".html")) {
            hasAllHtmlEntrypoints = false;
            break block2;
          }
        }
        hasAllHtmlEntrypoints = true;
      }
      const isStandaloneHtml = this_.target === Target.Browser && hasAllHtmlEntrypoints;
      if (!isStandaloneHtml) {
        this_.target = Target.Bun;
        if (compile.aot !== null) {
          if (this_.bytecode) throw new ThrownJsError(throwOptionError({ kind: OptionErrorKind.Bytecode }));
          ensureCompiler();
          this_.format = Format.Esm;
          compile.compileTarget.become(CompileTarget.default());
        } else if (compile.executablePath.list.length === 0 && compile.compileTarget.isDefault()) {
          ensureJitCompilers();
        }
        const defineKeys = compile.compileTarget.defineKeys();
        const defineValues = compile.compileTarget.defineValues();
        const aot = compile.aot;
        if (aot !== null) {
          const all = this_.define.keys();
          const vec = pinned(new Vec<Bytes>());
          for (const item of all) {
            if (!!(isSame(item, defineKeys[0]) || isSame(item, defineKeys[1]) || isSame(item, defineKeys[2]))) continue;
            vec.push(kept(item));
          }
          aot.userDefinedNames.become(vec);
        }
        const all: Lasting<Bytes[]> = [defineKeys[0], defineKeys[1], defineKeys[2]];
        const bytess: Lasting<Bytes[]> = [defineValues[0], defineValues[1], defineValues[2]];
        for (let i = 0; i < 3; i++) {
          const key = all[i];
          const value = bytess[i];
          this_.define.insert(key, value);
        }
        const basePublicPath = targetBasePublicPath(compile.compileTarget.os, letters("root/"));
        this_.publicPath.append(basePublicPath);
        // When using --compile, only `external` sourcemaps work, as we do not
        // look at the source map comment. Override any other sourcemap type.
        if (this_.sourceMap !== SourceMapOption.None) this_.sourceMap = SourceMapOption.External as SourceMapOption;
        if (compile.outfile.isEmpty()) {
          const entryPoint = this_.entryPoints.keys()[0];
          // The build expands the patterns again, and reports one without a match.
          const aot = compile.aot;
          let expandedEntryPoints: Pinned<Vec<Pinned<Buf>>> | null;
          if (aot !== null) {
            const workingDirectory2 = FileSystem.get().topLevelDir();
            const room = Log.init();
            expandedEntryPoints = expandEntryPoints(this_.entryPoints.keys(), workingDirectory2, this_.files, room);
          } else {
            expandedEntryPoints = null;
          }
          let entryPoint2: Bytes;
          if (expandedEntryPoints !== null && expandedEntryPoints.length >= 1) {
            const first = expandedEntryPoints.room[0];
            entryPoint2 = first.bytes();
          } else {
            entryPoint2 = entryPoint;
          }
          const name = stem(entryPoint2);
          const basename2 = basename(entryPoint2);
          let outfile: Bytes;
          if (isText(basename2, "..")) {
            outfile = letters(".");
          } else if (isText(name, "index") || isText(name, "bun")) {
            const dir = dirname(entryPoint2);
            if (isOwnRootDir(entryPoint2)) {
              outfile = basename(entryPoint2);
            } else {
              // No drive: a key of `files`.
              outfile = dir !== null ? basename(dir) : name;
            }
          } else {
            outfile = name;
          }
          // If argv[0] is "bun" or "bunx", we don't check if the binary is standalone
          if (isText(outfile, "bun") || isText(outfile, "bunx"))
            throw new ThrownJsError(
              jsGlobalObjectThrowInvalidArguments(
                "cannot use compile with an output file named 'bun' because bun won't realize it's a standalone executable. Please choose a different name for compile.outfile",
              ),
            );
          compile.outfile.appendSliceExact(outfile);
        }
      } else {
        compile.aot = null;
      }
    }
    const compile3 = this_.compile;
    const isCompiledAheadOfTime = compile3 !== null && compile3.aot !== null;
    if (isCompiledAheadOfTime && !isRootWritten) {
      this_.rootdir.become(MutableString.default());
    } else {
      if (derivedRootError !== null) throw new ThrownJsError(jsGlobalObjectThrow(derivedRootError));
    }
    if (this_.dts && this_.compile !== null)
      throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("dts cannot be used with compile"));
    // ESM bytecode requires compile because module_info (import/export metadata)
    // is only available in compiled binaries. Without it, JSC must parse the file
    // twice (once for module analysis, once for bytecode), which is a deopt.
    if (this_.bytecode && this_.format === Format.Esm && this_.compile === null)
      throw new ThrownJsError(
        jsGlobalObjectThrowInvalidArguments("ESM bytecode requires compile: true. Use format: 'cjs' for bytecode without compile."),
      );
    const holds = !this_.bytecode && !isCompiledAheadOfTime && this_.compile !== null && this_.compile.bytecodeOrder.length !== 0;
    if (holds) throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("compile.bytecodeOrder requires bytecode: true"));
    // Validate standalone HTML mode: compile + browser target + all HTML entrypoints
    if (this_.compile !== null && this_.target === Target.Browser) {
      let hasAllHtml: boolean;
      block2: {
        if (this_.entryPoints.count() === 0) {
          hasAllHtml = false;
          break block2;
        }
        for (const ep of this_.entryPoints.keys()) {
          if (!endsWithText(ep, ".html")) {
            hasAllHtml = false;
            break block2;
          }
        }
        hasAllHtml = true;
      }
      if (hasAllHtml && this_.codeSplitting)
        throw new ThrownJsError(
          jsGlobalObjectThrowInvalidArguments("Cannot use compile with target 'browser' and splitting for standalone HTML"),
        );
      const holds = hasAllHtml && this_.compile !== null && this_.compile.assets.length !== 0;
      if (holds)
        throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("Cannot use compile.assets with target 'browser' for standalone HTML"));
    }
    return this_;
  }
}

export class CompileOptions implements Value {
  constructor(
    readonly compileTarget: Inline<Pinned<CompileTarget>>,
    readonly execArgv: Inline<Pinned<MutableString>>,
    readonly executablePath: Inline<Pinned<MutableString>>,
    public windowsHideConsole: boolean,
    readonly windowsIconPath: Inline<Pinned<MutableString>>,
    readonly windowsTitle: Inline<Pinned<MutableString>>,
    readonly windowsPublisher: Inline<Pinned<MutableString>>,
    readonly windowsVersion: Inline<Pinned<MutableString>>,
    readonly windowsDescription: Inline<Pinned<MutableString>>,
    readonly windowsCopyright: Inline<Pinned<MutableString>>,
    readonly outfile: Inline<Pinned<MutableString>>,
    readonly assets: Inline<Pinned<Vec<Bytes>>>,
    public autoloadDotenv: boolean,
    public autoloadBunfig: boolean,
    public autoloadTsconfig: boolean,
    public autoloadPackageJson: boolean,
    /** `compile.jitPolicy`: the tier-up threshold scale the executable starts with (1 = normal JIT policy). */
    public jitPolicy: f32,
    /** `compile.bytecodeOrder`: payload order files, most important first. */
    readonly bytecodeOrder: Inline<Pinned<Vec<Bytes>>>,
    /** `compile.aot` and what goes with it. `null`: the program is bundled. */
    public aot: Pinned<AotOptions> | null,
    /** `compile.trim` of a build without `aot`. With `aot` the request is `AotOptions.trim`. */
    readonly trim: Inline<Pinned<TrimRequest>>,
  ) {}

  static fromJs(config: JSValue, compileTarget: Pinned<CompileTarget> | null): [Pinned<CompileOptions>, Pinned<RawCompileFlags>] | null {
    const this_ = pinned(
      new CompileOptions(
        (compileTarget ?? CompileTarget.default()).moved(),
        /* execArgv */ MutableString.default().moved(),
        /* executablePath */ MutableString.default().moved(),
        /* windowsHideConsole */ false,
        /* windowsIconPath */ MutableString.default().moved(),
        /* windowsTitle */ MutableString.default().moved(),
        /* windowsPublisher */ MutableString.default().moved(),
        /* windowsVersion */ MutableString.default().moved(),
        /* windowsDescription */ MutableString.default().moved(),
        /* windowsCopyright */ MutableString.default().moved(),
        /* outfile */ MutableString.default().moved(),
        /* assets */ new Vec<Bytes>(),
        /* autoloadDotenv */ true,
        /* autoloadBunfig */ true,
        /* autoloadTsconfig */ false,
        /* autoloadPackageJson */ false,
        /* jitPolicy */ Math.fround(1),
        /* bytecodeOrder */ new Vec<Bytes>(),
        /* aot */ null,
        TrimRequest.default().moved(),
      ),
    );
    // errdefer this.deinit() — Drop handles owned fields
    let object2: JSValue;
    const compileValue = jsValueGetTruthy(config, "compile");
    if (compileValue === null) return null;
    if (compileValue.isBoolean()) {
      if (compileValue.eq2(JSVALUE_FALSE)) return null;
      return [this_, RawCompileFlags.default()];
    }
    if (jsValueIsString(compileValue)) {
      this_.compileTarget.become(compileTargetFromJs(compileValue));
      return [this_, RawCompileFlags.default()];
    }
    if (jsValueIsObject(compileValue)) object2 = compileValue;
    else throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("Expected compile to be a boolean or string or options object"));
    checkCompileKeys(object2);
    const target = jsValueGetOwn(object2, CoreString.staticString("target"));
    if (target !== null) this_.compileTarget.become(compileTargetFromJs(target));
    const execArgv = jsValueGetOwnArray(object2, "execArgv");
    if (execArgv !== null) {
      const iter = jsValueArrayIterator(execArgv);
      let isFirst: boolean = true;
      for (let arg = iter.next(); arg !== null; arg = iter.next()) {
        const slice = jsValueToUtf8(arg);
        if (isFirst) {
          isFirst = false;
          this_.execArgv.appendSlice(utf8BytesSlice(slice));
        } else {
          this_.execArgv.appendChar(ch(" "));
          this_.execArgv.appendSlice(utf8BytesSlice(slice));
        }
      }
    }
    const executablePath = jsValueGetOwn(object2, CoreString.staticString("executablePath"));
    if (executablePath !== null) {
      const slice = jsValueToUtf8(executablePath);
      const pathZ = zBoxFromBytes(utf8BytesSlice(slice));
      let result: ExistsAtType;
      try {
        result = existsAtType(fdCwd(), zBoxAsZstr(pathZ));
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        result = ExistsAtType.Directory;
      }
      if (result !== ExistsAtType.File)
        throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("executablePath must be a valid path to a Bun executable"));
      this_.executablePath.appendSliceExact(utf8BytesSlice(slice));
    }
    const windows = jsValueGetOwnTruthy(object2, "windows");
    if (windows !== null) {
      if (!jsValueIsObject(windows)) throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("windows must be an object"));
      const hideConsole = jsValueGetOwn(windows, CoreString.staticString("hideConsole"));
      if (hideConsole !== null) this_.windowsHideConsole = jsValueToBoolean(hideConsole);
      const windowsIconPath = jsValueGetOwn(windows, CoreString.staticString("icon"));
      if (windowsIconPath !== null) {
        const slice = jsValueToUtf8(windowsIconPath);
        const pathZ = zBoxFromBytes(utf8BytesSlice(slice));
        let result: ExistsAtType;
        try {
          result = existsAtType(fdCwd(), zBoxAsZstr(pathZ));
        } catch (e) {
          if (!(e instanceof ThrownSysErrorError)) throw e;
          result = ExistsAtType.Directory;
        }
        if (result !== ExistsAtType.File)
          throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("windows.icon must be a valid path to an ico file"));
        this_.windowsIconPath.appendSliceExact(utf8BytesSlice(slice));
      }
      const windowsTitle = jsValueGetOwn(windows, CoreString.staticString("title"));
      if (windowsTitle !== null) {
        const slice = jsValueToUtf8(windowsTitle);
        this_.windowsTitle.appendSliceExact(utf8BytesSlice(slice));
      }
      const windowsPublisher = jsValueGetOwn(windows, CoreString.staticString("publisher"));
      if (windowsPublisher !== null) {
        const slice = jsValueToUtf8(windowsPublisher);
        this_.windowsPublisher.appendSliceExact(utf8BytesSlice(slice));
      }
      const windowsVersion = jsValueGetOwn(windows, CoreString.staticString("version"));
      if (windowsVersion !== null) {
        const slice = jsValueToUtf8(windowsVersion);
        this_.windowsVersion.appendSliceExact(utf8BytesSlice(slice));
      }
      const windowsDescription = jsValueGetOwn(windows, CoreString.staticString("description"));
      if (windowsDescription !== null) {
        const slice = jsValueToUtf8(windowsDescription);
        this_.windowsDescription.appendSliceExact(utf8BytesSlice(slice));
      }
      const windowsCopyright = jsValueGetOwn(windows, CoreString.staticString("copyright"));
      if (windowsCopyright !== null) {
        const slice = jsValueToUtf8(windowsCopyright);
        this_.windowsCopyright.appendSliceExact(utf8BytesSlice(slice));
      }
    }
    const outfile = jsValueGetOwn(object2, CoreString.staticString("outfile"));
    if (outfile !== null) {
      const slice = jsValueToUtf8(outfile);
      this_.outfile.appendSliceExact(utf8BytesSlice(slice));
    }
    const assets = jsValueGetOwnArray(object2, "assets");
    if (assets !== null) {
      const iter = jsValueArrayIterator(assets);
      for (let arg = iter.next(); arg !== null; arg = iter.next()) {
        const slice = jsValueToUtf8(arg);
        const all = utf8BytesSlice(slice);
        this_.assets.push(kept(all));
      }
    }
    const autoloadDotenv = jsValueGetBooleanLoose(object2, "autoloadDotenv");
    if (autoloadDotenv !== null) this_.autoloadDotenv = autoloadDotenv;
    let isAutoloadBunfigWritten: boolean = false;
    const autoloadBunfig = jsValueGetBooleanLoose(object2, "autoloadBunfig");
    if (autoloadBunfig !== null) {
      this_.autoloadBunfig = autoloadBunfig;
      isAutoloadBunfigWritten = true;
    }
    const autoloadTsconfig = jsValueGetBooleanLoose(object2, "autoloadTsconfig");
    if (autoloadTsconfig !== null) this_.autoloadTsconfig = autoloadTsconfig;
    const autoloadPackageJson = jsValueGetBooleanLoose(object2, "autoloadPackageJson");
    if (autoloadPackageJson !== null) this_.autoloadPackageJson = autoloadPackageJson;
    const raw = RawCompileFlags.fromJs(object2);
    prependCodeGenerationFlag(object2, this_.execArgv);
    if (raw.removesUnused && !isAutoloadBunfigWritten) this_.autoloadBunfig = false;
    // `false` is "no order file", as in `compile: { bytecodeOrder: haveProfile && path }`.
    const bytecodeOrder = jsValueGet2(object2, "bytecodeOrder");
    if (bytecodeOrder !== null && !bytecodeOrder.isUndefinedOrNull() && !bytecodeOrder.eq2(JSVALUE_FALSE)) {
      const push = (path: JSValue): void => {
        if (!jsValueIsString(path))
          throw new ThrownJsError(
            jsGlobalObjectThrowInvalidPropertyTypeValue(letters("compile.bytecodeOrder"), letters("string or array of strings"), path),
          );
        const slice = jsValueToUtf8(path);
        if (utf8BytesSlice(slice).length === 0)
          throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("compile.bytecodeOrder must not contain an empty path"));
        const all = utf8BytesSlice(slice);
        this_.bytecodeOrder.push(kept(all));
      };
      if (jsTypeIsArray(bytecodeOrder.jsType())) {
        const iter = jsValueArrayIterator(bytecodeOrder);
        for (let path = iter.next(); path !== null; path = iter.next()) push(path);
      } else {
        push(bytecodeOrder);
      }
    }
    const jitPolicy = jsValueGet2(object2, "jitPolicy");
    if (jitPolicy !== null) {
      if (!jitPolicy.isUndefined()) {
        if (!jitPolicy.isNumber())
          throw new ThrownJsError(jsGlobalObjectThrowInvalidPropertyTypeValue(letters("compile.jitPolicy"), letters("number"), jitPolicy));
        const scale = Math.fround(jsValueAsNumber(jitPolicy));
        if (!(numberIsFinite(+scale) && scale >= Math.fround(1)))
          throw new ThrownJsError(
            jsGlobalObjectThrowRangeError(
              jsValueAsNumber(jitPolicy),
              new OutOfRangeOptions(
                /* min */ 0x7fffffffffffffffn,
                /* max */ 0x7fffffffffffffffn,
                /* fieldName */ letters("compile.jitPolicy"),
                /* msg */ letters("a finite number >= 1"),
              ),
              f64TypeName,
            ),
          );
        this_.jitPolicy = scale;
      }
    }
    return [this_, raw];
  }
}

function throwOptionError(error: OptionError): JsError {
  "use inline";
  const message = pinned(new Buf());
  optionErrorWriteMessage(error, RequestOrigin.BuildApi, message);
  return jsGlobalObjectThrowInvalidArguments(asUtf8(message.bytes()));
}

const TRIM_KEYS: [Bytes, Bytes, Bytes, Bytes] = [letters("allow"), letters("remove"), letters("locales"), letters("log")];

function throwInvalidTrim(): JsError {
  "use inline";
  return jsGlobalObjectThrowInvalidArguments("compile.trim must be true, false or an object: { allow, remove, locales, log }");
}

function checkTrimKeys(trim: JSValue): void {
  const trimObject = trim.getObject();
  if (trimObject === null) throw new ThrownJsError(throwInvalidTrim());
  const keys = pinned(
    JSPropertyIterator.init(
      trimObject,
      new JSPropertyIteratorOptions(
        /* skipEmptyName */ false,
        /* includeValue */ false,
        /* ownPropertiesOnly */ true,
        /* onlyNonIndexProperties */ false,
      ),
    ),
  );
  for (let item = keys.next(); item !== null; item = keys.next()) {
    const key = item[0];
    const bytes = utf8BytesSlice(key.toUtf82());
    if (!(isSame(bytes, TRIM_KEYS[0]) || isSame(bytes, TRIM_KEYS[1]) || isSame(bytes, TRIM_KEYS[2]) || isSame(bytes, TRIM_KEYS[3])))
      throw new ThrownJsError(throwInvalidTrim());
  }
}

function ensureIncluded(feature: Feature, option: string, part: string, name: string): void {
  if (removalOf(feature) === Removal.Present) return;
  throw new ThrownJsError(
    jsGlobalObjectThrowInvalidArguments(
      `${option}: this executable doesn't include ${part}. To keep ${part}, build it with trim: { allow: ["bundler", "${name}"] }`,
    ),
  );
}

function ensureTypeChecker(option: string): void {
  ensureIncluded(Feature.Check, option, "the type checker", "check");
}

function ensureCompiler(): void {
  "use inline";
  ensureIncluded(Feature.AotCompiler, "compile.aot", "the ahead-of-time compiler", "aot");
}

function ensureJitCompilers(): void {
  ensureIncluded(Feature.Jit, "compile", "the JIT compilers", "jit");
}

function checkCompileKeys(compile: JSValue): void {
  const compileObject = compile.getObject();
  if (compileObject === null) return;
  const keys = pinned(
    JSPropertyIterator.init(
      compileObject,
      new JSPropertyIteratorOptions(
        /* skipEmptyName */ true,
        /* includeValue */ false,
        /* ownPropertiesOnly */ true,
        /* onlyNonIndexProperties */ false,
      ),
    ),
  );
  for (let item = keys.next(); item !== null; item = keys.next()) {
    const key = item[0];
    const key2 = key.toUtf82();
    const error = misplacedKey(utf8BytesSlice(key2), true);
    if (error !== null) throw new ThrownJsError(throwOptionError(error));
  }
}

/** `/`, and on Windows `a/`. `bun build` takes the directory above. */
function isOwnRootDir(entryPoint: Bytes): boolean {
  const hasName = withoutLeadingSep(entryPoint).length !== 0;
  return hasTrailingSep(entryPoint) && hasName === false;
}

function asksForAot(config: JSValue): boolean {
  const compile = jsValueGetTruthy(config, "compile");
  if (compile === null) return false;
  if (!jsValueIsObject(compile)) return false;
  return jsValueGetBooleanLoose(compile, "aot") ?? false;
}

function trimNamesFromJs(names: JSValue): Vec<Pinned<Buf>> {
  const result = pinned(new Vec<Pinned<Buf>>());
  const iter = jsValueArrayIterator(names);
  for (let name = iter.next(); name !== null; name = iter.next()) {
    if (!jsValueIsString(name)) throw new ThrownJsError(throwInvalidTrim());
    result.push(Buf.of(utf8BytesSlice(jsValueToUtf8(name))));
  }
  return result.moved();
}

function prependCodeGenerationFlag(compile: JSValue, execArgv: Pinned<MutableString>): void {
  const value = jsValueGet2(compile, "disallowCodeGenerationFromStrings");
  if (value === null) return;
  if (value.eq2(JSVALUE_FALSE) || value.isUndefinedOrNull()) return;
  let level: Bytes;
  if (value.eq2(JSVALUE_TRUE)) {
    level = NOTHING;
  } else {
    if (jsValueIsString(value) && isText(utf8BytesSlice(jsValueToUtf8(value)), "strict")) level = letters("strict");
    else throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments('disallowCodeGenerationFromStrings must be a boolean or "strict"'));
  }
  let list: Pinned<Buf>;
  try {
    list = cliCompileOptionsPrependCodeGenerationFlag(level, execArgv.list.bytes());
  } catch (e) {
    if (!(e instanceof ThrownOptionError)) throw e;
    throw new ThrownJsError(throwOptionError(e.error));
  }
  execArgv.become(new MutableString(list.moved()));
}

/** A member of `compile` that holds a string or an array of strings. */
function readNames(compile: JSValue, key: string): Vec<Pinned<Buf>> {
  "use inline";
  const value = jsValueGet2(compile, key);
  if (value !== null) return namesIn(key, value);
  return new Vec<Pinned<Buf>>();
}

function namesIn(key: string, value: JSValue): Vec<Pinned<Buf>> {
  const list = pinned(new Vec<Pinned<Buf>>());
  if (value.isUndefinedOrNull()) return list.moved();
  const push = (names: JSValue): void => {
    if (!jsValueIsString(names)) {
      throw new ThrownJsError(
        jsGlobalObjectThrowInvalidPropertyTypeValue(bytesOf(`compile.${key}`), letters("string or array of strings"), names),
      );
    }
    list.push(Buf.of(utf8BytesSlice(jsValueToUtf8(names))));
  };
  if (jsValueIsArray(value)) {
    const iter = jsValueArrayIterator(value);
    for (let names = iter.next(); names !== null; names = iter.next()) push(names);
  } else {
    push(value);
  }
  return list.moved();
}

/** The members of `compile` whose meaning `compileOptions::resolve` owns, as written. */
class RawCompileFlags implements Value {
  constructor(
    readonly aot: boolean,
    readonly explain: Inline<Pinned<Vec<Pinned<Buf>>>>,
    readonly check_: Inline<Pinned<Vec<Pinned<Buf>>>>,
    readonly harden: Inline<Pinned<Vec<Pinned<Buf>>>>,
    readonly testing: Inline<Pinned<Vec<Pinned<Buf>>>>,
    readonly out: Inline<Pinned<Vec<Pinned<Buf>>>>,
    readonly order: Inline<Pinned<Vec<Pinned<Buf>>>>,
    readonly recordOrder: Inline<Pinned<Vec<Pinned<Buf>>>>,
    readonly omitsFunctionSource: boolean,
    readonly obfuscates: boolean,
    readonly admitsInspector: boolean,
    readonly allowsCodeFromDisk: boolean,
    public removesUnused: boolean,
    readonly allow: Inline<Pinned<Vec<Pinned<Buf>>>>,
    readonly remove: Inline<Pinned<Vec<Pinned<Buf>>>>,
    public locales: Pinned<Vec<Pinned<Buf>>> | null,
    public logs: boolean,
  ) {}

  static default(): Pinned<RawCompileFlags> {
    "use inline";
    return new RawCompileFlags(
      /* aot */ false,
      /* explain */ new Vec<Pinned<Buf>>(),
      /* check_ */ new Vec<Pinned<Buf>>(),
      /* harden */ new Vec<Pinned<Buf>>(),
      /* testing */ new Vec<Pinned<Buf>>(),
      /* out */ new Vec<Pinned<Buf>>(),
      /* order */ new Vec<Pinned<Buf>>(),
      /* recordOrder */ new Vec<Pinned<Buf>>(),
      /* omitsFunctionSource */ false,
      /* obfuscates */ false,
      /* admitsInspector */ false,
      /* allowsCodeFromDisk */ false,
      /* removesUnused */ false,
      /* allow */ new Vec<Pinned<Buf>>(),
      /* remove */ new Vec<Pinned<Buf>>(),
      /* locales */ null,
      /* logs */ false,
    );
  }

  static fromJs(compile: JSValue): Pinned<RawCompileFlags> {
    const aot = jsValueGetBooleanLoose(compile, "aot") ?? false;
    const omitsFunctionSource = jsValueGetBooleanLoose(compile, "functionSource") === false;
    const obfuscates = jsValueGetBooleanLoose(compile, "obfuscate") ?? false;
    const admitsInspector = jsValueGetBooleanLoose(compile, "inspector") ?? false;
    const allowsCodeFromDisk = jsValueGetBooleanLoose(compile, "allowCodeFromDisk") ?? false;
    const raw = pinned(
      new RawCompileFlags(
        aot,
        /* explain */ new Vec<Pinned<Buf>>(),
        /* check_ */ new Vec<Pinned<Buf>>(),
        /* harden */ new Vec<Pinned<Buf>>(),
        /* testing */ new Vec<Pinned<Buf>>(),
        /* out */ new Vec<Pinned<Buf>>(),
        /* order */ new Vec<Pinned<Buf>>(),
        /* recordOrder */ new Vec<Pinned<Buf>>(),
        omitsFunctionSource,
        obfuscates,
        admitsInspector,
        allowsCodeFromDisk,
        /* removesUnused */ false,
        /* allow */ new Vec<Pinned<Buf>>(),
        /* remove */ new Vec<Pinned<Buf>>(),
        /* locales */ null,
        /* logs */ false,
      ),
    );
    const explain = jsValueGet2(compile, "aotExplain");
    if (explain !== null && !explain.isUndefinedOrNull()) {
      if (jsValueIsArray(explain)) {
        const iter = jsValueArrayIterator(explain);
        for (let value = iter.next(); value !== null; value = iter.next()) raw.explain.push(Buf.of(utf8BytesSlice(jsValueToUtf8(value))));
      } else {
        raw.explain.push(Buf.of(utf8BytesSlice(jsValueToUtf8(explain))));
      }
    }
    raw.readDeveloperWords(compile);
    raw.readTrim(compile);
    return raw;
  }

  readDeveloperWords(this: Pinned<RawCompileFlags>, compile: JSValue): void {
    this.check_.become(readNames(compile, "aotCheck"));
    this.harden.become(readNames(compile, "aotHarden"));
    this.testing.become(readNames(compile, "aotTesting"));
    this.out.become(readNames(compile, "aotOut"));
    const order = jsValueGet2(compile, "aotOrder");
    if (order !== null && !order.eq2(JSVALUE_FALSE)) this.order.become(namesIn("aotOrder", order));
    if (jsValueGetBooleanLoose(compile, "aotRecordOrder") === true) this.recordOrder.push(new Buf());
  }

  readTrim(this: Pinned<RawCompileFlags>, compile: JSValue): void {
    const trim = jsValueGet2(compile, "trim");
    if (trim === null) return;
    if (trim.eq2(JSVALUE_FALSE) || trim.isUndefinedOrNull()) return;
    this.removesUnused = true;
    if (trim.eq2(JSVALUE_TRUE)) return;
    if (jsValueIsArray(trim)) throw new ThrownJsError(throwInvalidTrim());
    checkTrimKeys(trim);
    const allow = jsValueGetOwnArray(trim, "allow");
    if (allow !== null) this.allow.become(trimNamesFromJs(allow));
    const remove = jsValueGetOwnArray(trim, "remove");
    if (remove !== null) this.remove.become(trimNamesFromJs(remove));
    const locales = jsValueGetOwnArray(trim, "locales");
    if (locales !== null) this.locales = trimNamesFromJs(locales);
    this.logs = jsValueGetBooleanLoose(trim, "log") ?? false;
  }

  compileFlags(
    this: Pinned<RawCompileFlags>,
    compile: Pinned<CompileOptions>,
    sourceMap: SourceMapOption,
    checksTypes: boolean,
  ): Pinned<CompileFlags> {
    // In the order of the command line's flags.
    const aot = this.aot;
    const all = this.explain.all();
    const vec = pinned(new Vec<Bytes>());
    vec.reserve(all.length);
    for (const item of all) vec.push(item.bytes());
    const { omitsFunctionSource: x, obfuscates: x2 } = this;
    const hasExternalSourceMap = sourceMap === SourceMapOption.External;
    const { admitsInspector: x3, allowsCodeFromDisk: x4, removesUnused: x5 } = this;
    const bufs = this.allow.all();
    const allow = pinned(new Vec<Bytes>());
    allow.reserve(bufs.length);
    for (const buf of bufs) allow.push(buf.bytes());
    const bufs2 = this.remove.all();
    const remove = pinned(new Vec<Bytes>());
    remove.reserve(bufs2.length);
    for (const item of bufs2) remove.push(item.bytes());
    const locales = this.locales;
    let bytess: Pinned<Vec<Bytes>> | null;
    if (locales !== null) {
      const bufs = locales.all();
      const vec = pinned(new Vec<Bytes>());
      vec.reserve(bufs.length);
      for (const buf of bufs) vec.push(buf.bytes());
      bytess = vec;
    } else {
      bytess = null;
    }
    const trim = new TrimFlags(
      /* removesUnused */ x5,
      allow,
      remove,
      /* removeInternal */ new Vec<Bytes>(),
      /* locales */ bytess,
      this.logs,
      /* isTemplate */ false,
    );
    const bufs3 = this.check_.all();
    const bufs4 = this.harden.all();
    const bufs5 = this.testing.all();
    const bufs6 = this.out.all();
    const bufs7 = this.order.all();
    const bufs8 = this.recordOrder.all();
    const vec2 = pinned(new Vec<[string, Bytes | null]>());
    for (const item of bufs3) vec2.push(["check", item.bytes()]);
    for (const item of bufs4) vec2.push(["harden", item.bytes()]);
    for (const item of bufs5) vec2.push(["testing", item.bytes()]);
    for (const item of bufs6) vec2.push(["out", item.bytes()]);
    for (const item of bufs7) vec2.push(["order", item.bytes()]);
    for (const item of bufs8) vec2.push(["record-order", item.bytes()]);
    return new CompileFlags(
      /* isExecutable */ true,
      aot,
      /* noAot */ false,
      /* explain */ vec.moved(),
      /* hasHugeHeap */ false,
      /* isInPlace */ false,
      /* omitsFunctionSource */ x,
      /* obfuscates */ x2,
      hasExternalSourceMap,
      /* admitsInspector */ x3,
      /* allowsCodeFromDisk */ x4,
      checksTypes,
      trim,
      /* developerWords */ vec2.moved(),
      !compile.compileTarget.isThisBun(),
      compile.execArgv.list.bytes(),
    );
  }
}

/**
 * Output path templates for entry points, chunks, and assets. Each
 * `PathTemplate.data` is owned (`Box<[u8]>`), so no separate backing
 * string per template is needed.
 */
class Names implements Value {
  constructor(
    readonly entryPoint: Inline<Pinned<PathTemplate>>,
    readonly chunk: Inline<Pinned<PathTemplate>>,
    readonly asset: Inline<Pinned<PathTemplate>>,
  ) {}

  moved(): Names {
    return new Names(this.entryPoint.moved(), this.chunk.moved(), this.asset.moved());
  }

  static default(): Pinned<Names> {
    return new Names(PathTemplate.from(PATH_TEMPLATE_FILE), PathTemplate.from(PATH_TEMPLATE_CHUNK), PathTemplate.from(PATH_TEMPLATE_ASSET));
  }
}

class Minify implements Value {
  constructor(
    public whitespace: boolean,
    public identifiers: boolean,
    public syntax: boolean,
    public keepNames: boolean,
  ) {}

  moved(): Minify {
    return new Minify(this.whitespace, this.identifiers, this.syntax, this.keepNames);
  }

  static default(): Pinned<Minify> {
    return new Minify(/* whitespace */ false, /* identifiers */ false, /* syntax */ false, /* keepNames */ false);
  }
}

/** `Bun.build(config)` */
export function build(config: JSValue): JSValue {
  if (!jsValueIsObject(config))
    throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("Expected a config object to be passed to Bun.build"));
  // The build that runs the macro keeps its turn (`bundle_thread`) until the macro returns.
  if (virtualMachineRunsMacros(bunVm()))
    throw new ThrownJsError(
      jsGlobalObjectThrow(
        'Bun.build cannot be called from within a macro during bundling.\n\nThis would cause a deadlock because the bundler is waiting for the macro to complete,\nbut the macro\'s Bun.build call is waiting for the bundler.\n\nTo bundle code at compile time in a macro, use Bun.spawnSync to invoke the CLI:\n  const result = Bun.spawnSync(["bun", "build", entrypoint, "--format=esm"]);',
      ),
    );
  const target = jsValueGet2(config, "target") ?? JSVALUE_UNDEFINED;
  const array = jsValueGetArray(config, "plugins");
  if (array !== null) {
    const iter = jsValueArrayIterator(array);
    return continueBuild(config, target, array, iter, JSVALUE_UNDEFINED, null, null);
  }
  return startBuild(config, target, null, null);
}

/** `bundle_thread` knows of a call that waits for `setup()` until that settles, can't settle any more, or the context of the caller stops. */
export class ParkedBuild {
  constructor(
    public refCount: u32,
    readonly call: u64,
    readonly abortHandle: Inline<Pinned<AbortHandle>>,
  ) {}

  static refCountRaw(self: ParkedBuild | null): Aim<u32> {
    return new ToRefCountOfParkedBuild(self!);
  }

  static get TAG(): Tag {
    return PARKED_BUILD_TAG;
  }

  static onAbort(this_: ParkedBuild | null, cause: AbortCause): void {
    unpark(this_!.call);
  }

  static rcDeref(this_: ParkedBuild | null): void {
    "use inline";
    deref<ParkedBuild, typeof ParkedBuild>(this_, ParkedBuild, destroy_ParkedBuild);
  }

  drop(): void {
    "use inline";
    removableBodyDefinition(() => {
      unpark(this.call);
    });
  }

  [Symbol.dispose](): void {
    "use inline";
    this.drop();
  }

  static new(context: ScriptExecutionContext): Pinned<RefPtr<ParkedBuild>> {
    const parked = RefPtr.new_2(new ParkedBuild(1, park(), AbortHandle.forOwner()));
    let parkedLives = true;
    try {
      AbortHandle.armOwner(parked.asPtr(), context, ParkedBuild);
      parkedLives = false;
      return parked;
    } finally {
      if (parkedLives) parked.drop(ParkedBuild);
    }
  }
}

/** Plugins must be resolved first as they are allowed to mutate the config JSValue */
function continueBuild(
  config: JSValue,
  target: JSValue,
  array: JSValue,
  iter: Pinned<JSArrayIterator>,
  onstartPromiseArray: JSValue,
  plugins: Pinned<OwnedPlugin> | null,
  returned: [Pinned<RefPtr<ParkedBuild>>, JSValue] | null,
): JSValue {
  let pluginsLives = true;
  try {
    let returnedLives = true;
    try {
      const context = virtualMachineContextOfCaller(bunVm());
      const ref = new Ref<Pinned<OwnedPlugin> | null>(plugins);
      let given: JSValue | null;
      try {
        given = Config.forTarget(target).setUpPlugins(config, iter, onstartPromiseArray, ref);
      } finally {
        plugins = ref.value;
      }
      if (given === null) {
        pluginsLives = false;
        returnedLives = false;
        return startBuild(config, target, plugins, returned);
      }
      returnedLives = false;
      let refPtr: [Pinned<RefPtr<ParkedBuild>>, JSValue];
      if (returned !== null) {
        refPtr = returned;
      } else {
        const promise = jsPromiseToJs(jsPromiseCreate());
        refPtr = [ParkedBuild.new(context), promise];
      }
      const [parked, promise] = refPtr;
      let parkedLives = true;
      try {
        const jsNumber = JSValue.jsNumber(iter.i);
        const jsNumber2 = JSValue.jsNumber(iter.len);
        pluginsLives = false;
        const pending: Lasting<JSValue[]> = [promise, config, target, array, jsNumber, jsNumber2, plugins!.intoJs()];
        const pending2 = jsValueCreateArrayFromSlice(pending);
        parkedLives = false;
        jsValueThenWithValue(given, create(parked, pending2), Bun__JSBundler__onResolveSetup, Bun__JSBundler__onRejectSetup);
        return promise;
      } finally {
        if (parkedLives) parked.drop(ParkedBuild);
      }
    } finally {
      if (returnedLives) {
        if (returned !== null) returned[0].drop(ParkedBuild);
      }
    }
  } finally {
    if (pluginsLives) {
      if (plugins !== null) plugins.drop();
    }
  }
  unreachable();
}

export function onResolveSetup(onstartPromiseArray: JSValue, given: [Pinned<RefPtr<ParkedBuild>> | null, JSValue]): void {
  const [parked, cell] = given;
  let refPtr: Pinned<RefPtr<ParkedBuild>> | null;
  if (parked !== null) {
    if (!parked.value.abortHandle.getContextStopped()) {
      refPtr = parked;
    } else {
      parked.drop(ParkedBuild);
      refPtr = null;
    }
  } else {
    refPtr = null;
  }
  if (refPtr === null) return;
  const parked2 = refPtr;
  let parked2Lives = true;
  try {
    const pending = takeHeld(cell);
    const get = (i: u32): JSValue => jsValueGetDirectIndex(pending, i);
    const promise = get(0);
    const config = get(1);
    const target = get(2);
    const array = get(3);
    const i = u32OfFloat(jsValueAsNumber(get(4)));
    const len = u32OfFloat(jsValueAsNumber(get(5)));
    const plugins: Pinned<OwnedPlugin> | null = OwnedPlugin.fromJs(get(6));
    let pluginsLives = true;
    try {
      const iter = JSArrayIterator.resume(array, i, len);
      let result: JSValue | ThrownJsError;
      try {
        pluginsLives = false;
        parked2Lives = false;
        result = continueBuild(config, target, array, iter, onstartPromiseArray, plugins, [parked2, promise]);
      } catch (e) {
        if (!(e instanceof ThrownJsError)) throw e;
        result = e;
      }
      if (!(result instanceof ThrownJsError)) return;
      let err: JSValue | ThrownJsError;
      done: {
        if (result instanceof ThrownJsError && result.error === JsError.Thrown) {
          const err2 = result.error;
          if (!jsGlobalObjectHasPendingTerminationException()) {
            err = jsGlobalObjectTakeError(err2);
            break done;
          }
        }
        if (!(result instanceof ThrownJsError)) unreachable();
        const err2 = result.error;
        err = new ThrownJsError(err2);
      }
      jsPromiseRejectWithAsyncStack(promise.asPromise()!, err);
      return;
    } finally {
      if (pluginsLives) {
        if (plugins !== null) plugins.drop();
      }
    }
  } finally {
    if (parked2Lives) parked2.drop(ParkedBuild);
  }
}

export function onRejectSetup(error: JSValue, given: [Pinned<RefPtr<ParkedBuild>> | null, JSValue]): void {
  const [parked, cell] = given;
  if (parked !== null) parked.drop(ParkedBuild);
  const pending = takeHeld(cell);
  const promise = jsValueGetDirectIndex(pending, 0);
  jsPromiseReject(promise.asPromise()!, error);
}

function startBuild(
  config: JSValue,
  target: JSValue,
  plugins: Pinned<OwnedPlugin> | null,
  returned: [Pinned<RefPtr<ParkedBuild>>, JSValue] | null,
): JSValue {
  let pluginsLives = true;
  try {
    let returnedLives = true;
    try {
      const context = scriptExecutionContextId(virtualMachineContextOfCaller(bunVm()));
      const config2 = Config.fromJs(config, target);
      let call: u64 | null;
      let strong: Pinned<Strong>;
      if (returned !== null) {
        const [parked, promise] = returned;
        returnedLives = false;
        try {
          const strong2 = Strong.empty();
          strong2.set(promise);
          call = parked.value.call;
          strong = strong2;
        } finally {
          parked.drop(ParkedBuild);
        }
      } else {
        call = null;
        strong = Strong.init();
      }
      const promise = strong.value();
      pluginsLives = false;
      const owner: BuildOwner = { kind: BuildOwnerKind.Promise, promise: strong, plugins };
      JSBundleCompletionTask.schedule(config2, context, owner, call);
      return promise;
    } finally {
      if (returnedLives) {
        if (returned !== null) returned[0].drop(ParkedBuild);
      }
    }
  } finally {
    if (pluginsLives) {
      if (plugins !== null) plugins.drop();
    }
  }
  unreachable();
}

/**
 * `&mut Plugin` for the live `BundleV2` backref stored on `Resolve`/`Load`.
 *
 * Centralises the `Option<NonNull> → &mut T` deref so the three callers
 * (`JSBundlerPlugin__onResolveAsync`, `onDefer`,
 * `JSBundlerPlugin__onLoadAsync`) stay safe at the call site. `plugins`
 * is `Some` whenever the plugin chain is dispatched (asserted by
 * `jsLoopForPlugins`). The `Plugin` storage is heap-
 * disjoint from `Resolve`/`Load`, so the returned `&mut` does not alias
 * the caller's request.
 */
function bv2Plugin(bv: BundleV2 | null): JSObject {
  return bv!.plugins!;
}

export function JSBundlerPlugin__onResolveAsync(
  resolve: Resolve,
  pathValue: JSValue,
  namespaceValue: JSValue,
  externalValue: JSValue,
): void {
  // C++ calls this only for a request the plugin object still held (BundlerPlugin::takeRequest): it is
  // the request's one answer.
  if (jsValueIsEmptyOrUndefinedOrNull(pathValue) || jsValueIsEmptyOrUndefinedOrNull(namespaceValue)) {
    resolve.value = { kind: ResolveValueKind.NoMatch } as ResolveValue;
  } else {
    const plugin = bv2Plugin(resolve.bv2);
    let strings: [CoreString, CoreString] | ThrownJsError;
    try {
      const path = jsValueToBunString(pathValue);
      const namespace = jsValueToBunString(namespaceValue);
      strings = [path, namespace];
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      strings = e;
    }
    let resolveValue: ResolveValue;
    if (!(strings instanceof ThrownJsError)) {
      const [path, namespace] = strings;
      const buffer = pinned(path.toOwnedSlice());
      const namespaceBuffer = pinned(namespace.toOwnedSlice());
      resolveValue = {
        kind: ResolveValueKind.Success,
        value: new ResolveSuccess(buffer.bytes(), namespaceBuffer.bytes(), jsValueToBoolean(externalValue)),
      };
    } else {
      const err = strings.error;
      // Flattening a `path` or `namespace` string can still throw.
      const exception = jsGlobalObjectTakeException(err);
      resolveValue = { kind: ResolveValueKind.Err, value: pluginMsgFromJs(plugin, resolve.importRecord.sourceFile, exception) };
    }
    resolve.value = resolveValue as ResolveValue;
  }
  resolve.bv2!.onResolveAsync(resolve);
}

function loadOnDefer(self: Load): JSValue {
  if (self.calledDefer) throw new ThrownJsError(jsGlobalObjectThrow("Can't call .defer() more than once within an onLoad plugin"));
  self.calledDefer = true;
  const owner = self.owner;
  if (owner.kind === LoadOwnerKind.Waiter) {
    owner.waiter.value.defer();
    return pluginAppendDeferPromise(bv2Plugin(self.bv2));
  }
  // Notify the *bundler thread* about the deferral. This will
  // decrement the pending item counter and increment the deferred
  // counter. Must land on the bundle's `anyLoop()` (the loop
  // running BundleV2), which is distinct from the
  // `jsLoopForPlugins` (the plugin host's JS loop)
  // when `Bun.build` runs the bundler on its own Mini event loop.
  const ctx = self.bv2!;
  ctx.answerSent();
  const anyLoop = ctx.anyLoop();
  if (anyLoop.kind === AnyEventLoopKind.Js) {
    const poster = ctx.jsPoster!;
    // Refused: the VM was torn down mid-bundle, the notify never runs.
    postTask_LoadDeferred(poster, LoadDeferred.new(self));
  } else {
    const mini = anyLoop.value;
    mini.enqueueTaskConcurrentWithExtraCtx(self, onNotifyDeferMiniWrap, 0);
  }
  return pluginAppendDeferPromise(bv2Plugin(self.bv2));
}

function onNotifyDeferMiniWrap(given: Load | null, ctx: BundleV2 | null): void {
  "use noinline";
  ctx!.onNotifyDefer();
}

export function JSBundlerPlugin__onDefer(load: Load): JSValue {
  "use inline";
  // C++ calls this only for a request the plugin object still holds (BundlerPlugin::heldRequest).
  return toJsHostCall(() => loadOnDefer(load));
}

export function JSBundlerPlugin__onLoadAsync(this_: Load, sourceCodeValue: JSValue, loaderAsInt: JSValue): void {
  let thisLives = true;
  try {
    // As `onResolveAsync`: the request's one answer.
    if (jsValueIsEmptyOrUndefinedOrNull(sourceCodeValue) || jsValueIsEmptyOrUndefinedOrNull(loaderAsInt)) {
      this_.value = { kind: LoadValueKind.NoMatch } as LoadValue;
    } else {
      const loader = loaderFromRaw(loaderAsInt.asInt32() & 255);
      const plugin = bv2Plugin(this_.bv2);
      const sourceCode = caught((): Pinned<Buf> => fromJsToOwnedSlice(sourceCodeValue), ThrownJsError);
      let loadValue: LoadValue;
      if (!(sourceCode instanceof ThrownJsError)) {
        loadValue = { kind: LoadValueKind.Success, value: new LoadSuccess(sourceCode.bytes(), loaderFromApi(loader)) };
      } else {
        const err = sourceCode.error;
        // Flattening a `contents` string can still throw.
        const exception = jsGlobalObjectTakeException(err);
        loadValue = { kind: LoadValueKind.Err, value: pluginMsgFromJs(plugin, pinned(loadOwnerPath(this_.owner)).text, exception) };
      }
      this_.value = loadValue as LoadValue;
    }
    thisLives = false;
    this_.bv2!.onLoadAsync(this_);
    return;
  } finally {
    if (thisLives) dropLoad(this_);
  }
}

export const enum BunPluginTarget {
  Bun,
  Node,
  Browser,
}

/** The GC root on a `Plugin`. Dropping it cancels what the plugins have not answered. */
export class OwnedPlugin implements Value {
  unused: u8 = 0;

  constructor(readonly value: JSObject) {}

  static new(target: BunPluginTarget): Pinned<OwnedPlugin> {
    "use inline";
    const plugin = ptrPluginTaken(callInternal("JSBundlerPlugin__create", [bunPluginTargetGiven(target)]));
    return new OwnedPlugin(plugin!);
  }

  /** Gives up the root without cancelling anything. */
  intoJs(this: Pinned<OwnedPlugin>): JSValue {
    "use inline";
    const plugin = JSValue.fromCell<JSObject | null>(this.value);
    return plugin;
  }

  /** SAFETY: `plugin` came from `intoJs`. */
  static fromJs(plugin: JSValue): Pinned<OwnedPlugin> {
    return new OwnedPlugin(plugin.getObject()!);
  }

  drop(this: Pinned<OwnedPlugin>): void {
    "use inline";
    // The VM's last sweep can free a server after its plugin object.
    virtualMachineGet();
    pluginTombstone(this.value);
  }

  [Symbol.dispose](this: Pinned<OwnedPlugin>): void {
    "use inline";
    this.drop();
  }
}

export function pluginRunOnEndCallbacks(
  self: JSObject,
  buildPromise: JSObject,
  buildResult: JSValue,
  rejection: JSValue | ThrownJsError,
): JSValue {
  let rejectionValue: JSValue;
  if (!(rejection instanceof ThrownJsError)) {
    rejectionValue = rejection;
  } else if (rejection instanceof ThrownJsError && rejection.error === JsError.OutOfMemory) {
    // A terminated worker runs no onEnd callbacks: taken outside script, or still unwinding beneath it.
    rejectionValue = jsGlobalObjectCreateOutOfMemoryError();
  } else {
    if (rejection instanceof ThrownJsError && rejection.error === JsError.Terminated) throw new ThrownJsError(JsError.Terminated);
    const jsValue = jsGlobalObjectTakeError(JsError.Thrown);
    if (jsValueIsTerminationException(jsValue)) throw new ThrownJsError(JsError.Thrown);
    rejectionValue = jsValue;
  }
  // The C++ side has a `DECLARE_THROW_SCOPE` whose dtor sets
  // `m_needExceptionCheck` under `BUN_JSC_validateExceptionChecks=1`,
  // so a post-hoc `hasException()` (whose own scope ctor asserts) is
  // wrong; open a top-level exception scope around the FFI call.
  const value = JSValue.taken(
    callInternal("JSBundlerPlugin__runOnEndCallbacks", [
      pluginGiven(self),
      jsPromiseAsValue(buildPromise).given(),
      buildResult.given(),
      rejectionValue.given(),
    ]),
  );
  topExceptionScopeReturnIfException();
  return value;
}

export function pluginTombstone(self: JSObject): void {
  "use inline";
  unitTaken(callInternal("JSBundlerPlugin__tombstone", [pluginGiven(self)]));
}

function pluginAppendDeferPromise(self: JSObject): JSValue {
  "use inline";
  return JSValue.taken(callInternal("JSBundlerPlugin__appendDeferPromise", [modelOutsidePluginGiven(self)]));
}

export function pluginAddPlugin(
  self: JSObject,
  object: JSValue,
  config: JSValue,
  onstartPromisesArray: JSValue,
  isLast: boolean,
  isBake: boolean,
): JSValue {
  return fromJsHostCall(() =>
    JSValue.taken(
      callInternal("JSBundlerPlugin__runSetupFunction", [
        pluginGiven(self),
        object.given(),
        config.given(),
        onstartPromisesArray.given(),
        jsValueFromBoolean(isLast).given(),
        jsValueFromBoolean(isBake).given(),
      ]),
    ),
  );
}

export function pluginLoadAndResolvePluginsForServe(self: JSObject, plugins: JSValue, bunfigFolder: JSValue): JSValue {
  "use inline";
  return JSValue.taken(
    callInternal("JSBundlerPlugin__loadAndResolvePluginsForServe", [pluginGiven(self), plugins.given(), bunfigFolder.given()]),
  );
}

/**
 * Convert a JS exception value into a `logger.Msg`. If the conversion itself
 * throws (e.g. `Symbol.toPrimitive` on the thrown object throws), clear that
 * secondary exception and return a generic fallback message so
 * `onResolveAsync`/`onLoadAsync` is still called and the bundler's
 * pending-item counter is decremented. Returning early here would cause
 * `Bun.build` to hang forever waiting on the counter.
 *
 * Runs on the JS thread, so allocations go through the global heap; the
 * bundler arena is owned by another thread.
 */
function pluginMsgFromJs(plugin: JSObject, file: Bytes, exception: JSValue): Msg {
  const msg = caught(() => msgFromJs(Buf.of(file), exception), ThrownJsError);
  if (!(msg instanceof ThrownJsError)) return msg;
  if (msg instanceof ThrownJsError && msg.error === JsError.OutOfMemory) unreachable();
  // We are already producing a build error for the original plugin
  // exception; the secondary exception from string conversion is not
  // useful to the user and should not be treated as unhandled.
  jsGlobalObjectClearExceptionExceptTermination();
  return new Msg(
    Kind0.Err,
    new Data(
      { kind: CowKind.Owned, value: Buf.ofText("A bundler plugin threw a value that could not be converted to a string") },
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
    { kind: MetadataKind.Build },
    /* notes */ [],
    /* redactSensitiveInformation */ false,
  );
}

export function JSBundlerPlugin__addError(ctx: unknown, plugin: JSObject, exception: JSValue, kind: u8): void {
  if (kind === 0) {
    const resolve = take(ctx as Resolve | null);
    const msg = pluginMsgFromJs(plugin, resolve.importRecord.sourceFile, exception);
    resolve.value = { kind: ResolveValueKind.Err, value: msg } as ResolveValue;
    resolve.bv2!.onResolveAsync(resolve);
    return;
  }
  if (kind === 1) {
    const load = take(ctx as Load | null);
    let loadLives = true;
    try {
      const msg = pluginMsgFromJs(plugin, pinned(loadOwnerPath(load.owner)).text, exception);
      load.value = { kind: LoadValueKind.Err, value: msg } as LoadValue;
      loadLives = false;
      load.bv2!.onLoadAsync(load);
      return;
    } finally {
      if (loadLives) dropLoad(load);
    }
  }
  unreachable();
}

/**
 * The plugins can no longer answer this request — their VM is shutting down (BundlerPlugin::tombstone),
 * or the hop arrived after that / could not call them: answer it as cancelled, from this (the JS)
 * thread like every other answer, and hand it back to the bundle thread. `kind`: 0 = Resolve, 1 = Load.
 */
export function JSBundlerPlugin__answerCancelled(kind: u8, ctx: unknown): void {
  "use noinline";
  if (kind === 0) {
    Resolve.answerCancelled(take(ctx as Resolve | null));
    return;
  }
  if (kind === 1) {
    Load.answerCancelled(take(ctx as Load | null));
    return;
  }
  unreachable();
}

/**
 * Wraps a `webcore::Blob` plus
 * `loader/path/hash/output_kind`. `.sourcemap` lives on the JS wrapper
 * (`m_sourcemap` WriteBarrier from `cache: true`), not here.
 */
export class BuildArtifact {
  constructor(
    readonly loader: LoaderLoader,
    readonly path: Bytes,
    readonly hash: ContentHash,
    readonly outputKind: OutputKind,
  ) {}

  static fromJs(value: JSValue): WrapperGuard<BuildArtifact> | null {
    return jsBuildArtifactFromJs(value);
  }

  writeFormat<ENABLE_ANSI_COLORS extends Exact<boolean>>(
    thisValue: JSValue,
    formatter: Pinned<PrettyFormatFormatter>,
    writer: Pinned<AsFmt>,
    enableAnsiColors: ENABLE_ANSI_COLORS,
  ): true | null {
    if (writer.writeStr(formatted(f => prettyBufFmt(pinned(strIntoPrettyBuf("<r>BuildArtifact ", enableAnsiColors)), f))) === null)
      return null;
    const x = enableAnsiColors
      ? writer.writeStr(`(\u001b[34m${BundlerFromFrom(this.outputKind)}\u001b[0m) {\n`)
      : writer.writeStr(`(${BundlerFromFrom(this.outputKind)}) {\n`);
    if (x === null) return null;
    {
      using indented = jscIndented(formatter);
      const indentedFormatter = indented.value;
      if (indentedFormatter.writeIndentAsFmt(writer) === null) return null;
      const x = enableAnsiColors
        ? writer.writeStr(`\u001b[0mpath\u001b[0m: \u001b[32m"${asUtf8(this.path)}"\u001b[0m`)
        : writer.writeStr(`path: "${asUtf8(this.path)}"`);
      if (x === null) return null;
      indentedFormatter.printCommaAsFmt(writer, enableAnsiColors)!;
      if (writer.writeStr("\n") === null) return null;
      if (indentedFormatter.writeIndentAsFmt(writer) === null) return null;
      const x2 = enableAnsiColors
        ? writer.writeStr(`\u001b[0mloader\u001b[0m: \u001b[32m"${LoaderFromFrom(this.loader)}"\u001b[0m`)
        : writer.writeStr(`loader: "${LoaderFromFrom(this.loader)}"`);
      if (x2 === null) return null;
      indentedFormatter.printCommaAsFmt(writer, enableAnsiColors)!;
      if (writer.writeStr("\n") === null) return null;
      if (indentedFormatter.writeIndentAsFmt(writer) === null) return null;
      const x3 = enableAnsiColors
        ? writer.writeStr(`\u001b[0mkind\u001b[0m: \u001b[32m"${BundlerFromFrom(this.outputKind)}"\u001b[0m`)
        : writer.writeStr(`kind: "${BundlerFromFrom(this.outputKind)}"`);
      if (x3 === null) return null;
      if (this.hash.value !== 0n) {
        indentedFormatter.printCommaAsFmt(writer, enableAnsiColors)!;
        if (writer.writeStr("\n") === null) return null;
        if (indentedFormatter.writeIndentAsFmt(writer) === null) return null;
        if (writer.writeStr(tinted(enableAnsiColors, c => `${c.r}hash${c.r}: ${c.green}"${displayed(this.hash)}"${c.r}`)) === null)
          return null;
      }
      indentedFormatter.printCommaAsFmt(writer, enableAnsiColors)!;
      if (writer.writeStr("\n") === null) return null;
      if (indentedFormatter.writeIndentAsFmt(writer) === null) return null;
      indentedFormatter.consoleFormatterResetLine();
      absent("bun_runtime::webcore::blob::write_format");
    }
    if (writer.writeStr("\n") === null) return null;
    if (formatter.writeIndentAsFmt(writer) === null) return null;
    if (writer.writeStr("}") === null) return null;
    formatter.consoleFormatterResetLine();
    return true;
  }
}

function viaOptionError<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownOptionError)) throw e;
    throw new ThrownJsError(throwOptionError(e.error));
  }
}

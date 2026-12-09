"use on demand";
import type { JSObject } from "../../../../bun/rust/script.ts";
import { Buf, orderOfBytes } from "../../../rust/buf.ts";
import { type Bytes, NOTHING } from "../../../rust/bytes.ts";
import { caught, failureOf } from "../../../rust/core.ts";
import { displayed, formatted } from "../../../rust/formatting.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { type Aim, type One, Ptr, aimed } from "../../../rust/pointers.ts";
import { absent } from "../../../rust/system.ts";
import { Vec, mappedList, pinned, roomy, vecOf } from "../../../rust/vec.ts";
import { bitOf, ch, int, letters } from "dough";
import { EString, Null, Undefined, newNumber } from "../../ast/e.ts";
import { type Data as AstExprData, DataKind, Expr } from "../../ast/expr.ts";
import { FLAGS_IS_INTERNAL, FLAGS_IS_UNUSED, type ImportRecord } from "../../ast/import-record.ts";
import {
  Data as AstData,
  Kind0,
  LOC_EMPTY,
  Log,
  MetadataKind,
  Msg,
  SOURCE_MAX_PARSEABLE_LEN,
  Source,
  importKindLabel,
  levelmapGet,
} from "../../ast/index.ts";
import { Loader, loaderIsJavaScriptLike, loaderStdinName } from "../../ast/loader.ts";
import type { NamedExport } from "../../ast/nodes.ts";
import { ReactCompilerMode, ReplaceableExportKind, ReplaceableExportMap, ServerComponentsMode } from "../../ast/runtime.ts";
import { targetmapGet } from "../../ast/target.ts";
import { babyVecIntoBumpSlice_U8 } from "../../bun-alloc/mimalloc-arena.ts";
import { ThrownJsError, handleOom2 } from "../../bun-core/global.ts";
import { isIdentifier } from "../../bun-core/string/identifier.ts";
import { CoreString, stringViewFromBytes, utf8BytesSlice } from "../../bun-core/string/index.ts";
import { FD_INVALID } from "../../bun-core/util.ts";
import { loaderFromJs } from "../../bundler-jsc/options-jsc.ts";
import { javaScriptScan } from "../../bundler/cache.ts";
import { ThrownBundlerErrorError, errorErrNameName } from "../../bundler/error.ts";
import { PACKAGES_OPTION_MAP, SOURCE_MAP_OPTION_MAP, packagesOptionToApi, sourceMapOptionToApi } from "../../bundler/options.ts";
import { ParseOptions, type ParseResult, Transpiler } from "../../bundler/transpiler.ts";
import {
  TranspilerExternalKind,
  TranspilerMinifyKind,
  type TranspilerOptions,
  TranspilerSourcemapKind,
} from "../../codegen/generated-bindgen-bun-runtime.ts";
import { StringArrayHashMap } from "../../collections/array-hash-map.ts";
import { sortSliceUnstableBy } from "../../collections/index-sort.ts";
import { dropStringOrBuffer, dropTransformTask } from "../../common/members.ts";
import { DotEnvBehavior } from "../../dotenv/env-loader.ts";
import { Options } from "../../js-parser/parse/parse-entry.ts";
import { Features, ScanPassResult } from "../../js-parser/parser.ts";
import { BufferWriter, Format, Writer } from "../../js-printer/index.ts";
import { MarkedArrayBuffer } from "../../jsc/array-buffer.ts";
import { type StringOrJsBytes, StringOrJsBytesKind, jsWrapperToJs } from "../../jsc/bindgen.ts";
import { createUtf8ForJs, stringIntoJs, stringToJs, toJsArray } from "../../jsc/bun-string-jsc.ts";
import { logToJs } from "../../jsc/index.ts";
import { type JsThread, jsGlobalObjectJsThreadOfCaller, newJsPtr } from "../../jsc/job.ts";
import { JSArrayIterator } from "../../jsc/jsarray-iterator.ts";
import {
  jsGlobalObjectThrow,
  jsGlobalObjectThrowError,
  jsGlobalObjectThrowInvalidArgumentType,
  jsGlobalObjectThrowInvalidArguments,
  jsGlobalObjectThrowOutOfMemory,
  jsGlobalObjectThrowValue,
} from "../../jsc/jsglobal-object.ts";
import { Strong as JspromiseStrong, jsPromiseRejectWithAsyncStack, jsPromiseSettle } from "../../jsc/jspromise.ts";
import { JSPropertyIteratorOptions } from "../../jsc/jsproperty-iterator.ts";
import { jsStringViewFmt, jsStringViewToUtf8 } from "../../jsc/jsstring.ts";
import { jsTypeIsArray, jsTypeIsObject, jsTypeIsStringLike } from "../../jsc/jstype.ts";
import {
  SerializedFlags,
  jsValueAsNumber,
  jsValueCreateEmptyArray,
  jsValueCreateObject2,
  jsValueGetIndex,
  jsValueGetLength,
  jsValueIsObject,
  jsValueIsString,
  jsValuePutIndex,
  jsValueToBoolean,
  jsValueToBunString,
} from "../../jsc/jsvalue.ts";
import { Strong as JscStrongStrong } from "../../jsc/strong.ts";
import { vmReportExtraMemory } from "../../jsc/vm.ts";
import { CowKind } from "../../model/alloc/borrow.ts";
import { alloc, allocSliceCopy2 } from "../../model/alloc/mimalloc-arena.ts";
import { EncodedSlice, cloneUtf8 } from "../../model/core/string.ts";
import { create } from "../../model/jsc/build-message.ts";
import { JobTransformTask } from "../../model/jsc/job.ts";
import { JSPropertyIterator } from "../../model/jsc/js-property-iterator.ts";
import { JSVALUE_ZERO, type JSValue } from "../../model/jsc/js-value.ts";
import { virtualMachineGet } from "../../model/jsc/virtual-machine.ts";
import { isRemoved } from "../../model/removable-features/state.ts";
import { ModuleType, targetToApi } from "../../options-types/bundle-enums.ts";
import { SourceMapMode, StringMap, TARGET_Browser, TransformOptions } from "../../options-types/schema.ts";
import { RefPtr, aliasableBoxFrom_JSTranspiler2, newJsCell, refCountInit } from "../../ptr/index.ts";
import { ThrownResolverErrorError } from "../../resolver/error.ts";
import { PackageJSON } from "../../resolver/package-json.ts";
import { JsonMode, TSConfigJSON } from "../../resolver/tsconfig-json.ts";
import { dropThreadIsolatedStringOrBuffer } from "./members.ts";
import { ErrorKind, type RuntimeErrorError, errorFromBundlerErrorError, errorName } from "../error.ts";
import {
  Encoding,
  type StringOrBuffer,
  StringOrBufferKind,
  stringOrBufferFromStringOrJsBytes,
  stringOrBufferOwned,
  stringOrBufferOwnedIsolated,
  stringOrBufferSlice,
  stringOrBufferThreadIsolatedString,
} from "../node/types.ts";
import { Feature } from "../../trim/removable-features/index.ts";

class ToRefCountOfJSTranspiler extends Ptr<u32> {
  constructor(private readonly it: JSTranspiler) {
    super();
  }

  get(): u32 {
    return this.it.refCount;
  }

  set(x: u32): void {
    this.it.refCount = x;
  }
}

/** `Transpiler`, declared in `Transpiler.bind.ts`. */
export class JSTranspiler {
  constructor(
    readonly transpiler: Transpiler,
    readonly config: Inline<Pinned<Config>>,
    /** Empty between calls: kept for its capacity. */
    readonly scanPassResult: Inline<Pinned<ScanPassResult>>,
    public bufferWriter: Pinned<BufferWriter> | null,
    public refCount: u32,
  ) {}

  static getRefCount(self: JSTranspiler | null): Aim<u32> | null {
    return new ToRefCountOfJSTranspiler(self!);
  }

  static getConstructor(configArg: Pinned<TranspilerOptions> | null): Pinned<RefPtr<JSTranspiler>> {
    // NOTE: a non-POD field cannot be left uninitialized in a live Box
    // (zeroed()/assume_init() on Transpiler is UB), so build `config` + `transpiler` on the
    // stack first, then move both into the Box. Nothing observes the
    // `Box<JSTranspiler>` address before construction completes. The
    // address-sensitive pointers are `transpiler.arena` (points into the
    // separately-boxed `arena`, whose address is move-stable) and
    // `transpiler.log` (initially points at the stack-local `config.log`;
    // it is re-pointed via `setLog` once the Box exists — see the NOTE
    // below), so no up-front allocation / `MaybeUninit` in-place init is
    // needed.
    const config = pinned(
      new Config(
        defaultTransformOptions().moved(),
        Loader.Jsx,
        /* macroMap */ StringArrayHashMap.default2(),
        /* tsconfig */ null,
        /* tsconfigBuf */ NOTHING,
        /* macrosBuf */ NOTHING,
        Log.init(),
        new Features(
          /* reactFastRefresh */ false,
          ReactCompilerMode.Disabled,
          /* reactCompilerParseTestPragmas */ false,
          /* hotModuleReloading */ false,
          ServerComponentsMode.None,
          /* isMacroRuntime */ false,
          /* topLevelAwait */ true,
          /* autoImportJsx */ false,
          /* allowRuntime */ true,
          /* inlining */ false,
          /* injectJestGlobals */ false,
          /* isTestEntryPoint */ false,
          /* vitestGlobals */ false,
          /* ownTestGlobals */ 0,
          /* noMacros */ false,
          /* commonjsNamedExports */ true,
          /* minifySyntax */ false,
          /* isLibrary */ false,
          /* minifyIdentifiers */ false,
          /* minifyKeepNames */ false,
          /* minifyWhitespace */ false,
          /* deadCodeElimination */ true,
          /* setBreakpointOnFirstLine */ false,
          /* trimUnusedImports */ false,
          /* autoPolyfillRequire */ false,
          /* replaceExports */ ReplaceableExportMap.default(),
          /* dontBundleTwice */ false,
          /* codeCoverage */ false,
          /* unwrapCommonjsPackages */ [],
          /* commonjsAtRuntime */ false,
          /* listsLoads */ false,
          /* defersRequires */ false,
          /* unwrapCommonjsToEsm */ false,
          /* emitDecoratorMetadata */ false,
          /* standardDecorators */ false,
          /* removeCjsModuleWrapper */ false,
          /* lowerUsing */ true,
          /* asciiOnly */ false,
          /* bundlerFeatureFlags */ null,
          /* defineHash */ null,
          /* replMode */ false,
          /* jsxOptimizationInline */ false,
        ),
        /* treeShaking */ false,
        /* trimUnusedImports */ null,
        /* deadCodeElimination */ true,
        /* minifyWhitespace */ false,
        /* minifyIdentifiers */ false,
        /* minifySyntax */ false,
        /* noMacros */ false,
        /* replMode */ false,
      ),
    );
    // errdefer { ... } — on any `?` below, stack `config`/`arena` drop and run Drop, which
    // covers config.log, config.tsconfig, arena. ref_count.clearWithoutDestructor is a
    // no-op when we never handed out refs. `bun.destroy(this)` → Box not yet created.
    config.fromJs(configArg);
    if ((config.log.warnings + config.log.errors) >>> 0 > 0)
      throw new ThrownJsError(jsGlobalObjectThrowValue(logToJs(config.log, "Failed to create transpiler")));
    const vm = virtualMachineGet();
    const t = caught(() => Transpiler.init(config.log, config.transform.clone(), vm.transpiler.env), ThrownBundlerErrorError);
    if (t instanceof ThrownBundlerErrorError) {
      const err = t.error;
      const log = config.log;
      if ((log.warnings + log.errors) >>> 0 > 0)
        throw new ThrownJsError(jsGlobalObjectThrowValue(logToJs(log, "Failed to create transpiler")));
      throw new ThrownJsError(jsGlobalObjectThrowError(err, "Failed to create the transpiler", errorErrNameName));
    }
    const transpiler2 = newJsCell<Transpiler>(t);
    const scanPassResult = pinned(ScanPassResult.init());
    const refCount = refCountInit();
    const this_ = new JSTranspiler(transpiler2, config.moved(), scanPassResult.moved(), /* bufferWriter */ null, refCount);
    // NOTE: `config` was built on the stack and moved into the Box, so
    // `transpiler.log` (a `*mut Log`) still points at the moved-from
    // stack slot. Re-point it at the heap-stable field now that the Box exists.
    const { config: config2, transpiler: transpiler3 } = this_;
    transpiler3.setLog(config2.log);
    // `setLog` doesn't update `options.log`, which `configureDefines` logs to.
    transpiler3.options.log = config2.log;
    transpiler3.options.noMacros = config2.noMacros;
    transpiler3.configureLinkerWithAutoJsx(false);
    transpiler3.options.env.behavior = DotEnvBehavior.disable;
    const result2 = failureOf(() => transpiler3.configureDefines(), ThrownBundlerErrorError);
    if (result2 instanceof ThrownBundlerErrorError) {
      const err = result2.error;
      const log = config2.log;
      if ((log.warnings + log.errors) >>> 0 > 0) throw new ThrownJsError(jsGlobalObjectThrowValue(logToJs(log, "Failed to load define")));
      throw new ThrownJsError(jsGlobalObjectThrowError(err, "Failed to load define", errorErrNameName));
    }
    if (config2.macroMap.inner.count() > 0) transpiler3.options.macroRemap.become(cloneMacroMap(config2.macroMap));
    // REPL mode disables DCE to preserve expressions like `42`
    transpiler3.options.deadCodeElimination = config2.deadCodeElimination && !config2.replMode;
    transpiler3.options.minifyWhitespace = config2.minifyWhitespace;
    // Keep defaults for these
    if (config2.minifySyntax) transpiler3.options.minifySyntax = true;
    if (config2.minifyIdentifiers) transpiler3.options.minifyIdentifiers = true;
    transpiler3.options.transformOnly = !transpiler3.options.allowRuntime;
    transpiler3.options.treeShaking = config2.treeShaking;
    transpiler3.options.trimUnusedImports = config2.trimUnusedImports;
    transpiler3.options.allowRuntime = config2.runtime.allowRuntime;
    transpiler3.options.autoImportJsx = config2.runtime.autoImportJsx;
    transpiler3.options.inlining = config2.runtime.inlining;
    transpiler3.options.hotModuleReloading = config2.runtime.hotModuleReloading;
    transpiler3.options.reactFastRefresh = false;
    transpiler3.options.replMode = config2.replMode;
    return RefPtr.from<JSTranspiler, typeof RefPtr, JSTranspiler>(this_, RefPtr, aliasableBoxFrom_JSTranspiler2, RefPtr.from2_2);
  }

  getParseResult(code: Bytes, loader: Loader | null, macroLastArgument: Bytes | null, log: Log): Pinned<ParseResult> | null {
    const config = this.config;
    const name = loaderStdinName(config.defaultLoader);
    // In REPL mode, wrap potential object literals in parentheses
    // If code starts with { and doesn't end with ; it might be an object literal
    // that would otherwise be parsed as a block statement
    //
    // Allocated in the
    // CALLER's arena so the bytes outlive `parse()` and the returned `ParseResult`
    // (whose AST may hold slices into the source). A stack-local `Vec` would drop at
    // the end of this fn and leave dangling references.
    let processedCode: Bytes;
    if (config.replMode && isLikelyObjectLiteral(code)) {
      const buf = pinned(new Buf(code.length + 2));
      buf.push(ch("("));
      buf.add(code);
      buf.push(ch(")"));
      processedCode = babyVecIntoBumpSlice_U8(buf);
    } else {
      processedCode = code;
    }
    const source = alloc<Pinned<Source>>(Source.initPathStringString(name, processedCode));
    const ts = config.tsconfig;
    const jsx = ts !== null ? pinned(ts.mergeJsx(this.transpiler.options.jsx.clone())) : pinned(this.transpiler.options.jsx.clone());
    const macroMap = cloneMacroMap(config.macroMap);
    const cloneReplaceableExport = pinned(config.runtime.replaceExports.entries.cloneReplaceableExport());
    const tsconfig = config.tsconfig;
    const tsconfig2 = config.tsconfig;
    const tsconfig3 = config.tsconfig;
    const x = tsconfig3 !== null ? tsconfig3.useDefineForClassFields : null;
    const parseOptions = pinned(
      new ParseOptions(
        /* dirnameFd */ FD_INVALID,
        /* fileDescriptor */ null,
        /* openedFile */ null,
        source.path.copy(),
        loader ?? config.defaultLoader,
        jsx.moved(),
        /* macroRemappings */ macroMap.moved(),
        macroLastArgument,
        source,
        /* dataUrlBody */ null,
        /* replaceExports */ cloneReplaceableExport.moved(),
        /* injectJestGlobals */ false,
        /* isTestEntryPoint */ false,
        /* setBreakpointOnFirstLine */ false,
        tsconfig2 !== null && tsconfig2.emitDecoratorMetadata,
        tsconfig !== null && tsconfig.experimentalDecorators,
        /* useDefineForClassFields */ x ?? true,
        /* removeCjsModuleWrapper */ false,
        /* dontBundleTwice */ false,
        /* allowCommonjs */ false,
        ModuleType.Unknown,
        /* runtimeTranspilerCache */ null,
        /* keepJsonAndTomlAsOneStatement */ false,
        /* allowBytecodeCache */ false,
      ),
    );
    const transpiler = this.transpiler;
    const oldLog = transpiler.log;
    transpiler.setLog(log);
    const result = transpiler.parse(parseOptions, null);
    this.transpiler.setLog(oldLog);
    if ((log.warnings + log.errors) >>> 0 > 0) throw new ThrownJsError(jsGlobalObjectThrowValue(logToJs(log, "Parse error")));
    return result;
  }

  scan(codeArg: StringOrJsBytes, loaderArg: JSValue): JSValue {
    const codeHolder = codeFromJs(codeArg);
    try {
      const code = stringOrBufferSlice(codeHolder);
      const loader = loaderFromJs(loaderArg);
      const log = Log.init();
      const parseResult = this.getParseResult(code, loader, null, log);
      if (parseResult === null) throw new ThrownJsError(jsGlobalObjectThrow("Failed to parse"));
      const exportsLabel = EncodedSlice.latin1(letters("exports"));
      const importsLabel = EncodedSlice.latin1(letters("imports"));
      const namedImportsValue = namedImportsToJs(parseResult.ast.importRecords.all(), this.config.trimUnusedImports ?? false);
      const namedExportsValue = namedExportsToJs(parseResult.ast.namedExports);
      return jsValueCreateObject2(importsLabel, exportsLabel, namedImportsValue, namedExportsValue);
    } finally {
      dropStringOrBuffer(codeHolder);
    }
  }

  transform(thisValue: unknown, codeArg: StringOrJsBytes, loaderArg: JSValue): JSValue {
    const jsThread = jsGlobalObjectJsThreadOfCaller();
    let code: StringOrBuffer;
    if (codeArg.kind === StringOrJsBytesKind.Bytes) {
      const buffer = codeArg.value;
      const bytes = pinned(Buf.of(MarkedArrayBuffer.fromArrayBuffer(buffer.toJs()).slice()));
      vmReportExtraMemory(bytes.length);
      code = stringOrBufferOwnedIsolated(bytes);
    } else {
      const text = codeArg.value;
      code = stringOrBufferThreadIsolatedString(text);
    }
    let codeLives = true;
    try {
      const loader = loaderFromJs(loaderArg);
      const js = jsWrapperToJs(thisValue);
      codeLives = false;
      return TransformTask.schedule(this, js, code, jsThread, loader ?? this.config.defaultLoader);
    } finally {
      if (codeLives) dropThreadIsolatedStringOrBuffer(code);
    }
  }

  transformSync(codeArg: StringOrJsBytes, loaderOrContext: JSValue, context: JSValue): JSValue {
    const codeHolder = codeFromJs(codeArg);
    try {
      const code = stringOrBufferSlice(codeHolder);
      let jsCtxValue = JSVALUE_ZERO;
      let loader: Loader | null;
      if (loaderOrContext.isNumber() || jsValueIsString(loaderOrContext)) {
        loader = loaderFromJs(loaderOrContext);
      } else {
        if (jsValueIsObject(loaderOrContext)) jsCtxValue = loaderOrContext;
        loader = null;
      }
      if (!context.isUndefined()) {
        if (jsValueIsObject(context)) jsCtxValue = context;
        else throw new ThrownJsError(jsGlobalObjectThrowInvalidArgumentType("transformSync", "context", "object or loader"));
      }
      let macroContext: Bytes | null;
      if (jsCtxValue.isEmpty()) {
        macroContext = null;
      } else {
        if (isRemoved(Feature.StructuredClone)) absent("bun_runtime::removed_feature::throw_for_removed_feature");
        macroContext = cloneForMacros(jsCtxValue);
      }
      const log = Log.init();
      log.level = this.config.log.level;
      const lastArgument = macroContext;
      const parseResult = this.getParseResult(code, loader, lastArgument, log);
      if (parseResult === null) throw new ThrownJsError(jsGlobalObjectThrow("Failed to parse code"));
      const old = this.bufferWriter;
      this.bufferWriter = null as Pinned<BufferWriter> | null;
      let bufferWriter2: Pinned<BufferWriter>;
      if (old !== null) {
        bufferWriter2 = old;
      } else {
        const writer = pinned(BufferWriter.init());
        writer.buffer.growIfNeeded(code.length);
        handleOom2(true);
        bufferWriter2 = writer;
      }
      let bufferWriter = bufferWriter2;
      bufferWriter.reset();
      const printer = pinned(Writer.init(bufferWriter));
      // Same per-call `arena` that `parse()` used.
      const result = caught(() => this.transpiler.print(parseResult, printer, Format.EsmAscii), ThrownBundlerErrorError);
      if (result instanceof ThrownBundlerErrorError) {
        const err = result.error;
        this.bufferWriter = printer.ctx;
        throw new ThrownJsError(jsGlobalObjectThrowError(err, "Failed to print code", errorErrNameName));
      }
      // TODO: benchmark if pooling this way is faster or moving is faster
      bufferWriter = printer.ctx;
      let result2: JSValue | ThrownJsError;
      try {
        result2 = createUtf8ForJs(bufferWriter.written());
      } catch (e) {
        if (!(e instanceof ThrownJsError)) throw e;
        result2 = e;
      }
      this.bufferWriter = bufferWriter;
      if (result2 instanceof ThrownJsError) throw result2;
      return result2;
    } finally {
      dropStringOrBuffer(codeHolder);
    }
  }

  scanImports(codeArg: StringOrJsBytes, loaderArg: JSValue): JSValue {
    const codeHolder = codeFromJs(codeArg);
    try {
      const code = stringOrBufferSlice(codeHolder);
      let loader = this.config.defaultLoader;
      const l = loaderFromJs(loaderArg);
      if (l !== null) loader = l;
      if (!loaderIsJavaScriptLike(loader))
        throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("Only JavaScript-like files support this fast path"));
      const log = Log.init();
      const source = pinned(Source.initPathStringString(loaderStdinName(loader), code));
      const options = this.transpiler.options;
      const ts = this.config.tsconfig;
      const jsx = ts !== null ? pinned(ts.mergeJsx(options.jsx.clone())) : pinned(options.jsx.clone());
      const opts = pinned(Options.init(jsx, loader));
      opts.macroRemap = options.macroRemap;
      // NOTE: spec calls `transpiler.resolver.caches.js.scan`. The
      // resolver-side `cache::JavaScript` is a fieldless shell with
      // no `scan` body; the real `scan` lives on `JavaScript`.
      // Both are stateless unit structs, so calling the bundler-crate one
      // directly is equivalent.
      const scanPassResult = pinned(this.scanPassResult.moved());
      this.scanPassResult.become(ScanPassResult.init());
      const scanResult = failureOf(() => javaScriptScan(scanPassResult, opts, options.define, log, source), ThrownBundlerErrorError);
      let result: JSValue | ThrownJsError;
      try {
        if (scanResult instanceof ThrownBundlerErrorError) {
          const err = scanResult.error;
          if ((log.warnings + log.errors) >>> 0 > 0)
            throw new ThrownJsError(jsGlobalObjectThrowValue(logToJs(log, "Failed to scan imports")));
          throw new ThrownJsError(jsGlobalObjectThrowError(err, "Failed to scan imports", errorErrNameName));
        }
        if ((log.warnings + log.errors) >>> 0 > 0)
          throw new ThrownJsError(jsGlobalObjectThrowValue(logToJs(log, "Failed to scan imports")));
        result = namedImportsToJs(scanPassResult.importRecords.all(), this.config.trimUnusedImports ?? false);
      } catch (e) {
        if (!(e instanceof ThrownJsError)) throw e;
        result = e;
      }
      this.scanPassResult.become(scanPassResult.recycle());
      if (result instanceof ThrownJsError) throw result;
      return result;
    } finally {
      dropStringOrBuffer(codeHolder);
    }
  }
}

function defaultTransformOptions(): Pinned<TransformOptions> {
  return new TransformOptions(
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
    TARGET_Browser,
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
    /* serveEnvBehavior */ DotEnvBehavior._none,
    /* serveEnvPrefix */ null,
    /* serveSplitting */ false,
    /* servePublicPath */ null,
    /* serveHmr */ null,
    /* serveDefine */ null,
    /* serveSourcemap */ null,
    /* allowAddons */ null,
    /* allowFfiCc */ null,
    /* bunfigPath */ NOTHING,
  );
}

class Config implements Value {
  constructor(
    readonly transform: Inline<Pinned<TransformOptions>>,
    public defaultLoader: Loader,
    readonly macroMap: Inline<Pinned<StringArrayHashMap<Pinned<StringArrayHashMap<Bytes>>>>>,
    public tsconfig: Pinned<TSConfigJSON> | null,
    public tsconfigBuf: Bytes,
    public macrosBuf: Bytes,
    public log: Log,
    readonly runtime: Inline<Pinned<Features>>,
    public treeShaking: boolean,
    public trimUnusedImports: boolean | null,
    public deadCodeElimination: boolean,
    public minifyWhitespace: boolean,
    public minifyIdentifiers: boolean,
    public minifySyntax: boolean,
    public noMacros: boolean,
    public replMode: boolean,
  ) {}

  moved(): Config {
    return new Config(
      this.transform.moved(),
      this.defaultLoader,
      this.macroMap.moved(),
      this.tsconfig,
      this.tsconfigBuf,
      this.macrosBuf,
      this.log.moved(),
      this.runtime.moved(),
      this.treeShaking,
      this.trimUnusedImports,
      this.deadCodeElimination,
      this.minifyWhitespace,
      this.minifyIdentifiers,
      this.minifySyntax,
      this.noMacros,
      this.replMode,
    );
  }

  fromJs(this: Pinned<Config>, object: Pinned<TranspilerOptions> | null): void {
    if (object === null) return;
    const define = object.define;
    if (define !== null) {
      if (!define.isUndefinedOrNull()) {
        const defineObj = define.getObject();
        if (defineObj === null) throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("define must be an object"));
        const defineIter = pinned(JSPropertyIterator.init(defineObj, PROP_ITER_OPTS));
        // `defer defineIter.deinit()` → Drop
        // `defineIter.i` is the property position, not a dense index of yielded
        // entries. With `skip_empty_name = true` (or a skipped property getter),
        // writing at `defineIter.i` would leave earlier slots uninitialized.
        // Use Vecs so the stored slice is always exactly what was appended.
        const names = pinned(new Vec<Bytes>());
        const values = pinned(new Vec<Bytes>());
        names.reserve(defineIter.len);
        values.reserve(defineIter.len);
        for (let item = defineIter.next(); item !== null; item = defineIter.next()) {
          const [prop, propertyValue] = item;
          const valueType = propertyValue.jsType();
          if (!jsTypeIsStringLike(valueType)) {
            throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments(`define "${displayed(prop)}" must be a JSON string`));
          }
          const buffer = pinned(prop.toOwnedSlice());
          names.push(buffer.bytes());
          const val = propertyValue.toJsStringView();
          let bytes: Bytes;
          if (val.view.isEmpty()) {
            bytes = letters('""');
          } else {
            const buffer = pinned(val.view.toOwnedSlice());
            bytes = buffer.bytes();
          }
          values.push(bytes);
        }
        this.transform.define = new StringMap(names.moved(), values.moved());
      }
    }
    const external = object.external;
    if (external !== null) {
      const transpilerExternal = external;
      if (transpilerExternal.kind === TranspilerExternalKind.Name) {
        const str = transpilerExternal.value;
        if (!str.isEmpty()) {
          const buffer = pinned(str.toOwnedSlice());
          this.transform.external.become(vecOf([buffer.bytes()]));
        }
      } else {
        const names = transpilerExternal.value;
        const externals = pinned(roomy<Bytes>(names.length));
        for (const str of names.all()) {
          if (str.isEmpty()) continue;
          const buffer = pinned(str.toOwnedSlice());
          externals.push(buffer.bytes());
        }
        this.transform.external.become(externals);
      }
    }
    const resolved = loaderFromJs(object.loader);
    if (resolved !== null) {
      if (!loaderIsJavaScriptLike(resolved))
        throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("only JavaScript-like loaders supported for now"));
      this.defaultLoader = resolved;
    }
    const target = object.target;
    if (target !== null) {
      const resolved = targetmapGet(target);
      if (resolved !== null) this.transform.target = targetToApi(resolved);
    }
    const tsconfig = object.tsconfig;
    if (!tsconfig.isUndefinedOrNull()) {
      const kind = tsconfig.jsType();
      if (jsTypeIsArray(kind)) throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("tsconfig must be a string or object"));
      // Use jsonStringifyFast for SIMD-optimized serialization
      const out = !jsTypeIsStringLike(kind) ? tsconfig.jsonStringifyFast() : jsValueToBunString(tsconfig);
      if (!out.isEmpty()) {
        const buffer = pinned(out.toOwnedSlice());
        this.tsconfigBuf = buffer.bytes();
        // TODO: JSC -> Ast conversion
        let parsed: Pinned<TSConfigJSON> | null | ThrownResolverErrorError;
        try {
          const t = virtualMachineGet().transpiler;
          parsed = TSConfigJSON.parse(this.log, Source.initPathString(letters("tsconfig.json"), this.tsconfigBuf), t.resolver.caches.json);
        } catch (e) {
          if (!(e instanceof ThrownResolverErrorError)) throw e;
          parsed = e;
        }
        if (!(parsed instanceof ThrownResolverErrorError) && parsed !== null) this.tsconfig = parsed;
      }
    }
    this.runtime.allowRuntime = false;
    const macros = object.macro;
    if (macros !== null) {
      if (!macros.isUndefinedOrNull()) {
        if (macros.isBoolean()) {
          this.noMacros = !macros.asBoolean();
        } else {
          const kind = macros.jsType();
          const isObject2 = jsTypeIsObject(kind);
          if (!(jsTypeIsStringLike(kind) || isObject2))
            throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("macro must be an object"));
          // TODO: write a converter between JSC types and Bun AST types
          // Use jsonStringifyFast for SIMD-optimized serialization
          const out = isObject2 ? macros.jsonStringifyFast() : jsValueToBunString(macros);
          if (!out.isEmpty()) {
            const buffer = pinned(out.toOwnedSlice());
            this.macrosBuf = buffer.bytes();
            const source = pinned(Source.initPathString(letters("macros.json"), this.macrosBuf));
            let parsed: Expr | null | ThrownResolverErrorError;
            try {
              const t = virtualMachineGet().transpiler;
              parsed = t.resolver.caches.json.parseJson(this.log, source, JsonMode.Json);
            } catch (e) {
              if (!(e instanceof ThrownResolverErrorError)) throw e;
              parsed = e;
            }
            if (!(parsed instanceof ThrownResolverErrorError) && parsed !== null) {
              this.macroMap.become(PackageJSON.parseMacrosJson(parsed, this.log, source));
            }
          }
        }
      }
    }
    const flag = object.autoImportJsx;
    if (flag !== null) this.runtime.autoImportJsx = flag;
    const objectFlag = object.allowBunRuntime;
    if (objectFlag !== null) this.runtime.allowRuntime = objectFlag;
    const flag2 = object.inlining;
    if (flag2 !== null) this.runtime.inlining = flag2;
    const flag3 = object.minifyWhitespace;
    if (flag3 !== null) this.minifyWhitespace = flag3;
    const flag4 = object.deadCodeElimination;
    if (flag4 !== null) this.deadCodeElimination = flag4;
    const flag5 = object.replMode;
    if (flag5 !== null) this.replMode = flag5;
    const minify = object.minify;
    if (minify !== null) {
      const transpilerMinify = minify;
      if (transpilerMinify.kind === TranspilerMinifyKind.All) {
        this.minifyWhitespace = transpilerMinify.value;
        this.minifySyntax = this.minifyWhitespace;
        this.minifyIdentifiers = this.minifySyntax;
      } else {
        const minify = transpilerMinify.value;
        const whitespace = minify.whitespace;
        if (whitespace !== null) this.minifyWhitespace = whitespace;
        const syntax = minify.syntax;
        if (syntax !== null) this.minifySyntax = syntax;
        const minifySyntax = minify.identifiers;
        if (minifySyntax !== null) this.minifyIdentifiers = minifySyntax;
      }
    }
    const flag6 = object.sourcemap;
    if (flag6 !== null) {
      const transpilerSourcemap = flag6;
      if (transpilerSourcemap.kind === TranspilerSourcemapKind.Enabled) {
        const flag = transpilerSourcemap.value;
        if (flag) this.transform.sourceMap = SourceMapMode.Inline as SourceMapMode | null;
        else this.transform.sourceMap = SourceMapMode.None as SourceMapMode | null;
      } else {
        const flag = transpilerSourcemap.value;
        const source = SOURCE_MAP_OPTION_MAP.get(flag);
        if (source !== null) {
          this.transform.sourceMap = sourceMapOptionToApi(source);
        } else {
          throw new ThrownJsError(
            jsGlobalObjectThrowInvalidArguments('sourcemap must be one of "inline", "linked", "external", or "none"'),
          );
        }
      }
    }
    const packages = object.packages;
    if (packages !== null) {
      const packages2 = PACKAGES_OPTION_MAP.get(packages);
      if (packages2 === null)
        throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments('packages must be one of "bundle" or "external"'));
      this.transform.packages = packagesOptionToApi(packages2);
    }
    let treeShaking = object.treeShaking;
    const { trimUnusedImports, exports } = object;
    if (exports !== null) {
      const replacements = pinned(ReplaceableExportMap.default());
      // errdefer replacements.clearAndFree(allocator) → Drop on error path
      const eliminate = exports.eliminate;
      if (eliminate !== null) {
        if (!jsTypeIsArray(eliminate.jsType()))
          throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("exports.eliminate must be an array"));
        let totalNameBufLen: u32 = 0;
        let stringCount: u32 = 0;
        const lengthIter = JSArrayIterator.init(eliminate);
        for (let value = lengthIter.next(); value !== null; value = lengthIter.next()) {
          if (jsValueIsString(value)) {
            // @truncate
            const length = int(jsValueGetLength(value) & 0xffffffffn);
            stringCount = (stringCount + bitOf(length > 0)) >>> 0;
            totalNameBufLen = (totalNameBufLen + length) >>> 0;
          }
        }
        if (totalNameBufLen > 0) {
          const buf = pinned(new Buf(totalNameBufLen));
          // errdefer buf.deinit(allocator) → Drop
          replacements.entries.inner.ensureUnusedCapacity(stringCount);
          handleOom2(true);
          const lengthIter = JSArrayIterator.init(eliminate);
          for (let value = lengthIter.next(); value !== null; value = lengthIter.next()) {
            if (!jsValueIsString(value)) continue;
            const str = value.toJsStringView();
            if (str.view.isEmpty()) continue;
            const start = buf.length;
            buf.addText(formatted(f => jsStringViewFmt(str, f)));
            const nameLen = buf.length - start;
            // `replacements.putAssumeCapacity` boxes the key on insert
            // (`Box.from(key)`), so the map owns its bytes and `buf`
            // can drop normally at end of scope.
            const nameSlice = buf.room.subarray(start, start + nameLen);
            if (nameLen > 0) replacements.entries.putAssumeCapacity(nameSlice, { kind: ReplaceableExportKind.Delete });
          }
        }
      }
      const replace = exports.replace;
      if (replace !== null) {
        const replaceObj = replace.getObject();
        if (replaceObj === null) throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("replace must be an object"));
        const iter = pinned(JSPropertyIterator.init(replaceObj, PROP_ITER_OPTS));
        if (iter.len > 0) {
          replacements.entries.inner.ensureUnusedCapacity(iter.len);
          handleOom2(true);
          // Exception cleanup is covered by RAII: a pending exception
          // always surfaces as `Err(JsError.Thrown)` through `?`, and
          // `replacements` is a local (moved into
          // `this.runtime.replaceExports` only on success), so the
          // early return drops it — freeing the `Box<[u8]>` keys and
          // clearing the map.
          for (let item = iter.next(); item !== null; item = iter.next()) {
            const [key_, jsValue] = item;
            if (jsValue.isEmpty()) continue;
            const key = pinned(key_.toOwnedSlice());
            if (!isIdentifier(key.bytes())) {
              // allocator.free(key) → drop(key)
              throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments(`"${asUtf8(key.bytes())}" is not a valid ECMAScript identifier`));
            }
            // NOTE: `StringArrayHashMap.getOrPut` is gated on
            // `V: Default` upstream and `ReplaceableExport` has no Default. Compute
            // the value first, then `put` (which upserts without needing a default
            // slot).
            const expr = exportReplacementValue(jsValue);
            if (expr !== null) {
              replacements.entries.put(key.bytes(), { kind: ReplaceableExportKind.Replace, value: expr });
              continue;
            }
            if (jsValueIsObject(jsValue) && jsValueGetLength(jsValue) === 2n) {
              const replacementValue = jsValueGetIndex(jsValue, 1);
              const toReplace = exportReplacementValue(replacementValue);
              if (toReplace !== null) {
                const replacementKey = jsValueGetIndex(jsValue, 0);
                const slice = jsValueToBunString(replacementKey);
                const replacementName = pinned(slice.toOwnedSlice());
                if (!isIdentifier(replacementName.bytes())) {
                  throw new ThrownJsError(
                    jsGlobalObjectThrowInvalidArguments(`"${asUtf8(replacementName.bytes())}" is not a valid ECMAScript identifier`),
                  );
                }
                replacements.entries.put(key.bytes(), {
                  kind: ReplaceableExportKind.Inject,
                  name: replacementName.bytes(),
                  value: toReplace,
                });
                continue;
              }
            }
            throw new ThrownJsError(
              jsGlobalObjectThrowInvalidArguments("exports.replace values can only be string, null, undefined, number or boolean"),
            );
          }
        }
      }
      treeShaking = treeShaking ?? replacements.count() > 0;
      this.runtime.replaceExports.become(replacements);
    }
    const logLevel = object.logLevel;
    if (logLevel !== null) {
      const level = levelmapGet(logLevel);
      if (level !== null) {
        this.log.level = level;
      } else {
        throw new ThrownJsError(
          jsGlobalObjectThrowInvalidArguments('logLevel must be one of "verbose", "debug", "info", "warn", or "error"'),
        );
      }
    }
    this.treeShaking = treeShaking ?? false;
    this.trimUnusedImports = trimUnusedImports ?? this.treeShaking;
  }
}

/**
 * Reads the `code` argument. Copies a buffer because the loader's `toString()` and the getters of the context run JS that can
 * write to, shrink or detach it. Skips the copy when the parser will reject the buffer for its length anyway.
 */
function codeFromJs(value: StringOrJsBytes): StringOrBuffer {
  const parsed = stringOrBufferFromStringOrJsBytes(value, Encoding.Utf8);
  let parsedLives = true;
  try {
    if (parsed.kind !== StringOrBufferKind.Buffer) {
      parsedLives = false;
      return parsed;
    }
    const buffer = parsed.value;
    if (!buffer.buffer.canChangeUnderBorrow() && buffer.buffer.byteLen > SOURCE_MAX_PARSEABLE_LEN) {
      parsedLives = false;
      return parsed;
    }
    const copy_ = buffer.buffer.tryCopyBytes();
    if (copy_ !== null) return stringOrBufferOwned(copy_);
    throw new ThrownJsError(jsGlobalObjectThrowOutOfMemory());
  } finally {
    if (parsedLives) dropStringOrBuffer(parsed);
  }
}

/**
 * Deep-clone a `MacroMap`. The keys are `Box<[u8]>`, so an owned copy
 * is needed wherever the map is assigned by value.
 */
function cloneMacroMap(
  src: Pinned<StringArrayHashMap<Pinned<StringArrayHashMap<Bytes>>>>,
): Pinned<StringArrayHashMap<Pinned<StringArrayHashMap<Bytes>>>> {
  const out = pinned(StringArrayHashMap.default2<Pinned<StringArrayHashMap<Bytes>>>());
  out.inner.ensureUnusedCapacity(src.inner.count());
  handleOom2(true);
  const all = src.inner.getKeys();
  const values = src.inner.getValues<
    Pinned<StringArrayHashMap<Bytes>>,
    Vec<Pinned<StringArrayHashMap<Bytes>>>,
    Pinned<StringArrayHashMap<Bytes>>
  >();
  const count = Math.min(all.length, values.length);
  for (let i = 0; i < count; i++) {
    const k = all[i];
    const v = values[i];
    // inner map: `StringArrayHashMap<&'static [u8]>` — `&[u8]: Clone` ⇒ inherent `clone()` works.
    const inner = pinned(v.clone_3());
    out.putAssumeCapacity(k, inner);
  }
  return out;
}

const PROP_ITER_OPTS: JSPropertyIteratorOptions = new JSPropertyIteratorOptions(
  /* skipEmptyName */ true,
  /* includeValue */ true,
  /* ownPropertiesOnly */ true,
  /* onlyNonIndexProperties */ false,
);

/**
 * `transpiler.transform()` off the JS thread. The parse/print state points
 * into the owning `JSTranspiler`'s config (its `Transpiler` is bit-copied),
 * which the job's Js side keeps alive and the pool borrow keeps valid.
 */
export class TransformTask implements Value {
  constructor(
    readonly inputCode: StringOrBuffer,
    public outputCode: CoreString,
    readonly transpiler: Transpiler,
    public log: Log,
    public err: RuntimeErrorError | null,
    readonly macroMap: Inline<Pinned<StringArrayHashMap<Pinned<StringArrayHashMap<Bytes>>>>>,
    readonly tsconfig: Pinned<TSConfigJSON> | null,
    readonly loader: Loader,
    readonly replaceExports: Inline<Pinned<ReplaceableExportMap>>,
  ) {}

  moved(): TransformTask {
    return new TransformTask(
      this.inputCode,
      this.outputCode.moved(),
      this.transpiler.moved(),
      this.log.moved(),
      this.err,
      this.macroMap.moved(),
      this.tsconfig,
      this.loader,
      this.replaceExports.moved(),
    );
  }

  static jobContextThen(this_: Pinned<TransformTask>, js: TransformJs, cx: JsThread): void {
    "use inline";
    try {
      this_.withThen(js.promise.swap());
      return;
    } finally {
      dropTransformTask(this_);
    }
  }

  /** Schedule the transform on the work pool; returns its promise. */
  static schedule(transpiler: JSTranspiler, transpilerJs: JSValue, inputCode: StringOrBuffer, cx: JsThread, loader: Loader): JSValue {
    let inputCodeLives = true;
    try {
      const config = transpiler.config;
      const log = Log.init();
      log.level = config.log.level;
      const transpilerCopy = transpiler.transpiler.copy();
      inputCodeLives = false;
      const macroMap = cloneMacroMap(config.macroMap);
      const tsconfig2 = config.tsconfig;
      const outputCode = CoreString.EMPTY();
      const tsconfig = tsconfig2 !== null ? newJsPtr<Pinned<TSConfigJSON>>(tsconfig2) : null;
      const replaceExports = pinned(new ReplaceableExportMap(config.runtime.replaceExports.entries.cloneReplaceableExport()));
      const task = pinned(
        new TransformTask(
          inputCode,
          outputCode,
          transpilerCopy,
          log,
          /* err */ null,
          macroMap.moved(),
          tsconfig,
          loader,
          replaceExports.moved(),
        ),
      );
      let taskLives = true;
      try {
        const promise = JspromiseStrong.init();
        const value = promise.value();
        taskLives = false;
        JscStrongStrong.create(transpilerJs);
        JobTransformTask.scheduleAhead(cx, task, new TransformJs(promise));
        return value;
      } finally {
        if (taskLives) dropTransformTask(task);
      }
    } finally {
      if (inputCodeLives) dropThreadIsolatedStringOrBuffer(inputCode);
    }
  }

  run(this: Pinned<TransformTask>): void {
    const name = loaderStdinName(this.loader);
    const jsPtr = this.tsconfig;
    const tsconfig = jsPtr !== null ? jsPtr : null;
    const transpiler = this.transpiler;
    const source = alloc<Pinned<Source>>(Source.initPathStringString(name, stringOrBufferSlice(this.inputCode)));
    transpiler.setLog(this.log);
    // self.log.msgs.allocator = bun.default_allocator → no-op
    const jsx = tsconfig !== null ? pinned(tsconfig.mergeJsx(transpiler.options.jsx.clone())) : pinned(transpiler.options.jsx.clone());
    const macroMap = cloneMacroMap(this.macroMap);
    const cloneReplaceableExport = pinned(this.replaceExports.entries.cloneReplaceableExport());
    const x = tsconfig !== null ? tsconfig.useDefineForClassFields : null;
    const parseOptions = pinned(
      new ParseOptions(
        /* dirnameFd */ FD_INVALID,
        /* fileDescriptor */ null,
        /* openedFile */ null,
        source.path.copy(),
        this.loader,
        jsx.moved(),
        /* macroRemappings */ macroMap.moved(),
        /* macroLastArgument */ null,
        source,
        /* dataUrlBody */ null,
        /* replaceExports */ cloneReplaceableExport.moved(),
        /* injectJestGlobals */ false,
        /* isTestEntryPoint */ false,
        /* setBreakpointOnFirstLine */ false,
        tsconfig !== null && tsconfig.emitDecoratorMetadata,
        tsconfig !== null && tsconfig.experimentalDecorators,
        /* useDefineForClassFields */ x ?? true,
        /* removeCjsModuleWrapper */ false,
        /* dontBundleTwice */ false,
        /* allowCommonjs */ false,
        ModuleType.Unknown,
        /* runtimeTranspilerCache */ null,
        /* keepJsonAndTomlAsOneStatement */ false,
        /* allowBytecodeCache */ false,
      ),
    );
    const parseResult = transpiler.parse(parseOptions, null);
    if (parseResult === null) {
      this.err = { kind: ErrorKind.ParseError } as RuntimeErrorError | null;
      return;
    }
    if (parseResult.empty) {
      this.outputCode.become(CoreString.EMPTY());
      return;
    }
    let bufferWriter: Pinned<BufferWriter> = BufferWriter.init();
    bufferWriter.buffer.list.reserve(Math.max(0x200 - bufferWriter.buffer.list.length, 0));
    bufferWriter.reset();
    const printer = pinned(Writer.init(bufferWriter));
    // Same per-call `arena` that `parse()` used.
    const n = caught(() => transpiler.print(parseResult, printer, Format.EsmAscii), ThrownBundlerErrorError);
    if (n instanceof ThrownBundlerErrorError) {
      const err = n.error;
      this.err = errorFromBundlerErrorError(err);
      return;
    }
    const printed: usize = n;
    if (printed > 0) {
      bufferWriter = printer.ctx;
      // `written()` reslices via `writtenLen`; copy out the printed
      // bytes, then the local writer is dropped.
      this.outputCode.become(cloneUtf8(bufferWriter.written()));
      return;
    }
    this.outputCode.become(CoreString.EMPTY());
  }

  withThen(this: Pinned<TransformTask>, promise: JSObject): void {
    // The job drops this `TransformTask` (running its `Drop`: transpiler
    // deref etc.) right after `then` returns.
    if (this.log.hasAny() || this.err !== null) {
      const err = this.err;
      let errorValue: JSValue | ThrownJsError;
      if (err !== null && !this.log.hasAny()) {
        const result = caught(
          () =>
            create(
              new Msg(
                Kind0.Err,
                new AstData({ kind: CowKind.Owned, value: Buf.ofText(errorName(err)) }, null),
                { kind: MetadataKind.Build },
                /* notes */ [],
                /* redactSensitiveInformation */ false,
              ),
            ),
          ThrownJsError,
        );
        errorValue = result;
      } else {
        errorValue = caught((): JSValue => logToJs(this.log, "Transform failed"), ThrownJsError);
      }
      jsPromiseRejectWithAsyncStack(promise, errorValue);
      return;
    }
    this.finish(promise);
  }

  finish(this: Pinned<TransformTask>, promise: JSObject): void {
    let result: JSValue | ThrownJsError;
    try {
      const old = this.outputCode.moved();
      this.outputCode.become(CoreString.default());
      result = stringIntoJs(old);
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      result = e;
    }
    jsPromiseSettle(promise, result);
  }
}

export class TransformJs implements Value {
  constructor(readonly promise: Pinned<JspromiseStrong>) {}
}

function exportReplacementValue(value: JSValue): Expr | null {
  if (value.isBoolean()) {
    const data: AstExprData = { kind: DataKind.EBoolean, value: jsValueToBoolean(value) };
    return new Expr(LOC_EMPTY, data);
  }
  if (value.isNumber()) {
    const data: AstExprData = { kind: DataKind.ENumber, value: newNumber(jsValueAsNumber(value)) };
    return new Expr(LOC_EMPTY, data);
  }
  if (value.isNull()) return new Expr(LOC_EMPTY, { kind: DataKind.ENull, value: new Null() });
  if (value.isUndefined()) return new Expr(LOC_EMPTY, { kind: DataKind.EUndefined, value: new Undefined() });
  if (jsValueIsString(value)) {
    const str = value.toJsStringView();
    const utf82 = jsStringViewToUtf8(str);
    // Bump-allocate so the bytes
    // live as long as the JSTranspiler arena that owns the resulting Expr;
    // `E.EString.init` erases the borrow to `'static` per the AST
    // crate's `Str` convention (see ast/E.rs).
    const data = allocSliceCopy2(utf8BytesSlice(utf82));
    // The result outlives every parse, so don't allocate it in the thread-local store.
    return Expr.allocate(pinned(EString.init(data)), LOC_EMPTY);
  }
  return null;
}

function cloneForMacros(value: JSValue): Bytes {
  "use noinline";
  // All of the value is in the bytes, Blobs included.
  const flags = new SerializedFlags(false, true);
  return value.serialize(flags);
}

function namedExportsToJs(namedExports: Pinned<StringArrayHashMap<NamedExport>>): JSValue {
  if (namedExports.inner.count() === 0) return jsValueCreateEmptyArray(0);
  // NOTE: `StringArrayHashMap` has no in-place sort, so collect the keys, sort them
  // lexicographically, then emit `BunString`s in that order.
  const keys = pinned(roomy<Bytes>(namedExports.inner.count()));
  const namedExportsIter = pinned(namedExports.iterator());
  for (;;) {
    const entry = namedExportsIter.next<NamedExport, One<NamedExport>>();
    if (entry === null) break;
    keys.push(aimed(entry.keyPtr));
  }
  sortSliceUnstableBy<Bytes>(keys.all(), (a, b) => orderOfBytes(a, b));
  const names = mappedList<Bytes, CoreString>(keys.all(), item => stringViewFromBytes(item));
  return toJsArray(names.all());
}

function namedImportsToJs(importRecords: Lasting<Pinned<ImportRecord>[]>, trimUnusedImports: boolean): JSValue {
  const pathLabel = EncodedSlice.latin1(letters("path"));
  const kindLabel = EncodedSlice.latin1(letters("kind"));
  let len: u32 = 0;
  for (const record of importRecords) {
    if ((record.flags & FLAGS_IS_INTERNAL) !== 0) continue;
    if (trimUnusedImports && (record.flags & FLAGS_IS_UNUSED) !== 0) continue;
    len = (len + 1) >>> 0;
  }
  const array = jsValueCreateEmptyArray(len);
  let i: u32 = 0;
  for (const record of importRecords) {
    if ((record.flags & FLAGS_IS_INTERNAL) !== 0) continue;
    if (trimUnusedImports && (record.flags & FLAGS_IS_UNUSED) !== 0) continue;
    const path = createUtf8ForJs(record.path.text);
    const kind = stringToJs(CoreString.static(importKindLabel(record.kind)));
    const entry = jsValueCreateObject2(pathLabel, kindLabel, path, kind);
    jsValuePutIndex(array, i, entry);
    i = (i + 1) >>> 0;
  }
  return array;
}

/**
 * Heuristic used by the REPL: returns true if `code` starts with `{` (after
 * whitespace) and doesn't end with `;` — i.e. should be wrapped in `()` to
 * parse as an object literal rather than a block statement. Mirrors Node.js.
 */
export function isLikelyObjectLiteral(code: Bytes): boolean {
  // Skip leading whitespace
  let start: usize = 0;
  while (start < code.length) {
    const c = code[start];
    if (!(c === 32 || c === 9 || c === 10 || c === 13)) break;
    start++;
  }
  // Check if starts with {
  if (start >= code.length || code[start] !== ch("{")) return false;
  // Skip trailing whitespace
  let end: usize = code.length;
  while (end > 0) {
    const c = code[end - 1];
    if (!(c === 32 || c === 9 || c === 10 || c === 13)) break;
    end--;
  }
  // Check if ends with semicolon - if so, it's likely a block statement
  return !(end > 0 && code[end - 1] === ch(";"));
}

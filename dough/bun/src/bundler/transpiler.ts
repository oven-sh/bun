"use on demand";
import { Buf, concat } from "../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, bytesOf, isSame, isText, kept, startsWithText } from "../../rust/bytes.ts";
import { Ref, caught, unfailing, unreachable } from "../../rust/core.ts";
import { Formatter, displayed, formatted } from "../../rust/formatting.ts";
import { addAsUtf8, asUtf8 } from "../../rust/highway.ts";
import { type Aim, aim, aimed } from "../../rust/pointers.ts";
import { Absent } from "../../rust/system.ts";
import { Vec, madeTimes, mappedList, pinned, vecOf } from "../../rust/vec.ts";
import { letters, subarray, u64 } from "dough";
import { Ast } from "../ast/ast-result.ts";
import { Identifier } from "../ast/b.ts";
import { i32IntoIndexInt, u32IntoIndexInt } from "../ast/base.ts";
import { Binding } from "../ast/binding.ts";
import { EString } from "../ast/e.ts";
import { type Data as AstExprData, DataKind, Expr, dataEObjectMut, dataEString, dataEStringMut } from "../ast/expr.ts";
import { Decl } from "../ast/g.ts";
import {
  type AstRef,
  Data as AstData,
  ImportKind,
  Indentation,
  LOC_EMPTY,
  Level,
  type Log,
  REF_NONE,
  Range,
  Source,
  levelAtLeast,
  locDefault,
  newStoreResetGuard,
  refInit,
} from "../ast/index.ts";
import { FromFrom, Loader as LoaderLoader, loaderHandlesEmptyFile, loaderIsJsx, loaderIsTypescript } from "../ast/loader.ts";
import { memoryAllocator } from "../ast/new-store.ts";
import {
  ClauseItem,
  DeclaredSymbolList,
  type Dependency,
  ExportsKind,
  ImportItemStatus,
  LocRef,
  Part,
  PartTag,
  StmtOrExprKind,
  emptyArenaStr,
  storeRefAsPtr,
} from "../ast/nodes.ts";
import { type ReplaceableExport, ReplaceableExportMap } from "../ast/runtime.ts";
import { ExportClause, ExportDefault, Kind as AstSKind, Local, LocalOrigin, SExpr } from "../ast/s.ts";
import { Stmt } from "../ast/stmt.ts";
import { AstSymbol, AstSymbolMap, INVALID_CHUNK_INDEX, INVALID_NESTED_SCOPE_SLOT, Kind as AstSymbolKind, type Use } from "../ast/symbol.ts";
import { Target, targetIsBun, targetNamingPlaceholder } from "../ast/target.ts";
import { trim } from "../bun-alloc/index.ts";
import { describedFmt } from "../bun-core/comptime-string-map.ts";
import { BUN_FEATURE_FLAG_DISABLE_SOURCE_MAPS } from "../bun-core/env-var.ts";
import { ThrownErrorError } from "../bun-core/error.ts";
import { TRACING } from "../bun-core/feature-flags.ts";
import { intoRaw, xmlParseInc } from "../bun-core/global.ts";
import { Destination, printTintedTo, printTo } from "../bun-core/output.ts";
import { eqlComptime, hasPrefixComptime } from "../bun-core/string/immutable.ts";
import { MutableString } from "../bun-core/string/mutable-string.ts";
import { type Fd, fdCwd, fdUnwrapValid, zStrLen } from "../bun-core/util.ts";
import { type BuiltInModule as BundleV2BuiltInModule, BuiltInModuleKind as BundleV2BuiltInModuleKind, ContentHasher } from "./bundle-v2.ts";
import { javaScriptParse } from "./cache.ts";
import type { ClientEntryPoint } from "./entry-points.ts";
import {
  type BundlerErrorError,
  ErrorKind as BundlerErrorErrorKind,
  ThrownBundlerErrorError,
  errorFromDotenvErrorError,
  errorFromJsPrinterErrorError,
  errorFromResolverErrorError,
  errorName as bundlerErrorErrorName,
  viaResolverError,
} from "./error.ts";
import { EXTENSION, OutputKind, payloadLen } from "./index.ts";
import { Linker, dupe } from "./linker.ts";
import {
  BundleOptions as BundlerOptionsBundleOptions,
  type ImportPathFormat,
  NODE_ENV_KEY,
  PATH_TEMPLATE_FILE,
  PackagesOption,
  PathTemplate,
  PlaceholderField,
  TransformResult,
  compileModeIsExecutable,
} from "./options.ts";
import { FileOperation, OutputFile, type OutputFileValue, ValueKind } from "./output-file.ts";
import { ArrayHashMap, AutoContext, StringArrayHashMap, StringHashMap } from "../collections/array-hash-map.ts";
import { vecSliceMut } from "../collections/vec-ext.ts";
import { type AutoHashContext, HashMap, OfAutoHashContext22 } from "../collections/zig-hash-map.ts";
import { atomicU32Default, vecUsizeDefault } from "../common/answers.ts";
import { OfBytes3 } from "../common/manuals.ts";
import { dropMaybeOwnedFile } from "../common/members.ts";
import { ThrownParseDataURLError } from "../common/records.ts";
import { ALLOW_UNRESOLVED_DEFAULT_KEPT } from "../common/tables.ts";
import { ownIntoDataStore } from "../common/traits.ts";
import { Config } from "../css/css-modules.ts";
import { MinifyOptions, ParserOptions, StyleSheet, type StylesheetExtra, type ToCssResult } from "../css/css-parser.ts";
import { ThrownErrMinifyErrorKind, ThrownErrParserError, ThrownErrPrinterErrorKind, minifyErrorKindFmt } from "../css/error.ts";
import { PrinterOptions } from "../css/printer.ts";
import { Targets } from "../css/targets.ts";
import {
  DOT_ENV_BEHAVIOR_Prefix,
  DirEntryKeys,
  DotEnvBehavior,
  DotEnvFileSuffix,
  Loader as DotenvEnvLoaderLoader,
  instance,
  setInstance,
} from "../dotenv/env-loader.ts";
import { ThrownDotenvErrorError } from "../dotenv/error.ts";
import type { AutoInstaller } from "../install-types/resolver-hooks.ts";
import { AlreadyBundled as JsParserAlreadyBundled, type Define, MacroContext, ResultKind } from "../js-parser/index.ts";
import { isInKnownPackage } from "../js-parser/lower/defer-requires.ts";
import { Options as ParseParseEntryOptions, type TranspilerCache } from "../js-parser/parse/parse-entry.ts";
import { Features, Format as ParserFormat } from "../js-parser/parser.ts";
import { ErrorKind as JsPrinterErrorErrorKind, ThrownJsPrinterErrorError } from "../js-printer/error.ts";
import {
  BufferWriter,
  Format as JsPrinterFormat,
  type ModuleInfo,
  type OnSourceMapChunk,
  Options as JsPrinterOptions,
  Writer,
  printAst,
} from "../js-printer/index.ts";
import { ThrownParserParserError } from "../md/parser.ts";
import { renderToHtml } from "../md/root.ts";
import { vecFromIterIn } from "../model/alloc.ts";
import { vecFromIter2 } from "../model/alloc/ast-alloc.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../model/alloc/borrow.ts";
import { VecDeque } from "../model/alloc/collections/vec-deque.ts";
import { alloc, allocSliceCopy, allocSliceCopy2, allocSliceFillDefault2 } from "../model/alloc/mimalloc-arena.ts";
import {
  type BuiltInModule as BundleEnumsBuiltInModule,
  BuiltInModuleKind as BundleEnumsBuiltInModuleKind,
  ForceNodeEnv,
  Format as BundleEnumsFormat,
  ModuleType,
} from "../options-types/bundle-enums.ts";
import { FACTORY, FRAGMENT, ImportSource, MemberListKind, Pragma, Runtime } from "../options-types/jsx.ts";
import type { TransformOptions } from "../options-types/schema.ts";
import { ThrownParsersErrorError } from "../parsers/error.ts";
import { materialize, parseJsonIntoArena, parseJsoncIntoArena } from "../parsers/json.ts";
import { JSON5Parser, ThrownExternalError } from "../parsers/json5.ts";
import { tomlParse } from "../parsers/toml.ts";
import { InputEncoding, Options as ParsersXmlOptions, xmlParse } from "../parsers/xml.ts";
import { CyclicAliases, ThrownYamlParseError, yamlParse } from "../parsers/yaml.ts";
import { Path, PathName, dirnameOrRoot, hasTrailingSep, isAbsolute, withoutLeadingDotSlash } from "../paths/index.ts";
import { GenericPath } from "../paths/path.ts";
import { toPortableInPlace } from "../paths/portable.ts";
import { DataURL, ThrownDecodeDataError, decodeDataErrorName, parseDataURLErrorName } from "../resolver/data-url.ts";
import type { DirInfo } from "../resolver/dir-info.ts";
import { ErrorKind as ResolverErrorErrorKind, ThrownResolverErrorError, errorName as resolverErrorErrorName } from "../resolver/error.ts";
import { ByteOrderMark } from "../resolver/fs.ts";
import { resolverImportMetaGlobHost } from "../resolver/import-meta-glob.ts";
import {
  type EntryU8s,
  FileSystem,
  dirnameStoreAppendSlice,
  dirnameStoreInstance,
  fsReadFileAndClose,
  fsReadFileIntoArena,
} from "../resolver/index.ts";
import { contentsFromPath } from "../resolver/node-fallbacks.ts";
import {
  BundleOptions as ResolverOptionsBundleOptions,
  CSS_EXTENSION_ORDER,
  Conditions,
  ExtensionOrder,
  ExtensionOrderGroup,
  Framework as ResolverOptionsFramework,
  Packages,
  ownedStringList,
} from "../resolver/options.ts";
import { Resolver, TSConfigRefKind, resolveKeepingSep } from "../resolver/resolver.ts";
import {
  DebugLogs,
  type Result as ResolverResultResult,
  resultFlagsEmitDecoratorMetadata,
  resultFlagsExperimentalDecorators,
  resultFlagsIsExternal,
  resultFlagsUseDefineForClassFields,
} from "../resolver/result.ts";
import type { TSConfigJSON } from "../resolver/tsconfig-json.ts";
import { ThrownSysErrorError } from "../sys/error.ts";
import { File, MaybeOwnedFileKind } from "../sys/file.ts";
import { existsZ } from "../sys/index.ts";
import { mutexGuardDrop } from "../threading/mutex.ts";

/**
 * This structure was the JavaScript transpiler before bundle_v2 was written. It
 * now acts mostly as a configuration object, but it also contains stateful
 * logic around logging errors (`log`) and module resolution (`resolveQueue`).
 *
 * This object is not exclusive to bundle_v2/Bun.build; one of these is stored
 * on every VM so that the options can be used for transpilation.
 */
export class Transpiler {
  constructor(
    public options: BundlerOptionsBundleOptions,
    public log: Log | null,
    public result: TransformResult,
    public resolver: Resolver,
    readonly outputFiles: Inline<Pinned<Vec<Pinned<OutputFile>>>>,
    public resolveResults: Pinned<HashMap<u64, true, AutoHashContext, typeof OfAutoHashContext22>>,
    readonly resolveQueue: Inline<Pinned<VecDeque<Pinned<ResolverResultResult>>>>,
    public elapsed: u64,
    readonly linker: Inline<Pinned<Linker>>,
    public env: Pinned<DotenvEnvLoaderLoader> | null,
  ) {}

  become(other: Transpiler): void {
    this.options = other.options;
    this.log = other.log;
    this.result = other.result;
    this.resolver.become(other.resolver);
    this.outputFiles.become(other.outputFiles);
    this.resolveResults = other.resolveResults;
    this.resolveQueue.become(other.resolveQueue);
    this.elapsed = other.elapsed;
    this.linker.become(other.linker);
    this.env = other.env;
  }

  copy(): Transpiler {
    return new Transpiler(
      this.options,
      this.log,
      this.result,
      this.resolver,
      this.outputFiles.moved(),
      this.resolveResults,
      this.resolveQueue.moved(),
      this.elapsed,
      this.linker.moved(),
      this.env,
    );
  }

  moved(): Transpiler {
    return new Transpiler(
      this.options,
      this.log,
      this.result,
      this.resolver.moved(),
      this.outputFiles.moved(),
      this.resolveResults,
      this.resolveQueue.moved(),
      this.elapsed,
      this.linker.moved(),
      this.env,
    );
  }

  /**
   * Takes `*mut Log` (not `&'a mut`) because the same
   * `*Log` is aliased into `linker.log` / `resolver.log`; the struct
   * field is a raw pointer for that reason.
   */
  setLog(log: Log | null): void {
    "use inline";
    this.log = log;
    this.linker.log = log;
    this.resolver.log = log!;
  }

  /**
   * Per-worker / client-transpiler constructor.
   *
   * The prior bitwise
   * `ptr::copy_nonoverlapping` aliased every `Box`/`Vec` between parent and
   * worker; reassigning any of them on the worker (e.g.
   * `resolver.caches = ...`) ran `Drop` on the parent's allocation. This
   * constructor instead handles each field explicitly: `Copy`/raw-pointer
   * fields are copied, owned fields are deep-cloned via
   * `options::BundleOptions.forWorker` / `Resolver.forWorker`, and
   * per-worker scratch (`result`, `outputFiles`, `resolveQueue`, …) is
   * freshly default-constructed.
   *
   * The returned value is a normal owned `Transpiler` whose `Drop` is sound
   * — no `MaybeUninit` / `ptr::write` field-overwrite contract is needed by
   * callers.
   */
  static forWorker(from: Transpiler, log: Log | null): Transpiler {
    const options = from.options.forWorker();
    options.log = log;
    const resolverOpts = pinned(resolverBundleOptionsSubset(options));
    const logNn = log!;
    const resolver = Resolver.forWorker(from.resolver, logNn, resolverOpts);
    // Per-worker scratch — workers never read the parent's accumulated state.
    return new Transpiler(
      options,
      log,
      TransformResult.default(),
      resolver,
      new Vec<Pinned<OutputFile>>(),
      /* resolveResults */ HashMap.default2(OfAutoHashContext22),
      /* resolveQueue */ VecDeque.default(),
      /* elapsed */ 0n,
      Linker.init(log),
      from.env,
    );
  }

  static macroContext(this_: Transpiler | null, lastArgument: Bytes | null): MacroContext {
    return MacroContext.new(this_, lastArgument);
  }

  /**
   * Returns the resolver's auto-install package-manager handle. Errs when
   * the one-time init fails (e.g. unreadable top-level directory).
   */
  getPackageManager(): AutoInstaller | null {
    "use inline";
    return viaResolverError(() => this.resolver.getPackageManager());
  }

  /**
   * Reset the thread-local AST block stores (`Expr`/`Stmt`) and the side
   * `AstAlloc` arena.
   */
  resetStore(): void {
    "use inline";
    // Side-arena for `AstAlloc` (e.g. `Vec<Property>` inside arena
    // `E.Object`) — same lifetime as the block-store. Only the bundler
    // resets it; install/`--define` (which also use the block-store) hold
    // `StoreRef`s across reset, see `store_ast_alloc_heap` doc. Must mirror
    // the block-store's early-return gate (`memory_allocator() != null`,
    // Stmt.rs `Store.reset`):
    // `ParseTask`/`RuntimeTranspilerStore` call this from inside an
    // `ASTMemoryAllocator::Scope` (where the block-store reset is a no-op
    // and the active `AstAlloc` state belongs to that scope, NOT the
    // side module). If we ran `store_ast_alloc_heap::reset()` there it
    // would bulk-free whatever side-state buffers earlier main-thread
    // transpiles left while `--define`/install still hold `StoreRef`s
    // into them (and the side module's debug assert that *its* state is
    // the installed one would fire).
    if (memoryAllocator() === null) return;
  }

  resolveEntryPoint(entryPoint: Bytes, dotSlash: Aim<Pinned<Buf> | null>): ResolverResultResult {
    const topLevelDir = FileSystem.get().topLevelDir();
    const builtin = caught(
      (): Pinned<ResolverResultResult> => this.resolver.resolveWithFramework(topLevelDir, entryPoint, ImportKind.EntryPointBuild),
      ThrownResolverErrorError,
    );
    if (!(builtin instanceof ThrownResolverErrorError)) {
      if (!resultFlagsIsExternal(builtin.flags)) return builtin.moved();
    }
    let first: Pinned<ResolverResultResult> | ThrownBundlerErrorError;
    if (!(builtin instanceof ThrownResolverErrorError) && builtin.pathPair.primary.isDataUrl()) {
      // A data: URL whose MIME type is not code; there is no module in it.
      first = new ThrownBundlerErrorError(errorFromResolverErrorError({ kind: ResolverErrorErrorKind.ModuleNotFound }));
    } else {
      if (!(builtin instanceof ThrownResolverErrorError)) {
        // A builtin. `rejectUnbundleableEntryPoint` reports it unless the name is also a file.
        first = builtin;
      } else {
        if (!(builtin instanceof ThrownResolverErrorError)) unreachable();
        const err = builtin.error;
        first = new ThrownBundlerErrorError(errorFromResolverErrorError(err));
      }
    }
    // Relative entry points that were not resolved to a node_modules package are
    // interpreted as relative to the current working directory.
    // return the original result
    if (!isAbsolute(entryPoint) && isSame(withoutLeadingDotSlash(entryPoint), entryPoint)) {
      if (aimed<Pinned<Buf> | null>(dotSlash) === null) {
        aim<Pinned<Buf> | null>(dotSlash, null);
        aim<Pinned<Buf> | null>(dotSlash, concat(letters("./"), entryPoint));
      }
      const prefixed = aimed<Pinned<Buf> | null>(dotSlash)!;
      const leftVal = prefixed.room.subarray(2, prefixed.length);
      if (!isSame(leftVal, entryPoint)) {
        const kind = new Absent();
        unreachable();
      }
      const r = caught(
        (): Pinned<ResolverResultResult> => this.resolver.resolve(topLevelDir, prefixed.bytes(), ImportKind.EntryPointBuild),
        ThrownResolverErrorError,
      );
      if (!(r instanceof ThrownResolverErrorError)) {
        if (!resultFlagsIsExternal(r.flags)) return r.moved();
      }
    }
    if (first instanceof ThrownBundlerErrorError) throw first;
    return first.moved();
  }

  /**
   * Resolve an entry-point specifier, busting the directory cache and
   * retrying once on failure before reporting the error to the log.
   * The result may borrow `entryPoint` and `dotSlash`, an empty cell for its `./` spelling.
   */
  resolveEntryPoint2(entryPoint: Bytes, dotSlash: Aim<Pinned<Buf> | null>): ResolverResultResult {
    const result = caught((): Pinned<ResolverResultResult> => this.resolveEntryPoint(entryPoint, dotSlash), ThrownBundlerErrorError);
    if (!(result instanceof ThrownBundlerErrorError)) {
      const r = result;
      return this.rejectUnbundleableEntryPoint(r, entryPoint);
    }
    const err = result.error;
    // Bust directory cache and try again
    const topLevelDir = FileSystem.get().topLevelDir();
    const busterName = pinned(GenericPath.resolve([topLevelDir, entryPoint, letters("..")]));
    let busted = this.resolver.bustDirCache(busterName.asSlice());
    // `loadAsFile` caches the listing under the entry point's own spelling.
    if (isAbsolute(entryPoint)) {
      const asSpelled = dirnameOrRoot(entryPoint);
      const more = this.resolver.bustDirCache(asSpelled);
      busted ||= more;
      if (hasTrailingSep(entryPoint)) {
        const directory = pinned(GenericPath.resolve([topLevelDir, entryPoint]));
        const more = this.resolver.bustDirCache(directory.asSlice());
        busted ||= more;
      }
    }
    // Only re-query if we previously had something cached.
    // ignore this error, we will print the original error
    if (busted) {
      const result = caught((): Pinned<ResolverResultResult> => this.resolveEntryPoint(entryPoint, dotSlash), ThrownBundlerErrorError);
      if (!(result instanceof ThrownBundlerErrorError)) return this.rejectUnbundleableEntryPoint(result, entryPoint);
    }
    this.log!.addErrorFmt<Pinned<Source> | null>(null, LOC_EMPTY, displayed(new EntryPointFailure(err, entryPoint)));
    throw new ThrownBundlerErrorError(err);
  }

  /**
   * A disabled module imports as `{}` and an external one stays an import. An entry point has
   * nothing to emit in either case. `--external` skips entry points, so external means builtin.
   */
  rejectUnbundleableEntryPoint(resolved: Pinned<ResolverResultResult>, entryPoint: Bytes): ResolverResultResult {
    let isBuiltin: boolean;
    if (resultFlagsIsExternal(resolved.flags)) {
      isBuiltin = true;
    } else {
      if (resolved.pathConst() !== null) return resolved.moved();
      // Stubbed builtins carry the "node" namespace; anything else came from a "browser" map.
      isBuiltin = isText(resolved.pathPair.primary.namespace, "node");
    }
    if (isBuiltin) {
      this.log!.addErrorFmt<Pinned<Source> | null>(
        null,
        LOC_EMPTY,
        `Cannot use "${asUtf8(entryPoint)}" as an entry point: it resolves to a builtin module`,
      );
    } else {
      this.log!.addErrorFmt<Pinned<Source> | null>(
        null,
        LOC_EMPTY,
        `Cannot use "${asUtf8(entryPoint)}" as an entry point: the "browser" field in package.json disables it`,
      );
    }
    throw new ThrownBundlerErrorError({ kind: BundlerErrorErrorKind.ResolveMessage });
  }

  /**
   * Load env files and build `options.define`. Idempotent — a no-op once
   * `options.definesLoaded` is set.
   */
  configureDefines(): void {
    if (this.options.definesLoaded) return;
    if (this.options.target === Target.BunMacro) {
      this.options.env.behavior = DOT_ENV_BEHAVIOR_Prefix;
      this.options.env.prefix = letters("BUN_");
    }
    this.runEnvLoader(this.options.env.disableDefaultEnvFiles);
    const envLoader = this.env!;
    let isProduction = envLoader.isProduction();
    // `loadDefines` injects a default `process.env.NODE_ENV`; sample the
    // explicit sources first so that default isn't mistaken for user intent
    // and `forceNodeEnv` stays `Unspecified` (tsconfig jsx stays in control).
    const hadExplicitNodeEnv =
      envLoader.getNodeEnv() !== null ||
      (this.options.transformOptions.define !== null && this.options.transformOptions.define.keys.all().some(x => isSame(x, NODE_ENV_KEY)));
    // `parseEnvJson` needs a thread-local AST store to build
    // `E.String` nodes in. That work
    // is now done lazily inside `DefineData.parse`, only on the JSON-parse
    // slow path — the common case (`bun run` with no user `--define`)
    // resolves every define through the literal fast path and never
    // allocates an AST store. A store lazily created on the slow path is
    // reclaimed by the next `Store.begin()` (every subsequent file parse),
    // so the dropped `defer reset` is a no-op in practice.
    // Spec passed `&this.options.env` as a separate arg; `loadDefines` now
    // reads `&this.env` internally so the disjoint borrow is resolved
    // inside the `&mut self` scope without `unsafe`.
    this.options.loadDefines(envLoader);
    let isDevelopment: boolean = false;
    if (hadExplicitNodeEnv) {
      const nodeEnv = this.options.define.dots.inner.get(letters("NODE_ENV"));
      if (nodeEnv !== null) {
        if (nodeEnv.length !== 0) {
          const s = dataEString(nodeEnv.room[0].data.value);
          if (s !== null) {
            if (storeRefAsPtr<Pinned<EString>>(s)!.eqlComptime(letters("production"))) isProduction = true;
            else if (storeRefAsPtr<Pinned<EString>>(s)!.eqlComptime(letters("development"))) isDevelopment = true;
          }
        }
      }
    }
    if (isDevelopment) {
      this.options.setProduction(false);
      this.resolver.opts.setProduction(false);
      this.options.forceNodeEnv = ForceNodeEnv.Development;
      this.resolver.opts.forceNodeEnv = ForceNodeEnv.Development;
    } else if (isProduction) {
      this.options.setProduction(true);
      this.resolver.opts.setProduction(true);
    }
  }

  /**
   * The resolver
   * crate carries a FORWARD_DECL subset of `BundleOptions`, so re-project
   * rather than `Clone`. Called after `initTranspiler` mutates
   * `this.options` so the resolver sees the same conditions/target.
   */
  syncResolverOpts(): void {
    this.resolver.opts.become(resolverBundleOptionsSubset(this.options));
  }

  /**
   * Initialize `this.linker` with the log of this `Transpiler`,
   * optionally auto-configuring JSX from the nearest `tsconfig.json`.
   */
  configureLinkerWithAutoJsx(autoJsx: boolean): void {
    this.linker.become(Linker.init(this.log));
    if (autoJsx) {
      // Most of the time, this will already be cached
      const topLevelDir = FileSystem.get().topLevelDir();
      const rootDir = caught(() => this.resolver.readDirInfo(topLevelDir), ThrownResolverErrorError);
      if (!(rootDir instanceof ThrownResolverErrorError) && rootDir !== null) {
        const tsconfig = this.resolver.tsconfigJson(rootDir.get<Pinned<DirInfo>>());
        if (tsconfig !== null) {
          // If we don't explicitly pass JSX, try to get it from the root tsconfig
          if (this.options.transformOptions.jsx === null) {
            const tsConfigRef = tsconfig;
            const x = tsConfigRef.kind === TSConfigRefKind.OfDirectory ? tsConfigRef.value : tsConfigRef.value;
            this.options.jsx.become(jsxPragmaFromResolver(x.jsx));
          }
          const tsConfigRef = tsconfig;
          const x = tsConfigRef.kind === TSConfigRefKind.OfDirectory ? tsConfigRef.value : tsConfigRef.value;
          this.options.emitDecoratorMetadata = x.emitDecoratorMetadata;
          const tsConfigRef2 = tsconfig;
          const x2 = tsConfigRef2.kind === TSConfigRefKind.OfDirectory ? tsConfigRef2.value : tsConfigRef2.value;
          this.options.experimentalDecorators = x2.experimentalDecorators;
          const tsConfigRef3 = tsconfig;
          const x3 = tsConfigRef3.kind === TSConfigRefKind.OfDirectory ? tsConfigRef3.value : tsConfigRef3.value;
          const v = x3.useDefineForClassFields;
          if (v !== null) this.options.useDefineForClassFields = v;
        }
      }
    }
  }

  /**
   * `Resolver.aotPackageConfig`. It fills caches of the resolver, so only the thread that owns this
   * `Transpiler` may ask. A thread that works on a copy is handed the answer.
   */
  findAotPackageConfig(path: Bytes, loader: LoaderLoader): Pinned<TSConfigJSON> | null {
    "use inline";
    if (loaderIsTypescript(loader)) return this.resolver.aotPackageConfig(path);
    return null;
  }

  /** `configureLinkerWithAutoJsx` with `auto_jsx = true`. */
  configureLinker(): void {
    this.configureLinkerWithAutoJsx(true);
  }

  /**
   * Load `.env` files into the env loader according to
   * `options.env.behavior`.
   */
  runEnvLoader(skipDefaultEnv: boolean): void {
    // Derived once up front; no other live `&mut` to this `Loader` exists
    // for the duration of this call.
    const env = this.env!;
    switch (this.options.env.behavior) {
      case DotEnvBehavior.prefix:
      case DotEnvBehavior.load_all:
      case DotEnvBehavior.load_all_without_inlining: {
        // Process always has highest priority. Load process env vars
        // unconditionally before attempting directory traversal, so
        // that inherited environment variables are always available
        // even when a parent directory is not readable.
        const wasProduction = this.options.production;
        env.loadProcess();
        const hasProductionEnv = env.isProduction();
        if (!wasProduction && hasProductionEnv) {
          this.options.setProduction(true);
          // The resolver's FORWARD_DECL `BundleOptions` now exposes
          // `setProduction` (flips `production` + `jsx.development`
          // and self-guards on `forceNodeEnv`; resolver/lib.rs).
          // Call it directly so resolver-side production gating
          // (conditional-export `"production"` matching) stays in
          // sync, instead of the partial single-field write.
          this.resolver.opts.setProduction(true);
        }
        // Load the project root for .env file discovery. If the cwd
        // (or a parent) is unreadable, readDirInfo may return null;
        // bail out of .env file loading in that case, but process
        // env vars were already loaded above.
        const topLevelDir = FileSystem.get().topLevelDir();
        const d = caught(() => this.resolver.readDirInfo(topLevelDir), ThrownResolverErrorError);
        if (!(!(d instanceof ThrownResolverErrorError) && d !== null)) return;
        const tsconfig = this.resolver.tsconfigJson(d.get<Pinned<DirInfo>>());
        if (tsconfig !== null) {
          const tsConfigRef = tsconfig;
          const x = tsConfigRef.kind === TSConfigRefKind.OfDirectory ? tsConfigRef.value : tsConfigRef.value;
          mergeTsconfigJsxInto(x, this.options.jsx);
        }
        // Copy the listing's basenames out under `entriesMutex`,
        // refreshing it at our generation in the same critical
        // section: concurrent resolvers rewrite the `DirEntry` map in
        // place under that lock, and `dot_env::Loader.load` does
        // file I/O between probes.
        const entriesLock = FileSystem.get().fs.entriesMutex.lockGuard();
        let dir: DirEntryKeys;
        try {
          const entries = d.get<Pinned<DirInfo>>().getEntriesRefLocked(this.resolver.generation);
          if (entries !== null) {
            const iterator = pinned(entries.filledForDotenv().data.inner.iter());
            const all = pinned(new Vec<Bytes>());
            for (let next = iterator.next(); next !== null; next = iterator.next()) all.push(kept(next[0]));
            dir = new DirEntryKeys(all);
          } else {
            return;
          }
        } finally {
          mutexGuardDrop(entriesLock);
        }
        // `Env.files: Box<[Box<[u8]>]>` but `Loader.load`
        // wants `&[&[u8]]`. Re-borrow into a small Vec; the explicit
        // `--env-file` list is bounded (CLI args), not hot-path.
        const envFiles = mappedList<Bytes, Bytes>(this.options.env.files, item => item);
        const suffix =
          this.options.rewriteJestForTests || env.isTest()
            ? DotEnvFileSuffix.Test
            : this.options.production
              ? DotEnvFileSuffix.Production
              : DotEnvFileSuffix.Development;
        const envResult = env.load(dir, envFiles.all(), suffix, skipDefaultEnv);
        let e: ThrownDotenvErrorError;
        if (envResult instanceof ThrownDotenvErrorError) {
          e = envResult;
          throw new ThrownBundlerErrorError(errorFromDotenvErrorError(e.error));
        }
        break;
      }
      case DotEnvBehavior.disable:
        env.loadProcess();
        if (env.isProduction()) {
          this.options.setProduction(true);
          // See note in the `.prefix` arm.
          this.resolver.opts.setProduction(true);
        }
        break;
      default:
        break;
    }
    if (isText(env.get(letters("BUN_DISABLE_TRANSPILER")) ?? letters("0"), "1")) this.options.disableTranspilation = true;
  }

  /**
   * Builds on:
   *   * `options::BundleOptions.fromApi` — `options`
   *   * `Resolver.init1` — `bun_resolver`
   *
   * `log` / `env_loader_` are raw pointers (not `&'a mut`) to
   * match the struct field types — the same `*Log` is aliased into
   * `linker.log` / `resolver.log` (see `setLog`).
   */
  static init(log: Log | null, opts: Pinned<TransformOptions>, envLoader_: Pinned<DotenvEnvLoaderLoader> | null | undefined): Transpiler {
    // Caller contract: `log` is never null. Validate up front so the
    // deref sites below go through `NonNull` rather than the raw argument.
    const logNn = log!;
    // These two `create()`s are eager (not deferred to the first `parse()`)
    // because option setup below needs the AST stores *unconditionally*:
    // `fromApi` → `definesFromTransformOptions` always materialises at
    // least `process.env.NODE_ENV` via `parseEnvJson`, whose `E.String`
    // payload lands in the thread-local Expr store (then a `StoreResetGuard`
    // resets it — which `expect()`s the store exists). So there is no
    // "transpile nothing" spawn that skips them. They are *cheap*, though:
    // `Store.init()` only allocates the small `Store` header — the first
    // `~BLOCK_SIZE` `Block` buffer is malloc'd lazily on the first
    // `append()` (`ast/new_store.rs`), so a store that is `create()`d but
    // never written to here (the `Stmt` store — `loadDefines` only emits
    // `E.String` expression nodes) costs nothing beyond that header.
    // `store_ast_alloc_heap::enter()` is NOT called here: `--define`
    // object-literal JSON is parsed below (during option setup) and the
    // bundler holds its `StoreRef<E.Object>` across every `resetStore()`,
    // so its embedded `Vec<Property>` must stay on the global heap.
    // `resetStore()`'s first call lazily `enter()`s (the side arena's
    // `reset()` branches to `enter()` on null ARENA), so per-file ASTs
    // *do* get the side arena from the first parsed file onward.
    // `FileSystem.init` wants `&'static [u8]`. Intern via `DirnameStore`
    // (the same path `FileSystem.init` already uses for the
    // `null`/getcwd case — fs.rs:222) so the cwd lives in the
    // process-lifetime BSS string store without `Box.leak`. PORTING.md
    // §Forbidden bars `Box.leak` even for singletons; on subsequent
    // per-worker `Transpiler.init` calls the previous leak was discarded
    // (`FileSystem.init` only stores `top_level_dir` on first call).
    const s = opts.absoluteWorkingDir;
    let cwd: Bytes | null;
    if (s !== null) {
      try {
        dirnameStoreInstance();
        cwd = dirnameStoreAppendSlice(true, s);
      } catch (e) {
        if (!(e instanceof ThrownResolverErrorError)) throw e;
        throw new ThrownBundlerErrorError(errorFromResolverErrorError(e.error));
      }
    } else {
      cwd = null;
    }
    const fs = initFileSystem(cwd);
    let envLoader: Pinned<DotenvEnvLoaderLoader> | null;
    if (envLoader_ !== undefined) {
      envLoader = envLoader_;
    } else {
      const l = instance();
      if (l !== undefined) {
        envLoader = l;
      } else {
        // PORTING.md §Forbidden bars `Box.leak` even for
        // process-lifetime singletons. Transfer ownership into the
        // global singleton via `heap::alloc` (the AtomicPtr becomes
        // the owner; matches `MiniEventLoop.initGlobal`).
        envLoader = intoRaw<Pinned<DotenvEnvLoaderLoader>>(DotenvEnvLoaderLoader.init());
      }
    }
    if (instance() === undefined) setInstance(envLoader);
    // hide elapsed time when loglevel is warn or error
    envLoader!.quiet = !levelAtLeast(logNn.level, Level.Info);
    // var pool = try arena.create(ThreadPool);
    // try pool.init(ThreadPool.InitConfig{
    //     .arena = arena,
    // });
    // `log` stays raw — `fromApi` stores it in `BundleOptions.log: *mut`
    // and the same pointer is aliased into `Resolver.init1` / `Linker`
    // / the struct field below. No `&'a
    // mut Log` is materialized here, so the sibling raw pointers don't
    // invalidate a long-lived unique borrow under stacked borrows.
    const bundleOptions = BundlerOptionsBundleOptions.fromApi(log, opts);
    // `Resolver.opts` is the resolver-crate subset
    // (`BundleOptions`), nominally distinct from this
    // crate's `options::BundleOptions<'a>`. Project the fields the resolver
    // reads; the rest stay at `Default` until MOVE_DOWN to
    // `bun_options_types` unifies the two (resolver/lib.rs:2773 note).
    const resolverOpts = pinned(resolverBundleOptionsSubset(bundleOptions));
    const outbase = kept(bundleOptions.outputDir);
    const resolveResults = pinned(HashMap.default2<u64, true, AutoHashContext, typeof OfAutoHashContext22>(OfAutoHashContext22));
    // .thread_pool = pool,
    return new Transpiler(
      bundleOptions,
      logNn,
      new TransformResult([], [], outbase),
      Resolver.init1(logNn, fs, resolverOpts),
      new Vec<Pinned<OutputFile>>(),
      resolveResults,
      /* resolveQueue */ VecDeque.default(),
      /* elapsed */ 0n,
      Linker.init(log),
      envLoader,
    );
  }

  /** `'p` is the parse's own lifetime (arena, path, virtual source), not the `Transpiler`'s. */
  parse(thisParse: Pinned<ParseOptions>, clientEntryPoint_: Pinned<ClientEntryPoint> | null): Pinned<ParseResult> | null {
    return this.parseMaybeReturnFileOnly(thisParse, clientEntryPoint_, false);
  }

  parseMaybeReturnFileOnly<RETURN_FILE_ONLY extends Exact<boolean>>(
    thisParse: Pinned<ParseOptions>,
    clientEntryPoint_: Pinned<ClientEntryPoint> | null,
    returnFileOnly: RETURN_FILE_ONLY,
  ): Pinned<ParseResult> | null {
    return this.parseInternal(thisParse, clientEntryPoint_, returnFileOnly);
  }

  parseInternal<RETURN_FILE_ONLY extends Exact<boolean>>(
    thisParse: Pinned<ParseOptions>,
    clientEntryPoint_: Pinned<ClientEntryPoint> | null,
    returnFileOnly: RETURN_FILE_ONLY,
  ): Pinned<ParseResult> | null {
    const { dirnameFd, fileDescriptor } = thisParse;
    const path = pinned(thisParse.path.copy());
    const loader = thisParse.loader;
    // Every `Log` access in this function body goes through the `log`
    // binding below, so this is
    // the unique live `&mut Log` for the duration of the parse.
    const log = this.log!;
    const virtualSource = thisParse.virtualSource;
    let source2: Pinned<Source>;
    if (virtualSource !== null) {
      source2 = virtualSource.cloneIn();
    } else if (clientEntryPoint_ !== null) {
      source2 = clientEntryPoint_.source.cloneIn();
    } else if (isText(path.namespace, "node")) {
      const code = contentsFromPath(path.text);
      if (code !== null) source2 = Source.initPathString(path.text, code);
      else source2 = Source.initPathString(path.text, NOTHING);
    } else {
      const body = thisParse.dataUrlBody;
      if (body !== null && hasPrefixComptime(path.text, letters("data:"))) {
        const u = caught((): Pinned<DataURL> => DataURL.parseWithoutCheck(path.text), ThrownParseDataURLError);
        if (u instanceof ThrownParseDataURLError) {
          log.addErrorFmt<Pinned<Source> | null>(
            null,
            LOC_EMPTY,
            `Could not parse the data URL "${asUtf8(path.text)}": ${parseDataURLErrorName()}`,
          );
          return null;
        }
        const b = caught((): Pinned<Buf> => u.decodeData(), ThrownDecodeDataError);
        if (b instanceof ThrownDecodeDataError) {
          const err = b.error;
          log.addErrorFmt<Pinned<Source> | null>(
            null,
            LOC_EMPTY,
            `Could not decode the data URL "${asUtf8(path.text)}": ${decodeDataErrorName(err)}`,
          );
          return null;
        }
        body.become(b);
        source2 = Source.initPathString(path.text, body.bytes());
      } else {
        // Thread
        // `thisParse.arena` (the per-call `MimallocArena` from
        // `RuntimeTranspilerStore`) so the source bytes land in the
        // job-scoped heap that `TranspilerJob::run` `mi_heap_destroy`s on
        // return — not the worker thread's default mimalloc heap.
        const entry = caught(
          (): Pinned<EntryU8s> => fsReadFileIntoArena(path.text, dirnameFd, fileDescriptor, ByteOrderMark.Converted),
          ThrownResolverErrorError,
        );
        if (entry instanceof ThrownResolverErrorError) {
          const err = entry.error;
          log.addErrorFmt<Pinned<Source> | null>(
            null,
            LOC_EMPTY,
            `Could not read "${asUtf8(path.text)}": ${formatted(f => describedFmt(resolverErrorErrorName(err), f))}`,
          );
          return null;
        }
        let entryPartLives = true;
        try {
          const openedFile = thisParse.openedFile;
          if (openedFile !== null) {
            const file = entry.file;
            if (file !== null && file.kind === MaybeOwnedFileKind.Owned) {
              const file2 = file.value;
              entryPartLives = false;
              const old = openedFile.value;
              if (old !== null) old.drop();
              openedFile.value = file2;
            }
          }
          source2 = new Source(
            new Path(path.pretty, path.text, /* namespace */ letters("file"), path.isDisabled, path.isSymlink),
            { kind: CowKind.Borrowed, value: entry.contents },
            /* identifierName */ { kind: CowKind.Borrowed, value: NOTHING },
            i32IntoIndexInt(0),
          );
        } finally {
          if (entryPartLives) {
            if (entry.file !== null) dropMaybeOwnedFile(entry.file);
          }
        }
      }
    }
    const source = alloc<Pinned<Source>>(source2);
    if (returnFileOnly) return ParseResult.emptyWith(source.clone(), loader);
    if (
      cowDeref_U8s(source.contents).length === 0 ||
      (cowDeref_U8s(source.contents).length < 33 && trim(cowDeref_U8s(source.contents), letters("\n\r ")).length === 0)
    ) {
      if (!loaderHandlesEmptyFile(loader)) return ParseResult.emptyWith(source.clone(), loader);
    }
    switch (loader) {
      case LoaderLoader.Js:
      case LoaderLoader.Jsx:
      case LoaderLoader.Ts:
      case LoaderLoader.Tsx: {
        // wasm magic number
        if (source.isWebAssembly()) return ParseResult.emptyWith(source.clone(), LoaderLoader.Wasm);
        const target = this.options.target;
        const jsx = thisParse.jsx;
        jsx.parse = loaderIsJsx(loader);
        const ts = loaderIsTypescript(loader);
        const jsx2 = pinned(toParserJsxPragma(jsx));
        const ignoreDceAnnotations = this.options.ignoreDceAnnotations;
        const useDefineForClassFields = thisParse.useDefineForClassFields;
        const treeShaking = this.options.treeShaking;
        const warnAboutUnbundledModules = !targetIsBun(target);
        const moduleType = thisParse.moduleType;
        const replMode = this.options.replMode;
        const opts = pinned(
          new ParseParseEntryOptions(
            jsx2.moved(),
            ts,
            ignoreDceAnnotations,
            /* keepDirectives */ false,
            /* preserveUnusedImportsTs */ false,
            useDefineForClassFields,
            /* suppressWarningsAboutWeirdCode */ true,
            Features.default(),
            treeShaking,
            /* bundle */ false,
            /* codeSplitting */ false,
            /* packageVersion */ NOTHING,
            /* macroContext */ null,
            /* macroRemap */ null,
            warnAboutUnbundledModules,
            ALLOW_UNRESOLVED_DEFAULT_KEPT,
            moduleType,
            /* jscBuiltinSyntax */ false,
            /* outputFormat */ ParserFormat.Esm,
            /* importMetaGlob */ null,
            /* importMetaMainValue */ null,
            /* lowerImportMetaMainForNodeJs */ false,
            /* framework */ null,
            replMode,
            /* lowerTomlDatetimes */ false,
            /* isEntryPoint */ false,
          ),
        );
        opts.features.emitDecoratorMetadata = thisParse.emitDecoratorMetadata;
        // emitDecoratorMetadata implies legacy/experimental decorators, as it only
        // makes sense with TypeScript's legacy decorator system (reflect-metadata).
        // TC39 standard decorators have their own metadata mechanism.
        opts.features.standardDecorators =
          !loaderIsTypescript(loader) || !(thisParse.experimentalDecorators || thisParse.emitDecoratorMetadata);
        opts.features.allowRuntime = this.options.allowRuntime;
        opts.features.setBreakpointOnFirstLine = thisParse.setBreakpointOnFirstLine;
        const trimUnusedImports = this.options.trimUnusedImports;
        opts.features.trimUnusedImports = trimUnusedImports ?? loaderIsTypescript(loader);
        opts.features.noMacros = this.options.noMacros;
        // @bun annotation
        opts.features.dontBundleTwice = thisParse.dontBundleTwice;
        opts.features.codeCoverage = this.options.codeCoverage;
        opts.features.commonjsAtRuntime = thisParse.allowCommonjs;
        opts.features.listsLoads = this.options.defersRequires && thisParse.allowCommonjs;
        opts.features.defersRequires = opts.features.listsLoads && isInKnownPackage(source.path.text);
        opts.features.inlining = this.options.inlining;
        opts.features.autoImportJsx = this.options.autoImportJsx;
        // JavaScriptCore implements `using` / `await using` natively, so
        // when targeting Bun there is no need to lower them.
        opts.features.lowerUsing = !targetIsBun(target);
        opts.features.asciiOnly = targetIsBun(target);
        opts.features.injectJestGlobals = thisParse.injectJestGlobals;
        opts.features.isTestEntryPoint = thisParse.isTestEntryPoint;
        const holds =
          !thisParse.isTestEntryPoint &&
          !source.path.isNodeModule() &&
          this.options.reactCompilerFilter !== null &&
          this.options.reactCompilerFilter(source.path.text);
        if (holds) opts.features.reactCompiler = this.options.reactCompiler;
        opts.features.vitestGlobals = this.options.vitestGlobals || this.options.testFileImportsVitest;
        opts.features.ownTestGlobals = this.options.ownTestGlobals;
        opts.features.minifySyntax = this.options.minifySyntax;
        opts.features.minifyIdentifiers = this.options.minifyIdentifiers;
        opts.features.deadCodeElimination = this.options.deadCodeElimination;
        opts.features.removeCjsModuleWrapper = thisParse.removeCjsModuleWrapper;
        // `Features.bundlerFeatureFlags` is currently owned
        // (`Option<Box<StringSet>>`), so clone by value.
        // (Changing the parser-side field to `Option<&'a StringSet>`
        // would avoid the clone.)
        // The clone drops with `opts` — no leak.
        const bundlerFeatureFlags = this.options.bundlerFeatureFlags;
        opts.features.bundlerFeatureFlags = bundlerFeatureFlags !== null ? bundlerFeatureFlags.clone() : null;
        opts.features.defineHash = this.options.define.userHash;
        opts.features.replMode = this.options.replMode;
        // we'll just always enable top-level await
        // this is incorrect for Node.js files which are CommonJS modules
        opts.features.topLevelAwait = true;
        opts.features.isMacroRuntime = target === Target.BunMacro;
        // `ReplaceableExport` IS
        // `js_ast::Runtime.ReplaceableExport`, so the inner
        // `StringArrayHashMap` moves directly into the newtype.
        opts.features.replaceExports.become(new ReplaceableExportMap(thisParse.replaceExports.moved()));
        // `Define` IS
        // `Define`. Hand the parser the real
        // table so user `--define` values apply at parse time.
        const transpiler: Transpiler | null = this;
        const define: Pinned<Define> = transpiler.options.define;
        opts.macroRemap = transpiler.options.macroRemap;
        opts.macroContext = Transpiler.macroContext(transpiler, thisParse.macroLastArgument);
        // Only the runtime's module loader sets `allowCommonjs`. Other callers just transform text.
        if (thisParse.allowCommonjs) opts.importMetaGlob = resolverImportMetaGlobHost(transpiler.resolver);
        // spec calls `transpiler.resolver.caches.js.parse`.
        // The resolver-side `cache::JavaScript` is a fieldless
        // shell with no `parse` body (resolver/lib.rs:1664);
        // the real `parse` lives on `JavaScript`. Both
        // are stateless unit structs, so calling the bundler-crate one
        // directly is equivalent.
        const result = caught(() => javaScriptParse(opts, define, log, source, thisParse.runtimeTranspilerCache), ThrownBundlerErrorError);
        if (!(!(result instanceof ThrownBundlerErrorError) && result !== null)) return null;
        const r = result;
        let parseResult: Pinned<ParseResult>;
        switch (r.kind) {
          case ResultKind.Ast: {
            const value = r.value;
            parseResult = new ParseResult(
              source.clone(),
              loader,
              /* ast */ value.moved(),
              { kind: AlreadyBundledKind.None },
              /* empty */ false,
            );
            break;
          }
          case ResultKind.Cached:
            parseResult = new ParseResult(source.clone(), loader, Ast.emptyIn(), { kind: AlreadyBundledKind.None }, /* empty */ false);
            break;
          case ResultKind.AlreadyBundled: {
            const alreadyBundled = r.value;
            const emptyIn = pinned(Ast.emptyIn());
            let alreadyBundled2: AlreadyBundled;
            switch (alreadyBundled) {
              case JsParserAlreadyBundled.Bun:
                alreadyBundled2 = { kind: AlreadyBundledKind.SourceCode };
                break;
              case JsParserAlreadyBundled.BunCjs:
                alreadyBundled2 = { kind: AlreadyBundledKind.SourceCodeCjs };
                break;
              default:
                block2: {
                  const isCjs = (alreadyBundled as JsParserAlreadyBundled) === JsParserAlreadyBundled.BytecodeCjs;
                  // When the parser
                  // saw `// @bun @bytecode`, attempt to load the
                  // sidecar `<path>.jsc` cached bytecode. Fall
                  // back to re-parsing source on read failure or
                  // when the sidecar fails verification.
                  const defaultValue: AlreadyBundled = isCjs
                    ? { kind: AlreadyBundledKind.SourceCodeCjs }
                    : { kind: AlreadyBundledKind.SourceCode };
                  if (thisParse.virtualSource === null && thisParse.allowBytecodeCache) {
                    const bytecodePath = pinned(GenericPath.fromU8(path.text));
                    bytecodePath.extendFromSlice(BYTECODE_EXT);
                    // `bun.sys.File.toSourceAt(...)` is
                    // `readFrom` + wrap-in-`Source`.
                    // We only need `.contents`, so call
                    // `readFrom` directly.
                    const dir = fdUnwrapValid(dirnameFd) ?? fdCwd();
                    const contents = caught((): Pinned<Buf> => File.readFromFd(dir, bytecodePath.asSlice()), ThrownSysErrorError);
                    if (!(contents instanceof ThrownSysErrorError)) {
                      const len = payloadLen(contents.bytes());
                      if (len === null) {
                        alreadyBundled2 = defaultValue;
                        break block2;
                      }
                      contents.truncate(len);
                      if (isCjs) alreadyBundled2 = { kind: AlreadyBundledKind.BytecodeCjs, value: contents.bytes() };
                      else alreadyBundled2 = { kind: AlreadyBundledKind.Bytecode, value: contents.bytes() };
                      break block2;
                    }
                  }
                  alreadyBundled2 = defaultValue;
                }
                break;
            }
            parseResult = new ParseResult(source.clone(), loader, /* ast */ emptyIn.moved(), alreadyBundled2, /* empty */ false);
            break;
          }
        }
        return parseResult;
      }
      case LoaderLoader.Toml:
      case LoaderLoader.Yaml:
      case LoaderLoader.Json:
      case LoaderLoader.Jsonc:
      case LoaderLoader.Json5:
      case LoaderLoader.Xml:
        // TODO: use lazy export AST
        return parseDataLoader(source, loader, log, thisParse.keepJsonAndTomlAsOneStatement);
      case LoaderLoader.Text:
        return parseTextLoader(source, loader);
      case LoaderLoader.Md:
        return parseMdLoader(source, loader, log);
      case LoaderLoader.Wasm:
        return parseWasmLoader(source, loader, path, this.options.target, log);
      case LoaderLoader.Css:
        break;
      default:
        parseUnsupportedLoader(loader, path);
    }
    return null;
  }

  printWithSourceMapMaybe<ENABLE_SOURCE_MAP extends Exact<boolean>>(
    ast: Pinned<Ast>,
    source: Pinned<Source>,
    writer: Pinned<Writer>,
    format: JsPrinterFormat,
    sourceMapContext: OnSourceMapChunk | null,
    moduleInfo: Pinned<ModuleInfo> | null,
    enableSourceMap: ENABLE_SOURCE_MAP,
  ): usize {
    // Routed through the T0 ftrace subset like the
    // other bundler spans (`Bundler.computeChunks` etc.) —
    // `PerfEvent` has no JSPrinter variants yet.
    // We can't borrow `ast.symbols` while moving `ast` into `printAst`, so
    // take the column out (the printer never reads `tree.symbols`; it
    // walks `symbols` exclusively — `rg tree.symbols js_printer/lib.rs` is
    // empty). `initWithOneList` boxes the single inner list.
    const symbols = pinned(AstSymbolMap.initWithOneList(vecOf(ast.symbols.taken().all())));
    // `target` is now forwarded via `toBundleEnumsTarget` below — it
    // *does* affect the EsmAscii/bun-runtime path (js_printer/lib.rs:6872
    // gates the `var {require}=import.meta;` hoist on `target == Bun`;
    // regression of oven-sh/bun#15738 if left at the `Browser` default).
    // `moduleInfo` is now forwarded — this fn's parameter is the
    // printer-crate `analyze_transpiled_module::ModuleInfo` (see the `use`
    // above), so the seam is gone (EsmAscii arm only).
    const exportsKind = ast.exportsKind;
    // PERF: each `js_printer::print_*::<W, …>` call below stamps out a full
    // `__gated_printer::Printer<W,A,B,C,D>` instantiation tree (~35 kB of
    // .text per leaf method, 109 fns total). For `bun run` only the
    // `EsmAscii + is_bun=true` arm executes, but rustc lays the Esm /
    // `is_bun=false` trees out adjacent in .text, so the live variant
    // shares 64 kB faultaround windows with dead code. Hoist the cold arms
    // behind `#[cold] #[inline(never)]` thunks so their instantiation trees
    // land in `.text.unlikely` instead.
    //
    // `print_arena` is the same per-call arena that built `ast` (the one
    // passed in `ParseOptions.arena`). Do NOT use `this.arena` here: on the
    // runtime per-import path that is the VM's handle on the main heap
    // (`Arena.borrowing_default()` → `mi_heap_main()`, never freed), so the
    // printer's rope/template-string flattening (`Str.resolveRopeIfNeeded`)
    // would strand its bytes in `mi_heap_main` on every print.
    if (format === JsPrinterFormat.Esm) return this.printEsmCold(writer, ast, symbols, source, sourceMapContext, enableSourceMap);
    // Runtime `target.isBun()` bool → const-generic dispatch,
    // hoisted into the `printAstEsmAscii` helper so the
    // const-generic IS_BUN can also drive `moduleType`.
    if (targetIsBun(this.options.target))
      return this.printAstEsmAscii(writer, ast, symbols, source, sourceMapContext, exportsKind, moduleInfo, true, enableSourceMap);
    return this.printAstEsmAsciiNotBunCold(writer, ast, symbols, source, sourceMapContext, exportsKind, moduleInfo, enableSourceMap);
  }

  printEsmCold<ENABLE_SOURCE_MAP extends Exact<boolean>>(
    writer: Pinned<Writer>,
    ast: Pinned<Ast>,
    symbols: Pinned<AstSymbolMap>,
    source: Pinned<Source>,
    sourceMapContext: OnSourceMapChunk | null,
    enableSourceMap: ENABLE_SOURCE_MAP,
  ): usize {
    "use cold";
    const opts = pinned(
      new JsPrinterOptions(
        /* bundling */ false,
        /* toCommonjsRef */ REF_NONE,
        /* toEsmRef */ REF_NONE,
        /* modulePreloadRef */ REF_NONE,
        ast.requireRef,
        ast.importMetaRef,
        /* hmrRef */ ast.wrapperRef,
        Indentation.default(),
        /* sourceMapHandler */ sourceMapContext,
        /* internalSourceMap */ false,
        Target.Browser,
        /* moduleInfo */ null,
        /* inputFilesForDevServer */ null,
        /* commonjsNamedExports */ null,
        /* commonjsNamedExportsDeoptimized */ false,
        /* commonjsModuleExportsAssignedDeoptimized */ false,
        /* commonjsNamedExportsRef */ REF_NONE,
        /* commonjsModuleRef */ REF_NONE,
        this.options.minifyWhitespace,
        this.options.minifyIdentifiers,
        this.options.minifySyntax,
        /* printDceAnnotations */ this.options.emitDceAnnotations,
        /* codeCoverage */ false,
        /* inlineRequireAndImportErrors */ true,
        /* hasRunSymbolRenamer */ false,
        /* requireOrImportMetaSource */ null,
        ModuleType.Unknown,
        /* moduleType */ BundleEnumsFormat.Esm,
        /* tsEnums */ null,
        /* importMemberBindings */ null,
        /* hasDynamicImportItems */ false,
        /* hasDeferredRequires */ false,
        /* lineOffsetTables */ null,
        /* mangledProps */ null,
      ),
    );
    const writerPrintAst = printAst(writer, ast, symbols, source, opts, false, enableSourceMap);
    let e: ThrownJsPrinterErrorError;
    if (writerPrintAst instanceof ThrownJsPrinterErrorError) {
      e = writerPrintAst;
      throw new ThrownBundlerErrorError(errorFromJsPrinterErrorError(e.error));
    }
    return writerPrintAst;
  }

  printAstEsmAsciiNotBunCold<ENABLE_SOURCE_MAP extends Exact<boolean>>(
    writer: Pinned<Writer>,
    ast: Pinned<Ast>,
    symbols: Pinned<AstSymbolMap>,
    source: Pinned<Source>,
    sourceMapContext: OnSourceMapChunk | null,
    exportsKind: ExportsKind,
    moduleInfo: Pinned<ModuleInfo> | null,
    enableSourceMap: ENABLE_SOURCE_MAP,
  ): usize {
    "use cold";
    return this.printAstEsmAscii(writer, ast, symbols, source, sourceMapContext, exportsKind, moduleInfo, false, enableSourceMap);
  }

  printAstEsmAscii<ENABLE_SOURCE_MAP extends Exact<boolean>, IS_BUN extends Exact<boolean>>(
    writer: Pinned<Writer>,
    ast: Pinned<Ast>,
    symbols: Pinned<AstSymbolMap>,
    source: Pinned<Source>,
    sourceMapContext: OnSourceMapChunk | null,
    exportsKind: ExportsKind,
    moduleInfo: Pinned<ModuleInfo> | null,
    isBun: IS_BUN,
    enableSourceMap: ENABLE_SOURCE_MAP,
  ): usize {
    // The printer reads `opts.target` at
    // js_printer/lib.rs:6872 to gate the `var {require}=import.meta;`
    // hoist on `Target.Bun` — defaulting to `Browser` here regressed
    // oven-sh/bun#15738.
    // this is for when using `bun build --no-bundle`
    // it should copy what was passed for the cli
    const opts = pinned(
      new JsPrinterOptions(
        /* bundling */ false,
        /* toCommonjsRef */ REF_NONE,
        /* toEsmRef */ REF_NONE,
        /* modulePreloadRef */ REF_NONE,
        ast.requireRef,
        ast.importMetaRef,
        /* hmrRef */ ast.wrapperRef,
        Indentation.default(),
        /* sourceMapHandler */ sourceMapContext,
        /* internalSourceMap */ false,
        toBundleEnumsTarget(this.options.target),
        moduleInfo,
        /* inputFilesForDevServer */ null,
        /* commonjsNamedExports */ null,
        /* commonjsNamedExportsDeoptimized */ false,
        /* commonjsModuleExportsAssignedDeoptimized */ false,
        /* commonjsNamedExportsRef */ REF_NONE,
        /* commonjsModuleRef */ REF_NONE,
        this.options.minifyWhitespace,
        this.options.minifyIdentifiers,
        this.options.minifySyntax,
        /* printDceAnnotations */ this.options.emitDceAnnotations,
        this.options.codeCoverage,
        /* inlineRequireAndImportErrors */ false,
        /* hasRunSymbolRenamer */ false,
        /* requireOrImportMetaSource */ null,
        ModuleType.Unknown,
        /* moduleType */ isBun && this.options.transformOnly
          ? this.options.outputFormat
          : exportsKind === ExportsKind.Cjs
            ? BundleEnumsFormat.Cjs
            : BundleEnumsFormat.Esm,
        /* tsEnums */ null,
        /* importMemberBindings */ null,
        /* hasDynamicImportItems */ false,
        /* hasDeferredRequires */ false,
        /* lineOffsetTables */ null,
        /* mangledProps */ null,
      ),
    );
    const writerPrintAst = printAst(writer, ast, symbols, source, opts, isBun, enableSourceMap);
    let e: ThrownJsPrinterErrorError;
    if (writerPrintAst instanceof ThrownJsPrinterErrorError) {
      e = writerPrintAst;
      throw new ThrownBundlerErrorError(errorFromJsPrinterErrorError(e.error));
    }
    return writerPrintAst;
  }

  /**
   * `print_arena` is the same per-call arena that built `result.ast` (the
   * one passed in `ParseOptions.arena`) — the printer uses it for rope /
   * template-string flattening and the flattened bytes share the AST's
   * lifetime. See `printWithSourceMapMaybe`.
   */
  print(result: Pinned<ParseResult>, writer: Pinned<Writer>, format: JsPrinterFormat): usize {
    "use noinline";
    return this.printWithSourceMapMaybe(result.ast, result.source, writer, format, null, null, false);
  }

  /**
   * `print_arena` is the same per-call arena that built `result.ast` —
   * see `print`.
   */
  printWithSourceMap(
    result: Pinned<ParseResult>,
    writer: Pinned<Writer>,
    format: JsPrinterFormat,
    handler: OnSourceMapChunk,
    moduleInfo: Pinned<ModuleInfo> | null,
  ): usize {
    "use noinline";
    // env_var feature_flag getters return `Option<bool>`
    // (Some(default) when unset).
    if (BUN_FEATURE_FLAG_DISABLE_SOURCE_MAPS.get() ?? false)
      return this.printWithSourceMapMaybe(result.ast, result.source, writer, format, handler, moduleInfo, false);
    return this.printWithSourceMapMaybe(result.ast, result.source, writer, format, handler, moduleInfo, true);
  }

  static normalizeEntryPointPath(entry: Bytes): Bytes {
    const topLevelDir = FileSystem.get().topLevelDir();
    const absolute = pinned(resolveKeepingSep([topLevelDir, entry]));
    // If the absolutized path does not exist on disk, return the original
    // input unchanged so bare specifiers (`react`) and URLs are left alone.
    if (!existsZ(absolute.asSlice())) return dupe(entry);
    const entry2 = pinned(GenericPath.relative(topLevelDir, absolute.asSlice()));
    // `src/` can be `src.js`, and `js/` cannot be `js.js`.
    if (zStrLen(entry2.asSlice()) <= 2 && !isText(entry2.asSlice(), "..")) entry2.copyTrailingSepFrom(absolute.asSlice());
    // Entry point paths without a leading "./" are interpreted as package
    // paths. This happens because they go through general path resolution
    // like all other import paths so that plugins can run on them. Requiring
    // a leading "./" for a relative path simplifies writing plugins because
    // entry points aren't a special case.
    //
    // However, requiring a leading "./" also breaks backward compatibility
    // and makes working with the CLI more difficult. So attempt to insert
    // "./" automatically when needed. We don't want to unconditionally insert
    // a leading "./" because the path may not be a file system path. For
    // example, it may be a URL. So only insert a leading "./" when the path
    // is an exact match for an existing file.
    if (!startsWithText(entry2.asSlice(), "./")) entry2.prepend(letters("./"));
    return dupe(entry2.asSlice());
  }

  /**
   * Returns only the count and lets
   * `Linker.enqueueResolveResult` push directly onto `resolveQueue`.
   */
  enqueueEntryPoints(): usize {
    let entryPointI: usize = 0;
    // snapshot entry points so the `&mut self` resolver call
    // does not conflict with the `&this.options` borrow.
    const entries = pinned(vecOf(this.options.entryPoints.map(x => kept(x))));
    const topLevelDir = FileSystem.get().topLevelDir();
    for (const entry of entries.all()) {
      const entry2 = Transpiler.normalizeEntryPointPath(entry);
      newStoreResetGuard();
      const r = caught(
        (): Pinned<ResolverResultResult> => this.resolver.resolve(topLevelDir, entry2, ImportKind.EntryPointBuild),
        ThrownResolverErrorError,
      );
      if (r instanceof ThrownResolverErrorError) {
        const err = r.error;
        const p = new EntryPointFailure(errorFromResolverErrorError(err), entry2);
        printTo(Destination.Stderr, `${displayed(p)}\n`);
        continue;
      }
      if (r.pathConst() === null) {
        printTo(Destination.Stderr, `Cannot use "${asUtf8(entry2)}" as an entry point: the "browser" field in package.json disables it\n`);
        continue;
      }
      if (unfailing(() => Linker.enqueueResolveResult(this.resolveResults, this.resolveQueue, r), ThrownBundlerErrorError)) entryPointI++;
    }
    return entryPointI;
  }

  transform(log: Log | null, opts: Pinned<TransformOptions>): TransformResult {
    this.enqueueEntryPoints();
    // `log` is the same `*mut Log` stored on `this.log`; caller
    // (`BuildCommand.exec`) holds it for the process lifetime.
    if (levelAtLeast(this.log!.level, Level.Debug)) this.resolver.debugLogs = DebugLogs.init();
    this.options.transformOnly = true;
    this.processResolveQueue(this.options.importPathFormat);
    if (TRACING && levelAtLeast(this.options.log!.level, Level.Info)) {
      const p = this.resolver.elapsed;
      const p2 = this.elapsed;
      printTintedTo(
        Destination.Stderr,
        c => `${c.r}${c.d}\n---Tracing---\nResolve time:      ${p}\nParsing time:      ${p2}\n---Tracing--\n\n${c.r}`,
      );
    }
    this.rejectDuplicateOutputPaths();
    const outbase = kept(this.result.outbase);
    const outputFiles = this.outputFiles.taken().all();
    const finalResult = TransformResult.init(outbase, outputFiles, this.log!);
    return finalResult;
  }

  /**
   * `wrap_entry_point` is fixed to `false`, the only value passed by the
   * in-tree caller.
   */
  processResolveQueue(importPathFormat: ImportPathFormat): void {
    for (;;) {
      const item = this.resolveQueue.popFrontVec();
      if (item === null) break;
      const errorsBefore = this.log!.errors;
      const outputFile = caught(() => this.buildWithResolveResultEager(item, importPathFormat), ThrownBundlerErrorError);
      if (!(!(outputFile instanceof ThrownBundlerErrorError) && outputFile !== null)) {
        if (!(outputFile instanceof ThrownBundlerErrorError) && outputFile === null) continue;
        if (!(outputFile instanceof ThrownBundlerErrorError)) unreachable();
        const err = outputFile.error;
        // Print errors (unlike parse errors) add nothing to the
        // log, and an unlogged failure exits 0 with no output.
        if (this.log!.errors === errorsBefore) {
          const pathConst = item.pathConst();
          const path = pathConst !== null ? pathConst.text : NOTHING;
          const message =
            err.kind === BundlerErrorErrorKind.JsPrinter && err.value.kind === JsPrinterErrorErrorKind.StackOverflow
              ? "Maximum call stack size exceeded while generating code for"
              : "Failed to generate code for";
          this.log!.addErrorFmt<Pinned<Source> | null>(null, LOC_EMPTY, `${message} "${asUtf8(path)}"`);
        }
        continue;
      }
      this.outputFiles.push(outputFile);
    }
  }

  /** Mirrors the duplicate-path error in `generateChunksInParallel`. */
  rejectDuplicateOutputPaths(): void {
    const byDestPath = pinned(StringArrayHashMap.default2<Pinned<Vec<usize>>>());
    let hasDuplicates: boolean = false;
    const all = this.outputFiles.all();
    for (let index = 0; index < all.length; index++) {
      const file = all[index];
      if (file.destPath.length === 0) continue;
      const entry = pinned(byDestPath.getOrPut(file.destPath, vecUsizeDefault));
      hasDuplicates ||= entry.foundExisting;
      entry.valuePtr.push(index);
    }
    if (!hasDuplicates) return;
    const msg = pinned(new Buf());
    msg.addText("Multiple files share the same output path\n");
    const keys = byDestPath.inner.getKeys();
    const values = byDestPath.inner.getValues<Pinned<Vec<usize>>, Vec<Pinned<Vec<usize>>>, Pinned<Vec<usize>>>();
    const count = Math.min(keys.length, values.length);
    for (let i = 0; i < count; i++) {
      const destPath = keys[i];
      const indices = values[i];
      if (indices.length < 2) continue;
      msg.addShort(0x2020n, 2);
      addAsUtf8(msg, destPath);
      msg.addShort(0xa3an, 2);
      for (const index of indices.all()) {
        const self = pinned(GenericPath.relative(FileSystem.get().topLevelDir(), cowDeref_U8s(this.outputFiles.room[index].srcPath)));
        const input = self.asSlice();
        msg.addText("    from input ");
        addAsUtf8(msg, input);
        msg.push(10);
      }
    }
    const note = pinned(new Buf());
    note.addText("entry naming is '");
    addAsUtf8(note, pinned(this.entryNamingTemplate()).data);
    note.addText("', consider adding '[hash]' to make filenames unique");
    this.log!.addRangeErrorWithNotes(null, Range.default(), msg, [new AstData({ kind: CowKind.Owned, value: note }, null)]);
  }

  buildWithResolveResultEager(resolveResult: Pinned<ResolverResultResult>, importPathFormat: ImportPathFormat): Pinned<OutputFile> | null {
    if (resultFlagsIsExternal(resolveResult.flags)) return null;
    const filePathRef = resolveResult.pathConst();
    if (filePathRef === null) return null;
    const filePathText = dupe(filePathRef.text);
    const filePathExt = dupe(filePathRef.getName().ext);
    // Step 1. Parse & scan
    const loader = this.options.loader(filePathExt);
    const filePath = pinned(Path.init(filePathText));
    const topLevelDir = FileSystem.get().topLevelDir();
    const rel = pinned(GenericPath.relative(topLevelDir, filePathText));
    filePath.pretty = dupe(rel.asSlice());
    const outputFile = pinned(OutputFile.zeroValue());
    outputFile.srcPath = { kind: CowKind.Borrowed, value: filePathText } as Cow<Bytes, Pinned<Buf>>;
    outputFile.loader = loader;
    outputFile.outputKind = OutputKind.Chunk;
    outputFile.side = null;
    outputFile.entryPointIndex = null;
    switch (loader) {
      case LoaderLoader.Jsx:
      case LoaderLoader.Tsx:
      case LoaderLoader.Js:
      case LoaderLoader.Ts:
      case LoaderLoader.Json:
      case LoaderLoader.Jsonc:
      case LoaderLoader.Toml:
      case LoaderLoader.Yaml:
      case LoaderLoader.Json5:
      case LoaderLoader.Xml:
      case LoaderLoader.Text:
      case LoaderLoader.Md: {
        const jsx = pinned(jsxPragmaFromResolver(resolveResult.jsx));
        const dirnameFd = resolveResult.dirnameFd;
        const emitDecoratorMetadata = resultFlagsEmitDecoratorMetadata(resolveResult.flags);
        const experimentalDecorators = resultFlagsExperimentalDecorators(resolveResult.flags);
        const useDefineForClassFields = resultFlagsUseDefineForClassFields(resolveResult.flags);
        // `MacroRemap` (StringArrayHashMap of StringArrayHashMap) has
        // no nested `Clone` impl (the inner clone is fallible).
        // Rebuild the outer map, deep-cloning
        // each inner map (fallible), matching the build-command
        // conversion.
        const m = pinned(StringArrayHashMap.default2<Pinned<StringArrayHashMap<Bytes>>>());
        const all = this.options.macroRemap.inner.keys.all();
        const stringArrayHashMaps = this.options.macroRemap.inner.values.all();
        const count = Math.min(all.length, stringArrayHashMaps.length);
        for (let i = 0; i < count; i++) {
          const k = all[i];
          const v = stringArrayHashMaps[i];
          const inner = pinned(v.clone_3());
          m.insert(k, inner);
        }
        const dataUrlBody = pinned(new Buf());
        const parseOpts = pinned(
          new ParseOptions(
            dirnameFd,
            /* fileDescriptor */ null,
            /* openedFile */ null,
            Path.init(filePathText),
            loader,
            jsx.moved(),
            /* macroRemappings */ m.moved(),
            /* macroLastArgument */ null,
            /* virtualSource */ null,
            dataUrlBody,
            /* replaceExports */ StringArrayHashMap.default2(),
            /* injectJestGlobals */ false,
            /* isTestEntryPoint */ false,
            /* setBreakpointOnFirstLine */ false,
            emitDecoratorMetadata,
            experimentalDecorators,
            useDefineForClassFields,
            /* removeCjsModuleWrapper */ false,
            /* dontBundleTwice */ false,
            /* allowCommonjs */ false,
            ModuleType.Unknown,
            /* runtimeTranspilerCache */ null,
            /* keepJsonAndTomlAsOneStatement */ false,
            /* allowBytecodeCache */ false,
          ),
        );
        const result = this.parse(parseOpts, null);
        if (result === null) return null;
        if (!this.options.transformOnly) {
          const origin = pinned(this.options.origin.url());
          if (!targetIsBun(this.options.target)) this.linker.link(this.options, filePath, result, origin, importPathFormat, false);
          else this.linker.link(this.options, filePath, result, origin, importPathFormat, true);
        }
        const bufferWriter = pinned(BufferWriter.init());
        const writer = pinned(Writer.init(bufferWriter));
        // Same `this.arena` that `parseOpts.arena` used to build
        // `result.ast` above. (`bun build` is one-shot — `this.arena`
        // here is `cli_arena()` and lives for the process.)
        const target = this.options.target;
        outputFile.size =
          target === Target.Browser || target === Target.Node
            ? this.print(result, writer, JsPrinterFormat.Esm)
            : this.print(result, writer, JsPrinterFormat.EsmAscii);
        const buffer = pinned(Buf.of(writer.ctx.written()));
        outputFile.value = { kind: ValueKind.Buffer, bytes: buffer.bytes() } as OutputFileValue;
        break;
      }
      case LoaderLoader.Dataurl:
      case LoaderLoader.Base64:
        this.log!.addErrorFmt<Pinned<Source> | null>(null, LOC_EMPTY, `loader "${FromFrom(loader)}" is not supported with --no-bundle`);
        return null;
      case LoaderLoader.Css: {
        const v = this.buildCssOutput(filePathText, resolveResult.dirnameFd, filePath.pretty);
        if (v !== null) {
          if (v.kind === ValueKind.Buffer) outputFile.size = v.bytes.length;
          outputFile.value = v;
        } else {
          return null;
        }
        break;
      }
      default:
        outputFile.value = this.buildCopiedFileOutput(filePathText, filePathExt);
        break;
    }
    const x = outputFile.value;
    if (x.kind === ValueKind.Buffer) outputFile.destPath = this.transformOnlyDestPath(filePathText, loader, x.bytes);
    return outputFile;
  }

  entryNamingTemplate(): PathTemplate {
    const template = pinned(PathTemplate.from(PATH_TEMPLATE_FILE));
    if (this.options.entryNaming.length !== 0) template.data = kept(this.options.entryNaming);
    return template.moved();
  }

  /** Mirrors the entry-point naming in `computeChunks`. */
  transformOnlyDestPath(filePathText: Bytes, loader: LoaderLoader, output: Bytes): Bytes {
    const relToRoot = pinned(GenericPath.relative(this.options.rootDir, filePathText));
    const pathname = PathName.init(relToRoot.asSlice());
    const ext = loader === LoaderLoader.Css ? letters("css") : letters("js");
    const template = pinned(this.entryNamingTemplate());
    template.placeholder.dir = kept(pathname.dir);
    if (isAbsolute(relToRoot.asSlice())) template.resolveDir(this.options.rootDir);
    template.placeholder.name = kept(pathname.base);
    template.placeholder.ext = kept(ext);
    if (template.needs(PlaceholderField.Target)) template.placeholder.target = kept(targetNamingPlaceholder(this.options.target));
    if (template.needs(PlaceholderField.Hash)) template.placeholder.hash = template.contentHash(ContentHasher.run(output));
    const destPath = pinned(new Buf());
    unfailing(() => template.print(destPath, true), ThrownErrorError);
    toPortableInPlace(destPath.bytes());
    return destPath.bytes();
  }

  /**
   * Cold path: `bun build` of a `.css` entry. Split out of
   * `buildWithResolveResultEager` so the `bun_css` parser/printer code
   * it pulls in lands in `.text.unlikely` instead of being interleaved
   * (post-LTO) with the hot JS/TS transpile path. Returns `null` to mean
   * "the caller should `return Ok(None)`" -- the parse/minify/print error
   * has already been logged.
   */
  buildCssOutput(filePathText: Bytes, dirnameFd: Fd, filePathPretty: Bytes): OutputFileValue | null {
    "use cold";
    const contents = caught((): Pinned<Buf> => fsReadFileAndClose(filePathText, dirnameFd), ThrownResolverErrorError);
    if (contents instanceof ThrownResolverErrorError) {
      const err = contents.error;
      this.log!.addErrorFmt<Pinned<Source> | null>(
        null,
        LOC_EMPTY,
        `Could not read "${asUtf8(filePathPretty)}": ${formatted(f => describedFmt(resolverErrorErrorName(err), f))}`,
      );
      return null;
    }
    const opts = pinned(ParserOptions.default(this.log!));
    const enableCssModules =
      filePathText.length > CSS_MODULE_SUFFIX.length &&
      eqlComptime(filePathText.subarray(filePathText.length - CSS_MODULE_SUFFIX.length), CSS_MODULE_SUFFIX);
    if (enableCssModules) {
      opts.filename = filePathPretty;
      opts.cssModules = Config.default();
    }
    const v = caught(
      (): [Pinned<StyleSheet>, StylesheetExtra] => StyleSheet.parse(contents.bytes(), opts, null, u32IntoIndexInt(0)),
      ThrownErrParserError,
    );
    if (v instanceof ThrownErrParserError) {
      const e = v.error;
      this.log!.addErrorFmt<Pinned<Source> | null>(null, LOC_EMPTY, `Could not parse "${asUtf8(filePathPretty)}": ${displayed(e)}`);
      return null;
    }
    const [sheet, extra] = v;
    let result3: true | ThrownErrMinifyErrorKind;
    try {
      sheet.minify(MinifyOptions.default(), extra);
      result3 = true;
    } catch (e) {
      if (!(e instanceof ThrownErrMinifyErrorKind)) throw e;
      result3 = e;
    }
    if (result3 instanceof ThrownErrMinifyErrorKind) {
      const e = result3.error;
      this.log!.addErrorFmt<Pinned<Source> | null>(
        null,
        LOC_EMPTY,
        `Could not minify "${asUtf8(filePathPretty)}": ${formatted(f => minifyErrorKindFmt(e.kind, f))}`,
      );
      return null;
    }
    const symbols = pinned(AstSymbolMap.initList(vecOf([extra.symbols])));
    let toCssResult: ToCssResult | ThrownErrPrinterErrorKind;
    try {
      const base = pinned(PrinterOptions.default());
      const targets = pinned(Targets.forBundlerTarget(this.options.target));
      const minify = this.options.minifyWhitespace;
      toCssResult = sheet.toCss(
        new PrinterOptions(minify, base.projectRoot, targets.moved(), base.pseudoClasses, base.indent),
        null,
        null,
        symbols,
      );
    } catch (e) {
      if (!(e instanceof ThrownErrPrinterErrorKind)) throw e;
      toCssResult = e;
    }
    if (toCssResult instanceof ThrownErrPrinterErrorKind) {
      const e = toCssResult.error;
      this.log!.addErrorFmt<Pinned<Source> | null>(
        null,
        LOC_EMPTY,
        `Could not generate CSS for "${asUtf8(filePathPretty)}": ${displayed(e)}`,
      );
      return null;
    }
    return { kind: ValueKind.Buffer, bytes: toCssResult.code.bytes() };
  }

  /**
   * Cold path: `bun build` of a non-JS asset copied verbatim (`.html`,
   * `.wasm`, `.node`, sqlite, bunsh, generic `file`). Split out so it
   * isn't interleaved (post-LTO) with the hot JS/TS transpile path.
   */
  buildCopiedFileOutput(filePathText: Bytes, filePathExt: Bytes): OutputFileValue {
    "use cold";
    const hashedName = this.linker.getHashedFilename(Path.init(filePathText), null);
    const pathname = pinned(new Buf(hashedName.length + filePathExt.length));
    pathname.add(hashedName);
    pathname.add(filePathExt);
    return { kind: ValueKind.Copy, value: new FileOperation(pathname.bytes()) };
  }
}

/**
 * What a failed `Transpiler.resolveEntryPoint` logs: `Could not find the entry point "x"`,
 * or for another error, `Could not resolve the entry point "x": <error>`.
 */
export class EntryPointFailure implements Value {
  constructor(
    readonly err: BundlerErrorError,
    readonly entryPoint: Bytes,
  ) {}

  fmt(f: Formatter): true | null {
    const entryPoint = this.entryPoint;
    const name = bundlerErrorErrorName(this.err);
    if (name === "ModuleNotFound") {
      f.add(`Could not find the entry point "${asUtf8(entryPoint)}"`);
      return true;
    }
    f.add(`Could not resolve the entry point "${asUtf8(entryPoint)}": ${formatted(f => describedFmt(name, f))}`);
    return true;
  }
}

/**
 * D042: resolver-side and bundler-side `jsx::Pragma` are now the SAME
 * nominal type (`Pragma`). Identity clone; kept so
 * existing call sites compile unchanged.
 */
function jsxPragmaFromResolver(src: Pinned<Pragma>): Pragma {
  return src.clone();
}

/**
 * D042: types unified — delegate to the resolver's own
 * `TSConfigJSON.mergeJsx` (5-field conditional copy keyed on `jsxFlags`).
 */
function mergeTsconfigJsxInto(tsconfig: Pinned<TSConfigJSON>, out: Pinned<Pragma>): void {
  "use inline";
  const old = pinned(out.moved());
  out.become(Pragma.default());
  out.become(tsconfig.mergeJsx(old));
}

export function alreadyBundledDefault(): AlreadyBundled {
  return { kind: AlreadyBundledKind.None };
}

/**
 * How a parsed source was found to be pre-bundled (plain source vs. cached
 * bytecode, ESM vs. CJS).
 */
export const enum AlreadyBundledKind {
  None,
  SourceCode,
  SourceCodeCjs,
  Bytecode,
  BytecodeCjs,
}
export type AlreadyBundled =
  | { readonly kind: AlreadyBundledKind.None }
  | { readonly kind: AlreadyBundledKind.SourceCode }
  | { readonly kind: AlreadyBundledKind.SourceCodeCjs }
  | { readonly kind: AlreadyBundledKind.Bytecode; readonly value: Bytes }
  | { readonly kind: AlreadyBundledKind.BytecodeCjs; readonly value: Bytes };

export function alreadyBundledIsCommonJs(self: AlreadyBundled): boolean {
  "use inline";
  if (self.kind === AlreadyBundledKind.SourceCodeCjs || self.kind === AlreadyBundledKind.BytecodeCjs) return true;
  return false;
}

export function alreadyBundledIntoBytecode(self: AlreadyBundled): Bytes {
  "use inline";
  if (self.kind === AlreadyBundledKind.Bytecode || self.kind === AlreadyBundledKind.BytecodeCjs) return self.value;
  return NOTHING;
}

/**
 * Output of the transpiler's parse step: the parsed AST plus its source and
 * loader metadata.
 */
export class ParseResult implements Value {
  constructor(
    readonly source: Inline<Pinned<Source>>,
    readonly loader: LoaderLoader,
    readonly ast: Inline<Pinned<Ast>>,
    public alreadyBundled: AlreadyBundled,
    readonly empty: boolean,
  ) {}

  static emptyWith(source: Pinned<Source>, loader: LoaderLoader): ParseResult {
    "use inline";
    return new ParseResult(source.moved(), loader, Ast.emptyIn(), { kind: AlreadyBundledKind.None }, /* empty */ true);
  }
}

export class ParseOptions implements Value {
  constructor(
    readonly dirnameFd: Fd,
    readonly fileDescriptor: Fd | null,
    /** On exception, we might still want to watch the file. */
    readonly openedFile: Gc<Ref<Pinned<File> | null>> | null,
    readonly path: Inline<Pinned<Path>>,
    readonly loader: LoaderLoader,
    /**
     * `BundleOptions.jsx` — the file-backed `options_impl::jsx::Pragma`, NOT
     * the lib.rs shim. Callers pass `transpiler.options.jsx.clone()`.
     */
    readonly jsx: Inline<Pinned<Pragma>>,
    readonly macroRemappings: Inline<Pinned<StringArrayHashMap<Pinned<StringArrayHashMap<Bytes>>>>>,
    readonly macroLastArgument: Bytes | null,
    readonly virtualSource: Pinned<Source> | null,
    /** Owns the decoded body if `path` is a `data:` URL. Not needed with a `virtualSource`. */
    readonly dataUrlBody: Pinned<Buf> | null,
    readonly replaceExports: Inline<Pinned<StringArrayHashMap<ReplaceableExport>>>,
    readonly injectJestGlobals: boolean,
    readonly isTestEntryPoint: boolean,
    readonly setBreakpointOnFirstLine: boolean,
    public emitDecoratorMetadata: boolean,
    public experimentalDecorators: boolean,
    public useDefineForClassFields: boolean,
    readonly removeCjsModuleWrapper: boolean,
    readonly dontBundleTwice: boolean,
    readonly allowCommonjs: boolean,
    /**
     * `"type"` from `package.json`. Used to make sure the parser defaults
     * to CommonJS or ESM based on what the package.json says, when it
     * doesn't otherwise know from reading the source code.
     *
     * See: https://nodejs.org/api/packages.html#type
     */
    readonly moduleType: ModuleType,
    readonly runtimeTranspilerCache: TranspilerCache | null,
    readonly keepJsonAndTomlAsOneStatement: boolean,
    readonly allowBytecodeCache: boolean,
  ) {}

  /** What a package with the "aot" condition says about JSX, decorators and class fields, in place of what the program says. */
  applyAotPackageConfig(this: Pinned<ParseOptions>, own: Pinned<TSConfigJSON>): void {
    this.jsx.become(
      own.mergeJsx(
        new Pragma(
          { kind: MemberListKind.Static, value: FACTORY },
          { kind: MemberListKind.Static, value: FRAGMENT },
          Runtime.Automatic,
          ImportSource.default().moved(),
          /* classicImportSource */ { kind: CowKind.Borrowed, value: letters("react") },
          /* packageName */ { kind: CowKind.Borrowed, value: letters("react") },
          this.jsx.development,
          /* parse */ true,
          /* sideEffects */ false,
        ),
      ),
    );
    this.emitDecoratorMetadata = own.emitDecoratorMetadata;
    this.experimentalDecorators = own.experimentalDecorators;
    this.useDefineForClassFields = own.useDefineForClassFields !== false;
  }
}

export function toParserJsxPragma(p: Pinned<Pragma>): Pragma {
  "use inline";
  if (p.runtime === Runtime._None) p.runtime = Runtime.Automatic as Runtime;
  return p.moved();
}

/**
 * The inline `fs` module exposes the `FileSystem`
 * struct + `INSTANCE`/`INSTANCE_LOADED` statics (resolver/lib.rs:120,129) but
 * not the `init` constructor (that lives in the still-gated file-backed
 * `resolver/fs.rs`). All fields are `pub` and `EntriesMap`/`Mutex` have
 * public constructors, so reproduce the singleton-init here:
 * first call sets `top_level_dir` (defaulting to getcwd),
 * subsequent calls return the existing instance untouched.
 */
function initFileSystem(topLevelDir: Bytes | null): Pinned<FileSystem> | null {
  // `FileSystem` initialization calls `adjustUlimit()`
  // to raise RLIMIT_NOFILE and stores the returned limit in
  // `fileLimit`/`file_quota`, and touches the `DirEntry.EntryStore`
  // singleton. The previous hand-built `Implementation { file_limit: 0, .. }`
  // skipped both, so `RealFS.needToCloseFiles` (resolver/lib.rs:1594)
  // evaluated `!(0 > 254 && ..)` → always `true`, defeating directory-fd
  // caching, and the process never had its fd ulimit raised — large module
  // graphs could hit EMFILE where the spec build does not.
  return viaResolverError(() => FileSystem.init(topLevelDir));
}

/**
 * Project this crate's `options::BundleOptions<'a>` into the
 * resolver-crate FORWARD_DECL subset (`BundleOptions`).
 * The two are nominally distinct until MOVE_DOWN to `bun_options_types`
 * unifies them (resolver/lib.rs `mod options` note).
 *
 * `resolver.opts` must carry the same user-configured
 * `--external`, `--conditions`, `--main-fields`, and the extension order.
 * Every field the resolver reads is now projected (clone of owned data, no
 * `Box.leak`); the resolver-side FORWARD_DECL types were widened to owned
 * `Box<[Box<[u8]>]>`/`StringSet`/`StringArrayHashMap` so this is a faithful
 * value copy rather than a `Default` stub.
 *
 * This projection can be dropped once `BundleOptions` exists and both
 * crates re-export it — `Resolver.init1` will then take the canonical type
 * directly.
 *
 * `#[cold]`/`#[inline(never)]`: this is a ~100-line struct-construction blob
 * run exactly once per `Transpiler.init` (i.e. once per VM bring-up). Keeping
 * it out-of-line stops it from bloating `init`'s prologue — `init` is on the
 * startup path of every `bun`/`bunx`/`bun --bun` process, where the perf cost
 * is the icache/decode footprint of the prologue, not the cold body itself.
 */
export function resolverBundleOptionsSubset(src: BundlerOptionsBundleOptions): ResolverOptionsBundleOptions {
  "use cold";
  // Both sides store
  // `Option<NonNull<api::BunInstall>>`, so this is a straight copy.
  // `autoMain` is projected as a
  // bool: it's "default" iff the user did not pass `--main-fields`
  // (`fromApi` overwrites `mainFields` only when
  // `transform.mainFields` is non-empty — options.rs:2231).
  // FORWARD_DECL: bundler-only fields read via `c.resolver.opts` in
  // `linker_context/*`. Project them so the linker sees the same values
  // the bundler configured.
  const target = src.target;
  const packages = src.packages === PackagesOption.External ? Packages.External : Packages.Bundle;
  const x = pinned(src.jsx.clone());
  const extensionOrder = pinned(
    new ExtensionOrder(
      new ExtensionOrderGroup(
        src.extensionOrder.default_.default_.map(x => kept(x)),
        src.extensionOrder.default_.esm.map(x => kept(x)),
      ),
      new ExtensionOrderGroup(
        src.extensionOrder.nodeModules.default_.map(x => kept(x)),
        src.extensionOrder.nodeModules.esm.map(x => kept(x)),
      ),
      /* requiredByPackage */ [],
      ownedStringList(CSS_EXTENSION_ORDER),
    ),
  );
  const conditions = pinned(new Conditions(src.conditions.import_.clone(), src.conditions.require.clone(), src.conditions.style.clone()));
  const srcX = pinned(src.external.clone());
  const extraCjsExtensions = src.extraCjsExtensions.map(x => kept(x));
  const f = src.framework;
  let framework: ResolverOptionsFramework | null;
  if (f !== null) {
    // D042: same nominal type on both sides.
    // Spec `options.ResolveFileExtensions` — clone all four owned slices so
    // the resolver honours user `--extension-order` and the per-target
    // `.node` augmentation `fromApi` applied.
    // Bundler-local `bake_types::BuiltInModule` and
    // `BuiltInModule` are nominally distinct (the
    // former predates the TYPE_ONLY move-down); convert variant-wise.
    const m = pinned(StringArrayHashMap.default2<BundleEnumsBuiltInModule>());
    const all = f.builtInModules.inner.getKeys();
    const values = f.builtInModules.inner.getValues<BundleV2BuiltInModule, Vec<BundleV2BuiltInModule>, BundleV2BuiltInModule>();
    const count = Math.min(all.length, values.length);
    for (let i = 0; i < count; i++) {
      const k = all[i];
      const builtInModule = values[i];
      const rv: BundleEnumsBuiltInModule =
        builtInModule.kind === BundleV2BuiltInModuleKind.Import
          ? { kind: BundleEnumsBuiltInModuleKind.Import, value: kept(cowDeref_U8s(builtInModule.value)) }
          : { kind: BundleEnumsBuiltInModuleKind.Code, value: kept(cowDeref_U8s(builtInModule.value)) };
      m.put(k, rv);
    }
    framework = new ResolverOptionsFramework(m);
  } else {
    framework = null;
  }
  const mainFieldExtensionOrder = ownedStringList(src.mainFieldExtensionOrder);
  const tsconfigOverride = src.tsconfigOverride;
  return new ResolverOptionsBundleOptions(
    target,
    packages,
    /* jsx */ x.moved(),
    extensionOrder.moved(),
    conditions.moved(),
    /* external */ srcX.moved(),
    extraCjsExtensions,
    framework,
    src.globalCache,
    src.install,
    src.loadPackageJson,
    src.loadTsconfigJson,
    mainFieldExtensionOrder,
    src.mainFields.map(x => kept(x)),
    src.transformOptions.mainFields.length === 0,
    src.markBuiltinsAsExternal,
    src.polyfillNodeGlobals,
    src.installPreference,
    src.preserveSymlinks,
    src.rewriteJestForTests,
    tsconfigOverride !== null ? kept(tsconfigOverride) : null,
    /* tsconfigOverrideJson */ undefined,
    src.forceNodeEnv,
    kept(src.outputDir),
    kept(src.rootDir),
    compileModeIsExecutable(src.compileMode),
    src.supportsMultipleOutputs,
  );
}

const BYTECODE_EXT: Bytes = bytesNear(EXTENSION);

function parseDataLoader(
  source: Pinned<Source>,
  loader: LoaderLoader,
  log: Log,
  keepJsonAndTomlAsOneStatement: boolean,
): Pinned<ParseResult> | null {
  "use cold";
  // `bun_parsers::*` parse into the T2 value AST
  // (`Expr`); lift into the full T4
  // `Expr` via the deep-convert `From` bridge
  // (Expr.rs:1265) so the StoreRef-backed accessors below work.
  let valueExpr: Expr;
  switch (loader) {
    case LoaderLoader.Jsonc: {
      // We allow importing tsconfig.*.json or jsconfig.*.json with comments
      // These files implicitly become JSONC files, which aligns with the behavior of text editors.
      const result = parseJsoncIntoArena(source, log);
      if (!(result instanceof ThrownParsersErrorError)) valueExpr = result;
      else return null;
      break;
    }
    case LoaderLoader.Json: {
      const result = parseJsonIntoArena(source, log);
      if (!(result instanceof ThrownParsersErrorError)) valueExpr = result;
      else return null;
      break;
    }
    case LoaderLoader.Toml: {
      const result = tomlParse(source, log, false);
      if (!(result instanceof ThrownParsersErrorError)) valueExpr = result;
      else return null;
      break;
    }
    case LoaderLoader.Yaml: {
      const result = caught(() => yamlParse(source, log, CyclicAliases.Reject), ThrownYamlParseError);
      if (!(result instanceof ThrownYamlParseError)) valueExpr = result;
      else return null;
      break;
    }
    case LoaderLoader.Json5: {
      const result = JSON5Parser.parse(source, log);
      if (!(result instanceof ThrownExternalError)) valueExpr = result;
      else return null;
      break;
    }
    case LoaderLoader.Xml: {
      const options = new ParsersXmlOptions(true, InputEncoding.File);
      xmlParseInc();
      const result = xmlParse(source, log, options);
      if (!(result instanceof ThrownParsersErrorError)) valueExpr = result;
      else return null;
      break;
    }
    default:
      unreachable();
  }
  let expr = valueExpr;
  if (!keepJsonAndTomlAsOneStatement) {
    const data = expr.data;
    if (data.kind === DataKind.EObjectJSON || data.kind === DataKind.EArrayJSON) {
      const result = materialize(expr, source, log);
      if (!(result instanceof ThrownParsersErrorError)) expr = result;
      else return null;
    }
  }
  const symbols = pinned(new Vec<Pinned<AstSymbol>>());
  // `Ast.fromParts` takes `Box<[Part]>`
  // (Vec owns its buffer). The single-part array is built on
  // the global heap; `stmts` stays arena-backed (`*mut [Stmt]`).
  let parts: Lasting<Pinned<Part>[]>;
  block: {
    if (keepJsonAndTomlAsOneStatement) {
      const stmt = Stmt.allocate(pinned(new SExpr(expr, false)), 0);
      const stmts = allocSliceCopy([stmt]);
      parts = [
        new Part(
          stmts,
          /* scopes */ [],
          /* importRecordIndices */ new Vec<u32>(),
          /* declaredSymbols */ DeclaredSymbolList.default(),
          ArrayHashMap.default2<AstRef, Use, AutoContext, typeof AutoContext>(AutoContext),
          /* importSymbolPropertyUses */ null,
          /* dependencies */ new Vec<Dependency>(),
          /* canBeRemovedIfUnused */ false,
          /* forceTreeShaking */ false,
          PartTag.None,
        ),
      ];
      break block;
    }
    const ref = new Ref<AstExprData>(expr.data);
    const obj = dataEObjectMut(ref);
    expr = expr.withData(ref.value);
    if (obj !== null) {
      const properties = vecSliceMut(obj.properties);
      if (properties.length !== 0) {
        const n = properties.length;
        const each = pinned(Decl.default());
        const decls = pinned(vecOf(madeTimes(n, (): Pinned<Decl> => each.copy())));
        // The loop below writes sparsely at index `i` and
        // `continue`s on `"default"` / duplicate keys, so
        // some slots are never assigned. In Rust an uninit
        // live `Vec<T>` element is UB the moment it is
        // observed (truncate/into_boxed_slice/index-assign),
        // so pre-fill every slot with `Default` instead of
        // `set_len`.
        const x = (): Pinned<AstSymbol> => {
          return AstSymbol.default();
        };
        symbols.resizeWith(n, x);
        // `S::ExportClause.items: *mut [ClauseItem]`
        // is arena-owned; `ClauseItem: Default` so
        // `allocSliceFillDefault` is fine.
        const exportClauses = allocSliceFillDefault2(n, ClauseItem.default);
        const duplicateKeyChecker = pinned(StringHashMap.default2<u32, typeof OfBytes3>(OfBytes3));
        // duplicate_key_checker drops at end of scope (defer .deinit())
        let count: usize = 0;
        for (let i = 0; i < n; i++) {
          const prop = properties[i];
          if (prop.key === null) unreachable();
          const keyLoc = prop.key.loc;
          // Skip named exports for YAML or JSON5 keys that aren't strings.
          const ref = new Ref<AstExprData>(prop.key.data);
          const keyString = dataEStringMut(ref);
          prop.key = prop.key!.withData(ref.value);
          if (keyString === null) continue;
          const name = keyString.slice();
          // Do not make named exports for "default" exports
          if (isText(name, "default")) continue;
          const v = duplicateKeyChecker.getOrPutVec<u32, 0>(name, atomicU32Default);
          if (v.foundExisting) {
            decls.room[aimed<u32>(v.valuePtr)].value = prop.value!;
            continue;
          }
          // Write densely at `count`
          // (and store `count` in the checker) so
          // `truncate(count)` / `[..count]` keep the
          // actually-populated entries.
          aim<u32>(v.valuePtr, count >>> 0);
          // The identifier lives in the
          // per-parse arena. Arena-copy the
          // owned `Box<[u8]>` so it is freed
          // with the arena instead of leaking
          // (PORTING.md §Forbidden patterns
          // bars `heap::alloc` for `&'static`).
          const boxed = MutableString.ensureValidIdentifier(name);
          symbols.room[count] = new AstSymbol(
            /* originalName */ allocSliceCopy2(boxed),
            /* namespaceAlias */ null,
            /* link */ REF_NONE,
            /* useCountEstimate */ 0,
            INVALID_CHUNK_INDEX,
            INVALID_NESTED_SCOPE_SLOT,
            AstSymbolKind.Other,
            ImportItemStatus.None,
            /* flags */ 0,
          );
          const ref_ = refInit(count >>> 0, 0, false);
          const next = pinned(new Decl(Binding.alloc(pinned(new Identifier(ref_)), keyLoc), prop.value!));
          decls.room[count] = next;
          exportClauses[count] = new ClauseItem(
            /* alias */ name,
            /* aliasLoc */ keyLoc,
            /* name */ new LocRef(keyLoc, ref_),
            /* originalName */ emptyArenaStr(),
          );
          const valueLoc = prop.value!.loc;
          prop.value = Expr.initIdentifier(ref_, valueLoc);
          count++;
        }
        decls.truncate(count);
        symbols.truncate(count);
        // `printDecls` aborts on a `var` with no declarations (`{"default": 1}`).
        if (count > 0) {
          const decls2 = pinned(vecFromIter2(decls));
          const stmt = Stmt.alloc(pinned(new Local(AstSKind.KVar, decls2.moved(), /* isExport */ false, LocalOrigin.Normal)), 0);
          const stmt2 = Stmt.alloc(pinned(new ExportClause(subarray(exportClauses, 0, count), false)), 0);
          const stmt3 = Stmt.alloc(
            pinned(new ExportDefault(new LocRef(locDefault(), REF_NONE), { kind: StmtOrExprKind.Expr, value: expr })),
            0,
          );
          const stmts = allocSliceCopy([stmt, stmt2, stmt3]);
          parts = [
            new Part(
              stmts,
              /* scopes */ [],
              /* importRecordIndices */ new Vec<u32>(),
              /* declaredSymbols */ DeclaredSymbolList.default(),
              ArrayHashMap.default2<AstRef, Use, AutoContext, typeof AutoContext>(AutoContext),
              /* importSymbolPropertyUses */ null,
              /* dependencies */ new Vec<Dependency>(),
              /* canBeRemovedIfUnused */ false,
              /* forceTreeShaking */ false,
              PartTag.None,
            ),
          ];
          break block;
        }
      }
    }
    const stmt = Stmt.alloc(pinned(new ExportDefault(new LocRef(locDefault(), REF_NONE), { kind: StmtOrExprKind.Expr, value: expr })), 0);
    const stmts = allocSliceCopy([stmt]);
    parts = [
      new Part(
        stmts,
        /* scopes */ [],
        /* importRecordIndices */ new Vec<u32>(),
        /* declaredSymbols */ DeclaredSymbolList.default(),
        ArrayHashMap.default2<AstRef, Use, AutoContext, typeof AutoContext>(AutoContext),
        /* importSymbolPropertyUses */ null,
        /* dependencies */ new Vec<Dependency>(),
        /* canBeRemovedIfUnused */ false,
        /* forceTreeShaking */ false,
        PartTag.None,
      ),
    ];
    break block;
  }
  const ast = pinned(Ast.fromParts(parts));
  ast.symbols.become(vecFromIterIn<Pinned<AstSymbol>, Pinned<Vec<Pinned<AstSymbol>>>>(symbols));
  return new ParseResult(source.clone(), loader, ast.moved(), { kind: AlreadyBundledKind.None }, /* empty */ false);
}

function parseTextLoader(source: Pinned<Source>, loader: LoaderLoader): Pinned<ParseResult> | null {
  "use cold";
  const expr = Expr.init(pinned(EString.init(cowDeref_U8s(source.contents))), LOC_EMPTY, ownIntoDataStore);
  const stmt = Stmt.alloc(pinned(new ExportDefault(new LocRef(locDefault(), REF_NONE), { kind: StmtOrExprKind.Expr, value: expr })), 0);
  const stmts = allocSliceCopy([stmt]);
  const parts: Lasting<Pinned<Part>[]> = [
    new Part(
      stmts,
      /* scopes */ [],
      /* importRecordIndices */ new Vec<u32>(),
      /* declaredSymbols */ DeclaredSymbolList.default(),
      ArrayHashMap.default2<AstRef, Use, AutoContext, typeof AutoContext>(AutoContext),
      /* importSymbolPropertyUses */ null,
      /* dependencies */ new Vec<Dependency>(),
      /* canBeRemovedIfUnused */ false,
      /* forceTreeShaking */ false,
      PartTag.None,
    ),
  ];
  const ast = pinned(Ast.fromParts(parts));
  const source2 = pinned(source.clone());
  const alreadyBundled: AlreadyBundled = { kind: AlreadyBundledKind.None };
  return new ParseResult(source2.moved(), loader, ast.moved(), alreadyBundled, /* empty */ false);
}

function parseMdLoader(source: Pinned<Source>, loader: LoaderLoader, log: Log): Pinned<ParseResult> | null {
  "use cold";
  const h = renderToHtml(cowDeref_U8s(source.contents));
  if (h instanceof ThrownParserParserError) {
    log.addErrorFmt<Pinned<Source> | null>(null, LOC_EMPTY, "Failed to render markdown to HTML");
    return null;
  }
  let html: Bytes;
  // The rendered HTML is allocated via
  // `arena` (the per-parse arena), so it is freed with the
  // arena. Arena-copy the heap `Box<[u8]>` and let it drop;
  // PORTING.md §Forbidden patterns bars `Box.leak` here.
  html = allocSliceCopy2(h);
  const expr = Expr.init(pinned(EString.init(html)), LOC_EMPTY, ownIntoDataStore);
  const stmt = Stmt.alloc(pinned(new ExportDefault(new LocRef(locDefault(), REF_NONE), { kind: StmtOrExprKind.Expr, value: expr })), 0);
  const stmts = allocSliceCopy([stmt]);
  const parts: Lasting<Pinned<Part>[]> = [
    new Part(
      stmts,
      /* scopes */ [],
      /* importRecordIndices */ new Vec<u32>(),
      /* declaredSymbols */ DeclaredSymbolList.default(),
      ArrayHashMap.default2<AstRef, Use, AutoContext, typeof AutoContext>(AutoContext),
      /* importSymbolPropertyUses */ null,
      /* dependencies */ new Vec<Dependency>(),
      /* canBeRemovedIfUnused */ false,
      /* forceTreeShaking */ false,
      PartTag.None,
    ),
  ];
  const ast = pinned(Ast.fromParts(parts));
  const source2 = pinned(source.clone());
  const alreadyBundled: AlreadyBundled = { kind: AlreadyBundledKind.None };
  return new ParseResult(source2.moved(), loader, ast.moved(), alreadyBundled, /* empty */ false);
}

function parseWasmLoader(
  source: Pinned<Source>,
  loader: LoaderLoader,
  path: Pinned<Path>,
  target: Target,
  log: Log,
): Pinned<ParseResult> | null {
  "use cold";
  if (targetIsBun(target)) {
    if (!source.isWebAssembly()) {
      log.addErrorFmt<Pinned<Source> | null>(null, LOC_EMPTY, `Invalid wasm file "${asUtf8(path.text)}" (missing magic header)`);
      return null;
    }
    return new ParseResult(source.clone(), loader, Ast.emptyIn(), { kind: AlreadyBundledKind.None }, /* empty */ false);
  }
  return null;
}

function parseUnsupportedLoader(loader: LoaderLoader, path: Pinned<Path>): never {
  "use cold";
  // Programmer-error hard crash, NOT a
  // silent `null` (PORTING.md §Forbidden: silent no-op).
  unreachable();
}

/**
 * Map the bundler-local `Target` (options.rs:489) to the lower-tier
 * `Target` consumed by `js_printer::Options`.
 * The two enums are variant-for-variant identical but nominally distinct;
 * they could be collapsed (see lib.rs `pub mod options` shadow note).
 */
function toBundleEnumsTarget(t: Target): Target {
  "use inline";
  switch (t) {
    case Target.Browser:
      return Target.Browser;
    case Target.Bun:
      return Target.Bun;
    case Target.BunMacro:
      return Target.BunMacro;
    case Target.Node:
      return Target.Node;
    default:
      return Target.ServerComponentsSsr;
  }
}

const CSS_MODULE_SUFFIX: Bytes = bytesOf(".module.css");

"use on demand";
"use among threads";
import { Buf, bytesOf64 } from "../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, bytesOf, isSame, isText } from "../../rust/bytes.ts";
import { Ref, caught, failureOf, isSomeAnd, unreachable } from "../../rust/core.ts";
import { displayed, formatted } from "../../rust/formatting.ts";
import { asUtf8 } from "../../rust/highway.ts";
import { type Aim, ToRef, aimed, boxed } from "../../rust/pointers.ts";
import { beginOnce, endOnce } from "../../rust/threads.ts";
import { Vec, pinned, roomy } from "../../rust/vec.ts";
import { Relaxed, addressOfElement, catchUp, ch, letters, u64 } from "dough";
import { Transpiler, toParserJsxPragma, usesIoPool } from "../ahead.ts";
import type { Ast } from "../ast/ast-result.ts";
import { INDEX_INVALID, INDEX_RUNTIME, type Index, indexIsRuntime, u32IntoIndexInt } from "../ast/base.ts";
import { Call, CallKind, CallUnwrap, Dot, EObject, EString, ImportMeta, Missing, OfEString, Undefined } from "../ast/e.ts";
import { type Data as AstExprData, DataKind, Expr } from "../ast/expr.ts";
import { Property, PropertyKind } from "../ast/g.ts";
import type { ImportRecord } from "../ast/import-record.ts";
import {
  type AstRef,
  Data as AstData,
  Kind0,
  LOC_EMPTY,
  Location,
  Log,
  MetadataKind as AstMetadataKind,
  Msg,
  PROPERTY_NONE,
  Source,
  ThrownMsg,
} from "../ast/index.ts";
import {
  Loader,
  SideEffects,
  loaderHandlesEmptyFile,
  loaderIsCss,
  loaderIsJavascriptLike,
  loaderIsJsx,
  loaderIsTypescript,
} from "../ast/loader.ts";
import { DeclaredSymbolList, type Dependency, ExportsKind, Part, PartTag } from "../ast/nodes.ts";
import { ReactCompilerMode, ReplaceableExportKind, ServerComponentsMode, reactCompilerModeIsEnabled } from "../ast/runtime.ts";
import { AstSymbol, type Use } from "../ast/symbol.ts";
import { Target, targetIsBun } from "../ast/target.ts";
import { MetadataKind as AstTsMetadataKind } from "../ast/ts.ts";
import { UseDirective, useDirectiveParse, useDirectiveRange } from "../ast/use-directive.ts";
import { ArenaString } from "../bun-alloc/mimalloc-arena.ts";
import { describedFmt } from "../bun-core/comptime-string-map.ts";
import { ThrownErrorError } from "../bun-core/error.ts";
import { UNWRAP_COMMONJS_TO_ESM } from "../bun-core/feature-flags.ts";
import { ThrownParseIntError, bytesToHexLowerString, parseInt, quote } from "../bun-core/fmt.ts";
import { handleOom, handleOom2, take, xmlParseInc } from "../bun-core/global.ts";
import { isAllWhitespace } from "../bun-core/string/immutable.ts";
import { type Fd, fdUnwrapValid } from "../bun-core/util.ts";
import { ASSET_PREFIX, BuiltInModuleKind, BundleV2, ContentHasher, targetFromHashbang } from "./bundle-v2.ts";
import { BundledAst } from "./bundled-ast.ts";
import { javaScriptParse } from "./cache.ts";
import { QueryKind, UniqueKey } from "./chunk.ts";
import {
  type BundlerErrorError,
  ErrorKind as BundlerErrorErrorKind,
  ThrownBundlerErrorError,
  errorFromExternalError,
  errorFromJsParserErrorError,
  errorFromParsersErrorError,
  errorFromResolverErrorError,
  viaJsParserError,
  viaResolverError,
  viaYamlParseError,
} from "./error.ts";
import { scanImportRecords } from "./index.ts";
import { type BundleOptions, compileModeIsExecutable, compileModeIsStandaloneHtml } from "./options.ts";
import { Worker } from "./thread-pool.ts";
import { ArrayHashMap, AutoContext, type StringSet } from "../collections/array-hash-map.ts";
import { vecFromArenaSlice, vecInitCapacity, vecInitOne } from "../collections/vec-ext.ts";
import { i32TryFromTryFrom, i32TryFromWide } from "../common/answers.ts";
import {
  dropMaybeOwnedFile,
  dropParseTask,
  dropParseTaskResult,
  dropParseTaskStage,
  dropResolverCacheEntryU8s,
  dropWorkerGuard,
} from "../common/members.ts";
import { ownIntoDataStore } from "../common/traits.ts";
import { Config } from "../css/css-modules.ts";
import { MinifyOptions, ParserOptions, StyleSheet } from "../css/css-parser.ts";
import { ThrownErrMinifyErrorKind, ThrownErrParserError } from "../css/error.ts";
import { Targets } from "../css/targets.ts";
import { SystemErrno } from "../errno/linux-errno.ts";
import { CONTEXT_ID_NONE, type ContextId } from "../event-loop/concurrent-task.ts";
import { ThrownJsParserErrorError } from "../js-parser/error.ts";
import { ResultKind } from "../js-parser/index.ts";
import { Options as ParseParseEntryOptions } from "../js-parser/parse/parse-entry.ts";
import {
  Format as ParserFormat,
  Framework as ParserFramework,
  FrameworkServerComponents,
  ReactFastRefresh as ParserReactFastRefresh,
  newLazyExportAst,
  newLazyExportAstImpl,
} from "../js-parser/parser.ts";
import { ThrownParserParserError } from "../md/parser.ts";
import { renderToHtml } from "../md/root.ts";
import { vecFromIterIn } from "../model/alloc.ts";
import { CowKind, cowDeref_U8s } from "../model/alloc/borrow.ts";
import { alloc, allocSliceCopy2 } from "../model/alloc/mimalloc-arena.ts";
import { appendTo } from "../model/ast.ts";
import { FROZEN, type Frozen } from "../model/bundler/bundle-v2/bv2-impl/api.ts";
import { parseWorkerCompileC, postResult, run } from "../model/bundler/parse-task/parse-worker.ts";
import { Split, SplitN } from "../model/core/slice/iter.ts";
import { newOnce } from "../model/core/util.ts";
import { bunThreadingAfterTasks } from "../model/threading.ts";
import { Format as BundleEnumsFormat, ModuleType } from "../options-types/bundle-enums.ts";
import { FACTORY, FRAGMENT, ImportSource, MemberListKind, Pragma, Runtime } from "../options-types/jsx.ts";
import { ThrownParsersErrorError } from "../parsers/error.ts";
import { materialize } from "../parsers/json.ts";
import { JSON5Parser, ThrownExternalError } from "../parsers/json5.ts";
import { tomlParse } from "../parsers/toml.ts";
import { InputEncoding, Options as ParsersXmlOptions, xmlParse } from "../parsers/xml.ts";
import { CyclicAliases, yamlParse } from "../parsers/yaml.ts";
import { Path, extension } from "../paths/index.ts";
import { aliasableBoxAsPtr, detachLifetimeRef, parentRefGet } from "../ptr/index.ts";
import { ErrorKind as ResolverErrorErrorKind, ThrownResolverErrorError, equalsError, errorName } from "../resolver/error.ts";
import type { ByteOrderMark } from "../resolver/fs.ts";
import { resolverImportMetaGlobHost } from "../resolver/import-meta-glob.ts";
import { EXTERNAL_FREE_FUNCTION_NONE, EntryU8s, ExternalFreeFunction, fsReadFileIntoArena, pathLoader } from "../resolver/index.ts";
import { contentsFromPath } from "../resolver/node-fallbacks.ts";
import { type Resolver, moduleTypeFromExt } from "../resolver/resolver.ts";
import {
  type Result as ResolverResultResult,
  resultFlagsEmitDecoratorMetadata,
  resultFlagsExperimentalDecorators,
  resultFlagsUseDefineForClassFields,
} from "../resolver/result.ts";
import { JsonMode } from "../resolver/tsconfig-json.ts";
import { type MaybeOwnedFile, MaybeOwnedFileKind } from "../sys/file.ts";
import { Task } from "../threading/thread-pool.ts";

const USE_CLIENT_IS: Bytes = letters(
  "\"use client\" is not supported yet in a production build unless 'framework.serverComponents.separateSSRGraph' is true",
);

const LOADING_NODE_FILES: Bytes = letters('Loading .node files won\'t work in the browser. Make sure to set target to "bun" or "node"');

const GET_CODE_FOR_PARSE_TASK_WITHOUT_PLUGINS_TABLE: Inline<Lasting<ByteOrderMark[]>, 23> = [
  1, 1, 1, 1, 1, 0, 1, 1, 1, 0, 0, 0, 0, 1, 1, 0, 0, 1, 1, 1, 1, 1, 0,
];

export const enum ContentsOrFdKind {
  Fd,
  Contents,
}
export type ContentsOrFd =
  | { readonly kind: ContentsOrFdKind.Fd; readonly dir: Fd; readonly file: Fd }
  | { readonly kind: ContentsOrFdKind.Contents; readonly value: Bytes };

/** `'a` is the bundle's arena lifetime. A worker sees a `ParseTask<'static>` (see `taskCallback`). */
export class ParseTask {
  constructor(
    readonly path: Inline<Pinned<Path>>,
    public secondaryPathForCommonjsInterop: Pinned<Path> | null,
    public contentsOrFd: ContentsOrFd,
    public externalFreeFunction: ExternalFreeFunction,
    public sideEffects: SideEffects,
    public loader: Loader | null,
    readonly jsx: Inline<Pinned<Pragma>>,
    public sourceIndex: Index,
    readonly task: Inline<Pinned<Task>>,
    readonly ioTask: Inline<Pinned<Task>>,
    public stage: ParseTaskStage,
    public knownTarget: Target,
    public moduleType: ModuleType,
    readonly emitDecoratorMetadata: boolean,
    readonly experimentalDecorators: boolean,
    readonly useDefineForClassFields: boolean,
    public ctx: BundleV2 | null,
    readonly packageVersion: Bytes,
    readonly packageName: Bytes,
    public isEntryPoint: boolean,
    /** The import of this HTML file waits for the onLoad plugins: see `BundleV2.htmlImportAfterOnLoad`. */
    public onLoadDecidesHtmlImport: boolean,
  ) {}

  [Symbol.dispose](this: ParseTask): void {
    "use inline";
    dropParseTask(this);
  }

  /**
   * Shared borrow of the owning `BundleV2`. Use a copy of `ctx` where a
   * function-local borrow is enough.
   *
   * # Panics
   *
   * If `ctx` is `null`.
   */
  getCtx(): BundleV2 {
    return detachLifetimeRef<BundleV2>(parentRefGet(this.ctx!));
  }

  static init(resolveResult: Pinned<ResolverResultResult>, path: Pinned<Path>, sourceIndex: Index, ctx: BundleV2): ParseTask {
    const pj = resolveResult.packageJson;
    let packageName: Bytes;
    let packageVersion: Bytes;
    if (pj !== null) {
      packageName = pj.name;
      packageVersion = pj.version;
    } else {
      packageName = NOTHING;
      packageVersion = NOTHING;
    }
    const ctxRef = ctx;
    const knownTarget = parentRefGet(ctxRef).transpiler.options.target;
    // D042: resolver-side and bundler-side `jsx::Pragma` are the SAME
    // nominal type (`Pragma`). Preserves
    // jsxImportSource/runtime/etc. from tsconfig.json.
    // defaults:
    return new ParseTask(
      path.copy(),
      /* secondaryPathForCommonjsInterop */ null,
      { kind: ContentsOrFdKind.Fd, dir: resolveResult.dirnameFd, file: resolveResult.fileFd },
      EXTERNAL_FREE_FUNCTION_NONE,
      resolveResult.primarySideEffectsData,
      /* loader */ null,
      resolveResult.jsx.clone(),
      sourceIndex,
      new Task(taskCallback),
      new Task(ioTaskCallback),
      { kind: ParseTaskStageKind.NeedsSourceCode },
      knownTarget,
      resolveResult.moduleType,
      resultFlagsEmitDecoratorMetadata(resolveResult.flags),
      resultFlagsExperimentalDecorators(resolveResult.flags),
      resultFlagsUseDefineForClassFields(resolveResult.flags),
      ctxRef,
      packageVersion,
      packageName,
      /* isEntryPoint */ false,
      /* onLoadDecidesHtmlImport */ false,
    );
  }

  /**
   * Re-export of `parse_worker::getRuntimeSource` as an associated fn so
   * callers can spell it `ParseTask.getRuntimeSource`.
   */
  static getRuntimeSource(target: Target): RuntimeSource {
    return getRuntimeSource(target);
  }

  static default(): ParseTask {
    return new ParseTask(
      Path.init(NOTHING),
      /* secondaryPathForCommonjsInterop */ null,
      { kind: ContentsOrFdKind.Contents, value: NOTHING },
      EXTERNAL_FREE_FUNCTION_NONE,
      SideEffects.HasSideEffects,
      /* loader */ null,
      /* jsx */ Pragma.default().moved(),
      /* sourceIndex */ INDEX_INVALID,
      new Task(taskCallback),
      new Task(ioTaskCallback),
      { kind: ParseTaskStageKind.NeedsSourceCode },
      Target.Browser,
      ModuleType.Unknown,
      /* emitDecoratorMetadata */ false,
      /* experimentalDecorators */ false,
      /* useDefineForClassFields */ true,
      /* ctx */ null,
      /* packageVersion */ NOTHING,
      /* packageName */ NOTHING,
      /* isEntryPoint */ false,
      /* onLoadDecidesHtmlImport */ false,
    );
  }
}

export const enum ParseTaskStageKind {
  NeedsSourceCode,
  NeedsParse,
}
export type ParseTaskStage =
  | { readonly kind: ParseTaskStageKind.NeedsSourceCode }
  | { readonly kind: ParseTaskStageKind.NeedsParse; readonly value: Pinned<EntryU8s> };

/** The information returned to the Bundler thread when a parse finishes. */
export class Result implements Value {
  constructor(
    readonly ctx: BundleV2,
    public value: ResultValue,
    public fileToWatch: MaybeOwnedFile | null,
    readonly headersToWatch: Inline<Pinned<Vec<Pinned<Buf>>>>,
    /**
     * This is used for native onBeforeParsePlugins to store
     * a function pointer and context pointer to free the
     * returned source code by the plugin. After `value`, which may borrow it.
     */
    public external: ExternalFreeFunction,
  ) {}

  static get TAG(): 8 {
    return 8;
  }

  /** The VM that runs the bundle is going: the result goes to nobody. */
  static releaseUnrun(self: Pinned<Result>): void {
    "use inline";
    try {
      return;
    } finally {
      dropParseTaskResult(self);
    }
  }

  /** A step of the bundle. */
  context(this: Pinned<Result>): ContextId {
    return CONTEXT_ID_NONE;
  }
}

export const enum ResultValueKind {
  Success,
  Err,
  Empty,
}
export type ResultValue =
  | { readonly kind: ResultValueKind.Success; readonly value: Pinned<Success> }
  | { readonly kind: ResultValueKind.Err; readonly value: ResultError }
  | { readonly kind: ResultValueKind.Empty; readonly sourceIndex: Index };

export function resultValueSourceIndex(self: ResultValue): u32 {
  switch (self.kind) {
    case ResultValueKind.Empty:
      return self.sourceIndex;
    case ResultValueKind.Err:
      return self.value.sourceIndex;
    case ResultValueKind.Success:
      return self.value.source.index;
  }
}

export class Success implements Value {
  constructor(
    readonly ast: Inline<Pinned<BundledAst>>,
    readonly stylesheet: Pinned<StyleSheet> | null,
    readonly source: Inline<Pinned<Source>>,
    readonly log: Log,
    readonly useDirective: UseDirective,
    readonly sideEffects: SideEffects,
    /** Used by "file" loader files. */
    readonly uniqueKeyForAdditionalFile: Bytes,
    /** Used by "file" loader files. */
    readonly contentHashForAdditionalFile: u64,
    readonly loader: Loader,
    /** The package name from package.json, used for barrel optimization. */
    readonly packageName: Bytes,
    /** Set for a "use client" file, which is parsed once more for another graph. */
    public clientCopyOptions: Gc<Ref<TsconfigOptions>> | null,
  ) {}
}

/** The options of one file that its tsconfig.json decides. */
export class TsconfigOptions implements Value {
  constructor(
    readonly jsx: Pinned<Pragma>,
    readonly emitDecoratorMetadata: boolean,
    readonly experimentalDecorators: boolean,
    readonly useDefineForClassFields: boolean,
  ) {}

  static default(): TsconfigOptions {
    return new TsconfigOptions(
      /* jsx */ Pragma.default(),
      /* emitDecoratorMetadata */ false,
      /* experimentalDecorators */ false,
      /* useDefineForClassFields */ true,
    );
  }
}

export class ResultError implements Value {
  constructor(
    readonly err: BundlerErrorError,
    readonly step: Step,
    readonly log: Log,
    readonly target: Target,
    readonly sourceIndex: Index,
  ) {}
}

export const enum Step {
  Pending,
  Parse,
  Resolve,
}

export function ioTaskCallback(task: Pinned<Task> | null): void {
  const parseTask = take(task!.owner as ParseTask);
  let parseTaskLives = true;
  try {
    // Teardown waits for this callback (`wait_for_io_tasks`), so the bundle is live.
    const ctx = parseTask.ctx!;
    const pool = parentRefGet(ctx).graph.pool;
    parseTaskLives = false;
    runFromThreadPool(parseTask);
    return;
  } finally {
    if (parseTaskLives) dropParseTask(parseTask);
  }
}

export function taskCallback(task: Pinned<Task> | null): void {
  "use inline";
  const parseTask = take(task!.owner as ParseTask);
  runFromThreadPool(parseTask);
}

class RuntimeSource implements Value {
  constructor(
    readonly parseTask: ParseTask,
    readonly source: Pinned<Source>,
  ) {}
}

const RUNTIME_REQUIRE_BUN: string = "export var __require = import.meta.require;";

const RUNTIME_REQUIRE_NODE: string =
  'import { createRequire } from "node:module";\nexport var __require = /* @__PURE__ */ createRequire(import.meta.url);\n';

const RUNTIME_REQUIRE_OTHER: string =
  "export var __require = /* @__PURE__ */ (x =>\n  typeof require !== 'undefined' ? require :\n  typeof Proxy !== 'undefined' ? new Proxy(x, {\n    get: (a, b) => (typeof require !== 'undefined' ? require : a)[b]\n  }) : x\n)(function (x) {\n  if (typeof require !== 'undefined') return require.apply(this, arguments)\n  throw Error('Dynamic require of \"' + x + '\" is not supported')\n});\n";

const RUNTIME_PRELOAD_BROWSER: string =
  "\nvar __chunkGraphs, __chunkSeen, __chunkNonce;\nexport var __preload = (id, seenOnly) => {\n  for (var [base, graph, ids] of __chunkGraphs || [])\n    for (var stack = [id], g = globalThis, d = g.document, head, j, node, k, link; (j = stack.pop()); )\n      if (!__chunkSeen[j] && (node = graph[j])) {\n        __chunkSeen[j] = 1;\n        for (k = 1; k < node.length; k++) stack.push(ids[node[k]]);\n        if (!seenOnly && j !== id && (head = d && d.head)) {\n          if (__chunkNonce === void 0)\n            __chunkNonce = ((k = d.querySelector('meta[property=csp-nonce]')) && (k.nonce || k.getAttribute('nonce'))) || '';\n          link = d.createElement('link');\n          link.rel = 'modulepreload';\n          link.crossOrigin = '';\n          if (__chunkNonce) link.nonce = __chunkNonce;\n          link.href = new g.URL(node[0], base);\n          head.appendChild(link);\n        }\n      }\n};\nexport var __chunks = (base, ids, nodes, entry) => {\n  for (var graph = {}, i = 0; i < ids.length; i++) graph[ids[i]] = nodes[i];\n  (__chunkGraphs ||= []).push([base, graph, ids]);\n  __chunkSeen ||= {};\n  __preload(ids[entry], 1);\n};\n";

const RUNTIME_USING_BUN: string =
  "export var __using = (stack, value, async) => {\n  if (value != null) {\n    if (typeof value !== 'object' && typeof value !== 'function') throw TypeError('Object expected to be assigned to \"using\" declaration')\n    let dispose\n    if (async) dispose = value[Symbol.asyncDispose]\n    if (dispose === void 0) dispose = value[Symbol.dispose]\n    if (typeof dispose !== 'function') throw TypeError('Object not disposable')\n    stack.push([async, dispose, value])\n  } else if (async) {\n    stack.push([async])\n  }\n  return value\n}\n\nexport var __callDispose = (stack, error, hasError) => {\n  let fail = e => error = hasError ? new SuppressedError(e, error, 'An error was suppressed during disposal') : (hasError = true, e)\n    , next = (it) => {\n      while (it = stack.pop()) {\n        try {\n          var result = it[1] && it[1].call(it[2])\n          if (it[0]) return Promise.resolve(result).then(next, (e) => (fail(e), next()))\n        } catch (e) {\n          fail(e)\n        }\n      }\n      if (hasError) throw error\n    }\n  return next()\n}\n";

const RUNTIME_USING_OTHER: string =
  "var __dispose = Symbol.dispose || /* @__PURE__ */ Symbol.for('Symbol.dispose');\nvar __asyncDispose =  Symbol.asyncDispose || /* @__PURE__ */ Symbol.for('Symbol.asyncDispose');\n\nexport var __using = (stack, value, async) => {\n  if (value != null) {\n    if (typeof value !== 'object' && typeof value !== 'function') throw TypeError('Object expected to be assigned to \"using\" declaration')\n    var dispose\n    if (async) dispose = value[__asyncDispose]\n    if (dispose === void 0) dispose = value[__dispose]\n    if (typeof dispose !== 'function') throw TypeError('Object not disposable')\n    stack.push([async, dispose, value])\n  } else if (async) {\n    stack.push([async])\n  }\n  return value\n}\n\nexport var __callDispose = (stack, error, hasError) => {\n  var E = typeof SuppressedError === 'function' ? SuppressedError :\n    function (e, s, m, _) { return _ = Error(m), _.name = 'SuppressedError', _.error = e, _.suppressed = s, _ },\n    fail = e => error = hasError ? new E(e, error, 'An error was suppressed during disposal') : (hasError = true, e),\n    next = (it) => {\n      while (it = stack.pop()) {\n        try {\n          var result = it[1] && it[1].call(it[2])\n          if (it[0]) return Promise.resolve(result).then(next, (e) => (fail(e), next()))\n        } catch (e) {\n          fail(e)\n        }\n      }\n      if (hasError) throw error\n    }\n  return next()\n}\n";

function getRuntimeSourceComptime(target: Target): RuntimeSource {
  // The runtime module is the shared `runtime.js` body plus a per-target
  // `__require`/`__using` tail. Concatenating at compile time would embed
  // four copies of the 13 KB body, so each variant is assembled once on
  // first use instead.
  let variant: Variant;
  switch (target) {
    case Target.Bun:
      variant = Variant.Bun;
      break;
    case Target.BunMacro:
      variant = Variant.BunMacro;
      break;
    case Target.Node:
      variant = Variant.Node;
      break;
    default:
      variant = Variant.Other;
  }
  if (SOURCES[variant] === null) {
    const turn = beginOnce(addressOfElement(SOURCES, variant));
    try {
      if (SOURCES[variant] === null) {
        SOURCES[variant] = null;
        let require: string;
        let using: string;
        let preload: string;
        switch (variant) {
          case Variant.Bun:
            require = RUNTIME_REQUIRE_BUN;
            using = RUNTIME_USING_BUN;
            preload = "";
            break;
          case Variant.BunMacro:
            require = RUNTIME_REQUIRE_BUN;
            using = RUNTIME_USING_OTHER;
            preload = "";
            break;
          case Variant.Node:
            require = RUNTIME_REQUIRE_NODE;
            using = RUNTIME_USING_OTHER;
            preload = "";
            break;
          default:
            require = RUNTIME_REQUIRE_OTHER;
            using = RUNTIME_USING_OTHER;
            preload = RUNTIME_PRELOAD_BROWSER;
            break;
        }
        const buffer = pinned(
          Buf.ofText(
            [
              '// Since runtime.js loads first in the bundler, Ref.none will point at this\n// value. And since it isnt exported, it will always be tree-shaken away.\nvar __INVALID__REF__;\n\n// This ordering is deliberate so that the printer optimizes\n// them into a single destructuring assignment.\nvar __create = Object.create;\nvar __descs = Object.getOwnPropertyDescriptors;\nvar __getProtoOf = Object.getPrototypeOf;\nvar __defProp = Object.defineProperty;\nvar __getOwnPropNames = Object.getOwnPropertyNames;\nvar __getOwnPropDesc = Object.getOwnPropertyDescriptor;\nvar __hasOwnProp = Object.prototype.hasOwnProperty;\n\n// Shared getter/setter functions: .bind(obj, key) avoids creating a closure\n// and JSLexicalEnvironment per property. BoundFunction is much cheaper.\n// Must be regular functions (not arrows) so .bind() can set `this`.\nfunction __accessProp(key) {\n  return this[key];\n}\n\n// This is used to implement "export * from" statements. It copies properties\n// from the imported module to the current module\'s ESM export object. If the\n// current module is an entry point and the target format is CommonJS, we\n// also copy the properties to "module.exports" in addition to our module\'s\n// internal ESM export object.\nexport var __reExport = (target, mod, secondTarget) => {\n  // An external CommonJS re-export target may set "module.exports" to null,\n  // undefined, or a primitive; only objects and functions have named exports.\n  var keys = (mod && typeof mod === "object") || typeof mod === "function" ? __getOwnPropNames(mod) : [];\n  for (let key of keys)\n    if (!__hasOwnProp.call(target, key) && key !== "default")\n      __defProp(target, key, {\n        get: __accessProp.bind(mod, key),\n        enumerable: true,\n      });\n\n  if (secondTarget) {\n    for (let key of keys)\n      if (!__hasOwnProp.call(secondTarget, key) && key !== "default")\n        __defProp(secondTarget, key, {\n          get: __accessProp.bind(mod, key),\n          enumerable: true,\n        });\n\n    return secondTarget;\n  }\n};\n\n/*__PURE__*/\nvar __toESMCache_node;\n/*__PURE__*/\nvar __toESMCache_esm;\n\n// Converts the module from CommonJS to ESM. "default" is "module.exports",\n// except outside node mode when "__esModule" is truthy and the module has its\n// own "default" property. `bun run` uses the same rule.\nexport var __toESM = (mod, isNodeMode, target) => {\n  var canCache = mod != null && typeof mod === "object";\n  if (canCache) {\n    var cache = isNodeMode ? (__toESMCache_node ??= new WeakMap()) : (__toESMCache_esm ??= new WeakMap());\n    var cached = cache.get(mod);\n    if (cached) return cached;\n  }\n  target = mod != null ? __create(__getProtoOf(mod)) : {};\n  const to =\n    isNodeMode || !mod || !mod.__esModule || !__hasOwnProp.call(mod, "default")\n      ? __defProp(target, "default", { value: mod, enumerable: true })\n      : target;\n\n  // A CommonJS module may legitimately set "module.exports" to null,\n  // undefined, or a primitive; only objects and functions have named exports.\n  if ((mod && typeof mod === "object") || typeof mod === "function")\n    for (let key of __getOwnPropNames(mod))\n      if (!__hasOwnProp.call(to, key))\n        __defProp(to, key, {\n          get: __accessProp.bind(mod, key),\n          enumerable: true,\n        });\n\n  if (canCache) cache.set(mod, to);\n  return to;\n};\n\n// Converts the module from ESM to CommonJS. This clones the input module\n// object with the addition of a non-enumerable "__esModule" property set\n// to "true", which overwrites any existing export named "__esModule".\nexport var __toCommonJS = from => {\n  var entry = (__moduleCache ??= new WeakMap()).get(from),\n    desc;\n  if (entry) return entry;\n  entry = __defProp({}, "__esModule", { value: true });\n  if ((from && typeof from === "object") || typeof from === "function")\n    for (var key of __getOwnPropNames(from))\n      if (!__hasOwnProp.call(entry, key))\n        __defProp(entry, key, {\n          get: __accessProp.bind(from, key),\n          enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable,\n        });\n  __moduleCache.set(from, entry);\n  return entry;\n};\n/*__PURE__*/\nvar __moduleCache;\n\n// When you do know the module is CJS\nexport var __commonJS = (cb, mod) => () => (mod || cb((mod = { exports: {} }).exports, mod), mod.exports);\n\nexport var __name = (target, name) => {\n  Object.defineProperty(target, "name", {\n    value: name,\n    enumerable: false,\n    configurable: true,\n  });\n\n  return target;\n};\n\n// ESM export -> CJS export\n// except, writable incase something re-exports\n// (`deprecatedNamespaceObjectSetters`; `__exportGetters` replaces this in 1.5)\nvar __returnValue = v => v;\nfunction __exportSetter(name, newValue) {\n  this[name] = __returnValue.bind(null, newValue);\n}\n\nexport var __export = /* @__PURE__ */ (target, all) => {\n  for (var name in all)\n    __defProp(target, name, {\n      get: all[name],\n      enumerable: true,\n      configurable: true,\n      set: __exportSetter.bind(all, name),\n    });\n};\n\nexport var __exportGetters = /* @__PURE__ */ (target, all) => {\n  for (var name in all)\n    __defProp(target, name, {\n      get: all[name],\n      enumerable: true,\n      configurable: true,\n    });\n};\n\nfunction __exportValueSetter(name, newValue) {\n  this[name] = newValue;\n}\n\nexport var __exportValue = (target, all) => {\n  for (var name in all) {\n    __defProp(target, name, {\n      get: __accessProp.bind(all, name),\n      set: __exportValueSetter.bind(all, name),\n      enumerable: true,\n      configurable: true,\n    });\n  }\n};\n\nexport var __exportDefault = (target, value) => {\n  __defProp(target, "default", {\n    get: () => value,\n    set: newValue => (value = newValue),\n    enumerable: true,\n    configurable: true,\n  });\n};\n\nfunction __hasAnyProps(obj) {\n  for (let key in obj) return true;\n  return false;\n}\n\nfunction __mergeDefaultProps(props, defaultProps) {\n  var result = __create(defaultProps, __descs(props));\n\n  for (let key in defaultProps) {\n    if (result[key] !== undefined) continue;\n\n    result[key] = defaultProps[key];\n  }\n  return result;\n}\nexport var __merge = (props, defaultProps) => {\n  return !__hasAnyProps(defaultProps)\n    ? props\n    : !__hasAnyProps(props)\n      ? defaultProps\n      : __mergeDefaultProps(props, defaultProps);\n};\n\nexport var __legacyDecorateClassTS = function (decorators, target, key, desc) {\n  var c = arguments.length,\n    r = c < 3 ? target : desc === null ? (desc = Object.getOwnPropertyDescriptor(target, key)) : desc,\n    d;\n  if (typeof Reflect === "object" && typeof Reflect.decorate === "function")\n    r = Reflect.decorate(decorators, target, key, desc);\n  else\n    for (var i = decorators.length - 1; i >= 0; i--)\n      if ((d = decorators[i])) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;\n  return (c > 3 && r && Object.defineProperty(target, key, r), r);\n};\n\nexport var __legacyDecorateParamTS = (index, decorator) => (target, key) => decorator(target, key, index);\n\nexport var __legacyMetadataTS = (k, v) => {\n  if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);\n};\n\n// Internal helpers for ES decorators\nvar __knownSymbol = (name, symbol) => ((symbol = Symbol[name]) ? symbol : Symbol.for("Symbol." + name));\nvar __typeError = msg => {\n  throw TypeError(msg);\n};\nvar __defNormalProp = (obj, key, value) =>\n  key in obj\n    ? __defProp(obj, key, { enumerable: true, configurable: true, writable: true, value })\n    : (obj[key] = value);\n\n// ES decorator helpers\nexport var __publicField = (obj, key, value) => __defNormalProp(obj, typeof key !== "symbol" ? key + "" : key, value);\nvar __accessCheck = (obj, member, msg) => member.has(obj) || __typeError("Cannot " + msg);\nexport var __privateIn = (member, obj) =>\n  Object(obj) !== obj ? __typeError(\'Cannot use the "in" operator on this value\') : member.has(obj);\nexport var __privateGet = (obj, member, getter) => (\n  __accessCheck(obj, member, "read from private field"),\n  getter ? getter.call(obj) : member.get(obj)\n);\nexport var __privateAdd = (obj, member, value) =>\n  member.has(obj)\n    ? __typeError("Cannot add the same private member more than once")\n    : member instanceof WeakSet\n      ? member.add(obj)\n      : member.set(obj, value);\nexport var __privateSet = (obj, member, value, setter) => (\n  __accessCheck(obj, member, "write to private field"),\n  setter ? setter.call(obj, value) : member.set(obj, value),\n  value\n);\nexport var __privateMethod = (obj, member, method) => (__accessCheck(obj, member, "access private method"), method);\n\nexport var __decoratorStart = base => [, , , __create(base?.[__knownSymbol("metadata")] ?? null)];\nvar __decoratorStrings = ["class", "method", "getter", "setter", "accessor", "field", "value", "get", "set"];\nvar __expectFn = fn => (fn !== void 0 && typeof fn !== "function" ? __typeError("Function expected") : fn);\nvar __decoratorContext = (kind, name, done, metadata, fns) => ({\n  kind: __decoratorStrings[kind],\n  name,\n  metadata,\n  addInitializer: fn => (done._ ? __typeError("Already initialized") : fns.push(__expectFn(fn || null))),\n});\nexport var __decoratorMetadata = (array, target) => __defNormalProp(target, __knownSymbol("metadata"), array[3]);\nexport var __runInitializers = (array, flags, self, value) => {\n  for (var i = 0, fns = array[flags >> 1], n = fns && fns.length; i < n; i++)\n    flags & 1 ? fns[i].call(self) : (value = fns[i].call(self, value));\n  return value;\n};\nexport var __decorateElement = (array, flags, name, decorators, target, extra) => {\n  var fn,\n    it,\n    done,\n    ctx,\n    access,\n    k = flags & 7,\n    s = !!(flags & 8),\n    p = !!(flags & 16);\n  var j = k > 3 ? array.length + 1 : k ? (s ? 1 : 2) : 0,\n    key = __decoratorStrings[k + 5];\n  var initializers = k > 3 && (array[j - 1] = []),\n    extraInitializers = array[j] || (array[j] = []);\n  var desc =\n    k &&\n    (!p && !s && (target = target.prototype),\n    k < 5 &&\n      (k > 3 || !p) &&\n      __getOwnPropDesc(\n        k < 4\n          ? target\n          : {\n              get [name]() {\n                return __privateGet(this, extra);\n              },\n              set [name](x) {\n                __privateSet(this, extra, x);\n              },\n            },\n        name,\n      ));\n  k ? p && k < 4 && __name(extra, (k > 2 ? "set " : k > 1 ? "get " : "") + name) : __name(target, name);\n\n  for (var i = decorators.length - 1; i >= 0; i--) {\n    ctx = __decoratorContext(k, name, (done = {}), array[3], extraInitializers);\n\n    if (k) {\n      ((ctx.static = s),\n        (ctx.private = p),\n        (access = ctx.access = { has: p ? x => __privateIn(target, x) : x => name in x }));\n      if (k ^ 3)\n        access.get = p\n          ? x => (k ^ 1 ? __privateGet : __privateMethod)(x, target, k ^ 4 ? extra : desc.get)\n          : x => x[name];\n      if (k > 2)\n        access.set = p ? (x, y) => __privateSet(x, target, y, k ^ 4 ? extra : desc.set) : (x, y) => (x[name] = y);\n    }\n\n    it = (0, decorators[i])(\n      k ? (k < 4 ? (p ? extra : desc[key]) : k > 4 ? void 0 : { get: desc.get, set: desc.set }) : target,\n      ctx,\n    );\n    done._ = 1;\n\n    if (k ^ 4 || it === void 0)\n      __expectFn(it) && (k > 4 ? initializers.unshift(it) : k ? (p ? (extra = it) : (desc[key] = it)) : (target = it));\n    else if (typeof it !== "object" || it === null) __typeError("Object expected");\n    else\n      (__expectFn((fn = it.get)) && (desc.get = fn),\n        __expectFn((fn = it.set)) && (desc.set = fn),\n        __expectFn((fn = it.init)) && initializers.unshift(fn));\n  }\n\n  return (\n    k || __decoratorMetadata(array, target),\n    desc && __defProp(target, name, desc),\n    p ? (k ^ 4 ? extra : desc) : target\n  );\n};\n\n// A module whose evaluation threw throws the same error on every later import.\nexport var __esm = (fn, res, err) => () => {\n  if (fn)\n    try {\n      res = fn((fn = 0));\n    } catch (e) {\n      err = [e];\n    }\n  if (err) throw err[0];\n  return res;\n};\n\n// This is used for JSX inlining with React.\nexport var $$typeof = /* @__PURE__ */ Symbol.for("react.element");\n\nexport var __jsonParse = /* @__PURE__ */ a => JSON.parse(a);\n\nexport var __promiseAll = args => Promise.all(args);\n\n// ASCII-only output escapes the non-ASCII text of a template literal, which is right for `strings` and wrong for\n// `strings.raw`. `strings` is the engine\'s template object of the escaped text: one for each place in the source.\nvar __rawTemplates;\nexport var __rawTemplate = raw => strings => {\n  var template = (__rawTemplates ??= new WeakMap()).get(strings);\n  if (!template) {\n    template = Object.freeze(__defProp(strings.slice(), "raw", { value: Object.freeze(raw) }));\n    __rawTemplates.set(strings, template);\n  }\n  return template;\n};\n\n// React Compiler memo-cache slot sentinels.\nexport var __MEMO_CACHE_SENTINEL = /* @__PURE__ */ Symbol.for("react.memo_cache_sentinel");\nexport var __EARLY_RETURN_SENTINEL = /* @__PURE__ */ Symbol.for("react.early_return_sentinel");\n\n// The namespace of a CommonJS module whose `exports.x = ...` were lifted to\n// bindings stands in for `module.exports`: a write through it assigns the\n// binding, so every importer sees it.\nexport var __exportCjs = /* @__PURE__ */ (target, getters, setters) => {\n  for (var name in getters)\n    __defProp(target, name, {\n      get: getters[name],\n      set: setters[name],\n      enumerable: true,\n      configurable: true,\n    });\n};\n',
              require,
              using,
              preload,
            ].join(""),
          ),
        );
        SOURCES[variant] = buffer.bytes();
      }
    } finally {
      endOnce(turn);
    }
  }
  catchUp();
  const runtimeCode = SOURCES[variant]!;
  // defaults:
  const parseTask = new ParseTask(
    Path.initWithNamespace(letters("runtime"), letters("bun:runtime")),
    /* secondaryPathForCommonjsInterop */ null,
    { kind: ContentsOrFdKind.Contents, value: runtimeCode },
    EXTERNAL_FREE_FUNCTION_NONE,
    SideEffects.NoSideEffectsPureData,
    Loader.Js,
    new Pragma(
      { kind: MemberListKind.Static, value: FACTORY },
      { kind: MemberListKind.Static, value: FRAGMENT },
      Runtime.Automatic,
      ImportSource.default().moved(),
      /* classicImportSource */ { kind: CowKind.Borrowed, value: letters("react") },
      /* packageName */ { kind: CowKind.Borrowed, value: letters("react") },
      /* development */ true,
      /* parse */ false,
      /* sideEffects */ false,
    ),
    /* sourceIndex */ INDEX_RUNTIME,
    new Task(taskCallback),
    new Task(ioTaskCallback),
    { kind: ParseTaskStageKind.NeedsSourceCode },
    target,
    ModuleType.Unknown,
    /* emitDecoratorMetadata */ false,
    /* experimentalDecorators */ false,
    /* useDefineForClassFields */ true,
    /* ctx */ null,
    /* packageVersion */ NOTHING,
    /* packageName */ NOTHING,
    /* isEntryPoint */ false,
    /* onLoadDecidesHtmlImport */ false,
  );
  let parseTaskLives = true;
  try {
    // `Source.index` is `Index` (newtype `u32`),
    // distinct from `Index`. Runtime source is index 0.
    const source = pinned(
      new Source(
        new Path(
          /* pretty */ NOTHING,
          /* text */ letters("runtime"),
          /* namespace */ letters("bun:runtime"),
          /* isDisabled */ false,
          /* isSymlink */ false,
        ),
        /* contents */ { kind: CowKind.Borrowed, value: runtimeCode },
        /* identifierName */ { kind: CowKind.Borrowed, value: NOTHING },
        INDEX_RUNTIME,
      ),
    );
    parseTaskLives = false;
    return new RuntimeSource(parseTask, source);
  } finally {
    if (parseTaskLives) dropParseTask(parseTask);
  }
}

const enum Variant {
  Bun,
  BunMacro,
  Node,
  Other,
}

const SOURCES: Lasting<(Bytes | null)[]> = [newOnce<Bytes>(), newOnce<Bytes>(), newOnce<Bytes>(), newOnce<Bytes>()];

function getRuntimeSource(target: Target): RuntimeSource {
  return getRuntimeSourceComptime(target);
}

function getEmptyCssAst(
  log: Log,
  transpiler: Transpiler | null,
  opts: Pinned<ParseParseEntryOptions>,
  source: Pinned<Source>,
  stylesheet: Ref<Pinned<StyleSheet> | null>,
): BundledAst {
  stylesheet.value = StyleSheet.empty();
  const root = Expr.init(EObject.default2(), 0, ownIntoDataStore);
  const define = transpiler!.options.define;
  const via$bundlerErrorErrorFromJsParserErrorError$ThrownJsParserErrorError2: Pinned<Ast> | null = viaJsParserError(() =>
    newLazyExportAst(define, opts, log, root, source, NOTHING),
  );
  if (via$bundlerErrorErrorFromJsParserErrorError$ThrownJsParserErrorError2 === null) {
    throw new ThrownBundlerErrorError({ kind: BundlerErrorErrorKind.ParserError });
  }
  return BundledAst.init(via$bundlerErrorErrorFromJsParserErrorError$ThrownJsParserErrorError2);
}

function getEmptyAst<RootType extends { intoDataStore(): AstExprData }, RootTypeClass extends { default2(): RootType }>(
  log: Log,
  transpiler: Transpiler | null,
  opts: Pinned<ParseParseEntryOptions>,
  source: Pinned<Source>,
  classOfRootType: RootTypeClass,
): BundledAst {
  const root = Expr.init(classOfRootType.default2(), LOC_EMPTY, ownIntoDataStore);
  const define = transpiler!.options.define;
  const via$bundlerErrorErrorFromJsParserErrorError$ThrownJsParserErrorError2: Pinned<Ast> | null = viaJsParserError(() =>
    newLazyExportAst(define, opts, log, root, source, NOTHING),
  );
  if (via$bundlerErrorErrorFromJsParserErrorError$ThrownJsParserErrorError2 === null) {
    throw new ThrownBundlerErrorError({ kind: BundlerErrorErrorKind.ParserError });
  }
  return BundledAst.init(via$bundlerErrorErrorFromJsParserErrorError$ThrownJsParserErrorError2);
}

class FileLoaderHash implements Value {
  constructor(
    public key: Bytes,
    public contentHash: u64,
  ) {}

  become(this: Pinned<FileLoaderHash>, other: FileLoaderHash): void {
    this.key = other.key;
    this.contentHash = other.contentHash;
  }
}

/** Returns the unique key the printer replaces with the asset's final path. */
function registerEmbeddedAsset(source: Pinned<Source>, uniqueKeyPrefix: u64, uniqueKeyForAdditionalFile: Pinned<FileLoaderHash>): Bytes {
  const buf = ArenaString.newIn();
  buf.writeStr(displayed(new UniqueKey(uniqueKeyPrefix, QueryKind.Asset, source.index)))!;
  const uniqueKey = bytesNear(buf.intoBumpStr());
  uniqueKeyForAdditionalFile.become(new FileLoaderHash(uniqueKey, ContentHasher.run(cowDeref_U8s(source.contents))));
  return uniqueKey;
}

/**
 * `require("<unique key>")`. Unlike `import.meta.require`, the call target
 * prints per output format, so `--bytecode` (CommonJS) can compile it.
 */
function requireEmbeddedAsset(uniqueKey: Bytes): Expr {
  const importPath = Expr.init(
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
    0,
    ownIntoDataStore,
  );
  const target = new Expr(0, { kind: DataKind.ERequireCallTarget });
  const args = pinned(vecFromArenaSlice([importPath]));
  return Expr.init(
    pinned(
      new Call(
        target,
        args.moved(),
        /* optionalChain */ null,
        CallKind.AsPrinted,
        /* closeParenLoc */ LOC_EMPTY,
        /* canBeUnwrappedIfUnused */ CallUnwrap.Never,
        /* wasJsxElement */ false,
      ),
    ),
    0,
    ownIntoDataStore,
  );
}

function requireEmbeddedC(uniqueKey: Bytes): Expr {
  const key = Expr.init(
    pinned(
      new EString(
        /* data */ letters("type"),
        /* next */ null,
        /* end */ null,
        /* ropeLen */ 0,
        /* preferTemplate */ false,
        /* isUtf16 */ false,
        /* tomlDatetime */ null,
      ),
    ),
    0,
    ownIntoDataStore,
  );
  const value = Expr.init(
    pinned(
      new EString(
        /* data */ letters("c"),
        /* next */ null,
        /* end */ null,
        /* ropeLen */ 0,
        /* preferTemplate */ false,
        /* isUtf16 */ false,
        /* tomlDatetime */ null,
      ),
    ),
    0,
    ownIntoDataStore,
  );
  const properties = pinned(
    vecInitOne(
      pinned(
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
      ),
    ),
  );
  const options = Expr.init(
    new EObject(
      properties.moved(),
      /* commaAfterSpread */ LOC_EMPTY,
      /* isSingleLine */ true,
      /* isParenthesized */ false,
      /* wasOriginallyMacro */ false,
      /* closeBraceLoc */ LOC_EMPTY,
    ),
    0,
    ownIntoDataStore,
  );
  const target = new Expr(0, { kind: DataKind.ERequireCallTarget });
  const args = pinned(
    vecFromArenaSlice([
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
        0,
        ownIntoDataStore,
      ),
      options,
    ]),
  );
  return Expr.init(
    pinned(
      new Call(
        target,
        args.moved(),
        /* optionalChain */ null,
        CallKind.AsPrinted,
        /* closeParenLoc */ LOC_EMPTY,
        /* canBeUnwrappedIfUnused */ CallUnwrap.Never,
        /* wasJsxElement */ false,
      ),
    ),
    0,
    ownIntoDataStore,
  );
}

/** And the names of the functions, unless the code may get hold of the engine */
export function compileCForBundle(
  options: BundleOptions,
  path: Bytes,
  contents: Bytes,
  role: u8,
  headers: Pinned<Vec<Pinned<Buf>>>,
): [Pinned<Buf>, Pinned<Vec<Pinned<Buf>>> | null] {
  if (!targetIsBun(options.target)) {
    throw new ThrownMsg(
      new Msg(
        Kind0.Err,
        new AstData({ kind: CowKind.Owned, value: Buf.ofText('To import a C file, set target to "bun"') }, null),
        { kind: AstMetadataKind.Build },
        /* notes */ [],
        /* redactSensitiveInformation */ false,
      ),
    );
  }
  if (!options.targetOfC.isHostPlatform()) {
    throw new ThrownMsg(
      new Msg(
        Kind0.Err,
        new AstData({ kind: CowKind.Owned, value: Buf.ofText("C cannot be compiled for this target yet") }, null),
        { kind: AstMetadataKind.Build },
        /* notes */ [],
        /* redactSensitiveInformation */ false,
      ),
    );
  }
  const about = pinned(new Buf());
  let functions: Pinned<Vec<Pinned<Buf>>> | null = null;
  const compiled = pinned(parseWorkerCompileC(path, contents, role, about));
  const lines = pinned(new Split<u8, Bytes>(about.bytes(), given => given === 10, false));
  for (let line = lines.next_2(); line !== null; line = lines.next_2()) {
    const words = pinned(new SplitN(new Split<u8, Bytes>(line, given => given === ch(" "), false), 4));
    const kind = words.next();
    const first = words.next();
    const second = words.next();
    const file = words.next() ?? NOTHING;
    if (((kind !== null && isText(kind, "read")) || (kind !== null && isText(kind, "wrong"))) && file.length !== 0 && !isSame(file, path))
      headers.push(Buf.of(file));
    if (kind !== null && isText(kind, "kept")) {
      const iterator: Pinned<Split<u8, Bytes>> = new Split<u8, Bytes>(line, given => given === ch(" "), false);
      const all = pinned(new Vec<Pinned<Buf>>());
      let count = 0;
      for (let next = iterator.next_2(); next !== null; next = iterator.next_2()) {
        if (!(count++ >= 1)) continue;
        all.push(Buf.of(next));
      }
      functions = all;
    }
    if (kind !== null && isText(kind, "wrong")) {
      const lineText = lines.next_2() ?? NOTHING;
      let location: Location | null;
      if (file.length !== 0) {
        const buffer = pinned(Buf.of(file));
        const buffer2 = pinned(Buf.of(lineText));
        let line: i32;
        try {
          line = parseInt(first ?? NOTHING, 10, i32TryFromTryFrom, i32TryFromWide);
        } catch (e) {
          if (!(e instanceof ThrownParseIntError)) throw e;
          line = 0;
        }
        let column: i32;
        try {
          column = parseInt(second ?? NOTHING, 10, i32TryFromTryFrom, i32TryFromWide);
        } catch (e) {
          if (!(e instanceof ThrownParseIntError)) throw e;
          column = 0;
        }
        location = new Location(
          /* file */ buffer.bytes(),
          /* namespace */ letters("file"),
          /* lineText */ buffer2.bytes(),
          /* length */ 0,
          /* offset */ 0,
          line,
          column,
        );
      } else {
        location = null;
      }
      const text = lines.next_2() ?? NOTHING;
      throw new ThrownMsg(
        new Msg(
          Kind0.Err,
          new AstData({ kind: CowKind.Owned, value: pinned(Buf.of(text)) }, location),
          { kind: AstMetadataKind.Build },
          /* notes */ [],
          /* redactSensitiveInformation */ false,
        ),
      );
    }
  }
  return [compiled, functions];
}

function cssSymbolsToParserSymbols(src: Lasting<Pinned<AstSymbol>[]>): Vec<Pinned<AstSymbol>> {
  const out = pinned(roomy<Pinned<AstSymbol>>(src.length));
  for (const s of src) {
    // Post-dedup `Symbol` IS `Symbol`, so
    // `s.kind`/`s.importItemStatus` are already the target nominal types
    // — the former `#[repr(u8)]` round-trip bridge is no longer needed.
    const { kind, importItemStatus } = s;
    // `Ref` is a re-export of `Ref` (ast/base.rs:172)
    // — same nominal type, no bridge needed.
    const link = s.link;
    // CSS-module locals are never ES6 namespace-aliased (the CSS parser
    // never assigns `namespaceAlias`); drop rather than bridge the
    // distinct `NamespaceAlias` mirrors.
    out.push(
      new AstSymbol(
        s.originalName,
        /* namespaceAlias */ null,
        link,
        s.useCountEstimate,
        s.chunkIndexAt[0],
        s.nestedScopeSlot,
        kind,
        importItemStatus,
        s.flags,
      ),
    );
  }
  return out.moved();
}

function getAst(
  log: Log,
  transpiler: Transpiler | null,
  opts: Pinned<ParseParseEntryOptions>,
  resolver: Resolver | null,
  source: Pinned<Source>,
  loader: Loader,
  uniqueKeyPrefix: u64,
  uniqueKeyForAdditionalFile: Pinned<FileLoaderHash>,
  hasAnyCssLocals: Lasting<u32[]>,
  stylesheet: Ref<Pinned<StyleSheet> | null>,
): BundledAst {
  const topts = transpiler!.options;
  switch (loader) {
    case Loader.Jsx:
    case Loader.Tsx:
    case Loader.Js:
    case Loader.Ts: {
      // The empty-AST fallback needs the same options; since `opts`
      // moves into `.parse()`,
      // snapshot a faithful field-by-field copy via
      // `Options.cloneForLazyExport` (co-located with the struct so
      // field drift is a hard error) before the move.
      const fallbackOpts = pinned(opts.cloneForLazyExport());
      const moduleType = opts.moduleType;
      // Borrowed here: `topts` is a `&mut` that ends earlier borrows of the options.
      opts.macroRemap = topts.macroRemap;
      const res = javaScriptParse(opts, topts.define, log, source, null);
      if (res !== null) {
        // `Cached`/`AlreadyBundled` are runtime-loader
        // states that never reach the bundler's `getAST`, so unwrap.
        const ast = res;
        if (ast.kind === ResultKind.Ast) {
          const ast2 = ast.value;
          return BundledAst.init(ast2);
        }
        unreachable();
      }
      if (moduleType === ModuleType.Esm) return getEmptyAst<Undefined, typeof Undefined>(log, transpiler, fallbackOpts, source, Undefined);
      return getEmptyAst<EObject, typeof EObject>(log, transpiler, fallbackOpts, source, EObject);
    }
    case Loader.Json:
    case Loader.Jsonc: {
      const mode = loader === Loader.Jsonc ? JsonMode.Jsonc : JsonMode.Json;
      const via$bundlerErrorErrorFromResolverErrorError$ThrownResolverErrorError2: Expr | null = viaResolverError(() =>
        resolver!.caches.json.parseJson(log, source, mode),
      );
      const root =
        via$bundlerErrorErrorFromResolverErrorError$ThrownResolverErrorError2 ?? Expr.init(EObject.default2(), LOC_EMPTY, ownIntoDataStore);
      const via$bundlerErrorErrorFromJsParserErrorError$ThrownJsParserErrorError2: Pinned<Ast> | null = viaJsParserError(() =>
        newLazyExportAst(topts.define, opts, log, root, source, NOTHING),
      );
      if (via$bundlerErrorErrorFromJsParserErrorError$ThrownJsParserErrorError2 === null) {
        throw new ThrownBundlerErrorError({ kind: BundlerErrorErrorKind.ParserError });
      }
      return BundledAst.init(via$bundlerErrorErrorFromJsParserErrorError$ThrownJsParserErrorError2);
    }
    case Loader.Toml: {
      const tempLog = Log.init();
      // `tempLog` must flush into `log` on the error path too.
      // scopeguard would alias `log`/`tempLog` (both borrowed mutably
      // below); reshape as a closure so every `?` exits through one
      // post-amble that flushes `tempLog`.
      let result: Pinned<BundledAst> | ThrownBundlerErrorError;
      try {
        const expr = tomlParse(source, tempLog, false);
        let e: ThrownParsersErrorError;
        if (expr instanceof ThrownParsersErrorError) {
          e = expr;
          throw new ThrownBundlerErrorError(errorFromParsersErrorError(e.error));
        }
        const via$bundlerErrorErrorFromJsParserErrorError$ThrownJsParserErrorError2: Pinned<Ast> | null = viaJsParserError(() =>
          newLazyExportAst(topts.define, opts, tempLog, expr, source, NOTHING),
        );
        if (via$bundlerErrorErrorFromJsParserErrorError$ThrownJsParserErrorError2 === null) {
          throw new ThrownBundlerErrorError({ kind: BundlerErrorErrorKind.ParserError });
        }
        result = BundledAst.init(via$bundlerErrorErrorFromJsParserErrorError$ThrownJsParserErrorError2);
      } catch (e) {
        if (!(e instanceof ThrownBundlerErrorError)) throw e;
        result = e;
      }
      appendTo(tempLog, log);
      if (result instanceof ThrownBundlerErrorError) throw result;
      return result.moved();
    }
    case Loader.Yaml: {
      const tempLog = Log.init();
      let result: Pinned<BundledAst> | ThrownBundlerErrorError;
      try {
        const root = viaYamlParseError(() => yamlParse(source, tempLog, CyclicAliases.Reject));
        const via$bundlerErrorErrorFromJsParserErrorError$ThrownJsParserErrorError2: Pinned<Ast> | null = viaJsParserError(() =>
          newLazyExportAst(topts.define, opts, tempLog, root, source, NOTHING),
        );
        if (via$bundlerErrorErrorFromJsParserErrorError$ThrownJsParserErrorError2 === null) {
          throw new ThrownBundlerErrorError({ kind: BundlerErrorErrorKind.ParserError });
        }
        result = BundledAst.init(via$bundlerErrorErrorFromJsParserErrorError$ThrownJsParserErrorError2);
      } catch (e) {
        if (!(e instanceof ThrownBundlerErrorError)) throw e;
        result = e;
      }
      appendTo(tempLog, log);
      if (result instanceof ThrownBundlerErrorError) throw result;
      return result.moved();
    }
    case Loader.Json5: {
      const tempLog = Log.init();
      let result: Pinned<BundledAst> | ThrownBundlerErrorError;
      try {
        const expr = JSON5Parser.parse(source, tempLog);
        let e: ThrownExternalError;
        if (expr instanceof ThrownExternalError) {
          e = expr;
          throw new ThrownBundlerErrorError(errorFromExternalError(e.error));
        }
        const via$bundlerErrorErrorFromJsParserErrorError$ThrownJsParserErrorError2: Pinned<Ast> | null = viaJsParserError(() =>
          newLazyExportAst(topts.define, opts, tempLog, expr, source, NOTHING),
        );
        if (via$bundlerErrorErrorFromJsParserErrorError$ThrownJsParserErrorError2 === null) {
          throw new ThrownBundlerErrorError({ kind: BundlerErrorErrorKind.ParserError });
        }
        result = BundledAst.init(via$bundlerErrorErrorFromJsParserErrorError$ThrownJsParserErrorError2);
      } catch (e) {
        if (!(e instanceof ThrownBundlerErrorError)) throw e;
        result = e;
      }
      appendTo(tempLog, log);
      if (result instanceof ThrownBundlerErrorError) throw result;
      return result.moved();
    }
    case Loader.Xml: {
      const tempLog = Log.init();
      let result: Pinned<BundledAst> | ThrownBundlerErrorError;
      try {
        xmlParseInc();
        const root = xmlParse(source, tempLog, new ParsersXmlOptions(true, InputEncoding.File));
        let e: ThrownParsersErrorError;
        if (root instanceof ThrownParsersErrorError) {
          e = root;
          throw new ThrownBundlerErrorError(errorFromParsersErrorError(e.error));
        }
        const expr = materialize(root, source, tempLog);
        let e2: ThrownParsersErrorError;
        if (expr instanceof ThrownParsersErrorError) {
          e2 = expr;
          throw new ThrownBundlerErrorError(errorFromParsersErrorError(e2.error));
        }
        const via$bundlerErrorErrorFromJsParserErrorError$ThrownJsParserErrorError2: Pinned<Ast> | null = viaJsParserError(() =>
          newLazyExportAst(topts.define, opts, tempLog, expr, source, NOTHING),
        );
        if (via$bundlerErrorErrorFromJsParserErrorError$ThrownJsParserErrorError2 === null) {
          throw new ThrownBundlerErrorError({ kind: BundlerErrorErrorKind.ParserError });
        }
        result = BundledAst.init(via$bundlerErrorErrorFromJsParserErrorError$ThrownJsParserErrorError2);
      } catch (e) {
        if (!(e instanceof ThrownBundlerErrorError)) throw e;
        result = e;
      }
      appendTo(tempLog, log);
      if (result instanceof ThrownBundlerErrorError) throw result;
      return result.moved();
    }
    case Loader.Text: {
      // A standalone executable embeds the text as a string body the
      // runtime aliases without a copy (`encodeTextModule`), so the
      // module becomes `export default require("<bunfs path>")`.
      // Browser chunks cannot reach the embedded graph.
      const root =
        compileModeIsExecutable(topts.compileMode) && targetIsBun(topts.target)
          ? requireEmbeddedAsset(registerEmbeddedAsset(source, uniqueKeyPrefix, uniqueKeyForAdditionalFile))
          : Expr.init(
              pinned(
                new EString(
                  /* data */ source.getContents(),
                  /* next */ null,
                  /* end */ null,
                  /* ropeLen */ 0,
                  /* preferTemplate */ false,
                  /* isUtf16 */ false,
                  /* tomlDatetime */ null,
                ),
              ),
              0,
              ownIntoDataStore,
            );
      const via$bundlerErrorErrorFromJsParserErrorError$ThrownJsParserErrorError2: Pinned<Ast> | null = viaJsParserError(() =>
        newLazyExportAst(topts.define, opts, log, root, source, NOTHING),
      );
      if (via$bundlerErrorErrorFromJsParserErrorError$ThrownJsParserErrorError2 === null) {
        throw new ThrownBundlerErrorError({ kind: BundlerErrorErrorKind.ParserError });
      }
      const ast = pinned(BundledAst.init(via$bundlerErrorErrorFromJsParserErrorError$ThrownJsParserErrorError2));
      ast.addUrlForCss(source, letters("text/plain"), null, compileModeIsStandaloneHtml(topts.compileMode), !topts.hasDevServer());
      return ast.moved();
    }
    case Loader.Md: {
      const h = renderToHtml(cowDeref_U8s(source.contents));
      if (h instanceof ThrownParserParserError) {
        // logger OOM-only
        log.addError(source, LOC_EMPTY, letters("Failed to render markdown to HTML"));
        throw new ThrownBundlerErrorError({ kind: BundlerErrorErrorKind.ParserError });
      }
      const html2 = allocSliceCopy2(h);
      const root = Expr.init(
        pinned(
          new EString(
            /* data */ html2,
            /* next */ null,
            /* end */ null,
            /* ropeLen */ 0,
            /* preferTemplate */ false,
            /* isUtf16 */ false,
            /* tomlDatetime */ null,
          ),
        ),
        0,
        ownIntoDataStore,
      );
      const via$bundlerErrorErrorFromJsParserErrorError$ThrownJsParserErrorError2: Pinned<Ast> | null = viaJsParserError(() =>
        newLazyExportAst(topts.define, opts, log, root, source, NOTHING),
      );
      if (via$bundlerErrorErrorFromJsParserErrorError$ThrownJsParserErrorError2 === null) {
        throw new ThrownBundlerErrorError({ kind: BundlerErrorErrorKind.ParserError });
      }
      const ast = pinned(BundledAst.init(via$bundlerErrorErrorFromJsParserErrorError$ThrownJsParserErrorError2));
      ast.addUrlForCss(source, letters("text/html"), null, compileModeIsStandaloneHtml(topts.compileMode), false);
      return ast.moved();
    }
    case Loader.SqliteEmbedded:
    case Loader.Sqlite: {
      if (!targetIsBun(topts.target)) {
        // logger OOM-only
        log.addError(source, LOC_EMPTY, letters('To use the "sqlite" loader, set target to "bun"'));
        throw new ThrownBundlerErrorError({ kind: BundlerErrorErrorKind.ParserError });
      }
      const pathToUse =
        (loader as Loader) === Loader.SqliteEmbedded
          ? registerEmbeddedAsset(source, uniqueKeyPrefix, uniqueKeyForAdditionalFile)
          : source.path.text;
      // This injects the following code:
      //
      // import.meta.require(unique_key).db
      //
      const importPath = Expr.init(
        pinned(
          new EString(
            /* data */ pathToUse,
            /* next */ null,
            /* end */ null,
            /* ropeLen */ 0,
            /* preferTemplate */ false,
            /* isUtf16 */ false,
            /* tomlDatetime */ null,
          ),
        ),
        0,
        ownIntoDataStore,
      );
      const importMeta = Expr.init(new ImportMeta(), 0, ownIntoDataStore);
      const requireProperty = Expr.init(
        pinned(
          new Dot(
            /* target */ importMeta,
            /* name */ letters("require"),
            /* nameLoc */ LOC_EMPTY,
            /* optionalChain */ null,
            /* canBeRemovedIfUnused */ false,
            /* callCanBeUnwrappedIfUnused */ CallUnwrap.Never,
            /* isImportPropertyUse */ false,
          ),
        ),
        0,
        ownIntoDataStore,
      );
      const key = Expr.init(
        pinned(
          new EString(
            /* data */ letters("type"),
            /* next */ null,
            /* end */ null,
            /* ropeLen */ 0,
            /* preferTemplate */ false,
            /* isUtf16 */ false,
            /* tomlDatetime */ null,
          ),
        ),
        0,
        ownIntoDataStore,
      );
      const value = Expr.init(
        pinned(
          new EString(
            /* data */ letters("sqlite"),
            /* next */ null,
            /* end */ null,
            /* ropeLen */ 0,
            /* preferTemplate */ false,
            /* isUtf16 */ false,
            /* tomlDatetime */ null,
          ),
        ),
        0,
        ownIntoDataStore,
      );
      const objectProperty = pinned(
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
      const properties = pinned(vecInitOne(objectProperty));
      const object = Expr.init(
        new EObject(
          properties.moved(),
          /* commaAfterSpread */ LOC_EMPTY,
          /* isSingleLine */ true,
          /* isParenthesized */ false,
          /* wasOriginallyMacro */ false,
          /* closeBraceLoc */ LOC_EMPTY,
        ),
        0,
        ownIntoDataStore,
      );
      const args = pinned(vecFromArenaSlice([importPath, object]));
      const requireCall = Expr.init(
        pinned(
          new Call(
            /* target */ requireProperty,
            args.moved(),
            /* optionalChain */ null,
            CallKind.AsPrinted,
            /* closeParenLoc */ LOC_EMPTY,
            /* canBeUnwrappedIfUnused */ CallUnwrap.Never,
            /* wasJsxElement */ false,
          ),
        ),
        0,
        ownIntoDataStore,
      );
      const root = Expr.init(
        pinned(
          new Dot(
            /* target */ requireCall,
            /* name */ letters("db"),
            /* nameLoc */ LOC_EMPTY,
            /* optionalChain */ null,
            /* canBeRemovedIfUnused */ false,
            /* callCanBeUnwrappedIfUnused */ CallUnwrap.Never,
            /* isImportPropertyUse */ false,
          ),
        ),
        0,
        ownIntoDataStore,
      );
      const via$bundlerErrorErrorFromJsParserErrorError$ThrownJsParserErrorError2: Pinned<Ast> | null = viaJsParserError(() =>
        newLazyExportAst(topts.define, opts, log, root, source, NOTHING),
      );
      if (via$bundlerErrorErrorFromJsParserErrorError$ThrownJsParserErrorError2 === null) {
        throw new ThrownBundlerErrorError({ kind: BundlerErrorErrorKind.ParserError });
      }
      return BundledAst.init(via$bundlerErrorErrorFromJsParserErrorError$ThrownJsParserErrorError2);
    }
    case Loader.C: {
      const root = requireEmbeddedC(registerEmbeddedAsset(source, uniqueKeyPrefix, uniqueKeyForAdditionalFile));
      const ast = viaJsParserError(() => newLazyExportAst(topts.define, opts, log, root, source, NOTHING));
      if (ast === null) throw new ThrownBundlerErrorError({ kind: BundlerErrorErrorKind.ParserError });
      ast.exportsKind = ExportsKind.Cjs;
      return BundledAst.init(ast);
    }
    case Loader.Napi: {
      // (dap-eval-cb "source.contents.ptr")
      if (topts.target === Target.Browser) {
        // logger OOM-only
        log.addError(source, LOC_EMPTY, LOADING_NODE_FILES);
        throw new ThrownBundlerErrorError({ kind: BundlerErrorErrorKind.ParserError });
      }
      // This injects the following code:
      //
      // require(unique_key)
      //
      const root = requireEmbeddedAsset(registerEmbeddedAsset(source, uniqueKeyPrefix, uniqueKeyForAdditionalFile));
      const via$bundlerErrorErrorFromJsParserErrorError$ThrownJsParserErrorError2: Pinned<Ast> | null = viaJsParserError(() =>
        newLazyExportAst(topts.define, opts, log, root, source, NOTHING),
      );
      if (via$bundlerErrorErrorFromJsParserErrorError$ThrownJsParserErrorError2 === null) {
        throw new ThrownBundlerErrorError({ kind: BundlerErrorErrorKind.ParserError });
      }
      return BundledAst.init(via$bundlerErrorErrorFromJsParserErrorError$ThrownJsParserErrorError2);
    }
    case Loader.Html: {
      const importRecords = pinned(scanImportRecords(log, source));
      // Reuse existing code for creating the AST
      // because it handles the various Ref and other structs we
      // need in order to print code later.
      const importRecordsLen = importRecords.length;
      const outputFormat = opts.outputFormat;
      const ast = viaJsParserError(() =>
        newLazyExportAst(topts.define, opts, log, Expr.init(new Missing(), LOC_EMPTY, ownIntoDataStore), source, NOTHING),
      );
      if (ast === null) throw new ThrownBundlerErrorError({ kind: BundlerErrorErrorKind.ParserError });
      ast.importRecords.become(vecFromIterIn<Pinned<ImportRecord>, Pinned<Vec<Pinned<ImportRecord>>>>(importRecords));
      // We're banning import default of html loader files for now.
      //
      // TLDR: it kept including:
      //
      //   var name_default = ...;
      //
      // in the bundle because of the exports AST, and
      // gave up on figuring out how to fix it so that
      // this feature could ship.
      ast.hasLazyExport = false;
      // Liveness for this synthetic part is seeded in
      // `treeShakingAndCodeSplitting` (the per-part bitset
      // does not exist at parse time).
      // Generate a single part that depends on all the import records.
      // This is to ensure that we generate a JavaScript bundle containing all the user's code.
      const importRecordIndices = pinned(vecInitCapacity<u32>(importRecordsLen));
      for (let item = 0; item < importRecordsLen; item++) importRecordIndices.push(item);
      ast.parts.room[1] = new Part(
        /* stmts */ [],
        /* scopes */ [],
        importRecordIndices.moved(),
        /* declaredSymbols */ DeclaredSymbolList.default(),
        ArrayHashMap.default2<AstRef, Use, AutoContext, typeof AutoContext>(AutoContext),
        /* importSymbolPropertyUses */ null,
        /* dependencies */ new Vec<Dependency>(),
        /* canBeRemovedIfUnused */ false,
        /* forceTreeShaking */ false,
        PartTag.None,
      );
      // Try to avoid generating unnecessary ESM <> CJS wrapper code.
      if (outputFormat === ParserFormat.Esm || (outputFormat as ParserFormat) === ParserFormat.Iife) ast.exportsKind = ExportsKind.Esm;
      return BundledAst.init(ast);
    }
    case Loader.Css: {
      // make css ast
      const importRecords = pinned(new Vec<Pinned<ImportRecord>>());
      const sourceCode = source.contents;
      const tempLog = Log.init();
      // `tempLog` is flushed into `log` on every exit path via linear
      // control flow (scopeguard would alias `log`/`tempLog`).
      const enableCssModules =
        source.path.pretty.length > CSS_MODULE_SUFFIX.length &&
        isSame(source.path.pretty.subarray(source.path.pretty.length - CSS_MODULE_SUFFIX.length), CSS_MODULE_SUFFIX);
      const parseropts = pinned(ParserOptions.default(tempLog));
      if (enableCssModules) {
        parseropts.filename = source.path.pretty;
        parseropts.cssModules = Config.default();
      }
      const result = caught(
        () => StyleSheet.parseBundler(cowDeref_U8s(sourceCode), parseropts, importRecords, u32IntoIndexInt(source.index)),
        ThrownErrParserError,
      );
      if (result instanceof ThrownErrParserError) {
        const e = result.error;
        // Surface the actual CSS parse diagnostic.
        failureOf(() => e.addToLogger(tempLog, source), ThrownErrorError);
        appendTo(tempLog, log);
        throw new ThrownBundlerErrorError({ kind: BundlerErrorErrorKind.SyntaxError });
      }
      const [cssAst, extra] = result;
      // Make sure the css modules local refs have a valid tag
      const result2 = failureOf(
        () =>
          cssAst.minify(
            new MinifyOptions(
              Targets.forBundlerTarget(topts.target),
              ArrayHashMap.default2<Bytes, true, AutoContext, typeof AutoContext>(AutoContext),
            ),
            extra,
          ),
        ThrownErrMinifyErrorKind,
      );
      if (result2 instanceof ThrownErrMinifyErrorKind) {
        const e = result2.error;
        // Surface the actual minify diagnostic.
        failureOf(() => e.addToLogger(tempLog, source), ThrownErrorError);
        appendTo(tempLog, log);
        throw new ThrownBundlerErrorError({ kind: BundlerErrorErrorKind.MinifyError });
      }
      if (cssAst.localScope.inner.count() > 0) {
        bunThreadingAfterTasks(() => {
          const old = Relaxed.add(hasAnyCssLocals, 0, 1);
        });
      }
      // If this is a css module, the final exports object wil be set in `generateCodeForLazyExport`.
      const root = Expr.init(EObject.default2(), 0, ownIntoDataStore);
      // `StylesheetExtra.symbols` is
      // `Vec<bun_ast::Symbol>`; `newLazyExportAstImpl` takes
      // `Vec<bun_ast::Symbol>`. Convert field-by-field so CSS-module local refs
      // index a populated symbol table.
      const symbols = pinned(cssSymbolsToParserSymbols(extra.symbols.all()));
      // `tempLog` flushes into `log` on EVERY exit; match explicitly
      // so accumulated CSS-module diagnostics are
      // not dropped on the error path.
      const lazy = caught(
        () => newLazyExportAstImpl(topts.define, opts, tempLog, root, source, NOTHING, symbols),
        ThrownJsParserErrorError,
      );
      appendTo(tempLog, log);
      let ast2: Pinned<Ast> | null;
      try {
        if (lazy instanceof ThrownJsParserErrorError) throw lazy;
        ast2 = lazy;
      } catch (e) {
        if (!(e instanceof ThrownJsParserErrorError)) throw e;
        throw new ThrownBundlerErrorError(errorFromJsParserErrorError(e.error));
      }
      if (ast2 === null) throw new ThrownBundlerErrorError({ kind: BundlerErrorErrorKind.ParserError });
      const ast = pinned(BundledAst.init(ast2));
      stylesheet.value = cssAst;
      ast.importRecords.become(vecFromIterIn<Pinned<ImportRecord>, Pinned<Vec<Pinned<ImportRecord>>>>(importRecords));
      return ast.moved();
    }
    case Loader.Dataurl:
    case Loader.Base64:
    case Loader.Bunsh:
      // TODO:
      return getEmptyAst<Pinned<EString>, typeof OfEString>(log, transpiler, opts, source, OfEString);
    default: {
      // Put a unique key in the AST to implement the URL loader. At the end
      // of the bundle, the key is replaced with the actual URL.
      const contentHash = ContentHasher.run(cowDeref_U8s(source.contents));
      let uniqueKey: Bytes;
      if (topts.hasDevServer()) {
        // With DevServer, the actual URL is added now, since it can be
        // known this far ahead of time, and it means the unique key code
        // does not have to perform an additional pass over files.
        //
        // To avoid a mutex, the actual insertion of the asset to DevServer
        // is done on the bundler thread.
        const buf = ArenaString.newIn();
        buf.writeStr(`${ASSET_PREFIX}/${bytesToHexLowerString(bytesOf64(contentHash))}${asUtf8(extension(source.path.text))}`)!;
        uniqueKey = bytesNear(buf.intoBumpStr());
      } else {
        const buf = ArenaString.newIn();
        buf.writeStr(displayed(new UniqueKey(uniqueKeyPrefix, QueryKind.Asset, source.index)))!;
        uniqueKey = bytesNear(buf.intoBumpStr());
      }
      const root = Expr.init(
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
        0,
        ownIntoDataStore,
      );
      uniqueKeyForAdditionalFile.become(new FileLoaderHash(uniqueKey, contentHash));
      const via$bundlerErrorErrorFromJsParserErrorError$ThrownJsParserErrorError2: Pinned<Ast> | null = viaJsParserError(() =>
        newLazyExportAst(topts.define, opts, log, root, source, NOTHING),
      );
      if (via$bundlerErrorErrorFromJsParserErrorError$ThrownJsParserErrorError2 === null) {
        throw new ThrownBundlerErrorError({ kind: BundlerErrorErrorKind.ParserError });
      }
      const ast = pinned(BundledAst.init(via$bundlerErrorErrorFromJsParserErrorError$ThrownJsParserErrorError2));
      ast.addUrlForCss(source, null, uniqueKey, compileModeIsStandaloneHtml(topts.compileMode), !topts.hasDevServer());
      return ast.moved();
    }
  }
}

const CSS_MODULE_SUFFIX: Bytes = bytesOf(".module.css");

export function getCodeForParseTaskWithoutPlugins(task: ParseTask, log: Log, filePath: Pinned<Path>, loader: Loader): EntryU8s {
  const contentsOrFd = task.contentsOrFd;
  if (contentsOrFd.kind === ContentsOrFdKind.Fd) {
    const { dir, file } = contentsOrFd;
    const ctx = task.getCtx();
    // Check FileMap for in-memory files first
    const fileMap = ctx.fileMap;
    if (fileMap !== null) {
      const contents = fileMap.get(filePath.text);
      if (contents !== null) return new EntryU8s(contents, null);
    }
    if (isText(filePath.namespace, "node")) {
      block2: {
        const f = ctx.framework;
        if (f !== null) {
          const file = f.builtInModules.get(filePath.text);
          if (file !== null) {
            const builtInModule = file;
            if (builtInModule.kind === BuiltInModuleKind.Code) {
              const code = builtInModule.value;
              return new EntryU8s(cowDeref_U8s(code), null);
            }
            const path = builtInModule.value;
            filePath.become(Path.init(cowDeref_U8s(path)));
            break block2;
          }
        }
        return new EntryU8s(contentsFromPath(filePath.text) ?? NOTHING, null);
      }
    }
    // Always read into the worker arena: it is pinned for the
    // entire bundle pass (freed only with the pool, which follows
    // `BundleV2.drop`, after `processFilesToCopy`
    // has already deep-copied every additional-file body into its
    // `OutputFile`). This avoids churning the global allocator with
    // one `Vec<u8>` per file.
    const byteOrderMark = GET_CODE_FOR_PARSE_TASK_WITHOUT_PLUGINS_TABLE[loader];
    const entry = caught(
      (): Pinned<EntryU8s> => fsReadFileIntoArena(filePath.text, dir, fdUnwrapValid(file), byteOrderMark),
      ThrownResolverErrorError,
    );
    if (!(entry instanceof ThrownResolverErrorError)) return entry.moved();
    const e = entry.error;
    // `filePath.text`
    // borrows either the process-lifetime DirnameStore
    // pool (resolver paths) or, after the
    // `BuiltInModule.Import` reassignment above, the
    // framework-owned `builtInModules` storage held by
    // the BundleV2 — both outlive the log's consumption.
    const source = pinned(Source.initEmptyFile(filePath.text));
    if (equalsError(e, { kind: ResolverErrorErrorKind.Sys, value: SystemErrno.ENOENT })) {
      log.addErrorFmt<Pinned<Source> | null>(source, LOC_EMPTY, `File not found: ${displayed(quote(filePath.text))}`);
      throw new ThrownBundlerErrorError({ kind: BundlerErrorErrorKind.Sys, value: SystemErrno.ENOENT });
    }
    log.addErrorFmt<Pinned<Source> | null>(
      source,
      LOC_EMPTY,
      `Could not read ${displayed(quote(filePath.text))}: ${formatted(f => describedFmt(errorName(e), f))}`,
    );
    throw new ThrownBundlerErrorError(errorFromResolverErrorError(e));
  }
  const contents = contentsOrFd.value;
  return new EntryU8s(contents, null);
}

export function getCodeForParseTask(
  task: ParseTask,
  log: Log,
  filePath: Pinned<Path>,
  loader: Aim<Loader>,
  fromPlugin: Ref<boolean>,
): EntryU8s {
  let mightHaveOnParsePlugins: boolean;
  if (indexIsRuntime(task.sourceIndex)) {
    mightHaveOnParsePlugins = false;
  } else {
    const ctx = task.ctx!;
    const plugin = parentRefGet(ctx).pluginsRef();
    if (plugin === null) {
      mightHaveOnParsePlugins = false;
    } else {
      const made = FROZEN.lock();
      let frozen: Pinned<Frozen> | null;
      try {
        frozen = made.unsynchronizedValue.all().find(item => item.of === plugin) ?? null;
      } finally {
        made.drop();
      }
      if (!(frozen !== null && frozen.hasNative)) mightHaveOnParsePlugins = false;
      else if (isText(filePath.namespace, "node")) mightHaveOnParsePlugins = false;
      else mightHaveOnParsePlugins = true;
    }
  }
  if (!mightHaveOnParsePlugins) return getCodeForParseTaskWithoutPlugins(task, log, filePath, aimed(loader));
  const shouldContinueRunning: Gc<Ref<i32>> = new Ref<i32>(1);
  const ctx = new OnBeforeParsePlugin(
    task,
    log,
    filePath,
    loader,
    /* deferredError */ null,
    new ToRef<i32>(shouldContinueRunning),
    /* originalFile */ null,
  );
  try {
    const bundle = ctx.task.ctx!;
    const plugins = parentRefGet<BundleV2>(bundle).pluginsRef()!;
    return run(ctx, plugins, fromPlugin);
  } finally {
    ctx.dropSelf();
  }
}

export class OnBeforeParsePlugin {
  constructor(
    readonly task: ParseTask,
    readonly log: Log,
    readonly filePath: Pinned<Path>,
    readonly loader: Aim<Loader>,
    public deferredError: BundlerErrorError | null,
    readonly shouldContinueRunning: Aim<i32>,
    public originalFile: MaybeOwnedFile | null,
  ) {}

  dropSelf(): void {
    const originalFile = this.originalFile;
    if (originalFile !== null) dropMaybeOwnedFile(originalFile);
  }
}

function getSourceCode(task: ParseTask, this_: Worker, log: Log): EntryU8s {
  aliasableBoxAsPtr();
  const transpiler = this_.transpiler;
  const filePath = pinned(task.path.copy());
  const loader: Gc<Ref<Loader>> = new Ref<Loader>(task.loader ?? pathLoader(filePath, transpiler.options.loaders) ?? Loader.File);
  let contentsCameFromPlugin: boolean = false;
  let entry: Pinned<EntryU8s> | ThrownBundlerErrorError;
  try {
    const ref = new Ref<boolean>(contentsCameFromPlugin);
    try {
      entry = getCodeForParseTask(task, log, filePath, new ToRef<Loader>(loader), ref);
    } finally {
      contentsCameFromPlugin = ref.value;
    }
  } catch (e) {
    if (!(e instanceof ThrownBundlerErrorError)) throw e;
    entry = e;
  }
  let resultLives = true;
  try {
    if (entry instanceof ThrownBundlerErrorError) transpiler.resetStore();
    resultLives = false;
    const pinned2 = entry;
    if (pinned2 instanceof ThrownBundlerErrorError) throw pinned2;
    return pinned2.moved();
  } finally {
    if (resultLives) {
      if (!(entry instanceof ThrownBundlerErrorError)) dropResolverCacheEntryU8s(entry);
    }
  }
}

export function runWithSourceCode(
  task: ParseTask,
  this_: Worker,
  step: Ref<Step>,
  log: Log,
  contents: Bytes,
  headersToWatch: Pinned<Vec<Pinned<Buf>>>,
): Success {
  const workerCtx = this_.ctx;
  const workerRaw: Worker | null = this_;
  let transpiler: Transpiler | null = workerRaw.transpilerForTarget(task.knownTarget);
  // `resolver` is a field of
  // `*transpiler`. Keep raw — never materialize `&mut Transpiler`
  // while a `&mut` derived from `resolver` is live. `resolver` is
  // bound *before* the possible `transpiler` reassignment below and stays
  // pointing into the original target's transpiler.
  const resolver: Resolver | null = transpiler.resolver;
  const filePath = task.path;
  const loader = task.loader ?? pathLoader(filePath, transpiler.options.loaders) ?? Loader.File;
  step.value = Step.Parse;
  const isEmpty = isAllWhitespace(contents);
  const topts = transpiler.options;
  // A text, JSON or markdown file can start with the same bytes as a directive.
  const useDirective =
    !isEmpty && topts.serverComponents && loaderIsJavascriptLike(loader)
      ? (useDirectiveParse(contents) ?? UseDirective.None)
      : UseDirective.None;
  // set the target to the client when bundling client-side files
  // separate_ssr_graph makes boundaries switch to client because the server file uses that generated file as input.
  // this is not done when there is one server graph because it is easier for plugins to deal with.
  if (
    (useDirective === UseDirective.Client &&
      task.knownTarget !== Target.ServerComponentsSsr &&
      workerCtx.get<BundleV2>().framework !== null &&
      workerCtx.get<BundleV2>().framework!.serverComponents!.separateSsrGraph) ||
    ((topts.serverComponents || topts.hasDevServer()) && task.knownTarget === Target.Browser)
  )
    transpiler = workerRaw.transpilerForTarget(Target.Browser);
  const topts2 = transpiler.options;
  let contents2: Bytes;
  if (loader === Loader.C) {
    const hasScript = cowDeref_U8s(topts2.banner).length !== 0 || cowDeref_U8s(topts2.footer).length !== 0;
    const x = topts2.entryPoints.length;
    const role = !task.isEntryPoint ? ch("0") : x === 1 && !hasScript ? ch("2") : ch("1");
    const result = caught(() => compileCForBundle(topts2, filePath.text, contents, role, headersToWatch), ThrownMsg);
    if (!(result instanceof ThrownMsg)) {
      const compiled = result[0];
      contents2 = allocSliceCopy2(compiled.bytes());
    } else {
      const error = result.error;
      log.errors = (log.errors + 1) >>> 0;
      log.addMsg(error);
      throw new ThrownBundlerErrorError({ kind: BundlerErrorErrorKind.ParserError });
    }
  } else {
    contents2 = contents;
  }
  // Allocated in the worker arena so `js_parser::newLazyExportAst`'s
  // `&'bump Source<'bump>` parameter is satisfied (`bump` is the same arena).
  const source = alloc<Pinned<Source>>(
    new Source(
      filePath.copy(),
      { kind: CowKind.Borrowed, value: contents2 },
      /* identifierName */ { kind: CowKind.Borrowed, value: NOTHING },
      task.sourceIndex,
    ),
  );
  const target = task.sourceIndex === 1 ? targetFromHashbang(contents2) : null;
  let target2: Target;
  if (target !== null) {
    target2 = target;
  } else {
    const holds =
      task.knownTarget === Target.ServerComponentsSsr &&
      isSomeAnd(
        topts2.framework !== null ? topts2.framework.serverComponents : null,
        serverComponents => serverComponents.separateSsrGraph,
      );
    target2 = holds ? Target.ServerComponentsSsr : topts2.target;
  }
  const outputFormat = topts2.outputFormat;
  // D042: `Pragma` IS `JSX.Pragma`
  // (both re-export `Pragma`). `toParserJsxPragma`
  // applies the `_None → Automatic` runtime fold the old `From` bridge did so
  // parser-side `== Automatic` checks keep their semantics.
  const opts = pinned(ParseParseEntryOptions.init(toParserJsxPragma(task.jsx.clone()), loader));
  opts.bundle = true;
  opts.warnAboutUnbundledModules = false;
  // `AllowUnresolved` is the same nominal type on
  // both sides (re-export in options.rs). `'static` erasure: `topts` borrows
  // a worker-owned `Transpiler` that outlives the parse.
  opts.allowUnresolved = detachLifetimeRef(topts2.allowUnresolved);
  opts.macroContext = Transpiler.macroContext(transpiler, null);
  opts.packageVersion = task.packageVersion;
  opts.importMetaGlob = resolverImportMetaGlobHost(resolver);
  opts.features.allowRuntime = !indexIsRuntime(task.sourceIndex);
  opts.features.unwrapCommonjsToEsm = outputFormat === BundleEnumsFormat.Esm && UNWRAP_COMMONJS_TO_ESM;
  opts.features.topLevelAwait = outputFormat === BundleEnumsFormat.Esm || outputFormat === BundleEnumsFormat.InternalBakeDev;
  opts.features.autoImportJsx = task.jsx.parse && topts2.autoImportJsx;
  opts.features.trimUnusedImports = loaderIsTypescript(loader) || (topts2.trimUnusedImports ?? false);
  opts.features.inlining = topts2.minifySyntax;
  // `Format` and `Format` are
  // distinct enums; map explicitly.
  let format2: ParserFormat;
  switch (outputFormat) {
    case BundleEnumsFormat.Esm:
      format2 = ParserFormat.Esm;
      break;
    case BundleEnumsFormat.Cjs:
      format2 = ParserFormat.Cjs;
      break;
    case BundleEnumsFormat.Iife:
      format2 = ParserFormat.Iife;
      break;
    default:
      format2 = ParserFormat.InternalBakeDev;
      break;
  }
  opts.outputFormat = format2;
  opts.features.minifySyntax = topts2.minifySyntax;
  opts.features.isLibrary = topts2.isLibrary;
  opts.features.minifyIdentifiers = topts2.minifyIdentifiers;
  opts.features.minifyKeepNames = topts2.keepNames;
  opts.features.minifyWhitespace = topts2.minifyWhitespace;
  opts.useDefineForClassFields = task.useDefineForClassFields;
  opts.features.emitDecoratorMetadata = task.emitDecoratorMetadata;
  // emitDecoratorMetadata implies legacy/experimental decorators, as it only
  // makes sense with TypeScript's legacy decorator system (reflect-metadata).
  // TC39 standard decorators have their own metadata mechanism.
  opts.features.standardDecorators = !loaderIsTypescript(loader) || !(task.experimentalDecorators || task.emitDecoratorMetadata);
  opts.features.unwrapCommonjsPackages = topts2.unwrapCommonjsPackages;
  opts.features.noMacros = topts2.noMacros;
  // Modeled as
  // `Option<Box<StringSet>>` on both sides, so we deep-clone (small —
  // CLI-supplied flag set). PERF: retype
  // `RuntimeFeatures.bundlerFeatureFlags` to `Option<&'a StringSet>` so
  // this clone disappears.
  const bundlerFeatureFlags = topts2.bundlerFeatureFlags;
  opts.features.bundlerFeatureFlags = bundlerFeatureFlags !== null ? handleOom<Pinned<StringSet>>(bundlerFeatureFlags.clone()) : null;
  // JavaScriptCore implements `using` / `await using` natively, so when
  // targeting Bun there is no need to lower them.
  opts.features.lowerUsing = !targetIsBun(target2);
  opts.features.asciiOnly = targetIsBun(target2);
  opts.features.hotModuleReloading = outputFormat === BundleEnumsFormat.InternalBakeDev && !indexIsRuntime(task.sourceIndex);
  opts.features.autoPolyfillRequire = outputFormat === BundleEnumsFormat.Esm && !opts.features.hotModuleReloading;
  opts.features.reactFastRefresh = topts2.reactFastRefresh && loaderIsJsx(loader) && !source.path.isNodeModule();
  // Only `bun test` has a filter, and it compiles a hook in a `.ts` file too.
  const isCompiled = topts2.reactCompilerFilter;
  const isWantedByReactCompiler =
    isCompiled !== null ? loaderIsJavascriptLike(loader) && isCompiled(source.path.text) : loaderIsJsx(loader);
  opts.features.reactCompiler =
    reactCompilerModeIsEnabled(topts2.reactCompiler) && isWantedByReactCompiler && !source.path.isNodeModule()
      ? topts2.reactCompiler
      : ReactCompilerMode.Disabled;
  opts.features.reactCompilerParseTestPragmas =
    reactCompilerModeIsEnabled(opts.features.reactCompiler) && topts2.reactCompilerParseTestPragmas;
  let serverComponentsMode: ServerComponentsMode;
  if (topts2.serverComponents) {
    if (target2 === Target.Browser) {
      serverComponentsMode = ServerComponentsMode.ClientSide;
    } else {
      switch (useDirective) {
        case UseDirective.None:
          serverComponentsMode = ServerComponentsMode.WrapAnonServerFunctions;
          break;
        case UseDirective.Client:
          if (topts2.framework!.serverComponents!.separateSsrGraph) serverComponentsMode = ServerComponentsMode.ClientSide;
          else serverComponentsMode = ServerComponentsMode.WrapExportsForClientReference;
          break;
        default:
          serverComponentsMode = ServerComponentsMode.WrapExportsForServerReference;
          break;
      }
    }
  } else {
    serverComponentsMode = ServerComponentsMode.None;
  }
  opts.features.serverComponents = serverComponentsMode;
  // The steps after the parser do not implement these directives. They abort the process.
  let unsupportedDirective: Bytes | null;
  switch (useDirective) {
    case UseDirective.Server:
      // Every later step that handles `UseDirective.Server` is a `todo_panic!`.
      unsupportedDirective = letters('"use server" is not supported yet');
      break;
    case UseDirective.Client:
      if (opts.features.serverComponents === ServerComponentsMode.WrapExportsForClientReference && !topts2.hasDevServer()) {
        // Only the dev server implements this mode: https://github.com/oven-sh/bun/issues/14763
        unsupportedDirective = USE_CLIENT_IS;
        break;
      }
      unsupportedDirective = null;
      break;
    default:
      unsupportedDirective = null;
      break;
  }
  // `transpiler.options.framework: Option<Arc<bake_types::Framework>>`
  // vs `opts.framework: Option<&js_parser::options::Framework>` — both
  // TYPE_ONLY mirrors of `bake.Framework`. Project the fields the parser
  // reads into the parser-side mirror and bump-alloc
  // so `opts` can borrow it.
  const f = topts2.framework;
  let framework: ParserFramework | null;
  if (f !== null) {
    // `Framework` is bump-allocated below, so `Drop` never runs — use arena-owned slices.
    const sc = f.serverComponents;
    const reactFastRefresh = f.reactFastRefresh;
    const projected = new ParserFramework(
      sc !== null
        ? new FrameworkServerComponents(
            { kind: CowKind.Borrowed, value: allocSliceCopy2(sc.serverRuntimeImport) },
            { kind: CowKind.Borrowed, value: allocSliceCopy2(sc.serverRegisterClientReference) },
          )
        : null,
      reactFastRefresh !== null
        ? new ParserReactFastRefresh({ kind: CowKind.Borrowed, value: allocSliceCopy2(reactFastRefresh.importSource) })
        : null,
    );
    const box = boxed(projected);
    framework = box.value;
  } else {
    framework = null;
  }
  opts.framework = framework;
  // The browser copy of a page of a `clientPages` router drops the exports that its router
  // says run on the server only.
  const framework2 = topts2.framework;
  const serverExports = framework2 !== null && target2 === Target.Browser ? framework2.clientPageServerExports(task.path.text) : null;
  if (serverExports !== null && serverExports.length !== 0) {
    for (const name of serverExports) {
      opts.features.replaceExports.entries.put(name, { kind: ReplaceableExportKind.Delete });
      handleOom2(true);
    }
  }
  opts.ignoreDceAnnotations = topts2.ignoreDceAnnotations && !indexIsRuntime(task.sourceIndex);
  // For files that are not user-specified entrypoints, set `import.meta.main` to `false`.
  // Entrypoints will have `import.meta.main` set as "unknown", unless we use `--compile`,
  // in which we inline `true`.
  if (topts2.inlineEntrypointImportMetaMain || !task.isEntryPoint) opts.importMetaMainValue = task.isEntryPoint && !topts2.hasDevServer();
  else if (target2 === Target.Node) opts.lowerImportMetaMainForNodeJs = true;
  opts.treeShaking = indexIsRuntime(task.sourceIndex) || topts2.treeShaking;
  opts.codeSplitting = topts2.codeSplitting;
  // A task that bypassed the resolver (plugin result, in-memory source).
  if (task.moduleType === ModuleType.Unknown) {
    const fromExt = moduleTypeFromExt(task.path.getName().ext);
    if (fromExt !== null) task.moduleType = fromExt;
  }
  opts.moduleType = task.moduleType;
  opts.isEntryPoint = task.isEntryPoint;
  task.jsx.parse = loaderIsJsx(loader);
  const uniqueKeyForAdditionalFile = pinned(new FileLoaderHash(NOTHING, 0n));
  let stylesheet: Pinned<StyleSheet> | null = null;
  const taskCtx = task.ctx!;
  const moduleType = opts.moduleType;
  // `topts` (a `&BundleOptions`) is dead past this point; the callees take
  // raw `*mut Transpiler` and reborrow `(*transpiler).options` mutably.
  let astResult: Pinned<BundledAst> | ThrownBundlerErrorError;
  if (unsupportedDirective !== null) {
    log.addRangeError(source, useDirectiveRange(contents2), unsupportedDirective);
    astResult = new ThrownBundlerErrorError({ kind: BundlerErrorErrorKind.ParserError });
  } else if (!isEmpty || loaderHandlesEmptyFile(loader)) {
    try {
      const transpiler2: Transpiler | null = transpiler;
      const uniqueKeyPrefix = parentRefGet(taskCtx).uniqueKey;
      const bundlev = parentRefGet(taskCtx);
      const ref = new Ref<Pinned<StyleSheet> | null>(stylesheet);
      try {
        astResult = getAst(
          log,
          transpiler2,
          opts,
          resolver,
          source,
          loader,
          uniqueKeyPrefix,
          uniqueKeyForAdditionalFile,
          bundlev.hasAnyCssLocalsAt,
          ref,
        );
      } finally {
        stylesheet = ref.value;
      }
    } catch (e) {
      if (!(e instanceof ThrownBundlerErrorError)) throw e;
      astResult = e;
    }
  } else if (loaderIsCss(loader)) {
    try {
      const ref = new Ref<Pinned<StyleSheet> | null>(stylesheet);
      try {
        astResult = getEmptyCssAst(log, transpiler, opts, source, ref);
      } finally {
        stylesheet = ref.value;
      }
    } catch (e) {
      if (!(e instanceof ThrownBundlerErrorError)) throw e;
      astResult = e;
    }
  } else if (moduleType === ModuleType.Esm) {
    try {
      astResult = getEmptyAst<Undefined, typeof Undefined>(log, transpiler, opts, source, Undefined);
    } catch (e) {
      if (!(e instanceof ThrownBundlerErrorError)) throw e;
      astResult = e;
    }
  } else {
    try {
      astResult = getEmptyAst<EObject, typeof EObject>(log, transpiler, opts, source, EObject);
    } catch (e) {
      if (!(e instanceof ThrownBundlerErrorError)) throw e;
      astResult = e;
    }
  }
  if (astResult instanceof ThrownBundlerErrorError) {
    const e = astResult.error;
    transpiler.resetStore();
    throw new ThrownBundlerErrorError(e);
  }
  const a = astResult;
  const ast = a;
  ast.target = target2;
  ast.moduleType = task.moduleType;
  if (ast.parts.length <= 1 && stylesheet === null && (task.loader === null || task.loader !== Loader.Html))
    task.sideEffects = SideEffects.NoSideEffectsEmptyAst;
  // bun.debugAssert(ast.parts.len > 0); // when parts.len == 0, it is assumed to be pending/failed. empty ast has at least 1 part.
  step.value = Step.Resolve;
  // Hash the files in here so that we do it in parallel.
  const styleSheet = stylesheet;
  const x = pinned(source.clone());
  const old = log.moved();
  log.become(Log.default2());
  return new Success(
    ast.moved(),
    styleSheet,
    /* source */ x.moved(),
    /* log */ old,
    useDirective,
    task.sideEffects,
    uniqueKeyForAdditionalFile.key,
    uniqueKeyForAdditionalFile.contentHash,
    loader,
    task.packageName,
    useDirective === UseDirective.Client
      ? boxed(new TsconfigOptions(task.jsx.clone(), task.emitDecoratorMetadata, task.experimentalDecorators, task.useDefineForClassFields))
      : null,
  );
}

export function runFromThreadPool(this_: ParseTask): void {
  let thisPartLives = true;
  try {
    const x = pinned(this_.jsx.clone());
    const externalFreeFunction = new ExternalFreeFunction(this_.externalFreeFunction.function_);
    const whole = ParseTask.default();
    dropParseTaskStage(whole.stage);
    const wholeX = pinned(whole.task.moved());
    const whole2 = ParseTask.default();
    dropParseTaskStage(whole2.stage);
    thisPartLives = false;
    const this2 = new ParseTask(
      this_.path.copy(),
      this_.secondaryPathForCommonjsInterop === null ? null : this_.secondaryPathForCommonjsInterop.copy(),
      this_.contentsOrFd,
      externalFreeFunction,
      this_.sideEffects,
      this_.loader,
      /* jsx */ x.moved(),
      this_.sourceIndex,
      /* task */ wholeX.moved(),
      whole2.ioTask.moved(),
      this_.stage,
      this_.knownTarget,
      this_.moduleType,
      this_.emitDecoratorMetadata,
      this_.experimentalDecorators,
      this_.useDefineForClassFields,
      this_.ctx,
      this_.packageVersion,
      this_.packageName,
      this_.isEntryPoint,
      this_.onLoadDecidesHtmlImport,
    );
    let this2Lives = true;
    try {
      const ctx = this2.ctx!;
      const worker = pinned(Worker.get(parentRefGet<BundleV2>(ctx)));
      try {
        let step = Step.Pending;
        const log = Log.init();
        // forgot to set source_index
        const headersToWatch = pinned(new Vec<Pinned<Buf>>());
        const contentsOrFd = this2.contentsOrFd;
        let maybeOwnedFile: MaybeOwnedFile | null;
        if (contentsOrFd.kind === ContentsOrFdKind.Fd) {
          const valid = fdUnwrapValid(contentsOrFd.file);
          maybeOwnedFile = valid !== null ? { kind: MaybeOwnedFileKind.Borrowed, value: valid } : null;
        } else {
          maybeOwnedFile = null;
        }
        let fileToWatch: MaybeOwnedFile | null = maybeOwnedFile;
        let fileToWatchLives = true;
        try {
          let value: ResultValue;
          block: {
            const stage2 = this2.stage;
            this2.stage = { kind: ParseTaskStageKind.NeedsSourceCode } as ParseTaskStage;
            const stage = stage2;
            let oldLives = true;
            try {
              let entry: Pinned<EntryU8s>;
              if (stage2.kind === ParseTaskStageKind.NeedsParse) {
                const entry2 = stage2.value;
                oldLives = false;
                entry = entry2;
              } else {
                const rest = caught((): Pinned<EntryU8s> => getSourceCode(this2, worker.value, log), ThrownBundlerErrorError);
                let read: Pinned<EntryU8s> | ThrownBundlerErrorError;
                if (!(rest instanceof ThrownBundlerErrorError) && log.hasErrors()) {
                  try {
                    read = new ThrownBundlerErrorError({ kind: BundlerErrorErrorKind.SyntaxError });
                  } finally {
                    dropResolverCacheEntryU8s(rest);
                  }
                } else {
                  read = rest;
                }
                const read3 = read;
                let readLives = true;
                try {
                  if (read instanceof ThrownBundlerErrorError) {
                    value = {
                      kind: ResultValueKind.Err,
                      value: new ResultError(read.error, step, log, this2.knownTarget, this2.sourceIndex),
                    };
                    break block;
                  }
                  const entry2 = read;
                  readLives = false;
                  const entry4 = entry2;
                  let entry2PartLives = true;
                  let entry2Lives = true;
                  try {
                    if (usesIoPool()) {
                      entry2PartLives = false;
                      const file2 = entry2.file;
                      let file3: MaybeOwnedFile | null;
                      if (file2 !== null) {
                        if (parentRefGet(ctx).bunWatcher !== null) {
                          file3 = file2;
                        } else {
                          dropMaybeOwnedFile(file2);
                          file3 = null;
                        }
                      } else {
                        file3 = null;
                      }
                      const file = file3;
                      const next: ParseTaskStage = {
                        kind: ParseTaskStageKind.NeedsParse,
                        value: new EntryU8s(entry2.contents, file3),
                      };
                      dropParseTaskStage(this2.stage);
                      this2.stage = next;
                      const pool = parentRefGet(ctx).graph.pool;
                      this2Lives = false;
                      pool.scheduleInsideThreadPool(this2);
                      return;
                    }
                    entry2Lives = false;
                    entry = entry2;
                  } finally {
                    if (entry2Lives) {
                      if (entry2PartLives) {
                        if (entry4.file !== null) dropMaybeOwnedFile(entry4.file);
                      }
                    }
                  }
                } finally {
                  if (readLives) {
                    if (!(read3 instanceof ThrownBundlerErrorError)) dropResolverCacheEntryU8s(read3);
                  }
                }
              }
              // Without a watcher, a file that the task opened closes here.
              const file = entry.file;
              let file2: MaybeOwnedFile | null;
              if (file !== null) {
                if (parentRefGet(ctx).bunWatcher !== null) {
                  file2 = file;
                } else {
                  dropMaybeOwnedFile(file);
                  file2 = null;
                }
              } else {
                file2 = null;
              }
              const old = fileToWatch;
              if (fileToWatchLives) {
                if (old !== null) dropMaybeOwnedFile(old);
              }
              fileToWatch = file2;
              fileToWatchLives = true;
              aliasableBoxAsPtr();
              const contents = entry.contents;
              let ast: Pinned<Success> | ThrownBundlerErrorError;
              try {
                const ref = new Ref<Step>(step);
                try {
                  ast = runWithSourceCode(this2, worker.value, ref, log, contents, headersToWatch);
                } finally {
                  step = ref.value;
                }
              } catch (e) {
                if (!(e instanceof ThrownBundlerErrorError)) throw e;
                ast = e;
              }
              if (!(ast instanceof ThrownBundlerErrorError)) {
                // When using HMR, always flag asts with errors as parse failures.
                // Not done outside of the dev server out of fear of breaking existing code.
                if (parentRefGet(ctx).transpiler.options.hasDevServer() && ast.log.hasErrors()) {
                  value = {
                    kind: ResultValueKind.Err,
                    value: new ResultError(
                      { kind: BundlerErrorErrorKind.SyntaxError },
                      Step.Parse,
                      ast.log,
                      this2.knownTarget,
                      this2.sourceIndex,
                    ),
                  };
                  break block;
                }
                value = { kind: ResultValueKind.Success, value: ast };
                break block;
              }
              const e = ast.error;
              if (e.kind === BundlerErrorErrorKind.EmptyAST) {
                value = { kind: ResultValueKind.Empty, sourceIndex: this2.sourceIndex };
                break block;
              }
              value = { kind: ResultValueKind.Err, value: new ResultError(/* err */ e, step, log, this2.knownTarget, this2.sourceIndex) };
              break block;
            } finally {
              if (oldLives) dropParseTaskStage(stage);
            }
          }
          // `ExternalFreeFunction`
          // doesn't derive `Copy`, so move it out (task is consumed here).
          const old = this2.externalFreeFunction;
          this2.externalFreeFunction = ExternalFreeFunction.default();
          fileToWatchLives = false;
          const result = pinned(new Result(ctx, value, fileToWatch, headersToWatch.moved(), /* external */ old));
          let resultLives = true;
          try {
            // Before the post: the bundle can then finish and free what the task borrows.
            this2Lives = false;
            dropParseTask(this2);
            resultLives = false;
            postResult(result);
            return;
          } finally {
            if (resultLives) dropParseTaskResult(result);
          }
        } finally {
          if (fileToWatchLives) {
            if (fileToWatch !== null) dropMaybeOwnedFile(fileToWatch);
          }
        }
      } finally {
        dropWorkerGuard(worker);
      }
      unreachable();
    } finally {
      if (this2Lives) dropParseTask(this2);
    }
    unreachable();
  } finally {
    if (thisPartLives) dropParseTaskStage(this_.stage);
  }
  unreachable();
}

export function onCompleteMini(result: Pinned<Result> | null, ctx: BundleV2 | null): void {
  const result2 = take(result);
  const bundle = ctx!;
  BundleV2.onParseTaskComplete(result2, bundle);
}

export function onComplete(result: Pinned<Result>): void {
  "use inline";
  BundleV2.onParseTaskComplete(result, result.ctx);
}

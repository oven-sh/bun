"use on demand";
import { Buf, bytesOf32, bytesOf64, oneByte, orderOfBytes, twoBytes } from "../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, bytesOf, isAsciiUpper, isSame, isText, kept, startsWithText } from "../../rust/bytes.ts";
import { Ref, caught, unreachable } from "../../rust/core.ts";
import { numberAbs, numberIsFinite, u32OfFloat } from "../../rust/formatting.ts";
import { positionFrom, with3 } from "../../rust/lists.ts";
import { storedAll } from "../../rust/pointers.ts";
import { Vec, pinned, vecOf } from "../../rust/vec.ts";
import { bitOf, ch, letters, subarray, u64 } from "dough";
import { ParseEntryParser as Parser, ResultKind, pNewExpr, pStoreNameInRef } from "../ahead.ts";
import type { Ast } from "../ast/ast-result.ts";
import type { Binding } from "../ast/binding.ts";
import { type Call, CallUnwrap, Dot, type ENumber, EString, This, newNumber } from "../ast/e.ts";
import { type Data, DataKind as AstExprDataKind, type Expr, identifierIntoDataStore } from "../ast/expr.ts";
import type { Decl } from "../ast/g.ts";
import type { ImportRecord, Tag } from "../ast/import-record.ts";
import { type AstRef, LOC_EMPTY, type Loc, Log, RANGE_NONE, REF_NONE, Range, type Source, refEq } from "../ast/index.ts";
import { T } from "../ast/lexer-tables.ts";
import type { Loader } from "../ast/loader.ts";
import {
  AssignTarget,
  type ClauseItem,
  type LocRef,
  type NamedImport,
  type StmtOrExpr,
  storeRefAsPtr,
  storeRefFrom,
} from "../ast/nodes.ts";
import { ReactCompilerMode, ReplaceableExportMap, ServerComponentsMode } from "../ast/runtime.ts";
import { Kind, type Local } from "../ast/s.ts";
import type { Scope } from "../ast/scope.ts";
import { DataKind as AstStmtDataKind, type Stmt } from "../ast/stmt.ts";
import type { AstSymbol } from "../ast/symbol.ts";
import { containsAny, immutableIndexOfChar, indexEqualAny } from "../bun-core/string/immutable.ts";
import { ArrayHashMap, AutoContext, StringArrayHashMap, StringHashMap, StringSet } from "../collections/array-hash-map.ts";
import { sortSliceUnstableBy } from "../collections/index-sort.ts";
import { DataStruct, type Node, type PoolGuard, objectPoolGet_StringVoidMapTrue32__ObjectPoolStorage } from "../collections/pool.ts";
import { OfBytes3 } from "../common/manuals.ts";
import { ownIntoDataStore } from "../common/traits.ts";
import { ErrorKind, ThrownJsParserErrorError, errorFromJsParserLexerError, errorName } from "./error.ts";
import type { Define } from "./index.ts";
import { Lexer, ThrownJsParserLexerError } from "./lexer.ts";
import type { P } from "./parse/index.ts";
import type { Options } from "./parse/parse-entry.ts";
import type { Cow } from "../model/alloc/borrow.ts";
import { allocSliceFillDefault_U8 } from "../model/alloc/mimalloc-arena.ts";
import { appendTo } from "../model/ast.ts";
import { LocalKey2 } from "../model/std/thread/local.ts";
import type { Wyhash } from "../wyhash/index.ts";
import { RawEntryMutKind } from "../model/hashbrown/raw-entry.ts";

export const enum JSXImport {
  Jsx,
  JsxDEV,
  Jsxs,
  Fragment,
  CreateElement,
}

const TAG_OF_TABLE: Lasting<JSXImport[]> = [JSXImport.Jsx, JSXImport.JsxDEV, JSXImport.Jsxs, JSXImport.Fragment, JSXImport.CreateElement];

let OBJECT_POOL_DATA_HERE: PerThread<Pinned<LocalKey2<Pinned<DataStruct<Pinned<StringVoidMap>>>>> | null> = null;

function __OBJECT_POOL_DATA(): Pinned<LocalKey2<Pinned<DataStruct<Pinned<StringVoidMap>>>>> {
  return (OBJECT_POOL_DATA_HERE ??= pinned(new LocalKey2<Pinned<DataStruct<Pinned<StringVoidMap>>>>(atFirst())));
}

export function cloneAllowUnresolved(allowUnresolved: AllowUnresolved): AllowUnresolved {
  switch (allowUnresolved.kind) {
    case AllowUnresolvedKind.All:
      return { kind: AllowUnresolvedKind.All };
    case AllowUnresolvedKind.None:
      return { kind: AllowUnresolvedKind.None };
    case AllowUnresolvedKind.Patterns:
      return { kind: AllowUnresolvedKind.Patterns, first: allowUnresolved.first.map(x => kept(x)), second: allowUnresolved.second };
  }
}

export type TypeParameterFlag = u8;

export const enum Format {
  Esm,
  Iife,
  Cjs,
  InternalBakeDev,
}

export function formatIsEsm(self: Format): boolean {
  "use inline";
  if (self === Format.Esm) return true;
  return false;
}

export const enum AllowUnresolvedKind {
  /** Default. Skip all checks — current behavior. */
  All,
  /** Always error on dynamic specifiers. */
  None,
  /** Glob patterns; at least one must match the extracted shape. */
  Patterns,
}
export type AllowUnresolved =
  | { readonly kind: AllowUnresolvedKind.All }
  | { readonly kind: AllowUnresolvedKind.None }
  | { readonly kind: AllowUnresolvedKind.Patterns; readonly first: Lasting<Bytes[]>; readonly second: (a: Bytes, b: Bytes) => boolean };

export function ALLOW_UNRESOLVED_DEFAULT(): AllowUnresolved {
  return { kind: AllowUnresolvedKind.All };
}

/**
 * Normalize from raw CLI/JS input.
 * [] → .none, contains "*" → .all, else → .patterns
 * `matcher` supplies the glob predicate (typically `bun_glob::r#match`).
 */
export function allowUnresolvedFromStrings(strs: Lasting<Bytes[]>, matcher: (a: Bytes, b: Bytes) => boolean): AllowUnresolved {
  "use inline";
  if (strs.length === 0) return { kind: AllowUnresolvedKind.None };
  for (const s of strs) if (isText(s, "*")) return { kind: AllowUnresolvedKind.All };
  return { kind: AllowUnresolvedKind.Patterns, first: strs, second: matcher };
}

function atFirst(): DataStruct<Pinned<StringVoidMap>> {
  return DataStruct.default();
}

/** shape is the extracted template representation (may be ""). */
export function allowUnresolvedAllows(self: AllowUnresolved, shape: Bytes): boolean {
  switch (self.kind) {
    case AllowUnresolvedKind.All:
      return true;
    case AllowUnresolvedKind.None:
      return false;
    case AllowUnresolvedKind.Patterns: {
      const pats = self.first;
      const matcher = self.second;
      for (const p of pats) if (matcher(p, shape)) return true;
      return false;
    }
  }
}

/**
 * Port of `bake.Framework` (src/runtime/bake/mod.rs:129) — TYPE_ONLY
 * parser-side mirror. The full struct lives in `bake` (a
 * higher tier we cannot depend on here); the parser only consumes the
 * two nested option fields below (see `Parser._parse`),
 * so `fileSystemRouterTypes`/`builtInModules`
 * are intentionally elided.
 *
 * String fields are `Cow<'static, [u8]>` to match `bake/mod.rs`
 * (they are user-configured via `fromJS`, rewritten by
 * `Framework.resolve`, and freed on teardown). The parser only *borrows* them
 * for `'a` (parse lifetime), not `'static`, so `&'static [u8]` would
 * wrongly restrict callers to literal defaults — see PORTING.md
 * §Forbidden re: `&'static [T]` for arena-freed data.
 */
export class Framework implements Value {
  constructor(
    readonly serverComponents: Pinned<FrameworkServerComponents> | null,
    readonly reactFastRefresh: ReactFastRefresh | null,
  ) {}
}

function builtinhookmapGet(key: Bytes): BuiltInHook | null {
  switch (key.length) {
    case 5:
      if (isText(key, "useId")) return BuiltInHook.useId;
      return null;
    case 6:
      if (isText(key, "useRef")) return BuiltInHook.useRef;
      return null;
    case 7:
      if (isText(key, "useMemo")) return BuiltInHook.useMemo;
      return null;
    case 8:
      if (isText(key, "useState")) return BuiltInHook.useState;
      return null;
    case 9:
      if (isText(key, "useEffect")) return BuiltInHook.useEffect;
      return null;
    case 10:
      if (isText(key, "useContext")) return BuiltInHook.useContext;
      if (isText(key, "useReducer")) return BuiltInHook.useReducer;
      return null;
    case 11:
      if (isText(key, "useCallback")) return BuiltInHook.useCallback;
      return null;
    case 12:
      if (isText(key, "useFormState")) return BuiltInHook.useFormState;
      return null;
    case 13:
      if (isText(key, "useDebugValue")) return BuiltInHook.useDebugValue;
      if (isText(key, "useFormStatus")) return BuiltInHook.useFormStatus;
      if (isText(key, "useOptimistic")) return BuiltInHook.useOptimistic;
      if (isText(key, "useTransition")) return BuiltInHook.useTransition;
      return null;
    case 14:
      if (isText(key, "useActionState")) return BuiltInHook.useActionState;
      return null;
    case 15:
      if (isText(key, "useLayoutEffect")) return BuiltInHook.useLayoutEffect;
      return null;
    case 16:
      if (isText(key, "useDeferredValue")) return BuiltInHook.useDeferredValue;
      return null;
    case 18:
      if (isText(key, "useInsertionEffect")) return BuiltInHook.useInsertionEffect;
      return null;
    case 19:
      if (isText(key, "useImperativeHandle")) return BuiltInHook.useImperativeHandle;
      return null;
    case 20:
      if (isText(key, "useSyncExternalStore")) return BuiltInHook.useSyncExternalStore;
      return null;
    default:
      return null;
  }
}

/**
 * Mirror of `bake.Framework.ServerComponents` (bake/mod.rs:69). Named
 * `FrameworkServerComponents` here because `options::ServerComponents`
 * is already the `Runtime.Features.ServerComponentsMode` enum alias
 * (see re-export above).
 */
export class FrameworkServerComponents implements Value {
  unused: u8 = 0;

  constructor(
    /**
     * REQUIRED — no default; `fromJS` throws
     * if `serverRuntimeImportSource` is absent.
     */
    readonly serverRuntimeImport: Cow<Bytes, Pinned<Buf>>,
    readonly serverRegisterClientReference: Cow<Bytes, Pinned<Buf>>,
  ) {}
}

/** Port of `bake.Framework.ReactFastRefresh` (bake/mod.rs:101). */
export class ReactFastRefresh implements Value {
  constructor(readonly importSource: Cow<Bytes, Pinned<Buf>>) {}
}

export class Features implements Value {
  constructor(
    /**
     * Enable the React Fast Refresh transform. What this does exactly
     * is documented in js_parser, search for `const ReactRefresh`
     */
    public reactFastRefresh: boolean,
    /**
     * Run the React Compiler (auto-memoization) over the parsed AST
     * before the visit pass.
     */
    public reactCompiler: ReactCompilerMode,
    /**
     * Test-only: have the React Compiler read leading `// @key value`
     * fixture pragmas from the source. Set by the fixture runner.
     */
    public reactCompilerParseTestPragmas: boolean,
    /**
     * `hotModuleReloading` is specific to if we are using bun.bake.DevServer.
     * It can be enabled on the command line with --format=internal_bake_dev
     *
     * Standalone usage of this flag / usage of this flag
     * without '--format' set is an unsupported use case.
     */
    public hotModuleReloading: boolean,
    /** Control how the parser handles server components and server functions. */
    public serverComponents: ServerComponentsMode,
    public isMacroRuntime: boolean,
    public topLevelAwait: boolean,
    public autoImportJsx: boolean,
    public allowRuntime: boolean,
    public inlining: boolean,
    public injectJestGlobals: boolean,
    /** True for a `bun test` test file or preload, but not for the modules they import. */
    public isTestEntryPoint: boolean,
    /** Inject the globals from "vitest" instead of "bun:test". */
    public vitestGlobals: boolean,
    /** Bitset indexed like `Jest.GLOBALS`, set for the ones a script put on `globalThis` itself. */
    public ownTestGlobals: u32,
    public noMacros: boolean,
    readonly commonjsNamedExports: boolean,
    public minifySyntax: boolean,
    /** `--library` and `--dts`: the output has to type check once the types of its sources are put back. */
    public isLibrary: boolean,
    public minifyIdentifiers: boolean,
    /** Preserve function/class names during minification (CLI: --keep-names) */
    public minifyKeepNames: boolean,
    public minifyWhitespace: boolean,
    public deadCodeElimination: boolean,
    public setBreakpointOnFirstLine: boolean,
    public trimUnusedImports: boolean,
    /** Allow runtime usage of require(), converting `require` into `__require` */
    public autoPolyfillRequire: boolean,
    readonly replaceExports: Inline<Pinned<ReplaceableExportMap>>,
    /**
     * Scan for '// @bun' at the top of this file, halting a parse if it is
     * seen. This is used in `bun run` after a `bun build --target=bun`,
     * and you know the contents is already correct.
     *
     * This comment must never be used manually.
     */
    public dontBundleTwice: boolean,
    /** Only hashed: `js_printer::Options.codeCoverage` changes the source map that is cached. */
    public codeCoverage: boolean,
    /**
     * This is a list of packages which even when require() is used, we will
     * instead convert to ESM import statements.
     *
     * This is not normally a safe transformation.
     *
     * So we have a list of packages which we know are safe to do this with.
     */
    public unwrapCommonjsPackages: Lasting<Bytes[]>,
    public commonjsAtRuntime: boolean,
    /** See `deferRequires::LOADS`. */
    public listsLoads: boolean,
    /** See `defer_requires.rs`. Needs `listsLoads`. */
    public defersRequires: boolean,
    public unwrapCommonjsToEsm: boolean,
    public emitDecoratorMetadata: boolean,
    public standardDecorators: boolean,
    /**
     * If true and if the source is transpiled as cjs, don't wrap the module.
     * This is used for `--print` entry points so we can get the result.
     */
    public removeCjsModuleWrapper: boolean,
    public lowerUsing: boolean,
    /** The printer escapes everything that is not ASCII. */
    public asciiOnly: boolean,
    /**
     * Feature flags for dead-code elimination via `import { feature } from "bun:bundle"`
     * When `feature("FLAG_NAME")` is called, it returns true if FLAG_NAME is in this set.
     *
     * `null` ≡ the empty static set (contributes nothing to the hash).
     * Owned `Box` (not `&'static`) — freed on `BundleOptions` teardown.
     * Leaking to satisfy a `&'static` would be an unbounded leak
     * in watch/dev-server mode.
     */
    public bundlerFeatureFlags: Pinned<StringSet> | null,
    /** `Define.userHash` of this parse's define table (runtime transpiler cache key). */
    public defineHash: u64 | null,
    /**
     * REPL mode: transforms code for interactive evaluation
     * - Wraps lone object literals `{...}` in parentheses
     * - Hoists variable declarations for REPL persistence
     * - Wraps last expression in { value: expr } for result capture
     * - Assigns functions to context for persistence
     */
    public replMode: boolean,
    readonly jsxOptimizationInline: boolean,
  ) {}

  moved(): Features {
    return new Features(
      this.reactFastRefresh,
      this.reactCompiler,
      this.reactCompilerParseTestPragmas,
      this.hotModuleReloading,
      this.serverComponents,
      this.isMacroRuntime,
      this.topLevelAwait,
      this.autoImportJsx,
      this.allowRuntime,
      this.inlining,
      this.injectJestGlobals,
      this.isTestEntryPoint,
      this.vitestGlobals,
      this.ownTestGlobals,
      this.noMacros,
      this.commonjsNamedExports,
      this.minifySyntax,
      this.isLibrary,
      this.minifyIdentifiers,
      this.minifyKeepNames,
      this.minifyWhitespace,
      this.deadCodeElimination,
      this.setBreakpointOnFirstLine,
      this.trimUnusedImports,
      this.autoPolyfillRequire,
      this.replaceExports.moved(),
      this.dontBundleTwice,
      this.codeCoverage,
      this.unwrapCommonjsPackages,
      this.commonjsAtRuntime,
      this.listsLoads,
      this.defersRequires,
      this.unwrapCommonjsToEsm,
      this.emitDecoratorMetadata,
      this.standardDecorators,
      this.removeCjsModuleWrapper,
      this.lowerUsing,
      this.asciiOnly,
      this.bundlerFeatureFlags,
      this.defineHash,
      this.replMode,
      this.jsxOptimizationInline,
    );
  }

  static default(): Features {
    "use inline";
    return new Features(
      /* reactFastRefresh */ false,
      ReactCompilerMode.Disabled,
      /* reactCompilerParseTestPragmas */ false,
      /* hotModuleReloading */ false,
      ServerComponentsMode.None,
      /* isMacroRuntime */ false,
      /* topLevelAwait */ false,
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
    );
  }

  /**
   * Initialize bundler feature flags for dead-code elimination via `import { feature } from "bun:bundle"`.
   * Returns an owned `Box<StringSet>`, or `null` if no flags are provided.
   * Keys are kept sorted so iteration order is deterministic (for RuntimeTranspilerCache hashing).
   */
  static initBundlerFeatureFlags(featureFlags: Lasting<Bytes[]>): Pinned<StringSet> | null {
    // Empty path returns `null` (≡ static empty). Owned `Box` per
    // PORTING.md §Forbidden — never leak.
    if (featureFlags.length === 0) return null;
    // `StringSet` preserves insertion order and has no in-place key sort,
    // so sort the inputs first; the resulting `keys()` iteration order
    // is then byte-lexicographic.
    const sorted = pinned(vecOf(featureFlags.slice()));
    sortSliceUnstableBy<Bytes>(sorted.all(), (a, b) => orderOfBytes(a, b));
    const set = pinned(StringSet.new());
    for (const flag of sorted.all()) set.insert(flag);
    return set;
  }

  hashForRuntimeTranspiler(this: Pinned<Features>, hasher: Pinned<Wyhash>): void {
    // `hashTestFeaturesForRuntimeTranspiler` hashes `injectJestGlobals` and `vitestGlobals`.
    const bools: Lasting<boolean[]> = [
      this.topLevelAwait,
      this.autoImportJsx,
      this.allowRuntime,
      this.inlining,
      this.commonjsNamedExports,
      this.minifySyntax,
      this.minifyIdentifiers,
      this.minifyKeepNames,
      this.deadCodeElimination,
      this.setBreakpointOnFirstLine,
      this.trimUnusedImports,
      this.dontBundleTwice,
      this.codeCoverage,
      this.commonjsAtRuntime,
      this.emitDecoratorMetadata,
      this.standardDecorators,
      this.lowerUsing,
      this.replMode,
      this.asciiOnly,
    ];
    // `[bool; N]` is N bytes of 0x00/0x01.
    hasher.update(
      storedAll(bools, 1, (bytes, to, at) => {
        to[at] |= bitOf(bytes);
      }),
    );
    hasher.update(oneByte(this.reactCompiler));
    // `P.runsImportsInTurn` depends on both, even when `P.usesTestApi` is false. Other files hash nothing extra.
    if (this.isTestEntryPoint) hasher.update(twoBytes(ch("e"), bitOf(this.vitestGlobals)));
    if (this.listsLoads) hasher.update(twoBytes(ch("l"), bitOf(this.defersRequires)));
    // Hash --feature flags. These directly affect transpiled output via
    // feature("NAME") replacement in visit_expr.rs. When empty, we add
    // nothing to the hash so existing cache entries remain valid.
    // Keys are sorted in init_bundler_feature_flags so flag order on the CLI doesn't matter.
    const flags = this.bundlerFeatureFlags;
    if (flags !== null) {
      for (const flag of flags.keys()) {
        hasher.update(flag);
        hasher.update(letters("\u0000"));
      }
    }
    // Define pairs and `--drop` entries. `null` adds nothing, like an empty flag set.
    const defineHash = this.defineHash;
    if (defineHash !== null) {
      hasher.update(letters("define"));
      hasher.update(bytesOf64(defineHash));
    }
  }

  /** Only part of the cache key for a file with `P.usesTestApi`. */
  hashTestFeaturesForRuntimeTranspiler(this: Pinned<Features>, hasher: Pinned<Wyhash>): void {
    "use inline";
    hasher.update(twoBytes(bitOf(this.injectJestGlobals), bitOf(this.vitestGlobals)));
    hasher.update(bytesOf32(this.ownTestGlobals));
  }

  shouldUnwrapRequire(this: Pinned<Features>, packageName: Bytes): boolean {
    "use inline";
    return packageName.length !== 0 && indexEqualAny(this.unwrapCommonjsPackages, packageName) !== null;
  }
}

export class __ObjectPoolStorage implements Value {
  static with(
    f: (a: Pinned<DataStruct<Pinned<StringVoidMap>>>) => Pinned<Node<Pinned<StringVoidMap>>> | null,
  ): Pinned<Node<Pinned<StringVoidMap>>> | null {
    "use inline";
    const cell = __OBJECT_POOL_DATA().value;
    return f(cell);
  }
}

export class ExprListLoc implements Value {
  constructor(
    readonly list: Pinned<Vec<Expr>>,
    readonly loc: Loc,
  ) {}
}

export const LOC_MODULE_SCOPE: Loc = -100;

export class DeferredImportNamespace implements Value {
  constructor(
    public namespace: LocRef,
    public importRecordId: u32,
    /**
     * Scope the namespace binding lives in. Used by
     * `importsToConvertFromDynamicImport` to bail when a direct
     * `eval()` can observe the binding by name. Unused by
     * `importsToConvertFromRequire`.
     */
    readonly scope: Pinned<Scope> | null,
  ) {}
}

export const enum SkipTypeParameterResult {
  DidNotSkipAnything,
  CouldBeTypeCast,
  DefinitelyTypeParameters,
}

function FromFrom(x: JSXImport): string {
  "use inline";
  switch (x) {
    case JSXImport.Jsx:
      return "jsx";
    case JSXImport.JsxDEV:
      return "jsxDEV";
    case JSXImport.Jsxs:
      return "jsxs";
    case JSXImport.Fragment:
      return "Fragment";
    default:
      return "createElement";
  }
}

/** The import-clause name as it appears in source. */
export function jsxImportTagName(self: JSXImport): Bytes {
  "use inline";
  const s = FromFrom(self);
  return bytesNear(s);
}

export class JSXImportSymbols implements Value {
  constructor(
    public jsx: LocRef | null,
    public jsxDev: LocRef | null,
    public jsxs: LocRef | null,
    public fragment: LocRef | null,
    public createElement: LocRef | null,
  ) {}

  static default(): JSXImportSymbols {
    return new JSXImportSymbols(/* jsx */ null, /* jsxDev */ null, /* jsxs */ null, /* fragment */ null, /* createElement */ null);
  }

  get(this: Pinned<JSXImportSymbols>, name: Bytes): AstRef | null {
    if (isText(name, "jsx")) {
      const jsx = this.jsx;
      return jsx !== null ? jsx.ref_ : null;
    }
    if (isText(name, "jsxDEV")) {
      const jsxDev = this.jsxDev;
      return jsxDev !== null ? jsxDev.ref_ : null;
    }
    if (isText(name, "jsxs")) {
      const jsxs = this.jsxs;
      return jsxs !== null ? jsxs.ref_ : null;
    }
    if (isText(name, "Fragment")) {
      const fragment = this.fragment;
      return fragment !== null ? fragment.ref_ : null;
    }
    if (isText(name, "createElement")) {
      const element = this.createElement;
      return element !== null ? element.ref_ : null;
    }
    return null;
  }

  getWithTag(this: Pinned<JSXImportSymbols>, tag: JSXImport): AstRef | null {
    switch (tag) {
      case JSXImport.Jsx: {
        const jsx = this.jsx;
        return jsx !== null ? jsx.ref_ : null;
      }
      case JSXImport.JsxDEV: {
        const jsxDev = this.jsxDev;
        return jsxDev !== null ? jsxDev.ref_ : null;
      }
      case JSXImport.Jsxs: {
        const jsxs = this.jsxs;
        return jsxs !== null ? jsxs.ref_ : null;
      }
      case JSXImport.Fragment: {
        const fragment = this.fragment;
        return fragment !== null ? fragment.ref_ : null;
      }
      default: {
        const element = this.createElement;
        return element !== null ? element.ref_ : null;
      }
    }
  }

  tagOf(this: Pinned<JSXImportSymbols>, ref_: AstRef): JSXImport | null {
    let found: JSXImport | null = null;
    for (const item of TAG_OF_TABLE) {
      const astRef = this.getWithTag(item);
      if (astRef !== null && refEq(astRef, ref_)) {
        found = item;
        break;
      }
    }
    return found;
  }

  set(this: Pinned<JSXImportSymbols>, tag: JSXImport, locRef: LocRef): void {
    switch (tag) {
      case JSXImport.Jsx:
        this.jsx = locRef;
        return;
      case JSXImport.JsxDEV:
        this.jsxDev = locRef;
        return;
      case JSXImport.Jsxs:
        this.jsxs = locRef;
        return;
      case JSXImport.Fragment:
        this.fragment = locRef;
        return;
      default:
        this.createElement = locRef;
        return;
    }
  }

  runtimeImportNames(this: Pinned<JSXImportSymbols>, buf: Ref<[Bytes, Bytes, Bytes]>): Lasting<Bytes[]> {
    let i: usize = 0;
    // we should never end up with this in the same file
    if (this.jsxDev !== null) {
      buf.value = [letters("jsxDEV"), buf.value[1], buf.value[2]];
      i++;
    }
    // we should never end up with this in the same file
    if (this.jsx !== null) {
      buf.value = [letters("jsx"), buf.value[1], buf.value[2]];
      i++;
    }
    if (this.jsxs !== null) {
      buf.value = with3(buf.value, i, letters("jsxs"));
      i++;
    }
    if (this.fragment !== null) {
      buf.value = with3(buf.value, i, letters("Fragment"));
      i++;
    }
    return subarray([buf.value[0], buf.value[1], buf.value[2]], 0, i);
  }

  sourceImportNames(this: Pinned<JSXImportSymbols>): Lasting<Bytes[]> {
    "use inline";
    if (this.createElement !== null) return [letters("createElement")];
    return [];
  }
}

/** TypeScript 5.0 */
export const TYPE_PARAMETER_FLAG_ALLOW_CONST_MODIFIER: TypeParameterFlag = 1 << 1;

/** Allow "<>" without any type parameters */
export const TYPE_PARAMETER_FLAG_ALLOW_EMPTY_TYPE_PARAMETERS: TypeParameterFlag = 1 << 2;

/** TypeScript 4.7 */
export const TYPE_PARAMETER_FLAG_ALLOW_IN_OUT_VARIANCE_ANNOTATIONS: TypeParameterFlag = 1 << 0;

export function chaiImportsName(alias: Bytes): Bytes | null {
  "use inline";
  let found: Bytes | null = null;
  for (const item of [letters("assert"), letters("should")] as const) {
    if (isSame(item, alias)) {
      found = item;
      break;
    }
  }
  return found;
}

export const ARGUMENTS_STR: Bytes = bytesOf("arguments");

export const EXPORTS_STRING_NAME: Bytes = bytesOf("exports");

export class MacroRefData implements Value {
  constructor(
    readonly importRecordId: u32,
    /**
     * if name is None the macro is imported as a namespace import
     * import * as macros from "./macros.js" with {type: "macro"};
     */
    readonly name: Bytes | null,
  ) {}
}

export const enum SubstitutionKind {
  Success,
  Failure,
  Continue,
}
export type Substitution =
  | { readonly kind: SubstitutionKind.Success; readonly value: Expr }
  | { readonly kind: SubstitutionKind.Failure; readonly value: Expr }
  | { readonly kind: SubstitutionKind.Continue };

/**
 * If we are currently in a hoisted child of the module scope, relocate these
 * declarations to the top level and return an equivalent assignment statement.
 * Make sure to check that the declaration kind is "var" before calling this.
 * And make sure to check that the returned statement is not the zero value.
 *
 * This is done to make some transformations non-destructive
 * Without relocating vars to the top level, simplifying this:
 * if (false) var foo = 1;
 * to nothing is unsafe
 * Because "foo" was defined. And now it's not.
 */
export class RelocateVars implements Value {
  constructor(
    readonly stmt: Stmt | null,
    readonly ok: boolean,
  ) {}
}

export const enum RelocateVarsMode {
  Normal,
  ForInOrForOf,
}

export class VisitArgsOpts implements Value {
  constructor(
    readonly body: Lasting<Stmt[]>,
    readonly hasRestArg: boolean,
    /** This is true if the function is an arrow function or a method */
    readonly isUniqueFormalParameters: boolean,
  ) {}
}

export class VisitDeclOpts implements Value {
  constructor(
    readonly wasAnonymousNamedExpr: boolean,
    readonly couldBeConstValue: boolean,
    readonly couldBeMacro: boolean,
  ) {}
}

export class TransposeState implements Value {
  constructor(
    public isAwaitTarget: boolean,
    readonly isThenCatchTarget: boolean,
    readonly isRequireImmediatelyAssignedToDecl: boolean,
    readonly loc: Loc,
    public importLoader: Loader | null,
    public importOptions: Expr,
  ) {}

  copy(): TransposeState {
    return new TransposeState(
      this.isAwaitTarget,
      this.isThenCatchTarget,
      this.isRequireImmediatelyAssignedToDecl,
      this.loc,
      this.importLoader,
      this.importOptions,
    );
  }
}

const enum JSXTagDataKind {
  Fragment,
  Tag,
}
type JSXTagData = { readonly kind: JSXTagDataKind.Fragment } | { readonly kind: JSXTagDataKind.Tag; readonly value: Expr };

export function jsxTagDataAsExpr(self: JSXTagData): Expr | null {
  "use inline";
  if (self.kind === JSXTagDataKind.Tag) return self.value;
  return null;
}

export class JSXTag implements Value {
  constructor(
    readonly data: JSXTagData,
    readonly range: Range,
    /** Empty string for fragments. */
    public name: Bytes,
  ) {}

  static parse<U extends boolean, V extends boolean>(p: P<U, V>): JSXTag {
    const loc = p.parserLikeLexer().loc();
    // A missing tag is a fragment
    if (p.parserLikeLexer().token === T.TGreaterThan) return new JSXTag({ kind: JSXTagDataKind.Fragment }, new Range(loc, 0), NOTHING);
    // The tag is an identifier
    let name = p.parserLikeLexer().identifier;
    let tagRange = p.parserLikeLexer().range();
    try {
      p.parserLikeLexer().expectInsideJsxElementWithName(T.TIdentifier, letters("JSX element name"));
    } catch (e) {
      if (!(e instanceof ThrownJsParserLexerError)) throw e;
      throw new ThrownJsParserErrorError(errorFromJsParserLexerError(e.error));
    }
    // Certain identifiers are strings
    // <div
    // <button
    // <Hello-Button, <ns:button (any name containing '-' or ':')
    if (containsAny(name, letters("-:")) || (p.parserLikeLexer().token !== T.TDot && name[0] >= ch("a") && name[0] <= ch("z"))) {
      return new JSXTag(
        { kind: JSXTagDataKind.Tag, value: pNewExpr(p, pinned(EString.init(name)), loc, ownIntoDataStore) },
        tagRange,
        name,
      );
    }
    // Otherwise, this is an identifier
    // <Button>
    const ref_ = pStoreNameInRef(p, name);
    let tag = pNewExpr(p, ref_, loc, identifierIntoDataStore);
    // Parse a member expression chain
    // <Button.Red>
    while (p.parserLikeLexer().token === T.TDot) {
      try {
        p.parserLikeLexer().nextInsideJsxElement();
      } catch (e) {
        if (!(e instanceof ThrownJsParserLexerError)) throw e;
        throw new ThrownJsParserErrorError(errorFromJsParserLexerError(e.error));
      }
      const memberRange = p.parserLikeLexer().range();
      const member = p.parserLikeLexer().identifier;
      try {
        p.parserLikeLexer().expectInsideJsxElement(T.TIdentifier);
      } catch (e) {
        if (!(e instanceof ThrownJsParserLexerError)) throw e;
        throw new ThrownJsParserErrorError(errorFromJsParserLexerError(e.error));
      }
      const index = immutableIndexOfChar(member, ch("-"));
      if (index !== null) {
        const source = p.parserLikeSource();
        p.logPtr().addError(source, (memberRange.loc + index) | 0, letters('Unexpected "-"'));
        throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
      }
      const newName = allocSliceFillDefault_U8(name.length + 1 + member.length);
      newName.set(name);
      newName[name.length] = ch(".");
      newName.set(member, name.length + 1);
      name = newName;
      tagRange = tagRange.withLen((((memberRange.loc + memberRange.len) | 0) - tagRange.loc) | 0);
      tag = pNewExpr(
        p,
        pinned(
          new Dot(
            /* target */ tag,
            /* name */ member,
            memberRange.loc,
            /* optionalChain */ null,
            /* canBeRemovedIfUnused */ false,
            /* callCanBeUnwrappedIfUnused */ CallUnwrap.Never,
            /* isImportPropertyUse */ false,
          ),
        ),
        loc,
        ownIntoDataStore,
      );
    }
    return new JSXTag({ kind: JSXTagDataKind.Tag, value: tag }, tagRange, name);
  }
}

export class ExprOrLetStmt implements Value {
  constructor(
    readonly stmtOrExpr: StmtOrExpr,
    readonly decls: Lasting<Pinned<Decl>[]>,
  ) {}

  withStmtOrExpr(value: StmtOrExpr): ExprOrLetStmt {
    "use inline";
    return new ExprOrLetStmt(value, this.decls);
  }
}

export const enum AsyncPrefixExpression {
  None,
  IsYield,
  IsAsync,
  IsAwait,
}

/**
 * Hot path: called once for *every* identifier-prefix expression in
 * `pfxTIdentifier`, i.e. once per non-keyword identifier token in the
 * source. The previous `phf::phf_map!` lookup was the dominant caller of
 * `phf_shared::hash` (SipHash) in the three.js bundle profile (~1.3%
 * self time, mis-attributed to `bun_resolver` after ICF folded the
 * duplicate `hash<[u8]>` bodies). All three keywords are exactly 5 ASCII
 * bytes and start with 'a'/'y', so a length gate plus one fixed-array
 * match rejects the overwhelming majority of identifiers in a single
 * branch with no hashing.
 */
export function asyncPrefixExpressionFind(ident: Bytes): AsyncPrefixExpression {
  "use inline";
  if (ident.length !== 5) return AsyncPrefixExpression.None;
  // `try_into().unwrap()` folds away — len just checked.
  if (isText(ident, "async")) return AsyncPrefixExpression.IsAsync;
  if (isText(ident, "await")) return AsyncPrefixExpression.IsAwait;
  if (isText(ident, "yield")) return AsyncPrefixExpression.IsYield;
  return AsyncPrefixExpression.None;
}

export function statementCaresAboutScope(stmt: Stmt): boolean {
  const data = stmt.data;
  switch (data.kind) {
    case AstStmtDataKind.SBlock:
    case AstStmtDataKind.SEmpty:
    case AstStmtDataKind.SDebugger:
    case AstStmtDataKind.SExpr:
    case AstStmtDataKind.SIf:
    case AstStmtDataKind.SFor:
    case AstStmtDataKind.SForIn:
    case AstStmtDataKind.SForOf:
    case AstStmtDataKind.SDoWhile:
    case AstStmtDataKind.SWhile:
    case AstStmtDataKind.SWith:
    case AstStmtDataKind.STry:
    case AstStmtDataKind.SSwitch:
    case AstStmtDataKind.SReturn:
    case AstStmtDataKind.SThrow:
    case AstStmtDataKind.SBreak:
    case AstStmtDataKind.SContinue:
    case AstStmtDataKind.SLabel:
      return false;
    case AstStmtDataKind.SLocal: {
      const local = data.value;
      return storeRefAsPtr<Pinned<Local>>(local)!.kind !== Kind.KVar;
    }
    case AstStmtDataKind.SDirective:
      // With `keepDirectives` the string that starts a block is one. Outside the block it could become
      // the directive of a function.
      return true;
    default:
      return true;
  }
}

/** What the parent expression does with "x". */
export const enum UsedAs {
  Value,
  /** "x()" */
  CallTarget,
  /** "x``" */
  TemplateTag,
  /** "delete x" */
  DeleteTarget,
  /** "x = a", "[x] = a", "for (x of a)" */
  AssignTarget,
  /** "x += a", "x++" */
  UpdateTarget,
  /** "x.a", "x[a]", but not "delete x.a" */
  Object,
  /** "x.a()", "x.a.b()" */
  ObjectOfCallTarget,
  /** "const a = x" */
  Initializer,
  /** "const { a } = x" */
  DestructuredInitializer,
  /** "Object.keys(x)" */
  ObjectKeysArgument,
}

export function usedAsIsAssigned(self: UsedAs): boolean {
  "use inline";
  if (self === UsedAs.AssignTarget || self === UsedAs.UpdateTarget) return true;
  return false;
}

export function usedAsIsAssignedOrDeleted(self: UsedAs): boolean {
  "use inline";
  return usedAsIsAssigned(self) || self === UsedAs.DeleteTarget;
}

/** Both pass `this`. */
export function usedAsIsCallee(self: UsedAs): boolean {
  "use inline";
  if (self === UsedAs.CallTarget || self === UsedAs.TemplateTag) return true;
  return false;
}

/** The parent only reads, calls or assigns a property of this. */
export function usedAsIsObject(self: UsedAs): boolean {
  "use inline";
  if (self === UsedAs.Object || self === UsedAs.ObjectOfCallTarget || self === UsedAs.DestructuredInitializer) return true;
  return false;
}

export function usedAsIsInitializer(self: UsedAs): boolean {
  "use inline";
  if (self === UsedAs.Initializer || self === UsedAs.DestructuredInitializer) return true;
  return false;
}

/** The call that `--drop` removes if this is one of its names. */
export function usedAsLeadsToCall(self: UsedAs): boolean {
  "use inline";
  if (self === UsedAs.CallTarget || self === UsedAs.ObjectOfCallTarget) return true;
  return false;
}

/** The use of "x" when this is the use of "[x]" or "{ a: x }". */
export function usedAsOfItem(self: UsedAs): UsedAs {
  "use inline";
  if (usedAsIsAssigned(self)) return self;
  return UsedAs.Value;
}

export function usedAsFrom(target: AssignTarget): UsedAs {
  "use inline";
  switch (target) {
    case AssignTarget.None:
      return UsedAs.Value;
    case AssignTarget.Replace:
      return UsedAs.AssignTarget;
    default:
      return UsedAs.UpdateTarget;
  }
}

/**
 * This function exists to tie all of these checks together in one place
 * This can sometimes show up on benchmarks as a small thing.
 */
export function isEvalOrArguments(name: Bytes): boolean {
  "use inline";
  return isText(name, "eval") || isText(name, "arguments");
}

export const enum StmtsKind {
  None,
  LoopBody,
  SwitchStmt,
  FnBody,
}

export class ExprBindingTuple implements Value {
  unused: u8 = 0;

  constructor(
    readonly expr: Expr | null,
    readonly binding: Binding | null,
  ) {}
}

export class TempRef implements Value {
  constructor(readonly ref: AstRef) {}
}

export class ThenCatchChain implements Value {
  constructor(
    readonly nextTarget: Data,
    readonly hasMultipleArgs: boolean,
    readonly hasCatch: boolean,
  ) {}
}

export class ParsedPath implements Value {
  constructor(
    readonly loc: Loc,
    readonly text: Bytes,
    readonly isMacro: boolean,
    readonly importTag: Tag,
    readonly loader: Loader | null,
  ) {}

  withIsMacro(value: boolean): ParsedPath {
    "use inline";
    return new ParsedPath(this.loc, this.text, /* isMacro */ value, this.importTag, this.loader);
  }

  withLoader(value: Loader | null): ParsedPath {
    "use inline";
    return new ParsedPath(this.loc, this.text, this.isMacro, this.importTag, /* loader */ value);
  }

  withImportTag(value: Tag): ParsedPath {
    "use inline";
    return new ParsedPath(this.loc, this.text, this.isMacro, /* importTag */ value, this.loader);
  }
}

export const enum StrictModeFeature {
  DeleteBareName,
  EvalOrArguments,
  ReservedWord,
  WithStatement,
}

export class InvalidLoc implements Value {
  constructor(
    readonly loc: Loc,
    readonly kind: InvalidLocTag,
  ) {}

  addError(log: Log, source: Pinned<Source>): void {
    "use cold";
    const kind = this.kind;
    let text: Bytes;
    switch (kind) {
      case InvalidLocTag.Spread:
        text = letters("Unexpected trailing comma after rest element");
        break;
      case InvalidLocTag.Parentheses:
        text = letters("Unexpected parentheses in binding pattern");
        break;
      case InvalidLocTag.Getter:
        text = letters("Unexpected getter in binding pattern");
        break;
      case InvalidLocTag.Setter:
        text = letters("Unexpected setter in binding pattern");
        break;
      case InvalidLocTag.Method:
        text = letters("Unexpected method in binding pattern");
        break;
      default:
        text = letters("Invalid binding pattern");
        break;
    }
    log.addError(source, this.loc, text);
  }
}

export const enum InvalidLocTag {
  Spread,
  Parentheses,
  Getter,
  Setter,
  Method,
  Unknown,
}

/**
 * This hash table is used every time we parse function args
 * Rather than allocating a new hash table each time, we can just reuse the previous allocation
 */
export class StringVoidMap implements Value {
  constructor(readonly map: Inline<Pinned<StringHashMap<true, Vec<true>, typeof OfBytes3>>>) {}

  moved(): StringVoidMap {
    return new StringVoidMap(this.map.moved());
  }

  /** Returns true if the map already contained the given key, which is not copied. */
  getOrPutContains(this: Pinned<StringVoidMap>, key: Bytes): boolean {
    "use inline";
    // StringHashMap copies keys into owned heap allocations on insert,
    // so the pooled map outliving any one source is fine.
    const hash = this.map.hashKey(key);
    const entry = this.map.inner.rawEntryMut().fromKeyHashedNocheck(hash, key);
    if (entry.kind === RawEntryMutKind.Occupied) return true;
    entry.value.map.add(hash, key, true);
    return false;
  }

  reset(this: Pinned<StringVoidMap>): void {
    "use inline";
    // We must reset or the hash table will contain invalid pointers
    this.map.inner.clear();
  }

  /**
   * Returns an RAII guard that derefs to `&mut StringVoidMap` and is
   * returned to the pool on `Drop`.
   */
  static get(): PoolGuard<Pinned<StringVoidMap>> {
    return objectPoolGet_StringVoidMapTrue32__ObjectPoolStorage();
  }

  static init(): StringVoidMap {
    return new StringVoidMap(StringHashMap.default2(OfBytes3));
  }

  objectPoolTypeReset(this: Pinned<StringVoidMap>): void {
    "use inline";
    this.reset();
  }
}

export class ScopeOrder implements Value {
  constructor(
    readonly loc: Loc,
    readonly scope: Pinned<Scope> | null,
  ) {}

  static new(loc: Loc, scope: Pinned<Scope> | null): ScopeOrder {
    return new ScopeOrder(loc, scope);
  }

  /**
   * Arena-backed handle to the scope. `StoreRef` has safe `Deref`/`DerefMut`,
   * so callers read `order.scopeRef().kind` instead of open-coding
   * `unsafe { &*order.scope }` at every visit-pass check.
   */
  scopeRef(): Pinned<Scope> {
    "use inline";
    // `scope` is always set from a live arena allocation in
    // `pushScopeForParsePass`; never null in practice.
    return storeRefFrom<Pinned<Scope>>(this.scope!);
  }
}

export class ParenExprOpts implements Value {
  constructor(
    readonly isAsync: boolean,
    readonly forceArrowFn: boolean,
    readonly isAfterQuestionAndBeforeColon: boolean,
  ) {}
}

export const enum AwaitOrYield {
  AllowIdent,
  AllowExpr,
  ForbidAll,
}

/**
 * This is function-specific information used during parsing. It is saved and
 * restored on the call stack around code that parses nested functions and
 * arrow expressions.
 */
export class FnOrArrowDataParse implements Value {
  constructor(
    public needsAsyncLoc: Loc,
    public allowAwait: AwaitOrYield,
    public allowYield: AwaitOrYield,
    public allowSuperCall: boolean,
    public allowSuperProperty: boolean,
    public isTopLevel: boolean,
    public isConstructor: boolean,
    public isTypescriptDeclare: boolean,
    public hasArgumentDecorators: boolean,
    public hasDecorators: boolean,
    public isReturnDisallowed: boolean,
    public isThisDisallowed: boolean,
    public arrowArgErrors: DeferredArrowArgErrors,
    public trackArrowArgErrors: boolean,
    /** In TypeScript, forward declarations of functions have no bodies */
    public allowMissingBodyForTypeScript: boolean,
    /** Allow TypeScript decorators in function arguments */
    public allowTsDecorators: boolean,
  ) {}

  moved(): FnOrArrowDataParse {
    return new FnOrArrowDataParse(
      this.needsAsyncLoc,
      this.allowAwait,
      this.allowYield,
      this.allowSuperCall,
      this.allowSuperProperty,
      this.isTopLevel,
      this.isConstructor,
      this.isTypescriptDeclare,
      this.hasArgumentDecorators,
      this.hasDecorators,
      this.isReturnDisallowed,
      this.isThisDisallowed,
      this.arrowArgErrors,
      this.trackArrowArgErrors,
      this.allowMissingBodyForTypeScript,
      this.allowTsDecorators,
    );
  }

  become(this: Pinned<FnOrArrowDataParse>, other: FnOrArrowDataParse): void {
    this.needsAsyncLoc = other.needsAsyncLoc;
    this.allowAwait = other.allowAwait;
    this.allowYield = other.allowYield;
    this.allowSuperCall = other.allowSuperCall;
    this.allowSuperProperty = other.allowSuperProperty;
    this.isTopLevel = other.isTopLevel;
    this.isConstructor = other.isConstructor;
    this.isTypescriptDeclare = other.isTypescriptDeclare;
    this.hasArgumentDecorators = other.hasArgumentDecorators;
    this.hasDecorators = other.hasDecorators;
    this.isReturnDisallowed = other.isReturnDisallowed;
    this.isThisDisallowed = other.isThisDisallowed;
    this.arrowArgErrors = other.arrowArgErrors;
    this.trackArrowArgErrors = other.trackArrowArgErrors;
    this.allowMissingBodyForTypeScript = other.allowMissingBodyForTypeScript;
    this.allowTsDecorators = other.allowTsDecorators;
  }

  clone(this: Pinned<FnOrArrowDataParse>): FnOrArrowDataParse {
    return new FnOrArrowDataParse(
      this.needsAsyncLoc,
      this.allowAwait,
      this.allowYield,
      this.allowSuperCall,
      this.allowSuperProperty,
      this.isTopLevel,
      this.isConstructor,
      this.isTypescriptDeclare,
      this.hasArgumentDecorators,
      this.hasDecorators,
      this.isReturnDisallowed,
      this.isThisDisallowed,
      this.arrowArgErrors,
      this.trackArrowArgErrors,
      this.allowMissingBodyForTypeScript,
      this.allowTsDecorators,
    );
  }

  static default(): FnOrArrowDataParse {
    "use inline";
    return new FnOrArrowDataParse(
      /* needsAsyncLoc */ LOC_EMPTY,
      /* allowAwait */ AwaitOrYield.AllowIdent,
      /* allowYield */ AwaitOrYield.AllowIdent,
      /* allowSuperCall */ false,
      /* allowSuperProperty */ false,
      /* isTopLevel */ false,
      /* isConstructor */ false,
      /* isTypescriptDeclare */ false,
      /* hasArgumentDecorators */ false,
      /* hasDecorators */ false,
      /* isReturnDisallowed */ false,
      /* isThisDisallowed */ false,
      DeferredArrowArgErrors.default(),
      /* trackArrowArgErrors */ false,
      /* allowMissingBodyForTypeScript */ false,
      /* allowTsDecorators */ false,
    );
  }
}

/**
 * This is function-specific information used during visiting. It is saved and
 * restored on the call stack around code that parses nested functions and
 * arrow expressions.
 */
export class FnOrArrowDataVisit implements Value {
  constructor(
    readonly isInsideLoop: boolean,
    readonly isInsideSwitch: boolean,
    readonly isOutsideFnOrArrow: boolean,
    /**
     * This is used to silence unresolvable imports due to "require" calls inside
     * a try/catch statement. The assumption is that the try/catch statement is
     * there to handle the case where the reference to "require" crashes. Counts
     * both the try body and the catch body.
     */
    readonly tryBodyCount: i32,
  ) {}

  withIsOutsideFnOrArrow(value: boolean): FnOrArrowDataVisit {
    "use inline";
    return new FnOrArrowDataVisit(this.isInsideLoop, this.isInsideSwitch, /* isOutsideFnOrArrow */ value, this.tryBodyCount);
  }

  withTryBodyCount(value: i32): FnOrArrowDataVisit {
    "use inline";
    return new FnOrArrowDataVisit(this.isInsideLoop, this.isInsideSwitch, this.isOutsideFnOrArrow, /* tryBodyCount */ value);
  }

  withIsInsideSwitch(value: boolean): FnOrArrowDataVisit {
    "use inline";
    return new FnOrArrowDataVisit(this.isInsideLoop, /* isInsideSwitch */ value, this.isOutsideFnOrArrow, this.tryBodyCount);
  }

  withIsInsideLoop(value: boolean): FnOrArrowDataVisit {
    "use inline";
    return new FnOrArrowDataVisit(/* isInsideLoop */ value, this.isInsideSwitch, this.isOutsideFnOrArrow, this.tryBodyCount);
  }

  static default(): FnOrArrowDataVisit {
    return new FnOrArrowDataVisit(
      /* isInsideLoop */ false,
      /* isInsideSwitch */ false,
      /* isOutsideFnOrArrow */ false,
      /* tryBodyCount */ 0,
    );
  }
}

/**
 * This is function-specific information used during visiting. It is saved and
 * restored on the call stack around code that parses nested functions (but not
 * nested arrow functions).
 */
export class FnOnlyDataVisit implements Value {
  constructor(
    /**
     * If false, the value for "this" is the top-level module scope "this" value.
     * That means it's "undefined" for ECMAScript modules and "exports" for
     * CommonJS modules. We track this information so that we can substitute the
     * correct value for these top-level "this" references at compile time instead
     * of passing the "this" expression through to the output and leaving the
     * interpretation up to the run-time behavior of the generated code.
     *
     * If true, the value for "this" is nested inside something (either a function
     * or a class declaration). That means the top-level module scope "this" value
     * has been shadowed and is now inaccessible.
     */
    public isThisNested: boolean,
  ) {}

  moved(): FnOnlyDataVisit {
    return new FnOnlyDataVisit(this.isThisNested);
  }

  become(this: Pinned<FnOnlyDataVisit>, other: FnOnlyDataVisit): void {
    this.isThisNested = other.isThisNested;
  }

  static default(): FnOnlyDataVisit {
    return new FnOnlyDataVisit(false);
  }
}

/**
 * Due to ES6 destructuring patterns, there are many cases where it's
 * impossible to distinguish between an array or object literal and a
 * destructuring assignment until we hit the "=" operator later on.
 * This object defers errors about being in one state or the other
 * until we discover which state we're in.
 */
export class DeferredErrors implements Value {
  constructor(
    /** These are errors for expressions */
    public invalidExprDefaultValue: Range | null,
    public invalidExprAfterQuestion: Range | null,
  ) {}

  static default(): DeferredErrors {
    return new DeferredErrors(null, null);
  }

  mergeInto(this: Pinned<DeferredErrors>, to: Pinned<DeferredErrors>): void {
    "use inline";
    to.invalidExprDefaultValue = this.invalidExprDefaultValue ?? to.invalidExprDefaultValue;
    to.invalidExprAfterQuestion = this.invalidExprAfterQuestion ?? to.invalidExprAfterQuestion;
  }
}

export class ImportClause implements Value {
  constructor(
    /**
     * Arena-owned. `&mut` (not `&`) so callers can hand it to AST nodes
     * (`S.Import.items: StoreSlice<ClauseItem>`).
     */
    readonly items: Lasting<Pinned<ClauseItem>[]>,
    readonly isSingleLine: boolean,
    readonly hadTypeOnlyImports: boolean,
  ) {}
}

export class PropertyOpts implements Value {
  constructor(
    readonly declareRange: Range,
    public isAsync: boolean,
    public isGenerator: boolean,
    public isStatic: boolean,
    readonly isClass: boolean,
    readonly classHasExtends: boolean,
    readonly allowTsDecorators: boolean,
    public isTsAbstract: boolean,
    public tsDecorators: Lasting<Expr[]>,
    public hasArgumentDecorators: boolean,
    public hasClassDecorators: boolean,
  ) {}

  static default(): PropertyOpts {
    "use inline";
    return new PropertyOpts(
      /* declareRange */ RANGE_NONE,
      /* isAsync */ false,
      /* isGenerator */ false,
      /* isStatic */ false,
      /* isClass */ false,
      /* classHasExtends */ false,
      /* allowTsDecorators */ false,
      /* isTsAbstract */ false,
      /* tsDecorators */ [],
      /* hasArgumentDecorators */ false,
      /* hasClassDecorators */ false,
    );
  }
}

export class ScanPassResult implements Value {
  constructor(
    readonly importRecords: Inline<Pinned<Vec<Pinned<ImportRecord>>>>,
    readonly namedImports: Inline<Pinned<ArrayHashMap<AstRef, Pinned<NamedImport>>>>,
    readonly usedSymbols: Inline<Pinned<StringArrayHashMap<ParsePassSymbolUse>>>,
  ) {}

  moved(): ScanPassResult {
    return new ScanPassResult(this.importRecords.moved(), this.namedImports.moved(), this.usedSymbols.moved());
  }

  become(this: Pinned<ScanPassResult>, other: ScanPassResult): void {
    this.importRecords.become(other.importRecords);
    this.namedImports.become(other.namedImports);
    this.usedSymbols.become(other.usedSymbols);
  }

  static init(): ScanPassResult {
    "use inline";
    return new ScanPassResult(
      new Vec<Pinned<ImportRecord>>(),
      ArrayHashMap.default2<AstRef, Pinned<NamedImport>, AutoContext, typeof AutoContext>(AutoContext),
      StringArrayHashMap.default2(),
    );
  }

  /** Empties it, keeping capacity. Being empty it borrows nothing, so any lifetime fits. */
  recycle(this: Pinned<ScanPassResult>): ScanPassResult {
    this.namedImports.clearRetainingCapacity();
    this.importRecords.length = 0;
    this.usedSymbols.inner.clearRetainingCapacity();
    // std collects this in place. Were it to stop, only the capacity would be lost.
    const all = this.importRecords.all();
    const vec = pinned(new Vec<Pinned<ImportRecord>>());
    vec.reserve(all.length);
    for (const item of all) unreachable();
    return new ScanPassResult(vec.moved(), this.namedImports.moved(), this.usedSymbols.moved());
  }
}

export class ParsePassSymbolUse implements Value {
  constructor(
    readonly used: boolean,
    readonly importRecordIndex: u32,
  ) {}

  withUsed(value: boolean): ParsePassSymbolUse {
    "use inline";
    return new ParsePassSymbolUse(value, this.importRecordIndex);
  }
}

export class FindLabelSymbolResult implements Value {
  constructor(
    readonly ref: AstRef,
    readonly isLoop: boolean,
    readonly found: boolean,
  ) {}

  withRef(value: AstRef): FindLabelSymbolResult {
    "use inline";
    return new FindLabelSymbolResult(value, this.isLoop, this.found);
  }

  withIsLoop(value: boolean): FindLabelSymbolResult {
    "use inline";
    return new FindLabelSymbolResult(this.ref, value, this.found);
  }

  withFound(value: boolean): FindLabelSymbolResult {
    "use inline";
    return new FindLabelSymbolResult(this.ref, this.isLoop, value);
  }
}

export class FindSymbolResult implements Value {
  constructor(
    readonly ref: AstRef,
    readonly declareLoc: Loc | null,
    readonly isInsideWithScope: boolean,
  ) {}
}

export class ExportClauseResult implements Value {
  constructor(
    /**
     * Arena-owned. `&mut` (not `&`) so callers can hand it to AST nodes
     * (`S::Export{From,Clause}.items: StoreSlice<ClauseItem>`).
     */
    readonly clauses: Lasting<Pinned<ClauseItem>[]>,
    readonly isSingleLine: boolean,
    readonly hadTypeOnlyExports: boolean,
  ) {}
}

export class DeferredTsDecorators implements Value {
  constructor(
    readonly values: Lasting<Expr[]>,
    /**
     * If this turns out to be a "declare class" statement, we need to undo the
     * scopes that were potentially pushed while parsing the decorator arguments.
     */
    readonly scopeIndex: usize,
  ) {}
}

export const enum LexicalDecl {
  Forbid,
  AllowAll,
  AllowFnInsideIf,
  AllowFnInsideLabel,
}

export class ParseClassOptions implements Value {
  constructor(
    public tsDecorators: Lasting<Expr[]>,
    readonly allowTsDecorators: boolean,
    readonly isTypeScriptDeclare: boolean,
  ) {}
}

export const enum StatementScope {
  /** Any nested block/function body. ESM import/export are disallowed here. */
  Nested,
  /** Top-level module statement list. */
  Module,
  /** Inside a TypeScript `namespace`/`module` block. */
  Namespace,
}

export function statementScopeIsModule(self: StatementScope): boolean {
  "use inline";
  if (self === StatementScope.Module) return true;
  return false;
}

export function statementScopeIsNamespace(self: StatementScope): boolean {
  "use inline";
  if (self === StatementScope.Namespace) return true;
  return false;
}

export class ParseStatementOptions implements Value {
  constructor(
    public tsDecorators: DeferredTsDecorators | null,
    public lexicalDecl: LexicalDecl,
    readonly scope: StatementScope,
    public isExport: boolean,
    public isUsingStatement: boolean,
    /** For "export default" pseudo-statements, */
    readonly isNameOptional: boolean,
    public isTypescriptDeclare: boolean,
    readonly isForLoopInit: boolean,
    /**
     * The statement list is a module, function or namespace body, so it can start with a
     * directive prologue. `parseStmtsUpTo` reads it and does not pass it on.
     */
    public allowDirectivePrologue: boolean,
  ) {}

  copy(): ParseStatementOptions {
    return new ParseStatementOptions(
      this.tsDecorators,
      this.lexicalDecl,
      this.scope,
      this.isExport,
      this.isUsingStatement,
      this.isNameOptional,
      this.isTypescriptDeclare,
      this.isForLoopInit,
      this.allowDirectivePrologue,
    );
  }

  static default(): ParseStatementOptions {
    "use inline";
    return new ParseStatementOptions(
      /* tsDecorators */ null,
      LexicalDecl.Forbid,
      StatementScope.Nested,
      /* isExport */ false,
      /* isUsingStatement */ false,
      /* isNameOptional */ false,
      /* isTypescriptDeclare */ false,
      /* isForLoopInit */ false,
      /* allowDirectivePrologue */ false,
    );
  }

  hasDecorators(this: Pinned<ParseStatementOptions>): boolean {
    "use inline";
    const decs = this.tsDecorators;
    if (decs === null) return false;
    return decs.values.length !== 0;
  }

  allowsEsmImportExport(this: Pinned<ParseStatementOptions>): boolean {
    "use inline";
    switch (this.scope) {
      case StatementScope.Module:
        return true;
      case StatementScope.Namespace:
        return this.isTypescriptDeclare;
      default:
        return false;
    }
  }
}

const VALUE_ZERO: ENumber = newNumber(0);

export function CHILDREN(): Pinned<EString> {
  return EString.fromStatic(letters("children"));
}

export const THIS: Data = { kind: AstExprDataKind.EThis, value: new This() };

export const DATA_ZERO: Data = { kind: AstExprDataKind.ENumber, value: VALUE_ZERO };

export const enum JSXTransformType {
  None,
  React,
}

/**
 * Was the `JsxT::ENABLED` associated const back when JSX was a
 * `<J: JsxT>` type parameter. The parser is no longer monomorphized on
 * JSX (it only affects a handful of expr arms — see the `bun .` startup
 * note in `p.rs`), so this is now a plain runtime predicate.
 */
export function jsxTransformTypeIsEnabled(self: JSXTransformType): boolean {
  "use inline";
  if (self === JSXTransformType.React) return true;
  return false;
}

/** Derive the transform mode from parser options. */
export function jsxTransformTypeFromParseFlag(parse: boolean): JSXTransformType {
  "use inline";
  if (parse) return JSXTransformType.React;
  return JSXTransformType.None;
}

export class MacroState implements Value {
  constructor(readonly refs: Inline<Pinned<ArrayHashMap<AstRef, MacroRefData>>>) {}

  moved(): MacroState {
    return new MacroState(this.refs.moved());
  }

  static init(): MacroState {
    "use inline";
    return new MacroState(ArrayHashMap.default2<AstRef, MacroRefData, AutoContext, typeof AutoContext>(AutoContext));
  }
}

export class Jest implements Value {
  constructor(
    /** Indexed like `Jest.GLOBALS`. `Ref.NONE` unless the file uses the name without binding it. */
    readonly refs: Inline<Lasting<u64[]>, 21>,
  ) {}

  didDeclareUnbound(this: Pinned<Jest>, name: Bytes, symbol: AstRef): void {
    "use cold";
    const global = positionFrom(0, JEST_GLOBALS.length, i => isText(name, JEST_GLOBALS[i]));
    if (global !== null) this.refs[global] = symbol;
  }

  static isOfBunOnly(global: string): boolean {
    "use inline";
    if (global === "jest" || global === "xit" || global === "xtest" || global === "xdescribe") return true;
    return false;
  }

  static isOfVitestOnly(global: string): boolean {
    "use inline";
    if (global === "suite" || global === "vitest" || global === "onTestFailed" || global === "assertType") return true;
    return false;
  }

  static default(): Jest {
    "use inline";
    return new Jest(new Array<u64>(21).fill(REF_NONE));
  }
}

/** The order sets both the emitted import clause order and the `ownTestGlobals` bit index. */
export const JEST_GLOBALS: Lasting<string[]> = [
  "test",
  "it",
  "describe",
  "expect",
  "expectTypeOf",
  "beforeAll",
  "beforeEach",
  "afterEach",
  "afterAll",
  "jest",
  "vi",
  "xit",
  "xtest",
  "xdescribe",
  "onTestFinished",
  "suite",
  "vitest",
  "onTestFailed",
  "assertType",
  "aroundEach",
  "aroundAll",
];

/**
 * The "await" and "yield" expressions are never allowed in argument lists but
 * may or may not be allowed otherwise depending on the details of the enclosing
 * function or module. This needs to be handled when parsing an arrow function
 * argument list because we don't know if these expressions are not allowed until
 * we reach the "=>" token (or discover the absence of one).
 *
 * Specifically, for await:
 *
 *   // This is ok
 *   async function foo() { (x = await y) }
 *
 *   // This is an error
 *   async function foo() { (x = await y) => {} }
 *
 * And for yield:
 *
 *   // This is ok
 *   function* foo() { (x = yield y) }
 *
 *   // This is an error
 *   function* foo() { (x = yield y) => {} }
 */
export class DeferredArrowArgErrors implements Value {
  constructor(
    readonly invalidExprAwait: Range,
    readonly invalidExprYield: Range,
  ) {}

  withInvalidExprAwait(value: Range): DeferredArrowArgErrors {
    "use inline";
    return new DeferredArrowArgErrors(value, this.invalidExprYield);
  }

  withInvalidExprYield(value: Range): DeferredArrowArgErrors {
    "use inline";
    return new DeferredArrowArgErrors(this.invalidExprAwait, value);
  }

  static default(): DeferredArrowArgErrors {
    return new DeferredArrowArgErrors(RANGE_NONE, RANGE_NONE);
  }
}

export function newLazyExportAst(
  define: Pinned<Define>,
  opts: Pinned<Options>,
  logToCopyInto: Log,
  expr: Expr,
  source: Pinned<Source>,
  runtimeApiCall: Bytes,
): Pinned<Ast> | null {
  "use inline";
  return newLazyExportAstImpl(define, opts, logToCopyInto, expr, source, runtimeApiCall, new Vec<Pinned<AstSymbol>>());
}

export function newLazyExportAstImpl(
  define: Pinned<Define>,
  opts: Pinned<Options>,
  logToCopyInto: Log,
  expr: Expr,
  source: Pinned<Source>,
  runtimeApiCall: Bytes,
  symbols: Pinned<Vec<Pinned<AstSymbol>>>,
): Pinned<Ast> | null {
  const tempLog = Log.init();
  // parser.log and lexer.log both store `NonNull<Log>`; copy the lexer's
  // pointer so they share one provenance chain. See `Parser.init` for the
  // same pattern.
  const lexer = pinned(Lexer.initWithoutReading(tempLog, source));
  const logPtr = lexer.log;
  const range = lexer.range();
  const parser = new Parser(/* options */ opts, lexer, logPtr, source, define, /* origErrorCount */ 0);
  const r = caught(() => parser.intoLazyExportAst(expr, runtimeApiCall, symbols), ThrownJsParserErrorError);
  if (r instanceof ThrownJsParserErrorError) {
    const err = r.error;
    if (tempLog.errors === 0) logToCopyInto.addRangeError(source, range, bytesNear(errorName(err)));
    appendTo(tempLog, logToCopyInto);
    return null;
  }
  const result2 = r;
  appendTo(tempLog, logToCopyInto);
  // `intoLazyExportAst` always returns `Result.Ast` (no parse pass runs).
  if (result2.kind === ResultKind.Ast) {
    const ast = result2.value;
    ast.hasLazyExport = true;
    return ast;
  }
  unreachable();
}

export const enum WrapMode {
  None,
  BunCommonjs,
}

/**
 * "Fast Refresh" is React's solution for hot-module-reloading in the context of the UI framework
 * user guide: https://reactnative.dev/docs/fast-refresh (applies to react-dom and native)
 *
 * This depends on performing a couple extra transformations at bundle time, as well as
 * including the `react-refresh` NPM package, which is able to do the heavy lifting,
 * integrating with `react` and `react-dom`.
 *
 * Prior implementations:
 *  [1]: https://github.com/facebook/react/blob/main/packages/react-refresh/src/ReactFreshBabelPlugin.js
 *  [2]: https://github.com/swc-project/swc/blob/main/crates/swc_ecma_transforms_react/src/refresh/mod.rs
 *
 * Additional reading:
 *  [3] https://github.com/facebook/react/issues/16604#issuecomment-528663101
 *  [4] https://github.com/facebook/react/blob/master/packages/react-refresh/src/__tests__/ReactFreshIntegration-test.js
 *
 * Instead of a plugin which visits the tree separately, Bun's implementation of fast refresh
 * happens in tandem with the visit pass. The responsibilities of the transform are as follows:
 *
 * 1. For all Components (which is defined as any top-level function/function variable, that is
 *    named with a capital letter; see `isComponentishName`), register them to the runtime using
 *    `$RefreshReg$(ComponentFunction, "Component");`. Implemented in `p.handleReactRefreshRegister`
 *    HOC components are also registered, but only through a special case for `export default`
 *
 * 2. For all functions which call a Hook (a hook is an identifier matching /^use[A-Z]/):
 *     a. Outside of the function, create a signature function `const _s = $RefreshSig$();`
 *     b. At the start of the function, call `_s()`
 *     c. Record all of the hooks called, the variables they are assigned to, and
 *        arguments depending on which hook has been used. `useState` and `useReducer`,
 *        for example, are special-cased.
 *     d. Directly after the function, call `_s(hook, "<hash>", forceReset)`
 *         - If a user-defined hook is called, the alterate form is used:
 *           `_s(hook, "<hash>", forceReset, () => [useCustom1, useCustom2])`
 *
 * The upstream transforms do not declare `$RefreshReg$` or `$RefreshSig$`. A typical
 * implementation might look like this, prepending this data to the module start:
 *
 * ```js
 * import * as Refresh from 'react-refresh/runtime';
 * const $RefreshReg$ = (type, id) => Refresh.register(type, "<file id here>" + id);
 * const $RefreshSig$ = Refresh.createSignatureFunctionForTransform;
 * ```
 *
 * Since Bun is a transpiler *and* bundler, we take a slightly different approach. Aside
 * from including the link to the refresh runtime, our notation of $RefreshReg$ is just
 * pointing at `Refresh.register`, which means when we call it, the second argument has
 * to be a string containing the filepath, not just the component name.
 */
export class ReactRefresh implements Value {
  constructor(
    /**
     * Set if this JSX/TSX file uses the refresh runtime. If so,
     * we must insert an import statement to it.
     */
    public registerUsed: boolean,
    public signatureUsed: boolean,
    /**
     * $RefreshReg$ is called on all top-level variables that are
     * components, as well as HOCs found in the `export default` clause.
     */
    public registerRef: AstRef,
    /**
     * $RefreshSig$ is called to create a signature function, which is
     * used by the refresh runtime to perform smart hook tracking.
     */
    public createSignatureRef: AstRef,
    /**
     * If a comment with '@refresh reset' is seen, we will forward a
     * force refresh to the refresh runtime. This lets you reset the
     * state of hooks on an update on a per-component basis.
     */
    readonly forceReset: boolean,
    /**
     * The last hook that was scanned. This is used when visiting
     * `.sLocal`, as we must hash the variable destructure if the
     * hook's result is assigned directly to a local.
     */
    public lastHookSeen: Pinned<Call> | null | undefined,
    /**
     * Every function sets up stack memory to hold data related to it's
     * hook tracking. This is a pointer to that ?HookContext, where an
     * inner null means there are no hook calls.
     *
     * The inner value is initialized when the first hook .e_call is
     * visited, where the '_s' symbol is reserved. Additional hook calls
     * append to the `hasher` and `userHooks` as needed.
     *
     * When a function is done visiting, the stack location is checked,
     * and then it will insert `var _s = ...`, add the `_s()` call at
     * the start of the function, and then add the call to `_s(func, ...)`.
     *
     * A raw nullable pointer to stack storage on the visiting fn frame,
     * modeled as `Option<NonNull<_>>`
     * (Copy) so the save/set/restore dance in visitStmt/visitExpr can take a
     * stack-local address without the `'a` borrow the visitor cannot satisfy.
     */
    public hookCtxStorage: Gc<Ref<Pinned<HookContext> | null>> | null,
  ) {}

  static default(): ReactRefresh {
    "use inline";
    return new ReactRefresh(
      /* registerUsed */ false,
      /* signatureUsed */ false,
      /* registerRef */ REF_NONE,
      /* createSignatureRef */ REF_NONE,
      /* forceReset */ false,
      /* lastHookSeen */ undefined,
      /* hookCtxStorage */ null,
    );
  }

  /** https://github.com/facebook/react/blob/d1afcb43fd506297109c32ff462f6f659f9110ae/packages/react-refresh/src/ReactFreshBabelPlugin.js#L42 */
  static isComponentishName(id: Bytes): boolean {
    "use inline";
    if (id.length === 0) return false;
    return isAsciiUpper(id[0]);
  }

  /** https://github.com/facebook/react/blob/d1afcb43fd506297109c32ff462f6f659f9110ae/packages/react-refresh/src/ReactFreshBabelPlugin.js#L408 */
  static isHookName(id: Bytes): boolean {
    "use inline";
    return id.length >= 4 && startsWithText(id, "use") && isAsciiUpper(id[3]);
  }
}

export class HookContext implements Value {
  constructor(
    readonly hasher: Inline<Pinned<Wyhash>>,
    readonly signatureCb: AstRef,
    readonly userHooks: Inline<Pinned<ArrayHashMap<AstRef, Expr>>>,
  ) {}
}

export const enum BuiltInHook {
  useState,
  useReducer,
  useEffect,
  useLayoutEffect,
  useMemo,
  useCallback,
  useRef,
  useContext,
  useImperativeHandle,
  useDebugValue,
  useId,
  useDeferredValue,
  useTransition,
  useInsertionEffect,
  useSyncExternalStore,
  useFormStatus,
  useFormState,
  useActionState,
  useOptimistic,
}

export function builtInHookFromBytes(id: Bytes): BuiltInHook | null {
  return builtinhookmapGet(id);
}

/** Equivalent of esbuild's js_ast_helpers.ToInt32 */
export function floatToInt32(f: number): i32 {
  "use inline";
  // Special-case non-finite numbers
  if (!numberIsFinite(+f)) return 0;
  // The `%` keeps the value in [0, u32::MAX], so the `as u32` cast is exact
  // (and would saturate rather than be UB if it weren't).
  const uint = u32OfFloat(numberAbs(+f) % ((0xffffffff as number) + 1));
  // bitcast (same-width int cast reinterprets bits)
  const int_ = uint | 0;
  if (f < 0) return (0 - int_) | 0;
  return int_;
}

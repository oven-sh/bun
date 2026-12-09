"use on demand";
import { type Bytes, NOTHING } from "../../rust/bytes.ts";
import { orderOf } from "../../rust/core.ts";
import { Vec, pinned, roomy, vecOf } from "../../rust/vec.ts";
import { int } from "dough";
import { ArrayHashMap, AutoContext, StringArrayHashMap } from "../ahead.ts";
import type { ImportRecord } from "./import-record.ts";
import { type AstRef, RANGE_NONE, REF_NONE, type Range } from "./index.ts";
import { ExportsKind, type InlinedEnumValueDecoded, type LocRef, type NamedExport, type NamedImport, type Part } from "./nodes.ts";
import { Scope } from "./scope.ts";
import type { Stmt } from "./stmt.ts";
import type { AstSymbol } from "./symbol.ts";
import { Target } from "./target.ts";
import { astAllocVec } from "../bun-alloc/index.ts";
import type { StringHashMap } from "../collections/array-hash-map.ts";
import type { OfBytes3 } from "../common/manuals.ts";

export class Ast implements Value {
  constructor(
    readonly approximateNewlineCount: usize,
    public hasLazyExport: boolean,
    public nestedScopeSlotCounts: Lasting<u32[]>,
    readonly usesExportsRef: boolean,
    readonly usesModuleRef: boolean,
    readonly usesRequireRef: boolean,
    readonly commonjsModuleExportsAssignedDeoptimized: boolean,
    readonly forceCjsToEsm: boolean,
    /**
     * `forceCjsToEsm` for a file with no ES module syntax: its exports were
     * lifted from `exports.foo = ...`, so its `module.exports` is the namespace.
     */
    readonly commonjsLiftedToEsm: boolean,
    public exportsKind: ExportsKind,
    readonly exportKeyword: Range,
    readonly topLevelAwaitKeyword: Range,
    /**
     * These are stored at the AST level instead of on individual AST nodes so
     * they can be manipulated efficiently without a full AST traversal
     */
    readonly importRecords: Inline<Pinned<Vec<Pinned<ImportRecord>>>>,
    readonly hashbang: Bytes,
    /**
     * The module's directive prologue: its `S.Directive` statements in source order, taken
     * off `parts`. What prints them prints them ahead of the statements it generates. The
     * linker prints them for the entry point of a chunk and for a wrapped file, no others.
     */
    readonly directives: Lasting<Stmt[]>,
    /**
     * `export default X` where `X` is an import binding in this file. When
     * `X` resolves to a module namespace the linker binds importers of
     * `default` through `X` (a namespace never changes identity, so the
     * default's snapshot of it is the live value).
     */
    readonly exportDefaultAliasOfImport: AstRef,
    readonly parts: Inline<Pinned<Vec<Pinned<Part>>>>,
    readonly symbols: Inline<Pinned<Vec<Pinned<AstSymbol>>>>,
    readonly moduleScope: Inline<Pinned<Scope>>,
    readonly charFreq: Lasting<i32[]> | null,
    readonly scopeUses: ScopeUseList,
    readonly exportsRef: AstRef,
    readonly moduleRef: AstRef,
    /**
     * When using format .bake_internal_dev, this is the HMR variable instead
     * of the wrapper. This is because that format does not store module
     * wrappers in a variable.
     */
    readonly wrapperRef: AstRef,
    readonly requireRef: AstRef,
    readonly namedImports: Inline<Pinned<ArrayHashMap<AstRef, Pinned<NamedImport>>>>,
    readonly namedExports: Inline<Pinned<StringArrayHashMap<NamedExport>>>,
    readonly exportStarImportRecords: Inline<Pinned<Vec<u32>>>,
    /**
     * `import_record_index → aliases`. An entry means every use of that
     * `import()` call's result was a tracked property access / destructuring
     * of exactly these names; absence means the namespace escaped (keep all
     * exports).
     */
    readonly dynamicImportAliases: Inline<Pinned<ArrayHashMap<u32, DynamicImportUse>>>,
    readonly topLevelSymbolsToParts: Inline<Pinned<ArrayHashMap<AstRef, Pinned<Vec<u32>>>>>,
    readonly commonjsNamedExports: Inline<Pinned<StringArrayHashMap<Pinned<CommonJSNamedExport>>>>,
    readonly redirectImportRecordIndex: u32 | null,
    /** Only populated when bundling */
    readonly target: Target,
    readonly tsEnums: Inline<
      Pinned<ArrayHashMap<AstRef, Pinned<StringHashMap<InlinedEnumValueDecoded, Vec<InlinedEnumValueDecoded>, typeof OfBytes3>>>>
    >,
    /**
     * Not to be confused with `commonjsNamedExports`
     * This is a list of named exports that may exist in a CommonJS module
     * We use this with `commonjsAtRuntime` to re-export CommonJS
     */
    readonly hasCommonjsExportNames: boolean,
    readonly importMetaRef: AstRef,
    /** Output depends on more than the source text (macros, `import.meta.glob`), so don't cache it. */
    readonly dependsOnMoreThanSource: boolean,
    /** See `Symbol.isDeferredRequire`. */
    readonly hasDeferredRequires: boolean,
  ) {}

  moved(): Ast {
    return new Ast(
      this.approximateNewlineCount,
      this.hasLazyExport,
      this.nestedScopeSlotCounts,
      this.usesExportsRef,
      this.usesModuleRef,
      this.usesRequireRef,
      this.commonjsModuleExportsAssignedDeoptimized,
      this.forceCjsToEsm,
      this.commonjsLiftedToEsm,
      this.exportsKind,
      this.exportKeyword,
      this.topLevelAwaitKeyword,
      this.importRecords.moved(),
      this.hashbang,
      this.directives,
      this.exportDefaultAliasOfImport,
      this.parts.moved(),
      this.symbols.moved(),
      this.moduleScope.moved(),
      this.charFreq,
      this.scopeUses,
      this.exportsRef,
      this.moduleRef,
      this.wrapperRef,
      this.requireRef,
      this.namedImports.moved(),
      this.namedExports.moved(),
      this.exportStarImportRecords.moved(),
      this.dynamicImportAliases.moved(),
      this.topLevelSymbolsToParts.moved(),
      this.commonjsNamedExports.moved(),
      this.redirectImportRecordIndex,
      this.target,
      this.tsEnums.moved(),
      this.hasCommonjsExportNames,
      this.importMetaRef,
      this.dependsOnMoreThanSource,
      this.hasDeferredRequires,
    );
  }

  static emptyIn(): Ast {
    return new Ast(
      /* approximateNewlineCount */ 0,
      /* hasLazyExport */ false,
      /* nestedScopeSlotCounts */ [0, 0, 0, 0, 0],
      /* usesExportsRef */ false,
      /* usesModuleRef */ false,
      /* usesRequireRef */ false,
      /* commonjsModuleExportsAssignedDeoptimized */ false,
      /* forceCjsToEsm */ false,
      /* commonjsLiftedToEsm */ false,
      ExportsKind.None,
      /* exportKeyword */ RANGE_NONE,
      /* topLevelAwaitKeyword */ RANGE_NONE,
      new Vec<Pinned<ImportRecord>>(),
      /* hashbang */ NOTHING,
      /* directives */ [],
      /* exportDefaultAliasOfImport */ REF_NONE,
      /* parts */ new Vec<Pinned<Part>>(),
      new Vec<Pinned<AstSymbol>>(),
      /* moduleScope */ Scope.default(),
      /* charFreq */ null,
      /* scopeUses */ ScopeUseList.default(),
      /* exportsRef */ REF_NONE,
      /* moduleRef */ REF_NONE,
      /* wrapperRef */ REF_NONE,
      /* requireRef */ REF_NONE,
      ArrayHashMap.default2<AstRef, Pinned<NamedImport>, AutoContext, typeof AutoContext>(AutoContext),
      /* namedExports */ StringArrayHashMap.default2(),
      /* exportStarImportRecords */ astAllocVec<u32>(),
      /* dynamicImportAliases */ ArrayHashMap.default2<u32, DynamicImportUse, AutoContext, typeof AutoContext>(AutoContext),
      /* topLevelSymbolsToParts */ ArrayHashMap.default2<AstRef, Pinned<Vec<u32>>, AutoContext, typeof AutoContext>(AutoContext),
      /* commonjsNamedExports */ StringArrayHashMap.default2(),
      /* redirectImportRecordIndex */ null,
      Target.Browser,
      /* tsEnums */ ArrayHashMap.default2<
        AstRef,
        Pinned<StringHashMap<InlinedEnumValueDecoded, Vec<InlinedEnumValueDecoded>, typeof OfBytes3>>,
        AutoContext,
        typeof AutoContext
      >(AutoContext),
      /* hasCommonjsExportNames */ false,
      /* importMetaRef */ REF_NONE,
      /* dependsOnMoreThanSource */ false,
      /* hasDeferredRequires */ false,
    );
  }

  static fromParts(parts: Lasting<Pinned<Part>[]>): Ast {
    const p = pinned(roomy<Pinned<Part>>(parts.length));
    p.add(vecOf(parts).all());
    const base = pinned(Ast.emptyIn());
    return new Ast(
      base.approximateNewlineCount,
      base.hasLazyExport,
      base.nestedScopeSlotCounts,
      base.usesExportsRef,
      base.usesModuleRef,
      base.usesRequireRef,
      base.commonjsModuleExportsAssignedDeoptimized,
      base.forceCjsToEsm,
      base.commonjsLiftedToEsm,
      base.exportsKind,
      base.exportKeyword,
      base.topLevelAwaitKeyword,
      base.importRecords.moved(),
      base.hashbang,
      base.directives,
      base.exportDefaultAliasOfImport,
      /* parts */ p.moved(),
      base.symbols.moved(),
      base.moduleScope.moved(),
      base.charFreq,
      base.scopeUses,
      base.exportsRef,
      base.moduleRef,
      base.wrapperRef,
      base.requireRef,
      base.namedImports.moved(),
      base.namedExports.moved(),
      base.exportStarImportRecords.moved(),
      base.dynamicImportAliases.moved(),
      base.topLevelSymbolsToParts.moved(),
      base.commonjsNamedExports.moved(),
      base.redirectImportRecordIndex,
      base.target,
      base.tsEnums.moved(),
      base.hasCommonjsExportNames,
      base.importMetaRef,
      base.dependsOnMoreThanSource,
      base.hasDeferredRequires,
    );
  }
}

export class CommonJSNamedExport implements Value {
  constructor(
    readonly locRef: LocRef,
    public needsDecl: boolean,
    /** How many times the file assigns `exports.name`. */
    public assignCount: u32,
    /** The value of the top-level statement that declares the export. */
    public declValue: CommonJSExportValue,
  ) {}
}

export function commonJSExportValueDefault(): CommonJSExportValue {
  return { kind: CommonJSExportValueKind.Other };
}

/** The kind of value in `exports.name = value`, for a call of the export. */
export const enum CommonJSExportValueKind {
  Other,
  /** A function or an arrow function with no `this` inside. */
  FunctionIgnoringThis,
  /** An identifier, as in `exports.name = name`. */
  Identifier,
}
export type CommonJSExportValue =
  | { readonly kind: CommonJSExportValueKind.Other }
  | { readonly kind: CommonJSExportValueKind.FunctionIgnoringThis }
  | { readonly kind: CommonJSExportValueKind.Identifier; readonly value: AstRef };

/**
 * This file's symbol `symbol` (inner index) is referenced directly in the
 * scope whose `Scope.visitSpan` starts at `scope`.
 */
export class ScopeUse implements Value {
  constructor(
    readonly scope: u32,
    readonly symbol: u32,
  ) {}

  equals(scopeUse: ScopeUse): boolean {
    return this.scope === scopeUse.scope && this.symbol === scopeUse.symbol;
  }
}

/** The symbol may be referenced from any scope in `first..=last`. */
export class ScopeUseSpan implements Value {
  constructor(
    readonly symbol: u32,
    readonly first: u32,
    readonly last: u32,
  ) {}

  equals(scopeUseSpan: ScopeUseSpan): boolean {
    return this.symbol === scopeUseSpan.symbol && this.first === scopeUseSpan.first && this.last === scopeUseSpan.last;
  }

  cmp(other: ScopeUseSpan): int {
    "use inline";
    const cmp = orderOf(this.symbol, other.symbol);
    if (cmp === 0) {
      const cmp2 = orderOf(this.first, other.first);
      if (cmp2 === 0) return orderOf(this.last, other.last);
      return cmp2;
    }
    return cmp;
  }

  static wholeFile(symbol: u32): ScopeUseSpan {
    return new ScopeUseSpan(symbol, 0, 0xffffffff);
  }
}

/**
 * Where the file references each symbol, for the bundler's number renamer:
 * a nested binding may keep a name an enclosing binding also has when the
 * enclosing one is never referenced beneath it. Filled only when bundling
 * without identifier minification. References to unbound globals are left
 * out (every scope avoids their names anyway).
 */
export class ScopeUseList implements Value {
  constructor(
    /**
     * `false`: nothing was recorded; every symbol must count as referenced
     * everywhere.
     */
    readonly tracked: boolean,
    /** In visit order, adjacent repeats dropped. */
    readonly points: Pinned<Vec<ScopeUse>>,
    /**
     * Sorted, no repeats. Class field initializers (may be printed inside
     * the constructor: the span is the class body), the parser's generated
     * temporaries and helpers (may be printed deeper than recorded) and
     * `module`/`exports` (printed for one another): the span is the file.
     */
    readonly spans: Pinned<Vec<ScopeUseSpan>>,
  ) {}

  static default(): ScopeUseList {
    "use inline";
    return new ScopeUseList(false, astAllocVec<ScopeUse>(), astAllocVec<ScopeUseSpan>());
  }
}

/** One `import()` / `require()` whose every use the parser accounted for. */
export class DynamicImportUse implements Value {
  constructor(
    /** The export names read off the result, sorted and deduplicated. */
    readonly aliases: Lasting<Bytes[]>,
    /**
     * The import items those names are read through: a local a pattern
     * binds (`const { z } = …`) or a read off a namespace local (`ns.z`).
     */
    readonly items: Lasting<DynamicImportItem[]>,
    /**
     * Some use needs the namespace object whatever the linker binds: a read
     * that is not an item, or a local that may hold several namespaces.
     */
    readonly needsNamespaceObject: boolean,
  ) {}
}

export class DynamicImportItem implements Value {
  constructor(
    readonly local: AstRef,
    readonly alias: Bytes,
    readonly namespaceRef: AstRef,
  ) {}
}

import { NOTHING } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { BytesMap, IntMap } from "../rust/maps.ts";
import { NO_REF } from "./base/ref.ts";
import type { SymbolRef } from "./base/ref.ts";
import { RuntimeImports } from "./base/runtime-imports.ts";
import type { CharFreq } from "./ast-char-freq.ts";
import { Stmt } from "./ast-stmt.ts";
import { Sym } from "./ast-symbol.ts";
import { Target } from "./ast-target.ts";
import { ImportRecord } from "./ast-import-record.ts";
import { SOURCE_RANGE_NONE, SourceRange } from "./ast.ts";
import { ExportsKind, LocRef, NamedExport, NamedImport, Part, slotCountsDefault } from "./ast-nodes.ts";
import type { InlinedEnumValueDecoded, SlotCounts } from "./ast-nodes.ts";
import { Scope } from "./ast-scope.ts";
import { NO_STMTS } from "./tables.ts";

export class Ast {
  isChangedForTests = false;

  constructor(
    public approximateNewlineCount: usize,
    public hasLazyExport: boolean,
    public runtimeImports: RuntimeImports,
    public nestedScopeSlotCounts: SlotCounts,
    public usesExportsRef: boolean,
    public usesModuleRef: boolean,
    public usesRequireRef: boolean,
    public commonjsModuleExportsAssignedDeoptimized: boolean,
    public forceCjsToEsm: boolean,
    /**
     * `force_cjs_to_esm` for a file with no ES module syntax: its exports were
     * lifted from `exports.foo = ...`, so its `module.exports` is the namespace.
     */
    public commonjsLiftedToEsm: boolean,
    public exportsKind: ExportsKind,
    public exportKeyword: SourceRange,
    public topLevelAwaitKeyword: SourceRange,
    /**
     * These are stored at the AST level instead of on individual AST nodes so
     * they can be manipulated efficiently without a full AST traversal
     */
    public importRecords: ImportRecord[],
    public hashbang: Bytes,
    /**
     * The module's directive prologue: its `S::Directive` statements in source order, taken
     * off `parts`. What prints them prints them ahead of the statements it generates. The
     * linker prints them for the entry point of a chunk and for a wrapped file, no others.
     */
    public directives: Fixed<Stmt>,
    /**
     * `export default X` where `X` is an import binding in this file. When
     * `X` resolves to a module namespace the linker binds importers of
     * `default` through `X` (a namespace never changes identity, so the
     * default's snapshot of it is the live value).
     */
    public exportDefaultAliasOfImport: SymbolRef,
    public parts: Part[],
    public symbols: Sym[],
    public moduleScope: Scope,
    public charFreq: CharFreq | null,
    public scopeUses: ScopeUseList,
    public exportsRef: SymbolRef,
    public moduleRef: SymbolRef,
    /**
     * When using format .bake_internal_dev, this is the HMR variable instead
     * of the wrapper. This is because that format does not store module
     * wrappers in a variable.
     */
    public wrapperRef: SymbolRef,
    public requireRef: SymbolRef,
    public namedImports: IntMap<NamedImport>,
    public namedExports: BytesMap<NamedExport>,
    public exportStarImportRecords: u32[],
    /**
     * `import_record_index → aliases`. An entry means every use of that
     * `import()` call's result was a tracked property access / destructuring
     * of exactly these names; absence means the namespace escaped (keep all
     * exports).
     */
    public dynamicImportAliases: IntMap<DynamicImportUse>,
    public topLevelSymbolsToParts: IntMap<u32[]>,
    public commonjsNamedExports: BytesMap<CommonJSNamedExport>,
    public redirectImportRecordIndex: u32 | null,
    /** Only populated when bundling */
    public target: Target,
    public tsEnums: IntMap<BytesMap<InlinedEnumValueDecoded>>,
    /**
     * Not to be confused with `commonjs_named_exports`
     * This is a list of named exports that may exist in a CommonJS module
     * We use this with `commonjs_at_runtime` to re-export CommonJS
     */
    public hasCommonjsExportNames: boolean,
    public importMetaRef: SymbolRef,
    /** Output depends on more than the source text (macros, `import.meta.glob`), so don't cache it. */
    public dependsOnMoreThanSource: boolean,
  ) {}

  static emptyIn(): Ast {
    return new Ast(
      0,
      false,
      new RuntimeImports(),
      slotCountsDefault(),
      false,
      false,
      false,
      false,
      false,
      false,
      ExportsKind.None,
      SOURCE_RANGE_NONE,
      SOURCE_RANGE_NONE,
      [],
      NOTHING,
      NO_STMTS,
      NO_REF,
      [],
      [],
      Scope.initial(),
      null,
      ScopeUseList.initial(),
      NO_REF,
      NO_REF,
      NO_REF,
      NO_REF,
      new IntMap<NamedImport>(),
      new BytesMap<NamedExport>(),
      [],
      new IntMap<DynamicImportUse>(),
      new IntMap<u32[]>(),
      new BytesMap<CommonJSNamedExport>(),
      null,
      Target.Browser,
      new IntMap<BytesMap<InlinedEnumValueDecoded>>(),
      false,
      NO_REF,
      false,
    );
  }
}

export function commonJSExportValueDefault(): CommonJSExportValue {
  return { kind: CommonJSExportValueKind.Other };
}

export class CommonJSNamedExport {
  constructor(
    readonly locRef: LocRef,
    public needsDecl: boolean,
    /** How many times the file assigns `exports.name`. */
    public assignCount: u32,
    /** The value of the top-level statement that declares the export. */
    public declValue: CommonJSExportValue,
  ) {}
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
  | { readonly kind: CommonJSExportValueKind.Identifier; readonly value: SymbolRef };

/**
 * This file's symbol `symbol` (inner index) is referenced directly in the
 * scope whose `Scope::visit_span` starts at `scope`.
 */
export class ScopeUse implements Value {
  constructor(
    readonly scope: u32,
    readonly symbol: u32,
  ) {}

  eq(other: ScopeUse): boolean {
    return this.scope === other.scope && this.symbol === other.symbol;
  }
}

/** The symbol may be referenced from any scope in `first..=last`. */
export class ScopeUseSpan implements Value {
  constructor(
    readonly symbol: u32,
    readonly first: u32,
    readonly last: u32,
  ) {}

  eq(other: ScopeUseSpan): boolean {
    return this.symbol === other.symbol && this.first === other.first && this.last === other.last;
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
    readonly points: ScopeUse[],
    /**
     * Sorted, no repeats. Class field initializers (may be printed inside
     * the constructor: the span is the class body), the parser's generated
     * temporaries and helpers (may be printed deeper than recorded) and
     * `module`/`exports` (printed for one another): the span is the file.
     */
    readonly spans: ScopeUseSpan[],
  ) {}

  static initial(): ScopeUseList {
    return new ScopeUseList(false, [], []);
  }
}

/** One `import()` / `require()` whose every use the parser accounted for. */
export class DynamicImportUse {
  constructor(
    /** The export names read off the result, sorted and deduplicated. */
    readonly aliases: Fixed<Bytes>,
    /**
     * The import items those names are read through: a local a pattern
     * binds (`const { z } = …`) or a read off a namespace local (`ns.z`).
     */
    readonly items: Fixed<DynamicImportItem>,
    /**
     * Some use needs the namespace object whatever the linker binds: a read
     * that is not an item, or a local that may hold several namespaces.
     */
    readonly needsNamespaceObject: boolean,
  ) {}
}

export class DynamicImportItem implements Value {
  constructor(
    readonly local: SymbolRef,
    readonly alias: Bytes,
    readonly namespaceRef: SymbolRef,
  ) {}
}

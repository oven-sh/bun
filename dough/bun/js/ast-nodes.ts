import { int } from "dough";
import { NOTHING, Vec8, bytesOf } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { unreachable } from "../rust/core.ts";
import { BytesMap, IntMap } from "../rust/maps.ts";
import { NO_REF } from "./base/ref.ts";
import type { SymbolRef } from "./base/ref.ts";
import { DeclaredSymbolList } from "./base/declared.ts";
import { CHAR_FREQ_COUNT } from "./ast-char-freq.ts";
import { Stmt, StmtTag } from "./ast-stmt.ts";
import type { Use } from "./ast-symbol.ts";
import { SClass, SFunction } from "./ast-s.ts";
import { Binding } from "./ast-binding.ts";
import { Class, Fn } from "./ast-g.ts";
import { SourceRange } from "./ast.ts";
import type { Loc } from "./ast.ts";
import { EFunction } from "./ast-e.ts";
import { EString } from "./ast-e-2.ts";
import { Expr, ExprTag } from "./ast-expr.ts";
import { Scope } from "./ast-scope.ts";
import { NO_SCOPES, NO_STMTS } from "./tables.ts";

export function emptyArenaStr(): Bytes {
  "use inline";
  return NOTHING;
}

/**
 * This is the index to the automatically-generated part containing code that
 * calls "__export(exports, { ... getters ... })". This is used to generate
 * getters on an exports object for ES6 export statements, and is both for
 * ES6 star imports and CommonJS-style modules. All files have one of these,
 * although it may contain no statements if there is nothing to export.
 */
export const NAMESPACE_EXPORT_PART_INDEX = 0;

export const enum ImportItemStatus {
  None,
  /** The linker doesn't report import/export mismatch errors */
  Generated,
  /** The printer will replace this import with "undefined" */
  Missing,
}

export const enum AssignTarget {
  None = 0,
  /** "a = b" */
  Replace = 1,
  /** "a += b" */
  Update = 2,
}

export class LocRef implements Value {
  constructor(
    readonly loc: Loc,
    readonly ref: SymbolRef,
  ) {}

  static initial(): LocRef {
    return new LocRef(-1, NO_REF);
  }

  withRef(ref: SymbolRef): LocRef {
    return new LocRef(this.loc, ref);
  }
}

export class ClauseItem {
  constructor(
    /**
     * The local alias used for the imported/exported symbol in the current module.
     * For imports: `import { foo as bar }` - "bar" is the alias
     * For exports: `export { foo as bar }` - "bar" is the alias
     * For re-exports: `export { foo as bar } from 'path'` - "bar" is the alias
     */
    public alias: Bytes,
    public aliasLoc: Loc,
    /**
     * Reference to the actual symbol being imported/exported.
     * For imports: `import { foo as bar }` - ref to the symbol representing "foo" from the source module
     * For exports: `export { foo as bar }` - ref to the local symbol "foo"
     * For re-exports: `export { foo as bar } from 'path'` - ref to an intermediate symbol
     */
    public name: LocRef,
    /**
     * This is the original name of the symbol stored in "Name". It's needed for
     * "SExportClause" statements such as this:
     *
     *   export {foo as bar} from 'path'
     *
     * In this case both "foo" and "bar" are aliases because it's a re-export.
     * We need to preserve both aliases in case the symbol is renamed. In this
     * example, "foo" is "OriginalName" and "bar" is "Alias".
     */
    public originalName: Bytes,
  ) {}

  become(other: Own<ClauseItem>): void {
    this.alias = other.alias;
    this.aliasLoc = other.aliasLoc;
    this.name = other.name;
    this.originalName = other.originalName;
  }
}

export const CLAUSE_ITEM_DEFAULT_ALIAS: Bytes = bytesOf("default");

export function slotCountsDefault(): SlotCounts {
  return new Uint32Array(5);
}

export type SlotCounts = Inline<Uint32Array, 5>;

export function slotCountsUnionMax(slotCounts: SlotCounts, other: SlotCounts): void {
  const end = Math.min(slotCounts.length, other.length);
  for (let i = 0; i < end; i++) {
    const b = other[i];
    if (slotCounts[i] < b) slotCounts[i] = b;
  }
}

export class NameMinifier implements Value {
  constructor(
    readonly head: Vec8,
    readonly tail: Vec8,
  ) {}

  static init(): NameMinifier {
    return new NameMinifier(new Vec8(), new Vec8());
  }

  numberToMinifiedName(name: Vec8, i: int): void {
    name.truncate(0);
    let i2: int = i;
    let j: usize = 0 + (i2 % 54);
    name.add(this.head.view().subarray(j, j + 1));
    i2 = 0 + Math.trunc(i2 / 54);
    while (i2 > 0) {
      i2--;
      j = i2 % CHAR_FREQ_COUNT;
      name.add(this.tail.view().subarray(j, j + 1));
      i2 = Math.trunc(i2 / CHAR_FREQ_COUNT);
    }
  }
}

export const NAME_MINIFIER_DEFAULT_HEAD: Bytes = bytesOf("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ_$");

export const NAME_MINIFIER_DEFAULT_TAIL: Bytes = bytesOf("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_$");

export const enum OptionalChain {
  /** "a?.b" */
  Start,
  /**
   * "a?.b.c" => ".c" is OptionalChain::Continuation
   * "(a?.b).c" => ".c" is None
   */
  Continuation,
}

export const enum NoOptionalChain {
  None = 2,
}

export class EnumValue {
  constructor(
    readonly loc: Loc,
    public ref: SymbolRef,
    public name: Bytes,
    public value: Expr | null,
  ) {}

  nameAsEString(): EString {
    return EString.initReEncodeUtf8(this.name);
  }
}

export class Catch {
  constructor(
    readonly loc: Loc,
    readonly binding: Binding | null,
    public body: Fixed<Stmt>,
    readonly bodyLoc: Loc,
  ) {}
}

export class Finally {
  constructor(
    readonly loc: Loc,
    public stmts: Fixed<Stmt>,
    readonly bodyLoc: Loc,
  ) {}
}

export class Case {
  constructor(
    readonly loc: Loc,
    public value: Expr | null,
    public body: Fixed<Stmt>,
  ) {}
}

export class ArrayBinding {
  constructor(
    public binding: Binding,
    public defaultValue: Expr | null,
  ) {}

  static defaultValue(arrayBinding: ArrayBinding): Expr | null {
    "use inline";
    return arrayBinding.defaultValue;
  }
}

export class Span implements Value {
  constructor(
    readonly text: Bytes,
    readonly range: SourceRange,
  ) {}

  static initial(): Span {
    return new Span(emptyArenaStr(), SourceRange.initial());
  }
}

export const enum InlinedEnumValueDecodedKind {
  String,
  Number,
}
export type InlinedEnumValueDecoded =
  | { readonly kind: InlinedEnumValueDecodedKind.String; readonly value: EString }
  | { readonly kind: InlinedEnumValueDecodedKind.Number; readonly value: number };

export const enum ExportsKind {
  None,
  Cjs,
  Esm,
  EsmWithDynamicFallback,
  EsmWithDynamicFallbackFromCjs,
}

export class DeclaredSymbol implements Value {
  constructor(
    readonly ref: SymbolRef,
    readonly isTopLevel: boolean,
  ) {}
}

/**
 * Each file is made up of multiple parts, and each part consists of one or
 * more top-level statements. Parts are used for tree shaking and code
 * splitting analysis. Individual parts of a file can be discarded by tree
 * shaking and can be assigned to separate chunks (i.e. output files) by code
 * splitting.
 */
export class Part {
  constructor(
    public stmts: Fixed<Stmt>,
    public scopes: Fixed<Scope>,
    /** Each is an index into the file-level import record list */
    public importRecordIndices: u32[],
    /**
     * All symbols that are declared in this part. Note that a given symbol may
     * have multiple declarations, and so may end up being declared in multiple
     * parts (e.g. multiple "var" declarations with the same name). Also note
     * that this list isn't deduplicated and may contain duplicates.
     */
    public declaredSymbols: DeclaredSymbolList,
    /** An estimate of the number of uses of all symbols used within this part. */
    public symbolUses: IntMap<Use>,
    /**
     * This tracks property accesses off of imported symbols. We don't know
     * during parsing if an imported symbol is going to be an inlined enum
     * value or not. This is only known during linking. So we defer adding
     * a dependency on these imported symbols until we know whether the
     * property access is an inlined enum value or not.
     */
    public importSymbolPropertyUses: IntMap<BytesMap<PropertyUse>> | null,
    /**
     * If true, this part can be removed if none of the declared symbols are
     * used. If the file containing this part is imported, then all parts that
     * don't have this flag enabled must be included.
     */
    public canBeRemovedIfUnused: boolean,
    /**
     * This is used for generated parts that we don't want to be present if they
     * aren't needed. This enables tree shaking for these parts even if global
     * tree shaking isn't enabled.
     */
    public forceTreeShaking: boolean,
    public tag: PartTag,
  ) {}

  static initial(): Part {
    return new Part(NO_STMTS, NO_SCOPES, [], new DeclaredSymbolList(), new IntMap<Use>(), null, false, false, PartTag.None);
  }
}

export const enum PartTag {
  None,
  JsxImport,
  Runtime,
  ReactCompiler,
  DirnameFilename,
  BunTest,
  DeadDueToInlining,
  CommonjsNamedExport,
  ImportToConvertFromRequire,
}

/** The reads of one `X.name` in `Part::import_symbol_property_uses`. */
export class PropertyUse implements Value {
  constructor(
    readonly countEstimate: u32,
    /** Some read is called, as `X.name()` or a template tag, with `X` as `this`. */
    readonly isCallTarget: boolean,
  ) {}

  static initial(): PropertyUse {
    return new PropertyUse(0, false);
  }

  withCountEstimate(countEstimate: u32): PropertyUse {
    return new PropertyUse(countEstimate, this.isCallTarget);
  }

  withIsCallTarget(isCallTarget: boolean): PropertyUse {
    return new PropertyUse(this.countEstimate, isCallTarget);
  }
}

export const enum StmtOrExprKind {
  Stmt,
  Expr,
}
export type StmtOrExpr =
  { readonly kind: StmtOrExprKind.Stmt; readonly value: Stmt } | { readonly kind: StmtOrExprKind.Expr; readonly value: Expr };

export function stmtOrExprDefault(): StmtOrExpr {
  return { kind: StmtOrExprKind.Expr, value: Expr.initial() };
}

export function stmtOrExprToExpr(stmtOrExpr: StmtOrExpr): Expr {
  if (stmtOrExpr.kind === StmtOrExprKind.Expr) {
    const expr = stmtOrExpr.value;
    return expr;
  }
  const stmt = stmtOrExpr.value;
  const other = stmt.data;
  if (other.kind === StmtTag.SFunction) {
    let s: SFunction = other.value;
    // The StoreRef arena slot is never individually dropped, so
    // `take` (replace with Default) is safe here.
    const func = s.func;
    s.func = Fn.initial();
    return new Expr(stmt.loc, { kind: ExprTag.EFunction, value: new EFunction(func) });
  }
  if (other.kind === StmtTag.SClass) {
    let s2: SClass = other.value;
    const class_ = s2.class_;
    s2.class_ = Class.initial();
    return new Expr(stmt.loc, { kind: ExprTag.EClass, value: class_ });
  }
  unreachable();
}

export class NamedImport {
  constructor(
    /** Parts within this file that use this import */
    readonly localPartsWithUses: u32[],
    /**
     * The original export name from the source module being imported.
     * Examples:
     * - `import { foo } from 'module'` → alias = "foo"
     * - `import { foo as bar } from 'module'` → alias = "foo" (original export name)
     * - `import * as ns from 'module'` → alias_is_star = true, alias = ""
     * This field is used by the bundler to match imports with their corresponding
     * exports and for error reporting when imports can't be resolved.
     */
    readonly alias: Bytes | null,
    readonly aliasLoc: Loc,
    readonly namespaceRef: SymbolRef,
    readonly importRecordIndex: u32,
    /**
     * If true, the alias refers to the entire export namespace object of a
     * module. This is no longer represented as an alias called "*" because of
     * the upcoming "Arbitrary module namespace identifier names" feature:
     * https://github.com/tc39/ecma262/pull/2154
     */
    readonly aliasIsStar: boolean,
    /**
     * It's useful to flag exported imports because if they are in a TypeScript
     * file, we can't tell if they are a type or a value.
     */
    public isExported: boolean,
  ) {}
}

export class NamedExport implements Value {
  constructor(
    readonly ref: SymbolRef,
    readonly aliasLoc: Loc,
  ) {}
}

export const enum StrictModeKind {
  SloppyMode,
  ExplicitStrictMode,
  ImplicitStrictModeImport,
  ImplicitStrictModeExport,
  ImplicitStrictModeTopLevelAwait,
  ImplicitStrictModeClass,
}

/** `Number.MAX_SAFE_INTEGER` (2^53 - 1) */
export const MAX_SAFE_INTEGER: number = 9007199254740991;

/** `Number.MIN_SAFE_INTEGER` (-(2^53 - 1)) */
export const MIN_SAFE_INTEGER: number = -9007199254740991;

/**
 * JSC-compatible `Math.pow` (matches WebKit's `operationMathPow` corner-case
 * handling for NaN/±∞/±0 — `std::powf` differs on a handful of inputs).
 */
export function pow(x: number, y: number): number {
  "use inline";
  return x ** y;
}

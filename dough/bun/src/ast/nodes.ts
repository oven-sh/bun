"use on demand";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, isSame } from "../../rust/bytes.ts";
import { Ref, unreachable } from "../../rust/core.ts";
import { divEuclidIsize, remEuclidIsize } from "../../rust/rare.ts";
import { Vec, pinned } from "../../rust/vec.ts";
import { int, u64 } from "dough";
import { ArrayHashMap, AutoContext } from "../ahead.ts";
import { INDEX_INVALID, type Index } from "./base.ts";
import type { Binding } from "./binding.ts";
import { CHAR_FREQ_COUNT } from "./char-freq.ts";
import { EFunction, EString } from "./e.ts";
import { Expr } from "./expr.ts";
import { Class as AstGClass, Fn } from "./g.ts";
import { type AstRef, LOC_EMPTY, type Loc, REF_NONE, Range } from "./index.ts";
import type { Class as AstSClass, SFunction } from "./s.ts";
import type { Scope } from "./scope.ts";
import { DataKind, type Stmt } from "./stmt.ts";
import type { Use } from "./symbol.ts";
import type { StringHashMap } from "../collections/array-hash-map.ts";
import { MultiArrayListDeclaredSymbolAstAlloc } from "../collections/index.ts";
import type { OfBytes3 } from "../common/manuals.ts";
import { ownIntoDataStore } from "../common/traits.ts";

export function getValueOfStmtOrExpr(stmtOrExpr: StmtOrExpr): Expr {
  switch (stmtOrExpr.kind) {
    case StmtOrExprKind.Expr:
      return stmtOrExpr.value;
    default:
      unreachable();
  }
}

export function getValueOfStmtOrExpr_2(stmtOrExpr: StmtOrExpr): Stmt {
  switch (stmtOrExpr.kind) {
    case StmtOrExprKind.Stmt:
      return stmtOrExpr.value;
    default:
      unreachable();
  }
}

function storeRefFromNonNull<T_>(p: T_): T_ {
  return p;
}

/** Wrap a `bumpalo::Bump::alloc` result. */
export function storeRefFromBump<T_>(r: T_): T_ {
  return r;
}

export function storeRefAsPtr<T_>(self: T_): T_ | null {
  return self;
}

/** Borrow the pointee (explicit form of `Deref`). */
export function storeRefGet2<T_>(self: Gc<Ref<T_>>): T_ {
  return self.value;
}

/** Borrow the pointee (explicit form of `Deref`). */
export function storeRefGet<T_>(self: T_): T_ {
  return storeRefAsPtr<T_>(self)!;
}

export function storeRefFrom<T_>(p: T_): T_ {
  return storeRefFromNonNull<T_>(p);
}

export function storeRefEq<T_>(self: T_, other: T_): boolean {
  "use inline";
  // Copy out of the packed field before comparing (`NonNull.eq` takes
  // `&self`, which would require an unaligned reference).
  return self === other;
}

export function emptyArenaStr(): Bytes {
  return NOTHING;
}

export function storeStrDefault(): Bytes {
  return NOTHING;
}

export function storeStrBorrow(self: Bytes): Bytes {
  return self;
}

export function storeStrEq_267(self: Bytes, other: Bytes): boolean {
  return isSame(self, other);
}

export function storeSliceFromVec<T_>(v: Pinned<Vec<T_>>): Lasting<T_[]> {
  return v.all();
}

export function storeSliceFromPinned<T_>(s: Lasting<T_[]>): Lasting<T_[]> {
  return s;
}

/**
 * This is the index to the automatically-generated part containing code that
 * calls "__export(exports, { ... getters ... })". This is used to generate
 * getters on an exports object for ES6 export statements, and is both for
 * ES6 star imports and CommonJS-style modules. All files have one of these,
 * although it may contain no statements if there is nothing to export.
 */
export const NAMESPACE_EXPORT_PART_INDEX: u32 = 0;

export const enum ImportItemStatus {
  None,
  /** The linker doesn't report import/export mismatch errors */
  Generated,
  /** The printer will replace this import with "undefined" */
  Missing,
}

export const enum AssignTarget {
  None,
  /** "a = b" */
  Replace,
  /** "a += b" */
  Update,
}

export class LocRef implements Value {
  constructor(
    readonly loc: Loc,
    readonly ref_: AstRef,
  ) {}

  withRef(value: AstRef): LocRef {
    "use inline";
    return new LocRef(this.loc, value);
  }

  static default(): LocRef {
    return new LocRef(LOC_EMPTY, REF_NONE);
  }
}

export class ClauseItem implements Value {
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

  copy(): ClauseItem {
    return new ClauseItem(this.alias, this.aliasLoc, this.name, this.originalName);
  }

  become(this: Pinned<ClauseItem>, other: ClauseItem): void {
    this.alias = other.alias;
    this.aliasLoc = other.aliasLoc;
    this.name = other.name;
    this.originalName = other.originalName;
  }

  static default(): Pinned<ClauseItem> {
    return ClauseItem.default2();
  }

  static default2(): ClauseItem {
    "use inline";
    return new ClauseItem(
      /* alias */ emptyArenaStr(),
      /* aliasLoc */ LOC_EMPTY,
      /* name */ LocRef.default(),
      /* originalName */ emptyArenaStr(),
    );
  }
}

export const CLAUSE_ITEM_DEFAULT_ALIAS: Bytes = bytesOf("default");

export function slotCountsUnionMax(self: Lasting<u32[]>, other: Lasting<u32[]>): void {
  "use inline";
  for (let i = 0; i < 5; i++) {
    const b = other[i];
    if (self[i] < b) self[i] = b;
  }
}

export class NameMinifier implements Value {
  constructor(
    readonly head: Pinned<Buf>,
    readonly tail: Pinned<Buf>,
  ) {}

  static init(): NameMinifier {
    "use inline";
    return new NameMinifier(new Buf(), new Buf());
  }

  numberToMinifiedName(name: Pinned<Buf>, i_: int): void {
    name.length = 0;
    let i = i_;
    let j: usize = remEuclidIsize(i, 54);
    name.add(this.head.room.subarray(j, j + 1));
    i = divEuclidIsize(i, 54);
    while (i > 0) {
      i--;
      j = remEuclidIsize(i, CHAR_FREQ_COUNT);
      name.add(this.tail.room.subarray(j, j + 1));
      i = divEuclidIsize(i, CHAR_FREQ_COUNT);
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

export class EnumValue implements Value {
  constructor(
    public loc: Loc,
    public ref_: AstRef,
    public name: Bytes,
    public value: Expr | null,
  ) {}

  nameAsEString(this: Pinned<EnumValue>): EString {
    return EString.initReEncodeUtf8(this.name);
  }
}

export class Catch implements Value {
  constructor(
    public loc: Loc,
    public binding: Binding | null,
    public body: Lasting<Stmt[]>,
    readonly bodyLoc: Loc,
  ) {}
}

export class Finally implements Value {
  constructor(
    public loc: Loc,
    public stmts: Lasting<Stmt[]>,
    readonly bodyLoc: Loc,
  ) {}
}

export class Case implements Value {
  constructor(
    public loc: Loc,
    public value: Expr | null,
    public body: Lasting<Stmt[]>,
  ) {}
}

export class ArrayBinding implements Value {
  constructor(
    public binding: Binding,
    public defaultValue: Expr | null,
  ) {}

  hasDefaultValueDefaultValue(this: Pinned<ArrayBinding>): Expr | null {
    return this.defaultValue;
  }
}

/** TLA => Top Level Await */
export class TlaCheck implements Value {
  constructor(
    readonly depth: u32,
    readonly parent: u32,
    readonly importRecordIndex: u32,
  ) {}

  withDepth(value: u32): TlaCheck {
    "use inline";
    return new TlaCheck(value, this.parent, this.importRecordIndex);
  }

  withParent(value: u32): TlaCheck {
    "use inline";
    return new TlaCheck(this.depth, value, this.importRecordIndex);
  }

  withImportRecordIndex(value: u32): TlaCheck {
    "use inline";
    return new TlaCheck(this.depth, this.parent, value);
  }

  static default(): TlaCheck {
    return new TlaCheck(0, INDEX_INVALID, INDEX_INVALID);
  }
}

export class Span implements Value {
  constructor(
    readonly text: Bytes,
    readonly range: Range,
  ) {}

  static default(): Span {
    "use inline";
    return new Span(emptyArenaStr(), Range.default());
  }
}

export const enum InlinedEnumValueDecodedKind {
  String,
  Number,
}
export type InlinedEnumValueDecoded =
  | { readonly kind: InlinedEnumValueDecodedKind.String; readonly value: Pinned<EString> | null }
  | { readonly kind: InlinedEnumValueDecodedKind.Number; readonly value: number };

export const enum ExportsKind {
  None,
  Cjs,
  Esm,
  EsmWithDynamicFallback,
  EsmWithDynamicFallbackFromCjs,
}

export function exportsKindIsDynamic(self: ExportsKind): boolean {
  "use inline";
  if (self === ExportsKind.Cjs || self === ExportsKind.EsmWithDynamicFallback || self === ExportsKind.EsmWithDynamicFallbackFromCjs)
    return true;
  return false;
}

export function exportsKindIsEsmWithDynamicFallback(self: ExportsKind): boolean {
  "use inline";
  if (self === ExportsKind.EsmWithDynamicFallback || self === ExportsKind.EsmWithDynamicFallbackFromCjs) return true;
  return false;
}

export class DeclaredSymbol implements Value {
  constructor(
    readonly ref_: AstRef,
    readonly isTopLevel: boolean,
  ) {}

  static forEachTopLevelSymbolWithType<C>(decls: Pinned<DeclaredSymbolList>, ctx: C, f: (a: C, b: AstRef) => void): void {
    const entries = decls.entries;
    const isTopLevel = entries.isTopLevel.all();
    const refs = entries.ref_.all();
    // TODO: SIMD
    const count = Math.min(isTopLevel.length, refs.length);
    for (let i = 0; i < count; i++) {
      const top = isTopLevel[i];
      const ref_ = refs[i];
      if (top) f(ctx, ref_);
    }
  }

  static forEachTopLevelSymbol<C>(decls: Pinned<DeclaredSymbolList>, ctx: C, f: (a: C, b: AstRef) => void): void {
    DeclaredSymbol.forEachTopLevelSymbolWithType(decls, ctx, f);
  }
}

export class DeclaredSymbolList implements Value {
  constructor(readonly entries: Inline<Pinned<MultiArrayListDeclaredSymbolAstAlloc>>) {}

  moved(): DeclaredSymbolList {
    return new DeclaredSymbolList(this.entries.moved());
  }

  become(this: Pinned<DeclaredSymbolList>, other: DeclaredSymbolList): void {
    this.entries.become(other.entries);
  }

  static default(): DeclaredSymbolList {
    "use inline";
    return new DeclaredSymbolList(new MultiArrayListDeclaredSymbolAstAlloc(new Vec<u64>(), new Vec<boolean>(), 0));
  }

  refs(this: Pinned<DeclaredSymbolList>): Lasting<AstRef[]> {
    return this.entries.ref_.all();
  }

  toOwnedSlice(this: Pinned<DeclaredSymbolList>): DeclaredSymbolList {
    "use inline";
    const old = pinned(this.moved());
    this.become(DeclaredSymbolList.default());
    return old.moved();
  }

  clone(this: Pinned<DeclaredSymbolList>): DeclaredSymbolList {
    "use inline";
    return new DeclaredSymbolList(
      new MultiArrayListDeclaredSymbolAstAlloc(this.entries.ref_.clone(), this.entries.isTopLevel.clone(), this.entries.len),
    );
  }

  len(this: Pinned<DeclaredSymbolList>): usize {
    return this.entries.len;
  }

  append(this: Pinned<DeclaredSymbolList>, entry: DeclaredSymbol): void {
    "use inline";
    this.ensureUnusedCapacity(1);
    this.appendAssumeCapacity(entry);
  }

  appendList(this: Pinned<DeclaredSymbolList>, other: Pinned<DeclaredSymbolList>): void {
    this.ensureUnusedCapacity(other.len());
    this.appendListAssumeCapacity(other);
  }

  appendListAssumeCapacity(this: Pinned<DeclaredSymbolList>, other: Pinned<DeclaredSymbolList>): void {
    "use inline";
    this.entries.ref_.add(other.entries.ref_.all());
    this.entries.isTopLevel.add(other.entries.isTopLevel.all());
    this.entries.len += other.entries.len;
  }

  appendAssumeCapacity(this: Pinned<DeclaredSymbolList>, entry: DeclaredSymbol): void {
    "use inline";
    this.entries.ref_.push(entry.ref_);
    this.entries.isTopLevel.push(entry.isTopLevel);
    this.entries.len++;
  }

  ensureTotalCapacity(this: Pinned<DeclaredSymbolList>, count: usize): void {
    "use inline";
    const more = Math.max(count - this.entries.len, 0);
    this.entries.ref_.reserve(more);
    this.entries.isTopLevel.reserve(more);
  }

  ensureUnusedCapacity(this: Pinned<DeclaredSymbolList>, count: usize): void {
    "use inline";
    this.entries.ref_.reserve(count);
    this.entries.isTopLevel.reserve(count);
  }

  clearRetainingCapacity(this: Pinned<DeclaredSymbolList>): void {
    "use inline";
    this.entries.ref_.length = 0;
    this.entries.isTopLevel.length = 0;
    this.entries.len = 0;
  }

  static initCapacity(capacity: usize): DeclaredSymbolList {
    "use inline";
    const entries = pinned(new MultiArrayListDeclaredSymbolAstAlloc(new Vec<u64>(), new Vec<boolean>(), 0));
    entries.ref_.reserve(capacity);
    entries.isTopLevel.reserve(capacity);
    return new DeclaredSymbolList(entries.moved());
  }

  static fromSlice(entries: Lasting<DeclaredSymbol[]>): DeclaredSymbolList {
    const this_ = pinned(DeclaredSymbolList.initCapacity(entries.length));
    // errdefer this.deinit() → Drop handles it
    for (const entry of entries) this_.appendAssumeCapacity(entry);
    return this_.moved();
  }
}

export class Dependency implements Value {
  constructor(
    readonly sourceIndex: Index,
    readonly partIndex: u32,
  ) {}
}

/**
 * Each file is made up of multiple parts, and each part consists of one or
 * more top-level statements. Parts are used for tree shaking and code
 * splitting analysis. Individual parts of a file can be discarded by tree
 * shaking and can be assigned to separate chunks (i.e. output files) by code
 * splitting.
 */
export class Part implements Value {
  constructor(
    public stmts: Lasting<Stmt[]>,
    public scopes: Lasting<(Pinned<Scope> | null)[]>,
    /** Each is an index into the file-level import record list */
    readonly importRecordIndices: Inline<Pinned<Vec<u32>>>,
    /**
     * All symbols that are declared in this part. Note that a given symbol may
     * have multiple declarations, and so may end up being declared in multiple
     * parts (e.g. multiple "var" declarations with the same name). Also note
     * that this list isn't deduplicated and may contain duplicates.
     */
    readonly declaredSymbols: Inline<Pinned<DeclaredSymbolList>>,
    /** An estimate of the number of uses of all symbols used within this part. */
    readonly symbolUses: Inline<Pinned<ArrayHashMap<AstRef, Use>>>,
    /**
     * This tracks property accesses off of imported symbols. We don't know
     * during parsing if an imported symbol is going to be an inlined enum
     * value or not. This is only known during linking. So we defer adding
     * a dependency on these imported symbols until we know whether the
     * property access is an inlined enum value or not.
     */
    public importSymbolPropertyUses: Pinned<
      ArrayHashMap<AstRef, Pinned<StringHashMap<PropertyUse, Vec<PropertyUse>, typeof OfBytes3>>>
    > | null,
    /**
     * The indices of the other parts in this file that are needed if this part
     * is needed.
     */
    readonly dependencies: Inline<Pinned<Vec<Dependency>>>,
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

  swapWith(this: Pinned<Part>, other: Pinned<Part>): void {
    const old = this.moved();
    this.become(other);
    other.become(old);
  }

  moved(): Part {
    return new Part(
      this.stmts,
      this.scopes,
      this.importRecordIndices.moved(),
      this.declaredSymbols.moved(),
      this.symbolUses.moved(),
      this.importSymbolPropertyUses,
      this.dependencies.moved(),
      this.canBeRemovedIfUnused,
      this.forceTreeShaking,
      this.tag,
    );
  }

  become(this: Pinned<Part>, other: Part): void {
    this.stmts = other.stmts;
    this.scopes = other.scopes;
    this.importRecordIndices.become(other.importRecordIndices);
    this.declaredSymbols.become(other.declaredSymbols);
    this.symbolUses.become(other.symbolUses);
    this.importSymbolPropertyUses = other.importSymbolPropertyUses;
    this.dependencies.become(other.dependencies);
    this.canBeRemovedIfUnused = other.canBeRemovedIfUnused;
    this.forceTreeShaking = other.forceTreeShaking;
    this.tag = other.tag;
  }

  static default(): Part {
    "use inline";
    return new Part(
      /* stmts */ [],
      /* scopes */ [],
      /* importRecordIndices */ new Vec<u32>(),
      /* declaredSymbols */ DeclaredSymbolList.default(),
      ArrayHashMap.default2<AstRef, Use, AutoContext, typeof AutoContext>(AutoContext),
      /* importSymbolPropertyUses */ null,
      /* dependencies */ new Vec<Dependency>(),
      /* canBeRemovedIfUnused */ false,
      /* forceTreeShaking */ false,
      PartTag.None,
    );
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

/** The reads of one `X.name` in `Part.importSymbolPropertyUses`. */
export class PropertyUse implements Value {
  constructor(
    readonly countEstimate: u32,
    /** Some read is called, as `X.name()` or a template tag, with `X` as `this`. */
    readonly isCallTarget: boolean,
  ) {}

  withIsCallTarget(value: boolean): PropertyUse {
    "use inline";
    return new PropertyUse(this.countEstimate, value);
  }

  withCountEstimate(value: u32): PropertyUse {
    "use inline";
    return new PropertyUse(value, this.isCallTarget);
  }

  static default(): PropertyUse {
    return new PropertyUse(0, false);
  }
}

export const enum StmtOrExprKind {
  Stmt,
  Expr,
}
export type StmtOrExpr =
  { readonly kind: StmtOrExprKind.Stmt; readonly value: Stmt } | { readonly kind: StmtOrExprKind.Expr; readonly value: Expr };

export function stmtOrExprDefault(): StmtOrExpr {
  "use inline";
  return { kind: StmtOrExprKind.Expr, value: Expr.default2() };
}

export function stmtOrExprToExpr(self: StmtOrExpr): Expr {
  if (self.kind === StmtOrExprKind.Expr) return self.value;
  const stmt = self.value;
  const other = stmt.data;
  if (other.kind === DataKind.SFunction) {
    const s = other.value;
    // The StoreRef arena slot is never individually dropped, so
    // `take` (replace with Default) is safe here.
    const function_ = storeRefAsPtr<Pinned<SFunction>>(s)!;
    const func = pinned(function_.func.moved());
    function_.func.become(Fn.default());
    return Expr.init(pinned(new EFunction(func.copy())), stmt.loc, ownIntoDataStore);
  }
  if (other.kind === DataKind.SClass) {
    const s = other.value;
    const class_ = storeRefAsPtr<Pinned<AstSClass>>(s)!;
    const class_2 = pinned(class_.class_.moved());
    class_.class_.become(AstGClass.default());
    return Expr.init(class_2, stmt.loc, ownIntoDataStore);
  }
  unreachable();
}

export class NamedImport implements Value {
  constructor(
    /** Parts within this file that use this import */
    readonly localPartsWithUses: Inline<Pinned<Vec<u32>>>,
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
    readonly namespaceRef: AstRef,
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
    readonly ref_: AstRef,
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

export function FromFrom(toJSError: ToJSError): string {
  switch (toJSError) {
    case ToJSError.CannotConvertArgumentTypeToJS:
      return "Cannot convert argument type to JS";
    case ToJSError.CannotConvertIdentifierToJS:
      return "Cannot convert identifier to JS. Try a statically-known value";
    case ToJSError.OutOfMemory:
      return "OutOfMemory";
    default:
      return "JSError";
  }
}

export const enum ToJSError {
  CannotConvertArgumentTypeToJS,
  CannotConvertIdentifierToJS,
  OutOfMemory,
  JSError,
}

/** `Number.MAX_SAFE_INTEGER` (2^53 - 1) */
export const MAX_SAFE_INTEGER: number = 9007199254740991;

/** `Number.MIN_SAFE_INTEGER` (-(2^53 - 1)) */
export const MIN_SAFE_INTEGER: number = -9007199254740991;

/**
 * JSC-compatible `Math.pow` (matches WebKit's `operationMathPow` corner-case
 * handling for NaN/±∞/±0 — `std::powf` differs on a handful of inputs).
 */
export function mathPow(x: number, y: number): number {
  return (+x) ** +y;
}

export class ThrownToJSError {
  constructor(readonly error: ToJSError) {}
}

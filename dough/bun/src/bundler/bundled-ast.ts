"use on demand";
"use among threads";
import { type Bytes, NOTHING } from "../../rust/bytes.ts";
import { Vec } from "../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { type Ast, type CommonJSNamedExport, type DynamicImportUse, ScopeUseList } from "../ast/ast-result.ts";
import type { ImportRecord } from "../ast/import-record.ts";
import { type AstRef, RANGE_NONE, REF_NONE, type Range, type Source } from "../ast/index.ts";
import { ExportsKind, type InlinedEnumValueDecoded, type NamedExport, type NamedImport, type Part, TlaCheck } from "../ast/nodes.ts";
import { Scope } from "../ast/scope.ts";
import type { Stmt } from "../ast/stmt.ts";
import type { AstSymbol } from "../ast/symbol.ts";
import { Target } from "../ast/target.ts";
import { encodeLen } from "../base64/index.ts";
import { astAllocVec } from "../bun-alloc/index.ts";
import { trimLeadingChar } from "../bun-core/string/immutable.ts";
import { encode } from "../bun-core/util.ts";
import { ArrayHashMap, AutoContext, StringArrayHashMap, type StringHashMap } from "../collections/array-hash-map.ts";
import type { MultiArrayListBundledAst } from "../collections/index.ts";
import type { OfBytes3 } from "../common/manuals.ts";
import { type MimeType, byExtension } from "../http-types/mime-type.ts";
import { BundledAstView } from "../js-printer/index.ts";
import { cowDeref_U8s } from "../model/alloc/borrow.ts";
import { allocSliceFillCopy_U8 } from "../model/alloc/mimalloc-arena.ts";
import { ModuleType } from "../options-types/bundle-enums.ts";
import { extension } from "../paths/index.ts";
import { concat } from "../../rust/buf.ts";

export type Flags = u16;

export class BundledAst implements Value {
  constructor(
    public approximateNewlineCount: u32,
    public nestedScopeSlotCounts: Lasting<u32[]>,
    public exportsKind: ExportsKind,
    /** Extension or package.json `"type"`, not syntax. `Esm` prints `__toESM(.., 1)`. */
    public moduleType: ModuleType,
    /**
     * These are stored at the AST level instead of on individual AST nodes so
     * they can be manipulated efficiently without a full AST traversal
     */
    readonly importRecords: Inline<Pinned<Vec<Pinned<ImportRecord>>>>,
    public hashbang: Bytes,
    /** See `Ast.directives`. */
    public directives: Lasting<Stmt[]>,
    /** See `Ast.exportDefaultAliasOfImport`. */
    public exportDefaultAliasOfImport: AstRef,
    readonly parts: Inline<Pinned<Vec<Pinned<Part>>>>,
    public urlForCss: Bytes,
    readonly symbols: Inline<Pinned<Vec<Pinned<AstSymbol>>>>,
    readonly moduleScope: Inline<Pinned<Scope>>,
    public charFreq: Lasting<i32[]> | null,
    public exportsRef: AstRef,
    public moduleRef: AstRef,
    public wrapperRef: AstRef,
    public topLevelAwaitKeyword: Range,
    public tlaCheck: TlaCheck,
    readonly namedImports: Inline<Pinned<ArrayHashMap<AstRef, Pinned<NamedImport>>>>,
    readonly namedExports: Inline<Pinned<StringArrayHashMap<NamedExport>>>,
    readonly exportStarImportRecords: Inline<Pinned<Vec<u32>>>,
    readonly dynamicImportAliases: Inline<Pinned<ArrayHashMap<u32, DynamicImportUse>>>,
    readonly topLevelSymbolsToParts: Inline<Pinned<ArrayHashMap<AstRef, Pinned<Vec<u32>>>>>,
    public scopeUses: ScopeUseList,
    readonly commonjsNamedExports: Inline<Pinned<StringArrayHashMap<Pinned<CommonJSNamedExport>>>>,
    public redirectImportRecordIndex: u32,
    /**
     * Only populated when bundling. When --server-components is passed, this
     * will be .browser when it is a client component, and the server's target
     * on the server.
     */
    public target: Target,
    readonly tsEnums: Inline<
      Pinned<ArrayHashMap<AstRef, Pinned<StringHashMap<InlinedEnumValueDecoded, Vec<InlinedEnumValueDecoded>, typeof OfBytes3>>>>
    >,
    public flags: Flags,
  ) {}

  become(this: Pinned<BundledAst>, other: BundledAst): void {
    this.approximateNewlineCount = other.approximateNewlineCount;
    this.nestedScopeSlotCounts = other.nestedScopeSlotCounts;
    this.exportsKind = other.exportsKind;
    this.moduleType = other.moduleType;
    this.importRecords.become(other.importRecords);
    this.hashbang = other.hashbang;
    this.directives = other.directives;
    this.exportDefaultAliasOfImport = other.exportDefaultAliasOfImport;
    this.parts.become(other.parts);
    this.urlForCss = other.urlForCss;
    this.symbols.become(other.symbols);
    this.moduleScope.become(other.moduleScope);
    this.charFreq = other.charFreq;
    this.exportsRef = other.exportsRef;
    this.moduleRef = other.moduleRef;
    this.wrapperRef = other.wrapperRef;
    this.topLevelAwaitKeyword = other.topLevelAwaitKeyword;
    this.tlaCheck = other.tlaCheck;
    this.namedImports.become(other.namedImports);
    this.namedExports.become(other.namedExports);
    this.exportStarImportRecords.become(other.exportStarImportRecords);
    this.dynamicImportAliases.become(other.dynamicImportAliases);
    this.topLevelSymbolsToParts.become(other.topLevelSymbolsToParts);
    this.scopeUses = other.scopeUses;
    this.commonjsNamedExports.become(other.commonjsNamedExports);
    this.redirectImportRecordIndex = other.redirectImportRecordIndex;
    this.target = other.target;
    this.tsEnums.become(other.tsEnums);
    this.flags = other.flags;
  }

  moved(): BundledAst {
    return new BundledAst(
      this.approximateNewlineCount,
      this.nestedScopeSlotCounts,
      this.exportsKind,
      this.moduleType,
      this.importRecords.moved(),
      this.hashbang,
      this.directives,
      this.exportDefaultAliasOfImport,
      this.parts.moved(),
      this.urlForCss,
      this.symbols.moved(),
      this.moduleScope.moved(),
      this.charFreq,
      this.exportsRef,
      this.moduleRef,
      this.wrapperRef,
      this.topLevelAwaitKeyword,
      this.tlaCheck,
      this.namedImports.moved(),
      this.namedExports.moved(),
      this.exportStarImportRecords.moved(),
      this.dynamicImportAliases.moved(),
      this.topLevelSymbolsToParts.moved(),
      this.scopeUses,
      this.commonjsNamedExports.moved(),
      this.redirectImportRecordIndex,
      this.target,
      this.tsEnums.moved(),
      this.flags,
    );
  }

  static emptyIn(): BundledAst {
    "use inline";
    return new BundledAst(
      /* approximateNewlineCount */ 0,
      /* nestedScopeSlotCounts */ [0, 0, 0, 0, 0],
      ExportsKind.None,
      ModuleType.Unknown,
      new Vec<Pinned<ImportRecord>>(),
      /* hashbang */ NOTHING,
      /* directives */ [],
      /* exportDefaultAliasOfImport */ REF_NONE,
      /* parts */ new Vec<Pinned<Part>>(),
      /* urlForCss */ NOTHING,
      new Vec<Pinned<AstSymbol>>(),
      /* moduleScope */ Scope.default(),
      /* charFreq */ null,
      /* exportsRef */ REF_NONE,
      /* moduleRef */ REF_NONE,
      /* wrapperRef */ REF_NONE,
      /* topLevelAwaitKeyword */ RANGE_NONE,
      TlaCheck.default(),
      ArrayHashMap.default2<AstRef, Pinned<NamedImport>, AutoContext, typeof AutoContext>(AutoContext),
      /* namedExports */ StringArrayHashMap.default2(),
      /* exportStarImportRecords */ astAllocVec<u32>(),
      /* dynamicImportAliases */ ArrayHashMap.default2<u32, DynamicImportUse, AutoContext, typeof AutoContext>(AutoContext),
      /* topLevelSymbolsToParts */ ArrayHashMap.default2<AstRef, Pinned<Vec<u32>>, AutoContext, typeof AutoContext>(AutoContext),
      /* scopeUses */ ScopeUseList.default(),
      /* commonjsNamedExports */ StringArrayHashMap.default2(),
      /* redirectImportRecordIndex */ 0xffffffff,
      Target.Browser,
      /* tsEnums */ ArrayHashMap.default2<
        AstRef,
        Pinned<StringHashMap<InlinedEnumValueDecoded, Vec<InlinedEnumValueDecoded>, typeof OfBytes3>>,
        AutoContext,
        typeof AutoContext
      >(AutoContext),
      /* flags */ 0,
    );
  }

  asPrinterView(this: Pinned<BundledAst>): BundledAstView {
    "use inline";
    return new BundledAstView(
      this.approximateNewlineCount,
      (this.flags & FLAGS_HAS_LAZY_EXPORT) !== 0,
      /* hasTopLevelAwait */ !this.topLevelAwaitKeyword.isEmpty(),
      this.exportsKind,
      this.namedExports,
      this.exportStarImportRecords.all(),
    );
  }

  static init(ast: Pinned<Ast>): BundledAst {
    let flags: Flags = 0;
    if (ast.usesExportsRef) flags |= FLAGS_USES_EXPORTS_REF;
    else flags &= ~FLAGS_USES_EXPORTS_REF & 0xffff;
    if (ast.usesModuleRef) flags |= FLAGS_USES_MODULE_REF;
    else flags &= ~FLAGS_USES_MODULE_REF & 0xffff;
    // flags.set(Flags::USES_REQUIRE_REF, ast.uses_require_ref);
    if (ast.exportKeyword.len > 0) flags |= FLAGS_USES_EXPORT_KEYWORD;
    else flags &= ~FLAGS_USES_EXPORT_KEYWORD & 0xffff;
    if (ast.forceCjsToEsm) flags |= FLAGS_FORCE_CJS_TO_ESM;
    else flags &= ~FLAGS_FORCE_CJS_TO_ESM & 0xffff;
    if (ast.commonjsLiftedToEsm) flags |= FLAGS_COMMONJS_LIFTED_TO_ESM;
    else flags &= ~FLAGS_COMMONJS_LIFTED_TO_ESM & 0xffff;
    if (ast.hasLazyExport) flags |= FLAGS_HAS_LAZY_EXPORT;
    else flags &= ~FLAGS_HAS_LAZY_EXPORT & 0xffff;
    if (ast.commonjsModuleExportsAssignedDeoptimized) flags |= FLAGS_COMMONJS_MODULE_EXPORTS_ASSIGNED_DEOPTIMIZED;
    else flags &= ~FLAGS_COMMONJS_MODULE_EXPORTS_ASSIGNED_DEOPTIMIZED & 0xffff;
    // `ParseTask.run` sets it from the resolver result, like `target`.
    // This list may be mutated later, so we should store the capacity
    // These are used when bundling. They are filled in during the parser pass
    // since we already have to traverse the AST then anyway and the parser pass
    // is conveniently fully parallelized.
    // arena: ast.arena,
    // const_values: ast.const_values,
    return new BundledAst(
      ast.approximateNewlineCount >>> 0,
      ast.nestedScopeSlotCounts,
      ast.exportsKind,
      ModuleType.Unknown,
      ast.importRecords.moved(),
      ast.hashbang,
      ast.directives,
      ast.exportDefaultAliasOfImport,
      ast.parts.moved(),
      /* urlForCss */ NOTHING,
      ast.symbols.moved(),
      ast.moduleScope.moved(),
      ast.charFreq,
      ast.exportsRef,
      ast.moduleRef,
      ast.wrapperRef,
      ast.topLevelAwaitKeyword,
      TlaCheck.default(),
      ast.namedImports.moved(),
      ast.namedExports.moved(),
      ast.exportStarImportRecords.moved(),
      ast.dynamicImportAliases.moved(),
      ast.topLevelSymbolsToParts.moved(),
      ast.scopeUses,
      ast.commonjsNamedExports.moved(),
      ast.redirectImportRecordIndex ?? 0xffffffff,
      ast.target,
      ast.tsEnums.moved(),
      flags,
    );
  }

  /** TODO: Move this from being done on all parse tasks into the start of the linker. This currently allocates base64 encoding for every small file loaded thing. */
  addUrlForCss(
    this: Pinned<BundledAst>,
    source: Pinned<Source>,
    mimeType_: Bytes | null,
    uniqueKey: Bytes | null,
    forceInline: boolean,
    canWait: boolean,
  ): void {
    let mimeTypeOwned: MimeType;
    // `byExtension` returns an owned MimeType whose `.value` is a Cow; bind it
    // so the borrow in the else-arm outlives the `mimeType` slice.
    let mimeType: Bytes;
    if (mimeType_ !== null) {
      mimeType = mimeType_;
    } else {
      mimeTypeOwned = byExtension(trimLeadingChar(extension(source.path.text), ch(".")));
      mimeType = cowDeref_U8s(mimeTypeOwned.value);
    }
    const contents = cowDeref_U8s(source.contents);
    // TODO: make this configurable
    const shouldCopy = !forceInline && contents.length >= COPY_THRESHOLD && uniqueKey !== null;
    if (shouldCopy) return;
    // Encode as base64
    const head = concat(letters("data:"), mimeType, letters(";base64,")).bytes();
    this.urlForCss = canWait && !forceInline ? head : completeUrlForCss(head, contents);
  }
}

/** `head` is what `addUrlForCss` has left if it could wait until a stylesheet is found to need it. What is complete stays. */
export function completeUrlForCss(head: Bytes, contents: Bytes): Bytes {
  if (head[head.length - 1] !== ch(",")) return head;
  const encoded = allocSliceFillCopy_U8(head.length + encodeLen(contents), 0);
  encoded.set(head);
  return encoded.subarray(0, head.length + encode(encoded.subarray(head.length), contents));
}

export function internalBitFlagsDefault(): u16 {
  return 0;
}

/**
 * Simultaneous `&mut` view of every column. Returned by
 * [`split_mut`]($trait::split_mut); columns are physically
 * disjoint (SoA layout — each occupies a distinct
 * `[COLUMN_OFFSET_PER_CAP[i]*cap ..)` byte range in the single
 * backing allocation), so holding all of them mutably at once is
 * sound. This is the safe replacement for the `items_raw` +
 * per-site `unsafe { &mut * }` pattern.
 */
class BundledAstColumnsMut implements Value {
  constructor(
    public exportsKind: Lasting<ExportsKind[]>,
    readonly moduleType: Lasting<ModuleType[]>,
    readonly importRecords: Lasting<Pinned<Vec<Pinned<ImportRecord>>>[]>,
    readonly parts: Lasting<Pinned<Vec<Pinned<Part>>>[]>,
    readonly urlForCss: Lasting<Bytes[]>,
    readonly moduleScope: Lasting<Pinned<Scope>[]>,
    readonly exportsRef: Lasting<AstRef[]>,
    readonly moduleRef: Lasting<AstRef[]>,
    readonly wrapperRef: Lasting<AstRef[]>,
    readonly topLevelAwaitKeyword: Lasting<Range[]>,
    readonly tlaCheck: Lasting<TlaCheck[]>,
    readonly namedImports: Lasting<Pinned<ArrayHashMap<AstRef, Pinned<NamedImport>>>[]>,
    readonly namedExports: Lasting<Pinned<StringArrayHashMap<NamedExport>>[]>,
    readonly exportStarImportRecords: Lasting<Pinned<Vec<u32>>[]>,
    readonly dynamicImportAliases: Lasting<Pinned<ArrayHashMap<u32, DynamicImportUse>>[]>,
    readonly topLevelSymbolsToParts: Lasting<Pinned<ArrayHashMap<AstRef, Pinned<Vec<u32>>>>[]>,
    readonly redirectImportRecordIndex: Lasting<u32[]>,
    readonly target: Lasting<Target[]>,
    readonly flags: Lasting<Flags[]>,
  ) {}
}

/**
 * Raw `*mut [T]` view of every column. Returned by
 * [`split_raw`]($trait::split_raw). Unlike `split_mut`, the
 * pointers are derived directly from the SoA buffer's raw `bytes`
 * base (root/SharedRW provenance) with **no `&mut` intermediate**,
 * so they remain valid under Stacked Borrows even when interleaved
 * with other column accessors on the same list — the use case
 * `split_mut` cannot serve. Dereferencing is the caller's
 * responsibility (per-site `unsafe`); columns are physically
 * disjoint by `COLUMN_OFFSET_PER_CAP`, so distinct-column derefs
 * never alias. Invalidated by any reallocation of the list.
 */
class BundledAstColumnsRaw implements Value {
  constructor(
    public parts: Lasting<Pinned<Vec<Pinned<Part>>>[]> | null,
    readonly namedImports: Lasting<Pinned<ArrayHashMap<AstRef, Pinned<NamedImport>>>[]> | null,
    readonly flags: Lasting<Flags[]> | null,
  ) {}
}

export function multiArrayListSplitMut(self: Pinned<MultiArrayListBundledAst>): BundledAstColumnsMut {
  const len = self.len;
  return new BundledAstColumnsMut(
    subarray(self.exportsKind.room, 0, len),
    subarray(self.moduleType.room, 0, len),
    subarray(self.importRecords.room, 0, len),
    subarray(self.parts.room, 0, len),
    subarray(self.urlForCss.room, 0, len),
    subarray(self.moduleScope.room, 0, len),
    subarray(self.exportsRef.room, 0, len),
    subarray(self.moduleRef.room, 0, len),
    subarray(self.wrapperRef.room, 0, len),
    subarray(self.topLevelAwaitKeyword.room, 0, len),
    subarray(self.tlaCheck.room, 0, len),
    subarray(self.namedImports.room, 0, len),
    subarray(self.namedExports.room, 0, len),
    subarray(self.exportStarImportRecords.room, 0, len),
    subarray(self.dynamicImportAliases.room, 0, len),
    subarray(self.topLevelSymbolsToParts.room, 0, len),
    subarray(self.redirectImportRecordIndex.room, 0, len),
    subarray(self.target.room, 0, len),
    subarray(self.flags.room, 0, len),
  );
}

export function multiArrayListSplitRaw(self: Pinned<MultiArrayListBundledAst>): Pinned<BundledAstColumnsRaw> {
  "use inline";
  const len = self.len;
  return new BundledAstColumnsRaw(
    subarray(self.parts.room, 0, len),
    subarray(self.namedImports.room, 0, len),
    subarray(self.flags.room, 0, len),
  );
}

export function multiArrayListItemsApproximateNewlineCount(self: Pinned<MultiArrayListBundledAst>): Lasting<u32[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.approximateNewlineCount.all();
}

export function multiArrayListItemsCharFreq(self: Pinned<MultiArrayListBundledAst>): Lasting<(Lasting<i32[]> | null)[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.charFreq.all();
}

export function multiArrayListItemsDirectives(self: Pinned<MultiArrayListBundledAst>): Lasting<Lasting<Stmt[]>[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.directives.all();
}

export function multiArrayListItemsDynamicImportAliases(
  self: Pinned<MultiArrayListBundledAst>,
): Lasting<Pinned<ArrayHashMap<u32, DynamicImportUse>>[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.dynamicImportAliases.all();
}

export function multiArrayListItemsExportDefaultAliasOfImport(self: Pinned<MultiArrayListBundledAst>): Lasting<AstRef[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.exportDefaultAliasOfImport.all();
}

export function multiArrayListItemsExportStarImportRecords(self: Pinned<MultiArrayListBundledAst>): Lasting<Pinned<Vec<u32>>[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.exportStarImportRecords.all();
}

export function multiArrayListItemsExportsKind(self: Pinned<MultiArrayListBundledAst>): Lasting<ExportsKind[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.exportsKind.all();
}

export function multiArrayListItemsExportsRef(self: Pinned<MultiArrayListBundledAst>): Lasting<AstRef[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.exportsRef.all();
}

export function multiArrayListItemsFlags(self: Pinned<MultiArrayListBundledAst>): Lasting<Flags[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.flags.all();
}

export function multiArrayListItemsHashbang(self: Pinned<MultiArrayListBundledAst>): Lasting<Bytes[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.hashbang.all();
}

export function multiArrayListItemsImportRecords(self: Pinned<MultiArrayListBundledAst>): Lasting<Pinned<Vec<Pinned<ImportRecord>>>[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.importRecords.all();
}

export function multiArrayListItemsModuleRef(self: Pinned<MultiArrayListBundledAst>): Lasting<AstRef[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.moduleRef.all();
}

export function multiArrayListItemsModuleScope(self: Pinned<MultiArrayListBundledAst>): Lasting<Pinned<Scope>[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.moduleScope.all();
}

export function multiArrayListItemsModuleType(self: Pinned<MultiArrayListBundledAst>): Lasting<ModuleType[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.moduleType.all();
}

export function multiArrayListItemsNamedExports(
  self: Pinned<MultiArrayListBundledAst>,
): Lasting<Pinned<StringArrayHashMap<NamedExport>>[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.namedExports.all();
}

export function multiArrayListItemsNamedImports(
  self: Pinned<MultiArrayListBundledAst>,
): Lasting<Pinned<ArrayHashMap<AstRef, Pinned<NamedImport>>>[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.namedImports.all();
}

export function multiArrayListItemsNestedScopeSlotCounts(self: Pinned<MultiArrayListBundledAst>): Lasting<Lasting<u32[]>[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.nestedScopeSlotCounts.all();
}

export function multiArrayListItemsParts(self: Pinned<MultiArrayListBundledAst>): Lasting<Pinned<Vec<Pinned<Part>>>[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.parts.all();
}

export function multiArrayListItemsRedirectImportRecordIndex(self: Pinned<MultiArrayListBundledAst>): Lasting<u32[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.redirectImportRecordIndex.all();
}

export function multiArrayListItemsScopeUses(self: Pinned<MultiArrayListBundledAst>): Lasting<ScopeUseList[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.scopeUses.all();
}

export function multiArrayListItemsSymbols(self: Pinned<MultiArrayListBundledAst>): Lasting<Pinned<Vec<Pinned<AstSymbol>>>[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.symbols.all();
}

export function multiArrayListItemsTarget(self: Pinned<MultiArrayListBundledAst>): Lasting<Target[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.target.all();
}

export function multiArrayListItemsTopLevelAwaitKeyword(self: Pinned<MultiArrayListBundledAst>): Lasting<Range[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.topLevelAwaitKeyword.all();
}

export function multiArrayListItemsTopLevelSymbolsToParts(
  self: Pinned<MultiArrayListBundledAst>,
): Lasting<Pinned<ArrayHashMap<AstRef, Pinned<Vec<u32>>>>[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.topLevelSymbolsToParts.all();
}

export function multiArrayListItemsTsEnums(
  self: Pinned<MultiArrayListBundledAst>,
): Lasting<Pinned<ArrayHashMap<AstRef, Pinned<StringHashMap<InlinedEnumValueDecoded, Vec<InlinedEnumValueDecoded>, typeof OfBytes3>>>>[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.tsEnums.all();
}

export function multiArrayListItemsUrlForCss(self: Pinned<MultiArrayListBundledAst>): Lasting<Bytes[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.urlForCss.all();
}

export function multiArrayListItemsWrapperRef(self: Pinned<MultiArrayListBundledAst>): Lasting<AstRef[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.wrapperRef.all();
}

export function multiArrayListItemsExportsKindMut(self: Pinned<MultiArrayListBundledAst>): Lasting<ExportsKind[]> {
  return self.exportsKind.all();
}

export function multiArrayListItemsFlagsMut(self: Pinned<MultiArrayListBundledAst>): Lasting<Flags[]> {
  return self.flags.all();
}

export function multiArrayListItemsImportRecordsMut(self: Pinned<MultiArrayListBundledAst>): Lasting<Pinned<Vec<Pinned<ImportRecord>>>[]> {
  return self.importRecords.all();
}

export function multiArrayListItemsModuleScopeMut(self: Pinned<MultiArrayListBundledAst>): Lasting<Pinned<Scope>[]> {
  return self.moduleScope.all();
}

export function multiArrayListItemsPartsMut(self: Pinned<MultiArrayListBundledAst>): Lasting<Pinned<Vec<Pinned<Part>>>[]> {
  return self.parts.all();
}

const COPY_THRESHOLD: usize = 128 * 0x400;

/** See `Ast.commonjsLiftedToEsm`. */
export const FLAGS_COMMONJS_LIFTED_TO_ESM: Flags = 1 << 9;

export const FLAGS_COMMONJS_MODULE_EXPORTS_ASSIGNED_DEOPTIMIZED: Flags = 1 << 6;

export const FLAGS_FORCE_CJS_TO_ESM: Flags = 1 << 4;

export const FLAGS_HAS_LAZY_EXPORT: Flags = 1 << 5;

export const FLAGS_USES_EXPORTS_REF: Flags = 1 << 0;

export const FLAGS_USES_EXPORT_KEYWORD: Flags = 1 << 2;

export const FLAGS_USES_MODULE_REF: Flags = 1 << 1;

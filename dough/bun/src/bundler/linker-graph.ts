"use on demand";
"use among threads";
import { Buf } from "../../rust/buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { Ref, unreachable } from "../../rust/core.ts";
import { aim, aimed } from "../../rust/pointers.ts";
import { Vec, mappedList, pinned, reversePart, roomy } from "../../rust/vec.ts";
import { subarray, u64 } from "dough";
import type { CommonJSNamedExport, DynamicImportUse, ScopeUseList } from "../ast/ast-result.ts";
import { INDEX_INVALID, INDEX_RUNTIME, type Index, indexDefault, indexInit, indexIsValid, u32IntoIndexInt } from "../ast/base.ts";
import { FLAGS_CROSS_CHUNK_REQUIRE, type ImportRecord } from "../ast/import-record.ts";
import {
  type AstRef,
  ImportKind,
  REF_NONE,
  type Range,
  RefTag,
  type Source,
  locDefault,
  newRef,
  refEq,
  refEql,
  refHash,
  refIsEmpty,
} from "../ast/index.ts";
import {
  DeclaredSymbol,
  Dependency,
  type ExportsKind,
  ImportItemStatus,
  type InlinedEnumValueDecoded,
  type NamedExport,
  type NamedImport,
  type Part,
  type TlaCheck,
} from "../ast/nodes.ts";
import type { Scope } from "../ast/scope.ts";
import {
  type List,
  multiArrayListItemsReferenceSourceIndex,
  multiArrayListItemsSourceIndex as serverComponentBoundaryMultiArrayListItemsSourceIndex,
  multiArrayListItemsUseDirective,
} from "../ast/server-component-boundary.ts";
import type { Stmt } from "../ast/stmt.ts";
import {
  AstSymbol,
  AstSymbolMap,
  INVALID_CHUNK_INDEX,
  INVALID_NESTED_SCOPE_SLOT,
  type Kind as AstSymbolKind,
  useMerge,
  useUnscoped,
} from "../ast/symbol.ts";
import type { Target } from "../ast/target.ts";
import { UseDirective } from "../ast/use-directive.ts";
import { astAllocVec, transferArena } from "../bun-alloc/index.ts";
import { TODO_PANIC, handleOom2 } from "../bun-core/global.ts";
import { ImportTracker, WrapKind } from "./bundle-v2.ts";
import {
  FLAGS_USES_EXPORTS_REF,
  FLAGS_USES_MODULE_REF,
  type Flags as BundlerBundledAstFlags,
  multiArrayListItemsImportRecords,
  multiArrayListItemsImportRecordsMut,
  multiArrayListItemsModuleScopeMut,
  multiArrayListItemsNamedExports,
  multiArrayListItemsPartsMut,
  multiArrayListItemsSymbols,
  multiArrayListItemsTopLevelSymbolsToParts,
  multiArrayListItemsTsEnums,
  multiArrayListSplitMut as bundledAstMultiArrayListSplitMut,
} from "./bundled-ast.ts";
import { OutputKind } from "./index.ts";
import type { IndexStringMap } from "./index-string-map.ts";
import type { OutputFile } from "./output-file.ts";
import {
  ArrayHashMap,
  AutoContext,
  StringArrayHashMap,
  type StringHashMap,
  autoContextEql_AstRef,
  autoContextEql_U8s,
  autoContextHash_AstRef,
  autoContextHash_U8s,
  mapEntryOrInsertWith,
} from "../collections/array-hash-map.ts";
import {
  type AutoBitSet,
  DynamicBitSet,
  autoBitSetInitEmpty,
  autoBitSetIsSet,
  autoBitSetSet,
  copyAutoBitSet,
} from "../collections/bit-set.ts";
import {
  MultiArrayList,
  MultiArrayListBundledAst,
  MultiArrayListEntryPointEntryPoint,
  MultiArrayListJSMeta,
  MultiArrayListLinkerGraphFile,
} from "../collections/index.ts";
import { vecSlice, vecSliceMut } from "../collections/vec-ext.ts";
import type { OfBytes3 } from "../common/manuals.ts";
import { allocSliceFillCopy } from "../model/alloc/mimalloc-arena.ts";
import type { ModuleType } from "../options-types/bundle-enums.ts";
import type { LineOffsetTable } from "../sourcemap/line-offset-table.ts";

class EntryPoint implements Value {
  constructor(
    readonly outputPath: Bytes,
    readonly sourceIndex: u32,
  ) {}
}

export const enum Kind {
  None,
  UserSpecified,
  DynamicImport,
}

export function kindIsEntryPoint(self: Kind): boolean {
  return self !== Kind.None;
}

export function kindOutputKind(self: Kind): OutputKind {
  "use inline";
  if (self === Kind.UserSpecified) return OutputKind.EntryPoint;
  return OutputKind.Chunk;
}

export class ImportData implements Value {
  constructor(
    readonly reExports: Pinned<Vec<Dependency>>,
    readonly data: ImportTracker,
  ) {}
}

export class ExportData implements Value {
  constructor(
    readonly potentiallyAmbiguousExportStarRefs: Inline<Pinned<Vec<ImportData>>>,
    public data: ImportTracker,
  ) {}

  moved(): ExportData {
    return new ExportData(this.potentiallyAmbiguousExportStarRefs.moved(), this.data);
  }

  become(this: Pinned<ExportData>, other: ExportData): void {
    this.potentiallyAmbiguousExportStarRefs.become(other.potentiallyAmbiguousExportStarRefs);
    this.data = other.data;
  }

  static default(): Pinned<ExportData> {
    return ExportData.default2();
  }

  static default2(): ExportData {
    "use inline";
    return new ExportData(astAllocVec<ImportData>(), ImportTracker.default());
  }
}

function dynamicImportReferencedAliasesDefault(): DynamicImportReferencedAliases {
  return { kind: DynamicImportReferencedAliasesKind.None };
}

/**
 * Union, per file, of the export names its importers can observe: named
 * static imports, tracked `import()` / `require()` reads. `null` until an
 * importer is seen; `All` once any importer can see the whole namespace
 * (sticky). Keys borrow parser-arena strings; nothing is copied.
 */
export const enum DynamicImportReferencedAliasesKind {
  None,
  Partial,
  All,
}
export type DynamicImportReferencedAliases =
  | { readonly kind: DynamicImportReferencedAliasesKind.None }
  | { readonly kind: DynamicImportReferencedAliasesKind.Partial; readonly value: Pinned<ArrayHashMap<Bytes, true>> }
  | { readonly kind: DynamicImportReferencedAliasesKind.All };

/**
 * Simultaneous `&mut` view of every column. Returned by
 * [`split_mut`]($trait::split_mut); columns are physically
 * disjoint (SoA layout — each occupies a distinct
 * `[COLUMN_OFFSET_PER_CAP[i]*cap ..)` byte range in the single
 * backing allocation), so holding all of them mutably at once is
 * sound. This is the safe replacement for the `items_raw` +
 * per-site `unsafe { &mut * }` pattern.
 */
class JSMetaColumnsMut implements Value {
  constructor(
    public probablyTypescriptType: Lasting<Pinned<ArrayHashMap<AstRef, true>>[]>,
    readonly importsToBind: Lasting<Pinned<ArrayHashMap<AstRef, ImportData>>[]>,
    readonly resolvedExports: Lasting<Pinned<StringArrayHashMap<Pinned<ExportData>>>[]>,
    readonly resolvedExportStar: Lasting<Pinned<ExportData>[]>,
    readonly sortedAndFilteredExportAliases: Lasting<Pinned<Vec<Bytes>>[]>,
    readonly topLevelSymbolToPartsOverlay: Lasting<Pinned<ArrayHashMap<AstRef, Pinned<Vec<u32>>>>[]>,
    readonly cjsExportCopies: Lasting<Pinned<Vec<AstRef>>[]>,
    readonly wrapperPartIndex: Lasting<Index[]>,
    readonly dynamicImportReferencedAliases: Lasting<DynamicImportReferencedAliases[]>,
    readonly liftedSetterParam: Lasting<AstRef[]>,
    readonly flags: Lasting<Pinned<Flags>[]>,
  ) {}
}

export function dynamicImportReferencedAliasesMergeAll(self: DynamicImportReferencedAliases): DynamicImportReferencedAliases {
  "use inline";
  self = { kind: DynamicImportReferencedAliasesKind.All } as DynamicImportReferencedAliases;
  return self;
}

export function dynamicImportReferencedAliasesInsert(self: DynamicImportReferencedAliases, alias: Bytes): DynamicImportReferencedAliases {
  const x = self;
  switch (x.kind) {
    case DynamicImportReferencedAliasesKind.All:
      return self;
    case DynamicImportReferencedAliasesKind.None: {
      const set = pinned(ArrayHashMap.default2<Bytes, true, AutoContext, typeof AutoContext>(AutoContext));
      set.putTrue(alias, true, autoContextHash_U8s, autoContextEql_U8s);
      handleOom2(true);
      self = { kind: DynamicImportReferencedAliasesKind.Partial, value: set } as DynamicImportReferencedAliases;
      return self;
    }
    case DynamicImportReferencedAliasesKind.Partial: {
      const set = x.value;
      set.putTrue(alias, true, autoContextHash_U8s, autoContextEql_U8s);
      handleOom2(true);
      return self;
    }
  }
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
class FileColumnsRaw implements Value {
  constructor(public entryPointChunkIndex: Lasting<u32[]> | null) {}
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
class JSMetaColumnsRaw implements Value {
  constructor(
    public sortedAndFilteredExportAliases: Lasting<Pinned<Vec<Bytes>>[]> | null,
    readonly flags: Lasting<Pinned<Flags>[]> | null,
  ) {}
}

export function dynamicImportReferencedAliasesMergePartial(self: Ref<DynamicImportReferencedAliases>, aliases: Lasting<Bytes[]>): void {
  if (aliases.length === 0 && self.value.kind === DynamicImportReferencedAliasesKind.None) {
    self.value = {
      kind: DynamicImportReferencedAliasesKind.Partial,
      value: ArrayHashMap.default2<Bytes, true, AutoContext, typeof AutoContext>(AutoContext),
    } as DynamicImportReferencedAliases;
  }
  for (const a of aliases) self.value = dynamicImportReferencedAliasesInsert(self.value, a);
}

export class Flags implements Value {
  constructor(
    public isAsyncOrHasAsyncDependency: boolean,
    public needsExportsVariable: boolean,
    public forceIncludeExportsForEntryPoint: boolean,
    public needsExportSymbolFromRuntime: boolean,
    public didWrapDependencies: boolean,
    public needsSyntheticDefaultExport: boolean,
    public wrap: WrapKind,
  ) {}

  copy(): Flags {
    return new Flags(
      this.isAsyncOrHasAsyncDependency,
      this.needsExportsVariable,
      this.forceIncludeExportsForEntryPoint,
      this.needsExportSymbolFromRuntime,
      this.didWrapDependencies,
      this.needsSyntheticDefaultExport,
      this.wrap,
    );
  }

  become(this: Pinned<Flags>, other: Flags): void {
    this.isAsyncOrHasAsyncDependency = other.isAsyncOrHasAsyncDependency;
    this.needsExportsVariable = other.needsExportsVariable;
    this.forceIncludeExportsForEntryPoint = other.forceIncludeExportsForEntryPoint;
    this.needsExportSymbolFromRuntime = other.needsExportSymbolFromRuntime;
    this.didWrapDependencies = other.didWrapDependencies;
    this.needsSyntheticDefaultExport = other.needsSyntheticDefaultExport;
    this.wrap = other.wrap;
  }

  static default(): Flags {
    "use inline";
    return new Flags(
      /* isAsyncOrHasAsyncDependency */ false,
      /* needsExportsVariable */ false,
      /* forceIncludeExportsForEntryPoint */ false,
      /* needsExportSymbolFromRuntime */ false,
      /* didWrapDependencies */ false,
      /* needsSyntheticDefaultExport */ false,
      WrapKind.None,
    );
  }
}

class JSMeta implements Value {
  constructor(
    readonly probablyTypescriptType: Inline<Pinned<ArrayHashMap<AstRef, true>>>,
    readonly importsToBind: Inline<Pinned<ArrayHashMap<AstRef, ImportData>>>,
    readonly resolvedExports: Inline<Pinned<StringArrayHashMap<Pinned<ExportData>>>>,
    readonly resolvedExportStar: Inline<Pinned<ExportData>>,
    readonly sortedAndFilteredExportAliases: Inline<Pinned<Vec<Bytes>>>,
    readonly topLevelSymbolToPartsOverlay: Inline<Pinned<ArrayHashMap<AstRef, Pinned<Vec<u32>>>>>,
    readonly cjsExportCopies: Inline<Pinned<Vec<AstRef>>>,
    readonly wrapperPartIndex: Index,
    readonly dynamicImportReferencedAliases: DynamicImportReferencedAliases,
    /**
     * The parameter of the setters on a lifted CommonJS module's namespace
     * object (`set: (value) => $foo = value`). `Ref.NONE` for other files.
     */
    readonly liftedSetterParam: AstRef,
    readonly flags: Inline<Pinned<Flags>>,
  ) {}

  static default(): JSMeta {
    "use inline";
    return new JSMeta(
      /* probablyTypescriptType */ ArrayHashMap.default2<AstRef, true, AutoContext, typeof AutoContext>(AutoContext),
      /* importsToBind */ ArrayHashMap.default2<AstRef, ImportData, AutoContext, typeof AutoContext>(AutoContext),
      /* resolvedExports */ StringArrayHashMap.default2(),
      /* resolvedExportStar */ ExportData.default2(),
      /* sortedAndFilteredExportAliases */ astAllocVec<Bytes>(),
      /* topLevelSymbolToPartsOverlay */ ArrayHashMap.default2<AstRef, Pinned<Vec<u32>>, AutoContext, typeof AutoContext>(AutoContext),
      /* cjsExportCopies */ astAllocVec<AstRef>(),
      /* wrapperPartIndex */ indexDefault(),
      dynamicImportReferencedAliasesDefault(),
      /* liftedSetterParam */ REF_NONE,
      Flags.default(),
    );
  }
}

export function multiArrayListSplitMut(self: Pinned<MultiArrayListJSMeta>): JSMetaColumnsMut {
  const len = self.len;
  return new JSMetaColumnsMut(
    subarray(self.probablyTypescriptType.room, 0, len),
    subarray(self.importsToBind.room, 0, len),
    subarray(self.resolvedExports.room, 0, len),
    subarray(self.resolvedExportStar.room, 0, len),
    subarray(self.sortedAndFilteredExportAliases.room, 0, len),
    subarray(self.topLevelSymbolToPartsOverlay.room, 0, len),
    subarray(self.cjsExportCopies.room, 0, len),
    subarray(self.wrapperPartIndex.room, 0, len),
    subarray(self.dynamicImportReferencedAliases.room, 0, len),
    subarray(self.liftedSetterParam.room, 0, len),
    subarray(self.flags.room, 0, len),
  );
}

export function multiArrayListFileColumnsSplitRaw(self: Pinned<MultiArrayListLinkerGraphFile>): Pinned<FileColumnsRaw> {
  "use inline";
  const len = self.len;
  return new FileColumnsRaw(subarray(self.entryPointChunkIndex.room, 0, len));
}

export function multiArrayListJSMetaColumnsSplitRaw(self: Pinned<MultiArrayListJSMeta>): Pinned<JSMetaColumnsRaw> {
  "use inline";
  const len = self.len;
  return new JSMetaColumnsRaw(subarray(self.sortedAndFilteredExportAliases.room, 0, len), subarray(self.flags.room, 0, len));
}

export class LinkerGraph implements Value {
  constructor(
    readonly files: Inline<Pinned<MultiArrayListLinkerGraphFile>>,
    readonly filesLive: Inline<Pinned<DynamicBitSet>>,
    /**
     * Per-part liveness — `parts_live[source_index].is_set(part_index)`.
     * One bitset per source file, sized to that file's `parts.len()`.
     * Populated by `treeShakingAndCodeSplitting` (regular link) or by
     * the DevServer chunk path (which marks every JS-file part live);
     * read-only thereafter. Replaces the former `Part.isLive: bool` so the
     * tree-shaking visited-check doesn't pull a full 272-byte `Part` into
     * cache for a 1-bit answer.
     */
    readonly partsLive: Inline<Pinned<Vec<AutoBitSet>>>,
    readonly entryPoints: Inline<Pinned<MultiArrayListEntryPointEntryPoint>>,
    readonly symbols: Inline<Pinned<AstSymbolMap>>,
    public codeSplitting: boolean,
    readonly ast: Inline<Pinned<MultiArrayListBundledAst>>,
    readonly meta: Inline<Pinned<MultiArrayListJSMeta>>,
    /**
     * We should avoid traversing all files in the bundle, because the linker
     * should be able to run a linking operation on a large bundle where only
     * a few files are needed (e.g. an incremental compilation scenario). This
     * holds all files that could possibly be reached through the entry points.
     * If you need to iterate over all files in the linking operation, iterate
     * over this array. This array is also sorted in a deterministic ordering
     * to help ensure deterministic builds (source indices are random).
     */
    readonly reachableFiles: Inline<Pinned<Vec<Index>>>,
    /** Index from `.parseGraph.inputFiles` to index in `.files` */
    readonly stableSourceIndices: Inline<Pinned<Vec<u32>>>,
    readonly isScbBitset: Inline<Pinned<DynamicBitSet>>,
    /**
     * This is for cross-module inlining of detected inlinable constants
     * This is for cross-module inlining of TypeScript enum constants
     */
    readonly tsEnums: Inline<
      Pinned<ArrayHashMap<AstRef, Pinned<StringHashMap<InlinedEnumValueDecoded, Vec<InlinedEnumValueDecoded>, typeof OfBytes3>>>>
    >,
    readonly importMemberBindings: Inline<Pinned<ArrayHashMap<AstRef, Pinned<StringHashMap<AstRef, Vec<AstRef>, typeof OfBytes3>>>>>,
    /** The files to copy to the output directory, which `AdditionalFile.OutputFile` refers to. */
    readonly additionalOutputFiles: Inline<Pinned<Vec<Pinned<OutputFile>>>>,
    /** Source index of the HTML file that each of `Graph.htmlImports` stands for. */
    readonly htmlSourceIndices: Inline<Pinned<Vec<u32>>>,
  ) {}

  moved(): LinkerGraph {
    return new LinkerGraph(
      this.files.moved(),
      this.filesLive.moved(),
      this.partsLive.moved(),
      this.entryPoints.moved(),
      this.symbols.moved(),
      this.codeSplitting,
      this.ast.moved(),
      this.meta.moved(),
      this.reachableFiles.moved(),
      this.stableSourceIndices.moved(),
      this.isScbBitset.moved(),
      this.tsEnums.moved(),
      this.importMemberBindings.moved(),
      this.additionalOutputFiles.moved(),
      this.htmlSourceIndices.moved(),
    );
  }

  static new(): LinkerGraph {
    return new LinkerGraph(
      /* files */ new MultiArrayListLinkerGraphFile(
        /* entryBits */ new Vec<AutoBitSet>(),
        new Vec<Kind>(),
        /* entryPointChunkIndex */ new Vec<u32>(),
        new Vec<Pinned<MultiArrayList<LineOffsetTable>>>(),
        /* quotedSourceContents */ new Vec<Pinned<Buf> | null>(),
        /* len */ 0,
      ),
      /* filesLive */ DynamicBitSet.default(),
      /* partsLive */ new Vec<AutoBitSet>(),
      /* entryPoints */ new MultiArrayListEntryPointEntryPoint(new Vec<Bytes>(), new Vec<u32>(), 0),
      /* symbols */ AstSymbolMap.default(),
      /* codeSplitting */ false,
      new MultiArrayListBundledAst(
        /* approximateNewlineCount */ new Vec<u32>(),
        /* nestedScopeSlotCounts */ new Vec<Lasting<u32[]>>(),
        new Vec<ExportsKind>(),
        new Vec<ModuleType>(),
        new Vec<Pinned<Vec<Pinned<ImportRecord>>>>(),
        /* hashbang */ new Vec<Bytes>(),
        /* directives */ new Vec<Lasting<Stmt[]>>(),
        /* exportDefaultAliasOfImport */ new Vec<u64>(),
        /* parts */ new Vec<Pinned<Vec<Pinned<Part>>>>(),
        /* urlForCss */ new Vec<Bytes>(),
        new Vec<Pinned<Vec<Pinned<AstSymbol>>>>(),
        /* moduleScope */ new Vec<Pinned<Scope>>(),
        /* charFreq */ new Vec<Lasting<i32[]> | null>(),
        /* exportsRef */ new Vec<u64>(),
        /* moduleRef */ new Vec<u64>(),
        /* wrapperRef */ new Vec<u64>(),
        /* topLevelAwaitKeyword */ new Vec<Range>(),
        new Vec<TlaCheck>(),
        new Vec<Pinned<ArrayHashMap<AstRef, Pinned<NamedImport>>>>(),
        new Vec<Pinned<StringArrayHashMap<NamedExport>>>(),
        /* exportStarImportRecords */ new Vec<Pinned<Vec<u32>>>(),
        /* dynamicImportAliases */ new Vec<Pinned<ArrayHashMap<u32, DynamicImportUse>>>(),
        /* topLevelSymbolsToParts */ new Vec<Pinned<ArrayHashMap<AstRef, Pinned<Vec<u32>>>>>(),
        /* scopeUses */ new Vec<ScopeUseList>(),
        new Vec<Pinned<StringArrayHashMap<Pinned<CommonJSNamedExport>>>>(),
        /* redirectImportRecordIndex */ new Vec<u32>(),
        new Vec<Target>(),
        /* tsEnums */ new Vec<
          Pinned<ArrayHashMap<AstRef, Pinned<StringHashMap<InlinedEnumValueDecoded, Vec<InlinedEnumValueDecoded>, typeof OfBytes3>>>>
        >(),
        /* flags */ new Vec<u16>(),
        /* len */ 0,
      ),
      new MultiArrayListJSMeta(
        /* probablyTypescriptType */ new Vec<Pinned<ArrayHashMap<AstRef, true>>>(),
        /* importsToBind */ new Vec<Pinned<ArrayHashMap<AstRef, ImportData>>>(),
        /* resolvedExports */ new Vec<Pinned<StringArrayHashMap<Pinned<ExportData>>>>(),
        /* resolvedExportStar */ new Vec<Pinned<ExportData>>(),
        /* sortedAndFilteredExportAliases */ new Vec<Pinned<Vec<Bytes>>>(),
        /* topLevelSymbolToPartsOverlay */ new Vec<Pinned<ArrayHashMap<AstRef, Pinned<Vec<u32>>>>>(),
        /* cjsExportCopies */ new Vec<Pinned<Vec<u64>>>(),
        /* wrapperPartIndex */ new Vec<u32>(),
        new Vec<DynamicImportReferencedAliases>(),
        /* liftedSetterParam */ new Vec<u64>(),
        new Vec<Pinned<Flags>>(),
        /* len */ 0,
      ),
      /* reachableFiles */ new Vec<u32>(),
      /* stableSourceIndices */ new Vec<u32>(),
      /* isScbBitset */ DynamicBitSet.default(),
      /* tsEnums */ ArrayHashMap.default2<
        AstRef,
        Pinned<StringHashMap<InlinedEnumValueDecoded, Vec<InlinedEnumValueDecoded>, typeof OfBytes3>>,
        AutoContext,
        typeof AutoContext
      >(AutoContext),
      /* importMemberBindings */ ArrayHashMap.default2<
        AstRef,
        Pinned<StringHashMap<AstRef, Vec<AstRef>, typeof OfBytes3>>,
        AutoContext,
        typeof AutoContext
      >(AutoContext),
      new Vec<Pinned<OutputFile>>(),
      /* htmlSourceIndices */ new Vec<u32>(),
    );
  }

  runtimeFunction(this: Pinned<LinkerGraph>, name: Bytes): AstRef {
    return runtimeFunction(multiArrayListItemsNamedExports(this.ast), name);
  }

  /**
   * Shared-ref view of a symbol that is known to exist (the `Ref` was
   * produced by the symbol table itself).
   */
  symbol(this: Pinned<LinkerGraph>, ref_: AstRef): Pinned<AstSymbol> {
    return this.symbols.getConst(ref_)!;
  }

  generateNewSymbol(this: Pinned<LinkerGraph>, sourceIndex: u32, kind: AstSymbolKind, originalName: Bytes): AstRef {
    "use inline";
    return generateNewSymbol(this.symbols, multiArrayListItemsModuleScopeMut(this.ast), sourceIndex, kind, originalName);
  }

  symbolUseColumns(this: Pinned<LinkerGraph>): SymbolUseColumns {
    const ast = pinned(bundledAstMultiArrayListSplitMut(this.ast));
    const meta = pinned(multiArrayListSplitMut(this.meta));
    return new SymbolUseColumns(
      ast.parts,
      ast.flags,
      ast.exportsRef,
      ast.moduleRef,
      ast.namedExports,
      ast.topLevelSymbolsToParts,
      meta.topLevelSymbolToPartsOverlay,
      meta.importsToBind,
    );
  }

  generateRuntimeSymbolImportAndUse(
    this: Pinned<LinkerGraph>,
    sourceIndex: u32,
    entryPointPartIndex: Index,
    name: Bytes,
    count: u32,
  ): void {
    this.symbolUseColumns().generateRuntimeSymbolImportAndUse(sourceIndex, entryPointPartIndex, name, count);
  }

  addPartToFile(this: Pinned<LinkerGraph>, id: u32, part: Pinned<Part>): u32 {
    "use inline";
    const ast = pinned(bundledAstMultiArrayListSplitMut(this.ast));
    return addPartToFile(ast.parts, multiArrayListItemsTopLevelSymbolToPartsOverlayMut(this.meta), ast.topLevelSymbolsToParts, id, part);
  }

  generateSymbolImportAndUse(
    this: Pinned<LinkerGraph>,
    sourceIndex: u32,
    partIndex: u32,
    ref_: AstRef,
    useCount: u32,
    sourceIndexToImportFrom: Index,
  ): void {
    "use inline";
    this.symbolUseColumns().generateSymbolImportAndUse(sourceIndex, partIndex, ref_, useCount, sourceIndexToImportFrom);
  }

  topLevelSymbolToParts(this: Pinned<LinkerGraph>, id: u32, ref_: AstRef): Lasting<u32[]> {
    "use inline";
    return topLevelSymbolToParts(
      multiArrayListItemsTopLevelSymbolToPartsOverlay(this.meta),
      multiArrayListItemsTopLevelSymbolsToParts(this.ast),
      id,
      ref_,
    );
  }

  load(
    this: Pinned<LinkerGraph>,
    entryPoints: Lasting<Index[]>,
    sources: Lasting<Pinned<Source>[]>,
    scb: Pinned<List>,
    dynamicImportEntryPoints: Lasting<u32[]>,
    entryPointOriginalNames: Pinned<IndexStringMap>,
  ): void {
    const more = Math.max(sources.length - this.files.len, 0);
    this.files.entryBits.reserve(more);
    this.files.entryPointKind.reserve(more);
    this.files.entryPointChunkIndex.reserve(more);
    this.files.lineOffsetTable.reserve(more);
    this.files.quotedSourceContents.reserve(more);
    for (const source2 of sources) {
      const row = pinned(File.default());
      this.files.entryBits.push(copyAutoBitSet(row.entryBits));
      this.files.entryPointKind.push(row.entryPointKind);
      this.files.entryPointChunkIndex.push(row.entryPointChunkIndex);
      this.files.lineOffsetTable.push(row.lineOffsetTable.moved());
      this.files.quotedSourceContents.push(row.quotedSourceContents);
      this.files.len++;
    }
    this.filesLive.become(DynamicBitSet.initEmpty(sources.length));
    const entryPointKinds = multiArrayListItemsEntryPointKindMut(this.files);
    // Setup entry points
    const more2 = Math.max(entryPoints.length + scb.list.len + dynamicImportEntryPoints.length - this.entryPoints.len, 0);
    this.entryPoints.outputPath.reserve(more2);
    this.entryPoints.sourceIndex.reserve(more2);
    for (const entryPoint of entryPoints) {
      const source = sources[entryPoint];
      // Two entry points can name one file, e.g. when an onResolve plugin
      // maps two names to it. The file gets one entry point and one output.
      if (entryPointKinds[source.index] !== Kind.None) continue;
      entryPointKinds[source.index] = Kind.UserSpecified;
      // Check if this entry point has an original name (from virtual entry resolution)
      const outputPath = entryPointOriginalNames.get(entryPoint) ?? source.path.text;
      const row = new EntryPoint(outputPath, source.index);
      this.entryPoints.outputPath.push(row.outputPath);
      this.entryPoints.sourceIndex.push(row.sourceIndex);
      this.entryPoints.len++;
    }
    for (const id of dynamicImportEntryPoints) {
      // this should never be a thing without code splitting
      // You could dynamic import a file that is already an entry point
      if (entryPointKinds[id] !== Kind.None) continue;
      const source = sources[id];
      entryPointKinds[id] = Kind.DynamicImport;
      const row = new EntryPoint(source.path.text, id);
      this.entryPoints.outputPath.push(row.outputPath);
      this.entryPoints.sourceIndex.push(row.sourceIndex);
      this.entryPoints.len++;
    }
    const importRecordsLen = multiArrayListItemsImportRecords(this.ast).length;
    const more3 = Math.max(importRecordsLen - this.meta.len, 0);
    this.meta.probablyTypescriptType.reserve(more3);
    this.meta.importsToBind.reserve(more3);
    this.meta.resolvedExports.reserve(more3);
    this.meta.resolvedExportStar.reserve(more3);
    this.meta.sortedAndFilteredExportAliases.reserve(more3);
    this.meta.topLevelSymbolToPartsOverlay.reserve(more3);
    this.meta.cjsExportCopies.reserve(more3);
    this.meta.wrapperPartIndex.reserve(more3);
    this.meta.dynamicImportReferencedAliases.reserve(more3);
    this.meta.liftedSetterParam.reserve(more3);
    this.meta.flags.reserve(more3);
    // Fill each slot with `Default`.
    const astLen = this.ast.len;
    for (let i = 0; i < astLen; i++) {
      const row = pinned(JSMeta.default());
      this.meta.probablyTypescriptType.push(row.probablyTypescriptType.moved());
      this.meta.importsToBind.push(row.importsToBind.moved());
      this.meta.resolvedExports.push(row.resolvedExports.moved());
      this.meta.resolvedExportStar.push(row.resolvedExportStar.moved());
      this.meta.sortedAndFilteredExportAliases.push(row.sortedAndFilteredExportAliases.moved());
      this.meta.topLevelSymbolToPartsOverlay.push(row.topLevelSymbolToPartsOverlay.moved());
      this.meta.cjsExportCopies.push(row.cjsExportCopies.moved());
      this.meta.wrapperPartIndex.push(row.wrapperPartIndex);
      this.meta.dynamicImportReferencedAliases.push(row.dynamicImportReferencedAliases);
      this.meta.liftedSetterParam.push(row.liftedSetterParam);
      this.meta.flags.push(row.flags.copy());
      this.meta.len++;
    }
    if (scb.list.len > 0) {
      this.isScbBitset.become(DynamicBitSet.initEmpty(this.files.len));
      // Index all SCBs into the bitset. This is needed so chunking
      // can track the chunks that SCBs belong to.
      const all = multiArrayListItemsUseDirective(scb.list);
      const sourceIndex = serverComponentBoundaryMultiArrayListItemsSourceIndex(scb.list);
      const count = Math.min(all.length, sourceIndex.length);
      const referenceSourceIndex = multiArrayListItemsReferenceSourceIndex(scb.list);
      const count2 = Math.min(count, referenceSourceIndex.length);
      for (let i = 0; i < count2; i++) {
        const use_ = all[i];
        const originalId = sourceIndex[i];
        const refId = referenceSourceIndex[i];
        switch (use_) {
          case UseDirective.None:
            break;
          case UseDirective.Client:
            this.isScbBitset.set(originalId);
            this.isScbBitset.set(refId);
            break;
          default:
            TODO_PANIC[0] = 1;
            unreachable();
        }
      }
      // For client components, the import record index currently points to the original source index, instead of the reference source index.
      const importRecordsList = multiArrayListItemsImportRecordsMut(this.ast);
      for (const sourceId of vecSlice<Vec<Index>, u32>(this.reachableFiles)) {
        for (const importRecord of importRecordsList[sourceId].all()) {
          // If it's already a reference file, leave it as-is
          if (indexIsValid(importRecord.sourceIndex) && this.isScbBitset.isSet(importRecord.sourceIndex)) {
            // Only rewrite if this is an original SCB file, not a reference file
            // did not generate
            const refIndex = scb.getReferenceSourceIndex(importRecord.sourceIndex);
            if (refIndex !== null) importRecord.sourceIndex = indexInit<u32>(refIndex);
          }
        }
      }
    } else {
      this.isScbBitset.become(DynamicBitSet.default());
    }
    // Setup files
    // set it to max value so that if we access an invalid one, it crashes
    // Note: fill with `Index.INVALID` whose bytes are all
    // 0xFF (`#[repr(transparent)]` over `u32::MAX`).
    const stableSourceIndices = allocSliceFillCopy<Index>(sources.length + 1, INDEX_INVALID);
    const all = vecSlice<Vec<Index>, u32>(this.reachableFiles);
    for (let i = 0; i < all.length; i++) {
      const sourceIndex = all[i];
      stableSourceIndices[sourceIndex] = u32IntoIndexInt(i >>> 0);
    }
    // `Index` is `#[repr(transparent)]` over `u32`; the field stores
    // raw `u32` so unwrap via `.get()` (no slice reinterpret needed).
    const list = mappedList<Index, u32>(stableSourceIndices, item => item);
    this.stableSourceIndices.become(list);
    // Note: `Vec.clone` requires `T: Clone` which `Symbol` does not
    // derive (it carries a raw `*const [u8]`), so spell out the
    // bitwise copy explicitly — `Symbol` has no `Drop` impl.
    const srcSymbols = multiArrayListItemsSymbols(this.ast);
    const symbols = pinned(roomy<Pinned<Vec<Pinned<AstSymbol>>>>(srcSymbols.length));
    for (const src of srcSymbols) {
      const n = src.length;
      const dest = pinned(roomy<Pinned<AstSymbol>>(n));
      dest.writeAt(0, subarray(src.room, 0, n));
      dest.length = n;
      symbols.push(dest);
    }
    this.symbols.become(AstSymbolMap.initList(symbols));
    // TODO: const_values
    let count: usize = 0;
    for (const tsEnums of multiArrayListItemsTsEnums(this.ast)) count += tsEnums.count();
    if (count > 0) {
      this.tsEnums.ensureTotalCapacity(count);
      for (const tsEnums of multiArrayListItemsTsEnums(this.ast)) {
        const keys = tsEnums.getKeys();
        const values = tsEnums.getValues<
          Pinned<StringHashMap<InlinedEnumValueDecoded, Vec<InlinedEnumValueDecoded>, typeof OfBytes3>>,
          Vec<Pinned<StringHashMap<InlinedEnumValueDecoded, Vec<InlinedEnumValueDecoded>, typeof OfBytes3>>>,
          Pinned<StringHashMap<InlinedEnumValueDecoded, Vec<InlinedEnumValueDecoded>, typeof OfBytes3>>
        >();
        const count = Math.min(keys.length, values.length);
        for (let i = 0; i < count; i++) {
          const key = keys[i];
          const value = values[i];
          // Note: the per-file maps are not mutated after
          // this point so aliasing is not required.
          this.tsEnums.putAssumeCapacity(key, value.clone(), autoContextHash_AstRef, autoContextEql_AstRef);
        }
      }
    }
    const srcNamedExports = multiArrayListItemsNamedExports(this.ast);
    const destResolvedExports = multiArrayListItemsResolvedExportsMut(this.meta);
    const count2 = Math.min(srcNamedExports.length, destResolvedExports.length);
    for (let sourceIndex = 0; sourceIndex < count2; sourceIndex++) {
      const src = srcNamedExports[sourceIndex];
      const dest = destResolvedExports[sourceIndex];
      const resolved = pinned(StringArrayHashMap.default2<Pinned<ExportData>>());
      resolved.inner.ensureTotalCapacity(src.inner.count());
      const keys = src.inner.getKeys();
      const values = src.inner.getValues<NamedExport, Vec<NamedExport>, NamedExport>();
      const count = Math.min(keys.length, values.length);
      for (let i = 0; i < count; i++) {
        const key = keys[i];
        const value = values[i];
        resolved.putAssumeCapacity(
          key,
          new ExportData(astAllocVec<ImportData>(), new ImportTracker(u32IntoIndexInt(sourceIndex >>> 0), value.aliasLoc, value.ref_)),
        );
      }
      dest.become(resolved);
    }
  }

  /**
   * `createLinkerGraph` left each
   * `PartList`/import-record list with its allocator handle pointing at
   * the per-worker `mi_heap` that built it; re-tag to `heap` (the
   * bundle-thread arena) so linker-side `addPartToFile` pushes call
   * `mi_heap_realloc_aligned(heap, workerPtr, ..)` from the thread that
   * owns `heap`. Zero-copy: only files the linker actually grows pay a
   * (lazy, mimalloc-internal) cross-heap migration on first realloc.
   *
   * `Vec<T, &Arena>` stores its allocator, so swap it here.
   * `part.dependencies` and `symbols` need no transfer:
   * `DependencyList` is `Vec<_, AstAlloc>` (linker-side grows just route
   * through whichever thread's `AstAlloc` state is active — `AstAlloc` is a
   * ZST, so there is nothing to retag) and new symbols feed through
   * `this.symbols: symbol::Map` (global).
   */
  takeAstOwnership(this: Pinned<LinkerGraph>): void {
    for (const v of multiArrayListItemsImportRecordsMut(this.ast)) transferArena(v);
    for (const v of multiArrayListItemsPartsMut(this.ast)) transferArena(v);
  }

  propagateAsyncDependencies(this: Pinned<LinkerGraph>): void {
    // Explicit-stack postorder DFS (was per-edge recursive). A parent's
    // flag is read from each child after that child's subtree is fully
    // processed; `AfterChild` is the resumption point for that read.
    const importRecords = multiArrayListItemsImportRecords(this.ast);
    const flags = multiArrayListItemsFlagsMut(this.meta);
    const len = importRecords.length;
    let visited = autoBitSetInitEmpty(this.ast.len);
    const stack = pinned(new Vec<Frame>());
    for (let root = 0; root < len; root++) {
      if (autoBitSetIsSet(visited, root)) continue;
      stack.push({ kind: FrameKind.Enter, value: root });
      while (stack.length > 0) {
        const frame = stack.pop();
        if (frame.kind === FrameKind.AfterChild) {
          const parent = frame.parent;
          if (flags[frame.child].isAsyncOrHasAsyncDependency) flags[parent].isAsyncOrHasAsyncDependency = true;
        } else {
          const index = frame.value;
          if (autoBitSetIsSet(visited, index)) continue;
          visited = autoBitSetSet(visited, index);
          if (flags[index].isAsyncOrHasAsyncDependency) continue;
          const mark = stack.length;
          for (const importRecord of importRecords[index].all()) {
            switch (importRecord.kind) {
              case ImportKind.Stmt:
                break;
              case ImportKind.Dynamic:
                // Any use of `import()` that makes the parent async will necessarily use
                // top-level await, so this will have already been detected by `validateTLA`,
                // and `isAsyncOrHasAsyncDependency` will already be true.
                //
                // We don't want to process these imports here because `import()` can appear in
                // non-top-level contexts (like inside an async function) or in contexts that
                // don't use `await`, which don't necessarily make the parent module async.
                // `require()` cannot import async modules.
                // Entry points; not imports from JS
                // CSS imports
                // Other non-JS imports
                continue;
              case ImportKind.Require:
              case ImportKind.RequireResolve:
              case ImportKind.EntryPointRun:
              case ImportKind.EntryPointBuild:
              case ImportKind.At:
              case ImportKind.AtConditional:
              case ImportKind.Url:
              case ImportKind.Composes:
                continue;
              default:
                continue;
            }
            const importIndex = importRecord.sourceIndex;
            if (importIndex >= len) continue;
            stack.push({ kind: FrameKind.Enter, value: importIndex });
            stack.push({ kind: FrameKind.AfterChild, parent: index, child: importIndex });
          }
          reversePart(stack.room, mark, stack.length);
        }
      }
    }
  }
}

export function multiArrayListItemsCjsExportCopies(self: Pinned<MultiArrayListJSMeta>): Lasting<Pinned<Vec<AstRef>>[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.cjsExportCopies.all();
}

export function multiArrayListItemsDynamicImportReferencedAliases(
  self: Pinned<MultiArrayListJSMeta>,
): Lasting<DynamicImportReferencedAliases[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.dynamicImportReferencedAliases.all();
}

export function multiArrayListItemsEntryBits(self: Pinned<MultiArrayListLinkerGraphFile>): Lasting<AutoBitSet[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.entryBits.all();
}

export function multiArrayListItemsEntryPointChunkIndex(self: Pinned<MultiArrayListLinkerGraphFile>): Lasting<u32[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.entryPointChunkIndex.all();
}

export function multiArrayListItemsEntryPointKind(self: Pinned<MultiArrayListLinkerGraphFile>): Lasting<Kind[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.entryPointKind.all();
}

export function multiArrayListItemsFlags(self: Pinned<MultiArrayListJSMeta>): Lasting<Pinned<Flags>[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.flags.all();
}

export function multiArrayListItemsImportsToBind(self: Pinned<MultiArrayListJSMeta>): Lasting<Pinned<ArrayHashMap<AstRef, ImportData>>[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.importsToBind.all();
}

export function multiArrayListItemsLiftedSetterParam(self: Pinned<MultiArrayListJSMeta>): Lasting<AstRef[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.liftedSetterParam.all();
}

export function multiArrayListItemsLineOffsetTable(
  self: Pinned<MultiArrayListLinkerGraphFile>,
): Lasting<Pinned<MultiArrayList<LineOffsetTable>>[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.lineOffsetTable.all();
}

export function multiArrayListItemsOutputPath(self: Pinned<MultiArrayListEntryPointEntryPoint>): Lasting<Bytes[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.outputPath.all();
}

export function multiArrayListItemsProbablyTypescriptType(
  self: Pinned<MultiArrayListJSMeta>,
): Lasting<Pinned<ArrayHashMap<AstRef, true>>[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.probablyTypescriptType.all();
}

export function multiArrayListItemsQuotedSourceContents(self: Pinned<MultiArrayListLinkerGraphFile>): Lasting<(Pinned<Buf> | null)[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.quotedSourceContents.all();
}

export function multiArrayListItemsResolvedExports(
  self: Pinned<MultiArrayListJSMeta>,
): Lasting<Pinned<StringArrayHashMap<Pinned<ExportData>>>[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.resolvedExports.all();
}

export function multiArrayListItemsSortedAndFilteredExportAliases(self: Pinned<MultiArrayListJSMeta>): Lasting<Pinned<Vec<Bytes>>[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.sortedAndFilteredExportAliases.all();
}

export function multiArrayListItemsSourceIndex(self: Pinned<MultiArrayListEntryPointEntryPoint>): Lasting<u32[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.sourceIndex.all();
}

export function multiArrayListItemsTopLevelSymbolToPartsOverlay(
  self: Pinned<MultiArrayListJSMeta>,
): Lasting<Pinned<ArrayHashMap<AstRef, Pinned<Vec<u32>>>>[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.topLevelSymbolToPartsOverlay.all();
}

export function multiArrayListItemsWrapperPartIndex(self: Pinned<MultiArrayListJSMeta>): Lasting<Index[]> {
  "use inline";
  // `deadCode` cannot follow a column found by name; this use of `$field` it can.
  return self.wrapperPartIndex.all();
}

export function multiArrayListItemsEntryBitsMut(self: Pinned<MultiArrayListLinkerGraphFile>): Lasting<AutoBitSet[]> {
  return self.entryBits.all();
}

export function multiArrayListItemsEntryPointChunkIndexMut(self: Pinned<MultiArrayListLinkerGraphFile>): Lasting<u32[]> {
  return self.entryPointChunkIndex.all();
}

function multiArrayListItemsEntryPointKindMut(self: Pinned<MultiArrayListLinkerGraphFile>): Lasting<Kind[]> {
  return self.entryPointKind.all();
}

export function multiArrayListItemsFlagsMut(self: Pinned<MultiArrayListJSMeta>): Lasting<Pinned<Flags>[]> {
  return self.flags.all();
}

export function multiArrayListItemsLiftedSetterParamMut(self: Pinned<MultiArrayListJSMeta>): Lasting<AstRef[]> {
  return self.liftedSetterParam.all();
}

export function multiArrayListItemsLineOffsetTableMut(
  self: Pinned<MultiArrayListLinkerGraphFile>,
): Lasting<Pinned<MultiArrayList<LineOffsetTable>>[]> {
  return self.lineOffsetTable.all();
}

export function multiArrayListItemsQuotedSourceContentsMut(self: Pinned<MultiArrayListLinkerGraphFile>): Lasting<(Pinned<Buf> | null)[]> {
  return self.quotedSourceContents.all();
}

export function multiArrayListItemsResolvedExportStarMut(self: Pinned<MultiArrayListJSMeta>): Lasting<Pinned<ExportData>[]> {
  return self.resolvedExportStar.all();
}

export function multiArrayListItemsResolvedExportsMut(
  self: Pinned<MultiArrayListJSMeta>,
): Lasting<Pinned<StringArrayHashMap<Pinned<ExportData>>>[]> {
  return self.resolvedExports.all();
}

export function multiArrayListItemsTopLevelSymbolToPartsOverlayMut(
  self: Pinned<MultiArrayListJSMeta>,
): Lasting<Pinned<ArrayHashMap<AstRef, Pinned<Vec<u32>>>>[]> {
  return self.topLevelSymbolToPartsOverlay.all();
}

export function multiArrayListItemsWrapperPartIndexMut(self: Pinned<MultiArrayListJSMeta>): Lasting<Index[]> {
  return self.wrapperPartIndex.all();
}

function runtimeFunction(namedExports: Lasting<Pinned<StringArrayHashMap<NamedExport>>[]>, name: Bytes): AstRef {
  return namedExports[INDEX_RUNTIME].get(name)!.ref_;
}

export function generateNewSymbol(
  symbols: Pinned<AstSymbolMap>,
  moduleScopes: Lasting<Pinned<Scope>[]>,
  sourceIndex: u32,
  kind: AstSymbolKind,
  originalName: Bytes,
): AstRef {
  const sourceSymbols = vecSliceMut(symbols.symbolsForSource)[sourceIndex];
  // narrows to u31 in pack()
  const ref_ = newRef(sourceSymbols.length, sourceIndex, RefTag.Symbol);
  // TODO: will this crash on resize due to using threadlocal mimalloc heap?
  // Note: `Symbol.originalName` is a `StoreStr` —
  // arena-owned slice whose lifetime is erased;
  // caller guarantees it outlives the symbol table.
  sourceSymbols.push(
    new AstSymbol(
      originalName,
      /* namespaceAlias */ null,
      /* link */ REF_NONE,
      /* useCountEstimate */ 0,
      INVALID_CHUNK_INDEX,
      INVALID_NESTED_SCOPE_SLOT,
      kind,
      ImportItemStatus.None,
      /* flags */ 0,
    ),
  );
  moduleScopes[sourceIndex].generated.push(ref_);
  return ref_;
}

export function topLevelSymbolToParts(
  topLevelSymbolToPartsOverlay: Lasting<Pinned<ArrayHashMap<AstRef, Pinned<Vec<u32>>>>[]>,
  topLevelSymbolsToParts: Lasting<Pinned<ArrayHashMap<AstRef, Pinned<Vec<u32>>>>[]>,
  id: u32,
  ref_: AstRef,
): Lasting<u32[]> {
  const overlay = topLevelSymbolToPartsOverlay[id].get(ref_, refHash, refEq);
  if (overlay !== null) return vecSlice<Vec<u32>, u32>(overlay);
  const list = topLevelSymbolsToParts[id].get(ref_, refHash, refEq);
  if (list !== null) return vecSlice<Vec<u32>, u32>(list);
  return [];
}

export function addPartToFile(
  parts: Lasting<Pinned<Vec<Pinned<Part>>>[]>,
  topLevelSymbolToPartsOverlay: Lasting<Pinned<ArrayHashMap<AstRef, Pinned<Vec<u32>>>>[]>,
  topLevelSymbolsToParts: Lasting<Pinned<ArrayHashMap<AstRef, Pinned<Vec<u32>>>>[]>,
  id: u32,
  part: Pinned<Part>,
): u32 {
  const partId = parts[id].length;
  parts[id].push(part);
  // Note: the two `ast` columns arrive pre-split, so no detach/reattach is
  // needed; re-index `meta` on each call (O(1)).
  const declaredSymbols = parts[id].room[partId].declaredSymbols;
  const ctx = pinned(new Ctx(topLevelSymbolToPartsOverlay, /* astTlsp */ topLevelSymbolsToParts, id, partId));
  DeclaredSymbol.forEachTopLevelSymbol(declaredSymbols, ctx, (ctx2, ref_) => {
    const { id, partId } = ctx2;
    const slot = mapEntryOrInsertWith<AstRef, Pinned<Vec<u32>>>(
      ctx2.overlay[id].entry(ref_, autoContextHash_AstRef, autoContextEql_AstRef),
      () => {
        const originalParts = ctx2.astTlsp[id].get(ref_, refHash, refEq);
        if (originalParts !== null) return originalParts.clone();
        return astAllocVec<u32>();
      },
    );
    slot.push(partId);
  });
  return partId;
}

class Ctx implements Value {
  constructor(
    public overlay: Lasting<Pinned<ArrayHashMap<AstRef, Pinned<Vec<u32>>>>[]>,
    readonly astTlsp: Lasting<Pinned<ArrayHashMap<AstRef, Pinned<Vec<u32>>>>[]>,
    readonly id: u32,
    readonly partId: u32,
  ) {}
}

/** The columns that say which part declares and which part uses a symbol. */
export class SymbolUseColumns implements Value {
  constructor(
    public parts: Lasting<Pinned<Vec<Pinned<Part>>>[]>,
    readonly astFlags: Lasting<BundlerBundledAstFlags[]>,
    readonly exportsRef: Lasting<AstRef[]>,
    readonly moduleRef: Lasting<AstRef[]>,
    readonly namedExports: Lasting<Pinned<StringArrayHashMap<NamedExport>>[]>,
    readonly topLevelSymbolsToParts: Lasting<Pinned<ArrayHashMap<AstRef, Pinned<Vec<u32>>>>[]>,
    readonly topLevelSymbolToPartsOverlay: Lasting<Pinned<ArrayHashMap<AstRef, Pinned<Vec<u32>>>>[]>,
    readonly importsToBind: Lasting<Pinned<ArrayHashMap<AstRef, ImportData>>[]>,
  ) {}

  runtimeFunction(this: Pinned<SymbolUseColumns>, name: Bytes): AstRef {
    return runtimeFunction(this.namedExports, name);
  }

  generateRuntimeSymbolImportAndUse(
    this: Pinned<SymbolUseColumns>,
    sourceIndex: u32,
    entryPointPartIndex: Index,
    name: Bytes,
    count: u32,
  ): void {
    "use inline";
    if (count === 0) return;
    const ref_ = this.runtimeFunction(name);
    this.generateSymbolImportAndUse(sourceIndex, entryPointPartIndex, ref_, count, INDEX_RUNTIME);
  }

  generateSymbolImportAndUse(
    this: Pinned<SymbolUseColumns>,
    sourceIndex: u32,
    partIndex: u32,
    ref_: AstRef,
    useCount: u32,
    sourceIndexToImportFrom: Index,
  ): void {
    if (useCount === 0) return;
    const exportsRefV = this.exportsRef[sourceIndex];
    const moduleRefV = this.moduleRef[sourceIndex];
    // Mark this symbol as used by this part
    const usesEntry = pinned(this.parts[sourceIndex].room[partIndex].symbolUses.getOrPutUse(ref_));
    if (!usesEntry.foundExisting) {
      aim<u32>(usesEntry.valuePtr, useUnscoped(useCount));
    } else {
      const to = usesEntry.valuePtr;
      const ref = new Ref<u32>(aimed(to));
      useMerge(ref, useUnscoped(useCount));
      aim<u32>(to, ref.value);
    }
    if (!refIsEmpty(exportsRefV) && refEql(ref_, exportsRefV))
      this.astFlags[sourceIndex] = this.astFlags[sourceIndex] | FLAGS_USES_EXPORTS_REF;
    if (!refIsEmpty(moduleRefV) && refEql(ref_, moduleRefV))
      this.astFlags[sourceIndex] = this.astFlags[sourceIndex] | FLAGS_USES_MODULE_REF;
    // null ref shouldn't be there.
    // Track that this specific symbol was imported
    if (sourceIndexToImportFrom !== sourceIndex)
      this.importsToBind[sourceIndex].put(
        ref_,
        new ImportData(astAllocVec<Dependency>(), new ImportTracker(sourceIndexToImportFrom, locDefault(), ref_)),
        autoContextHash_AstRef,
        autoContextEql_AstRef,
      );
    // Pull in all parts that declare this symbol
    const partIds = topLevelSymbolToParts(this.topLevelSymbolToPartsOverlay, this.topLevelSymbolsToParts, sourceIndexToImportFrom, ref_);
    const dependencies = this.parts[sourceIndex].room[partIndex].dependencies;
    for (const partId of partIds) dependencies.push(new Dependency(sourceIndexToImportFrom, partId));
  }
}

/** See `LinkerContext.isExternalDynamicImport`. */
export function isExternalDynamicImport(
  codeSplitting: boolean,
  entryPointKinds: Lasting<Kind[]>,
  record: Pinned<ImportRecord>,
  sourceIndex: u32,
): boolean {
  if (!codeSplitting || record.sourceIndex === sourceIndex) return false;
  const kind = record.kind;
  const crossesChunk = kind === ImportKind.Dynamic || (kind === ImportKind.Require && (record.flags & FLAGS_CROSS_CHUNK_REQUIRE) !== 0);
  return crossesChunk && kindIsEntryPoint(entryPointKinds[record.sourceIndex]);
}

const enum FrameKind {
  Enter,
  AfterChild,
}
type Frame =
  | { readonly kind: FrameKind.Enter; readonly value: usize }
  | { readonly kind: FrameKind.AfterChild; readonly parent: usize; readonly child: usize };

class File implements Value {
  constructor(
    readonly entryBits: AutoBitSet,
    /**
     * This file is an entry point if and only if this is not ".none".
     * Note that dynamically-imported files are allowed to also be specified by
     * the user as top-level entry points, so some dynamically-imported files
     * may be ".user_specified" instead of ".dynamic_import".
     */
    readonly entryPointKind: Kind,
    /**
     * If "entry_point_kind" is not ".none", this is the index of the
     * corresponding entry point chunk.
     *
     * This is also initialized for files that are a SCB's generated
     * reference, pointing to its destination. This forms a lookup map from
     * a Source.Index to its output path inb reakOutputIntoPieces
     */
    readonly entryPointChunkIndex: u32,
    readonly lineOffsetTable: Inline<Pinned<MultiArrayList<LineOffsetTable>>>,
    readonly quotedSourceContents: Pinned<Buf> | null,
  ) {}

  static default(): File {
    "use inline";
    return new File(
      /* entryBits */ autoBitSetInitEmpty(0),
      Kind.None,
      /* entryPointChunkIndex */ 0,
      new MultiArrayList<LineOffsetTable>(
        /* columnsForNonAscii */ new Vec<Lasting<i32[]>>(),
        /* byteOffsetToFirstNonAscii */ new Vec<u32>(),
        /* byteOffsetToStartOfLine */ new Vec<u32>(),
        /* len */ 0,
      ),
      /* quotedSourceContents */ null,
    );
  }
}

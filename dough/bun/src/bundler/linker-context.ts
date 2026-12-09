"use on demand";
"use among threads";
import { Buf, bytesOf64 } from "../../rust/buf.ts";
import { type Bytes, NOTHING, isSame, isText, startsWith } from "../../rust/bytes.ts";
import { Ref, failureOf, holdsFor, isSomeAnd, orderOf, unfailing, unreachable } from "../../rust/core.ts";
import { displayed, formatted } from "../../rust/formatting.ts";
import { addAsUtf8, asUtf8 } from "../../rust/highway.ts";
import { either } from "../../rust/lists.ts";
import { type Aim, ToPlace, aim, aimed, defined } from "../../rust/pointers.ts";
import { Vec, chunkByList, filled, madeTimes, mappedList, pinned, reversePart, roomy, sortPart, vecOf } from "../../rust/vec.ts";
import { addressOfBytes, bitOf, ch, int, letters, subarray, u64 } from "dough";
import type { DynamicImportUse } from "../ast/ast-result.ts";
import { BKind, type BObject, Identifier as AstBIdentifier } from "../ast/b.ts";
import {
  INDEX_RUNTIME,
  type Index,
  indexInit,
  indexIsInvalid,
  indexIsRuntime,
  indexIsValid,
  indexPart,
  usizeIntoIndexInt,
} from "../ast/base.ts";
import { Binding } from "../ast/binding.ts";
import {
  Arrow,
  Await,
  Call,
  CallKind,
  CallUnwrap,
  Dot,
  EArray,
  EObject,
  EString,
  type Identifier as AstEIdentifier,
  type ImportIdentifier,
  RequireString,
} from "../ast/e.ts";
import {
  type Data as AstExprData,
  DataKind as AstExprDataKind,
  Expr,
  dataEArrayMut,
  dataEAwaitMut,
  dataECall,
  dataECallMut,
  dataEIdentifier,
  dataEImportIdentifier,
  identifierIntoDataStore,
  importIdentifierIntoDataStore,
} from "../ast/expr.ts";
import { Arg, Decl, FnBody, NamespaceAlias, Property as AstGProperty, PropertyKind } from "../ast/g.ts";
import {
  FLAGS_IS_EXTERNAL_WITHOUT_SIDE_EFFECTS,
  FLAGS_IS_UNUSED,
  FLAGS_WAS_ORIGINALLY_BARE_IMPORT,
  type ImportRecord,
} from "../ast/import-record.ts";
import {
  type AstRef,
  Data as AstData,
  ImportKind,
  Indentation,
  LOC_EMPTY,
  type Loc,
  Location,
  type Log,
  PROPERTY_NONE,
  Property as AstProperty,
  REF_NONE,
  type Range,
  RefTag,
  type Source,
  locDefault,
  newRef,
  refDefault,
  refEq,
  refEql,
  refHash,
  refInnerIndex,
  refIsEmpty,
  refIsValid,
  refSourceIndex,
} from "../ast/index.ts";
import { FromFrom, Loader, SideEffects, loaderCanHaveSourceMap, loaderIsJavascriptLike, loaderIsTypescript } from "../ast/loader.ts";
import {
  DeclaredSymbol,
  DeclaredSymbolList,
  Dependency,
  ExportsKind,
  ImportItemStatus,
  NAMESPACE_EXPORT_PART_INDEX,
  type NamedExport,
  type NamedImport,
  Part,
  PartTag,
  type PropertyUse,
  type TlaCheck,
  exportsKindIsEsmWithDynamicFallback,
  storeRefAsPtr,
  storeStrDefault,
  storeStrEq_267,
} from "../ast/nodes.ts";
import { type Import, Kind as AstSKind, Local, LocalOrigin, Return, SExpr } from "../ast/s.ts";
import { type Data as AstStmtData, DataKind as AstStmtDataKind, Stmt, dataSExprMut, dataSImport } from "../ast/stmt.ts";
import {
  type AstSymbol,
  type AstSymbolMap,
  Kind as AstSymbolKind,
  type Use,
  kindIsFunction,
  useCountEstimate,
  useMerge,
  useUnscoped,
} from "../ast/symbol.ts";
import { Target } from "../ast/target.ts";
import { MetadataKind } from "../ast/ts.ts";
import {
  astAllocVec,
  astAllocVecFromSlice,
  astAllocVecFromSlice_U8,
  astAllocVecWithCapacity_U8,
  astBox_NamespaceAlias,
} from "../bun-alloc/index.ts";
import { babyVecIntoBumpSlice } from "../bun-alloc/mimalloc-arena.ts";
import { SOURCE_MAP_DEBUG_ID } from "../bun-core/feature-flags.ts";
import { CONTENT_HASH_MAX_LEN, ContentHash, quote } from "../bun-core/fmt.ts";
import { handleOom_UnitJsPrinterErrorError } from "../bun-core/global.ts";
import { indexOf, sortAsc } from "../bun-core/string/immutable.ts";
import { MutableString } from "../bun-core/string/mutable-string.ts";
import { StringJoiner, nodeSlice } from "../bun-core/string/string-joiner.ts";
import { genericIndexOptionalGet, vecWriteAll } from "../bun-core/util.ts";
import {
  type BundleV2,
  ContentHasher,
  type Framework,
  ImportTracker,
  ImportTrackerIterator,
  ImportTrackerStatus,
  Side,
  StableRef,
  WrapKind,
  multiArrayListItemsGeneratedOffset,
  multiArrayListItemsSourceIndex as bundleV2MultiArrayListItemsSourceIndex,
  multiArrayListItemsSourceMapChunk,
} from "./bundle-v2.ts";
import {
  type BundledAst,
  FLAGS_COMMONJS_LIFTED_TO_ESM,
  FLAGS_COMMONJS_MODULE_EXPORTS_ASSIGNED_DEOPTIMIZED,
  FLAGS_FORCE_CJS_TO_ESM,
  FLAGS_HAS_LAZY_EXPORT,
  FLAGS_USES_EXPORTS_REF,
  FLAGS_USES_EXPORT_KEYWORD,
  FLAGS_USES_MODULE_REF,
  type Flags as BundlerBundledAstFlags,
  multiArrayListItemsApproximateNewlineCount,
  multiArrayListItemsExportDefaultAliasOfImport,
  multiArrayListItemsExportsKind,
  multiArrayListItemsExportsRef,
  multiArrayListItemsFlags as bundledAstMultiArrayListItemsFlags,
  multiArrayListItemsImportRecords,
  multiArrayListItemsModuleRef,
  multiArrayListItemsModuleScope,
  multiArrayListItemsModuleType,
  multiArrayListItemsNamedExports,
  multiArrayListItemsNamedImports,
  multiArrayListItemsParts,
  multiArrayListItemsPartsMut,
  multiArrayListItemsSymbols,
  multiArrayListItemsTarget,
  multiArrayListItemsTopLevelSymbolsToParts,
  multiArrayListItemsWrapperRef,
  multiArrayListSplitMut as bundledAstMultiArrayListSplitMut,
  multiArrayListSplitRaw,
} from "./bundled-ast.ts";
import {
  type Chunk as BundlerChunkChunk,
  type ChunkImport,
  ChunkRenamerKind,
  ContentKind,
  FLAGS_IS_BROWSER_CHUNK_FROM_SERVER_BUILD,
  type IntermediateOutput,
  IntermediateOutputKind,
  OutputPiece,
  OutputPieces,
  QUERY_NONE,
  QueryKind,
  contentIsJavascript,
  entryPointIsEntryPoint,
  newQuery,
  queryIndex,
  queryKind,
  queryKindFromLetter,
} from "./chunk.ts";
import {
  type BundlerErrorError,
  ErrorKind,
  ThrownBundlerErrorError,
  errorFromJsPrinterErrorError,
  errorFromSourcemapErrorError,
} from "./error.ts";
import {
  type Graph,
  multiArrayListItemsAdditionalFiles,
  multiArrayListItemsLoader,
  multiArrayListItemsSideEffects,
  multiArrayListItemsSource,
} from "./graph.ts";
import { type AdditionalFile, AdditionalFileKind, type DevServerHandle, OutputKind } from "./index.ts";
import { computeChunks } from "./linker-context/compute-chunks.ts";
import { computeCrossChunkDependencies } from "./linker-context/compute-cross-chunk-dependencies.ts";
import { generateCodeForLazyExport } from "./linker-context/generate-code-for-lazy-export.ts";
import { partHasNoSideEffects } from "./linker-context/merge-small-chunks.ts";
import { postProcessCssChunk } from "./linker-context/post-process-csschunk.ts";
import { postProcessHtmlChunk } from "./linker-context/post-process-htmlchunk.ts";
import { postProcessJsChunk } from "./linker-context/post-process-jschunk.ts";
import { renameSymbolsInChunk } from "./linker-context/rename-symbols-in-chunk.ts";
import { scanImportsAndExports, viaScanImportsAndExportsError } from "./linker-context/scan-imports-and-exports.ts";
import {
  DynamicImportReferencedAliasesKind,
  ExportData,
  type Flags as LinkerGraphFlags,
  ImportData,
  Kind as LinkerGraphKind,
  type LinkerGraph,
  isExternalDynamicImport,
  kindIsEntryPoint,
  kindOutputKind,
  multiArrayListItemsDynamicImportReferencedAliases,
  multiArrayListItemsEntryBits,
  multiArrayListItemsEntryBitsMut,
  multiArrayListItemsEntryPointChunkIndex,
  multiArrayListItemsEntryPointKind,
  multiArrayListItemsFlags as linkerGraphMultiArrayListItemsFlags,
  multiArrayListItemsFlagsMut,
  multiArrayListItemsImportsToBind,
  multiArrayListItemsLiftedSetterParam,
  multiArrayListItemsLineOffsetTable,
  multiArrayListItemsProbablyTypescriptType,
  multiArrayListItemsQuotedSourceContents,
  multiArrayListItemsResolvedExports,
  multiArrayListItemsResolvedExportsMut,
  multiArrayListItemsSourceIndex as linkerGraphMultiArrayListItemsSourceIndex,
  multiArrayListItemsTopLevelSymbolToPartsOverlay,
  multiArrayListItemsTopLevelSymbolToPartsOverlayMut,
  multiArrayListItemsWrapperPartIndexMut,
  multiArrayListJSMetaColumnsSplitRaw,
  multiArrayListSplitMut as linkerGraphMultiArrayListSplitMut,
  topLevelSymbolToParts,
} from "./linker-graph.ts";
import { dropLinkerContext } from "./members.ts";
import {
  type BundleOptions,
  type CompileMode,
  CompileTargetBuiltinsKind,
  PlaceholderField,
  SourceMapOption,
  compileModeIsExecutable,
  defaultMinChunkSize,
  pathTemplateNeeds,
} from "./options.ts";
import { Worker } from "./thread-pool.ts";
import {
  ArrayHashMap,
  AutoContext,
  type StringArrayHashMap,
  StringHashMap,
  autoContextEql_AstRef,
  autoContextHash_AstRef,
  stringHashMapAstRefAstAllocDefault_Default,
} from "../collections/array-hash-map.ts";
import {
  type AutoBitSet,
  autoBitSetClone,
  autoBitSetInitEmpty,
  autoBitSetIsSet,
  autoBitSetIterator,
  autoBitSetNeedsDynamic,
  autoBitSetSet,
  autoBitSetSetUnion,
  autoBitSetSubsetOf,
  copyAutoBitSet,
} from "../collections/bit-set.ts";
import { MultiArrayList, type MultiArrayListBundledAst, type MultiArrayListCompileResultForSourceMap } from "../collections/index.ts";
import { identity, sortIndices, sortSliceBy } from "../collections/index-sort.ts";
import {
  vecAppendAssumeCapacity,
  vecAppendSlice,
  vecAppendSliceAssumeCapacity,
  vecAt,
  vecEnsureUnusedCapacity,
  vecFromSlice,
  vecFromSlice_Decl,
  vecInitCapacity,
  vecSlice,
} from "../collections/vec-ext.ts";
import {
  type AutoHashContext,
  HashMap,
  MapEntryKind,
  type OfAutoHashContext17,
  OfAutoHashContext21,
  OfAutoHashContext3,
  autoHashContextCtxEql_AstRef,
  autoHashContextCtxEql_U32AndStoreStr,
  autoHashContextCtxHash_AstRef,
  autoHashContextCtxHash_U32AndStoreStr,
} from "../collections/zig-hash-map.ts";
import { boxU8sEqPartialEq, boxU8sHash } from "../common/answers.ts";
import { OfBytes3 } from "../common/manuals.ts";
import { dropWorkerGuard } from "../common/members.ts";
import { ownIntoDataStore } from "../common/traits.ts";
import { scopedName } from "../css/css-modules.ts";
import type { StyleSheet } from "../css/css-parser.ts";
import { rangeOfIdentifier } from "../js-parser/lexer.ts";
import { ModuleSyntax, parseOnlyText } from "../js-parser/parse/parse-entry.ts";
import { ThrownJsPrinterErrorError } from "../js-printer/error.ts";
import {
  BufferWriter,
  Encoding,
  type ModuleInfo,
  Options,
  type PrintResult,
  RequireOrImportMeta,
  RequireOrImportMetaSource,
  Writer,
  printWithWriter,
  quoteForJson,
  writePreQuotedStringInner,
} from "../js-printer/index.ts";
import type { Renamer } from "../js-printer/renamer.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../model/alloc/borrow.ts";
import { VecDeque } from "../model/alloc/collections/vec-deque.ts";
import { allocSliceFillWith } from "../model/alloc/mimalloc-arena.ts";
import { createBatch, createBatch_OptionVecU8AstAlloc } from "../model/bundler/linker-context-mod.ts";
import { threadPoolSchedule } from "../model/threading/thread-pool.ts";
import { waitGroupWait } from "../model/threading/wait-group.ts";
import { Format, ModuleType, formatKeepEs6ImportExportSyntax } from "../options-types/bundle-enums.ts";
import { dirnameOrRoot } from "../paths/index.ts";
import { GenericPath } from "../paths/path.ts";
import type { HeapBackend } from "../paths/path-backend.ts";
import { type BackRef, aliasableBoxAsPtr } from "../ptr/index.ts";
import { Alias } from "../resolve-builtins/hardcoded-module.ts";
import { IMPORT_PATH } from "../resolver/node-fallbacks.ts";
import type { Resolver } from "../resolver/resolver.ts";
import { ThrownSourcemapErrorError } from "../sourcemap/error.ts";
import { SourceMapPieces, SourceMapState, appendSourceMapChunk, debugIDFormatterFmt } from "../sourcemap/index.ts";
import { LineOffsetTable } from "../sourcemap/line-offset-table.ts";

export class LinkerContextAsRequireOrImportMetaSource extends RequireOrImportMetaSource {
  constructor(readonly it: LinkerContext) {
    super();
  }

  requireOrImportMetaForSource(a: u32, b: boolean): RequireOrImportMeta {
    return this.it.requireOrImportMetaForSource(a, b);
  }
}

function cloneLoadedFiles(loadedFiles: LoadedFiles): LoadedFiles {
  switch (loadedFiles.kind) {
    case LoadedFilesKind.Unasked:
      return { kind: LoadedFilesKind.Unasked };
    case LoadedFilesKind.AskedOnce:
      return { kind: LoadedFilesKind.AskedOnce };
    case LoadedFilesKind.Listed:
      return { kind: LoadedFilesKind.Listed, value: loadedFiles.value.slice() };
  }
}

function getValueOfLoadedFiles(loadedFiless: LoadedFiles): Lasting<u32[]> {
  switch (loadedFiless.kind) {
    case LoadedFilesKind.Listed:
      return loadedFiless.value;
    default:
      unreachable();
  }
}

export class LinkerContext {
  constructor(
    readonly bundle: BundleV2,
    readonly graph: Inline<Pinned<LinkerGraph>>,
    readonly resolver: Resolver,
    /** We may need to refer to the "__esm" and/or "__commonJS" runtime symbols */
    readonly cjsRuntimeRef: AstRef,
    readonly esmRuntimeRef: AstRef,
    /** We may need to refer to the CommonJS "module" symbol for exports */
    public unboundModuleRef: AstRef,
    /** We may need to refer to the "__promiseAll" runtime symbol */
    readonly promiseAllRuntimeRef: AstRef,
    /** `__preload` / `__chunks`: modulepreload for split browser `import()`s. */
    readonly preloadRuntimeRef: AstRef,
    readonly chunksRuntimeRef: AstRef,
    readonly options: Inline<Pinned<LinkerOptions>>,
    /** string buffer containing prefix for each unique keys */
    public uniqueKeyPrefix: Bytes,
    readonly sourceMaps: SourceMapData,
    /**
     * Used by Bake to extract []CompileResult before it is joined.
     * CYCLEBREAK GENUINE: erased bake::DevServer (see bundle_v2::dispatch).
     */
    readonly devServer: DevServerHandle | null,
    readonly framework: Pinned<Framework> | null,
    readonly mangledProps: Inline<Pinned<ArrayHashMap<AstRef, Bytes>>>,
    /**
     * One name per binding that crosses a chunk boundary, shared by the
     * chunk that exports it and every chunk that imports it
     * (`assign_cross_chunk_names`).
     */
    readonly crossChunkNames: Inline<Pinned<HashMap<AstRef, Bytes, AutoHashContext, typeof OfAutoHashContext3>>>,
    /** `renamerRows`, for every chunk's `NumberRenamer`. `null`: a file is in several chunks. */
    public renamerRows: Lasting<u32[]> | null,
    /** User entry points (by source index) that reach a split browser `import()`: their chunk registers the chunk graph. */
    public preloadEntries: AutoBitSet,
    /**
     * Files whose only top-level effect, `init_x()` / `require_x()` calls,
     * `mergeSmallChunks` proved to be no-ops where it moved them: a chunk
     * their chunk imports makes the same calls first.
     */
    public initsAlreadyDone: AutoBitSet | null,
    /** The part `scanImportsAndExports` adds to each entry point file (`u32::MAX` elsewhere). */
    readonly entryPointPartIndices: Inline<Pinned<Vec<u32>>>,
  ) {}

  /**
   * Step 5: Create namespace exports for every file. This is always necessary
   * for CommonJS files, and is also necessary for other files if they are
   * imported using an import star statement.
   */
  doStep5(sourceIndex_: Index, given: usize): void {
    if (sourceIndex_ >= this.graph.meta.len) return;
    using worker = pinned(Worker.get(this.bundle));
    // we must use this arena here
    aliasableBoxAsPtr();
    const ast = multiArrayListSplitRaw(this.graph.ast);
    const meta = multiArrayListJSMetaColumnsSplitRaw(this.graph.meta);
    const sortedAliases = meta.sortedAndFilteredExportAliases![sourceIndex_];
    const metaFlags = meta.flags![sourceIndex_];
    const parts = ast.parts![sourceIndex_];
    const namedImports = ast.namedImports![sourceIndex_];
    const resolvedExports = multiArrayListItemsResolvedExports(this.graph.meta)[sourceIndex_];
    const liftedSetterParam = multiArrayListItemsLiftedSetterParam(this.graph.meta)[sourceIndex_];
    const importsToBind = multiArrayListItemsImportsToBind(this.graph.meta);
    const probablyTypescriptType = multiArrayListItemsProbablyTypescriptType(this.graph.meta);
    // Every importer's view of this file's exports was accounted for in
    // step 1 (named imports, tracked `import()` / `require()` accesses):
    // drop the exports none of them can observe so the namespace object
    // (or the chunk's export clause when splitting) stops keeping them
    // alive. A user-specified entry point exports everything.
    const entryPointKinds = multiArrayListItemsEntryPointKind(this.graph.files);
    const col = multiArrayListItemsDynamicImportReferencedAliases(this.graph.meta);
    const item = col[sourceIndex_];
    const referencedFilter =
      item.kind === DynamicImportReferencedAliasesKind.Partial && entryPointKinds[sourceIndex_] !== LinkerGraphKind.UserSpecified
        ? col[sourceIndex_]
        : null;
    // Now that all exports have been resolved, sort and filter them to create
    // something we can iterate over later.
    const aliases = pinned(roomy<Bytes>(resolvedExports.inner.count()));
    // counting in here saves us an extra pass through the array
    let reExportsCount: usize = 0;
    const isLiftedCommonjs = (ast.flags![sourceIndex_] & FLAGS_COMMONJS_LIFTED_TO_ESM) !== 0;
    // A lifted CommonJS file that is wrapped again (`require()` reaches it)
    // prints its `exports.x = ...` assignments as written. Its namespace is
    // the real `module.exports`, so it gets no export getters: they would
    // read bindings the wrapped file never declares.
    const isWrappedCommonjs = isLiftedCommonjs && metaFlags.wrap === WrapKind.Cjs;
    if (!isWrappedCommonjs) {
      const all = resolvedExports.inner.keys.all();
      const exportDatas = resolvedExports.inner.values.all();
      const count = Math.min(all.length, exportDatas.length);
      outer: for (let i = 0; i < count; i++) {
        const alias = all[i];
        const export_ = exportDatas[i];
        const thisId = export_.data.sourceIndex;
        let innerCount: usize = 0;
        // Re-exporting multiple symbols with the same name causes an ambiguous
        // export. These names cannot be used and should not end up in generated code.
        if (export_.potentiallyAmbiguousExportStarRefs.length > 0) {
          const b = importsToBind[thisId].get(export_.data.importRef, refHash, refEq);
          const mainData = b !== null ? b.data : export_.data;
          for (const ambig of vecSlice<Vec<ImportData>, ImportData>(export_.potentiallyAmbiguousExportStarRefs)) {
            const bound = importsToBind[ambig.data.sourceIndex].get(ambig.data.importRef, refHash, refEq);
            const ambigRef = bound !== null ? bound.data.importRef : ambig.data.importRef;
            if (!refEq(mainData.importRef, ambigRef)) continue outer;
            innerCount += ambig.reExports.length;
          }
        }
        // Ignore re-exported imports in TypeScript files that failed to be
        // resolved. These are probably just type-only imports so the best thing to
        // do is to silently omit them from the export list.
        if (probablyTypescriptType[thisId].contains(export_.data.importRef, refHash, refEq)) continue;
        if (referencedFilter !== null && referencedFilter.kind === DynamicImportReferencedAliasesKind.Partial) {
          const set = referencedFilter.value;
          if (!set.contains(alias, boxU8sHash, boxU8sEqPartialEq)) continue;
        }
        reExportsCount += innerCount;
        aliases.push(alias);
      }
    }
    // TODO: can this be u32 instead of a string?
    // if yes, we could just move all the hidden exports to the end of the array
    // and only store a count instead of an array
    //
    // A module namespace object lists its exports in code unit order. The
    // namespace of a CommonJS module whose `exports.foo = ...` assignments
    // were lifted to ES module exports stands in for `module.exports`, so
    // it keeps the assignment order (the order of `resolvedExports`).
    if (!isLiftedCommonjs) sortAsc(aliases.all());
    const exportAliases = babyVecIntoBumpSlice(aliases);
    const all = pinned(new Vec<Bytes>());
    all.reserve(exportAliases.length);
    for (const exportAliase of exportAliases) {
      const buffer = pinned(astAllocVecFromSlice_U8(exportAliase));
      all.push(buffer.bytes());
    }
    sortedAliases.become(all);
    // Export creation uses "sortedAndFilteredExportAliases" so this must
    // come second after we fill in that array
    const ref = new Ref<u16>(ast.flags![sourceIndex_]);
    this.createExportsForFile(
      sourceIndex_,
      resolvedExports,
      importsToBind,
      exportAliases,
      reExportsCount,
      liftedSetterParam,
      metaFlags,
      ref,
      parts,
    );
    ast.flags![sourceIndex_] = ref.value;
    // Each part tracks the other parts it depends on within this file
    const localDependencies = pinned(HashMap.default2<u32, u32, AutoHashContext, typeof OfAutoHashContext21>(OfAutoHashContext21));
    // Lets the inner loop skip the lookup for files with no imports (≈ all leaf modules).
    const namedImportsIsEmpty = namedImports.isEmpty();
    // PERF: hoist this file's two `topLevelSymbolsToParts`
    // sub-maps rather than going through
    // `c.topLevelSymbolsToParts(id, ref)` per symbol-use — that is fine
    // when the underlying ArrayHashMap has its index_header (O(1) get),
    // but perf showed `findHash` falling through to the linear
    // scan branch here (≈87% of step5 self-time on three.js), so we (a)
    // hoist the per-file column pointer math out of the J×K inner loop
    // and (b) ensure the accelerator index is built on the large
    // `top_level_symbols_to_parts[id]` map before probing it J times.
    const tlspOverlay = multiArrayListItemsTopLevelSymbolToPartsOverlay(this.graph.meta)[sourceIndex_];
    const tlspAst = multiArrayListItemsTopLevelSymbolsToParts(this.graph.ast)[sourceIndex_];
    const ourImportsToBind = importsToBind[sourceIndex_];
    const parts2 = parts.all();
    for (let partIndex = 0; partIndex < parts2.length; partIndex++) {
      const part = parts2[partIndex];
      // Now that all files have been parsed, determine which property
      // accesses off of imported symbols are inlined enum values and
      // which ones aren't
      // We cannot iterate keys()/values() while
      // holding a mutable pointer into part.symbol_uses; collect refs first.
      // PERF: the property-use map is empty for the overwhelming
      // majority of parts (it only fills for `import * as ns`/enum
      // property accesses); skip the `toVec()` alloc-round-trip in
      // that case.
      const m = part.importSymbolPropertyUses;
      const propUseRefs = m === null ? pinned(new Vec<u64>()) : pinned(vecOf(m.getKeys().slice()));
      const symbolUses = part.symbolUses;
      for (const ref_ of propUseRefs.all()) {
        const properties = part.importSymbolPropertyUses!.get(ref_, refHash, refEq)!;
        // The parser drops the entry if a replaced macro call was the last plain use.
        const getorputresult = pinned(symbolUses.getOrPutValueRef(ref_, 0));
        const to = getorputresult.valuePtr;
        // Rare path: this import is a TypeScript enum
        const importData = ourImportsToBind.get(ref_, refHash, refEq);
        if (importData !== null) {
          const importRef = importData.data.importRef;
          const symbol = this.graph.symbols.getConst(importRef);
          if (symbol !== null) {
            if (symbol.kind === AstSymbolKind.TsEnum) {
              const enumData = this.graph.tsEnums.get(importRef, refHash, refEq);
              if (enumData !== null) {
                let foundNonInlinedEnum: boolean = false;
                const iterator = pinned(properties.inner.iter());
                for (let next = iterator.next(); next !== null; next = iterator.next()) {
                  const [name, propUse] = next;
                  if (enumData.inner.get_3<Bytes, typeof OfBytes3>(name) === null) {
                    foundNonInlinedEnum = true;
                    const ref = new Ref<u32>(aimed(to));
                    useMerge(ref, useUnscoped(propUse.countEstimate));
                    aim<u32>(to, ref.value);
                  }
                }
                if (!foundNonInlinedEnum) {
                  if (useCountEstimate(aimed(to)) === 0) symbolUses.swapRemoveRef(ref_);
                  continue;
                }
              }
            }
          }
        }
        // Common path: this import isn't a TypeScript enum
        const iterator = pinned(properties.values());
        for (let propUse = iterator.next(); propUse !== null; propUse = iterator.next()) {
          const ref = new Ref<u32>(aimed(to));
          useMerge(ref, useUnscoped(propUse.countEstimate));
          aim<u32>(to, ref.value);
        }
        // Every property read was bound straight to the namespace's
        // export by `bindImportPropertyAccesses`.
        if (useCountEstimate(aimed(to)) === 0) symbolUses.swapRemoveRef(ref_);
      }
      // TODO: inline function calls here
      // TODO: Inline cross-module constants
      // Now that we know this, we can determine cross-part dependencies
      // PERF: iterate the keys slice directly (the index-based
      // form re-loaded `keys.len()` and bounds-checked each access).
      const partIndexU32 = partIndex >>> 0;
      const dependencies = part.dependencies;
      for (const ref_ of part.symbolUses.getKeys()) {
        // Inlined `c.topLevelSymbolsToParts(id, ref_)` against the
        // hoisted per-file maps so the column pointer math (and the
        // `&LinkerContext` deref) is out of the inner loop.
        const overlay = tlspOverlay.get(ref_, refHash, refEq);
        let otherParts: Lasting<u32[]>;
        if (overlay !== null) {
          otherParts = overlay.all();
        } else {
          const list = tlspAst.get(ref_, refHash, refEq);
          if (list !== null) otherParts = list.all();
          else otherParts = [];
        }
        for (const otherPartIndex of otherParts) {
          const local = localDependencies.getOrPutU32(otherPartIndex);
          if (!local.foundExisting || aimed<u32>(local.valuePtr) !== partIndexU32) {
            aim<u32>(local.valuePtr, partIndexU32);
            // note: if we crash on append, it is due to threadlocal heaps in mimalloc
            dependencies.push(new Dependency(usizeIntoIndexInt(sourceIndex_), otherPartIndex));
          }
        }
        // Also map from imports to parts that use them
        if (!namedImportsIsEmpty) {
          const existing = namedImports.getPtrMut(ref_, refHash, refEq);
          if (existing !== null) existing.localPartsWithUses.push(partIndexU32);
        }
      }
    }
  }

  /**
   * None of the file's live parts run anything at the top level:
   * declarations only, `"sideEffects": false`, or a lazily initialized
   * `__esm` / `__commonJS` wrapper. An entry point never qualifies (its
   * tail runs it), nor does top-level await. A static import of a wrapped
   * module is printed as a top-level `init_x()` / `require_x()` call in the
   * importer, and one of an external module loads it (hoisted out of a
   * wrapper, too); either counts as running something. An import of an
   * unwrapped bundled file does not: that file is judged on its own.
   */
  loadingFileHasNoSideEffects(sourceIndex: u32): boolean {
    "use inline";
    const autoBitSet = this.initsAlreadyDone;
    return (autoBitSet !== null && autoBitSetIsSet(autoBitSet, sourceIndex)) || this.loadingFileSideEffects(sourceIndex, null);
  }

  /**
   * `loadingFileHasNoSideEffects`, except that a top-level
   * `init_x()` / `require_x()` of a bundled wrapped module is collected into
   * `inits` (by source index) instead of counting as a side effect: the
   * call does nothing where that module is already initialized. A bare
   * `import "x"` still counts; it is there for the effect.
   */
  loadingFileSideEffects(sourceIndex: u32, inits: Pinned<Vec<u32>> | null): boolean {
    const flags = linkerGraphMultiArrayListItemsFlags(this.graph.meta);
    if (
      kindIsEntryPoint(multiArrayListItemsEntryPointKind(this.graph.files)[sourceIndex]) ||
      flags[sourceIndex].isAsyncOrHasAsyncDependency
    )
      return false;
    // `"sideEffects": false` vouches for the file's own statements, not
    // for what importing a wrapped or external module from it runs.
    const declaredPure = this.fileHasNoSideEffects(sourceIndex);
    const wrapped = flags[sourceIndex].wrap !== WrapKind.None;
    const records = multiArrayListItemsImportRecords(this.graph.ast)[sourceIndex];
    const partsLive = this.graph.partsLive.room[sourceIndex];
    const all = multiArrayListItemsParts(this.graph.ast)[sourceIndex].all();
    let found: boolean = true;
    for (let index = 0; index < all.length; index++) {
      const part = all[index];
      if (!!autoBitSetIsSet(partsLive, index)) {
        let holds: boolean = wrapped || declaredPure || partHasNoSideEffects(part);
        if (holds) {
          const found = part.importRecordIndices.all().every(item => {
            const record = records.room[item];
            let holds: boolean = (record.flags & FLAGS_IS_UNUSED) !== 0;
            if (!holds) {
              const kind = record.kind;
              if (kind === ImportKind.Stmt) {
                if (indexIsValid(record.sourceIndex)) {
                  holds = wrapped || flags[record.sourceIndex].wrap === WrapKind.None;
                  if (!holds) {
                    if (inits !== null && (record.flags & FLAGS_WAS_ORIGINALLY_BARE_IMPORT) === 0) {
                      inits.push(record.sourceIndex);
                      holds = true;
                    } else {
                      holds = false;
                    }
                  }
                } else {
                  holds = (record.flags & FLAGS_IS_EXTERNAL_WITHOUT_SIDE_EFFECTS) !== 0;
                }
              } else if (kind === ImportKind.Require) {
                // A top-level `require()` runs the module unless this
                // file's own wrapper defers it.
                holds = wrapped;
              } else {
                holds = true;
              }
            }
            return holds;
          });
          holds = found;
        }
        if (!holds) {
          found = false;
          break;
        }
      }
    }
    return found;
  }

  /**
   * The bundled wrapped modules an unwrapped file initializes at its top
   * level (`init_x()` / `require_x()` printed for a live static import).
   */
  topLevelInits(sourceIndex: u32, inits: Pinned<Vec<u32>>): void {
    const flags = linkerGraphMultiArrayListItemsFlags(this.graph.meta);
    if (flags[sourceIndex].wrap !== WrapKind.None) return;
    const records = multiArrayListItemsImportRecords(this.graph.ast)[sourceIndex];
    const partsLive = this.graph.partsLive.room[sourceIndex];
    const all = multiArrayListItemsParts(this.graph.ast)[sourceIndex].all();
    for (let partIndex = 0; partIndex < all.length; partIndex++) {
      const part = all[partIndex];
      if (!autoBitSetIsSet(partsLive, partIndex)) continue;
      for (const importRecordIndice of part.importRecordIndices.all()) {
        const record = records.room[importRecordIndice];
        if (
          record.kind === ImportKind.Stmt &&
          (record.flags & FLAGS_IS_UNUSED) === 0 &&
          indexIsValid(record.sourceIndex) &&
          record.sourceIndex !== sourceIndex &&
          flags[record.sourceIndex].wrap !== WrapKind.None
        )
          inits.push(record.sourceIndex);
      }
    }
  }

  /** The options of the transpiler that parsed the files of `chunk`. */
  optionsForChunk(chunk: Pinned<BundlerChunkChunk>): BundleOptions {
    "use inline";
    if ((chunk.flags & FLAGS_IS_BROWSER_CHUNK_FROM_SERVER_BUILD) === FLAGS_IS_BROWSER_CHUNK_FROM_SERVER_BUILD) {
      const client = this.bundle.clientTranspilerRef();
      return client!.options;
    }
    return this.bundle.transpiler.options;
  }

  /** Split browser ESM builds preload each `import()`ed chunk's static imports. */
  modulePreload(): boolean {
    return (
      this.options.modulePreload &&
      this.graph.codeSplitting &&
      this.options.target === Target.Browser &&
      this.options.outputFormat === Format.Esm &&
      refIsValid(this.chunksRuntimeRef)
    );
  }

  /**
   * An `import()` — or a split `require()` — whose target is a
   * chunk entry point: the record is resolved at runtime against the
   * target's chunk instead of binding to a wrapper.
   */
  isExternalDynamicImport(record: Pinned<ImportRecord>, sourceIndex: u32): boolean {
    "use inline";
    return isExternalDynamicImport(this.graph.codeSplitting, multiArrayListItemsEntryPointKind(this.graph.files), record, sourceIndex);
  }

  /**
   * The bundled file a live part's import record makes the importer's
   * chunk load, if any: not a split `import()` / `require()`, which loads
   * on demand, and not an `import` or `export ... from` of a side-effect-free
   * file, which prints nothing (the bindings used from it are part
   * dependencies). Chunk assignment follows these edges, so everything that
   * reasons about which chunks load together must too.
   */
  fileLoadedByImport(record: Pinned<ImportRecord>, sourceIndex: u32): u32 | null {
    if (!indexIsValid(record.sourceIndex) || this.isExternalDynamicImport(record, sourceIndex)) return null;
    const other = record.sourceIndex;
    if (record.kind === ImportKind.Stmt && this.fileHasNoSideEffects(other)) return null;
    return other;
  }

  /**
   * Calls `each` with every other file that loading `sourceIndex` loads first:
   * what the import records of its live parts load
   * (`fileLoadedByImport`) and the files declaring the bindings those
   * parts use. A CSS or HTML file has no parts; every record counts.
   */
  forEachFileLoadedBy(sourceIndex: u32, each: (a: u32) => void): void {
    const records = multiArrayListItemsImportRecords(this.graph.ast)[sourceIndex];
    if (
      (sourceIndex < this.bundle.graph.cssAsts.length ? this.bundle.graph.cssAsts.room[sourceIndex] : null) !== null ||
      multiArrayListItemsLoader(this.bundle.graph.inputFiles)[sourceIndex] === Loader.Html
    ) {
      for (const record of records.all()) {
        if (indexIsValid(record.sourceIndex) && record.sourceIndex !== sourceIndex) each(record.sourceIndex);
      }
      return;
    }
    const partsLive = this.graph.partsLive.room[sourceIndex];
    const all = multiArrayListItemsParts(this.graph.ast)[sourceIndex].all();
    for (let partIndex = 0; partIndex < all.length; partIndex++) {
      const part = all[partIndex];
      if (!autoBitSetIsSet(partsLive, partIndex)) continue;
      for (const recordIndex of part.importRecordIndices.all()) {
        const other = this.fileLoadedByImport(records.room[recordIndex], sourceIndex);
        if (other !== null && other !== sourceIndex) each(other);
      }
      for (const dependency of part.dependencies.all()) if (dependency.sourceIndex !== sourceIndex) each(dependency.sourceIndex);
    }
  }

  /**
   * `"sideEffects": false` (or the resolver's equivalent), unless
   * `--ignore-dce-annotations` says not to trust it.
   */
  fileHasNoSideEffects(sourceIndex: u32): boolean {
    "use inline";
    return (
      multiArrayListItemsSideEffects(this.bundle.graph.inputFiles)[sourceIndex] !== SideEffects.HasSideEffects &&
      !this.options.ignoreDceAnnotations
    );
  }

  shouldIncludePart(sourceIndex: u32, part: Pinned<Part>): boolean {
    // As an optimization, ignore parts containing a single import statement to
    // an internal non-wrapped file. These will be ignored anyway and it's a
    // performance hit to include the part only to discover it's unnecessary later.
    const stmts = part.stmts;
    if (stmts.length === 1) {
      const sImport = dataSImport(stmts[0].data);
      if (sImport !== null) {
        const record = multiArrayListItemsImportRecords(this.graph.ast)[sourceIndex].room[
          storeRefAsPtr<Pinned<Import>>(sImport)!.importRecordIndex
        ];
        if (
          indexIsValid(record.sourceIndex) &&
          linkerGraphMultiArrayListItemsFlags(this.graph.meta)[record.sourceIndex].wrap === WrapKind.None
        )
          return false;
      }
    }
    return true;
  }

  static load(bundle: BundleV2, graph: Pinned<LinkerGraph>, reachable: Lasting<Index[]>): LinkerContext {
    const parseGraph = bundle.graph;
    const entryPoints = parseGraph.entryPoints.all();
    graph.codeSplitting = bundle.transpiler.options.codeSplitting;
    graph.reachableFiles.become(vecOf(reachable.slice()));
    graph.load(
      entryPoints,
      multiArrayListItemsSource(parseGraph.inputFiles),
      parseGraph.serverComponentBoundaries,
      bundle.dynamicImportEntryPoints.getKeys(),
      parseGraph.entryPointOriginalNames,
    );
    const runtimeNamedExports = multiArrayListItemsNamedExports(graph.ast)[INDEX_RUNTIME];
    // Browser runtime only (`RUNTIME_PRELOAD_BROWSER`).
    const runtimeNamedExportsLetters = runtimeNamedExports.get(letters("__commonJS"));
    if (runtimeNamedExportsLetters === null) unreachable();
    const cjsRuntimeRef = runtimeNamedExportsLetters.ref_;
    const letters2 = runtimeNamedExports.get(letters("__esm"));
    if (letters2 === null) unreachable();
    const esmRuntimeRef = letters2.ref_;
    const letters3 = runtimeNamedExports.get(letters("__promiseAll"));
    if (letters3 === null) unreachable();
    const promiseAllRuntimeRef = letters3.ref_;
    const letters4 = runtimeNamedExports.get(letters("__preload"));
    const preloadRuntimeRef = letters4 !== null ? letters4.ref_ : REF_NONE;
    const letters5 = runtimeNamedExports.get(letters("__chunks"));
    const x = pinned(LinkerOptions.new(bundle.transpiler.options));
    const bundleFramework = bundle.framework;
    const chunksRuntimeRef = letters5 !== null ? letters5.ref_ : REF_NONE;
    const sourceMaps = new SourceMapData(SourceMapTasks.new(), SourceMapTasks.new());
    const devServer = bundle.devServer;
    const framework = bundleFramework;
    const preloadEntries = autoBitSetInitEmpty(0);
    const this_ = new LinkerContext(
      bundle,
      graph.moved(),
      bundle.transpiler.resolver,
      cjsRuntimeRef,
      esmRuntimeRef,
      /* unboundModuleRef */ REF_NONE,
      promiseAllRuntimeRef,
      preloadRuntimeRef,
      chunksRuntimeRef,
      /* options */ x.moved(),
      /* uniqueKeyPrefix */ NOTHING,
      sourceMaps,
      devServer,
      framework,
      /* mangledProps */ ArrayHashMap.default2<AstRef, Bytes, AutoContext, typeof AutoContext>(AutoContext),
      /* crossChunkNames */ HashMap.default2(OfAutoHashContext3),
      /* renamerRows */ null,
      preloadEntries,
      /* initsAlreadyDone */ null,
      /* entryPointPartIndices */ new Vec<u32>(),
    );
    let thisLives = true;
    try {
      if (this_.options.outputFormat === Format.Cjs)
        this_.unboundModuleRef = this_.graph.generateNewSymbol(INDEX_RUNTIME, AstSymbolKind.Unbound, letters("module"));
      if (this_.options.outputFormat === Format.Cjs || this_.options.outputFormat === Format.Iife) {
        const astCols = pinned(bundledAstMultiArrayListSplitMut(this_.graph.ast));
        const exportsKind = astCols.exportsKind;
        const astFlagsList = astCols.flags;
        const metaFlagsList = multiArrayListItemsFlagsMut(this_.graph.meta);
        for (const entryPoint of entryPoints) {
          const astFlags = astFlagsList[entryPoint];
          // Loaders default to CommonJS when they are the entry point and the output
          // format is not ESM-compatible since that avoids generating the ESM-to-CJS
          // machinery.
          if ((astFlags & FLAGS_HAS_LAZY_EXPORT) === FLAGS_HAS_LAZY_EXPORT) exportsKind[entryPoint] = ExportsKind.Cjs as ExportsKind;
          // Entry points with ES6 exports must generate an exports object when
          // targeting non-ES6 formats. Note that the IIFE format only needs this
          // when the global name is present, since that's the only way the exports
          // can actually be observed externally.
          if ((astFlags & FLAGS_USES_EXPORT_KEYWORD) === FLAGS_USES_EXPORT_KEYWORD) {
            astFlagsList[entryPoint] = astFlagsList[entryPoint] | FLAGS_USES_EXPORTS_REF;
            metaFlagsList[entryPoint].forceIncludeExportsForEntryPoint = true;
          }
        }
      }
      thisLives = false;
      return this_;
    } finally {
      if (thisLives) dropLinkerContext(this_);
    }
  }

  /**
   * WARNING: This method is run in parallel over all files. Do not mutate data
   * for other files within this method or you will create a data race.
   *
   * Takes `&self` (read-only) plus the three SoA row cells it
   * mutates as explicit `&mut` params, so the parallel `doStep5` dispatch
   * never forms a concurrent `&mut LinkerContext` / whole-column `&mut [T]`.
   */
  createExportsForFile(
    id: u32,
    resolvedExports: Pinned<StringArrayHashMap<Pinned<ExportData>>>,
    importsToBind: Lasting<Pinned<ArrayHashMap<AstRef, ImportData>>[]>,
    exportAliases: Lasting<Bytes[]>,
    reExportsCount: usize,
    liftedSetterParam: AstRef,
    metaFlags: Pinned<LinkerGraphFlags>,
    astFlags: Ref<BundlerBundledAstFlags>,
    astParts: Pinned<Vec<Pinned<Part>>>,
  ): void {
    // `Stmt.Disabler`/`Expr.Disabler` are debug-only guards
    // around the global thread-local block store. `Disabler::scope()`
    // calls `disable()` and re-`enable()`s on drop. In debug builds the
    // disabler only fires when `Store.append` falls through to that
    // global slab — i.e. when no `ASTMemoryAllocator` scope is installed.
    // Bundler workers always install one (`Worker.get` pushes
    // `ast_memory_store`), so appends in this step — including
    // `Stmt.assign` below — route to the worker allocator and bypass the
    // check entirely. The guard
    // exists to catch accidental global-slab use if this code ever runs
    // without that allocator installed.
    // 1 property per export
    const properties = pinned(roomy<Pinned<AstGProperty>>(exportAliases.length));
    // A lifted CommonJS module's namespace stands in for `module.exports`:
    // writes through it assign the lifted bindings, so every local export
    // also gets a setter.
    const setterProperties = pinned(roomy<Pinned<AstGProperty>>(refIsValid(liftedSetterParam) ? exportAliases.length : 0));
    const nsExportSymbolUses = pinned(ArrayHashMap.default2<AstRef, Use, AutoContext, typeof AutoContext>(AutoContext));
    nsExportSymbolUses.ensureTotalCapacity(exportAliases.length);
    const initialFlags = pinned(metaFlags.copy());
    const needsExportsVariable = initialFlags.needsExportsVariable;
    const forceIncludeExportsForEntryPoint = this.options.outputFormat === Format.Cjs && initialFlags.forceIncludeExportsForEntryPoint;
    // 1 statement for every export
    // + 1 if there are non-zero exports
    // + 1 if we need to inject the exports variable
    // + 1 if we need to do module.exports = __toCommonJS(exports)
    const stmtsCount =
      exportAliases.length + bitOf(exportAliases.length !== 0) + bitOf(needsExportsVariable) + bitOf(forceIncludeExportsForEntryPoint);
    // `Batcher::<T>::init` (preallocated arena slice + cursor) requires
    // `T: Default` which `Stmt`
    // doesn't satisfy, so we hand-roll the same shape: one arena slab of
    // `stmtsCount` `MaybeUninit<Stmt>`, sliced front-to-back. `eat1`
    // becomes a `write` + sub-slice carve. The slab is held as a safe
    // `&mut [MaybeUninit<Stmt>]` borrow of the arena allocation; each
    // carve borrows it briefly and hands the result to `StoreSlice`
    // (raw-ptr wrapper, no lifetime), so successive carves don't alias.
    const stmtsSlab = allocSliceFillWith(stmtsCount, given => Stmt.empty());
    let stmtsHead: usize = 0;
    const loc = LOC_EMPTY;
    // todo: investigate if preallocating this array is faster
    const nsExportDependencies = pinned(vecInitCapacity<Dependency>(reExportsCount));
    for (const alias of exportAliases) {
      const exp = resolvedExports.get(alias)!;
      let expData = exp.data;
      // If this is an export of an import, reference the symbol that the import
      // was eventually resolved to. We need to do this because imports have
      // already been resolved by this point, so we can't generate a new import
      // and have that be resolved later.
      const importData = importsToBind[expData.sourceIndex].get(expData.importRef, refHash, refEq);
      if (importData !== null) {
        expData = expData.withImportRef(importData.data.importRef);
        expData = expData.withSourceIndex(importData.data.sourceIndex);
        vecAppendSlice(nsExportDependencies, vecSlice<Vec<Dependency>, Dependency>(importData.reExports));
      }
      // Exports of imports need EImportIdentifier in case they need to be re-
      // written to a property access later on
      // note: this is stack allocated
      let value: Expr;
      const symbol = this.graph.symbols.getConst(expData.importRef);
      if (symbol !== null && symbol.namespaceAlias !== null) {
        value = Expr.init<ImportIdentifier>(expData.importRef, loc, importIdentifierIntoDataStore);
      } else {
        value = Expr.init<AstEIdentifier>(expData.importRef, loc, identifierIntoDataStore);
      }
      // `MaybeUninit::write` returns `&mut T` to the now-initialized slot.
      const next = Stmt.allocate(pinned(new Return(value)), loc);
      stmtsSlab[stmtsHead] = next;
      stmtsHead++;
      const fnBody: FnBody = new FnBody(loc, subarray(stmtsSlab, stmtsHead - 1, stmtsHead));
      // TODO: test emoji work as expected (relevant for WASM exports)
      const key = Expr.allocate(pinned(EString.init(alias)), loc);
      const allocate = Expr.allocate(
        pinned(
          new Arrow(
            /* args */ [],
            fnBody,
            /* isAsync */ false,
            /* hasRestArg */ false,
            /* preferExpr */ true,
            /* hasReactHooksSuppression */ false,
          ),
        ),
        loc,
      );
      properties.push(
        new AstGProperty(
          /* initializer */ null,
          PropertyKind.Normal,
          /* flags */ PROPERTY_NONE,
          /* classStaticBlock */ null,
          /* tsDecorators */ [],
          key,
          /* value */ allocate,
          { kind: MetadataKind.MNone },
        ),
      );
      if (refIsValid(liftedSetterParam) && expData.sourceIndex === id) {
        const const2 = this.graph.symbols.getConst(expData.importRef);
        if (const2 !== null && const2.kind !== AstSymbolKind.Import) {
          const body = allocSliceFillWith(1, given =>
            Stmt.allocate(
              pinned(new Return(Expr.assign(Expr.initIdentifier(expData.importRef, loc), Expr.initIdentifier(liftedSetterParam, loc)))),
              loc,
            ),
          );
          const args = allocSliceFillWith(1, (given): Pinned<Arg> => {
            const binding = Binding.alloc(pinned(new AstBIdentifier(liftedSetterParam)), loc);
            return new Arg(/* tsDecorators */ [], binding, /* default_ */ null, /* isTypescriptCtorField */ false, {
              kind: MetadataKind.MNone,
            });
          });
          const key = Expr.allocate(pinned(EString.init(alias)), loc);
          const value = Expr.allocate(
            pinned(
              new Arrow(
                args,
                new FnBody(loc, body),
                /* isAsync */ false,
                /* hasRestArg */ false,
                /* preferExpr */ true,
                /* hasReactHooksSuppression */ false,
              ),
            ),
            loc,
          );
          setterProperties.push(
            new AstGProperty(
              /* initializer */ null,
              PropertyKind.Normal,
              /* flags */ PROPERTY_NONE,
              /* classStaticBlock */ null,
              /* tsDecorators */ [],
              key,
              value,
              { kind: MetadataKind.MNone },
            ),
          );
        }
      }
      nsExportSymbolUses.putAssumeCapacity(expData.importRef, useUnscoped(1), autoContextHash_AstRef, autoContextEql_AstRef);
      // Make sure the part that declares the export is included
      const parts = this.topLevelSymbolsToParts(expData.sourceIndex, expData.importRef);
      vecEnsureUnusedCapacity(nsExportDependencies, parts.length);
      for (const partId of parts) {
        // Use a non-local dependency since this is likely from a different
        // file if it came in through an export star
        vecAppendAssumeCapacity(nsExportDependencies, new Dependency(usizeIntoIndexInt(expData.sourceIndex), partId));
      }
    }
    const declaredSymbols = pinned(DeclaredSymbolList.default());
    const exportsRef = multiArrayListItemsExportsRef(this.graph.ast)[id];
    const allExportStmtsLen = bitOf(needsExportsVariable) + bitOf(properties.length !== 0) + bitOf(forceIncludeExportsForEntryPoint);
    // The trailing `allExportStmtsLen` slots of `stmtsSlab`
    // (after the per-export `eat1`s above) are filled below in the order
    // {var exports={}, __export(...), module.exports=__toCommonJS(...)}.
    const allExportStmtsBase = stmtsHead;
    // Prefix this part with "var exports = {}" if this isn't a CommonJS entry point
    if (needsExportsVariable) {
      const decls = pinned(
        vecFromSlice_Decl([new Decl(Binding.alloc(pinned(new AstBIdentifier(exportsRef)), loc), Expr.allocate(EObject.default2(), loc))]),
      );
      const next = Stmt.allocate(pinned(new Local(AstSKind.KVar, decls.moved(), /* isExport */ false, LocalOrigin.Normal)), loc);
      stmtsSlab[stmtsHead] = next;
      stmtsHead++;
      declaredSymbols.append(new DeclaredSymbol(exportsRef, true));
    }
    // "__export(exports, { foo: () => foo })", or for a lifted CommonJS module
    // "__exportCjs(exports, { foo: () => foo }, { foo: (value) => foo = value })"
    let exportRef = REF_NONE;
    if (properties.length !== 0) {
      const isLifted = refIsValid(liftedSetterParam);
      exportRef = this.runtimeFunction(isLifted ? letters("__exportCjs") : this.exportRuntimeFunction());
      const args = pinned(vecInitCapacity<Expr>(2 + bitOf(isLifted)));
      args.push(Expr.initIdentifier(exportsRef, loc));
      args.push(
        Expr.allocate(
          new EObject(
            properties.moved(),
            /* commaAfterSpread */ LOC_EMPTY,
            /* isSingleLine */ false,
            /* isParenthesized */ false,
            /* wasOriginallyMacro */ false,
            /* closeBraceLoc */ LOC_EMPTY,
          ),
          loc,
        ),
      );
      if (isLifted) {
        args.push(
          Expr.allocate(
            new EObject(
              setterProperties.moved(),
              /* commaAfterSpread */ LOC_EMPTY,
              /* isSingleLine */ false,
              /* isParenthesized */ false,
              /* wasOriginallyMacro */ false,
              /* closeBraceLoc */ LOC_EMPTY,
            ),
            loc,
          ),
        );
        declaredSymbols.append(new DeclaredSymbol(liftedSetterParam, true));
      }
      const value = Expr.allocate(
        pinned(
          new Call(
            /* target */ Expr.initIdentifier(exportRef, loc),
            args.moved(),
            /* optionalChain */ null,
            CallKind.AsPrinted,
            /* closeParenLoc */ LOC_EMPTY,
            /* canBeUnwrappedIfUnused */ CallUnwrap.Never,
            /* wasJsxElement */ false,
          ),
        ),
        loc,
      );
      const next = Stmt.allocate(pinned(new SExpr(value, false)), loc);
      stmtsSlab[stmtsHead] = next;
      stmtsHead++;
      // Make sure this file depends on the "__export" symbol
      const parts = this.topLevelSymbolsToPartsForRuntime(exportRef);
      vecEnsureUnusedCapacity(nsExportDependencies, parts.length);
      for (const partIndex of parts) vecAppendAssumeCapacity(nsExportDependencies, new Dependency(INDEX_RUNTIME, partIndex));
      // Make sure the CommonJS closure, if there is one, includes "exports"
      astFlags.value |= FLAGS_USES_EXPORTS_REF;
    }
    // Decorate "module.exports" with the "__esModule" flag to indicate that
    // we used to be an ES module. This is done by wrapping the exports object
    // instead of by mutating the exports object because other modules in the
    // bundle (including the entry point module) may do "import * as" to get
    // access to the exports object and should NOT see the "__esModule" flag.
    // This stays the last statement of the part: `generateCodeForFileInChunkJs`
    // drops it when another entry point's chunk prints this file.
    if (forceIncludeExportsForEntryPoint) {
      const toCommonJsRef = this.runtimeFunction(letters("__toCommonJS"));
      const allocate = Expr.allocate(
        pinned(
          new Dot(
            /* target */ Expr.initIdentifier(this.unboundModuleRef, LOC_EMPTY),
            /* name */ letters("exports"),
            /* nameLoc */ LOC_EMPTY,
            /* optionalChain */ null,
            /* canBeRemovedIfUnused */ false,
            /* callCanBeUnwrappedIfUnused */ CallUnwrap.Never,
            /* isImportPropertyUse */ false,
          ),
        ),
        LOC_EMPTY,
      );
      const target = Expr.initIdentifier(toCommonJsRef, LOC_EMPTY);
      const args = pinned(vecFromSlice([Expr.initIdentifier(exportsRef, LOC_EMPTY)]));
      const next = Stmt.assign(
        allocate,
        Expr.allocate(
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
          LOC_EMPTY,
        ),
      );
      stmtsSlab[stmtsHead] = next;
      stmtsHead++;
    }
    // all must be used
    // No need to generate a part if it'll be empty
    if (allExportStmtsLen > 0) {
      // - we must already have preallocated the parts array
      // - if the parts list is completely empty, we shouldn't have gotten here in the first place
      // Initialize the part that was allocated for us earlier. The information
      // here will be used after this during tree shaking.
      // This can be removed if nothing uses it
      // Make sure this is trimmed if unused even if tree shaking is disabled
      let stmts: Lasting<Stmt[]>;
      if (this.options.outputFormat !== Format.InternalBakeDev) {
        const init = subarray(stmtsSlab, allExportStmtsBase, stmtsHead);
        stmts = init;
      } else {
        stmts = [];
      }
      astParts.room[NAMESPACE_EXPORT_PART_INDEX] = new Part(
        stmts,
        /* scopes */ [],
        /* importRecordIndices */ new Vec<u32>(),
        declaredSymbols.moved(),
        nsExportSymbolUses.moved(),
        /* importSymbolPropertyUses */ null,
        nsExportDependencies.moved(),
        /* canBeRemovedIfUnused */ true,
        /* forceTreeShaking */ true,
        PartTag.None,
      );
      // Pull in the "__export" symbol if it was used
      if (refIsValid(exportRef)) metaFlags.needsExportSymbolFromRuntime = true;
    }
  }

  computeDataForSourceMap(): void {
    const reachable = this.graph.reachableFiles.all();
    // line offsets block sooner and are faster to compute, so we should schedule those first
    const batch = pinned(createBatch(this.sourceMaps.lineOffsets, this.bundle, reachable));
    batch.push(createBatch_OptionVecU8AstAlloc(this.sourceMaps.quotedContents, this.bundle, reachable));
    threadPoolSchedule(batch);
  }

  /** Ends the borrow of the bundle. */
  intoGraph(): LinkerGraph {
    "use inline";
    try {
      return this.graph.moved();
    } finally {
      dropLinkerContext(this);
    }
  }

  processHtmlImportFiles(log: Log): void {
    const parseGraph = this.bundle.graph;
    const serverSourceIndices = parseGraph.htmlImports;
    let isPageMissing: boolean = false;
    if (serverSourceIndices.length !== 0) {
      const actualRef = this.graph.runtimeFunction(letters("__jsonParse"));
      const sources = multiArrayListItemsSource(parseGraph.inputFiles);
      const browserPaths = parseGraph.buildGraphs[Target.Browser];
      for (const htmlImport of serverSourceIndices.all()) {
        const path = sources[htmlImport].path;
        const sourceIndex = browserPaths.getPath(path);
        if (sourceIndex === null) {
          const source = sources[htmlImport];
          log.addErrorFmt<Pinned<Source> | null>(
            source,
            LOC_EMPTY,
            `${displayed(quote(path.pretty))} is imported as an HTML page, but the browser build did not bundle it`,
          );
          isPageMissing = true;
          continue;
        }
        this.graph.htmlSourceIndices.push(sourceIndex);
        // S.LazyExport is a call to __jsonParse. Each accessor returns
        // `Option`; `.unwrap()` panics on shape mismatch.
        const data = multiArrayListItemsParts(this.graph.ast)[htmlImport].room[1].stmts[0].data;
        const data2 = data.kind === AstStmtDataKind.SLazyExport ? data.value : null;
        const originalRef = dataEImportIdentifier(storeRefAsPtr<Pinned<Call>>(dataECall(data2!.value)!)!.target.data)!;
        // Make the __jsonParse in that file point to the __jsonParse in the runtime chunk.
        const symbol = this.graph.symbol(originalRef);
        symbol.link = actualRef;
        // When --splitting is enabled, we have to make sure we import the __jsonParse function.
        this.graph.generateSymbolImportAndUse(htmlImport, 1, actualRef, 1, INDEX_RUNTIME);
      }
    }
    if (isPageMissing) throw new ThrownLinkError(LinkError.BuildFailed);
  }

  /** The side of the output file of `chunk`. */
  chunkSide(chunk: Pinned<BundlerChunkChunk>): Side {
    if (chunk.content.kind === ContentKind.Css || (chunk.flags & FLAGS_IS_BROWSER_CHUNK_FROM_SERVER_BUILD) !== 0) return Side.Client;
    if (multiArrayListItemsTarget(this.graph.ast)[int(chunk.entryPoint & 0xffffffffn)] === Target.Browser) return Side.Client;
    return Side.Server;
  }

  /** The output kind of the output file of `chunk`. */
  chunkOutputKind(chunk: Pinned<BundlerChunkChunk>): OutputKind {
    if (chunk.content.kind === ContentKind.Css) return OutputKind.Asset;
    if (entryPointIsEntryPoint(chunk.entryPoint))
      return kindOutputKind(multiArrayListItemsEntryPointKind(this.graph.files)[int(chunk.entryPoint & 0xffffffffn)]);
    return OutputKind.Chunk;
  }

  /**
   * Whether `chunk` is one that bytecode (and, in an executable, module info) is made for. The output file list
   * counts those files with this before they are made (`OutputFileList.calculateOutputFileListCapacity`).
   */
  chunkGetsBytecode(chunk: Pinned<BundlerChunkChunk>): boolean {
    // The CSS chunk of a JavaScript entry point has that entry point's loader.
    const loader = entryPointIsEntryPoint(chunk.entryPoint)
      ? multiArrayListItemsLoader(this.bundle.graph.inputFiles)[int(chunk.entryPoint & 0xffffffffn)]
      : Loader.Js;
    return contentIsJavascript(chunk.content) && loaderIsJavascriptLike(loader);
  }

  link(log: Log): Lasting<Pinned<BundlerChunkChunk>[]> {
    "use noinline";
    if (this.options.sourceMaps !== SourceMapOption.None) this.computeDataForSourceMap();
    this.processHtmlImportFiles(log);
    // Validate top-level await for all files first.
    if (this.bundle.hasAnyTopLevelAwaitModules) {
      const inputFiles = multiArrayListItemsSource(this.bundle.graph.inputFiles);
      const cssAsts = this.bundle.graph.cssAsts;
      const ast = pinned(bundledAstMultiArrayListSplitMut(this.graph.ast));
      const importRecordsList = ast.importRecords;
      const flags = multiArrayListItemsFlagsMut(this.graph.meta);
      const filesLen = this.graph.files.len;
      const importRecordsLen = importRecordsList.length;
      // Process all files in source index order, like esbuild does
      let sourceIndex: u32 = 0;
      while (sourceIndex < filesLen) {
        // Skip runtime
        if (sourceIndex === INDEX_RUNTIME) {
          sourceIndex = (sourceIndex + 1) >>> 0;
          continue;
        }
        // Skip if not a JavaScript AST
        if (sourceIndex >= importRecordsLen) {
          sourceIndex = (sourceIndex + 1) >>> 0;
          continue;
        }
        // Skip CSS files
        if ((sourceIndex < cssAsts.length ? cssAsts.room[sourceIndex] : null) !== null) {
          sourceIndex = (sourceIndex + 1) >>> 0;
          continue;
        }
        LinkerContext.validateTla(log, sourceIndex, ast.topLevelAwaitKeyword, ast.tlaCheck, inputFiles, flags, importRecordsList);
        sourceIndex = (sourceIndex + 1) >>> 0;
      }
      // after validation propagate async through all importers.
      viaBundlerError(() => this.graph.propagateAsyncDependencies());
    }
    viaScanImportsAndExportsError(() => scanImportsAndExports(this, log));
    // Stop now if there were errors
    if (log.hasErrors()) throw new ThrownLinkError(LinkError.BuildFailed);
    this.treeShakingAndCodeSplitting();
    const chunks = viaBundlerError(() => computeChunks(this, log));
    if (log.hasErrors()) throw new ThrownLinkError(LinkError.BuildFailed);
    computeCrossChunkDependencies(this, chunks);
    this.graph.symbols.followAll();
    return chunks;
  }

  treeShakingAndCodeSplitting(): void {
    // Size the per-file part-liveness bitsets now that `scanImportsAndExports`
    // has finished pushing wrapper / entry-point parts.
    const loaders = multiArrayListItemsLoader(this.bundle.graph.inputFiles);
    const partsCol = multiArrayListItemsParts(this.graph.ast);
    const partsLive = pinned(roomy<AutoBitSet>(partsCol.length));
    for (let i = 0; i < partsCol.length; i++) {
      const parts = partsCol[i];
      let bits = autoBitSetInitEmpty(parts.length);
      // The HTML loader's `ParseTask` builds its synthetic part 1 already
      // live (so the JS-chunk visitor follows every embedded import record).
      // `markFileLiveForTreeShaking` short-circuits for HTML and never
      // walks its parts, so seed the bit here to preserve the old
      // `Part::is_live = true` initializer.
      if (i < loaders.length && loaders[i] === Loader.Html && parts.length > 1) bits = autoBitSetSet(bits, 1);
      partsLive.push(copyAutoBitSet(bits));
    }
    this.graph.partsLive.become(partsLive);
    const entryPointsLen = this.graph.entryPoints.len;
    const worklist = pinned(new Vec<TreeShakeWork>());
    // Tree shaking: Each entry point marks all files reachable from itself.
    // `import()` targets are marked live from the live part that holds
    // the `import()` instead (see `markPartLiveStep`).
    const rootDynamicImports = !this.options.treeShaking;
    for (let i = 0; i < entryPointsLen; i++) {
      const entryPoint = linkerGraphMultiArrayListItemsSourceIndex(this.graph.entryPoints)[i];
      if (!rootDynamicImports && multiArrayListItemsEntryPointKind(this.graph.files)[entryPoint] === LinkerGraphKind.DynamicImport)
        continue;
      this.markFileLiveForTreeShaking(worklist, entryPoint);
    }
    if (this.modulePreload()) this.markPreloadEntries(worklist);
    const fileEntryBits = multiArrayListItemsEntryBitsMut(this.graph.files);
    // AutoBitSet needs to be initialized if it is dynamic
    // assert that the tag is correct
    if (autoBitSetNeedsDynamic(entryPointsLen)) {
      for (let i = 0; i < fileEntryBits.length; i++) {
        const next = autoBitSetInitEmpty(entryPointsLen);
        fileEntryBits[i] = next;
      }
    } else if (fileEntryBits.length !== 0) {
    }
    const queue = pinned(VecDeque.default<u32>());
    const each: LoadedFiles = { kind: LoadedFilesKind.Unasked };
    const loadedFiles = pinned(vecOf(madeTimes(this.graph.files.len, () => cloneLoadedFiles(each))));
    // Code splitting: Determine which entry points can reach which files. This
    // has to happen after tree shaking because there is an implicit dependency
    // between live parts within the same file. All liveness has to be computed
    // first before determining which entry points can reach which files.
    for (let i = 0; i < entryPointsLen; i++) {
      const entryPoint = linkerGraphMultiArrayListItemsSourceIndex(this.graph.entryPoints)[i];
      this.markFileReachableForCodeSplitting(queue, loadedFiles.all(), entryPoint, i);
    }
  }

  generateJsRenamer(chunk: Pinned<BundlerChunkChunk>): void {
    using worker = pinned(Worker.get(this.bundle));
    if (chunk.content.kind === ContentKind.Javascript) {
      chunk.renamer = unfailing(() => renameSymbolsInChunk(this, chunk), ThrownBundlerErrorError);
    }
  }

  renamerForChunk(chunk: Pinned<BundlerChunkChunk>): Renamer {
    const renamer = chunk.renamer;
    switch (renamer.kind) {
      case ChunkRenamerKind.None:
        unreachable();
      case ChunkRenamerKind.Number:
        return renamer.value.asRenamer(this.graph.symbols, this.crossChunkNames);
      case ChunkRenamerKind.Minify:
        return renamer.value.asRenamer(this.graph.symbols);
    }
  }

  /**
   * Second half of the minifying renamer under code splitting: names every
   * slot `assign_cross_chunk_names` did not pin. Writes `chunk.renamer` only.
   */
  static finishJsRenamer(chunk: Pinned<BundlerChunkChunk>): void {
    const renamer = chunk.renamer;
    if (renamer.kind === ChunkRenamerKind.Minify) {
      // Only allocation can fail here.
      handleOom_UnitJsPrinterErrorError(renamer.value.finish());
    }
  }

  /**
   * The relative path from the chunk directory to a file source, as written
   * into the source map's `sources` array. `sources` entries are URLs, so the
   * host separator is normalized to `/` (the invariant `Path.pretty` holds).
   */
  static sourceMapRelativePath(chunkAbsDir: Bytes, sourceAbsPath: Bytes): GenericPath<Pinned<HeapBackend>> {
    return GenericPath.relative(chunkAbsDir, sourceAbsPath).intoPortable();
  }

  generateSourceMapForChunk(
    isolatedHash: u64,
    worker: Worker,
    results: Pinned<MultiArrayListCompileResultForSourceMap>,
    chunkAbsDir: Bytes,
    canHaveShifts: boolean,
  ): SourceMapPieces {
    const j = StringJoiner.default();
    const sources = multiArrayListItemsSource(this.bundle.graph.inputFiles);
    const quotedSourceMapContents = multiArrayListItemsQuotedSourceContents(this.graph.files);
    // Entries in `results` do not 1:1 map to source files, the mapping
    // is actually many to one, where a source file can have multiple chunks
    // in the sourcemap.
    //
    // This hashmap is going to map:
    //    `sourceIndex` (per compilation) in a chunk
    //   -->
    //    Which source index in the generated sourcemap, referred to
    //    as the "mapping source index" within this function to be distinct.
    const sourceIdMap = pinned(ArrayHashMap.new<u32, i32, AutoContext, typeof AutoContext>(AutoContext));
    const sourceIndices = bundleV2MultiArrayListItemsSourceIndex(results);
    j.pushStatic(letters('{\n  "version": 3,\n  "sources": ['));
    if (sourceIndices.length !== 0) {
      const index = sourceIndices[0];
      const path = sources[index].path;
      sourceIdMap.putNoClobberU32(index, 0);
      let relPathStorage: Pinned<GenericPath<Pinned<HeapBackend>>>;
      // Note: the relative path lives in a local owned buffer
      // (drops at scope exit).
      let pretty: Bytes;
      if (path.isFile()) {
        relPathStorage = LinkerContext.sourceMapRelativePath(chunkAbsDir, path.text);
        pretty = relPathStorage.asSlice();
      } else {
        pretty = path.pretty;
      }
      const quoteBuf = MutableString.init(pretty.length + 2);
      const result = quoteForJson(pretty, quoteBuf, false);
      let e: ThrownJsPrinterErrorError;
      if (result instanceof ThrownJsPrinterErrorError) {
        e = result;
        throw new ThrownBundlerErrorError(errorFromJsPrinterErrorError(e.error));
      }
      // `toDefaultOwned` moves the buffer into the joiner
      // (joiner owns it until `done`).
      j.pushOwned(quoteBuf.toDefaultOwned());
      let nextMappingSourceIndex: i32 = 1;
      for (let i = 1; i < sourceIndices.length; i++) {
        const index = sourceIndices[i];
        const gop = pinned(sourceIdMap.getOrPutI32(index));
        if (gop.foundExisting) continue;
        aim<i32>(gop.valuePtr, nextMappingSourceIndex);
        nextMappingSourceIndex = (nextMappingSourceIndex + 1) | 0;
        const path = sources[index].path;
        let relPathStorage: Pinned<GenericPath<Pinned<HeapBackend>>>;
        let pretty: Bytes;
        if (path.isFile()) {
          relPathStorage = LinkerContext.sourceMapRelativePath(chunkAbsDir, path.text);
          pretty = relPathStorage.asSlice();
        } else {
          pretty = path.pretty;
        }
        const quoteBuf2 = MutableString.init(pretty.length + ", ".length + 2);
        quoteBuf2.appendAssumeCapacity(letters(", "));
        const result = quoteForJson(pretty, quoteBuf2, false);
        let e: ThrownJsPrinterErrorError;
        if (result instanceof ThrownJsPrinterErrorError) {
          e = result;
          throw new ThrownBundlerErrorError(errorFromJsPrinterErrorError(e.error));
        }
        j.pushOwned(quoteBuf2.toDefaultOwned());
      }
    }
    j.pushStatic(letters('],\n  "sourcesContent": ['));
    const sourceIndicesForContents = sourceIdMap.getKeys();
    if (sourceIndicesForContents.length !== 0) {
      j.pushStatic(letters("\n    "));
      const buf = quotedSourceMapContents[sourceIndicesForContents[0]];
      j.pushStatic(buf !== null ? buf.bytes() : NOTHING);
      for (let i = 1; i < sourceIndicesForContents.length; i++) {
        const index = sourceIndicesForContents[i];
        j.pushStatic(letters(",\n    "));
        const quotedSourceMapContent = quotedSourceMapContents[index];
        j.pushStatic(quotedSourceMapContent !== null ? quotedSourceMapContent.bytes() : NOTHING);
      }
    }
    j.pushStatic(letters('\n  ],\n  "mappings": "'));
    const mappingStart = j.len;
    let prevEndState: Pinned<SourceMapState> = SourceMapState.default();
    let prevColumnOffset: i32 = 0;
    const sourceMapChunks = multiArrayListItemsSourceMapChunk(results);
    const offsets = multiArrayListItemsGeneratedOffset(results);
    const count = Math.min(sourceMapChunks.length, offsets.length);
    const count2 = Math.min(count, sourceIndices.length);
    for (let i = 0; i < count2; i++) {
      const chunk = sourceMapChunks[i];
      const offset = offsets[i];
      const currentSourceIndex = sourceIndices[i];
      // the pass above during printing of "sources" must add the index
      const mappingSourceIndex = sourceIdMap.getU32(currentSourceIndex)!;
      const startState = pinned(
        new SourceMapState(
          /* generatedLine */ offset.lines,
          /* generatedColumn */ offset.columns,
          mappingSourceIndex,
          /* originalLine */ 0,
          /* originalColumn */ 0,
        ),
      );
      if (offset.lines === 0) startState.generatedColumn = (startState.generatedColumn + prevColumnOffset) | 0;
      const result = appendSourceMapChunk(j, prevEndState, startState, chunk.buffer.list.bytes());
      let e: ThrownSourcemapErrorError;
      if (result instanceof ThrownSourcemapErrorError) {
        e = result;
        throw new ThrownBundlerErrorError(errorFromSourcemapErrorError(e.error));
      }
      prevEndState = chunk.endState.copy();
      prevEndState.sourceIndex = mappingSourceIndex;
      prevColumnOffset = chunk.finalGeneratedColumn;
      if (prevEndState.generatedLine === 0) {
        prevEndState.generatedColumn = (prevEndState.generatedColumn + startState.generatedColumn) | 0;
        prevColumnOffset = (prevColumnOffset + startState.generatedColumn) | 0;
      }
    }
    const mappingEnd = j.len;
    if (SOURCE_MAP_DEBUG_ID) {
      j.pushStatic(letters('",\n  "debugId": "'));
      const buf = pinned(new Buf());
      buf.addText(formatted(f => debugIDFormatterFmt(isolatedHash, f)));
      j.pushOwned(buf.bytes());
      j.pushStatic(letters('",\n  "names": []\n}'));
    } else {
      j.pushStatic(letters('",\n  "names": []\n}'));
    }
    const done = j.done();
    const pieces = pinned(SourceMapPieces.init());
    if (canHaveShifts) {
      pieces.prefix.add(done.subarray(0, mappingStart));
      pieces.mappings.add(done.subarray(mappingStart, mappingEnd));
      pieces.suffix.add(done.subarray(mappingEnd));
    } else {
      // No shifts → `finalize()` returns `prefix` verbatim. Move the
      // joined buffer instead of allocating a fresh `Vec` and memcpying
      // it; for the bundled three.js x100 case the source map JSON is
      // ~300 MB, so this alloc+copy was ~20% of the build.
      pieces.prefix.become(Buf.of(done));
    }
    return pieces.moved();
  }

  generateIsolatedHash(chunk: Pinned<BundlerChunkChunk>): u64 {
    const hasher = pinned(ContentHasher.default());
    // Mix the file names and part ranges of all of the files in this chunk into
    // the hash. Objects that appear identical but that live in separate files or
    // that live in separate parts in the same file must not be merged. This only
    // needs to be done for JavaScript files, not CSS files.
    const content = chunk.content;
    if (content.kind === ContentKind.Javascript) {
      const js = content.value;
      const sources = multiArrayListItemsSource(this.bundle.graph.inputFiles);
      for (const partRange of js.partsInChunkInOrder) {
        const source = sources[partRange.sourceIndex];
        // Relative with "/" separators, or the key of an in-memory file.
        const filePath = source.path.isFile() ? source.path.pretty : source.path.text;
        // Include the path namespace in the hash
        hasher.write(source.path.namespace);
        // Then include the file path
        hasher.write(filePath);
        // Then include the part range
        hasher.writeInts([partRange.partIndexBegin, partRange.partIndexEnd]);
      }
    }
    // Hash the output path template as part of the content hash because we want
    // any import to be considered different if the import's output path has changed.
    hasher.write(chunk.template.data);
    const publicPath = this.optionsForChunk(chunk).publicPath;
    // Also hash the public path. If provided, this is used whenever files
    // reference each other such as cross-chunk imports, asset file references,
    // and source map comments. We always include the hash in all chunks instead
    // of trying to figure out which chunks will include the public path for
    // simplicity and for robustness to code changes in the future.
    if (publicPath.length !== 0) hasher.write(publicPath);
    // Include the generated output content in the hash. This excludes the
    // randomly-generated import paths (the unique keys) and only includes the
    // data in the spans between them.
    const intermediateOutput = chunk.intermediateOutput;
    switch (intermediateOutput.kind) {
      case IntermediateOutputKind.Pieces: {
        const pieces = intermediateOutput.value.slice();
        for (let from = 0, to = 0; from < pieces.length; from = to) {
          let length: usize = 0;
          do length += pieces[to++].data.length;
          while (to < pieces.length && pieces[to - 1].query === QUERY_NONE);
          hasher.writeLength(length);
          for (let i = from; i < to; i++) hasher.writeMore(pieces[i].data);
        }
        break;
      }
      case IntermediateOutputKind.Joiner: {
        const joiner = intermediateOutput.value;
        for (const node of joiner.nodes.all()) {
          const slice = nodeSlice(node);
          hasher.write(slice);
        }
        break;
      }
      case IntermediateOutputKind.Empty:
        break;
    }
    // Also include the source map data in the hash. The source map is named the
    // same name as the chunk name for ease of discovery. So we want the hash to
    // change if the source map data changes even if the chunk data doesn't change.
    // Otherwise the output path for the source map wouldn't change and the source
    // map wouldn't end up being updated.
    //
    // Note that this means the contents of all input files are included in the
    // hash because of "sourcesContent", so changing a comment in an input file
    // can now change the hash of the output file. This only happens when you
    // have source maps enabled (and "sourcesContent", which is on by default).
    //
    // The generated positions in the mappings here are in the output content
    // *before* the final paths have been substituted. This may seem weird.
    // However, I think this shouldn't cause issues because a) the unique key
    // values are all always the same length so the offsets are deterministic
    // and b) the final paths will be folded into the final hash later.
    hasher.write(chunk.outputSourceMap.prefix.bytes());
    hasher.write(chunk.outputSourceMap.mappings.bytes());
    hasher.write(chunk.outputSourceMap.suffix.bytes());
    return hasher.digest();
  }

  static validateTla(
    log: Log,
    sourceIndex: u32,
    tlaKeywords: Lasting<Range[]>,
    tlaChecks: Lasting<TlaCheck[]>,
    inputFiles: Lasting<Pinned<Source>[]>,
    metaFlags: Lasting<Pinned<LinkerGraphFlags>[]>,
    astImportRecords: Lasting<Pinned<Vec<Pinned<ImportRecord>>>[]>,
  ): void {
    // Explicit-stack postorder DFS (was per-edge recursive). `Enter`
    // seeds a file and queues each followed import paired with an
    // `AfterChild` resume point; that resume reads the child's completed
    // `tlaChecks` entry. `Leave` sets the async flag once all children
    // are settled. Successors are pushed in pop order then the tail is
    // reversed so LIFO pop reproduces the original recursion order.
    if (tlaChecks[sourceIndex].depth !== 0) return;
    const stack = pinned(vecOf<Frame>([{ kind: FrameKind.Enter, value: sourceIndex }]));
    while (stack.length > 0) {
      const frame = stack.pop();
      switch (frame.kind) {
        case FrameKind.Enter: {
          const sourceIndex = frame.value;
          if (tlaChecks[sourceIndex].depth !== 0) continue;
          tlaChecks[sourceIndex] = tlaChecks[sourceIndex].withDepth(1);
          if (tlaKeywords[sourceIndex].len > 0) tlaChecks[sourceIndex] = tlaChecks[sourceIndex].withParent(sourceIndex);
          const mark = stack.length;
          const all = astImportRecords[sourceIndex].all();
          for (let importRecordIndex = 0; importRecordIndex < all.length; importRecordIndex++) {
            const record = all[importRecordIndex];
            if (
              indexIsValid(record.sourceIndex) &&
              (record.kind === ImportKind.Require || (record.kind as ImportKind) === ImportKind.Stmt)
            ) {
              stack.push({ kind: FrameKind.Enter, value: record.sourceIndex });
              stack.push({ kind: FrameKind.AfterChild, sourceIndex, importRecordIndex });
            }
          }
          stack.push({ kind: FrameKind.Leave, value: sourceIndex });
          reversePart(stack.room, mark, stack.length);
          break;
        }
        case FrameKind.Leave: {
          const sourceIndex = frame.value;
          // Make sure that if we wrap this module in a closure, the closure is also
          // async. This happens when you call "import()" on this module and code
          // splitting is off.
          if (indexIsValid(indexInit<u32>(tlaChecks[sourceIndex].parent))) metaFlags[sourceIndex].isAsyncOrHasAsyncDependency = true;
          break;
        }
        case FrameKind.AfterChild: {
          const { sourceIndex, importRecordIndex } = frame;
          const record = astImportRecords[sourceIndex].room[importRecordIndex];
          const parent = tlaChecks[record.sourceIndex];
          if (indexIsInvalid(indexInit<u32>(parent.parent))) continue;
          // Follow any import chains
          if (
            record.kind === ImportKind.Stmt &&
            (indexIsInvalid(indexInit<u32>(tlaChecks[sourceIndex].parent)) || parent.depth < tlaChecks[sourceIndex].depth)
          ) {
            tlaChecks[sourceIndex] = tlaChecks[sourceIndex].withDepth((parent.depth + 1) >>> 0);
            tlaChecks[sourceIndex] = tlaChecks[sourceIndex].withParent(record.sourceIndex);
            tlaChecks[sourceIndex] = tlaChecks[sourceIndex].withImportRecordIndex(importRecordIndex);
            continue;
          }
          // Require of a top-level await chain is forbidden
          if (record.kind === ImportKind.Require) {
            const notes = pinned(new Vec<AstData>());
            let tlaPrettyPath = NOTHING;
            let otherSourceIndex: u32 = record.sourceIndex;
            // Build up a chain of notes for all of the imports
            for (;;) {
              const parentResultTlaKeyword = tlaKeywords[otherSourceIndex];
              const parentTlaCheck = tlaChecks[otherSourceIndex];
              const parentSourceIndex = otherSourceIndex;
              if (parentResultTlaKeyword.len > 0) {
                const source = inputFiles[otherSourceIndex];
                tlaPrettyPath = source.path.pretty;
                const text = pinned(new Buf());
                text.addText("The top-level await in ");
                addAsUtf8(text, tlaPrettyPath);
                text.addText(" is here:");
                const text2: Cow<Bytes, Pinned<Buf>> = { kind: CowKind.Owned, value: text };
                const location = Location.initOrNull(source, parentResultTlaKeyword);
                notes.push(new AstData(text2, location));
                break;
              }
              if (!indexIsValid(indexInit<u32>(parentTlaCheck.parent))) {
                notes.push(new AstData({ kind: CowKind.Borrowed, value: letters("unexpected invalid index") }, null));
                break;
              }
              otherSourceIndex = parentTlaCheck.parent;
              const text = pinned(new Buf());
              text.addText("The file ");
              addAsUtf8(text, inputFiles[parentSourceIndex].path.pretty);
              text.addText(" imports the file ");
              addAsUtf8(text, inputFiles[otherSourceIndex].path.pretty);
              text.addShort(0x3a6572656820n, 6);
              const text2: Cow<Bytes, Pinned<Buf>> = { kind: CowKind.Owned, value: text };
              const location = Location.initOrNull(
                inputFiles[parentSourceIndex],
                astImportRecords[parentSourceIndex].room[tlaChecks[parentSourceIndex].importRecordIndex].range,
              );
              notes.push(new AstData(text2, location));
            }
            const source = inputFiles[sourceIndex];
            const importedPrettyPath = source.path.pretty;
            const text = pinned(new Buf());
            if (isSame(importedPrettyPath, tlaPrettyPath)) {
              text.addText('This require call is not allowed because the imported file "');
              addAsUtf8(text, importedPrettyPath);
              text.addText('" contains a top-level await');
            } else {
              text.addText('This require call is not allowed because the transitive dependency "');
              addAsUtf8(text, tlaPrettyPath);
              text.addText('" contains a top-level await');
            }
            log.addRangeErrorWithNotes(source, record.range, text, notes.all());
          }
          break;
        }
      }
    }
  }

  shouldRemoveImportExportStmt(
    stmts: Pinned<StmtList>,
    loc: Loc,
    namespaceRef: AstRef,
    importRecordIndex: u32,
    ast: Pinned<BundledAst>,
  ): boolean {
    const record = ast.importRecords.room[importRecordIndex];
    // Barrel optimization: deferred import records should be dropped
    if ((record.flags & FLAGS_IS_UNUSED) !== 0) return true;
    // Is this an external import?
    if (!indexIsValid(record.sourceIndex)) {
      // Keep the "import" statement if import statements are supported
      if (formatKeepEs6ImportExportSyntax(this.options.outputFormat)) return false;
      // Otherwise, replace this statement with a call to "require()"
      const decls = pinned(
        vecFromSlice_Decl([
          new Decl(
            Binding.alloc(pinned(new AstBIdentifier(namespaceRef)), loc),
            Expr.init(new RequireString(importRecordIndex, 0xffffffff), loc, ownIntoDataStore),
          ),
        ]),
      );
      stmts.insideWrapperPrefix.appendNonDependency(
        Stmt.alloc(pinned(new Local(AstSKind.KVar, decls.moved(), /* isExport */ false, LocalOrigin.Normal)), record.range.loc),
      );
      return true;
    }
    // We don't need a call to "require()" if this is a self-import inside a
    // CommonJS-style module, since we can just reference the exports directly.
    if (ast.exportsKind === ExportsKind.Cjs && refEql(this.graph.symbols.follow(namespaceRef), ast.exportsRef)) return true;
    const otherFlags = pinned(linkerGraphMultiArrayListItemsFlags(this.graph.meta)[record.sourceIndex].copy());
    switch (otherFlags.wrap) {
      case WrapKind.None:
        break;
      case WrapKind.Cjs: {
        // Replace the statement with a call to "require()" since the other module is CJS-wrapped
        const decls = pinned(
          vecFromSlice_Decl([
            new Decl(
              Binding.alloc(pinned(new AstBIdentifier(namespaceRef)), loc),
              Expr.init(new RequireString(importRecordIndex, 0xffffffff), loc, ownIntoDataStore),
            ),
          ]),
        );
        stmts.insideWrapperPrefix.appendNonDependency(
          Stmt.alloc(pinned(new Local(AstSKind.KVar, decls.moved(), /* isExport */ false, LocalOrigin.Normal)), loc),
        );
        break;
      }
      default: {
        // Ignore this file if it's not included in the bundle. This can happen for
        // wrapped ESM files but not for wrapped CommonJS files because we allow
        // tree shaking inside wrapped ESM files.
        if (!this.graph.filesLive.isSet(record.sourceIndex)) return true;
        const wrapperRef = multiArrayListItemsWrapperRef(this.graph.ast)[record.sourceIndex];
        if (refIsEmpty(wrapperRef)) return true;
        // Replace the statement with a call to "init()"
        const initCall = Expr.init(
          pinned(
            new Call(
              /* target */ Expr.initIdentifier(wrapperRef, loc),
              /* args */ astAllocVec<Expr>(),
              /* optionalChain */ null,
              CallKind.AsPrinted,
              /* closeParenLoc */ LOC_EMPTY,
              /* canBeUnwrappedIfUnused */ CallUnwrap.Never,
              /* wasJsxElement */ false,
            ),
          ),
          loc,
          ownIntoDataStore,
        );
        if (otherFlags.isAsyncOrHasAsyncDependency) stmts.insideWrapperPrefix.appendAsyncDependency(initCall, this.promiseAllRuntimeRef);
        else stmts.insideWrapperPrefix.appendSyncDependency(initCall);
        break;
      }
    }
    return true;
  }

  printCodeForFileInChunkJs(
    r: Renamer,
    writer: Pinned<BufferWriter>,
    outStmts: Lasting<Stmt[]>,
    ast: Pinned<BundledAst>,
    flags: Pinned<LinkerGraphFlags>,
    toEsmRef: AstRef,
    toCommonjsRef: AstRef,
    runtimeRequireRef: AstRef | null,
    sourceIndex: Index,
    source: Pinned<Source>,
    moduleInfo: Pinned<ModuleInfo> | null,
  ): PrintResult {
    const partsToPrint = pinned(
      new Part(
        outStmts,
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
    );
    // TODO: IIFE
    // .const_values = c.graph.const_values,
    // use unbounded global
    const all = ast.dynamicImportAliases.getValues<DynamicImportUse, Vec<DynamicImportUse>, DynamicImportUse>();
    const outputFormat = this.options.outputFormat;
    const indent = Indentation.default();
    const commonjsNamedExportsRef = ast.exportsRef;
    const commonjsModuleRef = (ast.flags & FLAGS_USES_MODULE_REF) === FLAGS_USES_MODULE_REF ? ast.moduleRef : REF_NONE;
    const commonjsNamedExportsDeoptimized = flags.wrap === WrapKind.Cjs;
    const commonjsModuleExportsAssignedDeoptimized = (ast.flags & FLAGS_COMMONJS_MODULE_EXPORTS_ASSIGNED_DEOPTIMIZED) !== 0;
    const hasDynamicImportItems = all.some(x => x.items.length !== 0);
    const { minifyWhitespace, minifySyntax } = this.options;
    const inputModuleType = ast.moduleType;
    const { outputFormat: moduleType, emitDceAnnotations: printDceAnnotations } = this.options;
    const modulePreloadRef = this.modulePreload() ? this.preloadRuntimeRef : REF_NONE;
    const requireRef = outputFormat === Format.Cjs ? null : runtimeRequireRef;
    const requireOrImportMetaSource: RequireOrImportMetaSource = new LinkerContextAsRequireOrImportMetaSource(this);
    const lineOffsetTables = multiArrayListItemsLineOffsetTable(this.graph.files)[sourceIndex];
    const target = this.options.target;
    const hmrRef = this.options.outputFormat === Format.InternalBakeDev ? ast.wrapperRef : REF_NONE;
    const inputFilesForDevServer =
      this.options.outputFormat === Format.InternalBakeDev ? multiArrayListItemsSource(this.bundle.graph.inputFiles) : null;
    const printOptions = pinned(
      new Options(
        /* bundling */ true,
        toCommonjsRef,
        toEsmRef,
        modulePreloadRef,
        requireRef,
        /* importMetaRef */ REF_NONE,
        hmrRef,
        indent,
        /* sourceMapHandler */ null,
        /* internalSourceMap */ false,
        target,
        moduleInfo,
        inputFilesForDevServer,
        ast.commonjsNamedExports,
        commonjsNamedExportsDeoptimized,
        commonjsModuleExportsAssignedDeoptimized,
        commonjsNamedExportsRef,
        commonjsModuleRef,
        minifyWhitespace,
        /* minifyIdentifiers */ false,
        minifySyntax,
        printDceAnnotations,
        /* codeCoverage */ false,
        /* inlineRequireAndImportErrors */ true,
        /* hasRunSymbolRenamer */ true,
        requireOrImportMetaSource,
        inputModuleType,
        moduleType,
        this.graph.tsEnums,
        this.graph.importMemberBindings,
        hasDynamicImportItems,
        /* hasDeferredRequires */ false,
        lineOffsetTables,
        this.mangledProps,
      ),
    );
    writer.buffer.reset();
    // Note: `BufferWriter` isn't `Clone`/`Default`; move it through
    // `mem::replace` with a freshly-initialized writer.
    const old = pinned(writer.moved());
    writer.become(BufferWriter.init());
    const printer = pinned(Writer.init(old));
    const printerAst = ast.asPrinterView();
    const enableSourceMaps = this.options.sourceMaps !== SourceMapOption.None && !indexIsRuntime(sourceIndex);
    const result = enableSourceMaps
      ? printWithWriter(printer, ast.target, printerAst, source, printOptions, ast.importRecords.all(), [partsToPrint], r, true)
      : printWithWriter(printer, ast.target, printerAst, source, printOptions, ast.importRecords.all(), [partsToPrint], r, false);
    // `defer writer.* = printer.ctx;`
    writer.become(printer.ctx);
    return result;
  }

  mangleLocalCss(): void {
    if (this.bundle.hasAnyCssLocalsAt[0] === 0) return;
    const allCssAsts = this.bundle.graph.cssAsts;
    const allSymbols = multiArrayListItemsSymbols(this.graph.ast);
    const allSources = multiArrayListItemsSource(this.bundle.graph.inputFiles);
    // Collect all local css names
    const localCssNames = pinned(HashMap.new<AstRef, true, typeof OfAutoHashContext3>(OfAutoHashContext3));
    const all = allCssAsts.all();
    for (let sourceIndex = 0; sourceIndex < all.length; sourceIndex++) {
      const maybeCssAst = all[sourceIndex];
      if (maybeCssAst !== null) {
        if (maybeCssAst.localScope.inner.count() === 0) continue;
        const symbols = allSymbols[sourceIndex];
        const symbols2 = symbols.all();
        for (let innerIndex = 0; innerIndex < symbols2.length; innerIndex++) {
          const symbol_ = symbols2[innerIndex];
          let symbol = symbol_;
          if (symbol.kind === AstSymbolKind.LocalCss) {
            let ref = newRef(innerIndex, sourceIndex, RefTag.Symbol);
            while (symbol.hasLink()) {
              ref = symbol.link;
              symbol = allSymbols[refSourceIndex(ref)].room[refInnerIndex(ref)];
            }
            const entry = localCssNames.getOrPutTrue(ref);
            if (entry.foundExisting) continue;
            const source = allSources[refSourceIndex(ref)];
            const originalName = symbol.originalName;
            // The hash itself is short-lived; use a scratch bump.
            const finalGeneratedName = scopedName(source.path.pretty, originalName);
            // The map owns its boxed values (freed with `mangledProps`).
            this.mangledProps.put(ref, finalGeneratedName, autoContextHash_AstRef, autoContextEql_AstRef);
          }
        }
      }
    }
  }

  /**
   * Each chunk's final content hash: its own isolated hash (plus the
   * asset paths its output pieces reference) and that of every chunk it
   * transitively reaches through cross-chunk imports or output pieces, so a
   * change anywhere below a chunk renames it. Cycles are fine: reachability
   * is a fixpoint over bitsets, and each chunk digests its own hash first,
   * then the rest of its closure in chunk order (so two chunks that reach
   * each other still differ).
   *
   * The width is the template's (`[hash]` = 8, `[hashN]` = N) unless two
   * chunks with different hashes would print the same characters; those
   * widen until they differ, and every chunk that reaches a widened chunk
   * (its output embeds that chunk's path or id) has the widths folded into
   * its own hash so that its name changes with its bytes.
   */
  finalChunkHashes(chunks: Lasting<Pinned<BundlerChunkChunk>[]>): Vec<ContentHash> {
    const n = chunks.length;
    const own = pinned(roomy<u64>(n));
    const edges = pinned(roomy<Pinned<Vec<u32>>>(n));
    for (const chunk of chunks) {
      const hash = pinned(ContentHasher.default());
      const out = mappedList<ChunkImport, u32>(vecSlice<Vec<ChunkImport>, ChunkImport>(chunk.crossChunkImports), item => item.chunkIndex);
      const intermediateOutput = chunk.intermediateOutput;
      if (intermediateOutput.kind === IntermediateOutputKind.Pieces) {
        const pieces = intermediateOutput.value;
        for (const piece of pieces.slice()) {
          switch (queryKind(piece.query)) {
            case QueryKind.Asset: {
              const fromChunkDir = dirnameOrRoot(chunk.finalRelPath);
              const parseGraph = this.bundle.graph;
              const additionalFiles = vecSlice<Vec<AdditionalFile>, AdditionalFile>(
                multiArrayListItemsAdditionalFiles(parseGraph.inputFiles)[queryIndex(piece.query)],
              );
              const x = additionalFiles[0];
              if (x.kind === AdditionalFileKind.OutputFile) {
                const outputFileId = x.value;
                const path = this.graph.additionalOutputFiles.room[outputFileId].destPath;
                const self = pinned(GenericPath.relative(fromChunkDir, path).intoPortable());
                hash.write(self.asSlice());
              }
              break;
            }
            case QueryKind.Chunk:
            case QueryKind.ChunkId:
              out.push(queryIndex(piece.query));
              break;
            case QueryKind.Scb:
              out.push(multiArrayListItemsEntryPointChunkIndex(this.graph.files)[queryIndex(piece.query)]);
              break;
            default:
              break;
          }
        }
      }
      hash.write(bytesOf64(chunk.isolatedHash));
      own.push(hash.digest());
      edges.push(out);
    }
    const reach = pinned(roomy<AutoBitSet>(n));
    for (let i = 0; i < n; i++) {
      let bits = autoBitSetInitEmpty(n);
      const ref = new Ref<AutoBitSet>(bits);
      ref.value = autoBitSetSet(ref.value, i);
      bits = ref.value;
      reach.push(copyAutoBitSet(bits));
    }
    // Visit imports before their importers, so that without cycles the first round already reaches the fixpoint.
    const order = pinned(roomy<usize>(n));
    const seen = pinned(vecOf(filled(n, false)));
    const stack = pinned(new Vec<[usize, usize]>());
    for (let root = 0; root < n; root++) {
      const old = seen.room[root];
      seen.room[root] = true;
      if (old) continue;
      stack.push([root, 0]);
      for (;;) {
        const last = stack.length - 1;
        if (stack.length === 0) break;
        const all = edges.room[stack.room[last][0]];
        const at = stack.room[last][1];
        if (at >= all.length) {
          order.push(stack.room[last][0]);
          if (stack.length > 0) stack.pop();
          continue;
        }
        const import_ = all.room[at];
        stack.room[last] = [stack.room[last][0], stack.room[last][1] + 1];
        const old = seen.room[import_];
        seen.room[import_] = true;
        if (!old) stack.push([import_, 0]);
      }
    }
    for (;;) {
      let changed: boolean = false;
      for (const item of order.all()) {
        for (const j of edges.room[item].all()) {
          if (j === item || autoBitSetSubsetOf(reach.room[j], reach.room[item])) continue;
          const other = autoBitSetClone(reach.room[j]);
          const ref = new Ref<AutoBitSet>(reach.room[item]);
          ref.value = autoBitSetSetUnion(ref.value, other);
          reach.room[item] = ref.value;
          changed = true;
        }
      }
      if (!changed) break;
    }
    const all = reach.all();
    const closure = pinned(new Vec<u64>());
    closure.reserve(all.length);
    for (let i = 0; i < all.length; i++) {
      const bits = all[i];
      const hash = pinned(ContentHasher.default());
      hash.write(bytesOf64(own.room[i]));
      const iter = pinned(autoBitSetIterator(bits));
      for (let j: usize | null = iter.next(); j !== null; j = iter.next()) if (j !== i) hash.write(bytesOf64(own.room[j]));
      closure.push(hash.digest());
    }
    const minLen = pinned(new Vec<usize>());
    minLen.reserve(chunks.length);
    for (const chunk of chunks) minLen.push(chunk.template.hashLen());
    const names = pinned(new Vec<ContentHash>());
    names.reserve(n);
    for (let i = 0; i < n; i++) names.push(ContentHash.new(closure.room[i], minLen.room[i]));
    for (let i = 0; i < CONTENT_HASH_MAX_LEN; i++) {
      if (!ContentHash.widenToDistinguish(names.all())) break;
      for (let i2 = 0; i2 < n; i2++) {
        const hash = pinned(ContentHasher.default());
        let any_: boolean = false;
        const iter = pinned(autoBitSetIterator(reach.room[i2]));
        for (let j: usize | null = iter.next(); j !== null; j = iter.next()) {
          if (j !== i2 && names.room[j].len !== minLen.room[j]) {
            hash.writeInts([j >>> 0, names.room[j].len >>> 0]);
            any_ = true;
          }
        }
        if (any_) {
          hash.write(bytesOf64(closure.room[i2]));
          const next = ContentHash.new(hash.digest(), names.room[i2].len);
          names.room[i2] = next;
        }
      }
    }
    return names.moved();
  }

  sortedCrossChunkExportItems(exportRefs: Pinned<ArrayHashMap<AstRef, true>>, list: Pinned<Vec<StableRef>>): void {
    list.length = 0;
    list.reserve(exportRefs.count());
    for (const exportRef of exportRefs.getKeys()) {
      list.push(new StableRef(vecAt(this.graph.stableSourceIndices, refSourceIndex(exportRef)), exportRef));
    }
    sortSliceBy(list.all(), (a, b) => {
      if (StableRef.isLessThan(true, a, b)) return -1;
      return 1;
    });
  }

  requireOrImportMetaForSource(sourceIndex: u32, wasUnwrappedRequire: boolean): RequireOrImportMeta {
    const flags = pinned(linkerGraphMultiArrayListItemsFlags(this.graph.meta)[sourceIndex].copy());
    const wrapperRef = multiArrayListItemsWrapperRef(this.graph.ast)[sourceIndex];
    const exportsRef =
      flags.wrap === WrapKind.Esm ||
      (wasUnwrappedRequire && (bundledAstMultiArrayListItemsFlags(this.graph.ast)[sourceIndex] & FLAGS_FORCE_CJS_TO_ESM) !== 0)
        ? multiArrayListItemsExportsRef(this.graph.ast)[sourceIndex]
        : REF_NONE;
    const isWrapperAsync = flags.isAsyncOrHasAsyncDependency && refIsValid(wrapperRef);
    const wasUnwrappedRequire2 =
      wasUnwrappedRequire && (bundledAstMultiArrayListItemsFlags(this.graph.ast)[sourceIndex] & FLAGS_FORCE_CJS_TO_ESM) !== 0;
    return new RequireOrImportMeta(wrapperRef, exportsRef, isWrapperAsync, wasUnwrappedRequire2);
  }

  markFileReachableForCodeSplitting(
    queue: Pinned<VecDeque<u32>>,
    loadedFiles: Lasting<LoadedFiles[]>,
    sourceIndex: u32,
    entryPointsCount: usize,
  ): void {
    // Every file that loading the entry point loads gets its bit. The order of visits does not matter.
    queue.all.push(sourceIndex);
    for (let sourceIndex: u32 | null = queue.popFront(); sourceIndex !== null; sourceIndex = queue.popFront()) {
      if (!this.graph.filesLive.isSet(sourceIndex)) continue;
      const all = multiArrayListItemsEntryBitsMut(this.graph.files);
      // Don't mark this file more than once
      if (autoBitSetIsSet(all[sourceIndex], entryPointsCount)) continue;
      all[sourceIndex] = autoBitSetSet(all[sourceIndex], entryPointsCount);
      const fileEntryBits = multiArrayListItemsEntryBits(this.graph.files);
      const load = (other: u32): void => {
        if (!autoBitSetIsSet(fileEntryBits[other], entryPointsCount)) {
          queue.all.push(other);
          return;
        }
      };
      const asked = loadedFiles[sourceIndex];
      switch (asked.kind) {
        case LoadedFilesKind.Listed:
          for (const item of getValueOfLoadedFiles(loadedFiles[sourceIndex])) load(item);
          break;
        case LoadedFilesKind.Unasked:
          this.forEachFileLoadedBy(sourceIndex, load);
          loadedFiles[sourceIndex] = { kind: LoadedFilesKind.AskedOnce } as LoadedFiles;
          break;
        case LoadedFilesKind.AskedOnce: {
          const files = pinned(new Vec<u32>());
          this.forEachFileLoadedBy(sourceIndex, other => {
            files.push(other);
          });
          sortPart(files.room, 0, files.length, (x, y) => orderOf(x, y));
          files.dedup((x, y) => x === y);
          for (const file of files.all()) load(file);
          const next: LoadedFiles = { kind: LoadedFilesKind.Listed, value: files.all() };
          loadedFiles[sourceIndex] = next;
          break;
        }
      }
    }
  }

  /**
   * Once liveness is known: each user entry point whose live code reaches a split
   * `import()` uses `__chunks` from its entry point part (see `modulePreloadRegistration`).
   */
  markPreloadEntries(worklist: Pinned<Vec<TreeShakeWork>>): void {
    const filesLen = this.graph.ast.len;
    let reaches = autoBitSetInitEmpty(filesLen);
    for (;;) {
      let changed: boolean = false;
      for (let sourceIndex = 0; sourceIndex < filesLen; sourceIndex++) {
        if (autoBitSetIsSet(reaches, sourceIndex) || !this.graph.filesLive.isSet(sourceIndex)) continue;
        const records = multiArrayListItemsImportRecords(this.graph.ast)[sourceIndex].all();
        const all = multiArrayListItemsParts(this.graph.ast)[sourceIndex].all();
        outer3: for (let partIndex = 0; partIndex < all.length; partIndex++) {
          const part = all[partIndex];
          if (!autoBitSetIsSet(this.graph.partsLive.room[sourceIndex], partIndex)) continue;
          for (const recordIndex of part.importRecordIndices.all()) {
            const record = records[recordIndex];
            if (!indexIsValid(record.sourceIndex)) continue;
            if (
              autoBitSetIsSet(reaches, record.sourceIndex) ||
              (record.kind === ImportKind.Dynamic && this.isExternalDynamicImport(record, sourceIndex >>> 0))
            ) {
              const ref = new Ref<AutoBitSet>(reaches);
              ref.value = autoBitSetSet(ref.value, sourceIndex);
              reaches = ref.value;
              changed = true;
              break outer3;
            }
          }
        }
      }
      if (!changed) break;
    }
    let preloadEntries = autoBitSetInitEmpty(filesLen);
    const end = this.graph.entryPoints.len;
    for (let i = 0; i < end; i++) {
      const entry = linkerGraphMultiArrayListItemsSourceIndex(this.graph.entryPoints)[i];
      if (multiArrayListItemsEntryPointKind(this.graph.files)[entry] !== LinkerGraphKind.UserSpecified || !autoBitSetIsSet(reaches, entry))
        continue;
      const ref = new Ref<AutoBitSet>(preloadEntries);
      ref.value = autoBitSetSet(ref.value, entry);
      preloadEntries = ref.value;
      const partIndex = this.entryPointPartIndices.room[entry];
      this.graph.generateSymbolImportAndUse(entry, partIndex, this.chunksRuntimeRef, 1, INDEX_RUNTIME);
      if (autoBitSetIsSet(this.graph.partsLive.room[entry], partIndex)) {
        for (const dependency of multiArrayListItemsParts(this.graph.ast)[entry].room[partIndex].dependencies.all()) {
          worklist.push({ kind: TreeShakeWorkKind.Part, partIndex: dependency.partIndex, sourceIndex: dependency.sourceIndex });
        }
      } else {
        worklist.push({ kind: TreeShakeWorkKind.Part, partIndex, sourceIndex: entry });
      }
      this.drainTreeShakeWorklist(worklist);
    }
    this.preloadEntries = copyAutoBitSet(preloadEntries);
  }

  markFileLiveForTreeShaking(worklist: Pinned<Vec<TreeShakeWork>>, sourceIndex: u32): void {
    "use inline";
    worklist.push({ kind: TreeShakeWorkKind.File, value: sourceIndex });
    this.drainTreeShakeWorklist(worklist);
  }

  drainTreeShakeWorklist(worklist: Pinned<Vec<TreeShakeWork>>): void {
    while (worklist.length > 0) {
      const work = worklist.pop();
      if (work.kind === TreeShakeWorkKind.File) {
        const src = work.value;
        this.markFileLiveStep(worklist, src);
      } else {
        this.markPartLiveStep(worklist, work.partIndex, work.sourceIndex);
      }
    }
  }

  markFileLiveStep(worklist: Pinned<Vec<TreeShakeWork>>, sourceIndex: u32): void {
    // Note: `bakeGraph()` lives in `bun_bake` (tier-6 — would back-edge).
    // The debug log only needs a stable label, so print the `Target`
    // tag directly via its `IntoStaticStr` derive.
    if (this.graph.filesLive.isSet(sourceIndex)) return;
    this.graph.filesLive.set(sourceIndex);
    if (sourceIndex >= this.graph.ast.len) return;
    if ((sourceIndex < this.bundle.graph.cssAsts.length ? this.bundle.graph.cssAsts.room[sourceIndex] : null) !== null) {
      for (const record of multiArrayListItemsImportRecords(this.graph.ast)[sourceIndex].all()) {
        if (indexIsValid(record.sourceIndex)) {
          const other = record.sourceIndex;
          // Otherwise, include this module for its side effects
          if (!this.graph.filesLive.isSet(other)) worklist.push({ kind: TreeShakeWorkKind.File, value: other });
        }
      }
      return;
    }
    // HTML files can reference non-JS/CSS assets (favicons, images, etc.)
    // via .url kind import records. Follow all import records for HTML files
    // so these assets are marked live and included in the manifest.
    if (multiArrayListItemsLoader(this.bundle.graph.inputFiles)[sourceIndex] === Loader.Html) {
      for (const record of multiArrayListItemsImportRecords(this.graph.ast)[sourceIndex].all()) {
        if (indexIsValid(record.sourceIndex)) {
          const other = record.sourceIndex;
          if (!this.graph.filesLive.isSet(other)) worklist.push({ kind: TreeShakeWorkKind.File, value: other });
        }
      }
      return;
    }
    const parts = multiArrayListItemsParts(this.graph.ast)[sourceIndex].all();
    for (let partIndex = 0; partIndex < parts.length; partIndex++) {
      const part = parts[partIndex];
      let canBeRemovedIfUnused = part.canBeRemovedIfUnused;
      if (canBeRemovedIfUnused && part.tag === PartTag.CommonjsNamedExport) {
        if (linkerGraphMultiArrayListItemsFlags(this.graph.meta)[sourceIndex].wrap === WrapKind.Cjs) canBeRemovedIfUnused = false;
      }
      // A destructuring of an import namespace reads like a member
      // access, which is side-effect free. The parser cannot see that
      // the initializer is a namespace, so refine its verdict here.
      if (!canBeRemovedIfUnused && this.partIsRemovableNamespaceDestructuring(sourceIndex, part)) canBeRemovedIfUnused = true;
      // The automatic JSX runtime import is synthesized by the parser; it
      // exists only so lowered JSX can reference `jsx`/`jsxDEV`/etc. If no
      // live part references those symbols the import must not be kept
      // "for its side effects": the user never wrote it, and keeping it
      // would bundle (or externally import) React for JSX that was
      // entirely dead code. Liveness of the JSX import source, when it is
      // actually needed, is established via part.dependencies (step 6
      // wires the wrapper_ref/__toESM dependency onto this part), so
      // skipping the side-effect scan here is safe.
      if (part.tag === PartTag.JsxImport) {
        if (
          !canBeRemovedIfUnused ||
          (!part.forceTreeShaking &&
            !this.options.treeShaking &&
            kindIsEntryPoint(multiArrayListItemsEntryPointKind(this.graph.files)[sourceIndex]))
        ) {
          if (!autoBitSetIsSet(this.graph.partsLive.room[sourceIndex], partIndex)) {
            worklist.push({ kind: TreeShakeWorkKind.Part, partIndex, sourceIndex });
          }
        }
        // This can be removed if it's unused
        continue;
      }
      // Also include any statement-level imports
      for (const importIndex of part.importRecordIndices.all()) {
        const record = multiArrayListItemsImportRecords(this.graph.ast)[sourceIndex].room[importIndex];
        if (record.kind !== ImportKind.Stmt) continue;
        const recordSourceIndex = record.sourceIndex;
        const isExternalWithoutSideEffects = (record.flags & FLAGS_IS_EXTERNAL_WITHOUT_SIDE_EFFECTS) !== 0;
        if (indexIsValid(recordSourceIndex)) {
          // Don't include this module for its side effects if it can be
          // considered to have no side effects
          if (this.fileHasNoSideEffects(recordSourceIndex)) continue;
          if (!this.graph.filesLive.isSet(recordSourceIndex)) worklist.push({ kind: TreeShakeWorkKind.File, value: recordSourceIndex });
        } else if (isExternalWithoutSideEffects) {
          continue;
        }
        // If we get here then the import was included for its side effects, so
        // we must also keep this part
        canBeRemovedIfUnused = false;
      }
      // Include all parts in this file with side effects, or just include
      // everything if tree-shaking is disabled. Note that we still want to
      // perform tree-shaking on the runtime even if tree-shaking is disabled.
      if (
        !canBeRemovedIfUnused ||
        (!part.forceTreeShaking &&
          !this.options.treeShaking &&
          kindIsEntryPoint(multiArrayListItemsEntryPointKind(this.graph.files)[sourceIndex]))
      ) {
        if (!autoBitSetIsSet(this.graph.partsLive.room[sourceIndex], partIndex)) {
          worklist.push({ kind: TreeShakeWorkKind.Part, partIndex, sourceIndex });
        }
      }
    }
  }

  markPartLiveStep(worklist: Pinned<Vec<TreeShakeWork>>, partIndex: u32, sourceIndex: u32): void {
    // only once — check the sidecar bitset first so the fast-path early
    // return does not have to load the 272-byte `Part`.
    if (autoBitSetIsSet(this.graph.partsLive.room[sourceIndex], partIndex)) return;
    this.graph.partsLive.room[sourceIndex] = autoBitSetSet(this.graph.partsLive.room[sourceIndex], partIndex);
    // Include the file containing this part
    if (!this.graph.filesLive.isSet(sourceIndex)) worklist.push({ kind: TreeShakeWorkKind.File, value: sourceIndex });
    const part = multiArrayListItemsParts(this.graph.ast)[sourceIndex].room[partIndex];
    for (const dependency of part.dependencies.all()) {
      const { sourceIndex: depSource, partIndex: depPart } = dependency;
      if (!autoBitSetIsSet(this.graph.partsLive.room[depSource], depPart)) {
        worklist.push({ kind: TreeShakeWorkKind.Part, partIndex: depPart, sourceIndex: depSource });
      }
    }
    // `scanImportsAndExports` adds no wrapper dependency for external `import()`.
    if (this.graph.codeSplitting) {
      const records = multiArrayListItemsImportRecords(this.graph.ast)[sourceIndex];
      for (const importIndex of part.importRecordIndices.all()) {
        const record = records.room[importIndex];
        if (indexIsValid(record.sourceIndex) && this.isExternalDynamicImport(record, sourceIndex)) {
          const other = record.sourceIndex;
          if (!this.graph.filesLive.isSet(other)) worklist.push({ kind: TreeShakeWorkKind.File, value: other });
        }
      }
    }
  }

  /** Looks up the symbol `Ref` for a named export of the runtime module. */
  runtimeFunction(name: Bytes): AstRef {
    return this.graph.runtimeFunction(name);
  }

  /**
   * Returns the part indices within file `id` that declare the
   * top-level symbol `ref`.
   */
  topLevelSymbolsToParts(id: u32, ref: AstRef): Lasting<u32[]> {
    return this.graph.topLevelSymbolToParts(id, ref);
  }

  /**
   * Returns the part indices in the runtime module that declare the
   * top-level symbol `ref`.
   */
  topLevelSymbolsToPartsForRuntime(ref: AstRef): Lasting<u32[]> {
    return this.topLevelSymbolsToParts(INDEX_RUNTIME, ref);
  }

  getSource(index: u32): Pinned<Source> {
    // Note: callers pass both `u32` and
    // `usize`. Route through `TryInto<usize>` so the SoA index works for
    // either width without forcing `as`-casts at every call site.
    return multiArrayListItemsSource(this.bundle.graph.inputFiles)[index];
  }

  static scanCssImports(
    fileSourceIndex: u32,
    fileImportRecords: Lasting<Pinned<ImportRecord>[]>,
    cssAsts: Pinned<Vec<Pinned<StyleSheet> | null>>,
    sources: Lasting<Pinned<Source>[]>,
    loaders: Lasting<Loader[]>,
    log: Log,
  ): ScanCssImportsResult {
    for (const record of fileImportRecords) {
      if (indexIsValid(record.sourceIndex)) {
        // Other file is not CSS
        const sourceIndex = record.sourceIndex;
        if ((sourceIndex < cssAsts.length ? cssAsts.room[sourceIndex] : null) === null) {
          const source = sources[fileSourceIndex];
          const loader = loaders[record.sourceIndex];
          switch (loader) {
            case Loader.Jsx:
            case Loader.Js:
            case Loader.Ts:
            case Loader.Tsx:
            case Loader.Napi:
            case Loader.C:
            case Loader.Sqlite:
            case Loader.Json:
            case Loader.Jsonc:
            case Loader.Json5:
            case Loader.Xml:
            case Loader.Yaml:
            case Loader.Html:
            case Loader.SqliteEmbedded:
            case Loader.Md:
              log.addErrorFmt<Pinned<Source> | null>(
                source,
                record.range.loc,
                `Cannot import a ".${FromFrom(loader)}" file into a CSS file`,
              );
              break;
            default:
              break;
          }
        }
      }
    }
    if (log.errors > 0) return ScanCssImportsResult.Errors;
    return ScanCssImportsResult.Ok;
  }

  /**
   * Creates the synthetic wrapper part (CommonJS or ESM) for a wrapped
   * file and records its part index.
   */
  createWrapperForFile(wrap: WrapKind, wrapperRef: AstRef, sourceIndex: u32): void {
    switch (wrap) {
      case WrapKind.Cjs: {
        // If this is a CommonJS file, we're going to need to generate a wrapper
        // for the CommonJS closure. That will end up looking something like this:
        //
        //   var require_foo = __commonJS((exports, module) => {
        //     ...
        //   });
        //
        // However, that generation is special-cased for various reasons and is
        // done later on. Still, we're going to need to ensure that this file
        // both depends on the "__commonJS" symbol and declares the "require_foo"
        // symbol. Instead of special-casing this during the reachability analysis
        // below, we just append a dummy part to the end of the file with these
        // dependencies and let the general-purpose reachability analysis take care
        // of it.
        const commonJsParts = this.topLevelSymbolsToPartsForRuntime(this.cjsRuntimeRef);
        // Note: the inner loop is intentionally a no-op
        // (`if r#ref.eql(...) continue;` only).
        for (const partId of commonJsParts) {
          const runtimeParts = multiArrayListItemsParts(this.graph.ast)[INDEX_RUNTIME].all();
          const symbolRefs = runtimeParts[partId].symbolUses.getKeys();
          for (const ref of symbolRefs) if (refEq(ref, this.cjsRuntimeRef)) continue;
        }
        // generate a dummy part that depends on the "__commonJS" symbol.
        let dependencies: Pinned<Vec<Dependency>>;
        if (this.options.outputFormat !== Format.InternalBakeDev) {
          const deps = pinned(vecInitCapacity<Dependency>(commonJsParts.length));
          for (const part of commonJsParts) vecAppendAssumeCapacity(deps, new Dependency(INDEX_RUNTIME, part));
          dependencies = deps;
        } else {
          dependencies = new Vec<Dependency>();
        }
        const symbolUses = pinned(ArrayHashMap.default2<AstRef, Use, AutoContext, typeof AutoContext>(AutoContext));
        symbolUses.put(wrapperRef, useUnscoped(1), autoContextHash_AstRef, autoContextEql_AstRef);
        const exportsRef = multiArrayListItemsExportsRef(this.graph.ast)[sourceIndex];
        const moduleRef = multiArrayListItemsModuleRef(this.graph.ast)[sourceIndex];
        const wrapRef = multiArrayListItemsWrapperRef(this.graph.ast)[sourceIndex];
        const declaredSymbols = pinned(
          DeclaredSymbolList.fromSlice([
            new DeclaredSymbol(exportsRef, true),
            new DeclaredSymbol(moduleRef, true),
            new DeclaredSymbol(wrapRef, true),
          ]),
        );
        const partIndex = this.graph.addPartToFile(
          sourceIndex,
          new Part(
            /* stmts */ [],
            /* scopes */ [],
            /* importRecordIndices */ new Vec<u32>(),
            declaredSymbols.moved(),
            symbolUses.moved(),
            /* importSymbolPropertyUses */ null,
            dependencies.moved(),
            /* canBeRemovedIfUnused */ false,
            /* forceTreeShaking */ false,
            PartTag.None,
          ),
        );
        const next = indexPart(partIndex);
        multiArrayListItemsWrapperPartIndexMut(this.graph.meta)[sourceIndex] = next;
        // Bake uses a wrapping approach that does not use __commonJS
        if (this.options.outputFormat !== Format.InternalBakeDev) {
          this.graph.generateSymbolImportAndUse(sourceIndex, partIndex, this.cjsRuntimeRef, 1, INDEX_RUNTIME);
          return;
        }
        return;
      }
      case WrapKind.Esm: {
        // If this is a lazily-initialized ESM file, we're going to need to
        // generate a wrapper for the ESM closure. That will end up looking
        // something like this:
        //
        //   var init_foo = __esm(() => {
        //     ...
        //   });
        //
        // This depends on the "__esm" symbol and declares the "init_foo" symbol
        // for similar reasons to the CommonJS closure above.
        // Count async dependencies to determine if we need __promiseAll
        let asyncImportCount: usize = 0;
        const importRecords = multiArrayListItemsImportRecords(this.graph.ast)[sourceIndex].all();
        const metaFlags = linkerGraphMultiArrayListItemsFlags(this.graph.meta);
        for (const record of importRecords) {
          if (!indexIsValid(record.sourceIndex)) continue;
          const otherFlags = pinned(metaFlags[record.sourceIndex].copy());
          if (otherFlags.isAsyncOrHasAsyncDependency) {
            asyncImportCount++;
            if (asyncImportCount >= 2) break;
          }
        }
        const needsPromiseAll = asyncImportCount >= 2;
        const esmParts: Lasting<u32[]> =
          refIsValid(wrapperRef) && this.options.outputFormat !== Format.InternalBakeDev
            ? this.topLevelSymbolsToPartsForRuntime(this.esmRuntimeRef)
            : [];
        const promiseAllParts: Lasting<u32[]> =
          needsPromiseAll && refIsValid(wrapperRef) && this.options.outputFormat !== Format.InternalBakeDev
            ? this.topLevelSymbolsToPartsForRuntime(this.promiseAllRuntimeRef)
            : [];
        // generate a dummy part that depends on the "__esm" and optionally "__promiseAll" symbols
        const dependencies = pinned(vecInitCapacity<Dependency>(esmParts.length + promiseAllParts.length));
        for (const part of esmParts) vecAppendAssumeCapacity(dependencies, new Dependency(INDEX_RUNTIME, part));
        for (const part of promiseAllParts) vecAppendAssumeCapacity(dependencies, new Dependency(INDEX_RUNTIME, part));
        const symbolUses = pinned(ArrayHashMap.default2<AstRef, Use, AutoContext, typeof AutoContext>(AutoContext));
        symbolUses.put(wrapperRef, useUnscoped(1), autoContextHash_AstRef, autoContextEql_AstRef);
        const declaredSymbols = pinned(DeclaredSymbolList.fromSlice([new DeclaredSymbol(wrapperRef, true)]));
        const partIndex = this.graph.addPartToFile(
          sourceIndex,
          new Part(
            /* stmts */ [],
            /* scopes */ [],
            /* importRecordIndices */ new Vec<u32>(),
            declaredSymbols.moved(),
            symbolUses.moved(),
            /* importSymbolPropertyUses */ null,
            dependencies.moved(),
            /* canBeRemovedIfUnused */ false,
            /* forceTreeShaking */ false,
            PartTag.None,
          ),
        );
        const next = indexPart(partIndex);
        multiArrayListItemsWrapperPartIndexMut(this.graph.meta)[sourceIndex] = next;
        if (refIsValid(wrapperRef) && this.options.outputFormat !== Format.InternalBakeDev) {
          this.graph.generateSymbolImportAndUse(sourceIndex, partIndex, this.esmRuntimeRef, 1, INDEX_RUNTIME);
          // Only mark __promiseAll as used if we have multiple async dependencies
          if (needsPromiseAll) {
            this.graph.generateSymbolImportAndUse(sourceIndex, partIndex, this.promiseAllRuntimeRef, 1, INDEX_RUNTIME);
            return;
          }
          return;
        }
        return;
      }
      default:
        return;
    }
  }

  exportRuntimeFunction(): Bytes {
    "use inline";
    if (this.options.deprecatedNamespaceObjectSetters) return letters("__export");
    return letters("__exportGetters");
  }

  /**
   * The default import of a lifted module that sets `__esModule` and exports
   * `default` depends on the flag's run-time value, unless the importer is an
   * ES module by type (Node ignores the flag).
   */
  static liftedDefaultImportNeedsWrapper(importerModuleType: ModuleType, exports: Pinned<StringArrayHashMap<NamedExport>>): boolean {
    return importerModuleType !== ModuleType.Esm && exports.contains(letters("__esModule")) && exports.contains(letters("default"));
  }

  /**
   * `const { a } = ns` where `ns` is an import namespace. The parser
   * keeps such a part because a pattern over an arbitrary object can run
   * getters, but the linker knows `ns` is a module namespace, so every
   * key reads like `ns.a` and is side-effect free. True when each
   * declaration destructures plain string keys into identifiers (no
   * computed key, no rest, no default, no nested pattern) out of an
   * import namespace.
   */
  partIsRemovableNamespaceDestructuring(sourceIndex: u32, part: Pinned<Part>): boolean {
    // With a direct eval() in the file, the parser pins every
    // symbol-declaring part: eval'd code can reference the bindings.
    if (multiArrayListItemsModuleScope(this.graph.ast)[sourceIndex].containsDirectEval) return false;
    const stmts = part.stmts;
    if (stmts.length === 0) return false;
    let found: boolean = true;
    for (const stmt of stmts) {
      const data = stmt.data;
      let holds: boolean;
      if (data.kind !== AstStmtDataKind.SLocal) {
        holds = false;
      } else {
        const local = data.value;
        const kind = storeRefAsPtr<Pinned<Local>>(local)!.kind;
        if (kind === AstSKind.KUsing || kind === AstSKind.KAwaitUsing) {
          holds = false;
        } else {
          const all = vecSlice<Vec<Pinned<Decl>>, Pinned<Decl>>(storeRefAsPtr<Pinned<Local>>(local)!.decls);
          let holds2: boolean = true;
          for (const item of all) {
            const data = item.binding.data;
            let holds: boolean;
            if (data.kind !== BKind.BObject) {
              holds = false;
            } else {
              const pattern = data.value;
              const value = item.value;
              if (value === null) {
                holds = false;
              } else if (!this.valueIsImportNamespace(sourceIndex, value)) {
                holds = false;
              } else {
                const found = storeRefAsPtr<Pinned<BObject>>(pattern)!
                  .getProperties()
                  .every(item => {
                    const holds =
                      (item.flags & (1 << AstProperty.IsSpread)) === 0 &&
                      (item.flags & (1 << AstProperty.IsComputed)) === 0 &&
                      item.defaultValue === null &&
                      item.key.data.kind === AstExprDataKind.EString;
                    return holds && item.value.data.kind === BKind.BIdentifier;
                  });
                holds = found;
              }
            }
            if (!holds) {
              holds2 = false;
              break;
            }
          }
          holds = holds2;
        }
      }
      if (!holds) {
        found = false;
        break;
      }
    }
    return found;
  }

  /**
   * Does `value` evaluate to a module namespace: a star import's binding,
   * an import that resolved to another module's namespace (`export * as`),
   * or a `require()` that `unwrapCommonjsToEsm` turned into an import?
   */
  valueIsImportNamespace(sourceIndex: u32, value: Expr): boolean {
    const data = value.data;
    let ref_: AstRef;
    switch (data.kind) {
      case AstExprDataKind.EIdentifier:
        // A named import that holds a namespace (`export * as`) prints as
        // an import identifier.
        ref_ = data.value;
        break;
      case AstExprDataKind.EImportIdentifier:
        ref_ = data.value;
        break;
      case AstExprDataKind.ERequireString: {
        const require = data.value;
        return genericIndexOptionalGet(require.unwrappedId) !== null;
      }
      default:
        return false;
    }
    // A require() lifted into an import binds an ordinary local, so user
    // code can rebind it to an object with getters. Only a binding that
    // is never assigned still holds the namespace. A `var` can also be
    // re-initialized by a duplicate declaration or a `for (var ns of ..)`
    // head, which the parser does not record as an assignment, so a
    // hoisted symbol is never trusted.
    const symbol = this.graph.symbols.getConst(ref_);
    if (
      symbol === null ||
      symbol.hasBeenAssignedTo() ||
      symbol.kind === AstSymbolKind.Hoisted ||
      symbol.kind === AstSymbolKind.HoistedFunction
    )
      return false;
    const namedImport = multiArrayListItemsNamedImports(this.graph.ast)[sourceIndex].get(ref_, refHash, refEq);
    if (namedImport !== null) {
      if (namedImport.aliasIsStar) return true;
    }
    const importData = multiArrayListItemsImportsToBind(this.graph.meta)[sourceIndex].get(ref_, refHash, refEq);
    if (importData !== null) {
      const target = importData.data;
      return isEsmNamespaceRef(this.graph.ast, linkerGraphMultiArrayListItemsFlags(this.graph.meta), target.sourceIndex, target.importRef);
    }
    return false;
  }

  /** The chunk of a lifted CommonJS module exports its namespace object as `default`. */
  static chunkDefaultExportIsNamespace(metaFlags: Pinned<LinkerGraphFlags>, astFlags: BundlerBundledAstFlags): boolean {
    "use inline";
    return metaFlags.needsSyntheticDefaultExport && metaFlags.wrap !== WrapKind.Cjs && (astFlags & FLAGS_COMMONJS_LIFTED_TO_ESM) !== 0;
  }

  /**
   * Resolves every named import in one file to its matching export,
   * recording the bindings in its `importsToBind`.
   */
  matchImportsWithExportsForFile(
    log: Log,
    cycleDetector: Pinned<Vec<ImportTracker>>,
    sourceIndex: u32,
    memberResolutions: Pinned<HashMap<[u32, Bytes], ImportMemberResolution | null, AutoHashContext, typeof OfAutoHashContext17>>,
  ): void {
    const meta = pinned(linkerGraphMultiArrayListSplitMut(this.graph.meta));
    const importsToBind = meta.importsToBind[sourceIndex];
    const matcher = pinned(
      new ImportMatcher(
        this.bundle,
        this.graph.ast,
        meta.flags,
        meta.resolvedExports,
        meta.resolvedExportStar,
        meta.topLevelSymbolToPartsOverlay,
        /* entryPointKinds */ multiArrayListItemsEntryPointKind(this.graph.files),
        this.graph.codeSplitting,
        this.options.outputFormat,
        this.graph.symbols,
        cycleDetector,
        log,
      ),
    );
    // Note: `ArrayHashMap` has no in-place key sort and `NamedImport` is
    // non-Clone (owns a `Vec`), so we sort an index vector over the live
    // keys/values instead — same observable iteration order (ascending
    // `innerIndex`). We never mutate the map.
    const namedImports = multiArrayListItemsNamedImports(matcher.ast)[sourceIndex];
    const keys = namedImports.getKeys();
    const values = namedImports.getValues<Pinned<NamedImport>, Vec<Pinned<NamedImport>>, Pinned<NamedImport>>();
    const order = pinned(identity(keys.length));
    sortIndices(order.all(), (a, b) => {
      return orderOf(refInnerIndex(keys[a]), refInnerIndex(keys[b]));
    });
    // Items of `ns.name()` left unbound, each with its `ns`.
    const methodCallItems = pinned(HashMap.default2<AstRef, AstRef, AutoHashContext, typeof OfAutoHashContext3>(OfAutoHashContext3));
    for (const item of order.all()) {
      const importRef = keys[item];
      const namedImport = values[item];
      // Not matched at all: matching marks a name it can't find `Missing`,
      // which prints `undefined` where the read should stay `ns.a`.
      const isCallItem = matcher.isCallRecord(sourceIndex, namedImport.importRecordIndex);
      if (isCallItem && !matcher.callRecordBinds(sourceIndex, namedImport.importRecordIndex)) continue;
      // Re-use memory for the cycle detector
      matcher.cycleDetector.length = 0;
      const reExports = pinned(astAllocVec<Dependency>());
      const result = pinned(
        matcher.matchImportWithExport(new ImportTracker(indexInit<u32>(sourceIndex), locDefault(), importRef), reExports),
      );
      if (isCallItem && !matcher.bindsCallItem(sourceIndex, importRef, namedImport, result)) continue;
      const kind = result.kind;
      matched: {
        switch (kind) {
          case MatchImportKind.Normal:
            if (matcher.methodCallItemNeedsThis(importRef, namedImport, result)) {
              methodCallItems.insert(importRef, namedImport.namespaceRef);
              break matched;
            }
            break;
          case MatchImportKind.NormalAndNamespace:
            break;
          case MatchImportKind.Namespace: {
            const next = astBox_NamespaceAlias(
              new NamespaceAlias(
                result.namespaceRef,
                result.alias,
                /* wasOriginallyPropertyAccess */ false,
                /* importRecordIndex */ 0xffffffff,
              ),
            );
            matcher.symbolMut(importRef).namespaceAlias = next;
            break matched;
          }
          case MatchImportKind.Cycle: {
            const source = matcher.getSource(sourceIndex);
            const r = rangeOfIdentifier(source, namedImport.aliasLoc);
            const alias = namedImport.alias!;
            matcher.log.addRangeErrorFmt(source, r, `Detected cycle while resolving import "${asUtf8(alias)}"`);
            break matched;
          }
          case MatchImportKind.ProbablyTypescriptType:
            meta.probablyTypescriptType[sourceIndex].putTrue(importRef, true, autoContextHash_AstRef, autoContextEql_AstRef);
            break matched;
          case MatchImportKind.Ambiguous: {
            const source = matcher.getSource(sourceIndex);
            const r = rangeOfIdentifier(source, namedImport.aliasLoc);
            // TODO: log locations of the ambiguous exports
            const symbol = matcher.symbolMut(importRef);
            const alias = namedImport.alias!;
            if (symbol.importItemStatus === ImportItemStatus.Generated) {
              symbol.importItemStatus = ImportItemStatus.Missing;
              matcher.log.addRangeWarningFmt(
                source,
                r,
                `Import "${asUtf8(alias)}" will always be undefined because there are multiple matching exports`,
              );
            } else {
              matcher.log.addRangeErrorFmt(source, r, `Ambiguous import "${asUtf8(alias)}" has multiple matching exports`);
            }
            break matched;
          }
          default:
            break matched;
        }
        matcher.bindMatchedImport(importsToBind, importRef, result, reExports);
      }
    }
    const [accesses, keepsThis]: [Pinned<Vec<PropertyAccess>>, Pinned<Vec<[AstRef, Bytes]>>] = matcher.resolveImportPropertyAccesses(
      sourceIndex,
      importsToBind,
      memberResolutions,
    );
    // A part that calls such an item reads its namespace.
    if (!methodCallItems.isEmpty()) {
      const namespaceUses = pinned(new Vec<[u64, u32]>());
      for (const part of multiArrayListItemsPartsMut(this.graph.ast)[sourceIndex].all()) {
        namespaceUses.length = 0;
        const keys = part.symbolUses.getKeys();
        const values = part.symbolUses.getValues<u32, Vec<Use>, u32>();
        const count = Math.min(keys.length, values.length);
        for (let i = 0; i < count; i++) {
          const key = keys[i];
          const itemUse = values[i];
          if (useCountEstimate(itemUse) === 0) continue;
          const namespaceRef = methodCallItems.get(key, autoHashContextCtxHash_AstRef, autoHashContextCtxEql_AstRef);
          if (namespaceRef !== null) namespaceUses.push([namespaceRef, useCountEstimate(itemUse)]);
        }
        const all = namespaceUses.all();
        for (const [namespaceRef, count] of all) {
          const getorputresult = pinned(part.symbolUses.getOrPutValueRef(namespaceRef, 0));
          const to = getorputresult.valuePtr;
          const ref = new Ref<u32>(aimed(to));
          useMerge(ref, useUnscoped(count));
          aim<u32>(to, ref.value);
        }
      }
    }
    this.bindImportPropertyAccesses(sourceIndex, accesses.all(), keepsThis.all(), memberResolutions);
  }

  /**
   * `import X from './a'; X.foo` where `X` resolved to the namespace of an
   * ES module (`export * as X`, `import * as X; export { X }`,
   * `export default X`, `export * as default from '.'`): bind `X.foo` to
   * that module's export `foo` as if it had been a named import, so the
   * namespace object need not be materialized and unused exports still
   * tree-shake. The parser recorded these accesses per part in
   * `importSymbolPropertyUses`; `doStep5` moves their use counts from
   * `X` to the new symbol and the printer substitutes it at the `E.Dot`.
   */
  bindImportPropertyAccesses(
    sourceIndex: u32,
    accesses: Lasting<PropertyAccess[]>,
    keepsThis: Lasting<[AstRef, Bytes][]>,
    memberResolutions: Pinned<HashMap<[u32, Bytes], ImportMemberResolution | null, AutoHashContext, typeof OfAutoHashContext17>>,
  ): void {
    const ast = pinned(bundledAstMultiArrayListSplitMut(this.graph.ast));
    const meta = pinned(linkerGraphMultiArrayListSplitMut(this.graph.meta));
    const importsToBind = meta.importsToBind[sourceIndex];
    const dependencies = pinned(new Vec<Dependency>());
    const boundBases = pinned(new Vec<u64>());
    for (const partAccesses of chunkByList(accesses, (a, b) => a.partIndex === b.partIndex)) {
      const partIndex = partAccesses[0].partIndex;
      dependencies.length = 0;
      boundBases.length = 0;
      for (const access of partAccesses) {
        const { base, name, count } = access;
        if (keepsThis.some(other => refEq(other[0], base) && storeStrEq_267(other[1], name))) continue;
        const resolved = defined(memberResolutions.getU32AndBytes([access.targetSource, name]));
        if (resolved === null) continue;
        if (!boundBases.all().some(other => refEq(other, base))) {
          // First bound member of `base` in this part: depend on this
          // file's import statement for `base` and on the re-exports
          // walked to resolve `base` itself, once.
          boundBases.push(base);
          dependencies.add(vecSlice<Vec<Dependency>, Dependency>(importsToBind.get(base, refHash, refEq)!.reExports));
          for (const part of topLevelSymbolToParts(meta.topLevelSymbolToPartsOverlay, ast.topLevelSymbolsToParts, sourceIndex, base)) {
            dependencies.push(new Dependency(usizeIntoIndexInt(sourceIndex), part));
          }
        }
        // `name` points into `resolvedExports` keys, which outlive printing.
        pinned(
          this.graph.importMemberBindings.getOrPutValue(
            base,
            pinned(StringHashMap.default2<AstRef, typeof OfBytes3>(OfBytes3)),
            stringHashMapAstRefAstAllocDefault_Default,
          ),
        ).valuePtr.putStaticKey<typeof OfBytes3>(name, resolved.ref);
        // From here on this is an ordinary use of the target's symbol by this
        // part: move the use count over, record it as an import of this file
        // so code splitting sees it, and depend on what a named import would
        // — the parts declaring it, the re-exports walked to reach it, and
        // this file's own import statement for `base`.
        const part = ast.parts[sourceIndex].room[partIndex];
        const uses = part.importSymbolPropertyUses!;
        uses.getPtrMut(base, refHash, refEq)!.inner.remove(name);
        const getorputresult = pinned(part.symbolUses.getOrPutValueRef(resolved.ref, 0));
        const to = getorputresult.valuePtr;
        const ref = new Ref<u32>(aimed(to));
        useMerge(ref, useUnscoped(count));
        aim<u32>(to, ref.value);
        if (resolved.sourceIndex !== sourceIndex && !importsToBind.contains(resolved.ref, refHash, refEq))
          importsToBind.put(
            resolved.ref,
            new ImportData(astAllocVec<Dependency>(), new ImportTracker(indexInit<u32>(resolved.sourceIndex), locDefault(), resolved.ref)),
            autoContextHash_AstRef,
            autoContextEql_AstRef,
          );
        for (const part of topLevelSymbolToParts(
          meta.topLevelSymbolToPartsOverlay,
          ast.topLevelSymbolsToParts,
          resolved.sourceIndex,
          resolved.ref,
        )) {
          dependencies.push(new Dependency(usizeIntoIndexInt(resolved.sourceIndex), part));
        }
        dependencies.add(resolved.reExports.all());
      }
      if (dependencies.length !== 0) {
        const part = ast.parts[sourceIndex].room[partIndex];
        for (const dependency of dependencies.all()) part.dependencies.push(dependency);
      }
    }
  }

  /**
   * Thin inherent-method shim so callers can write
   * `this.generateCodeForLazyExport(id)`. The full body —
   * including the CSS-modules `composes`/`localScope` Visitor — lives in
   * `linker_context/generateCodeForLazyExport.rs`.
   */
  generateCodeForLazyExport(log: Log, sourceIndex: u32): void {
    generateCodeForLazyExport(this, log, sourceIndex);
  }

  /**
   * Synthesizes a named export symbol in a file (creating a new part for
   * it) and returns the symbol's `Ref` and the part index.
   */
  generateNamedExportInFile(sourceIndex: u32, moduleRef: AstRef, name: Bytes, alias: Bytes): [AstRef, u32] {
    const ref = this.graph.generateNewSymbol(sourceIndex, AstSymbolKind.Other, name);
    const declaredSymbols = pinned(DeclaredSymbolList.fromSlice([new DeclaredSymbol(ref, true)]));
    const partIndex = this.graph.addPartToFile(
      sourceIndex,
      new Part(
        /* stmts */ [],
        /* scopes */ [],
        /* importRecordIndices */ new Vec<u32>(),
        declaredSymbols.moved(),
        ArrayHashMap.default2<AstRef, Use, AutoContext, typeof AutoContext>(AutoContext),
        /* importSymbolPropertyUses */ null,
        /* dependencies */ new Vec<Dependency>(),
        /* canBeRemovedIfUnused */ true,
        /* forceTreeShaking */ false,
        PartTag.None,
      ),
    );
    this.graph.generateSymbolImportAndUse(sourceIndex, partIndex, moduleRef, 1, indexInit<u32>(sourceIndex));
    const topLevel = multiArrayListItemsTopLevelSymbolToPartsOverlayMut(this.graph.meta)[sourceIndex];
    topLevel.putVec(ref, pinned(astAllocVecFromSlice([partIndex])), refHash, refEq);
    const resolvedExports = multiArrayListItemsResolvedExportsMut(this.graph.meta)[sourceIndex];
    resolvedExports.put(
      alias,
      new ExportData(astAllocVec<ImportData>(), new ImportTracker(indexInit<u32>(sourceIndex), locDefault(), ref)),
    );
    return [ref, partIndex];
  }

  breakOutputIntoPieces(alloc: true | null, j: Pinned<StringJoiner>, count: u32): IntermediateOutput {
    if (!j.contains(this.uniqueKeyPrefix)) {
      // There are like several cases that prohibit this from being checked more trivially, example:
      // 1. dynamic imports
      // 2. require()
      // 3. require.resolve()
      // 4. externals
      const old = pinned(j.moved());
      j.become(StringJoiner.default());
      return { kind: IntermediateOutputKind.Joiner, value: old };
    }
    const pieces = pinned(new Vec<OutputPiece>());
    // Shifts are counted in lines and columns of what is between two keys.
    let isCut = this.options.sourceMaps === SourceMapOption.None;
    for (let i = 0; i < j.nodes.length && isCut; i++) isCut = this.addPieces(nodeSlice(j.nodes.room[i]), count, pieces);
    if (isCut) {
      j.become(StringJoiner.default());
    } else {
      pieces.length = 0;
      this.addPieces(j.done(), count, pieces);
    }
    return { kind: IntermediateOutputKind.Pieces, value: pinned(new OutputPieces(pieces.moved())) };
  }

  /** The last piece has no query. Returns false if something that begins like a key is none. */
  addPieces(output: Bytes, count: u32, pieces: Pinned<Vec<OutputPiece>>): boolean {
    const prefix = this.uniqueKeyPrefix;
    let isCut = false;
    outer: for (;;) {
      // Scan for the next piece boundary
      const boundary = indexOf(output, prefix);
      isCut = boundary === null;
      if (boundary === null) break;
      // Try to parse the piece boundary
      const start = boundary + prefix.length;
      if (start + 9 > output.length) break;
      const kind = queryKindFromLetter(output[start]);
      if (kind === null) break;
      let index: usize = 0;
      const from = start + 1;
      const to = start + 9;
      const digits = output.subarray(from, to);
      for (const char of digits) {
        if (char < ch("0") || char > ch("9")) break outer;
        index = index * 10 + (char - 48);
      }
      // Validate the boundary
      switch (kind) {
        case QueryKind.Asset:
        case QueryKind.Scb:
          if (index >= this.graph.files.len) break outer;
          // Not enough bytes to parse the piece index
          break;
        case QueryKind.Chunk:
        case QueryKind.ChunkId:
          if (index >= count) break outer;
          break;
        case QueryKind.HtmlImport:
          if (index >= this.bundle.graph.htmlImports.length) break outer;
          break;
        default:
          unreachable();
      }
      // Note: `Query` is a packed `u32` (`index: u29`, `kind: u3`);
      // construct via `new` rather than field-init.
      pieces.push(OutputPiece.init(output.subarray(0, boundary), newQuery(index, kind)));
      output = output.subarray(boundary + prefix.length + 9);
    }
    pieces.push(OutputPiece.init(output, QUERY_NONE));
    return isCut;
  }
}

export function linkerContextGenerateChunk(ctx: GenerateChunkCtx, chunk: Pinned<BundlerChunkChunk>, chunkIndex: usize): void {
  const worker = pinned(Worker.get(ctx.c.bundle));
  try {
    // Note: dispatch on a discriminant copy so `chunk` isn't borrowed
    // across the post-process call (which takes `&mut Chunk`).
    const content = chunk.content;
    let result: true | ThrownBundlerErrorError;
    switch (content.kind) {
      case ContentKind.Javascript: {
        const result2 = failureOf(() => postProcessJsChunk(ctx, worker.value, chunk, chunkIndex), ThrownBundlerErrorError);
        result = result2;
        break;
      }
      case ContentKind.Css: {
        const result2 = failureOf(() => postProcessCssChunk(ctx, worker.value, chunk), ThrownBundlerErrorError);
        result = result2;
        break;
      }
      case ContentKind.Html: {
        const result2 = failureOf(() => postProcessHtmlChunk(ctx, worker.value, chunk), ThrownBundlerErrorError);
        result = result2;
        break;
      }
    }
    if (result instanceof ThrownBundlerErrorError) unreachable();
    return;
  } finally {
    dropWorkerGuard(worker);
  }
}

export const enum ScanCssImportsResult {
  Ok,
  Errors,
}

export const enum LinkError {
  OutOfMemory,
  BuildFailed,
  ImportResolutionFailed,
}

function linkErrorFrom(e: BundlerErrorError): LinkError {
  "use inline";
  // OOM keeps its identity through
  // `load()`, so OOMs travelling as `Error` must not be
  // misreported as build failures. Everything else collapses to
  // `BuildFailed`; user-facing diagnostics flow through the bundler `Log`,
  // not this variant.
  if (e.kind === ErrorKind.Alloc) return LinkError.OutOfMemory;
  return LinkError.BuildFailed;
}

class LinkerOptions implements Value {
  constructor(
    public generateBytecodeCache: boolean,
    readonly generateInternalModuleBytecode: boolean,
    /** See `CompileTargetBuiltins.Target`. */
    readonly targetBuiltins: Bytes | null,
    readonly bytecodeDepth: u32,
    readonly optimizeBytecode: boolean,
    readonly outputFormat: Format,
    readonly ignoreDceAnnotations: boolean,
    readonly emitDceAnnotations: boolean,
    readonly deprecatedNamespaceObjectSetters: boolean,
    readonly treeShaking: boolean,
    readonly minifyWhitespace: boolean,
    readonly minifySyntax: boolean,
    readonly minifyIdentifiers: boolean,
    readonly banner: Bytes,
    readonly footer: Bytes,
    readonly cssChunking: boolean,
    /**
     * Code splitting: side-effect-free chunks whose summed source size is
     * below this also fold into a chunk more entry points load (0 = off).
     * See `mergeSmallChunks`.
     */
    readonly minChunkSize: u64,
    readonly foldChunks: boolean,
    readonly entryNamingHasHash: boolean,
    readonly modulePreload: boolean,
    readonly sourceMaps: SourceMapOption,
    readonly target: Target,
    readonly compileMode: CompileMode,
    readonly metafile: boolean,
    readonly mode: LinkerOptionsMode,
    readonly publicPath: Bytes,
  ) {}

  moved(): LinkerOptions {
    return new LinkerOptions(
      this.generateBytecodeCache,
      this.generateInternalModuleBytecode,
      this.targetBuiltins,
      this.bytecodeDepth,
      this.optimizeBytecode,
      this.outputFormat,
      this.ignoreDceAnnotations,
      this.emitDceAnnotations,
      this.deprecatedNamespaceObjectSetters,
      this.treeShaking,
      this.minifyWhitespace,
      this.minifySyntax,
      this.minifyIdentifiers,
      this.banner,
      this.footer,
      this.cssChunking,
      this.minChunkSize,
      this.foldChunks,
      this.entryNamingHasHash,
      this.modulePreload,
      this.sourceMaps,
      this.target,
      this.compileMode,
      this.metafile,
      this.mode,
      this.publicPath,
    );
  }

  static new(options: BundleOptions): LinkerOptions {
    const generateBytecodeCache = options.bytecode;
    const generateInternalModuleBytecode = options.bytecode && options.compileTargetBuiltins.kind !== CompileTargetBuiltinsKind.None;
    const compileTargetBuiltins = options.compileTargetBuiltins;
    const targetBuiltins = compileTargetBuiltins.kind === CompileTargetBuiltinsKind.Target ? compileTargetBuiltins.value : null;
    const minChunkSize = options.minChunkSize;
    return new LinkerOptions(
      generateBytecodeCache,
      generateInternalModuleBytecode,
      targetBuiltins,
      options.bytecodeDepth,
      options.optimizeBytecode,
      options.outputFormat,
      options.ignoreDceAnnotations,
      options.emitDceAnnotations,
      options.deprecatedNamespaceObjectSetters,
      options.treeShaking,
      options.minifyWhitespace,
      options.minifySyntax,
      options.minifyIdentifiers,
      cowDeref_U8s(options.banner),
      cowDeref_U8s(options.footer),
      options.cssChunking,
      minChunkSize ?? defaultMinChunkSize(options.target),
      options.foldChunks,
      pathTemplateNeeds(options.entryNaming, PlaceholderField.Hash),
      options.modulePreload,
      options.sourceMap,
      options.target,
      options.compileMode,
      options.metafile,
      LinkerOptionsMode.Bundle,
      options.publicPath,
    );
  }

  /**
   * ESM bytecode in a `--compile` build: JSC does not parse the chunk, so
   * its `JSModuleRecord` is built from a `ModuleInfo` the linker records
   * while printing (see `postProcessJsChunk`).
   */
  generatesModuleInfo(this: Pinned<LinkerOptions>): boolean {
    "use inline";
    return this.generateBytecodeCache && this.outputFormat === Format.Esm && compileModeIsExecutable(this.compileMode);
  }

  /** Returns the module-record flags for `--banner` and `--footer`, which the printer never sees. */
  rawTextModuleSyntax(this: Pinned<LinkerOptions>): ModuleSyntax {
    let syntax = ModuleSyntax.default();
    const all: Lasting<Bytes[]> = [this.banner, this.footer];
    for (const text of all) {
      if (text.length === 0) continue;
      const piece = parseOnlyText(text, true, false, parsed => parsed.moduleSyntax());
      if (piece !== null) {
        syntax = syntax.withImportMeta(either(syntax.importMeta, piece.importMeta));
        syntax = syntax.withTopLevelAwait(either(syntax.topLevelAwait, piece.topLevelAwait));
      }
    }
    return syntax;
  }
}

export const enum LinkerOptionsMode {
  Passthrough,
  Bundle,
}

export class SourceMapData implements Value {
  constructor(
    readonly lineOffsets: Pinned<
      SourceMapTasks<Pinned<MultiArrayList<LineOffsetTable>>, SourceMapTaskMultiArrayListLineOffsetTableAstAllocAstAlloc>
    >,
    readonly quotedContents: Pinned<SourceMapTasks<Pinned<Buf> | null, SourceMapTaskOptionVecU8AstAlloc>>,
  ) {}
}

/** One task per file. They run while the link goes on, so each keeps its result to itself. */
export class SourceMapTasks<T_, U> implements Value {
  constructor(readonly tasks: Inline<Pinned<Vec<U>>>) {}

  drop(this: Pinned<SourceMapTasks<T_, U>>): void {
    "use inline";
    waitGroupWait();
  }

  [Symbol.dispose](this: Pinned<SourceMapTasks<T_, U>>): void {
    "use inline";
    this.drop();
  }

  static new<T_, U>(): SourceMapTasks<T_, U> {
    return new SourceMapTasks<T_, U>(new Vec<U>());
  }

  isEmpty(this: Pinned<SourceMapTasks<T_, U>>): boolean {
    return this.tasks.length === 0;
  }

  /** Waits for the tasks and moves their results to `column`, which is indexed by source index. */
  finish(
    this: Pinned<SourceMapTasks<Pinned<MultiArrayList<LineOffsetTable>>, SourceMapTaskMultiArrayListLineOffsetTableAstAllocAstAlloc>>,
    column: Lasting<Pinned<MultiArrayList<LineOffsetTable>>[]>,
  ): void {
    waitGroupWait();
    for (const task of this.tasks.taken().all()) column[task.sourceIndex] = pinned(task.result.moved());
  }

  /** Waits for the tasks and moves their results to `column`, which is indexed by source index. */
  finishMaybeBuf(
    this: Pinned<SourceMapTasks<Pinned<Buf> | null, SourceMapTaskOptionVecU8AstAlloc>>,
    column: Lasting<(Pinned<Buf> | null)[]>,
  ): void {
    waitGroupWait();
    for (const task of this.tasks.taken().all()) column[task.sourceIndex] = task.result;
  }
}

export class SourceMapTaskMultiArrayListLineOffsetTableAstAllocAstAlloc {
  constructor(
    readonly sourceIndex: u32,
    readonly result: Inline<Pinned<MultiArrayList<LineOffsetTable>>>,
  ) {}
}

export class SourceMapTaskOptionVecU8AstAlloc {
  constructor(
    readonly sourceIndex: u32,
    public result: Pinned<Buf> | null,
  ) {}
}

export function multiArrayListCompute(parseGraph: Pinned<Graph>, sourceIndex: u32): MultiArrayList<LineOffsetTable> {
  const source = multiArrayListItemsSource(parseGraph.inputFiles)[sourceIndex];
  const loader = multiArrayListItemsLoader(parseGraph.inputFiles)[sourceIndex];
  // This is not a file which we support generating source maps for
  if (!loaderCanHaveSourceMap(loader))
    return new MultiArrayList<LineOffsetTable>(
      /* columnsForNonAscii */ new Vec<Lasting<i32[]>>(),
      /* byteOffsetToFirstNonAscii */ new Vec<u32>(),
      /* byteOffsetToStartOfLine */ new Vec<u32>(),
      /* len */ 0,
    );
  const approximateLineCount = multiArrayListItemsApproximateNewlineCount(parseGraph.ast)[sourceIndex];
  // We don't support sourcemaps for source files with more than 2^31 lines
  return LineOffsetTable.generateIn(cowDeref_U8s(source.contents), approximateLineCount & 0x7fffffff);
}

export function optionCompute(parseGraph: Pinned<Graph>, sourceIndex: u32): Pinned<Buf> | null {
  const loader = multiArrayListItemsLoader(parseGraph.inputFiles)[sourceIndex];
  if (!loaderCanHaveSourceMap(loader)) return null;
  const source = multiArrayListItemsSource(parseGraph.inputFiles)[sourceIndex];
  // Allocate from the worker's AST allocation state (installed by
  // `Worker.get`); ~12.5% escape-expansion slack matches `quoteForJson`'s
  // heuristic so the writer rarely reallocs. The slack is dropped with
  // the arena at bundle end, and `StringJoiner` only borrows a `&[u8]`
  // view downstream.
  const contents = cowDeref_U8s(source.contents);
  const buf = pinned(astAllocVecWithCapacity_U8(contents.length + int(u64(contents.length) >> 3n) + 8));
  buf.push(ch('"'));
  const result = writePreQuotedStringInner(contents, buf, ch('"'), false, true, Encoding.Utf8, vecWriteAll);
  if (result instanceof ThrownJsPrinterErrorError) unreachable();
  buf.push(ch('"'));
  return buf;
}

/**
 * Where export `name` of some file finally resolves to, plus the re-export
 * statements walked to get there. Memoized per `(file, name)` for the
 * duration of step 4 (`ImportMemberResolutions`) since the walk does not
 * depend on the importing file.
 */
export class ImportMemberResolution implements Value {
  constructor(
    readonly sourceIndex: u32,
    readonly ref: AstRef,
    readonly reExports: Pinned<Vec<Dependency>>,
  ) {}
}

class MatchImport implements Value {
  constructor(
    public alias: Bytes,
    public kind: MatchImportKind,
    public namespaceRef: AstRef,
    readonly sourceIndex: u32,
    public nameLoc: Loc,
    readonly otherSourceIndex: u32,
    readonly otherNameLoc: Loc,
    readonly ref: AstRef,
  ) {}

  moved(): MatchImport {
    return new MatchImport(
      this.alias,
      this.kind,
      this.namespaceRef,
      this.sourceIndex,
      this.nameLoc,
      this.otherSourceIndex,
      this.otherNameLoc,
      this.ref,
    );
  }

  clone(this: Pinned<MatchImport>): MatchImport {
    return new MatchImport(
      this.alias,
      this.kind,
      this.namespaceRef,
      this.sourceIndex,
      this.nameLoc,
      this.otherSourceIndex,
      this.otherNameLoc,
      this.ref,
    );
  }

  static default(): MatchImport {
    "use inline";
    return new MatchImport(
      /* alias */ storeStrDefault(),
      MatchImportKind.Ignore,
      /* namespaceRef */ refDefault(),
      /* sourceIndex */ 0,
      /* nameLoc */ locDefault(),
      /* otherSourceIndex */ 0,
      /* otherNameLoc */ locDefault(),
      refDefault(),
    );
  }

  eq(this: Pinned<MatchImport>, other: Pinned<MatchImport>): boolean {
    // Note: intentionally compares the raw fat pointer
    // (address + length metadata), not contents.
    return (
      addressOfBytes(this.alias) === addressOfBytes(other.alias) &&
      this.kind === other.kind &&
      refEq(this.namespaceRef, other.namespaceRef) &&
      this.sourceIndex === other.sourceIndex &&
      this.nameLoc === other.nameLoc &&
      this.otherSourceIndex === other.otherSourceIndex &&
      this.otherNameLoc === other.otherNameLoc &&
      refEq(this.ref, other.ref)
    );
  }
}

const enum MatchImportKind {
  /** The import is either external or undefined */
  Ignore,
  /** "sourceIndex" and "ref" are in use */
  Normal,
  /** "namespaceRef" and "alias" are in use */
  Namespace,
  /** Both "normal" and "namespace" */
  NormalAndNamespace,
  /** The import could not be evaluated due to a cycle */
  Cycle,
  /** The import is missing but came from a TypeScript file */
  ProbablyTypescriptType,
  /** The import resolved to multiple symbols via "export * from" */
  Ambiguous,
}

export class ChunkMeta implements Value {
  constructor(
    readonly imports: Inline<Pinned<ArrayHashMap<AstRef, true>>>,
    readonly exports: Inline<Pinned<ArrayHashMap<AstRef, true>>>,
    readonly dynamicImports: Inline<Pinned<ArrayHashMap<u32, true>>>,
    /**
     * Split `require()` targets, kept apart from `dynamicImports`
     * only so the metafile labels them `require-call`.
     */
    readonly requireImports: Inline<Pinned<ArrayHashMap<u32, true>>>,
  ) {}
}

/** The same context is observed from every worker thread. Each task only writes to its own `Chunk`. */
export class GenerateChunkCtx implements Value {
  constructor(
    readonly c: LinkerContext,
    /**
     * Backref to the full `chunks: &mut [Chunk]` slice owned by
     * `generateChunksInParallel`. The slice outlives every
     * `GenerateChunkCtx` (`each_ptr` joins the tasks), so `BackRef`'s
     * owner-outlives-holder invariant holds and per-task reads go through
     * safe `Deref`. Read-only: each task writes only through its own
     * `&mut Chunk`.
     */
    readonly chunks: BackRef<Lasting<Pinned<BundlerChunkChunk>[]>, Lasting<Pinned<BundlerChunkChunk>[]>>,
  ) {}
}

const enum FrameKind {
  Enter,
  AfterChild,
  Leave,
}
type Frame =
  | { readonly kind: FrameKind.Enter; readonly value: u32 }
  | { readonly kind: FrameKind.AfterChild; readonly sourceIndex: u32; readonly importRecordIndex: u32 }
  | { readonly kind: FrameKind.Leave; readonly value: u32 };

const enum TreeShakeWorkKind {
  File,
  Part,
}
type TreeShakeWork =
  | { readonly kind: TreeShakeWorkKind.File; readonly value: u32 }
  | { readonly kind: TreeShakeWorkKind.Part; readonly partIndex: u32; readonly sourceIndex: u32 };

const enum LoadedFilesKind {
  Unasked,
  AskedOnce,
  Listed,
}
type LoadedFiles =
  | { readonly kind: LoadedFilesKind.Unasked }
  | { readonly kind: LoadedFilesKind.AskedOnce }
  | { readonly kind: LoadedFilesKind.Listed; readonly value: Lasting<u32[]> };

/** Field-wise eq for `ImportTracker`. */
function importTrackerEq(a: ImportTracker, b: ImportTracker): boolean {
  "use inline";
  return a.sourceIndex === b.sourceIndex && refEq(a.importRef, b.importRef) && a.nameLoc === b.nameLoc;
}

/** One `X.name` read that can bind to an export. */
class PropertyAccess implements Value {
  constructor(
    readonly partIndex: usize,
    readonly base: AstRef,
    readonly targetSource: u32,
    readonly name: Bytes,
    readonly count: u32,
    readonly isCallTarget: boolean,
  ) {}
}

/** What following an import to its export needs. */
class ImportMatcher implements Value {
  constructor(
    readonly bundle: BundleV2,
    public ast: Pinned<MultiArrayListBundledAst>,
    readonly metaFlags: Lasting<Pinned<LinkerGraphFlags>[]>,
    readonly resolvedExports: Lasting<Pinned<StringArrayHashMap<Pinned<ExportData>>>[]>,
    readonly resolvedExportStar: Lasting<Pinned<ExportData>[]>,
    readonly topLevelSymbolToPartsOverlay: Lasting<Pinned<ArrayHashMap<AstRef, Pinned<Vec<u32>>>>[]>,
    readonly entryPointKinds: Lasting<LinkerGraphKind[]>,
    readonly codeSplitting: boolean,
    readonly outputFormat: Format,
    readonly symbols: Pinned<AstSymbolMap>,
    readonly cycleDetector: Pinned<Vec<ImportTracker>>,
    readonly log: Log,
  ) {}

  getSource(this: Pinned<ImportMatcher>, index: u32): Pinned<Source> {
    return multiArrayListItemsSource(this.bundle.graph.inputFiles)[index];
  }

  symbolMut(this: Pinned<ImportMatcher>, ref_: AstRef): Pinned<AstSymbol> {
    "use inline";
    const symbol = this.symbols.getMut(ref_);
    return symbol!;
  }

  isEsmNamespaceRef(this: Pinned<ImportMatcher>, sourceIndex: u32, ref_: AstRef): boolean {
    return isEsmNamespaceRef(this.ast, this.metaFlags, sourceIndex, ref_);
  }

  /**
   * Follows one step of an import chain: resolves what `tracker`'s import
   * points to in the target file and reports the match status.
   * `firstHop`: resolve export `alias` of file `source` directly instead of
   * reading `tracker`'s `NamedImport` and following its import record (used
   * by `resolveImportPropertyAccesses`, which starts from a namespace it
   * already resolved rather than from an import statement).
   */
  advanceImportTracker(this: Pinned<ImportMatcher>, tracker: ImportTracker, firstHop: [u32, Bytes] | null): ImportTrackerIterator {
    const id = tracker.sourceIndex;
    const exportsKind = multiArrayListItemsExportsKind(this.ast);
    const astFlags = bundledAstMultiArrayListItemsFlags(this.ast);
    const isImportStmt = firstHop === null;
    let otherSourceIndex: u32;
    let alias: Bytes | null;
    let aliasIsStar: boolean;
    let isExported: boolean;
    if (firstHop !== null) {
      const [source, firstHopAlias] = firstHop;
      otherSourceIndex = source;
      alias = firstHopAlias;
      aliasIsStar = false;
      isExported = false;
    } else {
      const ni = multiArrayListItemsNamedImports(this.ast)[id].get(tracker.importRef, refHash, refEq);
      if (ni === null) {
        // TODO: investigate if this is a bug: an import was added without being resolved
        return new ImportTrackerIterator(
          ImportTrackerStatus.External,
          /* value */ ImportTracker.default(),
          /* importData */ [],
          /* defaultAliasOf */ REF_NONE,
        );
      }
      const importRecords = multiArrayListItemsImportRecords(this.ast)[id];
      // Is this an external file?
      const record = importRecords.room[ni.importRecordIndex];
      if (!indexIsValid(record.sourceIndex))
        return new ImportTrackerIterator(
          ImportTrackerStatus.External,
          /* value */ ImportTracker.default(),
          /* importData */ [],
          /* defaultAliasOf */ REF_NONE,
        );
      // Barrel optimization: deferred import records point to empty ASTs
      if ((record.flags & FLAGS_IS_UNUSED) !== 0)
        return new ImportTrackerIterator(
          ImportTrackerStatus.External,
          /* value */ ImportTracker.default(),
          /* importData */ [],
          /* defaultAliasOf */ REF_NONE,
        );
      otherSourceIndex = record.sourceIndex;
      alias = ni.alias;
      aliasIsStar = ni.aliasIsStar;
      isExported = ni.isExported;
    }
    // Is this a disabled file?
    if (otherSourceIndex > this.ast.len || multiArrayListItemsSource(this.bundle.graph.inputFiles)[otherSourceIndex].path.isDisabled)
      return new ImportTrackerIterator(
        ImportTrackerStatus.Disabled,
        /* value */ new ImportTracker(indexInit<u32>(otherSourceIndex), locDefault(), refDefault()),
        /* importData */ [],
        /* defaultAliasOf */ REF_NONE,
      );
    const flags = astFlags[otherSourceIndex];
    // Is this a named import of a file without any exports?
    if (
      !aliasIsStar &&
      (flags & FLAGS_HAS_LAZY_EXPORT) !== 0 &&
      (flags & FLAGS_USES_EXPORT_KEYWORD) !== FLAGS_USES_EXPORT_KEYWORD &&
      (alias !== null ? !isText(alias, "default") : true) &&
      (flags & FLAGS_USES_EXPORTS_REF) !== FLAGS_USES_EXPORTS_REF &&
      (flags & FLAGS_USES_MODULE_REF) !== FLAGS_USES_MODULE_REF
    )
      return new ImportTrackerIterator(
        ImportTrackerStatus.CjsWithoutExports,
        /* value */ new ImportTracker(indexInit<u32>(otherSourceIndex), locDefault(), REF_NONE),
        /* importData */ [],
        /* defaultAliasOf */ REF_NONE,
      );
    const otherKind = exportsKind[otherSourceIndex];
    // Is this a CommonJS file?
    if (otherKind === ExportsKind.Cjs)
      return new ImportTrackerIterator(
        ImportTrackerStatus.Cjs,
        /* value */ new ImportTracker(indexInit<u32>(otherSourceIndex), locDefault(), REF_NONE),
        /* importData */ [],
        /* defaultAliasOf */ REF_NONE,
      );
    // The default import of a lifted CommonJS module is `module.exports`,
    // which is its namespace: bind it like `import * as X`. `ns.default` on
    // `import * as ns` (a generated item) reads the namespace object's own
    // `default` key when the module exports one.
    if (
      isImportStmt &&
      !aliasIsStar &&
      (flags & FLAGS_COMMONJS_LIFTED_TO_ESM) !== 0 &&
      alias !== null &&
      isText(alias, "default") &&
      !LinkerContext.liftedDefaultImportNeedsWrapper(
        multiArrayListItemsModuleType(this.ast)[id],
        multiArrayListItemsNamedExports(this.ast)[otherSourceIndex],
      )
    ) {
      const const2 = this.symbols.getConst(tracker.importRef);
      if (!(
        const2 !== null &&
        const2.importItemStatus === ImportItemStatus.Generated &&
        this.resolvedExports[otherSourceIndex].get(letters("default")) !== null
      )) {
        const matchingExport = this.resolvedExportStar[otherSourceIndex];
        // ESM exports
        // CommonJS exports
        // Just warn about it and replace the import with "undefined"
        return new ImportTrackerIterator(
          ImportTrackerStatus.Found,
          /* value */ matchingExport.data,
          vecSlice<Vec<ImportData>, ImportData>(matchingExport.potentiallyAmbiguousExportStarRefs),
          /* defaultAliasOf */ REF_NONE,
        );
      }
    }
    // Match this import star with an export star from the imported file
    if (aliasIsStar) {
      const matchingExport = this.resolvedExportStar[otherSourceIndex];
      if (refIsValid(matchingExport.data.importRef))
        return new ImportTrackerIterator(
          ImportTrackerStatus.Found,
          /* value */ matchingExport.data,
          vecSlice<Vec<ImportData>, ImportData>(matchingExport.potentiallyAmbiguousExportStarRefs),
          /* defaultAliasOf */ REF_NONE,
        );
    }
    // Match this import up with an export from the imported file
    const matchingExport = this.resolvedExports[otherSourceIndex].get(alias!);
    if (matchingExport !== null) {
      const defaultAliasOf =
        isText(alias!, "default") && matchingExport.data.sourceIndex === otherSourceIndex
          ? multiArrayListItemsExportDefaultAliasOfImport(this.ast)[otherSourceIndex]
          : REF_NONE;
      // Check to see if this is a re-export of another import
      // Check to see if this is a re-export of another import
      return new ImportTrackerIterator(
        ImportTrackerStatus.Found,
        /* value */ new ImportTracker(matchingExport.data.sourceIndex, matchingExport.data.nameLoc, matchingExport.data.importRef),
        vecSlice<Vec<ImportData>, ImportData>(matchingExport.potentiallyAmbiguousExportStarRefs),
        defaultAliasOf,
      );
    }
    // Is this a file with dynamic exports?
    const isCommonjsToEsm = (flags & FLAGS_FORCE_CJS_TO_ESM) !== 0;
    if (exportsKindIsEsmWithDynamicFallback(otherKind) || isCommonjsToEsm) {
      const sourceIndex = indexInit<u32>(otherSourceIndex);
      const importRef = multiArrayListItemsExportsRef(this.ast)[otherSourceIndex];
      return new ImportTrackerIterator(
        isCommonjsToEsm ? ImportTrackerStatus.DynamicFallbackInteropDefault : ImportTrackerStatus.DynamicFallback,
        /* value */ new ImportTracker(sourceIndex, locDefault(), importRef),
        /* importData */ [],
        /* defaultAliasOf */ REF_NONE,
      );
    }
    // Missing re-exports in TypeScript files are indistinguishable from types
    const otherLoader = multiArrayListItemsLoader(this.bundle.graph.inputFiles)[otherSourceIndex];
    if (isExported && loaderIsTypescript(otherLoader))
      return new ImportTrackerIterator(
        ImportTrackerStatus.ProbablyTypescriptType,
        /* value */ ImportTracker.default(),
        /* importData */ [],
        /* defaultAliasOf */ REF_NONE,
      );
    return new ImportTrackerIterator(
      ImportTrackerStatus.NoMatch,
      /* value */ new ImportTracker(indexInit<u32>(otherSourceIndex), locDefault(), refDefault()),
      /* importData */ [],
      /* defaultAliasOf */ REF_NONE,
    );
  }

  /**
   * Walks an import chain (through re-exports) to its final target and
   * returns how the import should be bound, collecting any re-export
   * dependencies along the way.
   */
  matchImportWithExport(this: Pinned<ImportMatcher>, initTracker: ImportTracker, reExports: Pinned<Vec<Dependency>>): MatchImport {
    return this.matchImportWithExportInner(initTracker, null, reExports);
  }

  /** `firstHop`: see `advanceImportTracker`. */
  matchImportWithExportInner(
    this: Pinned<ImportMatcher>,
    initTracker: ImportTracker,
    firstHop: [u32, Bytes] | null,
    reExports: Pinned<Vec<Dependency>>,
  ): MatchImport {
    const cycleDetectorTop = this.cycleDetector.length;
    // Note: `cycleDetector` is restored by an explicit
    // `truncate` after the `'loop_` below — the only
    // exits are the three `return`s that follow it, so a single post-loop
    // truncate covers every path.
    let tracker = initTracker;
    const ambiguousResults = pinned(new Vec<Pinned<MatchImport>>());
    let result: Pinned<MatchImport> = MatchImport.default();
    // `export default X` with `X` an import: keep following `X`, but only
    // keep that answer if it ends at a module namespace (whose identity is
    // fixed, so the default's snapshot of it is the live value). Otherwise
    // restore the binding to the `default` variable itself.
    let defaultAliasCheckpoint: [Pinned<MatchImport>, usize, usize] | null = null;
    outer: for (;;) {
      // Make sure we avoid infinite loops trying to resolve cycles:
      //
      //   // foo.js
      //   export {a as b} from './foo.js'
      //   export {b as c} from './foo.js'
      //   export {c as a} from './foo.js'
      //
      // This uses a O(n^2) array scan instead of a O(n) map because the vast
      // majority of cases have one or two elements
      //
      // Scan the whole stack, not just this call's entries. The entries below
      // `cycleDetectorTop` are from callers tracing this chain as an
      // "export * from" alternative.
      for (const prevTracker of this.cycleDetector.all()) {
        if (importTrackerEq(tracker, prevTracker)) {
          result = new MatchImport(
            /* alias */ storeStrDefault(),
            MatchImportKind.Cycle,
            /* namespaceRef */ refDefault(),
            /* sourceIndex */ 0,
            /* nameLoc */ locDefault(),
            /* otherSourceIndex */ 0,
            /* otherNameLoc */ locDefault(),
            refDefault(),
          );
          // Imports from external modules should not be converted to CommonJS
          // if the output format preserves the original ES6 import statements
          break outer;
        }
      }
      if (indexIsInvalid(tracker.sourceIndex)) break;
      const prevSourceIndex = tracker.sourceIndex;
      this.cycleDetector.push(tracker);
      // Resolve the import by one step
      const isFirstHopOverride = firstHop !== null;
      const old = firstHop;
      firstHop = null;
      const advanced = this.advanceImportTracker(tracker, old);
      const { value: nextTracker, status, defaultAliasOf } = advanced;
      // The override hop has no `NamedImport` for the branches below to
      // report against; the caller pre-checked that the export exists.
      if (isFirstHopOverride && status !== ImportTrackerStatus.Found) break;
      // While speculatively following `export default X`, anything but a
      // clean hop means the default keeps its own binding; bail before the
      // branches below log or mutate anything (the checkpoint restores).
      if (defaultAliasCheckpoint !== null && status !== ImportTrackerStatus.Found) break;
      const potentiallyAmbiguousExportStarRefs = advanced.importData;
      switch (status) {
        case ImportTrackerStatus.Cjs:
        case ImportTrackerStatus.CjsWithoutExports:
        case ImportTrackerStatus.Disabled:
        case ImportTrackerStatus.External: {
          if (status === ImportTrackerStatus.External && formatKeepEs6ImportExportSyntax(this.outputFormat)) break outer;
          // If it's a CommonJS or external file, rewrite the import to a
          // property access. Don't do this if the namespace reference is invalid
          // though. This is the case for star imports, where the import is the
          // namespace.
          const namedImport = multiArrayListItemsNamedImports(this.ast)[prevSourceIndex].get(tracker.importRef, refHash, refEq)!;
          if (refIsValid(namedImport.namespaceRef)) {
            if (result.kind === MatchImportKind.Normal) {
              result.kind = MatchImportKind.NormalAndNamespace;
              result.namespaceRef = namedImport.namespaceRef;
              result.alias = namedImport.alias!;
            } else {
              result = new MatchImport(
                namedImport.alias!,
                MatchImportKind.Namespace,
                namedImport.namespaceRef,
                /* sourceIndex */ 0,
                /* nameLoc */ locDefault(),
                /* otherSourceIndex */ 0,
                /* otherNameLoc */ locDefault(),
                refDefault(),
              );
            }
          }
          // Warn about importing from a file that is known to not have any exports
          if (status === ImportTrackerStatus.CjsWithoutExports && !this.isCallRecord(prevSourceIndex, namedImport.importRecordIndex)) {
            const source = this.getSource(tracker.sourceIndex);
            const alias = namedImport.alias!;
            this.log.addRangeWarningFmt(
              source,
              source.rangeOfIdentifier(namedImport.aliasLoc),
              `Import "${asUtf8(alias)}" will always be undefined because the file "${asUtf8(source.path.pretty)}" has no exports`,
            );
          }
          // External
          break;
        }
        case ImportTrackerStatus.DynamicFallbackInteropDefault: {
          // if the file was rewritten from CommonJS into ESM
          // and the developer imported an export that doesn't exist
          // We don't do a runtime error since that CJS would have returned undefined.
          const namedImport = multiArrayListItemsNamedImports(this.ast)[prevSourceIndex].get(tracker.importRef, refHash, refEq)!;
          if (refIsValid(namedImport.namespaceRef)) {
            this.symbolMut(tracker.importRef).importItemStatus = ImportItemStatus.Missing;
            result.kind = MatchImportKind.NormalAndNamespace;
            result.namespaceRef = tracker.importRef;
            result.alias = namedImport.alias!;
            result.nameLoc = namedImport.aliasLoc;
          }
          break;
        }
        case ImportTrackerStatus.DynamicFallback: {
          // If it's a file with dynamic export fallback, rewrite the import to a property access
          const namedImport = multiArrayListItemsNamedImports(this.ast)[prevSourceIndex].get(tracker.importRef, refHash, refEq)!;
          if (refIsValid(namedImport.namespaceRef)) {
            if (result.kind === MatchImportKind.Normal) {
              result.kind = MatchImportKind.NormalAndNamespace;
              result.namespaceRef = nextTracker.importRef;
              result.alias = namedImport.alias!;
            } else {
              result = new MatchImport(
                namedImport.alias!,
                MatchImportKind.Namespace,
                /* namespaceRef */ nextTracker.importRef,
                /* sourceIndex */ 0,
                /* nameLoc */ locDefault(),
                /* otherSourceIndex */ 0,
                /* otherNameLoc */ locDefault(),
                refDefault(),
              );
            }
          }
          break;
        }
        case ImportTrackerStatus.NoMatch: {
          // Report mismatched imports and exports
          const namedImport = multiArrayListItemsNamedImports(this.ast)[prevSourceIndex].get(tracker.importRef, refHash, refEq)!;
          const source = this.getSource(prevSourceIndex);
          const nextSource = this.getSource(nextTracker.sourceIndex);
          const r = source.rangeOfIdentifier(namedImport.aliasLoc);
          const alias = namedImport.alias!;
          // Report mismatched imports and exports
          const symbol = this.symbolMut(tracker.importRef);
          if (symbol.importItemStatus === ImportItemStatus.Generated) {
            // This is a debug message instead of an error because although it
            // appears to be a named import, it's actually an automatically-
            // generated named import that was originally a property access on an
            // import star namespace object. Normally this property access would
            // just resolve to undefined at run-time instead of failing at binding-
            // time, so we emit a debug message and rewrite the value to the literal
            // "undefined" instead of emitting an error.
            symbol.importItemStatus = ImportItemStatus.Missing;
            // A name read off `import()` / `require()` is `undefined`
            // at run time too, so there is nothing to say.
            if (!this.isCallRecord(prevSourceIndex, namedImport.importRecordIndex)) {
              if (this.bundle.transpiler.resolver.opts.target === Target.Browser && Alias.has(nextSource.path.pretty, Target.Bun, false)) {
                this.log.addRangeWarningFmtWithNote(
                  source,
                  r,
                  `Browser polyfill for module "${asUtf8(nextSource.path.pretty)}" doesn't have a matching export named "${asUtf8(alias)}"`,
                  'Bun\'s bundler defaults to browser builds instead of node or bun builds. If you want to use node or bun builds, you can set the target to "node" or "bun" in the transpiler options.',
                  r,
                );
              } else {
                this.log.addRangeWarningFmt(
                  source,
                  r,
                  `Import "${asUtf8(alias)}" will always be undefined because there is no matching export in "${asUtf8(nextSource.path.pretty)}"`,
                );
              }
            }
          } else if (this.bundle.transpiler.resolver.opts.target === Target.Browser && startsWith(nextSource.path.text, IMPORT_PATH)) {
            this.log.addRangeErrorFmtWithNote(
              source,
              r,
              `Browser polyfill for module "${asUtf8(nextSource.path.pretty)}" doesn't have a matching export named "${asUtf8(alias)}"`,
              'Bun\'s bundler defaults to browser builds instead of node or bun builds. If you want to use node or bun builds, you can set the target to "node" or "bun" in the transpiler options.',
              r,
            );
          } else {
            this.log.addRangeErrorFmt(source, r, `No matching export in "${asUtf8(nextSource.path.pretty)}" for import "${asUtf8(alias)}"`);
          }
          break;
        }
        case ImportTrackerStatus.ProbablyTypescriptType:
          // Omit this import from any namespace export code we generate for
          // import star statements (i.e. "import * as ns from 'path'")
          result = new MatchImport(
            /* alias */ storeStrDefault(),
            MatchImportKind.ProbablyTypescriptType,
            /* namespaceRef */ refDefault(),
            /* sourceIndex */ 0,
            /* nameLoc */ locDefault(),
            /* otherSourceIndex */ 0,
            /* otherNameLoc */ locDefault(),
            refDefault(),
          );
          break;
        default: {
          // If there are multiple ambiguous results due to use of "export * from"
          // statements, trace them all to see if they point to different things.
          for (const ambiguousTracker of potentiallyAmbiguousExportStarRefs) {
            // If this is a re-export of another import, follow the import
            if (
              multiArrayListItemsNamedImports(this.ast)[ambiguousTracker.data.sourceIndex].contains(
                ambiguousTracker.data.importRef,
                refHash,
                refEq,
              )
            ) {
              const ambig = pinned(this.matchImportWithExport(ambiguousTracker.data, reExports));
              ambiguousResults.push(ambig);
            } else {
              ambiguousResults.push(
                new MatchImport(
                  /* alias */ storeStrDefault(),
                  MatchImportKind.Normal,
                  /* namespaceRef */ refDefault(),
                  ambiguousTracker.data.sourceIndex,
                  ambiguousTracker.data.nameLoc,
                  /* otherSourceIndex */ 0,
                  /* otherNameLoc */ locDefault(),
                  ambiguousTracker.data.importRef,
                ),
              );
            }
          }
          // Defer the actual binding of this import until after we generate
          // namespace export code for all files. This has to be done for all
          // import-to-export matches, not just the initial import to the final
          // export, since all imports and re-exports must be merged together
          // for correctness.
          result = new MatchImport(
            /* alias */ storeStrDefault(),
            MatchImportKind.Normal,
            /* namespaceRef */ refDefault(),
            nextTracker.sourceIndex,
            nextTracker.nameLoc,
            /* otherSourceIndex */ 0,
            /* otherNameLoc */ locDefault(),
            nextTracker.importRef,
          );
          // Depend on the statement(s) that declared this import symbol in the
          // original file
          const deps = topLevelSymbolToParts(
            this.topLevelSymbolToPartsOverlay,
            multiArrayListItemsTopLevelSymbolsToParts(this.ast),
            prevSourceIndex,
            tracker.importRef,
          );
          reExports.reserve(deps.length);
          for (const dep of deps) reExports.push(new Dependency(indexInit<u32>(tracker.sourceIndex), dep));
          // If this is a re-export of another import, continue for another
          // iteration of the loop to resolve that import as well
          const nextId = nextTracker.sourceIndex;
          if (multiArrayListItemsNamedImports(this.ast)[nextId].contains(nextTracker.importRef, refHash, refEq)) {
            tracker = nextTracker;
            continue;
          }
          if (refIsValid(defaultAliasOf)) {
            if (defaultAliasCheckpoint === null) defaultAliasCheckpoint = [result.clone(), reExports.length, ambiguousResults.length];
            tracker = new ImportTracker(nextTracker.sourceIndex, nextTracker.nameLoc, defaultAliasOf);
            continue;
          }
          break;
        }
      }
      break;
    }
    // Spec `defer`: restore cycle_detector to its entry length now that the
    // loop is done. All remaining exit paths are below this point.
    this.cycleDetector.truncate(cycleDetectorTop);
    if (defaultAliasCheckpoint !== null) {
      const [defaultResult, reExportsLen, ambiguousLen] = defaultAliasCheckpoint;
      if (!(result.kind === MatchImportKind.Normal && this.isEsmNamespaceRef(result.sourceIndex, result.ref))) {
        result = defaultResult;
        reExports.truncate(reExportsLen);
        ambiguousResults.truncate(ambiguousLen);
      }
    }
    // If there is a potential ambiguity, all results must be the same
    for (const ambig of ambiguousResults.all()) {
      if (!ambig.eq(result)) {
        if (result.kind === ambig.kind && ambig.kind === MatchImportKind.Normal && ambig.nameLoc !== 0 && result.nameLoc !== 0)
          return new MatchImport(
            /* alias */ storeStrDefault(),
            MatchImportKind.Ambiguous,
            /* namespaceRef */ refDefault(),
            result.sourceIndex,
            result.nameLoc,
            ambig.sourceIndex,
            ambig.nameLoc,
            refDefault(),
          );
        return new MatchImport(
          /* alias */ storeStrDefault(),
          MatchImportKind.Ambiguous,
          /* namespaceRef */ refDefault(),
          /* sourceIndex */ 0,
          /* nameLoc */ locDefault(),
          /* otherSourceIndex */ 0,
          /* otherNameLoc */ locDefault(),
          refDefault(),
        );
      }
    }
    return result.moved();
  }

  /**
   * The record of a named import in `sourceIndex` is an `import()` or a
   * `require()`, so the name is read off the call's result.
   */
  isCallRecord(this: Pinned<ImportMatcher>, sourceIndex: u32, recordIndex: u32): boolean {
    const all = multiArrayListItemsImportRecords(this.ast)[sourceIndex];
    if (recordIndex >= all.length) return false;
    const record = all.room[recordIndex];
    const kind = record.kind;
    return kind === ImportKind.Dynamic || kind === ImportKind.Require;
  }

  /**
   * An item read off an `import()` / `require()` result is bound only to an
   * export the importer may read directly. Otherwise it reads as written:
   * `ns.a` off the namespace object, or the local a pattern binds.
   */
  callRecordBinds(this: Pinned<ImportMatcher>, sourceIndex: u32, recordIndex: u32): boolean {
    const record = multiArrayListItemsImportRecords(this.ast)[sourceIndex].room[recordIndex];
    // Its own chunk: the name is a binding of the loaded module.
    // `require()` returns this export, not the namespace.
    return (
      indexIsValid(record.sourceIndex) &&
      !isExternalDynamicImport(this.codeSplitting, this.entryPointKinds, record, sourceIndex) &&
      !(record.kind === ImportKind.Require && this.resolvedExports[record.sourceIndex].contains(letters("module.exports")))
    );
  }

  /** Whether the export an item of such a record matched can stand in for it. */
  bindsCallItem(
    this: Pinned<ImportMatcher>,
    sourceIndex: u32,
    importRef: AstRef,
    namedImport: Pinned<NamedImport>,
    result: Pinned<MatchImport>,
  ): boolean {
    // A lifted CommonJS export changes through `exports.x = …`, which the
    // parser does not record as an assignment.
    if (
      result.kind !== MatchImportKind.Normal ||
      (bundledAstMultiArrayListItemsFlags(this.ast)[result.sourceIndex] & FLAGS_COMMONJS_LIFTED_TO_ESM) !== 0
    )
      return false;
    // `ns.a` is a live read, but a pattern copies the value: a local it
    // binds stays a copy of an export that can change.
    const const2 = this.symbols.getConst(importRef);
    const isPatternLocal = const2 !== null && const2.namespaceAlias === null;
    if (!isPatternLocal) return true;
    const export_ = this.symbols.getConst(result.ref);
    if (export_ === null) return true;
    // Assigned by code, by a direct `eval`, or by an external module.
    if (export_.hasBeenAssignedTo() || export_.mustNotBeRenamed() || export_.kind === AstSymbolKind.Import) return false;
    // A `require()` can run while the importee initializes. Only a function
    // declaration and a namespace object have their value before that.
    const record = multiArrayListItemsImportRecords(this.ast)[sourceIndex].room[namedImport.importRecordIndex];
    return record.kind !== ImportKind.Require || kindIsFunction(export_.kind) || this.isEsmNamespaceRef(result.sourceIndex, result.ref);
  }

  /** Must `X.name()` keep `X` as `this`, where `X.name` is export `ref_`? */
  methodCallNeedsThis(this: Pinned<ImportMatcher>, sourceIndex: u32, ref_: AstRef): boolean {
    return (
      (bundledAstMultiArrayListItemsFlags(this.ast)[sourceIndex] & FLAGS_COMMONJS_LIFTED_TO_ESM) !== 0 &&
      this.symbols.getConst(ref_)?.callIgnoresThis() !== true
    );
  }

  /** `ns.name()` for `import * as ns`. An unbound item prints as `ns.name`. */
  methodCallItemNeedsThis(
    this: Pinned<ImportMatcher>,
    importRef: AstRef,
    namedImport: Pinned<NamedImport>,
    result: Pinned<MatchImport>,
  ): boolean {
    const holds =
      this.outputFormat !== Format.InternalBakeDev &&
      refIsValid(namedImport.namespaceRef) &&
      isSomeAnd(this.symbols.getConst(importRef), symbol2 => symbol2.calledAsMethod() && symbol2.namespaceAlias !== null);
    return holds && this.methodCallNeedsThis(result.sourceIndex, result.ref);
  }

  /** Records a `Normal`/`NormalAndNamespace` match for `importRef`. */
  bindMatchedImport(
    this: Pinned<ImportMatcher>,
    importsToBind: Pinned<ArrayHashMap<AstRef, ImportData>>,
    importRef: AstRef,
    result: Pinned<MatchImport>,
    reExports: Pinned<Vec<Dependency>>,
  ): void {
    importsToBind.put(
      importRef,
      new ImportData(reExports, new ImportTracker(indexInit<u32>(result.sourceIndex), locDefault(), result.ref)),
      autoContextHash_AstRef,
      autoContextEql_AstRef,
    );
    if (result.kind === MatchImportKind.NormalAndNamespace) {
      const next = astBox_NamespaceAlias(
        new NamespaceAlias(result.namespaceRef, result.alias, /* wasOriginallyPropertyAccess */ false, /* importRecordIndex */ 0xffffffff),
      );
      this.symbolMut(importRef).namespaceAlias = next;
    }
  }

  /** The accesses for `bindImportPropertyAccesses`, and which of them have to stay as written. */
  resolveImportPropertyAccesses(
    this: Pinned<ImportMatcher>,
    sourceIndex: u32,
    importsToBind: Pinned<ArrayHashMap<AstRef, ImportData>>,
    memberResolutions: Pinned<HashMap<[u32, Bytes], ImportMemberResolution | null, AutoHashContext, typeof OfAutoHashContext17>>,
  ): [Pinned<Vec<PropertyAccess>>, Pinned<Vec<[AstRef, Bytes]>>] {
    if (this.outputFormat === Format.InternalBakeDev) return [new Vec<PropertyAccess>(), new Vec<[u64, Bytes]>()];
    const accesses = pinned(new Vec<PropertyAccess>());
    const all = multiArrayListItemsParts(this.ast)[sourceIndex].all();
    for (let partIndex = 0; partIndex < all.length; partIndex++) {
      const uses = all[partIndex].importSymbolPropertyUses;
      if (uses === null) continue;
      const keys = uses.getKeys();
      const values = uses.getValues<
        Pinned<StringHashMap<PropertyUse, Vec<PropertyUse>, typeof OfBytes3>>,
        Vec<Pinned<StringHashMap<PropertyUse, Vec<PropertyUse>, typeof OfBytes3>>>,
        Pinned<StringHashMap<PropertyUse, Vec<PropertyUse>, typeof OfBytes3>>
      >();
      const count = Math.min(keys.length, values.length);
      for (let i = 0; i < count; i++) {
        const base = keys[i];
        const properties = values[i];
        const importData = importsToBind.get(base, refHash, refEq);
        if (importData === null) continue;
        const target = importData.data;
        const targetSource = target.sourceIndex;
        if (!this.isEsmNamespaceRef(targetSource, target.importRef)) continue;
        const resolvedExports = this.resolvedExports[targetSource];
        const iterator = pinned(properties.inner.iter());
        for (let next = iterator.next(); next !== null; next = iterator.next()) {
          const [name, propUse] = next;
          // Missing, or only reachable through `export *` from CommonJS: stays an access.
          const index = resolvedExports.getIndex(name);
          let name2: Bytes;
          if (index !== null) {
            name2 = resolvedExports.inner.getKeys()[index];
          } else if (
            isText(name, "default") &&
            (bundledAstMultiArrayListItemsFlags(this.ast)[targetSource] & FLAGS_COMMONJS_LIFTED_TO_ESM) !== 0 &&
            !LinkerContext.liftedDefaultImportNeedsWrapper(
              multiArrayListItemsModuleType(this.ast)[sourceIndex],
              multiArrayListItemsNamedExports(this.ast)[targetSource],
            )
          ) {
            // `default` of a lifted CommonJS module is the namespace itself.
            const entry = memberResolutions.entry([targetSource, letters("default")], autoHashContextCtxEql_U32AndStoreStr);
            let importMemberResolution: Aim<ImportMemberResolution | null>;
            if (entry.kind === MapEntryKind.Occupied) {
              const o = entry.value;
              const at = o.idx;
              const slot = o.map.slots.room[at];
              if (slot === null) unreachable();
              importMemberResolution = new ToPlace<ImportMemberResolution | null>(
                () => slot[1],
                importMemberResolution2 => {
                  o.map.slots.room[at] = [slot[0], importMemberResolution2];
                },
              );
            } else {
              const v = entry.value;
              const value = new ImportMemberResolution(targetSource, target.importRef, new Vec<Dependency>());
              const idx = v.map.getOrPutSlot(v.key)[0];
              v.map.slots.room[idx] = [v.key, value];
              const slot = v.map.slots.room[idx];
              if (slot === null) unreachable();
              importMemberResolution = new ToPlace<ImportMemberResolution | null>(
                () => slot[1],
                importMemberResolution2 => {
                  v.map.slots.room[idx] = [slot[0], importMemberResolution2];
                },
              );
            }
            name2 = letters("default");
          } else {
            continue;
          }
          accesses.push(new PropertyAccess(partIndex, base, targetSource, name2, propUse.countEstimate, propUse.isCallTarget));
        }
      }
    }
    for (const access of accesses.all()) {
      const key = access.targetSource;
      const accessKey = access.name;
      if (memberResolutions.containsKey([key, accessKey], autoHashContextCtxHash_U32AndStoreStr)) continue;
      this.cycleDetector.length = 0;
      const reExports = pinned(astAllocVec<Dependency>());
      const result = pinned(
        this.matchImportWithExportInner(
          new ImportTracker(indexInit<u32>(access.targetSource), locDefault(), refDefault()),
          [key, accessKey],
          reExports,
        ),
      );
      const kind = result.kind;
      const resolved =
        kind === MatchImportKind.Normal || kind === MatchImportKind.NormalAndNamespace
          ? new ImportMemberResolution(result.sourceIndex, result.ref, vecOf(reExports.all().slice()))
          : null;
      memberResolutions.insertU32AndBytes([key, accessKey], resolved);
    }
    // The printer substitutes every `X.name` of the file, so one call that needs `X` as `this` keeps them all.
    const keepsThis = pinned(new Vec<[u64, Bytes]>());
    for (const access of accesses.all()) {
      if (access.isCallTarget) {
        const resolved = defined(memberResolutions.getU32AndBytes([access.targetSource, access.name]));
        if (resolved !== null && this.methodCallNeedsThis(resolved.sourceIndex, resolved.ref)) keepsThis.push([access.base, access.name]);
      }
    }
    return [accesses, keepsThis];
  }
}

/** Is `ref_` the `exports` object, so the namespace, of ES module `sourceIndex`? */
function isEsmNamespaceRef(
  ast: Pinned<MultiArrayListBundledAst>,
  metaFlags: Lasting<Pinned<LinkerGraphFlags>[]>,
  sourceIndex: u32,
  ref_: AstRef,
): boolean {
  const holds =
    sourceIndex < ast.len &&
    refEq(ref_, multiArrayListItemsExportsRef(ast)[sourceIndex]) &&
    holdsFor(
      multiArrayListItemsExportsKind(ast)[sourceIndex],
      it => it === ExportsKind.Esm || it === ExportsKind.EsmWithDynamicFallback || it === ExportsKind.EsmWithDynamicFallbackFromCjs,
    );
  return holds && metaFlags[sourceIndex].wrap !== WrapKind.Cjs;
}

export class StmtList implements Value {
  constructor(
    readonly insideWrapperPrefix: Inline<Pinned<InsideWrapperPrefix>>,
    readonly outsideWrapperPrefix: Inline<Pinned<Vec<Stmt>>>,
    readonly insideWrapperSuffix: Inline<Pinned<Vec<Stmt>>>,
    readonly allStmts: Inline<Pinned<Vec<Stmt>>>,
  ) {}

  reset(this: Pinned<StmtList>): void {
    "use inline";
    this.insideWrapperPrefix.reset();
    this.outsideWrapperPrefix.length = 0;
    this.insideWrapperSuffix.length = 0;
    this.allStmts.length = 0;
  }

  static init(): StmtList {
    "use inline";
    return new StmtList(
      InsideWrapperPrefix.init(),
      /* outsideWrapperPrefix */ new Vec<Stmt>(),
      /* insideWrapperSuffix */ new Vec<Stmt>(),
      new Vec<Stmt>(),
    );
  }

  appendSlice(this: Pinned<StmtList>, list: StmtListWhich, stmts: Lasting<Stmt[]>): void {
    "use inline";
    switch (list) {
      case StmtListWhich.OutsideWrapperPrefix:
        this.outsideWrapperPrefix.add(stmts);
        return;
      case StmtListWhich.InsideWrapperSuffix:
        this.insideWrapperSuffix.add(stmts);
        return;
      default:
        this.allStmts.add(stmts);
        return;
    }
  }

  append(this: Pinned<StmtList>, list: StmtListWhich, stmt: Stmt): void {
    "use inline";
    switch (list) {
      case StmtListWhich.OutsideWrapperPrefix:
        this.outsideWrapperPrefix.push(stmt);
        return;
      case StmtListWhich.InsideWrapperSuffix:
        this.insideWrapperSuffix.push(stmt);
        return;
      default:
        this.allStmts.push(stmt);
        return;
    }
  }
}

class InsideWrapperPrefix implements Value {
  constructor(
    readonly stmts: Inline<Pinned<Vec<Stmt>>>,
    public syncDependenciesEnd: usize,
    public hasAsyncDependency: boolean,
  ) {}

  static init(): InsideWrapperPrefix {
    return new InsideWrapperPrefix(new Vec<Stmt>(), 0, false);
  }

  reset(this: Pinned<InsideWrapperPrefix>): void {
    "use inline";
    this.stmts.length = 0;
    this.syncDependenciesEnd = 0;
    this.hasAsyncDependency = false;
  }

  /** A directive stays ahead of the dependency calls inserted at `syncDependenciesEnd`. */
  appendDirective(this: Pinned<InsideWrapperPrefix>, stmt: Stmt): void {
    "use inline";
    this.stmts.push(stmt);
    this.syncDependenciesEnd++;
  }

  appendNonDependency(this: Pinned<InsideWrapperPrefix>, stmt: Stmt): void {
    this.stmts.push(stmt);
  }

  appendNonDependencySlice(this: Pinned<InsideWrapperPrefix>, stmts: Lasting<Stmt[]>): void {
    this.stmts.add(stmts);
  }

  appendSyncDependency(this: Pinned<InsideWrapperPrefix>, callExpr: Expr): void {
    "use inline";
    this.stmts.insert(this.syncDependenciesEnd, Stmt.alloc(pinned(new SExpr(callExpr, false)), callExpr.loc));
    this.syncDependenciesEnd++;
  }

  appendAsyncDependency(this: Pinned<InsideWrapperPrefix>, callExpr: Expr, promiseAllRef: AstRef): void {
    if (!this.hasAsyncDependency) {
      this.hasAsyncDependency = true;
      const syncDependenciesEnd = this.syncDependenciesEnd;
      const value = Expr.init(pinned(new Await(callExpr)), LOC_EMPTY, ownIntoDataStore);
      this.stmts.insert(syncDependenciesEnd, Stmt.alloc(pinned(new SExpr(value, false)), LOC_EMPTY));
      return;
    }
    // Note: deep AST mutation chain — `s_expr_mut`/`e_await_mut`/
    // `e_call_mut`/`e_array_mut` return `Option`; `.unwrap()` panics on
    // shape mismatch.
    const at = this.syncDependenciesEnd;
    const ref = new Ref<AstStmtData>(this.stmts.room[at].data);
    const result = dataSExprMut(ref);
    this.stmts.room[at] = this.stmts.room[at].withData(ref.value);
    const ref2 = new Ref<AstExprData>(result!.value.data);
    const awaitMut = dataEAwaitMut(ref2);
    result!.value = result!.value.withData(ref2.value);
    let firstDepCallExpr = awaitMut!.value;
    const ref3 = new Ref<AstExprData>(firstDepCallExpr.data);
    const callMut = dataECallMut(ref3);
    firstDepCallExpr = firstDepCallExpr.withData(ref3.value);
    const call = callMut!;
    if (refEql(dataEIdentifier(call.target.data)!, promiseAllRef)) {
      // `await __promiseAll` already in place, append to the array argument
      const ref = new Ref<AstExprData>(call.args.room[0].data);
      const arrayMut = dataEArrayMut(ref);
      call.args.room[0] = call.args.room[0].withData(ref.value);
      arrayMut!.items.push(callExpr);
    } else {
      // convert single `await init_` to `await __promiseAll([init_1(), init_2()])`
      const promiseAll = Expr.init<AstEIdentifier>(promiseAllRef, LOC_EMPTY, identifierIntoDataStore);
      const items = pinned(vecInitCapacity<Expr>(2));
      vecAppendSliceAssumeCapacity(items, [firstDepCallExpr, callExpr]);
      const args = pinned(vecInitCapacity<Expr>(1));
      vecAppendAssumeCapacity(
        args,
        Expr.init(
          new EArray(
            items.moved(),
            /* commaAfterSpread */ LOC_EMPTY,
            /* isSingleLine */ false,
            /* isParenthesized */ false,
            /* wasOriginallyMacro */ false,
            /* closeBracketLoc */ LOC_EMPTY,
          ),
          LOC_EMPTY,
          ownIntoDataStore,
        ),
      );
      const promiseAllCall = Expr.init(
        pinned(
          new Call(
            /* target */ promiseAll,
            args.moved(),
            /* optionalChain */ null,
            CallKind.AsPrinted,
            /* closeParenLoc */ LOC_EMPTY,
            /* canBeUnwrappedIfUnused */ CallUnwrap.Never,
            /* wasJsxElement */ false,
          ),
        ),
        LOC_EMPTY,
        ownIntoDataStore,
      );
      // replace the `await init_` expr with `await __promiseAll`
      const next = Stmt.alloc(
        pinned(new SExpr(Expr.init(pinned(new Await(promiseAllCall)), LOC_EMPTY, ownIntoDataStore), false)),
        LOC_EMPTY,
      );
      this.stmts.room[this.syncDependenciesEnd] = next;
    }
  }
}

export const enum StmtListWhich {
  OutsideWrapperPrefix,
  InsideWrapperSuffix,
  AllStmts,
}

export class ThrownLinkError {
  constructor(readonly error: LinkError) {}
}

function viaBundlerError<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownBundlerErrorError)) throw e;
    throw new ThrownLinkError(linkErrorFrom(e.error));
  }
}

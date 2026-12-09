"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, bytesOf, isText, startsWithText } from "../../../rust/bytes.ts";
import { Ref, unfailing } from "../../../rust/core.ts";
import { addAsUtf8 } from "../../../rust/highway.ts";
import { Vec, filled, pinned, roomy, vecOf } from "../../../rust/vec.ts";
import { ch, int, letters, subarray } from "dough";
import { Identifier as AstBIdentifier } from "../../ast/b.ts";
import { INDEX_INVALID, INDEX_RUNTIME } from "../../ast/base.ts";
import { Binding } from "../../ast/binding.ts";
import {
  Await,
  Call,
  CallKind,
  CallUnwrap,
  Dot,
  EFunction,
  EObject,
  EString,
  type Identifier as AstEIdentifier,
  type ImportIdentifier,
} from "../../ast/e.ts";
import { Expr, identifierIntoDataStore, importIdentifierIntoDataStore } from "../../ast/expr.ts";
import { Decl, Fn, FnBody, Property as AstGProperty, PropertyKind } from "../../ast/g.ts";
import { ImportRecord, Tag, internalBitFlagsDefault } from "../../ast/import-record.ts";
import {
  type AstRef,
  FUNCTION_NONE,
  ImportKind,
  Indentation,
  LOC_EMPTY,
  Property as AstProperty,
  RANGE_NONE,
  REF_NONE,
  newStoreAstAllocHeap,
  refEq,
  refHash,
  refIsValid,
} from "../../ast/index.ts";
import { loaderIsTypeScript } from "../../ast/loader.ts";
import {
  ClauseItem,
  DeclaredSymbolList,
  type Dependency,
  LocRef,
  Part,
  PartTag,
  StmtOrExprKind,
  emptyArenaStr,
  storeRefAsPtr,
} from "../../ast/nodes.ts";
import { ExportClause, ExportDefault, Kind, Local, LocalOrigin, Return, SExpr } from "../../ast/s.ts";
import { membersGet } from "../../ast/scope.ts";
import { DataKind, Stmt } from "../../ast/stmt.ts";
import type { Use } from "../../ast/symbol.ts";
import { Target, targetIsBun, targetIsServerSide } from "../../ast/target.ts";
import { MetadataKind } from "../../ast/ts.ts";
import { astAllocVec, trimLeft } from "../../bun-alloc/index.ts";
import { handleOom2, handleOom_UnitJsPrinterErrorError } from "../../bun-core/global.ts";
import {
  contains,
  endsWithChar,
  immutableIndexOfChar,
  immutableIndexOfNewlineOrNonAscii,
  indexOf,
} from "../../bun-core/string/immutable.ts";
import { MutableString } from "../../bun-core/string/mutable-string.ts";
import { StringJoiner, Watcher } from "../../bun-core/string/string-joiner.ts";
import {
  type CompileResult,
  CompileResultForSourceMap,
  CompileResultKind,
  FromFrom,
  Side,
  WrapKind,
  compileResultCode,
  compileResultIntoCode,
  compileResultSourceIndex,
  compileResultSourceMapChunk,
  getHmrRuntime,
} from "../bundle-v2.ts";
import {
  BundledAst,
  multiArrayListItemsDirectives,
  multiArrayListItemsHashbang,
  multiArrayListItemsModuleScope,
  multiArrayListItemsTarget,
  multiArrayListItemsTopLevelAwaitKeyword,
} from "../bundled-ast.ts";
import {
  Chunk as BundlerChunkChunk,
  type ChunkImport,
  type Content,
  FLAGS_IS_EXECUTABLE,
  IntermediateOutputKind,
  chunkRenamerDefault,
  contentJavascript,
  contentJavascriptMut,
  entryPointIsEntryPoint,
} from "../chunk.ts";
import { ThrownBundlerErrorError } from "../error.ts";
import { multiArrayListItemsLoader, multiArrayListItemsSource } from "../graph.ts";
import { type GenerateChunkCtx, LinkerContext, LinkerContextAsRequireOrImportMetaSource, LinkerOptionsMode } from "../linker-context.ts";
import {
  multiArrayListItemsCjsExportCopies,
  multiArrayListItemsFlags,
  multiArrayListItemsImportsToBind,
  multiArrayListItemsResolvedExports,
  multiArrayListItemsSortedAndFilteredExportAliases,
} from "../linker-graph.ts";
import { SourceMapOption, targetBakeGraph } from "../options.ts";
import type { Worker } from "../thread-pool.ts";
import { ArrayHashMap, AutoContext } from "../../collections/array-hash-map.ts";
import { autoBitSetIsSet } from "../../collections/bit-set.ts";
import { MultiArrayListCompileResultForSourceMap } from "../../collections/index.ts";
import { vecAppend2, vecFromSlice_Decl, vecInitCapacity, vecSlice, vecSliceMut } from "../../collections/vec-ext.ts";
import { ownIntoDataStore } from "../../common/traits.ts";
import {
  ModuleInfo,
  Options,
  type PrintResult,
  PrintResultKind,
  PrintResultSuccess,
  getValueOfPrintResult,
  print,
  quoteForJson,
} from "../../js-printer/index.ts";
import type { Renamer } from "../../js-printer/renamer.ts";
import { allocSliceFillDefault, allocSliceFillIter_ClauseItemVecClauseItem } from "../../model/alloc/mimalloc-arena.ts";
import { Format, ModuleType, formatIsAlwaysStrictMode } from "../../options-types/bundle-enums.ts";
import { Path } from "../../paths/index.ts";
import { aliasableBoxAsPtr } from "../../ptr/index.ts";
import type { Chunk as SourcemapChunkChunk } from "../../sourcemap/chunk.ts";
import {
  LineColumnOffset,
  type LineColumnOffsetOptional,
  LineColumnOffsetOptionalKind,
  lineColumnOffsetOptionalAdvance,
  lineColumnOffsetOptionalReset,
} from "../../sourcemap/index.ts";

/**
 * Move the printed code out of a `PrintResult` so the joiner takes ownership
 * of the slice — `PrintResultSuccess.code` is a `Box<[u8]>` that would
 * otherwise drop at end of `postProcessJsChunk` and leave the deferred
 * `IntermediateOutput.Joiner` path holding freed memory.
 */
function printResultTakeCode(r: Ref<PrintResult>): Bytes {
  if (r.value.kind === PrintResultKind.Result) {
    const old = getValueOfPrintResult(r.value).code;
    r.value = { kind: PrintResultKind.Result, value: getValueOfPrintResult(r.value).withCode(NOTHING) } as PrintResult;
    return old;
  }
  return NOTHING;
}

/**
 * `__chunks(import.meta.url, ids, nodes, 0)` for a browser entry chunk of a
 * split bundle: the chunk graph `__preload` walks (see runtime.js).
 */
function modulePreloadRegistration(
  c: LinkerContext,
  chunk: Pinned<BundlerChunkChunk>,
  chunkIndex: usize,
  chunks: Lasting<Pinned<BundlerChunkChunk>[]>,
): Buf {
  const code = pinned(new Buf());
  if (
    !c.modulePreload() ||
    !entryPointIsEntryPoint(chunk.entryPoint) ||
    !autoBitSetIsSet(c.preloadEntries, int(chunk.entryPoint & 0xffffffffn))
  )
    return code.moved();
  const chunksRef = c.graph.symbols.follow(c.chunksRuntimeRef);
  // `reached[i]` gets local index `i`; sites and `seen` use the stable `id()`.
  const reached = pinned(BundlerChunkChunk.reachableChunks(chunks, chunkIndex >>> 0, [ImportKind.Stmt, ImportKind.Dynamic]));
  const local = pinned(vecOf(filled<u32>(chunks.length, 0xffffffff)));
  const all = reached.all();
  for (let i = 0; i < all.length; i++) {
    const chunkIndex = all[i];
    local.room[chunkIndex] = i >>> 0;
  }
  addAsUtf8(code, c.renamerForChunk(chunk).nameForSymbol(chunksRef));
  code.addText("(import.meta.url,[");
  const reachedAll = reached.all();
  for (let i = 0; i < reachedAll.length; i++) {
    const chunkIndex = reachedAll[i];
    const sep = i === 0 ? "" : ",";
    code.addText(sep);
    code.push(34);
    addAsUtf8(code, chunks[chunkIndex].idKey);
    code.push(34);
  }
  code.addShort(0x5b2c5dn, 3);
  const all2 = reached.all();
  for (let i = 0; i < all2.length; i++) {
    const chunkIndex = all2[i];
    const other = chunks[chunkIndex];
    const sep = i === 0 ? "" : ",";
    code.addText(sep);
    code.addShort(0x225bn, 2);
    addAsUtf8(code, other.uniqueKey);
    code.push(34);
    for (const import_ of other.crossChunkImports.all()) {
      if (import_.importKind === ImportKind.Stmt) {
        const at = import_.chunkIndex;
        code.push(44);
        code.addDigits(local.room[at]);
      }
    }
    code.push(ch("]"));
  }
  code.addShort(0xa3b29302c5dn, 6);
  return code.moved();
}

/** This runs after we've already populated the compile results */
export function postProcessJsChunk(ctx: GenerateChunkCtx, worker: Worker, chunk: Pinned<BundlerChunkChunk>, chunkIndex: usize): void {
  const c = ctx.c;
  // Side arena for `AstAlloc` — linker thread builds wrapper/runtime AST
  // nodes here outside any `ASTMemoryAllocator` scope; without this their
  // embedded `Vec<Property>`/`Vec<Expr>` buffers leak from the global heap.
  newStoreAstAllocHeap();
  // Also generate the cross-chunk binding code
  const runtimeScope = multiArrayListItemsModuleScope(c.graph.ast)[INDEX_RUNTIME];
  const runtimeMembers = runtimeScope.members;
  const toCommonJsRef = c.graph.symbols.follow(membersGet(runtimeMembers, letters("__toCommonJS"))!.ref_);
  const toEsmRef = c.graph.symbols.follow(membersGet(runtimeMembers, letters("__toESM"))!.ref_);
  const runtimeRequireRef =
    c.options.outputFormat === Format.Cjs ? null : c.graph.symbols.follow(membersGet(runtimeMembers, letters("__require"))!.ref_);
  let crossChunkPrefix: PrintResult;
  let crossChunkSuffix: PrintResult;
  // The chunk's module record, assembled in output order: the printer records
  // the cross-chunk prefix imports below, then the per-part-range results
  // (printed in parallel into their own ModuleInfo) are appended, then the
  // cross-chunk suffix and entry point tail exports are printed into it.
  // Stored on chunk.content.javascript.module_info — owned `Box<ModuleInfo>`.
  let moduleInfo: Pinned<ModuleInfo> | null;
  if (c.options.generatesModuleInfo()) {
    const loader = multiArrayListItemsLoader(c.bundle.graph.inputFiles)[int(chunk.entryPoint & 0xffffffffn)];
    moduleInfo = ModuleInfo.create(loaderIsTypeScript(loader));
  } else {
    moduleInfo = null;
  }
  aliasableBoxAsPtr();
  // An ESM entry point already ends in an `export { }` clause
  // (`generateEntryPointTailJs`); its cross-chunk exports join that
  // clause instead of adding a second one.
  let joinedCrossChunkExports: Lasting<Pinned<ClauseItem>[]> | null;
  if (
    chunk.isEntryPoint() &&
    c.options.outputFormat === Format.Esm &&
    multiArrayListItemsFlags(c.graph.meta)[int(chunk.entryPoint & 0xffffffffn)].wrap !== WrapKind.Cjs
  ) {
    const stmts = vecSlice<Vec<Stmt>, Stmt>(contentJavascript(chunk.content).crossChunkSuffixStmts);
    if (stmts.length === 0) {
      joinedCrossChunkExports = [];
    } else if (stmts.length === 1) {
      const stmt = stmts[0];
      const data = stmt.data;
      if (data.kind === DataKind.SExportClause) {
        const clause = data.value;
        joinedCrossChunkExports = storeRefAsPtr<Pinned<ExportClause>>(clause)!.items;
      } else {
        joinedCrossChunkExports = null;
      }
    } else {
      joinedCrossChunkExports = null;
    }
  } else {
    joinedCrossChunkExports = null;
  }
  const exportsJoinEntryTail = joinedCrossChunkExports !== null;
  // `Options` is not `Copy` (holds `&mut ModuleInfo`), and a closure
  // taking `&mut ModuleInfo` can't express "output lifetime = input
  // lifetime" — so build a base with `moduleInfo: None` and override it
  // via FRU at each call site.
  // .const_values = c.graph.const_values,
  const crossChunkImportRecords = pinned(roomy<Pinned<ImportRecord>>(chunk.crossChunkImports.length));
  for (const importRecord of vecSlice<Vec<ChunkImport>, ChunkImport>(chunk.crossChunkImports)) {
    // `ctx.chunks` is a `BackRef<[Chunk]>` (safe `Deref`); chunk_index is
    // in-bounds (produced by the linker for this chunks slice).
    // Remaining fields (`ImportRecord` has no `Default` impl):
    const kind = importRecord.importKind;
    const path = pinned(Path.init(ctx.chunks.get<Lasting<Pinned<BundlerChunkChunk>[]>>()[importRecord.chunkIndex].uniqueKey));
    const flags = internalBitFlagsDefault();
    crossChunkImportRecords.push(
      new ImportRecord(
        RANGE_NONE,
        path.moved(),
        kind,
        Tag.None,
        /* loader */ null,
        /* sourceIndex */ INDEX_INVALID,
        /* originalPath */ NOTHING,
        flags,
      ),
    );
  }
  const at = int(chunk.entryPoint & 0xffffffffn);
  const ast = pinned(
    new BundledAst(
      c.graph.ast.approximateNewlineCount.room[at],
      c.graph.ast.nestedScopeSlotCounts.room[at],
      c.graph.ast.exportsKind.room[at],
      c.graph.ast.moduleType.room[at],
      c.graph.ast.importRecords.room[at].moved(),
      c.graph.ast.hashbang.room[at],
      c.graph.ast.directives.room[at],
      c.graph.ast.exportDefaultAliasOfImport.room[at],
      c.graph.ast.parts.room[at].moved(),
      c.graph.ast.urlForCss.room[at],
      c.graph.ast.symbols.room[at].moved(),
      c.graph.ast.moduleScope.room[at].moved(),
      c.graph.ast.charFreq.room[at],
      c.graph.ast.exportsRef.room[at],
      c.graph.ast.moduleRef.room[at],
      c.graph.ast.wrapperRef.room[at],
      c.graph.ast.topLevelAwaitKeyword.room[at],
      c.graph.ast.tlaCheck.room[at],
      c.graph.ast.namedImports.room[at].moved(),
      c.graph.ast.namedExports.room[at].moved(),
      c.graph.ast.exportStarImportRecords.room[at].moved(),
      c.graph.ast.dynamicImportAliases.room[at].moved(),
      c.graph.ast.topLevelSymbolsToParts.room[at].moved(),
      c.graph.ast.scopeUses.room[at],
      c.graph.ast.commonjsNamedExports.room[at].moved(),
      c.graph.ast.redirectImportRecordIndex.room[at],
      c.graph.ast.target.room[at],
      c.graph.ast.tsEnums.room[at].moved(),
      c.graph.ast.flags.room[at],
    ),
  );
  const astView = ast.asPrinterView();
  const source = c.getSource(int(chunk.entryPoint & 0xffffffffn));
  const target = c.resolver.opts.target;
  const ref = new Ref<Content>(chunk.content);
  const result = contentJavascriptMut(ref);
  chunk.content = ref.value;
  const prefixStmts = vecSliceMut(result.crossChunkPrefixStmts);
  let stmts: Lasting<Stmt[]>;
  if (exportsJoinEntryTail) {
    stmts = [];
  } else {
    const ref = new Ref<Content>(chunk.content);
    const mut = contentJavascriptMut(ref);
    chunk.content = ref.value;
    stmts = vecSliceMut(mut.crossChunkSuffixStmts);
  }
  const base = pinned(
    new Options(
      /* bundling */ true,
      /* toCommonjsRef */ REF_NONE,
      /* toEsmRef */ REF_NONE,
      /* modulePreloadRef */ REF_NONE,
      runtimeRequireRef,
      /* importMetaRef */ REF_NONE,
      /* hmrRef */ REF_NONE,
      Indentation.default(),
      /* sourceMapHandler */ null,
      /* internalSourceMap */ false,
      c.options.target,
      /* moduleInfo */ null,
      /* inputFilesForDevServer */ null,
      /* commonjsNamedExports */ null,
      /* commonjsNamedExportsDeoptimized */ false,
      /* commonjsModuleExportsAssignedDeoptimized */ false,
      /* commonjsNamedExportsRef */ REF_NONE,
      /* commonjsModuleRef */ REF_NONE,
      c.options.minifyWhitespace,
      c.options.minifyIdentifiers,
      c.options.minifySyntax,
      /* printDceAnnotations */ c.options.emitDceAnnotations,
      /* codeCoverage */ false,
      /* inlineRequireAndImportErrors */ true,
      /* hasRunSymbolRenamer */ true,
      /* requireOrImportMetaSource */ null,
      ModuleType.Unknown,
      /* moduleType */ Format.Esm,
      /* tsEnums */ null,
      /* importMemberBindings */ null,
      /* hasDynamicImportItems */ false,
      /* hasDeferredRequires */ false,
      /* lineOffsetTables */ null,
      c.mangledProps,
    ),
  );
  crossChunkPrefix = print(
    target,
    astView,
    source,
    new Options(
      base.bundling,
      base.toCommonjsRef,
      base.toEsmRef,
      base.modulePreloadRef,
      base.requireRef,
      base.importMetaRef,
      base.hmrRef,
      base.indent,
      base.sourceMapHandler,
      base.internalSourceMap,
      base.target,
      moduleInfo,
      base.inputFilesForDevServer,
      base.commonjsNamedExports,
      base.commonjsNamedExportsDeoptimized,
      base.commonjsModuleExportsAssignedDeoptimized,
      base.commonjsNamedExportsRef,
      base.commonjsModuleRef,
      base.minifyWhitespace,
      base.minifyIdentifiers,
      base.minifySyntax,
      base.printDceAnnotations,
      base.codeCoverage,
      base.inlineRequireAndImportErrors,
      base.hasRunSymbolRenamer,
      base.requireOrImportMetaSource,
      base.inputModuleType,
      base.moduleType,
      base.tsEnums,
      base.importMemberBindings,
      base.hasDynamicImportItems,
      base.hasDeferredRequires,
      base.lineOffsetTables,
      base.mangledProps,
    ),
    crossChunkImportRecords.all(),
    [
      new Part(
        prefixStmts,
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
    ],
    c.renamerForChunk(chunk),
  );
  if (moduleInfo !== null) {
    // One result per entry of `partsInChunkInOrder`, in that order.
    for (const compileResult of chunk.compileResultsForChunk) {
      if (compileResult.kind === CompileResultKind.Javascript && compileResult.moduleInfo !== null) {
        const partModuleInfo = compileResult.moduleInfo;
        moduleInfo.append(partModuleInfo);
      }
    }
  }
  const base2 = pinned(
    new Options(
      /* bundling */ true,
      /* toCommonjsRef */ REF_NONE,
      /* toEsmRef */ REF_NONE,
      /* modulePreloadRef */ REF_NONE,
      runtimeRequireRef,
      /* importMetaRef */ REF_NONE,
      /* hmrRef */ REF_NONE,
      Indentation.default(),
      /* sourceMapHandler */ null,
      /* internalSourceMap */ false,
      c.options.target,
      /* moduleInfo */ null,
      /* inputFilesForDevServer */ null,
      /* commonjsNamedExports */ null,
      /* commonjsNamedExportsDeoptimized */ false,
      /* commonjsModuleExportsAssignedDeoptimized */ false,
      /* commonjsNamedExportsRef */ REF_NONE,
      /* commonjsModuleRef */ REF_NONE,
      c.options.minifyWhitespace,
      c.options.minifyIdentifiers,
      c.options.minifySyntax,
      /* printDceAnnotations */ c.options.emitDceAnnotations,
      /* codeCoverage */ false,
      /* inlineRequireAndImportErrors */ true,
      /* hasRunSymbolRenamer */ true,
      /* requireOrImportMetaSource */ null,
      ModuleType.Unknown,
      /* moduleType */ Format.Esm,
      /* tsEnums */ null,
      /* importMemberBindings */ null,
      /* hasDynamicImportItems */ false,
      /* hasDeferredRequires */ false,
      /* lineOffsetTables */ null,
      c.mangledProps,
    ),
  );
  crossChunkSuffix = print(
    target,
    astView,
    source,
    new Options(
      base2.bundling,
      base2.toCommonjsRef,
      base2.toEsmRef,
      base2.modulePreloadRef,
      base2.requireRef,
      base2.importMetaRef,
      base2.hmrRef,
      base2.indent,
      base2.sourceMapHandler,
      base2.internalSourceMap,
      base2.target,
      moduleInfo,
      base2.inputFilesForDevServer,
      base2.commonjsNamedExports,
      base2.commonjsNamedExportsDeoptimized,
      base2.commonjsModuleExportsAssignedDeoptimized,
      base2.commonjsNamedExportsRef,
      base2.commonjsModuleRef,
      base2.minifyWhitespace,
      base2.minifyIdentifiers,
      base2.minifySyntax,
      base2.printDceAnnotations,
      base2.codeCoverage,
      base2.inlineRequireAndImportErrors,
      base2.hasRunSymbolRenamer,
      base2.requireOrImportMetaSource,
      base2.inputModuleType,
      base2.moduleType,
      base2.tsEnums,
      base2.importMemberBindings,
      base2.hasDynamicImportItems,
      base2.hasDeferredRequires,
      base2.lineOffsetTables,
      base2.mangledProps,
    ),
    [],
    [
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
    ],
    c.renamerForChunk(chunk),
  );
  // The printer does not know about top-level await, so derive that flag from
  // the AST. The JSC module loader decides sync vs async evaluation from
  // JSModuleRecord::hasTLA(), which is set from this bit when the record is
  // constructed from module_info (BunAnalyzeTranspiledModule). Without it, a
  // bytecode-compiled module that contains TLA gets evaluated on the sync path
  // and the suspended generator is dropped — the entry promise resolves
  // immediately and the process exits before the awaited value lands.
  if (moduleInfo !== null) {
    const tlaKeywords = multiArrayListItemsTopLevelAwaitKeyword(c.bundle.graph.ast);
    const wraps = multiArrayListItemsFlags(c.graph.meta);
    for (const partRange of contentJavascript(chunk.content).partsInChunkInOrder) {
      const idx = partRange.sourceIndex;
      if (idx >= tlaKeywords.length) continue;
      if (wraps[idx].wrap !== WrapKind.None) continue;
      if (!tlaKeywords[idx].isEmpty()) {
        moduleInfo.flags.hasTla = true;
        break;
      }
    }
  }
  // Generate the exports for the entry point, if there are any.
  // This must happen before module_info serialization so the printer
  // can populate export entries in module_info.
  let entryPointTail: CompileResult;
  if (chunk.isEntryPoint()) {
    const clauseItems: Lasting<Pinned<ClauseItem>[]> = joinedCrossChunkExports !== null ? joinedCrossChunkExports : [];
    entryPointTail = generateEntryPointTailJs(
      c,
      toCommonJsRef,
      toEsmRef,
      int(chunk.entryPoint & 0xffffffffn),
      c.renamerForChunk(chunk),
      moduleInfo,
      clauseItems,
    );
  } else {
    entryPointTail = {
      kind: CompileResultKind.Javascript,
      sourceIndex: INDEX_INVALID,
      result: { kind: PrintResultKind.Result, value: new PrintResultSuccess(NOTHING, null) },
      moduleInfo: null,
    };
  }
  // Store unserialized ModuleInfo on the chunk. Serialization is deferred to
  // generateChunksInParallel after final chunk paths are computed, so that
  // cross-chunk import specifiers (which use unique_key placeholders during
  // printing) can be resolved to actual paths.
  if (moduleInfo !== null) {
    const ref = new Ref<Content>(chunk.content);
    const mut = contentJavascriptMut(ref);
    chunk.content = ref.value;
    mut.moduleInfo = moduleInfo as Pinned<ModuleInfo> | null;
  }
  const j = StringJoiner.default();
  j.watcher.become(new Watcher(chunk.uniqueKey, false));
  // errdefer j.deinit() — deleted; StringJoiner has Drop
  const outputFormat = c.options.outputFormat;
  let lineOffset: LineColumnOffsetOptional =
    c.options.sourceMaps !== SourceMapOption.None
      ? { kind: LineColumnOffsetOptionalKind.Value, value: LineColumnOffset.default() }
      : { kind: LineColumnOffsetOptionalKind.Null };
  // Concatenate the generated JavaScript chunks together
  let newlineBeforeComment: boolean = false;
  let isExecutable: boolean = false;
  // Extract hashbang and banner for entry points
  let hashbang: Bytes;
  let banner: Bytes;
  if (chunk.isEntryPoint()) {
    const sourceHashbang = multiArrayListItemsHashbang(c.graph.ast)[int(chunk.entryPoint & 0xffffffffn)];
    // If source file has a hashbang, use it
    if (sourceHashbang.length !== 0) {
      hashbang = sourceHashbang;
      banner = c.options.banner;
    } else {
      // Otherwise check if banner starts with hashbang
      if (c.options.banner.length !== 0 && startsWithText(c.options.banner, "#!")) {
        const newlinePos = immutableIndexOfChar(c.options.banner, 10) ?? c.options.banner.length;
        const bannerHashbang = c.options.banner.subarray(0, newlinePos);
        hashbang = bannerHashbang;
        banner = trimLeft(c.options.banner.subarray(newlinePos), letters("\r\n"));
      } else {
        // No hashbang anywhere
        hashbang = NOTHING;
        banner = c.options.banner;
      }
    }
  } else {
    hashbang = NOTHING;
    banner = c.options.banner;
  }
  // Start with the hashbang if there is one. This must be done before the
  // banner because it only works if it's literally the first character.
  if (hashbang.length !== 0) {
    j.pushStatic(hashbang);
    j.pushStatic(letters("\n"));
    const ref = new Ref<LineColumnOffsetOptional>(lineOffset);
    ref.value = lineColumnOffsetOptionalAdvance(ref.value, hashbang);
    lineOffset = ref.value;
    const ref2 = new Ref<LineColumnOffsetOptional>(lineOffset);
    ref2.value = lineColumnOffsetOptionalAdvance(ref2.value, letters("\n"));
    lineOffset = ref2.value;
    newlineBeforeComment = true;
    isExecutable = true;
  }
  // Add @bun comments and CJS wrapper start for each chunk when targeting Bun.
  const bun = targetIsBun(multiArrayListItemsTarget(c.graph.ast)[int(chunk.entryPoint & 0xffffffffn)]);
  if (bun) {
    if (c.options.generateBytecodeCache && outputFormat === Format.Cjs) {
      j.pushStatic(INPUT);
      const ref = new Ref<LineColumnOffsetOptional>(lineOffset);
      ref.value = lineColumnOffsetOptionalAdvance(ref.value, INPUT);
      lineOffset = ref.value;
    } else if (c.options.generateBytecodeCache) {
      j.pushStatic(letters("// @bun @bytecode\n"));
      const ref = new Ref<LineColumnOffsetOptional>(lineOffset);
      ref.value = lineColumnOffsetOptionalAdvance(ref.value, letters("// @bun @bytecode\n"));
      lineOffset = ref.value;
    } else if (outputFormat === Format.Cjs) {
      j.pushStatic(INPUT_1);
      const ref = new Ref<LineColumnOffsetOptional>(lineOffset);
      ref.value = lineColumnOffsetOptionalAdvance(ref.value, INPUT_1);
      lineOffset = ref.value;
    } else {
      j.pushStatic(letters("// @bun\n"));
      const ref = new Ref<LineColumnOffsetOptional>(lineOffset);
      ref.value = lineColumnOffsetOptionalAdvance(ref.value, letters("// @bun\n"));
      lineOffset = ref.value;
    }
  }
  // Add the banner (excluding any hashbang part) for all chunks
  if (banner.length !== 0) {
    j.pushStatic(banner);
    const ref = new Ref<LineColumnOffsetOptional>(lineOffset);
    ref.value = lineColumnOffsetOptionalAdvance(ref.value, banner);
    lineOffset = ref.value;
    if (!endsWithChar(banner, 10)) {
      j.pushStatic(letters("\n"));
      const ref = new Ref<LineColumnOffsetOptional>(lineOffset);
      ref.value = lineColumnOffsetOptionalAdvance(ref.value, letters("\n"));
      lineOffset = ref.value;
    }
    newlineBeforeComment = true;
  }
  // Add the top-level directives if present (but omit "use strict" in ES
  // modules because all ES modules are automatically in strict mode).
  // The dev server gives every module its own closure, and the prologue goes there.
  if (chunk.isEntryPoint() && outputFormat !== Format.InternalBakeDev) {
    const directives = multiArrayListItemsDirectives(c.graph.ast)[int(chunk.entryPoint & 0xffffffffn)];
    for (const stmt of directives) {
      const data = stmt.data;
      if (data.kind !== DataKind.SDirective) continue;
      const directive = data.value;
      const directive2 = directive.value.value;
      if (isText(directive2, "use strict") && formatIsAlwaysStrictMode(outputFormat)) continue;
      const buf = MutableString.initEmpty();
      // The printer escapes string literals ASCII-only for the bun target.
      handleOom_UnitJsPrinterErrorError(quoteForJson(directive2, buf, bun));
      buf.appendSlice(c.options.minifyWhitespace ? letters(";") : letters(";\n"));
      handleOom2(true);
      const quoted = pinned(buf.takeSlice());
      const ref = new Ref<LineColumnOffsetOptional>(lineOffset);
      ref.value = lineColumnOffsetOptionalAdvance(ref.value, quoted.bytes());
      lineOffset = ref.value;
      j.pushOwned(quoted.bytes());
      newlineBeforeComment = true;
    }
  }
  let preloadRegistration: Pinned<Buf> = modulePreloadRegistration(
    c,
    chunk,
    chunkIndex,
    ctx.chunks.get<Lasting<Pinned<BundlerChunkChunk>[]>>(),
  );
  // For Kit, hoist runtime.js outside of the IIFE
  const compileResults = chunk.compileResultsForChunk;
  // Right after the runtime (which declares `__chunks`) if it is in this chunk, else first.
  let count = 0;
  for (const compileResult of compileResults) {
    if (compileResultSourceIndex(compileResult) !== INDEX_RUNTIME) break;
    count++;
  }
  if (c.options.outputFormat === Format.InternalBakeDev) {
    for (const compileResult of compileResults) {
      const sourceIndex = compileResultSourceIndex(compileResult);
      if (sourceIndex !== INDEX_RUNTIME) break;
      const ref = new Ref<LineColumnOffsetOptional>(lineOffset);
      ref.value = lineColumnOffsetOptionalAdvance(ref.value, compileResultCode(compileResult));
      lineOffset = ref.value;
      j.push(compileResultCode(compileResult));
    }
  }
  // no wrapper
  const outputFormat2 = c.options.outputFormat;
  if (outputFormat2 === Format.InternalBakeDev) {
    const start = getHmrRuntime(targetIsServerSide(c.options.target) ? Side.Server : Side.Client);
    j.pushStatic(start);
    const ref = new Ref<LineColumnOffsetOptional>(lineOffset);
    ref.value = lineColumnOffsetOptionalAdvance(ref.value, start);
    lineOffset = ref.value;
  } else if (outputFormat2 === Format.Iife) {
    // Bun does not do arrow function lowering. So the wrapper can be an arrow.
    const start = c.options.minifyWhitespace ? letters("(()=>{") : letters("(() => {\n");
    j.pushStatic(start);
    const ref = new Ref<LineColumnOffsetOptional>(lineOffset);
    ref.value = lineColumnOffsetOptionalAdvance(ref.value, start);
    lineOffset = ref.value;
  }
  // `crossChunkPrefix` is a local that drops at fn exit, but the joiner
  // may be stashed on `chunk.intermediateOutput` and consumed later
  // (`IntermediateOutput.Joiner` path). Move the Box into the joiner.
  const ref2 = new Ref<PrintResult>(crossChunkPrefix);
  const code2 = printResultTakeCode(ref2);
  crossChunkPrefix = ref2.value;
  if (code2.length !== 0) {
    newlineBeforeComment = true;
    const ref = new Ref<LineColumnOffsetOptional>(lineOffset);
    ref.value = lineColumnOffsetOptionalAdvance(ref.value, code2);
    lineOffset = ref.value;
    j.pushOwned(code2);
  }
  // Concatenate the generated JavaScript chunks together
  let prevFilenameComment: u32 = 0;
  const compileResultsForSourceMap = pinned(
    new MultiArrayListCompileResultForSourceMap(
      new Vec<Pinned<SourcemapChunkChunk>>(),
      /* generatedOffset */ new Vec<LineColumnOffset>(),
      /* sourceIndex */ new Vec<u32>(),
      /* len */ 0,
    ),
  );
  const more = Math.max(compileResults.length - compileResultsForSourceMap.len, 0);
  compileResultsForSourceMap.sourceMapChunk.reserve(more);
  compileResultsForSourceMap.generatedOffset.reserve(more);
  compileResultsForSourceMap.sourceIndex.reserve(more);
  handleOom2(true);
  const showComments = c.options.mode === LinkerOptionsMode.Bundle && !c.options.minifyWhitespace;
  const emitTargetsInCommands = showComments && c.framework !== null && c.framework.serverComponents !== null;
  const sources = multiArrayListItemsSource(c.bundle.graph.inputFiles);
  const targets = multiArrayListItemsTarget(c.bundle.graph.ast);
  for (let compileResultIndex = 0; compileResultIndex < compileResults.length; compileResultIndex++) {
    const compileResult = compileResults[compileResultIndex];
    const sourceIndex = compileResultSourceIndex(compileResult);
    const isRuntime = sourceIndex === INDEX_RUNTIME;
    if (compileResultIndex === count && preloadRegistration.length !== 0) {
      newlineBeforeComment = true;
      const ref = new Ref<LineColumnOffsetOptional>(lineOffset);
      ref.value = lineColumnOffsetOptionalAdvance(ref.value, preloadRegistration.bytes());
      lineOffset = ref.value;
      const old = preloadRegistration;
      preloadRegistration = new Buf();
      j.pushOwned(old.bytes());
    }
    // TODO: extracated legal comments
    // Add a comment with the file path before the file contents
    if (showComments && sourceIndex !== prevFilenameComment && compileResultCode(compileResult).length !== 0) {
      prevFilenameComment = sourceIndex;
      if (newlineBeforeComment) {
        j.pushStatic(letters("\n"));
        const ref = new Ref<LineColumnOffsetOptional>(lineOffset);
        ref.value = lineColumnOffsetOptionalAdvance(ref.value, letters("\n"));
        lineOffset = ref.value;
      }
      // Make sure newlines in the path can't cause a syntax error.
      const pretty = sources[sourceIndex].path.pretty;
      // TODO: quote this. This is really janky.
      const commentType = immutableIndexOfNewlineOrNonAscii(pretty, 0) !== null ? CommentType.Multiline : CommentType.Single;
      if (!c.options.minifyWhitespace && (outputFormat === Format.Iife || outputFormat === Format.InternalBakeDev)) {
        j.pushStatic(letters("  "));
        const ref = new Ref<LineColumnOffsetOptional>(lineOffset);
        ref.value = lineColumnOffsetOptionalAdvance(ref.value, letters("  "));
        lineOffset = ref.value;
      }
      if ((commentType as CommentType) === CommentType.Multiline) {
        j.pushStatic(letters("/* "));
        const ref = new Ref<LineColumnOffsetOptional>(lineOffset);
        ref.value = lineColumnOffsetOptionalAdvance(ref.value, letters("/* "));
        lineOffset = ref.value;
      } else {
        j.pushStatic(letters("// "));
        const ref = new Ref<LineColumnOffsetOptional>(lineOffset);
        ref.value = lineColumnOffsetOptionalAdvance(ref.value, letters("// "));
        lineOffset = ref.value;
      }
      // A `*/` in the path would terminate the block comment early and
      // turn the rest of the path into generated JavaScript.
      if ((commentType as CommentType) === CommentType.Multiline && contains(pretty, letters("*/"))) {
        const sanitized = pinned(Buf.of(pretty));
        for (;;) {
          const i = indexOf(sanitized.bytes(), letters("*/"));
          if (i === null) break;
          sanitized.room[i + 1] = ch("_");
        }
        const ref = new Ref<LineColumnOffsetOptional>(lineOffset);
        ref.value = lineColumnOffsetOptionalAdvance(ref.value, sanitized.bytes());
        lineOffset = ref.value;
        j.pushOwned(sanitized.bytes());
      } else {
        j.pushStatic(pretty);
        const ref = new Ref<LineColumnOffsetOptional>(lineOffset);
        ref.value = lineColumnOffsetOptionalAdvance(ref.value, pretty);
        lineOffset = ref.value;
      }
      if (emitTargetsInCommands) {
        j.pushStatic(letters(" ("));
        const ref = new Ref<LineColumnOffsetOptional>(lineOffset);
        ref.value = lineColumnOffsetOptionalAdvance(ref.value, letters(" ("));
        lineOffset = ref.value;
        const target = FromFrom(targetBakeGraph(targets[sourceIndex]));
        j.pushStatic(bytesNear(target));
        const ref2 = new Ref<LineColumnOffsetOptional>(lineOffset);
        ref2.value = lineColumnOffsetOptionalAdvance(ref2.value, bytesNear(target));
        lineOffset = ref2.value;
        j.pushStatic(letters(")"));
        const ref3 = new Ref<LineColumnOffsetOptional>(lineOffset);
        ref3.value = lineColumnOffsetOptionalAdvance(ref3.value, letters(")"));
        lineOffset = ref3.value;
      }
      if ((commentType as CommentType) === CommentType.Multiline) {
        j.pushStatic(letters(" */\n"));
        const ref = new Ref<LineColumnOffsetOptional>(lineOffset);
        ref.value = lineColumnOffsetOptionalAdvance(ref.value, letters(" */\n"));
        lineOffset = ref.value;
      } else {
        j.pushStatic(letters("\n"));
        const ref = new Ref<LineColumnOffsetOptional>(lineOffset);
        ref.value = lineColumnOffsetOptionalAdvance(ref.value, letters("\n"));
        lineOffset = ref.value;
      }
    }
    if (isRuntime) {
      if (c.options.outputFormat !== Format.InternalBakeDev) {
        const ref = new Ref<LineColumnOffsetOptional>(lineOffset);
        ref.value = lineColumnOffsetOptionalAdvance(ref.value, compileResultCode(compileResult));
        lineOffset = ref.value;
        j.push(compileResultCode(compileResult));
      }
    } else {
      j.push(compileResultCode(compileResult));
      const sourceMapChunk = compileResultSourceMapChunk(compileResult);
      if (sourceMapChunk !== null) {
        if (c.options.sourceMaps !== SourceMapOption.None) {
          const generatedOffset = lineOffset.kind === LineColumnOffsetOptionalKind.Value ? lineOffset.value : LineColumnOffset.default();
          const row = new CompileResultForSourceMap(sourceMapChunk, generatedOffset, compileResultSourceIndex(compileResult));
          compileResultsForSourceMap.sourceMapChunk.push(row.sourceMapChunk);
          compileResultsForSourceMap.generatedOffset.push(row.generatedOffset);
          compileResultsForSourceMap.sourceIndex.push(row.sourceIndex);
          compileResultsForSourceMap.len++;
          handleOom2(true);
        }
        const ref = new Ref<LineColumnOffsetOptional>(lineOffset);
        ref.value = lineColumnOffsetOptionalReset(ref.value);
        lineOffset = ref.value;
      } else {
        const ref = new Ref<LineColumnOffsetOptional>(lineOffset);
        ref.value = lineColumnOffsetOptionalAdvance(ref.value, compileResultCode(compileResult));
        lineOffset = ref.value;
      }
    }
    // TODO: metafile
    newlineBeforeComment = compileResultCode(compileResult).length !== 0;
  }
  // An entry chunk whose code all lives in shared chunks has no compile results of its own.
  if (preloadRegistration.length !== 0) {
    const ref = new Ref<LineColumnOffsetOptional>(lineOffset);
    ref.value = lineColumnOffsetOptionalAdvance(ref.value, preloadRegistration.bytes());
    lineOffset = ref.value;
    j.pushOwned(preloadRegistration.bytes());
    newlineBeforeComment = true;
  }
  // `entryPointTail` is a local `CompileResult` whose `code`
  // is a `Box<[u8]>`. Move it into the joiner so the deferred-joiner
  // path doesn't read freed memory after this fn returns.
  const tailCode = compileResultIntoCode(entryPointTail);
  // Stick the entry point tail at the end of the file. Deliberately don't
  // include any source mapping information for this because it's automatically
  // generated and doesn't correspond to a location in the input file.
  if (tailCode.length !== 0) j.pushOwned(tailCode);
  // Put the cross-chunk suffix inside the IIFE
  // See cross_chunk_prefix above — move ownership into joiner.
  const ref3 = new Ref<PrintResult>(crossChunkSuffix);
  const code3 = printResultTakeCode(ref3);
  crossChunkSuffix = ref3.value;
  if (code3.length !== 0) {
    if (newlineBeforeComment) j.pushStatic(letters("\n"));
    j.pushOwned(code3);
  }
  switch (outputFormat) {
    case Format.Iife: {
      const withNewline = newlineBeforeComment ? letters("})();\n") : WITHOUT_NEWLINE;
      j.pushStatic(withNewline);
      break;
    }
    case Format.InternalBakeDev: {
      j.pushStatic(letters("}, {\n  main: "));
      const ref = new Ref<LineColumnOffsetOptional>(lineOffset);
      ref.value = lineColumnOffsetOptionalAdvance(ref.value, letters("}, {\n  main: "));
      lineOffset = ref.value;
      const input = multiArrayListItemsSource(c.bundle.graph.inputFiles)[int(chunk.entryPoint & 0xffffffffn)].path;
      const buf = MutableString.initEmpty();
      // fmt::Result into Vec<u8> is infallible
      quoteForJson(input.pretty, buf, true);
      const quoted = pinned(buf.takeSlice());
      const ref2 = new Ref<LineColumnOffsetOptional>(lineOffset);
      ref2.value = lineColumnOffsetOptionalAdvance(ref2.value, quoted.bytes());
      lineOffset = ref2.value;
      j.pushOwned(quoted.bytes());
      j.pushStatic(letters("\n});"));
      lineOffset = lineColumnOffsetOptionalAdvance(lineOffset, letters("\n});"));
      break;
    }
    case Format.Cjs:
      if (bun) {
        j.pushStatic(letters("})\n"));
        const ref = new Ref<LineColumnOffsetOptional>(lineOffset);
        ref.value = lineColumnOffsetOptionalAdvance(ref.value, letters("})\n"));
        lineOffset = ref.value;
      }
      break;
  }
  j.ensureNewlineAtEnd();
  // TODO: maybeAppendLegalComments
  if (c.options.footer.length !== 0) {
    if (newlineBeforeComment) {
      j.pushStatic(letters("\n"));
      const ref = new Ref<LineColumnOffsetOptional>(lineOffset);
      ref.value = lineColumnOffsetOptionalAdvance(ref.value, letters("\n"));
      lineOffset = ref.value;
    }
    j.pushStatic(c.options.footer);
    const ref = new Ref<LineColumnOffsetOptional>(lineOffset);
    ref.value = lineColumnOffsetOptionalAdvance(ref.value, c.options.footer);
    lineOffset = ref.value;
    j.pushStatic(letters("\n"));
    const ref2 = new Ref<LineColumnOffsetOptional>(lineOffset);
    ref2.value = lineColumnOffsetOptionalAdvance(ref2.value, letters("\n"));
    lineOffset = ref2.value;
  }
  const j2 = j.detachLifetime();
  chunk.intermediateOutput = unfailing(
    () => c.breakOutputIntoPieces(true, j2, ctx.chunks.get<Lasting<Pinned<BundlerChunkChunk>[]>>().length),
    ThrownBundlerErrorError,
  );
  // TODO: meta contents
  chunk.isolatedHash = c.generateIsolatedHash(chunk);
  if (isExecutable) chunk.flags |= FLAGS_IS_EXECUTABLE;
  else chunk.flags &= ~FLAGS_IS_EXECUTABLE & 255;
  if (c.options.sourceMaps !== SourceMapOption.None) {
    const canHaveShifts = chunk.intermediateOutput.kind === IntermediateOutputKind.Pieces;
    chunk.outputSourceMap.become(
      c.generateSourceMapForChunk(chunk.isolatedHash, worker, compileResultsForSourceMap, c.resolver.opts.outputDir, canHaveShifts),
    );
  }
  // Free the renamer now that printing is done; nothing reads it after
  // post-processing.
  chunk.renamer = chunkRenamerDefault();
}

const INPUT: Bytes = bytesOf("// @bun @bytecode @bun-cjs\n(function(exports, require, module, __filename, __dirname) {");

const INPUT_1: Bytes = bytesOf("// @bun @bun-cjs\n(function(exports, require, module, __filename, __dirname) {");

const enum CommentType {
  Multiline,
  Single,
}

const WITHOUT_NEWLINE: Bytes = bytesOf("})();");

function generateEntryPointTailJs(
  c: LinkerContext,
  toCommonJsRef: AstRef,
  toEsmRef: AstRef,
  sourceIndex: u32,
  r: Renamer,
  moduleInfo: Pinned<ModuleInfo> | null,
  crossChunkExports: Lasting<Pinned<ClauseItem>[]>,
): CompileResult {
  const flags = pinned(multiArrayListItemsFlags(c.graph.meta)[sourceIndex].copy());
  const stmts = pinned(new Vec<Stmt>());
  const ast = pinned(
    new BundledAst(
      c.graph.ast.approximateNewlineCount.room[sourceIndex],
      c.graph.ast.nestedScopeSlotCounts.room[sourceIndex],
      c.graph.ast.exportsKind.room[sourceIndex],
      c.graph.ast.moduleType.room[sourceIndex],
      c.graph.ast.importRecords.room[sourceIndex].moved(),
      c.graph.ast.hashbang.room[sourceIndex],
      c.graph.ast.directives.room[sourceIndex],
      c.graph.ast.exportDefaultAliasOfImport.room[sourceIndex],
      c.graph.ast.parts.room[sourceIndex].moved(),
      c.graph.ast.urlForCss.room[sourceIndex],
      c.graph.ast.symbols.room[sourceIndex].moved(),
      c.graph.ast.moduleScope.room[sourceIndex].moved(),
      c.graph.ast.charFreq.room[sourceIndex],
      c.graph.ast.exportsRef.room[sourceIndex],
      c.graph.ast.moduleRef.room[sourceIndex],
      c.graph.ast.wrapperRef.room[sourceIndex],
      c.graph.ast.topLevelAwaitKeyword.room[sourceIndex],
      c.graph.ast.tlaCheck.room[sourceIndex],
      c.graph.ast.namedImports.room[sourceIndex].moved(),
      c.graph.ast.namedExports.room[sourceIndex].moved(),
      c.graph.ast.exportStarImportRecords.room[sourceIndex].moved(),
      c.graph.ast.dynamicImportAliases.room[sourceIndex].moved(),
      c.graph.ast.topLevelSymbolsToParts.room[sourceIndex].moved(),
      c.graph.ast.scopeUses.room[sourceIndex],
      c.graph.ast.commonjsNamedExports.room[sourceIndex].moved(),
      c.graph.ast.redirectImportRecordIndex.room[sourceIndex],
      c.graph.ast.target.room[sourceIndex],
      c.graph.ast.tsEnums.room[sourceIndex].moved(),
      c.graph.ast.flags.room[sourceIndex],
    ),
  );
  switch (c.options.outputFormat) {
    case Format.Esm:
      if (flags.wrap === WrapKind.Cjs) {
        // "export default require_foo();"
        stmts.push(
          Stmt.alloc(
            pinned(
              new ExportDefault(new LocRef(LOC_EMPTY, ast.wrapperRef), {
                kind: StmtOrExprKind.Expr,
                value: Expr.init(
                  pinned(
                    new Call(
                      /* target */ Expr.initIdentifier(ast.wrapperRef, LOC_EMPTY),
                      /* args */ astAllocVec<Expr>(),
                      /* optionalChain */ null,
                      CallKind.AsPrinted,
                      /* closeParenLoc */ LOC_EMPTY,
                      /* canBeUnwrappedIfUnused */ CallUnwrap.Never,
                      /* wasJsxElement */ false,
                    ),
                  ),
                  LOC_EMPTY,
                  ownIntoDataStore,
                ),
              }),
            ),
            LOC_EMPTY,
          ),
        );
      } else {
        if ((flags.wrap as WrapKind) === WrapKind.Esm && refIsValid(ast.wrapperRef)) {
          if (flags.isAsyncOrHasAsyncDependency) {
            // "await init_foo();"
            const value = Expr.init(
              pinned(
                new Await(
                  Expr.init(
                    pinned(
                      new Call(
                        /* target */ Expr.initIdentifier(ast.wrapperRef, LOC_EMPTY),
                        /* args */ astAllocVec<Expr>(),
                        /* optionalChain */ null,
                        CallKind.AsPrinted,
                        /* closeParenLoc */ LOC_EMPTY,
                        /* canBeUnwrappedIfUnused */ CallUnwrap.Never,
                        /* wasJsxElement */ false,
                      ),
                    ),
                    LOC_EMPTY,
                    ownIntoDataStore,
                  ),
                ),
              ),
              LOC_EMPTY,
              ownIntoDataStore,
            );
            stmts.push(Stmt.alloc(pinned(new SExpr(value, false)), LOC_EMPTY));
          } else {
            // "init_foo();"
            const value = Expr.init(
              pinned(
                new Call(
                  /* target */ Expr.initIdentifier(ast.wrapperRef, LOC_EMPTY),
                  /* args */ astAllocVec<Expr>(),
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
            stmts.push(Stmt.alloc(pinned(new SExpr(value, false)), LOC_EMPTY));
          }
        }
        const sortedAndFilteredExportAliases = multiArrayListItemsSortedAndFilteredExportAliases(c.graph.meta)[sourceIndex];
        const defaultIsNamespace = LinkerContext.chunkDefaultExportIsNamespace(flags, ast.flags);
        if (sortedAndFilteredExportAliases.length !== 0 || crossChunkExports.length !== 0) {
          const resolvedExports = multiArrayListItemsResolvedExports(c.graph.meta)[sourceIndex];
          const importsToBind = multiArrayListItemsImportsToBind(c.graph.meta)[sourceIndex];
          // If the output format is ES6 modules and we're an entry point, generate an
          // ES6 export statement containing all exports. Except don't do that if this
          // entry point is a CommonJS-style module, since that would generate an ES6
          // export statement that's not top-level. Instead, we will export the CommonJS
          // exports as a default export later on.
          const iter = pinned(new Vec<Pinned<ClauseItem>>());
          const cjsExportCopies = multiArrayListItemsCjsExportCopies(c.graph.meta)[sourceIndex];
          let hadDefaultExport: boolean = false;
          const all = sortedAndFilteredExportAliases.all();
          for (let i = 0; i < all.length; i++) {
            const alias = all[i];
            if (defaultIsNamespace && isText(alias, "default")) continue;
            // Only `.data` (an `ImportTracker`, `Copy`) is
            // read/mutated below, so copy that field instead of
            // the whole `ExportData`.
            let resolvedExportData = resolvedExports.get(alias)!.data;
            hadDefaultExport = hadDefaultExport || isText(alias, "default");
            // If this is an export of an import, reference the symbol that the import
            // was eventually resolved to. We need to do this because imports have
            // already been resolved by this point, so we can't generate a new import
            // and have that be resolved later.
            const importData = importsToBind.get(resolvedExportData.importRef, refHash, refEq);
            if (importData !== null) {
              resolvedExportData = resolvedExportData.withImportRef(importData.data.importRef);
              resolvedExportData = resolvedExportData.withSourceIndex(importData.data.sourceIndex);
            }
            // Exports of imports need EImportIdentifier in case they need to be re-
            // written to a property access later on
            if (c.graph.symbol(resolvedExportData.importRef).namespaceAlias !== null) {
              const tempRef = cjsExportCopies.room[i];
              // Create both a local variable and an export clause for that variable.
              // The local variable is initialized with the initial value of the
              // export. This isn't fully correct because it's a "dead" binding and
              // doesn't update with the "live" value as it changes. But ES6 modules
              // don't have any syntax for bare named getter functions so this is the
              // best we can do.
              //
              // These input files:
              //
              //   // entry_point.js
              //   export {foo} from './cjs-format.js'
              //
              //   // cjs-format.js
              //   Object.defineProperty(exports, 'foo', {
              //     enumerable: true,
              //     get: () => Math.random(),
              //   })
              //
              // Become this output file:
              //
              //   // cjs-format.js
              //   var require_cjs_format = __commonJS((exports) => {
              //     Object.defineProperty(exports, "foo", {
              //       enumerable: true,
              //       get: () => Math.random()
              //     });
              //   });
              //
              //   // entry_point.js
              //   var cjs_format = __toESM(require_cjs_format());
              //   var export_foo = cjs_format.foo;
              //   export {
              //     export_foo as foo
              //   };
              //
              const decls = pinned(
                vecFromSlice_Decl([
                  new Decl(
                    Binding.alloc(pinned(new AstBIdentifier(tempRef)), LOC_EMPTY),
                    Expr.init<ImportIdentifier>(resolvedExportData.importRef, LOC_EMPTY, importIdentifierIntoDataStore),
                  ),
                ]),
              );
              stmts.push(Stmt.alloc(pinned(new Local(Kind.KVar, decls.moved(), /* isExport */ false, LocalOrigin.Normal)), LOC_EMPTY));
              iter.push(
                new ClauseItem(
                  alias,
                  /* aliasLoc */ LOC_EMPTY,
                  /* name */ new LocRef(LOC_EMPTY, tempRef),
                  /* originalName */ emptyArenaStr(),
                ),
              );
            } else {
              // Local identifiers can be exported using an export clause. This is done
              // this way instead of leaving the "export" keyword on the local declaration
              // itself both because it lets the local identifier be minified and because
              // it works transparently for re-exports across files.
              //
              // These input files:
              //
              //   // entry_point.js
              //   export * from './esm-format.js'
              //
              //   // esm-format.js
              //   export let foo = 123
              //
              // Become this output file:
              //
              //   // esm-format.js
              //   let foo = 123;
              //
              //   // entry_point.js
              //   export {
              //     foo
              //   };
              //
              iter.push(
                new ClauseItem(
                  alias,
                  /* aliasLoc */ resolvedExportData.nameLoc,
                  new LocRef(resolvedExportData.nameLoc, resolvedExportData.importRef),
                  /* originalName */ emptyArenaStr(),
                ),
              );
            }
          }
          const ownLen = iter.length;
          for (const crossChunkExport of crossChunkExports) iter.push(crossChunkExport.copy());
          // arena-owned `*mut [ClauseItem]` — move the
          // collected Vec into the linker arena. The arena slice is also iterated
          // below for the synthetic-default-export path.
          const items = allocSliceFillIter_ClauseItemVecClauseItem(iter);
          if (items.length !== 0) stmts.push(Stmt.alloc(pinned(new ExportClause(items, false)), LOC_EMPTY));
          const items2 = subarray(items, 0, ownLen);
          if (flags.needsSyntheticDefaultExport && !defaultIsNamespace && !hadDefaultExport && items2.length !== 0) {
            const properties = pinned(vecInitCapacity<Pinned<AstGProperty>>(items2.length));
            const getterFnBody = allocSliceFillDefault<typeof Stmt, Stmt>(items2.length, Stmt);
            let remainGetterFnBody = getterFnBody;
            for (const exportItem of items2) {
              const fnBody = subarray(remainGetterFnBody, 0, 1);
              const rest = subarray(remainGetterFnBody, 1);
              remainGetterFnBody = rest;
              const next = Stmt.alloc(
                pinned(new Return(Expr.init<AstEIdentifier>(exportItem.name.ref_, exportItem.name.loc, identifierIntoDataStore))),
                LOC_EMPTY,
              );
              fnBody[0] = next;
              const key = Expr.init(
                pinned(
                  new EString(
                    /* data */ exportItem.alias,
                    /* next */ null,
                    /* end */ null,
                    /* ropeLen */ 0,
                    /* preferTemplate */ false,
                    /* isUtf16 */ false,
                    /* tomlDatetime */ null,
                  ),
                ),
                exportItem.aliasLoc,
                ownIntoDataStore,
              );
              const value = Expr.init(
                pinned(
                  new EFunction(
                    new Fn(
                      /* name */ null,
                      /* openParensLoc */ LOC_EMPTY,
                      /* args */ [],
                      new FnBody(LOC_EMPTY, fnBody),
                      /* argumentsRef */ REF_NONE,
                      /* flags */ FUNCTION_NONE,
                      /* returnTsMetadata */ { kind: MetadataKind.MNone },
                    ),
                  ),
                ),
                exportItem.aliasLoc,
                ownIntoDataStore,
              );
              const flags = (1 << AstProperty.IsMethod) & 255;
              vecAppend2(
                properties,
                pinned(
                  new AstGProperty(
                    /* initializer */ null,
                    PropertyKind.Get,
                    flags,
                    /* classStaticBlock */ null,
                    /* tsDecorators */ [],
                    key,
                    value,
                    { kind: MetadataKind.MNone },
                  ),
                ),
              );
            }
            stmts.push(
              Stmt.alloc(
                pinned(
                  new ExportDefault(new LocRef(LOC_EMPTY, REF_NONE), {
                    kind: StmtOrExprKind.Expr,
                    value: Expr.init(
                      new EObject(
                        properties.moved(),
                        /* commaAfterSpread */ LOC_EMPTY,
                        /* isSingleLine */ false,
                        /* isParenthesized */ false,
                        /* wasOriginallyMacro */ false,
                        /* closeBraceLoc */ LOC_EMPTY,
                      ),
                      LOC_EMPTY,
                      ownIntoDataStore,
                    ),
                  }),
                ),
                LOC_EMPTY,
              ),
            );
          }
        }
        if (defaultIsNamespace) {
          // "export default exports_foo;"
          stmts.push(
            Stmt.alloc(
              pinned(
                new ExportDefault(new LocRef(LOC_EMPTY, REF_NONE), {
                  kind: StmtOrExprKind.Expr,
                  value: Expr.initIdentifier(ast.exportsRef, LOC_EMPTY),
                }),
              ),
              LOC_EMPTY,
            ),
          );
        }
      }
      break;
    case Format.Iife:
    case Format.InternalBakeDev:
      break;
    default: {
      // TODO: iife
      // nothing needs to be done here, as the exports are already
      // forwarded in the module closure.
      // TODO:
      // If we are generating CommonJS for node, encode the known export names in
      // a form that node can understand them. This relies on the specific behavior
      // of this parser, which the node project uses to detect named exports in
      // CommonJS files: https://github.com/guybedford/cjs-module-lexer. Think of
      // this code as an annotation for that parser.
      const wrap = flags.wrap;
      if (wrap === WrapKind.Cjs) {
        // "module.exports = require_foo();"
        stmts.push(
          Stmt.assign(
            Expr.init(
              pinned(
                new Dot(
                  /* target */ Expr.initIdentifier(c.unboundModuleRef, LOC_EMPTY),
                  /* name */ letters("exports"),
                  /* nameLoc */ LOC_EMPTY,
                  /* optionalChain */ null,
                  /* canBeRemovedIfUnused */ false,
                  /* callCanBeUnwrappedIfUnused */ CallUnwrap.Never,
                  /* isImportPropertyUse */ false,
                ),
              ),
              LOC_EMPTY,
              ownIntoDataStore,
            ),
            Expr.init(
              pinned(
                new Call(
                  /* target */ Expr.initIdentifier(ast.wrapperRef, LOC_EMPTY),
                  /* args */ astAllocVec<Expr>(),
                  /* optionalChain */ null,
                  CallKind.AsPrinted,
                  /* closeParenLoc */ LOC_EMPTY,
                  /* canBeUnwrappedIfUnused */ CallUnwrap.Never,
                  /* wasJsxElement */ false,
                ),
              ),
              LOC_EMPTY,
              ownIntoDataStore,
            ),
          ),
        );
      } else if (wrap === WrapKind.Esm && refIsValid(ast.wrapperRef)) {
        // A file without a wrapper symbol prints unwrapped (`needsWrapperRef`
        // in the parser), so there is no `init_foo` to call.
        // "init_foo();"
        const value = Expr.init(
          pinned(
            new Call(
              /* target */ Expr.initIdentifier(ast.wrapperRef, LOC_EMPTY),
              /* args */ astAllocVec<Expr>(),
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
        stmts.push(Stmt.alloc(pinned(new SExpr(value, false)), LOC_EMPTY));
      }
      break;
    }
  }
  if (stmts.length === 0) {
    return {
      kind: CompileResultKind.Javascript,
      sourceIndex,
      result: { kind: PrintResultKind.Result, value: new PrintResultSuccess(NOTHING, null) },
      moduleInfo: null,
    };
  }
  // TODO: IIFE indent
  // .const_values = c.graph.const_values,
  const printOptions = pinned(
    new Options(
      /* bundling */ false,
      toCommonJsRef,
      toEsmRef,
      /* modulePreloadRef */ REF_NONE,
      /* requireRef */ null,
      /* importMetaRef */ REF_NONE,
      /* hmrRef */ REF_NONE,
      Indentation.default(),
      /* sourceMapHandler */ null,
      /* internalSourceMap */ false,
      Target.Browser,
      moduleInfo,
      /* inputFilesForDevServer */ null,
      /* commonjsNamedExports */ null,
      /* commonjsNamedExportsDeoptimized */ false,
      /* commonjsModuleExportsAssignedDeoptimized */ false,
      /* commonjsNamedExportsRef */ REF_NONE,
      /* commonjsModuleRef */ REF_NONE,
      c.options.minifyWhitespace,
      /* minifyIdentifiers */ false,
      c.options.minifySyntax,
      /* printDceAnnotations */ c.options.emitDceAnnotations,
      /* codeCoverage */ false,
      /* inlineRequireAndImportErrors */ true,
      /* hasRunSymbolRenamer */ true,
      new LinkerContextAsRequireOrImportMetaSource(c),
      ModuleType.Unknown,
      /* moduleType */ Format.Esm,
      /* tsEnums */ null,
      /* importMemberBindings */ null,
      /* hasDynamicImportItems */ false,
      /* hasDeferredRequires */ false,
      /* lineOffsetTables */ null,
      c.mangledProps,
    ),
  );
  // The exports were recorded straight into the chunk's ModuleInfo above.
  const result = print(
    c.resolver.opts.target,
    ast.asPrinterView(),
    c.getSource(sourceIndex),
    printOptions,
    ast.importRecords.all(),
    [
      new Part(
        stmts.all(),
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
    ],
    r,
  );
  return { kind: CompileResultKind.Javascript, sourceIndex, result, moduleInfo: null };
}

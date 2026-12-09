"use on demand";
"use among threads";
import { type Bytes, NOTHING, isText } from "../../../rust/bytes.ts";
import { Ref, orderOf } from "../../../rust/core.ts";
import { Vec, filled, madeTimes, pinned, roomy, sortPart, vecOf } from "../../../rust/vec.ts";
import { int } from "dough";
import { INDEX_INVALID, indexIsValid } from "../../ast/base.ts";
import { FLAGS_IMPORTS_CHUNK, type ImportRecord } from "../../ast/import-record.ts";
import { type AstRef, ImportKind, LOC_EMPTY, REF_NONE, refEq, refEql, refHash } from "../../ast/index.ts";
import { ClauseItem, ImportItemStatus, LocRef, type Part, storeRefFromBump } from "../../ast/nodes.ts";
import { ExportClause, Import } from "../../ast/s.ts";
import { Stmt } from "../../ast/stmt.ts";
import { type AstSymbolMap, Kind as AstSymbolKind } from "../../ast/symbol.ts";
import { babyVecIntoBumpSliceMut } from "../../bun-alloc/mimalloc-arena.ts";
import { type StableRef, WrapKind } from "../bundle-v2.ts";
import {
  type Flags as BundlerBundledAstFlags,
  multiArrayListItemsImportRecords,
  multiArrayListItemsParts,
  multiArrayListSplitMut,
} from "../bundled-ast.ts";
import {
  Chunk,
  ChunkImport,
  type Content,
  ContentKind,
  CrossChunkImportItem,
  contentJavascript,
  contentJavascriptMut,
  entryPointEntryPointId,
  entryPointIsEntryPoint,
} from "../chunk.ts";
import { ChunkMeta, LinkerContext } from "../linker-context.ts";
import {
  type ExportData,
  type Flags as LinkerGraphFlags,
  type ImportData,
  type Kind as LinkerGraphKind,
  isExternalDynamicImport,
  multiArrayListItemsEntryPointChunkIndex,
  multiArrayListItemsEntryPointKind,
  multiArrayListItemsFlags,
  multiArrayListItemsImportsToBind,
  multiArrayListItemsResolvedExports,
  multiArrayListItemsSortedAndFilteredExportAliases,
} from "../linker-graph.ts";
import {
  ArrayHashMap,
  AutoContext,
  type StringArrayHashMap,
  autoContextEql_AstRef,
  autoContextHash_AstRef,
} from "../../collections/array-hash-map.ts";
import {
  type AutoBitSet,
  autoBitSetCount,
  autoBitSetInitEmpty,
  autoBitSetIsSet,
  autoBitSetSet,
  autoBitSetUnset,
  copyAutoBitSet,
} from "../../collections/bit-set.ts";
import { sortSliceUnstableBy } from "../../collections/index-sort.ts";
import { vecInitCapacity, vecSlice } from "../../collections/vec-ext.ts";
import { alloc } from "../../model/alloc/mimalloc-arena.ts";
import { Format } from "../../options-types/bundle-enums.ts";

export function computeCrossChunkDependencies(c: LinkerContext, chunks: Lasting<Pinned<Chunk>[]>): void {
  // No need to compute cross-chunk dependencies if there can't be any
  if (!c.graph.codeSplitting) return;
  // these must be global arena
  const end = chunks.length;
  const chunkMetas = pinned(new Vec<Pinned<ChunkMeta>>());
  chunkMetas.reserve(end);
  for (let i = 0; i < end; i++) {
    chunkMetas.push(
      new ChunkMeta(
        /* imports */ ArrayHashMap.default2<AstRef, true, AutoContext, typeof AutoContext>(AutoContext),
        /* exports */ ArrayHashMap.default2<AstRef, true, AutoContext, typeof AutoContext>(AutoContext),
        /* dynamicImports */ ArrayHashMap.default2<u32, true, AutoContext, typeof AutoContext>(AutoContext),
        /* requireImports */ ArrayHashMap.default2<u32, true, AutoContext, typeof AutoContext>(AutoContext),
      ),
    );
  }
  const modulePreload = c.modulePreload();
  const ast = pinned(multiArrayListSplitMut(c.graph.ast));
  const { meta, files } = c.graph;
  const flags = multiArrayListItemsFlags(meta);
  const entryPointChunkIndices = multiArrayListItemsEntryPointChunkIndex(files);
  const importsToBind = multiArrayListItemsImportsToBind(meta);
  const sortedAndFilteredExportAliases = multiArrayListItemsSortedAndFilteredExportAliases(meta);
  const resolvedExports = multiArrayListItemsResolvedExports(meta);
  const entryPointKinds = multiArrayListItemsEntryPointKind(files);
  const preloadEntries = modulePreload ? c.preloadEntries : null;
  const chunksRuntimeRef = c.chunksRuntimeRef;
  const crossChunkDependencies = pinned(
    new CrossChunkDependencies(
      chunkMetas.all(),
      chunks,
      ast.parts,
      ast.importRecords,
      flags,
      ast.flags,
      entryPointChunkIndices,
      importsToBind,
      ast.wrapperRef,
      ast.exportsRef,
      sortedAndFilteredExportAliases,
      resolvedExports,
      entryPointKinds,
      c.graph.partsLive.all(),
      preloadEntries,
      chunksRuntimeRef,
      c.graph.symbols,
    ),
  );
  for (let idx = 0; idx < chunks.length; idx++) {
    const chunk = chunks[idx];
    crossChunkDependencies.walk(chunk, idx);
  }
  computeCrossChunkDependenciesWithChunkMetas(c, chunks, chunkMetas.all());
}

class CrossChunkDependencies implements Value {
  constructor(
    public chunkMeta: Lasting<Pinned<ChunkMeta>[]>,
    readonly chunks: Lasting<Pinned<Chunk>[]>,
    readonly parts: Lasting<Pinned<Vec<Pinned<Part>>>[]>,
    readonly importRecords: Lasting<Pinned<Vec<Pinned<ImportRecord>>>[]>,
    readonly flags: Lasting<Pinned<LinkerGraphFlags>[]>,
    readonly astFlags: Lasting<BundlerBundledAstFlags[]>,
    readonly entryPointChunkIndices: Lasting<u32[]>,
    readonly importsToBind: Lasting<Pinned<ArrayHashMap<AstRef, ImportData>>[]>,
    readonly wrapperRefs: Lasting<AstRef[]>,
    readonly exportsRefs: Lasting<AstRef[]>,
    readonly sortedAndFilteredExportAliases: Lasting<Pinned<Vec<Bytes>>[]>,
    readonly resolvedExports: Lasting<Pinned<StringArrayHashMap<Pinned<ExportData>>>[]>,
    readonly entryPointKinds: Lasting<LinkerGraphKind[]>,
    readonly partsLive: Lasting<AutoBitSet[]>,
    readonly preloadEntries: AutoBitSet | null,
    readonly chunksRuntimeRef: AstRef,
    readonly symbols: Pinned<AstSymbolMap>,
  ) {}

  walk(this: Pinned<CrossChunkDependencies>, chunk: Pinned<Chunk>, chunkIndex: usize): void {
    const symbols = this.symbols;
    const chunks = this.chunks;
    const chunkMeta = this.chunkMeta[chunkIndex];
    // Go through `chunkMeta.imports` / `chunkMeta.dynamicImports`.
    const entryPointChunkIndices = this.entryPointChunkIndices;
    // Go over each file in this chunk
    for (const sourceIndex of chunk.filesWithPartsInChunk.getKeys()) {
      // TODO: make this switch
      if (chunk.content.kind === ContentKind.Css) continue;
      if ((chunk.content as Content).kind !== ContentKind.Javascript) continue;
      // Go over each part in this file that's marked for inclusion in this chunk
      const parts = this.parts[sourceIndex].all();
      const partsLive = this.partsLive[sourceIndex];
      const importRecords = this.importRecords[sourceIndex].all();
      const importsToBind = this.importsToBind[sourceIndex];
      const wrap = this.flags[sourceIndex].wrap;
      const wrapperRef = this.wrapperRefs[sourceIndex];
      for (let partIndex = 0; partIndex < parts.length; partIndex++) {
        const part = parts[partIndex];
        if (!autoBitSetIsSet(partsLive, partIndex)) continue;
        // Rewrite external dynamic imports to point to the chunk for that entry point
        for (const importRecordId of vecSlice<Vec<u32>, u32>(part.importRecordIndices)) {
          const importRecord = importRecords[importRecordId];
          if (indexIsValid(importRecord.sourceIndex) && isExternalDynamicImport(true, this.entryPointKinds, importRecord, sourceIndex)) {
            const otherChunkIndex = entryPointChunkIndices[importRecord.sourceIndex];
            importRecord.path.text = chunks[otherChunkIndex].uniqueKey;
            importRecord.path.pretty = chunks[otherChunkIndex].idKey;
            importRecord.sourceIndex = INDEX_INVALID;
            importRecord.flags = (importRecord.flags | FLAGS_IMPORTS_CHUNK) >>> 0;
            // Track this cross-chunk dynamic import so we make sure to
            // include its hash when we're calculating the hashes of all
            // dependencies of this chunk.
            if (otherChunkIndex !== chunkIndex) {
              const deps = importRecord.kind === ImportKind.Require ? chunkMeta.requireImports : chunkMeta.dynamicImports;
              // OOM-only Result
              deps.putAutoContext(otherChunkIndex, true);
            }
          }
        }
        // Remember what chunk each top-level symbol is declared in. Symbols
        // with multiple declarations such as repeated "var" statements with
        // the same name should already be marked as all being in a single
        // chunk. In that case this will overwrite the same value below which
        // is fine.
        symbols.assignChunkIndex(part.declaredSymbols, chunkIndex >>> 0);
        const usedRefs = part.symbolUses.getKeys();
        // Record each symbol used in this part. This will later be matched up
        // with our map of which chunk a given symbol is declared in to
        // determine if the symbol needs to be imported from another chunk.
        for (const ref_ of usedRefs) {
          let refToUse = ref_;
          let symbol = symbols.getConst(refToUse)!;
          // Ignore unbound symbols
          if (symbol.kind === AstSymbolKind.Unbound) continue;
          // Ignore symbols that are going to be replaced by undefined
          if (symbol.importItemStatus === ImportItemStatus.Missing) continue;
          const importData = importsToBind.get(refToUse, refHash, refEq);
          if (importData !== null) {
            refToUse = importData.data.importRef;
            symbol = symbols.getConst(refToUse)!;
          } else if (wrap === WrapKind.Cjs && refEql(refToUse, wrapperRef)) {
            // The only internal symbol that wrapped CommonJS files export
            // is the wrapper itself.
            continue;
          }
          // If this is an ES6 import from a CommonJS file, it will become a
          // property access off the namespace symbol instead of a bare
          // identifier. In that case we want to pull in the namespace symbol
          // instead. The namespace symbol stores the result of "require()".
          const namespaceAlias = symbol.namespaceAlias;
          if (namespaceAlias !== null) refToUse = namespaceAlias.value.namespaceRef;
          // We must record this relationship even for symbols that are not
          // imports. Due to code splitting, the definition of a symbol may
          // be moved to a separate chunk than the use of a symbol even if
          // the definition and use of that symbol are originally from the
          // same source file.
          // OOM-only Result
          chunkMeta.imports.putTrue(refToUse, true, autoContextHash_AstRef, autoContextEql_AstRef);
        }
      }
    }
    // Include the exports if this is an entry point chunk
    if (chunk.content.kind === ContentKind.Javascript) {
      if (entryPointIsEntryPoint(chunk.entryPoint)) {
        const flags = pinned(this.flags[int(chunk.entryPoint & 0xffffffffn)].copy());
        const defaultIsNamespace = LinkerContext.chunkDefaultExportIsNamespace(flags, this.astFlags[int(chunk.entryPoint & 0xffffffffn)]);
        if (flags.wrap !== WrapKind.Cjs) {
          const resolvedExports = this.resolvedExports[int(chunk.entryPoint & 0xffffffffn)];
          const sortedAndFilteredExportAliases = this.sortedAndFilteredExportAliases[int(chunk.entryPoint & 0xffffffffn)];
          for (const alias of sortedAndFilteredExportAliases.all()) {
            if (defaultIsNamespace && isText(alias, "default")) continue;
            const export_ = resolvedExports.get(alias)!;
            let targetRef = export_.data.importRef;
            // If this is imported from another file, follow the import
            // reference and reference the symbol in that file instead
            // If this is an import, then target what the import points to
            const importData = this.importsToBind[export_.data.sourceIndex].get(targetRef, refHash, refEq);
            if (importData !== null) targetRef = importData.data.importRef;
            // If this is an ES6 import from a CommonJS file, it will become a
            // property access off the namespace symbol instead of a bare
            // identifier. In that case we want to pull in the namespace symbol
            // instead. The namespace symbol stores the result of "require()".
            const namespaceAlias = symbols.getConst(targetRef)!.namespaceAlias;
            if (namespaceAlias !== null) targetRef = namespaceAlias.value.namespaceRef;
            // OOM-only Result
            chunkMeta.imports.putTrue(targetRef, true, autoContextHash_AstRef, autoContextEql_AstRef);
          }
        }
        const preloadEntries = this.preloadEntries;
        if (preloadEntries !== null && autoBitSetIsSet(preloadEntries, int(chunk.entryPoint & 0xffffffffn))) {
          const chunksRef = symbols.follow(this.chunksRuntimeRef);
          // OOM-only Result
          chunkMeta.imports.putTrue(chunksRef, true, autoContextHash_AstRef, autoContextEql_AstRef);
        }
        // Ensure "exports" is included if the current output format needs it
        // https://github.com/evanw/esbuild/blob/v0.27.2/internal/linker/linker.go#L1049-L1051
        if (flags.forceIncludeExportsForEntryPoint || defaultIsNamespace)
          chunkMeta.imports.putTrue(
            this.exportsRefs[int(chunk.entryPoint & 0xffffffffn)],
            true,
            autoContextHash_AstRef,
            autoContextEql_AstRef,
          );
        // Include the wrapper if present
        // https://github.com/evanw/esbuild/blob/v0.27.2/internal/linker/linker.go#L1053-L1056
        if (flags.wrap !== WrapKind.None) {
          // result intentionally discarded
          // result intentionally discarded
          chunkMeta.imports.putTrue(
            this.wrapperRefs[int(chunk.entryPoint & 0xffffffffn)],
            true,
            autoContextHash_AstRef,
            autoContextEql_AstRef,
          );
        }
      }
    }
  }
}

/**
 * Chunks an entry point need not import when it uses nothing from them:
 * loading one runs nothing, and neither does anything its files statically
 * import (which may live in a chunk the entry would otherwise only have
 * reached, in order, through this one).
 */
function inertChunks(c: LinkerContext, chunks: Lasting<Pinned<Chunk>[]>): AutoBitSet {
  const chunkOfFile = pinned(vecOf<u32>(filled<u32>(c.graph.files.len, 0xffffffff)));
  let inert = autoBitSetInitEmpty(chunks.length);
  for (let chunkIndex = 0; chunkIndex < chunks.length; chunkIndex++) {
    const chunk = chunks[chunkIndex];
    if (chunk.content.kind !== ContentKind.Javascript) continue;
    let runsNothing = !entryPointIsEntryPoint(chunk.entryPoint);
    for (const sourceIndex of chunk.filesWithPartsInChunk.getKeys()) {
      chunkOfFile.room[sourceIndex] = chunkIndex >>> 0;
      runsNothing = runsNothing && c.loadingFileHasNoSideEffects(sourceIndex);
    }
    if (runsNothing) {
      const ref = new Ref<AutoBitSet>(inert);
      ref.value = autoBitSetSet(ref.value, chunkIndex);
      inert = ref.value;
    }
  }
  if (autoBitSetCount(inert) === 0) return copyAutoBitSet(inert);
  // Other chunks each still-inert chunk's files statically import from.
  const importRecords = multiArrayListItemsImportRecords(c.graph.ast);
  const parts = multiArrayListItemsParts(c.graph.ast);
  const each = pinned(new Vec<u32>());
  const importedChunks = pinned(vecOf(madeTimes(chunks.length, (): Pinned<Vec<u32>> => each.clone())));
  for (let chunkIndex = 0; chunkIndex < chunks.length; chunkIndex++) {
    const chunk = chunks[chunkIndex];
    if (!autoBitSetIsSet(inert, chunkIndex)) continue;
    const imported = importedChunks.room[chunkIndex];
    for (const sourceIndex of chunk.filesWithPartsInChunk.getKeys()) {
      const partsLive = c.graph.partsLive.room[sourceIndex];
      const records = importRecords[sourceIndex].all();
      const parts2 = parts[sourceIndex].all();
      for (let partIndex = 0; partIndex < parts2.length; partIndex++) {
        const part = parts2[partIndex];
        if (!autoBitSetIsSet(partsLive, partIndex)) continue;
        for (const importRecordIndice of part.importRecordIndices.all()) {
          const other = c.fileLoadedByImport(records[importRecordIndice], sourceIndex);
          if (other !== null) {
            const chunkOfFileOther = chunkOfFile.room[other];
            if (
              chunkOfFileOther !== 0xffffffff &&
              chunkOfFileOther !== chunkIndex >>> 0 &&
              !(imported.length > 0 && imported.room[imported.length - 1] === chunkOfFileOther)
            )
              imported.push(chunkOfFileOther);
          }
        }
        for (const dep of part.dependencies.all()) {
          const sourceIndex = dep.sourceIndex;
          const other = chunkOfFile.room[sourceIndex];
          if (other !== 0xffffffff && other !== chunkIndex >>> 0 && !(imported.length > 0 && imported.room[imported.length - 1] === other))
            imported.push(other);
        }
      }
    }
  }
  for (const imported of importedChunks.all()) {
    sortPart(imported.room, 0, imported.length, (x, y) => orderOf(x, y));
    imported.dedup((x, y) => x === y);
  }
  for (;;) {
    let changed: boolean = false;
    const end = chunks.length;
    for (let chunkIndex = 0; chunkIndex < end; chunkIndex++) {
      if (autoBitSetIsSet(inert, chunkIndex) && importedChunks.room[chunkIndex].all().some(x => !autoBitSetIsSet(inert, x))) {
        const ref = new Ref<AutoBitSet>(inert);
        ref.value = autoBitSetUnset(ref.value, chunkIndex);
        inert = ref.value;
        changed = true;
      }
    }
    if (!changed) return copyAutoBitSet(inert);
  }
}

function computeCrossChunkDependenciesWithChunkMetas(
  c: LinkerContext,
  chunks: Lasting<Pinned<Chunk>[]>,
  chunkMetas: Lasting<Pinned<ChunkMeta>[]>,
): void {
  let inert: AutoBitSet | null = null;
  // Mark imported symbols as exported in the chunk from which they are declared
  // The loop body also indexes chunk_metas[other_chunk_index] /
  // chunks[other_chunk_index], so iterate by index and re-borrow per access.
  const end = chunks.length;
  for (let chunkIndex = 0; chunkIndex < end; chunkIndex++) {
    if (chunks[chunkIndex].content.kind !== ContentKind.Javascript) continue;
    // Find all uses in this chunk of symbols from other chunks
    // reshaped for borrowck — collect keys first to avoid holding a borrow on
    // chunk_metas[chunk_index] while mutating chunk_metas[other_chunk_index].
    const importRefs = pinned(vecOf(chunkMetas[chunkIndex].imports.getKeys().slice()));
    for (const importRef of importRefs.all()) {
      const symbol = c.graph.symbols.getConst(importRef)!;
      // Ignore uses that aren't top-level symbols
      const otherChunkIndex = symbol.getChunkIndex();
      if (otherChunkIndex !== null) {
        if (otherChunkIndex !== chunkIndex) {
          const ref = new Ref<Content>(chunks[chunkIndex].content);
          const repr = contentJavascriptMut(ref);
          chunks[chunkIndex].content = ref.value;
          const entry = pinned(repr.importsFromOtherChunks.getOrPutValueU32(otherChunkIndex, new Vec<CrossChunkImportItem>()));
          entry.valuePtr.push(new CrossChunkImportItem(importRef));
          pinned(chunkMetas[otherChunkIndex].exports.getOrPutRef(importRef));
        }
      }
    }
    // If this is an entry point, make sure we import all chunks belonging to
    // this entry point, even if there are no imports. We need to make sure
    // these chunks are evaluated for their side effects too.
    if (entryPointIsEntryPoint(chunks[chunkIndex].entryPoint)) {
      const entryPointId = entryPointEntryPointId(chunks[chunkIndex].entryPoint);
      const end = chunks.length;
      for (let otherChunkIndex = 0; otherChunkIndex < end; otherChunkIndex++) {
        if (otherChunkIndex === chunkIndex || chunks[otherChunkIndex].content.kind !== ContentKind.Javascript) continue;
        if (
          !autoBitSetIsSet(chunks[otherChunkIndex].entryBits, entryPointId) ||
          contentJavascript(chunks[chunkIndex].content).importsFromOtherChunks.containsU32(otherChunkIndex)
        )
          continue;
        // Nothing is used from it; skip it if loading it runs nothing.
        if (inert === null) inert = inertChunks(c, chunks);
        if (autoBitSetIsSet(inert, otherChunkIndex)) continue;
        const ref = new Ref<Content>(chunks[chunkIndex].content);
        const repr = contentJavascriptMut(ref);
        chunks[chunkIndex].content = ref.value;
        pinned(repr.importsFromOtherChunks.getOrPutValueU32(otherChunkIndex, new Vec<CrossChunkImportItem>()));
      }
    }
    // Make sure we also track dynamic cross-chunk imports. These need to be
    // tracked so we count them as dependencies of this chunk for the purpose
    // of hash calculation.
    const chunkMeta = chunkMetas[chunkIndex];
    const arrayHashMaps: Lasting<[Pinned<ArrayHashMap<u32, true>>, ImportKind][]> = [
      [chunkMeta.dynamicImports, ImportKind.Dynamic],
      [chunkMeta.requireImports, ImportKind.Require],
    ];
    for (const [lazyImports, importKind] of arrayHashMaps) {
      if (lazyImports.count() === 0) continue;
      const lazyChunkIndices = lazyImports.keysMut();
      sortSliceUnstableBy<u32>(lazyChunkIndices, (a, b) => orderOf(a, b));
      const chunk = chunks[chunkIndex];
      // Pushed, not written into an uninitialised `&mut [T]`: `importKind` is an enum.
      chunk.crossChunkImports.reserve(lazyChunkIndices.length);
      for (const lazyChunkIndex of lazyChunkIndices) chunk.crossChunkImports.push(new ChunkImport(lazyChunkIndex, importKind));
    }
  }
  // Generate cross-chunk export clauses. Aliases are left empty here and in
  // the import clauses below; `crossChunkNames` fills both in once every
  // chunk's renamer has run.
  const stableRefList = pinned(new Vec<StableRef>());
  const count = Math.min(chunks.length, chunkMetas.length);
  for (let i = 0; i < count; i++) {
    const chunk = chunks[i];
    const chunkMeta = chunkMetas[i];
    if (chunk.content.kind !== ContentKind.Javascript) continue;
    const ref = new Ref<Content>(chunk.content);
    const repr = contentJavascriptMut(ref);
    chunk.content = ref.value;
    if (c.options.outputFormat === Format.Esm) {
      c.sortedCrossChunkExportItems(chunkMeta.exports, stableRefList);
      const clauseItems = pinned(roomy<Pinned<ClauseItem>>(stableRefList.length));
      repr.exportsToOtherChunks.reserve(stableRefList.length);
      // The alias is the bundle-wide name `assign_cross_chunk_names`
      // gives the binding once every chunk's renamer has counted
      // its uses; until then the clause item carries an empty one.
      for (const stableRef of stableRefList.all()) {
        const ref_ = stableRef.ref;
        clauseItems.push(
          new ClauseItem(/* alias */ NOTHING, /* aliasLoc */ LOC_EMPTY, /* name */ new LocRef(LOC_EMPTY, ref_), /* originalName */ NOTHING),
        );
        // OOM-only Result
        repr.exportsToOtherChunks.putTrue(ref_, true, autoContextHash_AstRef, autoContextEql_AstRef);
      }
      if (clauseItems.length > 0) {
        const stmts = pinned(vecInitCapacity<Stmt>(1));
        const itemsPtr = babyVecIntoBumpSliceMut(clauseItems);
        // Allocated directly from the arena —
        // bypasses Stmt.Data.Store (not pushed on this thread here).
        const exportClause = alloc<Pinned<ExportClause>>(new ExportClause(itemsPtr, true));
        stmts.push(Stmt.init(storeRefFromBump<Pinned<ExportClause>>(exportClause), LOC_EMPTY, ExportClause));
        repr.crossChunkSuffixStmts.become(stmts);
      }
    }
  }
  // Generate cross-chunk import clauses (needs `exportsToOtherChunks`
  // from the loop above to know which chunk declares each binding).
  const order = pinned(new Vec<u32>());
  const evaluationRank = pinned(vecOf(filled<u32>(chunks.length, 0xffffffff)));
  // We move the per-chunk fields we
  // mutate (`importsFromOtherChunks`, `crossChunkImports`) out via `take`, drop
  // the `chunk` borrow, hand the whole `chunks` slice to `sortCrossChunkImports`
  // (which only reads `chunks[other].exports_to_other_chunks` — disjoint), then write
  // the fields back at loop end.
  const chunksEnd = chunks.length;
  for (let chunkIndex = 0; chunkIndex < chunksEnd; chunkIndex++) {
    if (chunks[chunkIndex].content.kind !== ContentKind.Javascript) continue;
    const ref = new Ref<Content>(chunks[chunkIndex].content);
    const repr = contentJavascriptMut(ref);
    chunks[chunkIndex].content = ref.value;
    const importsFromOtherChunks = pinned(repr.importsFromOtherChunks.moved());
    repr.importsFromOtherChunks.become(
      ArrayHashMap.default2<u32, Pinned<Vec<CrossChunkImportItem>>, AutoContext, typeof AutoContext>(AutoContext),
    );
    const crossChunkImports = pinned(chunks[chunkIndex].crossChunkImports.moved());
    chunks[chunkIndex].crossChunkImports.become(new Vec<ChunkImport>());
    // `take` expresses the move-out/move-in: mutate the Vec, then
    // write it back at loop end.
    const crossChunkPrefixStmts = pinned(new Vec<Stmt>());
    const reached = contentJavascript(chunks[chunkIndex].content).reachedChunksInOrder;
    for (let rank = 0; rank < reached.length; rank++) {
      const other = reached[rank];
      evaluationRank.room[other] = rank >>> 0;
    }
    Chunk.sortCrossChunkImports(
      order,
      chunks,
      importsFromOtherChunks,
      vecSlice<Vec<u32>, u32>(c.graph.stableSourceIndices),
      evaluationRank.all(),
    );
    for (const other of reached) evaluationRank.room[other] = 0xffffffff;
    for (const index of order.all()) {
      if (c.options.outputFormat === Format.Esm) {
        const importRecordIndex = crossChunkImports.length;
        const sortedImportItems = importsFromOtherChunks.getValues<
          Pinned<Vec<CrossChunkImportItem>>,
          Vec<Pinned<Vec<CrossChunkImportItem>>>,
          Pinned<Vec<CrossChunkImportItem>>
        >()[index];
        const clauses = pinned(roomy<Pinned<ClauseItem>>(sortedImportItems.length));
        for (const sortedImportItem of sortedImportItems.all()) {
          clauses.push(
            new ClauseItem(
              /* alias */ NOTHING,
              /* aliasLoc */ LOC_EMPTY,
              /* name */ new LocRef(LOC_EMPTY, sortedImportItem.ref),
              /* originalName */ NOTHING,
            ),
          );
        }
        crossChunkImports.push(new ChunkImport(importsFromOtherChunks.getKeys()[index], ImportKind.Stmt));
        const itemsPtr = babyVecIntoBumpSliceMut(clauses);
        // Allocated directly from the arena —
        // bypasses Stmt.Data.Store (not pushed on this thread here).
        const import_ = alloc<Pinned<Import>>(
          new Import(
            /* namespaceRef */ REF_NONE,
            /* defaultName */ null,
            itemsPtr,
            /* starNameLoc */ LOC_EMPTY,
            importRecordIndex,
            /* isSingleLine */ false,
            /* phaseDefer */ false,
          ),
        );
        crossChunkPrefixStmts.push(Stmt.init(storeRefFromBump<Pinned<Import>>(import_), LOC_EMPTY, Import));
      }
    }
    const ref2 = new Ref<Content>(chunks[chunkIndex].content);
    const repr2 = contentJavascriptMut(ref2);
    chunks[chunkIndex].content = ref2.value;
    repr2.crossChunkPrefixStmts.become(crossChunkPrefixStmts);
    repr2.importsFromOtherChunks.become(importsFromOtherChunks);
    chunks[chunkIndex].crossChunkImports.become(crossChunkImports);
  }
}

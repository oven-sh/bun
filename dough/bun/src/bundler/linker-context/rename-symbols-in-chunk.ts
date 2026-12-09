"use on demand";
"use among threads";
import { unreachable } from "../../../rust/core.ts";
import { Vec, chunkByList, pinned, roomy, sortPart } from "../../../rust/vec.ts";
import { int, subarray } from "dough";
import { indexIsValid } from "../../ast/base.ts";
import { charFreqCompile, charFreqInclude } from "../../ast/char-freq.ts";
import { type AstRef, refSourceIndex, refToNullable } from "../../ast/index.ts";
import { slotCountsUnionMax, storeRefAsPtr } from "../../ast/nodes.ts";
import type { ExportFrom, ExportStar, Import } from "../../ast/s.ts";
import type { Scope } from "../../ast/scope.ts";
import { DataKind } from "../../ast/stmt.ts";
import { StableRef, WrapKind } from "../bundle-v2.ts";
import {
  FLAGS_USES_EXPORTS_REF,
  FLAGS_USES_MODULE_REF,
  multiArrayListItemsCharFreq,
  multiArrayListItemsExportsRef,
  multiArrayListItemsFlags as bundledAstMultiArrayListItemsFlags,
  multiArrayListItemsImportRecords,
  multiArrayListItemsModuleRef,
  multiArrayListItemsModuleScope,
  multiArrayListItemsNestedScopeSlotCounts,
  multiArrayListItemsParts,
  multiArrayListItemsScopeUses,
  multiArrayListItemsWrapperRef,
} from "../bundled-ast.ts";
import {
  type Chunk,
  type ChunkRenamer,
  ChunkRenamerKind,
  ContentKind,
  type CrossChunkImportItem,
  entryPointIsEntryPoint,
} from "../chunk.ts";
import { ThrownBundlerErrorError, errorFromJsPrinterErrorError } from "../error.ts";
import type { LinkerContext } from "../linker-context.ts";
import { multiArrayListItemsCjsExportCopies, multiArrayListItemsFlags as linkerGraphMultiArrayListItemsFlags } from "../linker-graph.ts";
import { Worker } from "../thread-pool.ts";
import { autoBitSetIsSet } from "../../collections/bit-set.ts";
import { sortSliceUnstableBy } from "../../collections/index-sort.ts";
import { vecSlice } from "../../collections/vec-ext.ts";
import { autoHashContextCtxEql_AstRef, autoHashContextCtxHash_AstRef } from "../../collections/zig-hash-map.ts";
import { copied5U32, dropWorkerGuard, filled64I32 } from "../../common/members.ts";
import { ThrownJsPrinterErrorError } from "../../js-printer/error.ts";
import {
  MinifyRenamer,
  type NestedNames,
  NestedRenamer,
  NumberRenamer,
  ScopeUses,
  StableSymbolCount,
  computeInitialReservedNames,
  computeReservedNamesForScope,
  forEachReservedNameInScope,
} from "../../js-printer/renamer.ts";
import { allocSliceFillCopy } from "../../model/alloc/mimalloc-arena.ts";
import { bunThreadingAfterTasks } from "../../model/threading.ts";
import { formatKeepEs6ImportExportSyntax } from "../../options-types/bundle-enums.ts";
import { aliasableBoxAsPtr } from "../../ptr/index.ts";

/**
 * TODO: investigate if we need to parallelize this function
 * esbuild does parallelize it.
 */
export function renameSymbolsInChunk(c: LinkerContext, chunk: Pinned<Chunk>): ChunkRenamer {
  const content = chunk.content;
  if (content.kind !== ContentKind.Javascript) unreachable();
  const js = content.value;
  const filesInOrder = js.filesInChunkOrder;
  const { symbols, ast } = c.graph;
  const allModuleScopes = multiArrayListItemsModuleScope(ast);
  const allParts = multiArrayListItemsParts(ast);
  const allWrapperRefs = multiArrayListItemsWrapperRef(ast);
  const allImportRecords = multiArrayListItemsImportRecords(ast);
  const astFlagsCol = bundledAstMultiArrayListItemsFlags(ast);
  const charFreqCol = multiArrayListItemsCharFreq(ast);
  const exportsRefCol = multiArrayListItemsExportsRef(ast);
  const moduleRefCol = multiArrayListItemsModuleRef(ast);
  const nestedSlotCountsCol = multiArrayListItemsNestedScopeSlotCounts(ast);
  const allFlags = linkerGraphMultiArrayListItemsFlags(c.graph.meta);
  const cjsExportCopiesCol = multiArrayListItemsCjsExportCopies(c.graph.meta);
  // An entry point chunk ends with `generateEntryPointTailJs`, which
  // declares a copy binding (`var export_foo = import_cjs.foo`) for each
  // re-export that resolves to a CommonJS property. The tail is printed with
  // this chunk's renamer, so those bindings are numbered like the chunk's
  // other top-level symbols. Otherwise the copy prints under its original
  // name and can redeclare another binding with that name: a user binding,
  // an unbound global, or another copy whose alias formats to the same
  // identifier (`"x-y"` and `"x.y"` both give `export_x_y`).
  const entryPointCjsExportCopies: Lasting<AstRef[]> = entryPointIsEntryPoint(chunk.entryPoint)
    ? cjsExportCopiesCol[int(chunk.entryPoint & 0xffffffffn)].all()
    : [];
  const reservedNames = pinned(computeInitialReservedNames(c.options.outputFormat));
  // Under the dev server each module reserves its own names (`runNestedRenameTask`).
  if (c.devServer === null) {
    for (const sourceIndex of filesInOrder) computeReservedNamesForScope(allModuleScopes[sourceIndex], symbols, reservedNames);
  }
  const importsFromOtherChunks = js.importsFromOtherChunks.getValues<
    Pinned<Vec<CrossChunkImportItem>>,
    Vec<Pinned<Vec<CrossChunkImportItem>>>,
    Pinned<Vec<CrossChunkImportItem>>
  >();
  let count: u32 = 0;
  for (const importsFromOtherChunk of importsFromOtherChunks) count = (count + importsFromOtherChunk.length) >>> 0;
  const list = pinned(roomy<StableRef>(count));
  const stableSourceIndices = vecSlice<Vec<u32>, u32>(c.graph.stableSourceIndices);
  for (const importsFromOtherChunk of importsFromOtherChunks) {
    for (const ref_ of vecSlice<Vec<CrossChunkImportItem>, CrossChunkImportItem>(importsFromOtherChunk)) {
      list.push(new StableRef(stableSourceIndices[refSourceIndex(ref_.ref)], ref_.ref));
    }
  }
  sortSliceUnstableBy(list.all(), (a, b) => {
    if (StableRef.isLessThan(true, a, b)) return -1;
    if (StableRef.isLessThan(true, b, a)) return 1;
    return 0;
  });
  if (c.options.minifyIdentifiers) {
    const slots: Lasting<u32[]> = [0, 0, 0, 0, 0];
    for (const item of filesInOrder) slotCountsUnionMax(slots, nestedSlotCountsCol[item].slice());
    const firstTopLevelSlots = copied5U32(slots);
    const minifyRenamer = pinned(MinifyRenamer.init(firstTopLevelSlots, reservedNames));
    const topLevelSymbols = pinned(new Vec<StableSymbolCount>());
    const topLevelSymbolsAll = pinned(new Vec<StableSymbolCount>());
    const stableSourceIndices = vecSlice<Vec<u32>, u32>(c.graph.stableSourceIndices);
    const freq = filled64I32(0);
    for (const sourceIndex of filesInOrder) {
      const charFreq = charFreqCol[sourceIndex];
      if (charFreq !== null) charFreqInclude(freq, charFreq);
    }
    for (const sourceIndex of filesInOrder) {
      const astFlags = astFlagsCol[sourceIndex];
      const usesExportsRef = (astFlags & FLAGS_USES_EXPORTS_REF) !== 0;
      const usesModuleRef = (astFlags & FLAGS_USES_MODULE_REF) !== 0;
      const exportsRef = exportsRefCol[sourceIndex];
      const moduleRef = moduleRefCol[sourceIndex];
      const parts = allParts[sourceIndex];
      topLevelSymbols.length = 0;
      if (usesExportsRef) minifyRenamer.accumulateSymbolUseCount(symbols, topLevelSymbols, exportsRef, 1, stableSourceIndices);
      if (usesModuleRef) minifyRenamer.accumulateSymbolUseCount(symbols, topLevelSymbols, moduleRef, 1, stableSourceIndices);
      const partsLive = c.graph.partsLive.room[sourceIndex];
      const all = parts.all();
      for (let partIndex = 0; partIndex < all.length; partIndex++) {
        const part = all[partIndex];
        if (!autoBitSetIsSet(partsLive, partIndex)) continue;
        minifyRenamer.accumulateSymbolUseCounts(symbols, topLevelSymbols, part.symbolUses, stableSourceIndices);
        for (const declaredRef of part.declaredSymbols.refs()) {
          minifyRenamer.accumulateSymbolUseCount(symbols, topLevelSymbols, declaredRef, 1, stableSourceIndices);
        }
      }
      sortPart(topLevelSymbols.room, 0, topLevelSymbols.length, (x, y) => StableSymbolCount.lessThan(x, y));
      topLevelSymbolsAll.add(topLevelSymbols.all());
    }
    topLevelSymbols.length = 0;
    for (const stableRef of list.all()) {
      // `StableRef` is `repr(packed)`; copy the field to avoid an unaligned ref.
      const ref_ = stableRef.ref;
      minifyRenamer.accumulateSymbolUseCount(symbols, topLevelSymbols, ref_, 1, stableSourceIndices);
    }
    for (const copy_ of entryPointCjsExportCopies) {
      minifyRenamer.accumulateSymbolUseCount(symbols, topLevelSymbols, copy_, 1, stableSourceIndices);
    }
    topLevelSymbolsAll.add(topLevelSymbols.all());
    minifyRenamer.allocateTopLevelSymbolSlots(symbols, topLevelSymbolsAll.all());
    minifyRenamer.nameMinifier = charFreqCompile(freq);
    // With code splitting, names are assigned (`MinifyRenamer.finish`)
    // after `assign_cross_chunk_names` has seen every chunk's counts and
    // pinned the bindings that cross chunks.
    if (!c.graph.codeSplitting) {
      const result = minifyRenamer.finish();
      let e: ThrownJsPrinterErrorError;
      if (result instanceof ThrownJsPrinterErrorError) {
        e = result;
        throw new ThrownBundlerErrorError(errorFromJsPrinterErrorError(e.error));
      }
    }
    return { kind: ChunkRenamerKind.Minify, value: minifyRenamer };
  }
  const r = pinned(NumberRenamer.init(symbols, reservedNames, filesInOrder, c.renamerRows));
  // Bindings that cross chunks carry one bundle-wide name
  // (`assign_cross_chunk_names`); everything else is numbered around them.
  for (const ref_ of js.exportsToOtherChunks.getKeys()) {
    const name = c.crossChunkNames.get(ref_, autoHashContextCtxHash_AstRef, autoHashContextCtxEql_AstRef);
    if (name !== null) r.pinTopLevelSymbol(symbols, ref_, name);
  }
  for (const stableRef of list.all()) {
    // `StableRef` is `repr(packed)`; copy the field to avoid an unaligned ref.
    const ref_ = stableRef.ref;
    const name = c.crossChunkNames.get(ref_, autoHashContextCtxHash_AstRef, autoHashContextCtxEql_AstRef);
    if (name !== null) r.pinTopLevelSymbol(symbols, ref_, name);
  }
  // Renamed in a second pass, once every top-level symbol in the chunk is
  // in the root scope. Interleaving the passes let a nested local shadow a
  // later part's top-level symbol (#41054).
  const nestedScopes = pinned(new Vec<[u32, Pinned<Scope> | null]>());
  for (const sourceIndex of filesInOrder) {
    // A dev server module is a closure that nothing outside refers to, like a
    // CommonJS closure. `bun build --format=internal_bake_dev` links across files.
    if (c.devServer !== null) {
      nestedScopes.push([sourceIndex, allModuleScopes[sourceIndex]]);
      continue;
    }
    const wrap = allFlags[sourceIndex].wrap;
    const parts = allParts[sourceIndex].all();
    switch (wrap) {
      case WrapKind.Cjs:
        // Modules wrapped in a CommonJS closure look like this:
        //
        //   // foo.js
        //   var require_foo = __commonJS((exports, module) => {
        //     exports.foo = 123;
        //   });
        //
        // The symbol "require_foo" is stored in "file.ast.WrapperRef". We want
        // to be able to minify everything inside the closure without worrying
        // about collisions with other CommonJS modules. Set up the scopes such
        // that it appears as if the file was structured this way all along. It's
        // not completely accurate (e.g. we don't set the parent of the module
        // scope to this new top-level scope) but it's good enough for the
        // renaming code.
        r.addTopLevelSymbol(symbols, allWrapperRefs[sourceIndex]);
        // External import statements will be hoisted outside of the CommonJS
        // wrapper if the output format supports import statements. We need to
        // add those symbols to the top-level scope to avoid causing name
        // collisions. This code special-cases only those symbols.
        if (formatKeepEs6ImportExportSyntax(c.options.outputFormat)) {
          const importRecords = allImportRecords[sourceIndex].all();
          for (const part of parts) {
            for (const stmt of part.stmts) {
              const data = stmt.data;
              switch (data.kind) {
                case DataKind.SImport: {
                  const import_ = data.value;
                  if (!indexIsValid(importRecords[storeRefAsPtr<Pinned<Import>>(import_)!.importRecordIndex].sourceIndex)) {
                    r.addTopLevelSymbol(symbols, storeRefAsPtr<Pinned<Import>>(import_)!.namespaceRef);
                    const defaultName = storeRefAsPtr<Pinned<Import>>(import_)!.defaultName;
                    if (defaultName !== null) {
                      const ref_ = refToNullable(defaultName.ref_);
                      if (ref_ !== null) r.addTopLevelSymbol(symbols, ref_);
                    }
                    for (const item of storeRefAsPtr<Pinned<Import>>(import_)!.items) {
                      const ref_ = refToNullable(item.name.ref_);
                      if (ref_ !== null) r.addTopLevelSymbol(symbols, ref_);
                    }
                  }
                  break;
                }
                case DataKind.SExportStar: {
                  const export_ = data.value;
                  if (!indexIsValid(importRecords[storeRefAsPtr<Pinned<ExportStar>>(export_)!.importRecordIndex].sourceIndex))
                    r.addTopLevelSymbol(symbols, storeRefAsPtr<Pinned<ExportStar>>(export_)!.namespaceRef);
                  break;
                }
                case DataKind.SExportFrom: {
                  const export_ = data.value;
                  if (!indexIsValid(importRecords[storeRefAsPtr<Pinned<ExportFrom>>(export_)!.importRecordIndex].sourceIndex)) {
                    r.addTopLevelSymbol(symbols, storeRefAsPtr<Pinned<ExportFrom>>(export_)!.namespaceRef);
                    for (const item of storeRefAsPtr<Pinned<ExportFrom>>(export_)!.items) {
                      const ref_ = refToNullable(item.name.ref_);
                      if (ref_ !== null) r.addTopLevelSymbol(symbols, ref_);
                    }
                  }
                  break;
                }
              }
            }
          }
        }
        nestedScopes.push([sourceIndex, allModuleScopes[sourceIndex]]);
        continue;
      case WrapKind.Esm:
        // Modules wrapped in an ESM closure look like this:
        //
        //   // foo.js
        //   var foo, foo_exports = {};
        //   __export(foo_exports, {
        //     foo: () => foo
        //   });
        //   let init_foo = __esm(() => {
        //     foo = 123;
        //   });
        //
        // The symbol "init_foo" is stored in "file.ast.WrapperRef". We need to
        // minify everything inside the closure without introducing a new scope
        // since all top-level variables will be hoisted outside of the closure.
        r.addTopLevelSymbol(symbols, allWrapperRefs[sourceIndex]);
        break;
      default:
        break;
    }
    const partsLive = c.graph.partsLive.room[sourceIndex];
    for (let partIndex = 0; partIndex < parts.length; partIndex++) {
      const part = parts[partIndex];
      if (!autoBitSetIsSet(partsLive, partIndex)) continue;
      r.addTopLevelDeclaredSymbols(symbols, part.declaredSymbols);
      // `part.scopes` lists every scope visited for the part; the walk
      // below recurses, so only the module scope's children go in.
      for (const scope of part.scopes) {
        const parent = scope!.parent;
        if (parent !== null && storeRefAsPtr<Pinned<Scope>>(parent)!.parent === null) nestedScopes.push([sourceIndex, scope]);
      }
    }
  }
  // After the files, so a user binding with the same name keeps it and the
  // copy takes the numbered one.
  for (const copy_ of entryPointCjsExportCopies) r.addTopLevelSymbol(symbols, copy_);
  chunk.nestedScopesToRename.become(nestedScopes);
  return { kind: ChunkRenamerKind.Number, value: r };
}

/** Source index -> the file's row in its chunk's renamer. `null`: a file is in several chunks. */
export function renamerRows(c: LinkerContext, chunks: Lasting<Pinned<Chunk>[]>): Lasting<u32[]> | null {
  const fileCount = c.graph.symbols.symbolsForSource.length;
  const rows = allocSliceFillCopy<u32>(fileCount, 0xffffffff);
  let nextRow: u32 = 0;
  for (const chunk of chunks) {
    const content = chunk.content;
    if (content.kind !== ContentKind.Javascript) continue;
    for (const sourceIndex of content.value.filesInChunkOrder) {
      if (rows[sourceIndex] !== 0xffffffff) return null;
      rows[sourceIndex] = nextRow;
      nextRow = (nextRow + 1) >>> 0;
    }
  }
  return rows;
}

/** What each chunk's renamer holds, on `BUN_DEBUG_ChunkRenamer=1`. */
export function logRenamerTables(chunks: Lasting<Pinned<Chunk>[]>): void {
  "use inline";
  for (const chunk of chunks) {
    const { content: x, renamer: x2 } = chunk;
    if (x.kind === ContentKind.Javascript && x2.kind === ChunkRenamerKind.Number) {
    }
  }
}

/** One `NestedRenamer` task: the nested scopes of one file of one chunk. */
export class NestedRenameTask implements Value {
  constructor(
    public chunkIndex: u32,
    /** Range into `chunk.nestedScopesToRename`. */
    readonly scopes: [u32, u32],
    public names: NestedNames | null,
  ) {}
}

export function nestedRenameTasks(chunks: Lasting<Pinned<Chunk>[]>): Vec<Pinned<NestedRenameTask>> {
  const tasks = pinned(new Vec<Pinned<NestedRenameTask>>());
  for (let chunkIndex = 0; chunkIndex < chunks.length; chunkIndex++) {
    const chunk = chunks[chunkIndex];
    const scopes = chunk.nestedScopesToRename;
    let start: usize = 0;
    for (const group of chunkByList(scopes.all(), (a, b) => a[0] === b[0])) {
      const end = start + group.length;
      tasks.push(new NestedRenameTask(chunkIndex >>> 0, [start >>> 0, end >>> 0], null));
      start = end;
    }
  }
  return tasks.moved();
}

export function runNestedRenameTask(
  given: [LinkerContext, Lasting<Pinned<Chunk>[]>],
  task: Pinned<NestedRenameTask>,
  taskIndex: usize,
): void {
  const [c, chunks] = given;
  const scopeRange = task.scopes;
  const chunk = chunks[task.chunkIndex];
  const renamer = chunk.renamer;
  if (renamer.kind !== ChunkRenamerKind.Number) unreachable();
  const root = renamer.value;
  const scopes = subarray(chunk.nestedScopesToRename.room, scopeRange[0], scopeRange[1]);
  const sourceIndex = scopes[0][0];
  const uses = pinned(
    ScopeUses.new(
      sourceIndex,
      multiArrayListItemsScopeUses(c.graph.ast)[sourceIndex],
      multiArrayListItemsParts(c.graph.ast)[sourceIndex].all(),
      c.graph.partsLive.room[sourceIndex],
      c.graph.symbols,
    ),
  );
  const worker = pinned(Worker.get(c.bundle));
  let workerLives = true;
  try {
    // Made-up names go in this thread's worker arena, which lives until the
    // bundle is done.
    aliasableBoxAsPtr();
    const nested = pinned(NestedRenamer.new(root, c.crossChunkNames, uses, sourceIndex));
    if (c.devServer !== null) {
      const moduleScope = multiArrayListItemsModuleScope(c.graph.ast)[sourceIndex];
      forEachReservedNameInScope(moduleScope, c.graph.symbols, name => {
        nested.reserve(name);
      });
    }
    const sorted = pinned(new Vec<u32>());
    for (const [, scope] of scopes) nested.assignNamesRecursive(scope!, sorted);
    const names = nested.intoNames();
    workerLives = false;
    dropWorkerGuard(worker);
    bunThreadingAfterTasks(() => {
      task.names = names;
    });
    return;
  } finally {
    if (workerLives) dropWorkerGuard(worker);
  }
}

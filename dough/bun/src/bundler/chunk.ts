"use on demand";
"use among threads";
import { Buf, utf8Of } from "../../rust/buf.ts";
import { type Bytes, NOTHING, isText } from "../../rust/bytes.ts";
import { Ref, orderOf, unfailing, unreachable } from "../../rust/core.ts";
import { Formatter, formatted } from "../../rust/formatting.ts";
import { positionFrom } from "../../rust/lists.ts";
import { type Aim, aim } from "../../rust/pointers.ts";
import { dedupBytesAt } from "../../rust/rare.ts";
import { Vec, pinned, roomy, vecOf } from "../../rust/vec.ts";
import { ch, int, letters, u64, wrapU64 } from "dough";
import type { Index } from "../ast/base.ts";
import { type AstRef, type ImportKind, refInnerIndex, refSourceIndex } from "../ast/index.ts";
import { Loader } from "../ast/loader.ts";
import type { Scope } from "../ast/scope.ts";
import type { Stmt } from "../ast/stmt.ts";
import { Target } from "../ast/target.ts";
import { SOURCE_MAP_DEBUG_ID } from "../bun-core/feature-flags.ts";
import { ContentHash, count, hexIntLower } from "../bun-core/fmt.ts";
import { rawSliceLen } from "../bun-core/global.ts";
import { replaceChar, replaceOwned } from "../bun-core/index.ts";
import { containsChar, eqlCaseInsensitiveAsciiIgnoreLength, indexOf } from "../bun-core/string/immutable.ts";
import type { StringJoiner } from "../bun-core/string/string-joiner.ts";
import { update, writeAnyToHasher, writeAnyToHasher_WyhashU32 } from "../bun-core/util.ts";
import type { BundleV2, CompileResult, PartRange } from "./bundle-v2.ts";
import { multiArrayListItemsTarget, multiArrayListItemsUrlForCss } from "./bundled-ast.ts";
import { ThrownBundlerErrorError } from "./error.ts";
import { multiArrayListItemsAdditionalFiles, multiArrayListItemsUniqueKeyForAdditionalFile } from "./graph.ts";
import { countEscapedJson, writeEscapedJson } from "./htmlimport-manifest.ts";
import { type AdditionalFile, AdditionalFileKind, cheapPrefixNormalizer } from "./index.ts";
import { type LinkerGraph, multiArrayListItemsEntryPointChunkIndex } from "./linker-graph.ts";
import { PathTemplate, SourceMapOption } from "./options.ts";
import { ArrayHashMap, AutoContext } from "../collections/array-hash-map.ts";
import { type AutoBitSet, autoBitSetInitEmpty, autoBitSetIsSet, autoBitSetSet, copyAutoBitSet } from "../collections/bit-set.ts";
import { smallListSlice } from "../collections/index.ts";
import { sortIndices, sortSliceBy } from "../collections/index-sort.ts";
import { vecSlice, vecSliceMut } from "../collections/vec-ext.ts";
import type { StyleSheet } from "../css/css-parser.ts";
import { ImportConditions } from "../css/rules/import.ts";
import { CssRuleKind } from "../css/rules/index.ts";
import type { LayerName } from "../css/rules/layer.ts";
import type { ModuleInfo } from "../js-printer/index.ts";
import type { MinifyRenamer, NumberRenamer } from "../js-printer/renamer.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../model/alloc/borrow.ts";
import { type Path, dirnameOrRoot } from "../paths/index.ts";
import { GenericPath } from "../paths/path.ts";
import type { HeapBackend } from "../paths/path-backend.ts";
import type { BackRef } from "../ptr/index.ts";
import { LineColumnOffset, SourceMapPieces, SourceMapShifts, debugIDFormatterFmt, lineColumnOffsetAdd } from "../sourcemap/index.ts";
import type { Wyhash } from "../wyhash/index.ts";
import { nodeSlice } from "../bun-core/string/string-joiner.ts";

export function copyCssImportOrderKind(cssImportOrderKind: CssImportOrderKind): CssImportOrderKind {
  switch (cssImportOrderKind.kind) {
    case CssImportOrderKindTag.Layers:
      return { kind: CssImportOrderKindTag.Layers, value: cssImportOrderKind.value };
    case CssImportOrderKindTag.ExternalPath:
      return { kind: CssImportOrderKindTag.ExternalPath, value: cssImportOrderKind.value.copy() };
    case CssImportOrderKindTag.SourceIndex:
      return { kind: CssImportOrderKindTag.SourceIndex, value: cssImportOrderKind.value };
  }
}

export type Flags = u8;

export class ChunkImport implements Value {
  constructor(
    readonly chunkIndex: u32,
    readonly importKind: ImportKind,
  ) {}
}

export class Chunk implements Value {
  constructor(
    /**
     * This is a random string and is used to represent the output path of this
     * chunk before the final output path has been computed. See OutputPiece
     * for more info on this technique.
     */
    public uniqueKey: Bytes,
    /** Like `uniqueKey`, but replaced with `id()` rather than the chunk's path. */
    public idKey: Bytes,
    /**
     * Maps source index to bytes contributed to this chunk's output (for metafile).
     * The value is updated during parallel chunk generation to track bytesInOutput.
     * CONCURRENCY: the key set is frozen before codegen starts; worker threads
     * only `fetch_add` the per-source counters (see
     * `generate_compile_result_for_{js,css}_chunk`), so the value type is
     * `AtomicUsize` rather than `usize` to avoid materializing aliased `&mut`.
     */
    readonly filesWithPartsInChunk: Inline<Pinned<ArrayHashMap<u32, usize>>>,
    /** We must not keep pointers to this type until all chunks have been allocated. */
    public entryBits: AutoBitSet,
    /** Owned as a `Box<[u8]>` so dropping the chunk slice frees it. */
    public finalRelPath: Bytes,
    /** The path template used to generate `finalRelPath` */
    readonly template: Inline<Pinned<PathTemplate>>,
    /** For code splitting */
    readonly crossChunkImports: Inline<Pinned<Vec<ChunkImport>>>,
    public content: Content,
    public entryPoint: EntryPoint,
    readonly outputSourceMap: Inline<Pinned<SourceMapPieces>>,
    public intermediateOutput: IntermediateOutput,
    public isolatedHash: u64,
    /** The printer reads it through `LinkerContext.renamerForChunk`. */
    public renamer: ChunkRenamer,
    /**
     * The nested scopes still to name after `renameSymbolsInChunk`
     * (number renamer only), `(source_index, module-scope child)` grouped by
     * file; each file becomes a `NestedRenamer` task.
     */
    readonly nestedScopesToRename: Inline<Pinned<Vec<[u32, Pinned<Scope> | null]>>>,
    public compileResultsForChunk: Lasting<CompileResult[]>,
    /**
     * Byte length of the output emitted for this chunk: what `code()` returned plus
     * the source map comment. The metafile reports it as `outputs[..].bytes`.
     */
    public finalOutputSize: usize,
    /**
     * Pack boolean flags to reduce padding overhead.
     * Previously 3 separate bool fields caused ~21 bytes of padding waste.
     */
    public flags: Flags,
  ) {}

  become(this: Pinned<Chunk>, other: Chunk): void {
    this.uniqueKey = other.uniqueKey;
    this.idKey = other.idKey;
    this.filesWithPartsInChunk.become(other.filesWithPartsInChunk);
    this.entryBits = copyAutoBitSet(other.entryBits);
    this.finalRelPath = other.finalRelPath;
    this.template.become(other.template);
    this.crossChunkImports.become(other.crossChunkImports);
    this.content = other.content;
    this.entryPoint = other.entryPoint;
    this.outputSourceMap.become(other.outputSourceMap);
    this.intermediateOutput = other.intermediateOutput;
    this.isolatedHash = other.isolatedHash;
    this.renamer = other.renamer;
    this.nestedScopesToRename.become(other.nestedScopesToRename);
    this.compileResultsForChunk = other.compileResultsForChunk;
    this.finalOutputSize = other.finalOutputSize;
    this.flags = other.flags;
  }

  moved(): Chunk {
    return new Chunk(
      this.uniqueKey,
      this.idKey,
      this.filesWithPartsInChunk.moved(),
      copyAutoBitSet(this.entryBits),
      this.finalRelPath,
      this.template.moved(),
      this.crossChunkImports.moved(),
      this.content,
      this.entryPoint,
      this.outputSourceMap.moved(),
      this.intermediateOutput,
      this.isolatedHash,
      this.renamer,
      this.nestedScopesToRename.moved(),
      this.compileResultsForChunk,
      this.finalOutputSize,
      this.flags,
    );
  }

  swapWith(this: Pinned<Chunk>, other: Pinned<Chunk>): void {
    const old = this.moved();
    this.become(other);
    other.become(old);
  }

  static default(): Pinned<Chunk> {
    "use inline";
    return Chunk.default2();
  }

  static default2(): Chunk {
    "use inline";
    return new Chunk(
      /* uniqueKey */ NOTHING,
      /* idKey */ NOTHING,
      /* filesWithPartsInChunk */ ArrayHashMap.new<u32, usize, AutoContext, typeof AutoContext>(AutoContext),
      /* entryBits */ autoBitSetInitEmpty(0),
      /* finalRelPath */ NOTHING,
      PathTemplate.default(),
      new Vec<ChunkImport>(),
      contentDefault(),
      /* entryPoint */ 0n,
      /* outputSourceMap */ SourceMapPieces.default(),
      intermediateOutputDefault(),
      /* isolatedHash */ 0xffffffffffffffffn,
      chunkRenamerDefault(),
      /* nestedScopesToRename */ new Vec<[u32, Pinned<Scope> | null]>(),
      /* compileResultsForChunk */ [],
      /* finalOutputSize */ 0,
      internalBitFlagsDefault(),
    );
  }

  isEntryPoint(this: Pinned<Chunk>): boolean {
    return entryPointIsEntryPoint(this.entryPoint);
  }

  /**
   * Whether `sourceIndex` is the entry point of this chunk. Without code
   * splitting, the files of other entry points can print in this chunk too.
   */
  isEntryPointFile(this: Pinned<Chunk>, sourceIndex: u32): boolean {
    "use inline";
    return entryPointIsEntryPoint(this.entryPoint) && int(this.entryPoint & 0xffffffffn) === sourceIndex;
  }

  /** Stable short name for this chunk in generated code: its final content hash, as `[hash]` prints it. */
  id(this: Pinned<Chunk>): ContentHash {
    return this.template.placeholder.hash ?? ContentHash.short(this.isolatedHash);
  }

  /** The chunks reachable from chunk `start` through cross-chunk imports of the given kinds, `start` first. */
  static reachableChunks(chunks: Lasting<Pinned<Chunk>[]>, start: u32, kinds: Lasting<ImportKind[]>): Vec<u32> {
    let seen = autoBitSetInitEmpty(chunks.length);
    const order = pinned(vecOf<u32>([start]));
    seen = autoBitSetSet(seen, start);
    let i: usize = 0;
    while (i < order.length) {
      for (const import_ of chunks[order.room[i]].crossChunkImports.all()) {
        if (kinds.includes(import_.importKind) && !autoBitSetIsSet(seen, import_.chunkIndex)) {
          seen = autoBitSetSet(seen, import_.chunkIndex);
          order.push(import_.chunkIndex);
        }
      }
      i++;
    }
    return order.moved();
  }

  /**
   * Returns the HTML closing tag that must be escaped when this chunk's content
   * is inlined into a standalone HTML file (e.g. "</script" for JS, "</style" for CSS).
   */
  closingTagForContent(this: Pinned<Chunk>): Bytes {
    "use inline";
    switch (this.content.kind) {
      case ContentKind.Javascript:
        return letters("</script");
      case ContentKind.Css:
        return letters("</style");
      case ContentKind.Html:
        unreachable();
    }
  }

  getJsChunkForHtml(this: Pinned<Chunk>, chunks: Lasting<Pinned<Chunk>[]>): Pinned<Chunk> | null {
    "use inline";
    const jsChunkIndexForHtml = this.getJsChunkIndexForHtml(chunks);
    return jsChunkIndexForHtml !== null ? chunks[jsChunkIndexForHtml] : null;
  }

  getJsChunkIndexForHtml(this: Pinned<Chunk>, chunks: Lasting<Pinned<Chunk>[]>): usize | null {
    // Non-entry chunks created under code splitting carry a default
    // entry_point_id of 0, so the id alone is ambiguous; require
    // is_entry_point to find the actual entry chunk.
    const entryPointId = entryPointEntryPointId(this.entryPoint);
    return positionFrom(0, chunks.length, i => {
      const other = chunks[i];
      return (
        other.content.kind === ContentKind.Javascript &&
        entryPointIsEntryPoint(other.entryPoint) &&
        entryPointEntryPointId(other.entryPoint) === entryPointId
      );
    });
  }

  getCssChunkForHtml(this: Pinned<Chunk>, chunks: Lasting<Pinned<Chunk>[]>): Pinned<Chunk> | null {
    // Look up the CSS chunk via the JS chunk's css_chunks indices.
    // This correctly handles deduplicated CSS chunks that are shared
    // across multiple HTML entry points (see issue #23668).
    const entryPointId = entryPointEntryPointId(this.entryPoint);
    for (const other of chunks) {
      const content = other.content;
      if (content.kind === ContentKind.Javascript) {
        const js = content.value;
        if (entryPointIsEntryPoint(other.entryPoint) && entryPointEntryPointId(other.entryPoint) === entryPointId) {
          if (js.cssChunks.length > 0) {
            const cssIdx = js.cssChunks[0];
            return chunks[cssIdx];
          }
          break;
        }
      }
    }
    // Fallback: match by entry_point_id for cases without a JS chunk.
    for (const other of chunks) {
      if (
        other.content.kind === ContentKind.Css &&
        entryPointIsEntryPoint(other.entryPoint) &&
        entryPointEntryPointId(other.entryPoint) === entryPointId
      )
        return other;
    }
    return null;
  }

  /** `Bun.serve` has `/` for `\` in the route of an output. */
  asReferenced(this: Pinned<Chunk>, output: Bytes): Cow<Bytes, Pinned<Buf>> {
    if ((this.flags & FLAGS_IS_BROWSER_CHUNK_FROM_SERVER_BUILD) !== 0) {
      const route = replaceChar(output, ch("\\"), ch("/"));
      if (route.kind === CowKind.Owned) {
        const converted = route.value;
        dedupBytesAt(converted, (i, k) => converted.room[i] === ch("/") && converted.room[k] === ch("/"));
      }
      return route;
    }
    return { kind: CowKind.Borrowed, value: output };
  }

  /** `path` is printed as a JavaScript or JSON string, or as a URL, which is what a browser makes of a string too. */
  escapeReference(
    this: Pinned<Chunk>,
    path: Pinned<GenericPath<Pinned<HeapBackend>>>,
    style: ReferencePathStyle,
    graph: Pinned<LinkerGraph>,
  ): GenericPath<Pinned<HeapBackend>> {
    if (!containsChar(path.asSlice(), ch("\\"))) return path.moved();
    const isUrl =
      style !== ReferencePathStyle.Metafile &&
      (!contentIsJavascript(this.content) || multiArrayListItemsTarget(graph.ast)[int(this.entryPoint & 0xffffffffn)] === Target.Browser);
    const backslash = isUrl ? letters("%5C") : letters("\\u005C");
    return GenericPath.fromU8(replaceOwned(path.asSlice(), letters("\\"), backslash).bytes());
  }

  /**
   * Fills `order` with the indices of `importsFromOtherChunks`, in the order to import them.
   * `evaluation_rank[other]` is the position of `other` in the importing
   * chunk's `reachedChunksInOrder` (`u32::MAX` when the walk did not
   * reach it). ESM hoists every `import` above the chunk's own code, so
   * this order is the only part of the source evaluation order the
   * statements can keep.
   */
  static sortCrossChunkImports(
    order: Pinned<Vec<u32>>,
    chunks: Lasting<Pinned<Chunk>[]>,
    importsFromOtherChunks: Pinned<ArrayHashMap<u32, Pinned<Vec<CrossChunkImportItem>>>>,
    stableSourceIndices: Lasting<u32[]>,
    evaluationRank: Lasting<u32[]>,
  ): void {
    const end = importsFromOtherChunks.count();
    for (let i = 0; i < end; i++) {
      const importItems = importsFromOtherChunks.valuesMut()[i];
      // Deterministic order; the names are only known after renaming.
      sortSliceBy(vecSliceMut(importItems), (a, b) => {
        const stableSourceIndice = stableSourceIndices[refSourceIndex(a.ref)];
        const stableSourceIndice2 = stableSourceIndices[refSourceIndex(b.ref)];
        const index = refInnerIndex(a.ref);
        const innerIndex2 = refInnerIndex(b.ref);
        return orderOf(stableSourceIndice, stableSourceIndice2) || orderOf(index, innerIndex2);
      });
    }
    const chunkIndices = importsFromOtherChunks.getKeys();
    order.length = 0;
    const chunkIndicesEnd = chunkIndices.length;
    for (let item = 0; item < chunkIndicesEnd; item++) order.push(item);
    sortIndices(order.all(), (a, b) => {
      const chunkIndicesA = chunkIndices[a];
      const chunkIndicesB = chunkIndices[b];
      return orderOf(evaluationRank[chunkIndicesA], evaluationRank[chunkIndicesB]) || orderOf(chunkIndicesA, chunkIndicesB);
    });
  }
}

export function internalBitFlagsDefault(): u8 {
  return 0;
}

function contentDefault(): Content {
  return { kind: ContentKind.Javascript, value: pinned(JavaScriptChunk.default()) };
}

export function intermediateOutputDefault(): IntermediateOutput {
  return { kind: IntermediateOutputKind.Empty };
}

/**
 * TODO: rewrite this
 * This implementation is just slow.
 * Can we make the JSPrinter itself track this without increasing
 * complexity a lot?
 */
export const enum IntermediateOutputKind {
  /**
   * If the chunk has references to other chunks, then "pieces" contains
   * the contents of the chunk. Another joiner will have to be
   * constructed later when merging the pieces together.
   *
   * See OutputPiece's documentation comment for more details.
   */
  Pieces,
  /**
   * If the chunk doesn't have any references to other chunks, then
   * `joiner` contains the contents of the chunk. This is more efficient
   * because it avoids doing a join operation twice.
   */
  Joiner,
  Empty,
}
export type IntermediateOutput =
  | { readonly kind: IntermediateOutputKind.Pieces; readonly value: Pinned<OutputPieces> }
  | { readonly kind: IntermediateOutputKind.Joiner; readonly value: Pinned<StringJoiner> }
  | { readonly kind: IntermediateOutputKind.Empty };

/**
 * Owns the joined output buffer alongside the `OutputPiece` slices that
 * point into it.
 *
 * Note: `StringJoiner.done()`
 * returns a `Box<[u8]>`; if that box is dropped at the end of
 * `breakOutputIntoPieces`, every piece's `data` slice dangles (ASAN
 * use-after-poison in `generateIsolatedHash`). Keep the box alive next to
 * the pieces so their raw-pointer slices remain valid for the chunk's
 * lifetime.
 */
export class OutputPieces implements Value {
  constructor(readonly pieces: Inline<Pinned<Vec<OutputPiece>>>) {}

  slice(this: Pinned<OutputPieces>): Lasting<OutputPiece[]> {
    return this.pieces.all();
  }

  len(this: Pinned<OutputPieces>): usize {
    return this.pieces.length;
  }
}

export class CodeResult implements Value {
  constructor(
    public buffer: Bytes,
    readonly shifts: Inline<Pinned<Vec<SourceMapShifts>>>,
  ) {}
}

/**
 * What the paths `code()` writes over a chunk's references to other outputs
 * are relative to. A public path makes them outdir-relative either way.
 */
export const enum ReferencePathStyle {
  /** The directory of the chunk being emitted, as in esbuild. */
  ImporterRelative,
  /** The outdir, wherever the emitting chunk lands (`bun build --compile`). */
  OutdirRelative,
  /** `ImporterRelative`, but never a URL. */
  Metafile,
}

/**
 * An executable loads every chunk from one virtual root, except for the
 * browser chunks a server build emits for its HTML imports: those are
 * served over HTTP.
 */
export function referencePathStyleForChunk(chunk: Pinned<Chunk>, compile: boolean): ReferencePathStyle {
  "use inline";
  if (compile && (chunk.flags & FLAGS_IS_BROWSER_CHUNK_FROM_SERVER_BUILD) !== FLAGS_IS_BROWSER_CHUNK_FROM_SERVER_BUILD)
    return ReferencePathStyle.OutdirRelative;
  return ReferencePathStyle.ImporterRelative;
}

/**
 * Whether `code()` records how far each path it writes moves the text after it
 * (`CodeResult.shifts`, which the chunk's source map is corrected with) and
 * appends the `//# debugId` comment. Only wanted for a chunk that gets a map.
 */
export const enum SourceMapShiftTracking {
  Disabled,
  Enabled,
}

export function sourceMapShiftTrackingForSourceMap(sourceMap: SourceMapOption): SourceMapShiftTracking {
  "use inline";
  if (sourceMap === SourceMapOption.None) return SourceMapShiftTracking.Disabled;
  return SourceMapShiftTracking.Enabled;
}

/**
 * Until `DynAlloc` is a real trait object, route
 * through the global arena; mimalloc handles large allocations via mmap
 * already. Returns an empty `Vec` with `n` bytes of capacity for the caller to fill.
 */
function allocBuf(arena: true, n: usize): Buf {
  "use inline";
  const v = pinned(new Buf());
  v.reserveExactly(n);
  return v.moved();
}

/**
 * Extract the `OutputFile` index from a trailing `AdditionalFile` entry
 * (the bundler always pushes `.output_file = …` for asset additional-files,
 * see bundle_v2.rs).
 */
function additionalOutputFileIndex(f: AdditionalFile): usize {
  "use inline";
  if (f.kind === AdditionalFileKind.OutputFile) return f.value;
  unreachable();
}

function intermediateOutputAllocatorForSize(size: usize): void {
  // mimalloc serves large allocations via mmap already, so the global
  // allocator suffices (see `allocBuf`).
  "use inline";
}

/**
 * Count occurrences of a closing HTML tag (e.g. `</script`, `</style`) in content.
 * Used to calculate the extra bytes needed when escaping `</` → `<\/`.
 */
function intermediateOutputCountClosingTags(content: Bytes, closeTag: Bytes): usize {
  const tagSuffix = closeTag.subarray(2);
  let count: usize = 0;
  let remaining = content;
  for (;;) {
    const idx = indexOf(remaining, letters("</"));
    if (idx === null) break;
    remaining = remaining.subarray(idx + 2);
    if (remaining.length >= tagSuffix.length && eqlCaseInsensitiveAsciiIgnoreLength(remaining.subarray(0, tagSuffix.length), tagSuffix)) {
      count++;
      remaining = remaining.subarray(tagSuffix.length);
    }
  }
  return count;
}

/** Appends `content` to `dest`, with `</` replaced by `<\/` where it starts `closeTag`. */
function intermediateOutputAppendEscapingClosingTags(dest: Pinned<Buf>, content: Bytes, closeTag: Bytes): void {
  const tagSuffix = closeTag.subarray(2);
  let remaining = content;
  for (;;) {
    const idx = indexOf(remaining, letters("</"));
    if (idx === null) break;
    dest.add(remaining.subarray(0, idx));
    remaining = remaining.subarray(idx + 2);
    if (remaining.length >= tagSuffix.length && eqlCaseInsensitiveAsciiIgnoreLength(remaining.subarray(0, tagSuffix.length), tagSuffix)) {
      dest.addShort(0x2f5c3cn, 3);
    } else {
      dest.addShort(0x2f3cn, 2);
    }
  }
  dest.add(remaining);
}

export function intermediateOutputCode_MutUsize(
  self: Ref<IntermediateOutput>,
  allocatorToUse: true | null,
  bundle: BundleV2,
  linkerGraph: Pinned<LinkerGraph>,
  importPrefix: Bytes,
  chunk: Pinned<Chunk>,
  chunks: Lasting<Pinned<Chunk>[]>,
  displaySize: Aim<usize>,
  referencePathStyle: ReferencePathStyle,
  shiftTracking: SourceMapShiftTracking,
): CodeResult {
  const displaySize2: Aim<usize> | null = displaySize;
  if (shiftTracking === SourceMapShiftTracking.Enabled)
    return intermediateOutputCodeWithSourceMapShifts(
      self,
      allocatorToUse,
      bundle,
      linkerGraph,
      importPrefix,
      chunk,
      chunks,
      displaySize2,
      referencePathStyle,
      null,
      true,
    );
  return intermediateOutputCodeWithSourceMapShifts(
    self,
    allocatorToUse,
    bundle,
    linkerGraph,
    importPrefix,
    chunk,
    chunks,
    displaySize2,
    referencePathStyle,
    null,
    false,
  );
}

export function intermediateOutputCode(
  self: Ref<IntermediateOutput>,
  allocatorToUse: true | null,
  bundle: BundleV2,
  linkerGraph: Pinned<LinkerGraph>,
  importPrefix: Bytes,
  chunk: Pinned<Chunk>,
  chunks: Lasting<Pinned<Chunk>[]>,
  displaySize: Aim<usize> | null,
  referencePathStyle: ReferencePathStyle,
  shiftTracking: SourceMapShiftTracking,
  spill: Spill | null = null,
): CodeResult {
  "use inline";
  if (shiftTracking === SourceMapShiftTracking.Enabled)
    return intermediateOutputCodeWithSourceMapShifts(
      self,
      allocatorToUse,
      bundle,
      linkerGraph,
      importPrefix,
      chunk,
      chunks,
      displaySize,
      referencePathStyle,
      null,
      true,
    );
  return intermediateOutputCodeWithSourceMapShifts(
    self,
    allocatorToUse,
    bundle,
    linkerGraph,
    importPrefix,
    chunk,
    chunks,
    displaySize,
    referencePathStyle,
    null,
    false,
    spill,
  );
}

/**
 * Like `code()` but with standalone HTML support.
 * When `standaloneChunkContents` is provided, chunk piece references are
 * resolved to inline code content instead of file paths. Asset references
 * are resolved to data: URIs from url_for_css.
 */
export function intermediateOutputCodeStandalone(
  self: Ref<IntermediateOutput>,
  allocatorToUse: true | null,
  bundle: BundleV2,
  linkerGraph: Pinned<LinkerGraph>,
  importPrefix: Bytes,
  chunk: Pinned<Chunk>,
  chunks: Lasting<Pinned<Chunk>[]>,
  displaySize: Aim<usize>,
  referencePathStyle: ReferencePathStyle,
  shiftTracking: SourceMapShiftTracking,
  standaloneChunkContents: Lasting<(Bytes | null)[]>,
): CodeResult {
  const displaySize2: Aim<usize> | null = displaySize;
  if (shiftTracking === SourceMapShiftTracking.Enabled)
    return intermediateOutputCodeWithSourceMapShifts(
      self,
      allocatorToUse,
      bundle,
      linkerGraph,
      importPrefix,
      chunk,
      chunks,
      displaySize2,
      referencePathStyle,
      standaloneChunkContents,
      true,
    );
  return intermediateOutputCodeWithSourceMapShifts(
    self,
    allocatorToUse,
    bundle,
    linkerGraph,
    importPrefix,
    chunk,
    chunks,
    displaySize2,
    referencePathStyle,
    standaloneChunkContents,
    false,
  );
}

/**
 * Like `code()` but with standalone HTML support.
 * When `standaloneChunkContents` is provided, chunk piece references are
 * resolved to inline code content instead of file paths. Asset references
 * are resolved to data: URIs from url_for_css.
 */
export function intermediateOutputCodeStandalone_OptionMutUsize(
  self: Ref<IntermediateOutput>,
  allocatorToUse: true | null,
  bundle: BundleV2,
  linkerGraph: Pinned<LinkerGraph>,
  importPrefix: Bytes,
  chunk: Pinned<Chunk>,
  chunks: Lasting<Pinned<Chunk>[]>,
  displaySize: Aim<usize> | null,
  referencePathStyle: ReferencePathStyle,
  shiftTracking: SourceMapShiftTracking,
  standaloneChunkContents: Lasting<(Bytes | null)[]>,
): CodeResult {
  "use inline";
  if (shiftTracking === SourceMapShiftTracking.Enabled)
    return intermediateOutputCodeWithSourceMapShifts(
      self,
      allocatorToUse,
      bundle,
      linkerGraph,
      importPrefix,
      chunk,
      chunks,
      displaySize,
      referencePathStyle,
      standaloneChunkContents,
      true,
    );
  return intermediateOutputCodeWithSourceMapShifts(
    self,
    allocatorToUse,
    bundle,
    linkerGraph,
    importPrefix,
    chunk,
    chunks,
    displaySize,
    referencePathStyle,
    standaloneChunkContents,
    false,
  );
}

export const FLAGS_HAS_HTML_CHUNK: Flags = 1 << 1;

export const FLAGS_IS_BROWSER_CHUNK_FROM_SERVER_BUILD: Flags = 1 << 2;

export const FLAGS_IS_EXECUTABLE: Flags = 1 << 0;

/** Takes the code from its start on, whenever much has come together. The result has the rest. */
export type Spill = (code: Bytes) => void;

const SPILLED: usize = 0x40000;

function addOrSpill(code: Pinned<Buf>, more: Bytes, spill: Spill | null): void {
  if (spill !== null && code.length + more.length > SPILLED) {
    spill(code.bytes());
    code.length = 0;
    if (more.length > SPILLED) return spill(more);
  }
  code.add(more);
}

function intermediateOutputCodeWithSourceMapShifts<ENABLE_SOURCE_MAP_SHIFTS extends Exact<boolean>>(
  self: Ref<IntermediateOutput>,
  allocatorToUse: true | null,
  bundle: BundleV2,
  linkerGraph: Pinned<LinkerGraph>,
  importPrefix: Bytes,
  chunk: Pinned<Chunk>,
  chunks: Lasting<Pinned<Chunk>[]>,
  displaySize: Aim<usize> | null,
  referencePathStyle: ReferencePathStyle,
  standaloneChunkContents: Lasting<(Bytes | null)[]> | null,
  enableSourceMapShifts: ENABLE_SOURCE_MAP_SHIFTS,
  spill: Spill | null = null,
): CodeResult {
  // `Graph.inputFiles` SoA accessors live in `Graph.InputFileColumns`;
  // `LinkerGraph.files` SoA (`items_entry_point_chunk_index`) lands with
  // the LinkerGraph work. `bun_paths` / `count` /
  // `alloc_slice` surfaces are tracked upstream.
  const graph = bundle.graph;
  const additionalFiles = multiArrayListItemsAdditionalFiles(graph.inputFiles);
  const uniqueKeyForAdditionalFiles = multiArrayListItemsUniqueKeyForAdditionalFile(graph.inputFiles);
  const x = self.value;
  switch (x.kind) {
    case IntermediateOutputKind.Pieces: {
      const pieces = x.value;
      const entryPointChunksForScb = multiArrayListItemsEntryPointChunkIndex(linkerGraph.files);
      let shift: SourceMapShifts = new SourceMapShifts(LineColumnOffset.default(), LineColumnOffset.default());
      const shifts = enableSourceMapShifts ? pinned(roomy<SourceMapShifts>(pieces.len() + 1)) : pinned(new Vec<SourceMapShifts>());
      if (enableSourceMapShifts) shifts.push(shift);
      let size: usize = 0;
      const chunkDir = chunk.asReferenced(dirnameOrRoot(chunk.finalRelPath));
      let fromChunkDir = cowDeref_U8s(chunkDir);
      if (isText(fromChunkDir, ".")) fromChunkDir = NOTHING;
      // esbuild's `pathBetweenChunks`: with a public path configured, every
      // reference is `publicPath + outdir-relative path`. Importer-relative
      // paths would escape the prefix from chunks in subdirectories.
      const useOutdirRelativePath =
        fromChunkDir.length === 0 || referencePathStyle === ReferencePathStyle.OutdirRelative || importPrefix.length !== 0;
      const urlsForCss: Lasting<Bytes[]> = standaloneChunkContents !== null ? multiArrayListItemsUrlForCss(graph.ast) : [];
      for (const piece of pieces.slice()) {
        const more = rawSliceLen(piece.data);
        size += more;
        switch (queryKind(piece.query)) {
          case QueryKind.ChunkId: {
            const more = chunks[queryIndex(piece.query)].id().len;
            size += more;
            break;
          }
          case QueryKind.Chunk:
          case QueryKind.Asset:
          case QueryKind.Scb:
          case QueryKind.HtmlImport: {
            const index = queryIndex(piece.query);
            // In standalone mode, inline chunk content and asset data URIs
            if (standaloneChunkContents !== null) {
              const kind2 = queryKind(piece.query);
              if (kind2 === QueryKind.Chunk) {
                const content = standaloneChunkContents[index];
                if (content !== null) {
                  // Account for escaping </script or </style inside inline content.
                  // Each occurrence of the closing tag adds 1 byte (`</` → `<\/`).
                  const more = content.length + intermediateOutputCountClosingTags(content, chunks[index].closingTagForContent());
                  size += more;
                  continue;
                }
              } else if (kind2 === QueryKind.Asset) {
                // Use data: URI from url_for_css if available
                if (index < urlsForCss.length && urlsForCss[index].length !== 0) {
                  size += urlsForCss[index].length;
                  continue;
                }
              }
            }
            const kind2 = queryKind(piece.query);
            let filePath: Bytes;
            switch (kind2) {
              case QueryKind.Asset: {
                const files = additionalFiles[index];
                if (files.length === 0) unreachable();
                const additionalFiles2 = vecSlice<Vec<AdditionalFile>, AdditionalFile>(files);
                if (additionalFiles2.length === 0) unreachable();
                const outputFile = additionalOutputFileIndex(additionalFiles2[additionalFiles2.length - 1]);
                filePath = linkerGraph.additionalOutputFiles.room[outputFile].destPath;
                break;
              }
              case QueryKind.Chunk:
                filePath = chunks[index].finalRelPath;
                break;
              case QueryKind.Scb:
                filePath = chunks[entryPointChunksForScb[index]].finalRelPath;
                break;
              case QueryKind.HtmlImport: {
                const more = countEscapedJson(queryIndex(piece.query), bundle, linkerGraph, chunks);
                size += more;
                continue;
              }
              default:
                unreachable();
            }
            const filePath2 = cowDeref_U8s(chunk.asReferenced(filePath));
            const path = useOutdirRelativePath
              ? pinned(GenericPath.fromU8(filePath2))
              : pinned(GenericPath.relative(fromChunkDir, filePath2));
            const reference = pinned(chunk.escapeReference(path.intoPortable(), referencePathStyle, linkerGraph));
            const cheapNormalizer = cheapPrefixNormalizer(importPrefix, reference.asSlice());
            size += cheapNormalizer[0].length + cheapNormalizer[1].length;
            break;
          }
          default:
            break;
        }
      }
      if (displaySize !== null) aim<usize>(displaySize, size);
      const debugIdLen: usize =
        enableSourceMapShifts && SOURCE_MAP_DEBUG_ID
          ? count(`\n//# debugId=${formatted(f => debugIDFormatterFmt(chunk.isolatedHash, f))}\n`)
          : 0;
      if (allocatorToUse === null) intermediateOutputAllocatorForSize(size);
      const totalLen = size + debugIdLen;
      const totalBuf = spill !== null && totalLen > SPILLED ? pinned(new Buf(SPILLED)) : pinned(allocBuf(true, totalLen));
      for (const piece of pieces.slice()) {
        const data = piece.getData();
        if (enableSourceMapShifts) {
          let dataOffset = LineColumnOffset.default();
          const ref = new Ref<LineColumnOffset>(dataOffset);
          ref.value = ref.value.advance(data);
          dataOffset = ref.value;
          const ref2 = new Ref<LineColumnOffset>(shift.before);
          lineColumnOffsetAdd(ref2, dataOffset);
          shift = shift.withBefore(ref2.value);
          const ref3 = new Ref<LineColumnOffset>(shift.after);
          lineColumnOffsetAdd(ref3, dataOffset);
          shift = shift.withAfter(ref3.value);
        }
        addOrSpill(totalBuf, data, spill);
        switch (queryKind(piece.query)) {
          case QueryKind.ChunkId: {
            const id = chunks[queryIndex(piece.query)].id();
            const bytes = id.bytes();
            const len = id.len;
            totalBuf.add(bytes.subarray(0, len));
            if (enableSourceMapShifts) {
              const ref = new Ref<LineColumnOffset>(shift.before);
              ref.value = ref.value.advance(chunk.uniqueKey);
              shift = shift.withBefore(ref.value);
              const ref2 = new Ref<LineColumnOffset>(shift.after);
              ref2.value = ref2.value.advance(bytes.subarray(0, len));
              shift = shift.withAfter(ref2.value);
              shifts.push(shift);
            }
            break;
          }
          case QueryKind.Asset:
          case QueryKind.Chunk:
          case QueryKind.Scb:
          case QueryKind.HtmlImport: {
            const index = queryIndex(piece.query);
            // In standalone mode, inline chunk content and asset data URIs
            if (standaloneChunkContents !== null) {
              const kind2 = queryKind(piece.query);
              let inlineContent: Bytes | null;
              if (kind2 === QueryKind.Chunk) {
                inlineContent = standaloneChunkContents[index] ?? null;
              } else if (kind2 === QueryKind.Asset) {
                if (index < urlsForCss.length && urlsForCss[index].length !== 0) inlineContent = urlsForCss[index];
                else inlineContent = null;
              } else {
                inlineContent = null;
              }
              if (inlineContent !== null) {
                if (enableSourceMapShifts) {
                  const kind2 = queryKind(piece.query);
                  if (kind2 === QueryKind.Chunk) {
                    const ref = new Ref<LineColumnOffset>(shift.before);
                    ref.value = ref.value.advance(chunks[index].uniqueKey);
                    shift = shift.withBefore(ref.value);
                  } else if (kind2 === QueryKind.Asset) {
                    const ref = new Ref<LineColumnOffset>(shift.before);
                    ref.value = ref.value.advance(uniqueKeyForAdditionalFiles[index]);
                    shift = shift.withBefore(ref.value);
                  }
                  const ref = new Ref<LineColumnOffset>(shift.after);
                  ref.value = ref.value.advance(inlineContent);
                  shift = shift.withAfter(ref.value);
                  shifts.push(shift);
                }
                // For chunk content, escape closing tags (</script, </style)
                // that would prematurely terminate the inline tag.
                if (queryKind(piece.query) === QueryKind.Chunk) {
                  intermediateOutputAppendEscapingClosingTags(totalBuf, inlineContent, chunks[index].closingTagForContent());
                } else {
                  totalBuf.add(inlineContent);
                }
                continue;
              }
            }
            const kind2 = queryKind(piece.query);
            let filePath: Bytes;
            switch (kind2) {
              case QueryKind.Asset: {
                const files = additionalFiles[index];
                const additionalFiles2 = vecSlice<Vec<AdditionalFile>, AdditionalFile>(files);
                if (additionalFiles2.length === 0) unreachable();
                const outputFile = additionalOutputFileIndex(additionalFiles2[additionalFiles2.length - 1]);
                if (enableSourceMapShifts) {
                  const ref = new Ref<LineColumnOffset>(shift.before);
                  ref.value = ref.value.advance(uniqueKeyForAdditionalFiles[index]);
                  shift = shift.withBefore(ref.value);
                }
                filePath = linkerGraph.additionalOutputFiles.room[outputFile].destPath;
                break;
              }
              case QueryKind.Chunk: {
                const pieceChunk = chunks[index];
                if (enableSourceMapShifts) {
                  const ref = new Ref<LineColumnOffset>(shift.before);
                  ref.value = ref.value.advance(pieceChunk.uniqueKey);
                  shift = shift.withBefore(ref.value);
                }
                filePath = pieceChunk.finalRelPath;
                break;
              }
              case QueryKind.Scb: {
                const pieceChunk = chunks[entryPointChunksForScb[index]];
                if (enableSourceMapShifts) {
                  const ref = new Ref<LineColumnOffset>(shift.before);
                  ref.value = ref.value.advance(pieceChunk.uniqueKey);
                  shift = shift.withBefore(ref.value);
                }
                filePath = pieceChunk.finalRelPath;
                break;
              }
              case QueryKind.HtmlImport: {
                const start = totalBuf.length;
                unfailing(() => writeEscapedJson(queryIndex(piece.query), bundle, linkerGraph, chunks, totalBuf), ThrownBundlerErrorError);
                if (enableSourceMapShifts) {
                  // The placeholder was an HtmlImport unique key, which has
                  // the same UNIQUE_KEY_LEN as this chunk's own key.
                  const ref = new Ref<LineColumnOffset>(shift.before);
                  ref.value = ref.value.advance(chunk.uniqueKey);
                  shift = shift.withBefore(ref.value);
                  const ref2 = new Ref<LineColumnOffset>(shift.after);
                  ref2.value = ref2.value.advance(totalBuf.room.subarray(start, totalBuf.length));
                  shift = shift.withAfter(ref2.value);
                  shifts.push(shift);
                }
                continue;
              }
              default:
                unreachable();
            }
            const filePath2 = cowDeref_U8s(chunk.asReferenced(filePath));
            const path = useOutdirRelativePath
              ? pinned(GenericPath.fromU8(filePath2))
              : pinned(GenericPath.relative(fromChunkDir, filePath2));
            const reference = pinned(chunk.escapeReference(path.intoPortable(), referencePathStyle, linkerGraph));
            const cheapNormalizer = cheapPrefixNormalizer(importPrefix, reference.asSlice());
            if (cheapNormalizer[0].length !== 0) {
              totalBuf.add(cheapNormalizer[0]);
              if (enableSourceMapShifts) {
                const ref = new Ref<LineColumnOffset>(shift.after);
                ref.value = ref.value.advance(cheapNormalizer[0]);
                shift = shift.withAfter(ref.value);
              }
            }
            if (cheapNormalizer[1].length !== 0) {
              totalBuf.add(cheapNormalizer[1]);
              if (enableSourceMapShifts) {
                const ref = new Ref<LineColumnOffset>(shift.after);
                ref.value = ref.value.advance(cheapNormalizer[1]);
                shift = shift.withAfter(ref.value);
              }
            }
            if (enableSourceMapShifts) shifts.push(shift);
            break;
          }
          default:
            break;
        }
      }
      // This comment must go before the //# sourceMappingURL comment
      if (enableSourceMapShifts && SOURCE_MAP_DEBUG_ID) {
        const formatter = new Formatter();
        debugIDFormatterFmt(chunk.isolatedHash, formatter);
        totalBuf.addText("\n//# debugId=");
        totalBuf.addText(formatter.text);
        totalBuf.push(10);
      }
      return new CodeResult(totalBuf.bytes(), enableSourceMapShifts ? shifts.moved() : new Vec<SourceMapShifts>());
    }
    case IntermediateOutputKind.Joiner: {
      const joiner = x.value;
      if (allocatorToUse === null) intermediateOutputAllocatorForSize(joiner.len);
      if (displaySize !== null) aim<usize>(displaySize, joiner.len);
      let buffer: Bytes;
      // Note: StringJoiner::done* allocates from global mimalloc; arena token is plumbing-only.
      if (enableSourceMapShifts && SOURCE_MAP_DEBUG_ID) {
        // This comment must go before the //# sourceMappingURL comment
        const debugIdFmt = pinned(new Buf());
        const formatter = new Formatter();
        debugIDFormatterFmt(chunk.isolatedHash, formatter);
        debugIdFmt.addText("\n//# debugId=");
        debugIdFmt.addText(formatter.text);
        debugIdFmt.push(10);
        buffer = joiner.doneWithEnd(debugIdFmt.bytes());
      } else if (spill !== null && joiner.len > SPILLED) {
        const rest = pinned(new Buf(SPILLED));
        joiner.len = 0;
        for (const node of joiner.nodes.drainFrom(0)) addOrSpill(rest, nodeSlice(node), spill);
        buffer = rest.bytes();
      } else {
        buffer = joiner.done();
      }
      return new CodeResult(buffer, new Vec<SourceMapShifts>());
    }
    case IntermediateOutputKind.Empty:
      return new CodeResult(NOTHING, new Vec<SourceMapShifts>());
  }
  unreachable();
}

export function contentJavascript(self: Content): Pinned<JavaScriptChunk> {
  "use inline";
  if (self.kind === ContentKind.Javascript) return self.value;
  unreachable();
}

export function contentJavascriptMut(self: Ref<Content>): Pinned<JavaScriptChunk> {
  "use inline";
  const x = self.value;
  if (x.kind === ContentKind.Javascript) return x.value;
  unreachable();
}

/**
 * An issue with asset files and server component boundaries is they
 * contain references to output paths, but those paths are not known until
 * very late in the bundle. The solution is to have a magic word in the
 * bundle text (BundleV2.unique_key, a random u64; impossible to guess).
 * When a file wants a path to an emitted chunk, it emits the unique key
 * in hex followed by the kind of path it wants:
 *
 * ```text
 * `74f92237f4a85a6aA00000009` --> `./some-asset.png`
 *  ^--------------^|^------- .query.index
 *  unique_key      .query.kind
 * ```
 *
 * An output piece is the concatenation of source code text and an output
 * path, in that order. An array of pieces makes up an entire file.
 *
 * Note: stores a
 * `RawSlice` (encapsulates the unsafe re-borrow) — the per-chunk piece count
 * is bounded by the number of unique-key boundaries, so the extra word per
 * piece is negligible against the safety win.
 */
export class OutputPiece implements Value {
  constructor(
    /**
     * Borrows `OutputPieces::_buffer`; `RawSlice` invariant (backing outlives
     * holder) is upheld by `OutputPieces` keeping the box alongside `pieces`.
     */
    readonly data: Bytes,
    readonly query: Query,
  ) {}

  getData(): Bytes {
    return this.data;
  }

  static init(dataSlice: Bytes, query: Query): OutputPiece {
    return new OutputPiece(dataSlice, query);
  }
}

/** packed struct(u32) { index: u29, kind: Kind(u3) } */
type Query = u32;

const QUERY_INDEX_MASK: u32 = (1 << 29) - 1;

export const QUERY_NONE: Query = 0;

export function newQuery(index: u32, kind: QueryKind): Query {
  "use inline";
  return ((index & QUERY_INDEX_MASK) | (kind << 29)) >>> 0;
}

export function queryIndex(self: Query): u32 {
  return self & QUERY_INDEX_MASK;
}

export function queryKind(self: Query): QueryKind {
  "use inline";
  // Tags 5..=7 are never assigned; match exhaustively
  // (an out-of-range tag would be a bug, not UB).
  switch (self >>> 29) {
    case 0:
      return QueryKind.None;
    case 1:
      return QueryKind.Asset;
    case 2:
      return QueryKind.Chunk;
    case 3:
      return QueryKind.Scb;
    case 4:
      return QueryKind.HtmlImport;
    case 5:
      return QueryKind.ChunkId;
    default:
      unreachable();
  }
}

export const enum QueryKind {
  /** The last piece in an array uses this to indicate it is just data */
  None,
  /** Given a source index, print the asset's output */
  Asset,
  /** Given a chunk index, print the chunk's output path */
  Chunk,
  /** Given a server component boundary index, print the chunk's output path */
  Scb,
  /** Given an HTML import index, print the manifest */
  HtmlImport,
  /** Given a chunk index, print the chunk's content hash as `[hash]` prints it */
  ChunkId,
}

/**
 * Single-ASCII-letter tag used in the `UniqueKey` wire format.
 * `null` has no on-the-wire encoding.
 */
function queryKindLetter(self: QueryKind): u8 {
  "use inline";
  switch (self) {
    case QueryKind.Asset:
      return ch("A");
    case QueryKind.Chunk:
      return ch("C");
    case QueryKind.Scb:
      return ch("S");
    case QueryKind.HtmlImport:
      return ch("H");
    case QueryKind.ChunkId:
      return ch("I");
    default:
      unreachable();
  }
}

/** Inverse of `letter`; used by the output-piece scanner. */
export function queryKindFromLetter(b: u8): QueryKind | null {
  "use inline";
  switch (b) {
    case ch("A"):
      return QueryKind.Asset;
    case ch("C"):
      return QueryKind.Chunk;
    case ch("S"):
      return QueryKind.Scb;
    case ch("H"):
      return QueryKind.HtmlImport;
    case ch("I"):
      return QueryKind.ChunkId;
    default:
      return null;
  }
}

/** Length of the lowercase-hex `uniqueKey` prefix (16 nibbles of a `u64`). */
export const UNIQUE_KEY_PREFIX_LEN: usize = 16;

/** Total byte length of a `UniqueKey` on the wire: `hex16 + KIND + idx08`. */
export const UNIQUE_KEY_LEN: usize = UNIQUE_KEY_PREFIX_LEN + 1 + 8;

/**
 * 25-byte unique-key wire format `{hex16(prefix)}{KIND}{index:08}` shared by
 * every emitter (ParseTask file/napi/sqlite loaders, server-component
 * boundaries, HTML-import manifest, chunk IDs) and consumed by exactly one
 * scanner (`LinkerContext.breakOutputIntoPieces`).
 */
export class UniqueKey implements Value {
  constructor(
    readonly prefix: u64,
    readonly kind: QueryKind,
    readonly index: u32,
  ) {}

  fmt(f: Formatter): true | null {
    const formatter = new Formatter();
    hexIntLower(this.prefix).fmt(formatter);
    const how = Formatter.with(1761607712, 8, null);
    f.add(`${formatter.text}${utf8Of(queryKindLetter(this.kind))}${how.number(String(this.index))}`);
    return true;
  }
}

/** packed struct(u64) { source_index: u32, entry_point_id: u30, is_entry_point: bool, _: u1 } */
export type EntryPoint = u64;

const ENTRY_POINT_ENTRY_POINT_ID_MASK: u64 = 0x3fffffffn; // (1n << 30) - 1n

const ENTRY_POINT_IS_ENTRY_POINT_BIT: u64 = 0x4000000000000000n; // 1n << 62

/** The chunk that entry point `entryPointId` itself produces. */
export function entryPointEntryPoint(sourceIndex: u32, entryPointId: u32): EntryPoint {
  return entryPointNonEntryPoint(sourceIndex, entryPointId) | ENTRY_POINT_IS_ENTRY_POINT_BIT;
}

/**
 * A chunk generated on behalf of `entryPointId` (code-split, dev-server
 * CSS/HTML) that is not itself an entry point.
 */
export function entryPointNonEntryPoint(sourceIndex: u32, entryPointId: u32): EntryPoint {
  "use inline";
  return u64(sourceIndex) | wrapU64((u64(entryPointId) & ENTRY_POINT_ENTRY_POINT_ID_MASK) << 32n);
}

export function entryPointEntryPointId(self: EntryPoint): u32 {
  "use inline";
  return int((self >> 32n) & ENTRY_POINT_ENTRY_POINT_ID_MASK);
}

export function entryPointIsEntryPoint(self: EntryPoint): boolean {
  return (self & ENTRY_POINT_IS_ENTRY_POINT_BIT) !== 0n;
}

export function entryPointSetEntryPointId(self: EntryPoint, v: u32): EntryPoint {
  "use inline";
  self = (self & wrapU64(~wrapU64(ENTRY_POINT_ENTRY_POINT_ID_MASK << 32n))) | wrapU64((u64(v) & ENTRY_POINT_ENTRY_POINT_ID_MASK) << 32n);
  return self;
}

export class JavaScriptChunk implements Value {
  constructor(
    public filesInChunkOrder: Lasting<u32[]>,
    public partsInChunkInOrder: Lasting<PartRange[]>,
    /**
     * The other chunks with top-level side effects that the walk ordering
     * this chunk reaches, in the order it finishes their first file with
     * side effects: the order the unbundled modules would run them in.
     * `computeCrossChunkDependencies` sorts this chunk's `import`
     * statements by it.
     */
    public reachedChunksInOrder: Lasting<u32[]>,
    /** Bindings declared in this chunk that another chunk imports; named by `crossChunkNames`. */
    readonly exportsToOtherChunks: Inline<Pinned<ArrayHashMap<AstRef, true>>>,
    readonly importsFromOtherChunks: Inline<Pinned<ArrayHashMap<u32, Pinned<Vec<CrossChunkImportItem>>>>>,
    readonly crossChunkPrefixStmts: Inline<Pinned<Vec<Stmt>>>,
    readonly crossChunkSuffixStmts: Inline<Pinned<Vec<Stmt>>>,
    /**
     * Indexes to CSS chunks. Currently this will only ever be zero or one
     * items long, but smarter css chunking will allow multiple js entry points
     * share a css file, or have an entry point contain multiple css files.
     *
     * Mutated while sorting chunks in `computeChunks`
     */
    public cssChunks: Lasting<u32[]>,
    /** Serialized ModuleInfo for ESM bytecode (--compile --bytecode --format=esm) */
    public moduleInfoBytes: Bytes | null,
    /** Unserialized ModuleInfo for deferred serialization (after chunk paths are resolved) */
    public moduleInfo: Pinned<ModuleInfo> | null,
  ) {}

  static default(): JavaScriptChunk {
    "use inline";
    return new JavaScriptChunk(
      /* filesInChunkOrder */ [],
      /* partsInChunkInOrder */ [],
      /* reachedChunksInOrder */ [],
      /* exportsToOtherChunks */ ArrayHashMap.default2<AstRef, true, AutoContext, typeof AutoContext>(AutoContext),
      /* importsFromOtherChunks */ ArrayHashMap.default2<u32, Pinned<Vec<CrossChunkImportItem>>, AutoContext, typeof AutoContext>(
        AutoContext,
      ),
      new Vec<Stmt>(),
      new Vec<Stmt>(),
      /* cssChunks */ [],
      /* moduleInfoBytes */ null,
      /* moduleInfo */ null,
    );
  }
}

export class CssChunk implements Value {
  constructor(readonly importsInChunkInOrder: Inline<Pinned<Vec<Pinned<CssImportOrder>>>>) {}
}

/** The conditions of an `@import` rule, found through the stylesheet that owns them. */
export class ImportConditionsRef implements Value {
  constructor(
    readonly sheet: BackRef<Pinned<StyleSheet>, Pinned<StyleSheet>>,
    /** Index into the top-level rules of `sheet`. */
    readonly ruleIndex: u32,
    /** Each visit of a bare `layer` import is a layer of its own. */
    readonly anonymousLayerId: u32 | null,
  ) {}

  withAnonymousLayerId(value: u32 | null): ImportConditionsRef {
    "use inline";
    return new ImportConditionsRef(this.sheet, this.ruleIndex, value);
  }

  deref(): Pinned<ImportConditions> {
    "use inline";
    const x = this.sheet.get<Pinned<StyleSheet>>().rules.v.room[this.ruleIndex];
    if (x.kind === CssRuleKind.Import) return x.value.conditions;
    unreachable();
  }

  isSameLayer(other: ImportConditionsRef): boolean {
    return this.anonymousLayerId === other.anonymousLayerId && ImportConditions.layersEql(this.deref(), other.deref());
  }
}

export class CssImportOrder implements Value {
  constructor(
    public conditions: Lasting<ImportConditionsRef[]>,
    public kind: CssImportOrderKind,
  ) {}

  copy(): CssImportOrder {
    return new CssImportOrder(this.conditions, copyCssImportOrderKind(this.kind));
  }

  hash(this: Pinned<CssImportOrder>, hasher: Pinned<Wyhash>): void {
    // Not an identity: it leaves out the conditions. `cssChunkKey` compares on a hit.
    // core::mem::Discriminant is opaque/pointer-sized; hash an explicit u8 tag instead.
    const kind = this.kind;
    let tag: u8;
    switch (kind.kind) {
      case CssImportOrderKindTag.Layers:
        tag = 0;
        break;
      case CssImportOrderKindTag.ExternalPath:
        tag = 1;
        break;
      case CssImportOrderKindTag.SourceIndex:
        tag = 2;
        break;
    }
    writeAnyToHasher(hasher, tag);
    const kind2 = this.kind;
    switch (kind2.kind) {
      case CssImportOrderKindTag.Layers: {
        const layers = kind2.value;
        for (const layer of layersNames(layers)) {
          const bytess = smallListSlice<Vec<Bytes>, Bytes>(layer.v);
          for (let i = 0; i < bytess.length; i++) {
            const layerName = bytess[i];
            const isLast = i === layersNames(layers).length - 1;
            if (isLast) {
              update(hasher, layerName);
            } else {
              update(hasher, layerName);
              update(hasher, letters("."));
            }
          }
        }
        update(hasher, letters("\u0000"));
        return;
      }
      case CssImportOrderKindTag.ExternalPath: {
        const path = kind2.value;
        update(hasher, path.text);
        return;
      }
      case CssImportOrderKindTag.SourceIndex: {
        const idx = kind2.value;
        writeAnyToHasher_WyhashU32(hasher, idx);
        return;
      }
    }
  }
}

export const enum CssImportOrderKindTag {
  /**
   * Represents earlier imports that have been made redundant by later ones (see `isConditionalImportRedundant`)
   * We don't want to redundantly print the rules of these redundant imports
   * BUT, the imports may include layers.
   * We'll just print layer name declarations so that the original ordering is preserved.
   */
  Layers,
  ExternalPath,
  SourceIndex,
}
export type CssImportOrderKind =
  | { readonly kind: CssImportOrderKindTag.Layers; readonly value: Layers }
  | { readonly kind: CssImportOrderKindTag.ExternalPath; readonly value: Pinned<Path> }
  | { readonly kind: CssImportOrderKindTag.SourceIndex; readonly value: Index };

export const enum LayersKind {
  None,
  PreImport,
  PostImport,
}
export type Layers =
  | { readonly kind: LayersKind.None }
  | { readonly kind: LayersKind.PreImport; readonly value: BackRef<Pinned<StyleSheet>, Pinned<StyleSheet>> }
  | { readonly kind: LayersKind.PostImport; readonly value: BackRef<Pinned<StyleSheet>, Pinned<StyleSheet>> };

export function layersNames(self: Layers): Lasting<LayerName[]> {
  "use inline";
  switch (self.kind) {
    case LayersKind.None:
      return [];
    case LayersKind.PreImport: {
      const sheet = self.value;
      return sheet.get<Pinned<StyleSheet>>().layersPreImport.all();
    }
    case LayersKind.PostImport: {
      const sheet = self.value;
      return sheet.get<Pinned<StyleSheet>>().layerNames.all();
    }
  }
}

export class CrossChunkImportItem implements Value {
  constructor(readonly ref: AstRef) {}
}

export const enum ContentKind {
  Javascript,
  Css,
  Html,
}
export type Content =
  | { readonly kind: ContentKind.Javascript; readonly value: Pinned<JavaScriptChunk> }
  | { readonly kind: ContentKind.Css; readonly value: Pinned<CssChunk> }
  | { readonly kind: ContentKind.Html };

export function contentIsJavascript(self: Content): boolean {
  "use inline";
  if (self.kind === ContentKind.Javascript) return true;
  return false;
}

export function contentSourcemap(self: Content, default_: SourceMapOption): SourceMapOption {
  "use inline";
  switch (self.kind) {
    case ContentKind.Javascript:
      return default_;
    case ContentKind.Css:
      // TODO: css source maps
      return SourceMapOption.None;
    case ContentKind.Html:
      return SourceMapOption.None;
  }
}

export function contentLoader(self: Content): Loader {
  "use inline";
  switch (self.kind) {
    case ContentKind.Javascript:
      return Loader.Js;
    case ContentKind.Css:
      return Loader.Css;
    case ContentKind.Html:
      return Loader.Html;
  }
}

export function contentExt(self: Content): Bytes {
  "use inline";
  switch (self.kind) {
    case ContentKind.Javascript:
      return letters("js");
    case ContentKind.Css:
      return letters("css");
    case ContentKind.Html:
      return letters("html");
  }
}

export function chunkRenamerDefault(): ChunkRenamer {
  return { kind: ChunkRenamerKind.None };
}

export const enum ChunkRenamerKind {
  None,
  Number,
  Minify,
}
export type ChunkRenamer =
  | { readonly kind: ChunkRenamerKind.None }
  | { readonly kind: ChunkRenamerKind.Number; readonly value: Pinned<NumberRenamer> }
  | { readonly kind: ChunkRenamerKind.Minify; readonly value: Pinned<MinifyRenamer> };

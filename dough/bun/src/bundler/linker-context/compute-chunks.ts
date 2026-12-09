"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, kept } from "../../../rust/bytes.ts";
import { Ref, caught, holdsFor, orderOf } from "../../../rust/core.ts";
import { displayed } from "../../../rust/formatting.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { anyFrom } from "../../../rust/lists.ts";
import { Vec, pinned, vecOf } from "../../../rust/vec.ts";
import { bitOf, int, letters, u64, wrapU64 } from "dough";
import { type Index, indexInit } from "../../ast/base.ts";
import { LOC_EMPTY, type Log, type Source } from "../../ast/index.ts";
import { Loader } from "../../ast/loader.ts";
import type { Scope } from "../../ast/scope.ts";
import { Target, targetIsServerSide, targetNamingPlaceholder } from "../../ast/target.ts";
import { order } from "../../bun-core/string/immutable.ts";
import { fdCwd, writeAnyToHasher_WyhashUsize } from "../../bun-core/util.ts";
import { Side } from "../bundle-v2.ts";
import { multiArrayListItemsParts, multiArrayListItemsTarget } from "../bundled-ast.ts";
import {
  Chunk,
  type ChunkImport,
  type Content,
  ContentKind,
  CssChunk,
  type CssImportOrder,
  CssImportOrderKindTag,
  FLAGS_HAS_HTML_CHUNK,
  FLAGS_IS_BROWSER_CHUNK_FROM_SERVER_BUILD,
  type Flags,
  JavaScriptChunk,
  QueryKind,
  UNIQUE_KEY_LEN,
  UNIQUE_KEY_PREFIX_LEN,
  UniqueKey,
  chunkRenamerDefault,
  contentExt,
  entryPointEntryPoint,
  entryPointEntryPointId,
  entryPointIsEntryPoint,
  entryPointNonEntryPoint,
  intermediateOutputDefault,
} from "../chunk.ts";
import { ErrorKind, ThrownBundlerErrorError } from "../error.ts";
import { multiArrayListItemsLoader, multiArrayListItemsSource } from "../graph.ts";
import { OutputKind } from "../index.ts";
import type { LinkerContext } from "../linker-context.ts";
import { findAllImportedPartsInJsOrder } from "./find-all-imported-parts-in-jsorder.ts";
import { findImportedCssFilesInJsOrder } from "./find-imported-cssfiles-in-jsorder.ts";
import { ThrownCssImportChainTooDeep, cssImportOrdersAreEqual, findImportedFilesInCssOrder } from "./find-imported-files-in-cssorder.ts";
import { mergeSmallChunks } from "./merge-small-chunks.ts";
import {
  Kind,
  multiArrayListItemsEntryBitsMut,
  multiArrayListItemsEntryPointChunkIndexMut,
  multiArrayListItemsEntryPointKind,
  multiArrayListItemsOutputPath,
  multiArrayListItemsSourceIndex,
} from "../linker-graph.ts";
import {
  PATH_TEMPLATE_CHUNK,
  PATH_TEMPLATE_CHUNK_WITH_TARGET,
  PATH_TEMPLATE_FILE,
  PATH_TEMPLATE_FILE_WITH_TARGET,
  PathTemplate,
  Placeholder,
  PlaceholderField,
  compileModeIsExecutable,
} from "../options.ts";
import {
  ArrayHashMap,
  AutoContext,
  autoContextEql_U32,
  autoContextEql_U64,
  autoContextHash_U32,
  autoContextHash_U64,
} from "../../collections/array-hash-map.ts";
import {
  type AutoBitSet,
  autoBitSetBytes,
  autoBitSetClone,
  autoBitSetForEach,
  autoBitSetInitEmpty,
  autoBitSetIsSet,
  autoBitSetSet,
  copyAutoBitSet,
} from "../../collections/bit-set.ts";
import { sortSliceBy, sortSliceUnstableBy } from "../../collections/index-sort.ts";
import {
  vecAppendAssumeCapacity,
  vecAppendSliceAssumeCapacity,
  vecInitCapacity,
  vecSlice,
  vecSliceMut,
} from "../../collections/vec-ext.ts";
import { boxU8sEqPartialEq, boxU8sHash, idEq, u64Hash } from "../../common/answers.ts";
import { ThrownNameTooLong } from "../../common/records.ts";
import { allocSliceCopy, allocSliceCopy2, allocSliceFillCopy } from "../../model/alloc/mimalloc-arena.ts";
import { PathName, climbsOut, volume } from "../../paths/index.ts";
import { GenericPath } from "../../paths/path.ts";
import type { HeapBackend } from "../../paths/path-backend.ts";
import { pathBufferPoolGet } from "../../paths/path-buffer-pool.ts";
import { SourceMapPieces } from "../../sourcemap/index.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import { File } from "../../sys/file.ts";
import { DIRECTORY, PATH } from "../../sys/index.ts";
import { Wyhash, hash } from "../../wyhash/index.ts";

function makeFlags(hasHtmlChunk: boolean, isBrowserChunkFromServerBuild: boolean): Flags {
  "use inline";
  let f: Flags = 0;
  if (hasHtmlChunk) f |= FLAGS_HAS_HTML_CHUNK;
  if (isBrowserChunkFromServerBuild) f |= FLAGS_IS_BROWSER_CHUNK_FROM_SERVER_BUILD;
  return f;
}

/**
 * Returns `order`. If the `@import` chain is too deep, logs an error and returns
 * an empty order. The logged error fails the build after `computeChunks` returns.
 */
function cssOrderOrLog(
  log: Log,
  sources: Lasting<Pinned<Source>[]>,
  order: Pinned<Vec<Pinned<CssImportOrder>>> | ThrownCssImportChainTooDeep,
): Vec<Pinned<CssImportOrder>> {
  let result: Pinned<Vec<Pinned<CssImportOrder>>>;
  try {
    if (order instanceof ThrownCssImportChainTooDeep) throw order;
    result = order;
  } catch (e) {
    if (!(e instanceof ThrownCssImportChainTooDeep)) throw e;
    e.error.addToLog(sources, log);
    result = new Vec<Pinned<CssImportOrder>>();
  }
  return result.moved();
}

/** The key of the CSS chunk that has this import order, or else a free key. */
function cssChunkKey(cssChunks: Pinned<ArrayHashMap<u64, Pinned<Chunk>>>, key: u64, order: Lasting<Pinned<CssImportOrder>[]>): u64 {
  for (;;) {
    const existing = cssChunks.get_2(key, autoContextHash_U64, autoContextEql_U64);
    if (existing === null) break;
    const content = existing.content;
    if (content.kind === ContentKind.Css) {
      const css = content.value;
      if (cssImportOrdersAreEqual(vecSlice<Vec<Pinned<CssImportOrder>>, Pinned<CssImportOrder>>(css.importsInChunkInOrder), order)) break;
    }
    key = wrapU64(key + 1n);
  }
  return key;
}

export function computeChunks(this_: LinkerContext, log: Log): Lasting<Pinned<Chunk>[]> {
  "use noinline";
  // use
  // Keys borrow from `temp`; the map and the arena are both dropped at end of fn.
  const jsChunks = pinned(ArrayHashMap.new<Bytes, Pinned<Chunk>, AutoContext, typeof AutoContext>(AutoContext));
  jsChunks.reserve(this_.graph.entryPoints.len);
  // Key is the hash of the CSS order. This deduplicates identical CSS files.
  const cssChunks = pinned(ArrayHashMap.new<u64, Pinned<Chunk>, AutoContext, typeof AutoContext>(AutoContext));
  let jsChunksWithCss: usize = 0;
  // Maps entry point IDs to their index in js_chunks.values().
  // CSS-only entry points that skip JS chunk creation get maxInt as sentinel.
  const entryPointToJsChunkIdx = allocSliceFillCopy<u32>(this_.graph.entryPoints.len, 0xffffffff);
  const parseGraph = this_.bundle.graph;
  const entrySourceIndices = multiArrayListItemsSourceIndex(this_.graph.entryPoints);
  const cssAsts = parseGraph.cssAsts;
  const htmlChunks = pinned(ArrayHashMap.new<Bytes, Pinned<Chunk>, AutoContext, typeof AutoContext>(AutoContext));
  const loaders = multiArrayListItemsLoader(parseGraph.inputFiles);
  const sources = multiArrayListItemsSource(parseGraph.inputFiles);
  const astTargets = multiArrayListItemsTarget(this_.graph.ast);
  const codeSplitting = this_.graph.codeSplitting;
  const couldBeBrowserTargetFromServerBuild = targetIsServerSide(this_.options.target) && this_.graph.htmlSourceIndices.length > 0;
  const hasServerHtmlImports = parseGraph.htmlImports.length > 0;
  // Create chunks for entry points
  for (let entryId_ = 0; entryId_ < entrySourceIndices.length; entryId_++) {
    const sourceIndex = entrySourceIndices[entryId_];
    const entryBit = entryId_ >>> 0;
    // An `import()` target that no live code references gets no chunk.
    if (!this_.graph.filesLive.isSet(sourceIndex)) continue;
    const all = multiArrayListItemsEntryBitsMut(this_.graph.files);
    const ref = new Ref<AutoBitSet>(all[sourceIndex]);
    ref.value = autoBitSetSet(ref.value, entryBit);
    all[sourceIndex] = ref.value;
    const entryBits = autoBitSetClone(all[sourceIndex]);
    const hasHtmlChunk = loaders[sourceIndex] === Loader.Html;
    // Entry point chunks are keyed by ONLY the entry point's own bit, not the full
    // entry_bits. Entry points that reach each other have the same entry_bits, and
    // each one still needs its own chunk. With code splitting, an entry point file
    // that other entry points reach (e.g., via re-exports) goes into a shared chunk.
    // https://github.com/evanw/esbuild/blob/cd832972927f1f67b6d2cc895c06a8759c1cf309/internal/linker/linker.go#L3882
    let entryPointChunkBits = autoBitSetInitEmpty(this_.graph.entryPoints.len);
    entryPointChunkBits = autoBitSetSet(entryPointChunkBits, entryBit);
    const jsChunkKey = allocSliceCopy2(autoBitSetBytes(entryPointChunkBits, this_.graph.entryPoints.len));
    // Put this early on in this loop so that CSS-only entry points work.
    if (hasHtmlChunk) {
      const htmlChunkEntry = pinned(htmlChunks.getOrPutChunk(jsChunkKey));
      if (!htmlChunkEntry.foundExisting) {
        const entryPoint = entryPointEntryPoint(sourceIndex, entryBit);
        const entryBits = autoBitSetClone(entryPointChunkBits);
        const content: Content = { kind: ContentKind.Html };
        const outputSourceMap = pinned(SourceMapPieces.init());
        const flags = makeFlags(false, couldBeBrowserTargetFromServerBuild && astTargets[sourceIndex] === Target.Browser);
        htmlChunkEntry.valuePtr.become(
          new Chunk(
            /* uniqueKey */ NOTHING,
            /* idKey */ NOTHING,
            /* filesWithPartsInChunk */ ArrayHashMap.new<u32, usize, AutoContext, typeof AutoContext>(AutoContext),
            entryBits,
            /* finalRelPath */ NOTHING,
            PathTemplate.default(),
            new Vec<ChunkImport>(),
            content,
            entryPoint,
            outputSourceMap.moved(),
            intermediateOutputDefault(),
            /* isolatedHash */ 0xffffffffffffffffn,
            chunkRenamerDefault(),
            /* nestedScopesToRename */ new Vec<[u32, Pinned<Scope> | null]>(),
            /* compileResultsForChunk */ [],
            /* finalOutputSize */ 0,
            flags,
          ),
        );
      }
    }
    if ((sourceIndex < cssAsts.length ? cssAsts.room[sourceIndex] : null) !== null) {
      const order2 = caught(
        (): Pinned<Vec<Pinned<CssImportOrder>>> => findImportedFilesInCssOrder(this_, [indexInit<u32>(sourceIndex)]),
        ThrownCssImportChainTooDeep,
      );
      const order = pinned(cssOrderOrLog(log, sources, order2));
      // Create a chunk for the entry point here to ensure that the chunk is
      // always generated even if the resulting file is empty
      let hashToUse: u64;
      if (!this_.options.cssChunking) {
        hashToUse = hash(autoBitSetBytes(entryPointChunkBits, this_.graph.entryPoints.len));
      } else {
        const hasher = Wyhash.init(5n);
        writeAnyToHasher_WyhashUsize(hasher, order.length);
        for (const x of vecSlice<Vec<Pinned<CssImportOrder>>, Pinned<CssImportOrder>>(order)) x.hash(hasher);
        hashToUse = hasher.final();
      }
      const cssChunkEntry = pinned(
        cssChunks.getOrPut(
          cssChunkKey(cssChunks, hashToUse, vecSlice<Vec<Pinned<CssImportOrder>>, Pinned<CssImportOrder>>(order)),
          u64Hash,
          idEq,
          Chunk.default,
        ),
      );
      if (!cssChunkEntry.foundExisting) {
        // const css_chunk_entry = try js_chunks.getOrPut();
        cssChunkEntry.valuePtr.become(
          new Chunk(
            /* uniqueKey */ NOTHING,
            /* idKey */ NOTHING,
            /* filesWithPartsInChunk */ ArrayHashMap.new<u32, usize, AutoContext, typeof AutoContext>(AutoContext),
            /* entryBits */ copyAutoBitSet(entryPointChunkBits),
            /* finalRelPath */ NOTHING,
            PathTemplate.default(),
            new Vec<ChunkImport>(),
            { kind: ContentKind.Css, value: new CssChunk(order.moved()) },
            entryPointEntryPoint(sourceIndex, entryBit),
            /* outputSourceMap */ SourceMapPieces.init(),
            intermediateOutputDefault(),
            /* isolatedHash */ 0xffffffffffffffffn,
            chunkRenamerDefault(),
            /* nestedScopesToRename */ new Vec<[u32, Pinned<Scope> | null]>(),
            /* compileResultsForChunk */ [],
            /* finalOutputSize */ 0,
            makeFlags(hasHtmlChunk, couldBeBrowserTargetFromServerBuild && astTargets[sourceIndex] === Target.Browser),
          ),
        );
      }
      continue;
    }
    // Create a chunk for the entry point here to ensure that the chunk is
    // always generated even if the resulting file is empty
    const jsChunkEntry = pinned(jsChunks.getOrPutChunk(jsChunkKey));
    entryPointToJsChunkIdx[entryId_] = jsChunkEntry.index;
    jsChunkEntry.valuePtr.become(
      new Chunk(
        /* uniqueKey */ NOTHING,
        /* idKey */ NOTHING,
        /* filesWithPartsInChunk */ ArrayHashMap.new<u32, usize, AutoContext, typeof AutoContext>(AutoContext),
        /* entryBits */ copyAutoBitSet(entryPointChunkBits),
        /* finalRelPath */ NOTHING,
        PathTemplate.default(),
        new Vec<ChunkImport>(),
        { kind: ContentKind.Javascript, value: pinned(JavaScriptChunk.default()) },
        entryPointEntryPoint(sourceIndex, entryBit),
        /* outputSourceMap */ SourceMapPieces.init(),
        intermediateOutputDefault(),
        /* isolatedHash */ 0xffffffffffffffffn,
        chunkRenamerDefault(),
        /* nestedScopesToRename */ new Vec<[u32, Pinned<Scope> | null]>(),
        /* compileResultsForChunk */ [],
        /* finalOutputSize */ 0,
        makeFlags(hasHtmlChunk, couldBeBrowserTargetFromServerBuild && astTargets[sourceIndex] === Target.Browser),
      ),
    );
    // If this JS entry point has an associated CSS entry point, generate it
    // now. This is essentially done by generating a virtual CSS file that
    // only contains "@import" statements in the order that the files were
    // discovered in JS source order, where JS source order is arbitrary but
    // consistent for dynamic imports. Then we run the CSS import order
    // algorithm to determine the final CSS file order for the chunk.
    const cssSourceIndices = pinned(findImportedCssFilesInJsOrder(this_, indexInit<u32>(sourceIndex)));
    if (cssSourceIndices.length > 0) {
      const order2 = caught(
        (): Pinned<Vec<Pinned<CssImportOrder>>> => findImportedFilesInCssOrder(this_, vecSlice<Vec<Index>, u32>(cssSourceIndices)),
        ThrownCssImportChainTooDeep,
      );
      const order = pinned(cssOrderOrLog(log, sources, order2));
      // Always use content-based hashing for CSS chunk deduplication.
      // This ensures that when multiple JS entry points import the
      // same CSS files, they share a single CSS output chunk rather
      // than producing duplicates that collide on hash-based naming.
      const hasher = Wyhash.init(5n);
      writeAnyToHasher_WyhashUsize(hasher, order.length);
      for (const x of vecSlice<Vec<Pinned<CssImportOrder>>, Pinned<CssImportOrder>>(order)) x.hash(hasher);
      const hashToUse = hasher.final();
      const cssChunkEntry = pinned(
        cssChunks.getOrPut(
          cssChunkKey(cssChunks, hashToUse, vecSlice<Vec<Pinned<CssImportOrder>>, Pinned<CssImportOrder>>(order)),
          u64Hash,
          idEq,
          Chunk.default,
        ),
      );
      const content = jsChunkEntry.valuePtr.content;
      if (content.kind === ContentKind.Javascript) content.value.cssChunks = vecOf<u32>([cssChunkEntry.index]).all();
      jsChunksWithCss++;
      if (!cssChunkEntry.foundExisting) {
        const cssFilesWithPartsInChunk = pinned(ArrayHashMap.new<u32, usize, AutoContext, typeof AutoContext>(AutoContext));
        for (const entry of vecSlice<Vec<Pinned<CssImportOrder>>, Pinned<CssImportOrder>>(order)) {
          const kind = entry.kind;
          if (kind.kind === CssImportOrderKindTag.SourceIndex) {
            cssFilesWithPartsInChunk.putU32(kind.value, 0, autoContextHash_U32, autoContextEql_U32);
          }
        }
        const entryPoint = entryPointEntryPoint(sourceIndex, entryBit);
        const entryBits2 = autoBitSetClone(entryBits);
        const content: Content = { kind: ContentKind.Css, value: new CssChunk(order.moved()) };
        const outputSourceMap = pinned(SourceMapPieces.init());
        const flags = makeFlags(
          hasHtmlChunk,
          couldBeBrowserTargetFromServerBuild && (astTargets[sourceIndex] as Target) === Target.Browser,
        );
        cssChunkEntry.valuePtr.become(
          new Chunk(
            /* uniqueKey */ NOTHING,
            /* idKey */ NOTHING,
            cssFilesWithPartsInChunk.moved(),
            entryBits2,
            /* finalRelPath */ NOTHING,
            PathTemplate.default(),
            new Vec<ChunkImport>(),
            content,
            entryPoint,
            outputSourceMap.moved(),
            intermediateOutputDefault(),
            /* isolatedHash */ 0xffffffffffffffffn,
            chunkRenamerDefault(),
            /* nestedScopesToRename */ new Vec<[u32, Pinned<Scope> | null]>(),
            /* compileResultsForChunk */ [],
            /* finalOutputSize */ 0,
            flags,
          ),
        );
      }
    }
  }
  if (codeSplitting && this_.options.foldChunks) mergeSmallChunks(this_, this_.options.minChunkSize);
  const astTargets2 = multiArrayListItemsTarget(this_.graph.ast);
  // Files with at least one part that will be printed. A file with none
  // (nothing survived tree shaking, or only bare imports of unwrapped files
  // did) gets no code-splitting chunk: it would be an empty file, and two
  // such chunks share a content hash.
  let bits = autoBitSetInitEmpty(this_.graph.files.len);
  const parts = multiArrayListItemsParts(this_.graph.ast);
  const reachable: Lasting<Index[]> = this_.graph.codeSplitting ? vecSlice<Vec<Index>, u32>(this_.graph.reachableFiles) : [];
  for (const sourceIndex of reachable) {
    const partsLive = this_.graph.partsLive.room[sourceIndex];
    const all = parts[sourceIndex].all();
    if (anyFrom(0, all.length, i => autoBitSetIsSet(partsLive, i) && this_.shouldIncludePart(sourceIndex, all[i]))) {
      const ref = new Ref<AutoBitSet>(bits);
      ref.value = autoBitSetSet(ref.value, sourceIndex);
      bits = ref.value;
    }
  }
  const contributesCode = copyAutoBitSet(bits);
  const fileEntryBits = multiArrayListItemsEntryBitsMut(this_.graph.files);
  // Figure out which JS files are in which chunk
  if (jsChunks.count() > 0) {
    for (const sourceIndex of vecSlice<Vec<Index>, u32>(this_.graph.reachableFiles)) {
      if (this_.graph.filesLive.isSet(sourceIndex)) {
        if ((sourceIndex < cssAsts.length ? cssAsts.room[sourceIndex] : null) === null) {
          const entryBits = fileEntryBits[sourceIndex];
          if (this_.graph.codeSplitting as boolean) {
            if (!autoBitSetIsSet(contributesCode, sourceIndex)) continue;
            const jsChunkKey = allocSliceCopy2(autoBitSetBytes(entryBits, this_.graph.entryPoints.len));
            const jsChunkEntry = pinned(jsChunks.getOrPutChunk(jsChunkKey));
            if (!jsChunkEntry.foundExisting) {
              const isBrowserChunkFromServerBuild = couldBeBrowserTargetFromServerBuild && astTargets2[sourceIndex] === Target.Browser;
              const entryBits2 = autoBitSetClone(entryBits);
              const entryPoint = entryPointNonEntryPoint(sourceIndex, 0);
              const content: Content = { kind: ContentKind.Javascript, value: pinned(JavaScriptChunk.default()) };
              const outputSourceMap = pinned(SourceMapPieces.init());
              const flags = makeFlags(false, isBrowserChunkFromServerBuild);
              jsChunkEntry.valuePtr.become(
                new Chunk(
                  /* uniqueKey */ NOTHING,
                  /* idKey */ NOTHING,
                  /* filesWithPartsInChunk */ ArrayHashMap.new<u32, usize, AutoContext, typeof AutoContext>(AutoContext),
                  entryBits2,
                  /* finalRelPath */ NOTHING,
                  PathTemplate.default(),
                  new Vec<ChunkImport>(),
                  content,
                  entryPoint,
                  outputSourceMap.moved(),
                  intermediateOutputDefault(),
                  /* isolatedHash */ 0xffffffffffffffffn,
                  chunkRenamerDefault(),
                  /* nestedScopesToRename */ new Vec<[u32, Pinned<Scope> | null]>(),
                  /* compileResultsForChunk */ [],
                  /* finalOutputSize */ 0,
                  flags,
                ),
              );
            } else if (
              couldBeBrowserTargetFromServerBuild &&
              !entryPointIsEntryPoint(jsChunkEntry.valuePtr.entryPoint) &&
              (jsChunkEntry.valuePtr.flags & FLAGS_IS_BROWSER_CHUNK_FROM_SERVER_BUILD) !== FLAGS_IS_BROWSER_CHUNK_FROM_SERVER_BUILD &&
              astTargets2[sourceIndex] === Target.Browser
            ) {
              // If any file in the chunk has browser target, mark the whole chunk as browser.
              // This handles the case where a lazy-loaded chunk (code splitting chunk, not entry point)
              // contains browser-targeted files but was first created by a non-browser file.
              // We only apply this to non-entry-point chunks to preserve the correct side for server entry points.
              jsChunkEntry.valuePtr.flags = jsChunkEntry.valuePtr.flags | FLAGS_IS_BROWSER_CHUNK_FROM_SERVER_BUILD;
            }
            const entry = pinned(jsChunkEntry.valuePtr.filesWithPartsInChunk.getOrPutU32(sourceIndex));
            if (!entry.foundExisting) {
              // Initialize byte count to 0
              entry.valuePtr[0] = 0;
            }
          } else {
            // Pass a context struct + fn pointer to entry_bits' forEach.
            const handler = pinned(new Handler(jsChunks.valuesMut(), sourceIndex, entryPointToJsChunkIdx));
            autoBitSetForEach(entryBits, handler, computeChunksNext);
          }
        }
      }
    }
  }
  // Sort the chunks for determinism. This matters because we use chunk indices
  // as sorting keys in a few places.
  let sortedChunks2: Pinned<Vec<Pinned<Chunk>>>;
  const sortedChunks = pinned(vecInitCapacity<Pinned<Chunk>>(jsChunks.count() + cssChunks.count() + htmlChunks.count()));
  const sortedKeys = pinned(vecInitCapacity<Bytes>(jsChunks.count()));
  vecAppendSliceAssumeCapacity<Bytes>(sortedKeys, jsChunks.getKeys());
  // sort by entry_point_id to ensure the main entry point (id=0) comes first,
  // then by key for determinism among the rest.
  const ctx = new ChunkSortContext(jsChunks);
  sortSliceBy<Bytes>(sortedKeys.all(), (a, b) => {
    if (ctx.lessThan(a, b)) return -1;
    if (ctx.lessThan(b, a)) return 1;
    return 0;
  });
  const jsChunkIndicesWithCss = pinned(vecInitCapacity<u32>(jsChunksWithCss));
  for (const key of vecSlice<Vec<Bytes>, Bytes>(sortedKeys)) {
    const chunk = jsChunks.get(key, boxU8sHash, boxU8sEqPartialEq)!;
    const content = chunk.content;
    if (content.kind === ContentKind.Javascript) {
      if (content.value.cssChunks.length > 0) vecAppendAssumeCapacity<u32>(jsChunkIndicesWithCss, sortedChunks.length);
    }
    // `Chunk` is not `Clone`; take by index.
    const idx = jsChunks.getIndex(key, boxU8sHash, boxU8sEqPartialEq)!;
    const valuesMut = jsChunks.valuesMut();
    const next = pinned(Chunk.default2());
    const owned = pinned(valuesMut[idx].moved());
    valuesMut[idx].become(next);
    const hasHtml = (owned.flags & FLAGS_HAS_HTML_CHUNK) !== 0;
    vecAppendAssumeCapacity(sortedChunks, owned);
    // Attempt to order the JS HTML chunk immediately after the non-html one.
    if (hasHtml) {
      const htmlIdx = htmlChunks.getIndex(key, boxU8sHash, boxU8sEqPartialEq);
      if (htmlIdx !== null) {
        const htmlChunk = htmlChunks.swapRemoveAt_2(htmlIdx)[1];
        vecAppendAssumeCapacity(sortedChunks, htmlChunk);
      }
    }
  }
  if (cssChunks.count() > 0) {
    const sortedCssKeys = allocSliceCopy<u64>(cssChunks.getKeys());
    sortSliceUnstableBy<u64>(sortedCssKeys, (a, b) => orderOf(a, b));
    // A map from the index in `cssChunks` to it's final index in `sortedChunks`
    const remappedCssIndexes = allocSliceFillCopy<u32>(cssChunks.count(), 0);
    // Use sorted_chunks.len as the starting index because HTML chunks
    // may be interleaved with JS chunks, so js_chunks.count() would be
    // incorrect when HTML entry points are present.
    const from = sortedChunks.length;
    const count = sortedCssKeys.length;
    for (let i = 0; i < count; i++) {
      const sortedIndex = from + i;
      const key = sortedCssKeys[i];
      const index = cssChunks.getIndex_2(key, autoContextHash_U64, autoContextEql_U64)!;
      const valuesMut = cssChunks.valuesMut();
      const next = pinned(Chunk.default2());
      const owned = pinned(valuesMut[index].moved());
      valuesMut[index].become(next);
      vecAppendAssumeCapacity(sortedChunks, owned);
      remappedCssIndexes[index] = sortedIndex;
    }
    // Update all affected JS chunks to point at the correct CSS chunk index.
    for (const jsIndex of vecSlice<Vec<u32>, u32>(jsChunkIndicesWithCss)) {
      const content = vecSliceMut(sortedChunks)[jsIndex].content;
      if (content.kind === ContentKind.Javascript) {
        const cssChunks = content.value.cssChunks;
        for (let i = 0; i < cssChunks.length; i++) cssChunks[i] = remappedCssIndexes[cssChunks[i]];
      }
    }
  }
  // We don't care about the order of the HTML chunks that have no JS chunks.
  for (const v of htmlChunks.valuesMut()) {
    const old = pinned(Chunk.default2());
    v.swapWith(old);
    sortedChunks.push(old);
  }
  sortedChunks2 = sortedChunks;
  const chunks = vecSliceMut(sortedChunks2);
  const entryPointChunkIndices = multiArrayListItemsEntryPointChunkIndexMut(this_.graph.files);
  // Map from the entry point file to this chunk. We will need this later if
  // a file contains a dynamic import to this entry point, since we'll need
  // to look up the path for this chunk to use with the import.
  for (let chunkId = 0; chunkId < chunks.length; chunkId++) {
    const chunk = chunks[chunkId];
    if (entryPointIsEntryPoint(chunk.entryPoint)) {
      // JS entry points that import CSS files generate two chunks, a JS chunk
      // and a CSS chunk. Don't link the CSS chunk to the JS file since the CSS
      // chunk is secondary (the JS chunk is primary).
      if (chunk.content.kind === ContentKind.Css) {
        const sourceIndex = int(chunk.entryPoint & 0xffffffffn);
        if ((sourceIndex < cssAsts.length ? cssAsts.room[sourceIndex] : null) === null) continue;
      }
      entryPointChunkIndices[int(chunk.entryPoint & 0xffffffffn)] = chunkId;
    }
  }
  // Determine the order of JS files (and parts) within the chunk ahead of time
  findAllImportedPartsInJsOrder(this_, chunks);
  // Handle empty chunks case
  if (chunks.length === 0) return [];
  const bv = this_.bundle;
  const keysLen = UNIQUE_KEY_LEN * 2;
  const keys = pinned(new Buf(keysLen * chunks.length));
  const end = chunks.length;
  for (let index = 0; index < end; index++) {
    for (const kind of [QueryKind.Chunk, QueryKind.ChunkId] as const) {
      const key: UniqueKey = new UniqueKey(bv.uniqueKey, kind, index);
      keys.addText(displayed(key));
    }
  }
  const keys2 = keys.bytes();
  this_.uniqueKeyPrefix = keys2.subarray(0, UNIQUE_KEY_PREFIX_LEN);
  const kinds = multiArrayListItemsEntryPointKind(this_.graph.files);
  const outputPaths = multiArrayListItemsOutputPath(this_.graph.entryPoints);
  let compileEntryPointPending = bv.transpiler.options.compileEntryPointName.length !== 0;
  const count = Math.trunc(keys2.length / keysLen);
  const count2 = Math.min(chunks.length, count);
  for (let i = 0; i < count2; i++) {
    const keys = keys2.subarray(i * keysLen, i * keysLen + keysLen);
    const chunk = chunks[i];
    // Assign a unique key to each chunk. This key encodes the index directly so
    // we can easily recover it later without needing to look it up in a map. The
    // last 8 numbers of the key are the chunk index.
    const lhs = keys.subarray(0, UNIQUE_KEY_LEN);
    const keysLhs = keys.subarray(UNIQUE_KEY_LEN);
    chunk.uniqueKey = lhs;
    chunk.idKey = keysLhs;
    // The same file that `StandaloneModuleGraph.toBytes` embeds as the entry point.
    if (compileEntryPointPending && this_.chunkOutputKind(chunk) === OutputKind.EntryPoint && this_.chunkSide(chunk) === Side.Server) {
      compileEntryPointPending = false;
      chunk.template.become(
        new PathTemplate(
          letters("./[name]"),
          new Placeholder(
            /* dir */ NOTHING,
            kept(bv.transpiler.options.compileEntryPointName),
            /* ext */ NOTHING,
            /* hash */ null,
            /* target */ NOTHING,
          ),
        ),
      );
      continue;
    }
    const mirrorsSource =
      entryPointIsEntryPoint(chunk.entryPoint) &&
      holdsFor(
        chunk.content,
        content =>
          content.kind === ContentKind.Html ||
          (kinds[int(chunk.entryPoint & 0xffffffffn)] === Kind.UserSpecified &&
            (chunk.flags & FLAGS_HAS_HTML_CHUNK) !== FLAGS_HAS_HTML_CHUNK),
      );
    if (mirrorsSource) {
      // Use fileWithTarget template if there are HTML imports and user hasn't manually set naming
      if (hasServerHtmlImports && bv.transpiler.options.entryNaming.length === 0) {
        chunk.template.become(PathTemplate.from(PATH_TEMPLATE_FILE_WITH_TARGET));
      } else {
        chunk.template.become(PathTemplate.from(PATH_TEMPLATE_FILE));
        const options = this_.optionsForChunk(chunk);
        chunk.template.data = kept(options.entryNaming);
      }
    } else if (hasServerHtmlImports && bv.transpiler.options.chunkNaming.length === 0) {
      chunk.template.become(PathTemplate.from(PATH_TEMPLATE_CHUNK_WITH_TARGET));
    } else {
      chunk.template.become(PathTemplate.from(PATH_TEMPLATE_CHUNK));
      const options = this_.optionsForChunk(chunk);
      chunk.template.data = kept(options.chunkNaming);
    }
    const pathname = PathName.init(outputPaths[entryPointEntryPointId(chunk.entryPoint)]);
    const buffer = pinned(Buf.of(pathname.base));
    chunk.template.placeholder.name = buffer.bytes();
    const buffer2 = pinned(Buf.of(contentExt(chunk.content)));
    chunk.template.placeholder.ext = buffer2.bytes();
    if (chunk.template.needs(PlaceholderField.Target)) {
      // Determine the target from the AST of the entry point source
      const chunkTarget = astTargets2[int(chunk.entryPoint & 0xffffffffn)];
      chunk.template.placeholder.target = kept(targetNamingPlaceholder(chunkTarget));
    }
    if (chunk.template.needs(PlaceholderField.Dir)) {
      // this if check is a specific fix for `bun build hi.ts --external '*'`, without leading `./`
      const dirPath = pathname.dir.length !== 0 ? pathname.dir : letters(".");
      const realPathBuf = pinned(pathBufferPoolGet());
      try {
        let isReal: boolean = true;
        let inMemory: Pinned<GenericPath<Pinned<HeapBackend>>>;
        let dir: Bytes;
        block2: {
          const result = caught((): Pinned<File> => File.openat(fdCwd(), dirPath, PATH | DIRECTORY, 0), ThrownSysErrorError);
          if (!!(result instanceof ThrownSysErrorError)) {
            // An entry point that is only in memory. `/a/b.js` is written to `a/b.js`.
            let genericPath: Pinned<GenericPath<Pinned<HeapBackend>>> | ThrownNameTooLong;
            try {
              genericPath = GenericPath.resolve([letters("/"), dirPath]).checkLen();
            } catch (e) {
              if (!(e instanceof ThrownNameTooLong)) throw e;
              genericPath = e;
            }
            if (!!(genericPath instanceof ThrownNameTooLong)) {
              log.addErrorFmt<Pinned<Source> | null>(
                null,
                LOC_EMPTY,
                `ENAMETOOLONG: Failed to get full path for directory '${asUtf8(dirPath)}'`,
              );
              throw new ThrownBundlerErrorError({ kind: ErrorKind.BuildFailed });
            }
            inMemory = genericPath;
            isReal = false;
            const hasVolume = volume(inMemory.asSlice()).length !== 0;
            dir = inMemory.asSlice().subarray(bitOf(!hasVolume));
            break block2;
          }
          const dirFile = result;
          try {
            const result = caught((): Bytes => dirFile.getPath(realPathBuf.buf), ThrownSysErrorError);
            if (!(result instanceof ThrownSysErrorError)) {
              dir = result;
              break block2;
            }
            const err = result.error;
            log.addErrorFmt<Pinned<Source> | null>(
              null,
              LOC_EMPTY,
              `${asUtf8(err.getName())}: Failed to get full path for directory '${asUtf8(dirPath)}'`,
            );
            throw new ThrownBundlerErrorError({ kind: ErrorKind.BuildFailed });
          } finally {
            dirFile.drop();
          }
        }
        const rootDir = this_.resolver.opts.rootDir;
        const self = pinned(GenericPath.relative(rootDir, dir));
        chunk.template.placeholder.dir = kept(self.asSlice());
        // In an executable `node:fs` finds `D:/a/b.js`, and not `../a/b.js`.
        if (!isReal && climbsOut(chunk.template.placeholder.dir) && !compileModeIsExecutable(this_.options.compileMode))
          chunk.template.resolveDir(rootDir);
      } finally {
        realPathBuf.drop();
      }
    }
    if (!mirrorsSource) chunk.template.placeholder.replaceBackslashes();
  }
  return sortedChunks2.all();
}

export class Handler implements Value {
  constructor(
    public chunks: Lasting<Pinned<Chunk>[]>,
    readonly sourceId: u32,
    readonly entryPointToJsChunkIdx: Lasting<u32[]>,
  ) {}
}

function computeChunksNext(c: Pinned<Handler>, entryPointId: usize): void {
  "use inline";
  // Map the entry point ID to the actual JS chunk index.
  // CSS-only entry points don't have JS chunks (sentinel value).
  const chunkIdx = c.entryPointToJsChunkIdx[entryPointId];
  if (chunkIdx === 0xffffffff) return;
  const entry = pinned(c.chunks[chunkIdx].filesWithPartsInChunk.getOrPutU32(c.sourceId));
  if (!entry.foundExisting) {
    // Initialize byte count to 0
    entry.valuePtr[0] = 0;
  }
}

class ChunkSortContext implements Value {
  constructor(readonly chunks: Pinned<ArrayHashMap<Bytes, Pinned<Chunk>>>) {}

  lessThan(aKey: Bytes, bKey: Bytes): boolean {
    const aChunk = this.chunks.get(aKey, boxU8sHash, boxU8sEqPartialEq);
    if (aChunk === null) return true;
    const bChunk = this.chunks.get(bKey, boxU8sHash, boxU8sEqPartialEq);
    if (bChunk === null) return false;
    const aId = entryPointEntryPointId(aChunk.entryPoint);
    const bId = entryPointEntryPointId(bChunk.entryPoint);
    // Main entry point (id=0) always comes first
    if (aId === 0 && bId !== 0) return true;
    if (bId === 0 && aId !== 0) return false;
    // Otherwise sort alphabetically by key for determinism
    return order(aKey, bKey) === -1;
  }
}

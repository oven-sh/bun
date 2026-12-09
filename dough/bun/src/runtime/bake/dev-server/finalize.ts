"use on demand";
import type { XxHash64 } from "../../../../hash/xxhash.ts";
import { Buf, bytesOf64, concat, twoBytes, zeros } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, kept } from "../../../../rust/bytes.ts";
import { Ref, caught, unreachable, wrappingAdd } from "../../../../rust/core.ts";
import { asUtf8 } from "../../../../rust/highway.ts";
import { saturatingSubU64 } from "../../../../rust/integers.ts";
import { nanoseconds } from "../../../../rust/system.ts";
import { Vec, filled, pinned, vecOf } from "../../../../rust/vec.ts";
import { Wide } from "../../../../rust/wide.ts";
import { int, letters, subarray, u64 } from "dough";
import { INDEX_INVALID, indexInit } from "../../../ast/base.ts";
import type { ImportRecord } from "../../../ast/import-record.ts";
import { LOC_EMPTY, Log, type Source } from "../../../ast/index.ts";
import type { Loader } from "../../../ast/loader.ts";
import {
  multiArrayListItemsReferenceSourceIndex,
  multiArrayListItemsSourceIndex,
  multiArrayListItemsSsrSourceIndex,
} from "../../../ast/server-component-boundary.ts";
import { bytesToHexLower } from "../../../bun-core/fmt.ts";
import { ThrownJsError } from "../../../bun-core/global.ts";
import { Destination, disableBufferingScope, printTintedTo, printTo, resetTerminalAll } from "../../../bun-core/output.ts";
import { indexOf } from "../../../bun-core/string/immutable.ts";
import { genericIndexGet, genericIndexInit } from "../../../bun-core/util.ts";
import {
  type BundleV2,
  type CompileResult,
  CompileResultKind,
  type DevServerOutput,
  Graph,
  Side,
  compileResultCode,
  compileResultSourceMapChunk,
  getCodeOfCompileResult,
  getScriptInjectionOffsetOfCompileResult,
  withCodeOfCompileResult,
} from "../../../bundler/bundle-v2.ts";
import { multiArrayListItemsImportRecords, multiArrayListItemsTarget } from "../../../bundler/bundled-ast.ts";
import {
  type Chunk as BundlerChunkChunk,
  type IntermediateOutput,
  ReferencePathStyle,
  SourceMapShiftTracking,
  contentJavascript,
  entryPointSetEntryPointId,
  intermediateOutputCode,
  intermediateOutputDefault,
} from "../../../bundler/chunk.ts";
import { ThrownBundlerErrorError, errorName as bundlerErrorErrorName } from "../../../bundler/error.ts";
import { multiArrayListItemsLoader, multiArrayListItemsSource } from "../../../bundler/graph.ts";
import { multiArrayListItemsQuotedSourceContents } from "../../../bundler/linker-graph.ts";
import { targetBakeGraph } from "../../../bundler/options.ts";
import { DynamicBitSet } from "../../../collections/bit-set.ts";
import { newXxHash64Streaming, xxHash64StreamingDigest, xxHash64StreamingUpdate } from "../../../hash/xxhash.ts";
import { CSS, type MimeType } from "../../../http-types/mime-type.ts";
import { ErrorKind, errorName as jsPrinterErrorErrorName } from "../../../js-printer/error.ts";
import { PrintResultKind } from "../../../js-printer/index.ts";
import { createUtf8ForJs } from "../../../jsc/bun-string-jsc.ts";
import { jsArrayCreateEmpty } from "../../../jsc/jsarray.ts";
import { jsGlobalObjectTakeException } from "../../../jsc/jsglobal-object.ts";
import { jsValuePutIndex } from "../../../jsc/jsvalue.ts";
import type { VirtualMachine } from "../../../jsc/virtual-machine.ts";
import { flush } from "../../../model/core/output.ts";
import { cloneLatin1, cloneUtf8 } from "../../../model/core/string.ts";
import { toJsValue } from "../../../model/jsc/js-global-object.ts";
import { JSVALUE_NULL, type JSValue } from "../../../model/jsc/js-value.ts";
import {
  bunFrontendDevServerAgentNotifyBundleComplete,
  bunFrontendDevServerAgentOf,
} from "../../../model/runtime/bake/dev-server/inspector-agent.ts";
import { bakeLoadServerHmrPatch, bakeLoadServerHmrPatchWithSourceMap } from "../../../model/runtime/bake/dev-server/server-hmr-ffi.ts";
import type { AnyServer } from "../../../model/runtime/server.ts";
import { virtualMachinePrintErrorLikeObjectToConsole } from "../../../model/runtime/test-runner.ts";
import { GenericPath } from "../../../paths/path.ts";
import type { RefPtr } from "../../../ptr/index.ts";
import { replaceAssetPath } from "./assets.ts";
import {
  TestingBatch,
  releaseTestingBatch,
  routeBundlePtr,
  routeIndexAndRecurseFlagRouteIndex,
  routeIndexAndRecurseFlagShouldRecurseWhenVisiting,
  startNextBundleIfPresent,
} from "./bundle.ts";
import {
  DeferredRequestHandlerKind,
  type DeferredScriptRequest,
  handlerDetachResponseForErrorPage,
  handlerFail,
} from "./deferred-request.ts";
import { traceRouteFailures } from "./ensure-route.ts";
import {
  encodeSerializedFailures,
  indexFailures,
  markAllRouteChildren,
  prepareAndLogResolutionFailures,
  reportHtmlRoutesWithoutHtml,
  sendSerializedFailures,
} from "./failures.ts";
import { numSubscribers, publish, shouldReceiveConsoleLogFromBrowser } from "./hmr-socket.ts";
import {
  type File,
  type InsertFailureKey,
  InsertFailureKeyKind,
  ProcessMode,
  type ReceiveChunkContent,
  ReceiveChunkContentKind,
  ReceiveChunkSourceMap,
  TakeJSBundleOptionsClient,
  TakeJSBundleOptionsServer,
  TraceDependencyGoal,
  receiveClientChunk,
  receiveServerChunk,
} from "./incremental-graph.ts";
import {
  ChunkKind,
  type CurrentBundle,
  DevServer as DevServerDevServer,
  GraphTraceState,
  type TestingBatchEvents,
  TestingBatchEventsKind,
  TraceImportGoal,
  vm,
} from "./index.ts";
import { inspector } from "./inspector-agent.ts";
import { dropCurrentBundle } from "./members.ts";
import { printMemoryLine } from "./memory-cost.ts";
import { sharedGet } from "./packed-map.ts";
import { HmrTopic, MessageId } from "./protocol.ts";
import type { DevServer as RenderDevServer } from "./render.ts";
import { type Data, DataKind, State, dataHtmlMut } from "./route-bundle.ts";
import { fromOpaqueFileId, relativePath } from "./router-glue.ts";
import type { SerializedFailure } from "./serialized-failure.ts";
import { Entry, type Key, PutOrIncrementRefCountKind, keyInit } from "./source-map-store.ts";
import { ON_MESSAGE_TABLE } from "./tables.ts";
import { traceAllRouteImports } from "./trace.ts";
import { ThrownRuntimeErrorError, jsErrorFrom, via_jsErrorFromRuntimeErrorError_ThrownRuntimeErrorError } from "../../error.ts";
import { SavedRequestUnionKind } from "../../server/index.ts";
import type { PendingRequest } from "../../server/pending-request.ts";
import { StaticRoute } from "../../server/static-route.ts";
import { anyFromOwnedSlice, anyInternalBlob } from "../../webcore/blob.ts";
import { Chunk as SourcemapChunkChunk } from "../../../sourcemap/chunk.ts";
import { Opcode } from "../../../websocket/frame.ts";
import { hash } from "../../../wyhash/index.ts";

const CSS_KEPT: MimeType = CSS();

export class HotUpdateContext implements Value {
  constructor(
    /** bundle_v2.Graph.input_files.items(.source) */
    readonly sources: Lasting<Pinned<Source>[]>,
    /** bundle_v2.Graph.ast.items(.import_records) */
    readonly importRecords: Lasting<Pinned<Vec<Pinned<ImportRecord>>>[]>,
    /** bundle_v2.Graph.input_files.items(.loader) */
    readonly loaders: Lasting<Loader[]>,
    /** Which files have a server-component boundary. */
    readonly serverToClientBitset: Inline<Pinned<DynamicBitSet>>,
    /**
     * Used to reduce calls to the IncrementalGraph hash table.
     * First half is for client graph, second half for server.
     */
    readonly resolvedIndexCache: Lasting<CachedFileIndex[]>,
    /** Used to tell if the server should replace or append import records. */
    readonly serverSeenBitSet: Inline<Pinned<DynamicBitSet>>,
    readonly gts: Pinned<GraphTraceState>,
  ) {}
}

/**
 * Sentinel-encoded `Option<FileIndex>` packed into a `u32` (`u32::MAX` == none).
 * Side-erased so the `resolvedIndexCache` backing slice stores it directly;
 * callers re-tag with the correct `FileIndex<SIDE>` on `unwrap`.
 */
type CachedFileIndex = u32;

const CACHED_FILE_INDEX_NONE: CachedFileIndex = 0xffffffff;

export function cachedFileIndexUnwrap(self: CachedFileIndex): u32 | null {
  "use inline";
  if (self === 0xffffffff) return null;
  return genericIndexInit<u32>(self);
}

export function cachedFileIndexFrom(v: u32 | null): CachedFileIndex {
  "use inline";
  if (v !== null) return genericIndexGet<u32>(v);
  return CACHED_FILE_INDEX_NONE;
}

function finalizeBundleCleanup(dev: RenderDevServer, hadSentHmrEvent: boolean): void {
  // Held to the end: a stopped server frees `dev` with its last request.
  let scriptRequests: Pinned<Vec<Pinned<RefPtr<Pinned<DeferredScriptRequest>>>>>;
  const currentBundle = dev.currentBundle;
  let pendingRequest: Pinned<PendingRequest<AnyServer>> | null;
  if (currentBundle !== null) {
    drainCurrentBundleRequests(currentBundle);
    const x = pinned(currentBundle.scriptRequests.taken());
    const old = currentBundle.pendingRequest;
    currentBundle.pendingRequest = null;
    scriptRequests = x;
    pendingRequest = old;
  } else {
    scriptRequests = new Vec<Pinned<RefPtr<Pinned<DeferredScriptRequest>>>>();
    pendingRequest = null;
  }
  try {
    // Drops the bundle, then the arena it borrows.
    const old = dev.currentBundle;
    if (old !== null) dropCurrentBundle(old);
    dev.currentBundle = null as Pinned<CurrentBundle> | null;
    dev.log.clearAndFree();
    // not fatal
    dev.graphs.assets.reindexIfNeeded();
    // Answer these before `startNextBundleIfPresent` below, or they'd wait for that bundle too.
    for (const deferred of scriptRequests.all()) {
      const old = deferred.value.response;
      deferred.value.response = null;
      if (old !== null) {
        const { response, method } = old;
        dev.serveClientScript(deferred.value.routeBundleIndex, deferred.value.generation, response, method);
      }
    }
    // Signal for testing framework where it is in synchronization
    if (dev.testingBatchEvents.kind === TestingBatchEventsKind.EnableAfterBundle) {
      dev.testingBatchEvents = { kind: TestingBatchEventsKind.Enabled, value: TestingBatch.empty() } as TestingBatchEvents;
      publish(dev, HmrTopic.TestingWatchSynchronization, ON_MESSAGE_TABLE, Opcode.Binary);
    } else {
      publish(
        dev,
        HmrTopic.TestingWatchSynchronization,
        twoBytes(MessageId.TestingWatchSynchronization, hadSentHmrEvent ? 4 : 3),
        Opcode.Binary,
      );
    }
    startNextBundleIfPresent(dev);
    // If the call above started another bundle, its cleanup releases the batch.
    if (dev.testingBatchEvents.kind === TestingBatchEventsKind.ReleaseAfterBundle && dev.currentBundle === null) {
      const old = dev.testingBatchEvents;
      dev.testingBatchEvents = { kind: TestingBatchEventsKind.Disabled } as TestingBatchEvents;
      const testingBatchEvents = old as TestingBatchEvents;
      if (testingBatchEvents.kind !== TestingBatchEventsKind.ReleaseAfterBundle) unreachable();
      const batch = testingBatchEvents.value;
      releaseTestingBatch(dev, batch);
      return;
    }
    return;
  } finally {
    if (pendingRequest !== null) pendingRequest.drop();
  }
}

export function drainCurrentBundleRequests(currentBundle: Pinned<CurrentBundle>): void {
  // cannot be an assertion because in the case of OOM, the request list was not drained.
  if (currentBundle.requests.getFirst() !== null) {
  }
  for (let req = currentBundle.requests.popFirst(); req !== null; req = currentBundle.requests.popFirst()) {
    handlerFail(req.slot().value.takeHandler());
  }
}

/**
 * Called at the end of BundleV2 to index bundle contents into the `IncrementalGraph`s
 * This function does not recover DevServer state if it fails (allocation failure)
 */
export function finalizeBundle(dev: RenderDevServer, bv: BundleV2, result: DevServerOutput): void {
  let hadSentHmrEvent: boolean = false;
  let finalized: true | ThrownJsError;
  try {
    const ref = new Ref<boolean>(hadSentHmrEvent);
    try {
      finalizeBundleInner(dev, bv, result, ref);
    } finally {
      hadSentHmrEvent = ref.value;
    }
    finalized = true;
  } catch (e) {
    if (!(e instanceof ThrownJsError)) throw e;
    finalized = e;
  }
  finalizeBundleCleanup(dev, hadSentHmrEvent);
  if (finalized instanceof ThrownJsError) throw finalized;
}

/** Evaluates the server chunk: an object of the functions of its modules. None of them runs. */
function loadServerChunk(dev: RenderDevServer): JSValue | ThrownJsError {
  const graph = dev.graphs.server;
  let sourceMapJson: Pinned<Buf> | null;
  if (graph.currentChunkSourceMaps.length !== 0) {
    const sourceMapEntry = Entry.default2();
    graph.takeSourceMap(sourceMapEntry);
    sourceMapJson = sourceMapEntry.renderJson(ChunkKind.HmrChunk, Side.Server);
  } else {
    sourceMapJson = null;
  }
  const serverBundle = pinned(graph.takeJsBundleServer(new TakeJSBundleOptionsServer(ChunkKind.HmrChunk)));
  if (sourceMapJson !== null) {
    // This memory will be owned by the `DevServerSourceProvider` in C++
    try {
      vm(dev);
      return bakeLoadServerHmrPatchWithSourceMap(cloneUtf8(serverBundle.bytes()), sourceMapJson.room, sourceMapJson.length);
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      return e;
    }
  } else {
    try {
      vm(dev);
      return bakeLoadServerHmrPatch(cloneLatin1(serverBundle.bytes()));
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      return e;
    }
  }
}

/**
 * Takes the modules that JavaScriptCore refuses out of the server chunk, and marks their files stale. Returns whether
 * any module is left.
 */
function leaveOutRefusedModules(dev: RenderDevServer): boolean {
  vm(dev);
  const codes = pinned(dev.graphs.server.currentChunkCode.taken());
  const sourceMaps = pinned(dev.graphs.server.currentChunkSourceMaps.taken());
  dev.graphs.server.currentChunkLen = 0;
  let anyRefused: boolean = false;
  const all = codes.all();
  const currentChunkSourceMapDatas = sourceMaps.all();
  const count = Math.min(all.length, currentChunkSourceMapDatas.length);
  for (let i = 0; i < count; i++) {
    const code = all[i];
    const sourceMap = currentChunkSourceMapDatas[i];
    const alone = pinned(concat(letters("({"), code, letters("})")));
    const result = caught(() => bakeLoadServerHmrPatch(cloneUtf8(alone.bytes())), ThrownJsError);
    if (!(result instanceof ThrownJsError)) {
      const graph = dev.graphs.server;
      graph.currentChunkLen += code.length;
      graph.currentChunkCode.push(code);
      graph.currentChunkSourceMaps.push(sourceMap);
    } else {
      const err = result.error;
      const exception = jsGlobalObjectTakeException(err);
      // The error of the chunk was the first one's.
      const old = anyRefused;
      anyRefused = true;
      if (old) virtualMachinePrintErrorLikeObjectToConsole(vm(dev), exception);
      const index = genericIndexGet<u32>(sourceMap.fileIndex);
      dev.graphs.server.staleFiles.set(index);
    }
  }
  return dev.graphs.server.currentChunkCode.length !== 0;
}

/** Drops `result` before `finalizeBundleCleanup` frees what it borrows. */
function finalizeBundleInner(dev: RenderDevServer, bv: BundleV2, result: DevServerOutput, hadSentHmrEvent: Ref<boolean>): void {
  // Note: holding `&mut CurrentBundle` for the rest of the fn locks `*dev`
  // mutably. Erase to a raw pointer and reborrow at each use site via the
  // `currentBundle!()` macro.
  const currentBundlePtr: Pinned<CurrentBundle> | null = dev.currentBundle!;
  // `[js] | [css; n_css] | [html; ..]`
  const chunks = result.chunks;
  const nCss = result.cssFileList.count();
  const inputFileSources = multiArrayListItemsSource(bv.graph.inputFiles);
  const inputFileLoaders = multiArrayListItemsLoader(bv.graph.inputFiles);
  const importRecords = multiArrayListItemsImportRecords(bv.graph.ast);
  const targets = multiArrayListItemsTarget(bv.graph.ast);
  const scbs = bv.graph.serverComponentBoundaries;
  const scbBitset = pinned(DynamicBitSet.initEmpty(inputFileSources.length));
  const all = multiArrayListItemsSourceIndex(scbs.list);
  const ssrSourceIndex = multiArrayListItemsSsrSourceIndex(scbs.list);
  const count = Math.min(all.length, ssrSourceIndex.length);
  const referenceSourceIndex = multiArrayListItemsReferenceSourceIndex(scbs.list);
  const count2 = Math.min(count, referenceSourceIndex.length);
  for (let i = 0; i < count2; i++) {
    const sourceIndex = all[i];
    const ssrIndex = ssrSourceIndex[i];
    const refIndex = referenceSourceIndex[i];
    scbBitset.set(sourceIndex);
    scbBitset.set(refIndex);
    if (ssrIndex < scbBitset.bitLength) scbBitset.set(ssrIndex);
  }
  const resolvedIndexCache = pinned(vecOf(filled<u32>(inputFileSources.length * 2, CACHED_FILE_INDEX_NONE)));
  // Note: ctx fields `serverSeenBitSet`/`gts` are seeded with
  // placeholders and assigned AFTER Pass 1 (receiving a chunk grows `bundledFiles`, so the trace bitsets
  // must be sized post-Pass-1). Seed with empty placeholders; real init below.
  const gtsStorage = pinned(new GraphTraceState(DynamicBitSet.default(), DynamicBitSet.default(), new Vec<Pinned<SerializedFailure>>()));
  // assigned below
  const ctx = pinned(
    new HotUpdateContext(
      inputFileSources,
      importRecords,
      inputFileLoaders,
      /* serverToClientBitset */ scbBitset.moved(),
      resolvedIndexCache.all(),
      /* serverSeenBitSet */ DynamicBitSet.default(),
      gtsStorage,
    ),
  );
  const quotedSourceContents = multiArrayListItemsQuotedSourceContents(result.linkerGraph.files);
  // Pass 1, update the graph's nodes, resolving every bundler source
  // index into its `IncrementalGraph(...).FileIndex`
  const jsChunk = chunks.room[0];
  const partsInChunkInOrder = contentJavascript(jsChunk.content).partsInChunkInOrder;
  const compileResultsForChunk = jsChunk.compileResultsForChunk;
  const count3 = Math.min(partsInChunkInOrder.length, compileResultsForChunk.length);
  for (let i = 0; i < count3; i++) {
    const partRange = partsInChunkInOrder[i];
    const compileResult = compileResultsForChunk[i];
    const index = partRange.sourceIndex;
    // Report a part that failed to print as its file's failure, like a parse error.
    if (compileResult.kind === CompileResultKind.Javascript && compileResult.result.kind === PrintResultKind.Err) {
      const err = compileResult.result.value;
      const source = ctx.sources[index];
      const log = Log.init();
      if (err.kind === ErrorKind.StackOverflow) {
        log.addError(source, LOC_EMPTY, "Maximum call stack size exceeded while generating code for this file");
      } else {
        log.addErrorFmt<Pinned<Source> | null>(
          source,
          LOC_EMPTY,
          `Failed to generate code for this file (${jsPrinterErrorErrorName(err)})`,
        );
      }
      const graph = targetBakeGraph(targets[index]);
      const key: InsertFailureKey = {
        kind: InsertFailureKeyKind.AbsPath,
        first: source.path.keyForIncrementalGraph(),
        second: graph,
      };
      if (graph === Graph.Client) dev.graphs.insertFailure(key, log);
      else dev.graphs.insertFailureSideServer(key, log);
      continue;
    }
    const c = compileResultSourceMapChunk(compileResult);
    let sourceMap: Pinned<SourcemapChunkChunk>;
    if (c !== null) {
      sourceMap = c.clone();
    } else {
      // The source map is `null` if empty
      sourceMap = SourcemapChunkChunk.initEmpty();
    }
    const quotedContents = quotedSourceContents[partRange.sourceIndex];
    // Copied out of the per-bundle AST heap: stack traces are remapped after the bundle ends.
    const buffer = pinned(Buf.of(compileResultCode(compileResult)));
    let escapedSource: Bytes | null;
    if (quotedContents !== null) {
      const buffer = pinned(Buf.of(quotedContents.bytes()));
      escapedSource = buffer.bytes();
    } else {
      escapedSource = null;
    }
    const content: ReceiveChunkContent = {
      kind: ReceiveChunkContentKind.Js,
      code: buffer.bytes(),
      sourceMap: new ReceiveChunkSourceMap(sourceMap.moved(), escapedSource),
    };
    const graph = targetBakeGraph(targets[partRange.sourceIndex]);
    if (graph === Graph.Client) {
      via_jsErrorFromRuntimeErrorError_ThrownRuntimeErrorError(() => receiveClientChunk(dev, ctx, index, content));
    } else {
      via_jsErrorFromRuntimeErrorError_ThrownRuntimeErrorError(() =>
        receiveServerChunk(dev, ctx, index, content, (graph as Graph) === Graph.Ssr),
      );
    }
  }
  const values = result.cssFileList.getValues<boolean, Vec<boolean>, boolean>();
  const valuesCount = values.length;
  for (let i = 0; i < valuesCount; i++) {
    const chunkIndex = 1 + i;
    const metadata = values[i];
    const old = chunks.room[chunkIndex].intermediateOutput;
    chunks.room[chunkIndex].intermediateOutput = intermediateOutputDefault();
    let output = old;
    const chunk = chunks.room[chunkIndex];
    const index = indexInit<u32>(int(chunk.entryPoint & 0xffffffffn));
    // Report a chunk that failed to print as its entry point's failure. The next
    // good build's `receiveClientChunk` clears it.
    const entrySource = ctx.sources[index];
    const log = Log.init();
    for (const compileResult of chunk.compileResultsForChunk) {
      const compileResult2 = compileResult as CompileResult;
      if (!(compileResult2.kind === CompileResultKind.Css && compileResult2.result instanceof ThrownBundlerErrorError)) continue;
      const err = compileResult2.result.error;
      const sourceIndex = compileResult2.sourceIndex;
      const errSource = sourceIndex !== INDEX_INVALID ? ctx.sources[sourceIndex] : entrySource;
      log.addErrorFmt<Pinned<Source> | null>(errSource, LOC_EMPTY, `Failed to generate CSS for this file (${bundlerErrorErrorName(err)})`);
    }
    if (log.errors > 0) {
      const entryKey = entrySource.path.keyForIncrementalGraph();
      dev.graphs.insertFailure({ kind: InsertFailureKeyKind.AbsPath, first: entryKey, second: Graph.Client }, log);
      // Pass 2 needs the index to diff the `@import` edges. Editing an imported
      // file follows those edges to rebundle this chunk.
      const fileIndex = dev.graphs.client.getFileIndex(entryKey)!;
      const start = 0;
      ctx.resolvedIndexCache[start + index] = cachedFileIndexFrom(fileIndex);
      dev.graphs.client.restoreFailedCssRoot(fileIndex, hash(entryKey));
      // This lets a server route's trace reach the failed client file.
      if (metadata) {
        via_jsErrorFromRuntimeErrorError_ThrownRuntimeErrorError(() => dev.graphs.server.insertCssFileOnServer(ctx, index, entryKey));
      }
      continue;
    }
    const ref = new Ref<IntermediateOutput>(output);
    const refCode = pinned(
      intermediateOutputCode(
        ref,
        null,
        bv,
        result.linkerGraph,
        letters("THIS_SHOULD_NEVER_BE_EMITTED_IN_DEV_MODE"),
        chunk,
        chunks.all(),
        null,
        ReferencePathStyle.ImporterRelative,
        SourceMapShiftTracking.Disabled,
      ),
    );
    output = ref.value;
    // Create an entry for this file.
    const key = ctx.sources[index].path.keyForIncrementalGraph();
    // TODO: use a hash mix with the first half being a path hash and the second half content hash
    const h = hash(key);
    // Track css files that look like tailwind files.
    // Note: hoisted before `replaceAssetPath` because that consumes
    // `code.buffer`.
    let looksLikeTailwind = dev.hasTailwindPluginHack !== null;
    if (looksLikeTailwind) {
      const first1024 = refCode.buffer.subarray(0, Math.min(refCode.buffer.length, 0x400));
      looksLikeTailwind = indexOf(first1024, letters("tailwind")) !== null;
    }
    replaceAssetPath(dev, key, anyFromOwnedSlice(Buf.of(refCode.buffer)), CSS_KEPT, h);
    const map = dev.hasTailwindPluginHack;
    if (map !== null) {
      if (looksLikeTailwind) {
        // Note: `getOrPut` consumes the key by value; on miss the key
        // already lives in the map so the explicit `*key_ptr =` is redundant.
        pinned(map.getOrPutTrue(kept(key)));
      } else {
        map.swapRemoveBytes(kept(key));
      }
    }
    via_jsErrorFromRuntimeErrorError_ThrownRuntimeErrorError(() =>
      receiveClientChunk(dev, ctx, index, { kind: ReceiveChunkContentKind.Css, value: h }),
    );
    // If imported on server, there needs to be a server-side file entry
    // so that edges can be attached.
    if (metadata) via_jsErrorFromRuntimeErrorError_ThrownRuntimeErrorError(() => dev.graphs.server.insertCssFileOnServer(ctx, index, key));
  }
  const at = 1 + nCss;
  const jsAndCssChunks = subarray(chunks.room, 0, at);
  const htmlChunks = subarray(chunks.room, at, chunks.length);
  const jsAndCssChunksJsChunk = jsAndCssChunks[0];
  const cssChunks = subarray(jsAndCssChunks, 1);
  for (const chunk of htmlChunks) {
    const index = indexInit<u32>(int(chunk.entryPoint & 0xffffffffn));
    if (chunk.compileResultsForChunk[0].kind !== CompileResultKind.Html) unreachable();
    const compileResultOffset = getScriptInjectionOffsetOfCompileResult(chunk.compileResultsForChunk[0]);
    const generatedJs = via_jsErrorFromRuntimeErrorError_ThrownRuntimeErrorError(() =>
      dev.generateJavascriptCodeForHtmlFile(index, importRecords, inputFileSources, multiArrayListItemsLoader(bv.graph.inputFiles)),
    );
    via_jsErrorFromRuntimeErrorError_ThrownRuntimeErrorError(() =>
      receiveClientChunk(dev, ctx, index, { kind: ReceiveChunkContentKind.Js, code: generatedJs, sourceMap: null }),
    );
    const start = 0;
    const clientIndex = cachedFileIndexUnwrap(ctx.resolvedIndexCache[start + index])!;
    // Not the file of a route: a plugin resolved a route's file to it, or loaded it as html.
    const routeBundleIndex = dev.graphs.client.htmlRouteBundleIndex(clientIndex);
    if (routeBundleIndex === null) continue;
    const at = genericIndexGet<u32>(routeBundleIndex);
    const routeBundle = dev.routeBundles.room[at];
    // Note: split borrow — `invalidateClientBundle` needs `&mut RouteBundle`
    // so the `cachedResponse` take is done before the long-lived `html` borrow.
    let kept2: Pinned<RefPtr<Pinned<StaticRoute>>> | null | null = null;
    let holds: boolean;
    try {
      const ref = new Ref<Data>(routeBundle.data);
      const mut = dataHtmlMut(ref);
      routeBundle.data = ref.value;
      const old = mut.cachedResponse;
      mut.cachedResponse = null;
      kept2 = old;
      holds = old !== null;
    } finally {
      if (kept2 !== null) {
        if (kept2 !== null) kept2.drop(StaticRoute);
      }
    }
    if (holds) routeBundle.invalidateClientBundle(dev.sourceMaps);
    const data = routeBundle.data as Data;
    if (data.kind !== DataKind.Html) unreachable();
    const html = data.value;
    // Drops the previous text and transfers ownership of the chunk's
    // compile-result code, leaving an empty
    // boxed slice behind in the chunk — nothing reads it after this.
    const old = getCodeOfCompileResult(chunk.compileResultsForChunk[0]);
    chunk.compileResultsForChunk[0] = withCodeOfCompileResult(chunk.compileResultsForChunk[0], NOTHING);
    html.bundledHtmlText = old;
    html.scriptInjectionOffset = genericIndexInit<u32>(compileResultOffset);
    const ref = new Ref<u64>(chunk.entryPoint);
    ref.value = entryPointSetEntryPointId(ref.value, genericIndexGet(routeBundleIndex));
    chunk.entryPoint = ref.value;
  }
  // Sized AFTER
  // Pass 1 so server/client bitsets cover files just inserted.
  const graphTraceState = via_jsErrorFromRuntimeErrorError_ThrownRuntimeErrorError(() =>
    dev.graphs.initGraphTraceState(nCss > 0 ? inputFileSources.length : 0),
  );
  ctx.gts.become(graphTraceState);
  ctx.serverSeenBitSet.become(DynamicBitSet.initEmpty(dev.graphs.server.bundledFiles.inner.len()));
  dev.graphs.incrementalResult.hadAdjustedEdges = false;
  via_jsErrorFromRuntimeErrorError_ThrownRuntimeErrorError(() => prepareAndLogResolutionFailures(dev));
  via_jsErrorFromRuntimeErrorError_ThrownRuntimeErrorError(() => reportHtmlRoutesWithoutHtml(dev));
  // Pass 2, update the graph's edges by performing import diffing on each
  // changed file, removing dependencies. This pass also flags what routes
  // have been modified.
  const partsInChunkInOrder2 = contentJavascript(jsAndCssChunksJsChunk.content).partsInChunkInOrder;
  const compileResultsForChunk2 = jsAndCssChunksJsChunk.compileResultsForChunk;
  const count4 = Math.min(partsInChunkInOrder2.length, compileResultsForChunk2.length);
  for (let i = 0; i < count4; i++) {
    const partRange = partsInChunkInOrder2[i];
    const compileResult = compileResultsForChunk2[i];
    // Pass 1 didn't resolve a file index for a part that failed to print.
    if (compileResult.kind === CompileResultKind.Javascript && compileResult.result.kind === PrintResultKind.Err) continue;
    const graph = targetBakeGraph(targets[partRange.sourceIndex]);
    if (graph === Graph.Server || graph === Graph.Ssr) {
      via_jsErrorFromRuntimeErrorError_ThrownRuntimeErrorError(() =>
        dev.graphs.processChunkDependenciesSideServer(ctx, ProcessMode.Normal, partRange.sourceIndex),
      );
    } else {
      via_jsErrorFromRuntimeErrorError_ThrownRuntimeErrorError(() =>
        dev.graphs.processChunkDependencies(ctx, ProcessMode.Normal, partRange.sourceIndex),
      );
    }
  }
  for (const chunk of htmlChunks) {
    const index = indexInit<u32>(int(chunk.entryPoint & 0xffffffffn));
    via_jsErrorFromRuntimeErrorError_ThrownRuntimeErrorError(() => dev.graphs.processChunkDependencies(ctx, ProcessMode.Normal, index));
  }
  for (const chunk of cssChunks) {
    const entryIndex = indexInit<u32>(int(chunk.entryPoint & 0xffffffffn));
    via_jsErrorFromRuntimeErrorError_ThrownRuntimeErrorError(() => dev.graphs.processChunkDependencies(ctx, ProcessMode.Css, entryIndex));
  }
  // Index all failed files now that the incremental graph has been updated.
  if (dev.graphs.incrementalResult.failuresRemoved.length !== 0 || dev.graphs.incrementalResult.failuresAdded.length !== 0)
    hadSentHmrEvent.value = true;
  via_jsErrorFromRuntimeErrorError_ThrownRuntimeErrorError(() => indexFailures(dev));
  dev.graphs.client.ensureStaleBitCapacity(false);
  dev.graphs.server.ensureStaleBitCapacity(false);
  dev.generation = wrappingAdd(dev.generation, 1);
  // Load all new chunks into the server runtime.
  if (!dev.frontendOnly && dev.graphs.server.currentChunkLen > 0) {
    // TODO:
    block: {
      vm(dev);
      const via$jsErrorFromRuntimeErrorError$ThrownRuntimeErrorError2: JSValue | ThrownJsError =
        via_jsErrorFromRuntimeErrorError_ThrownRuntimeErrorError(() => loadServerChunk(dev));
      let serverModules: JSValue;
      if (!(via$jsErrorFromRuntimeErrorError$ThrownRuntimeErrorError2 instanceof ThrownJsError)) {
        const modules = via$jsErrorFromRuntimeErrorError$ThrownRuntimeErrorError2;
        serverModules = modules;
      } else {
        const err = via$jsErrorFromRuntimeErrorError$ThrownRuntimeErrorError2.error;
        // JavaScriptCore can refuse text that Bun's parser takes, such as `/(/`. The error is printed,
        // the module stays as it was, and the others of the chunk are loaded without it.
        virtualMachinePrintErrorLikeObjectToConsole(vm(dev), jsGlobalObjectTakeException(err));
        if (!leaveOutRefusedModules(dev)) break block;
        const via$jsErrorFromRuntimeErrorError$ThrownRuntimeErrorError3: JSValue | ThrownJsError =
          via_jsErrorFromRuntimeErrorError_ThrownRuntimeErrorError(() => loadServerChunk(dev));
        if (!(via$jsErrorFromRuntimeErrorError$ThrownRuntimeErrorError3 instanceof ThrownJsError)) {
          const modules = via$jsErrorFromRuntimeErrorError$ThrownRuntimeErrorError3;
          serverModules = modules;
        } else {
          const err = via$jsErrorFromRuntimeErrorError$ThrownRuntimeErrorError3.error;
          virtualMachinePrintErrorLikeObjectToConsole(vm(dev), jsGlobalObjectTakeException(err));
          break block;
        }
      }
      let result: JSValue | ThrownJsError;
      try {
        result = dev.serverRegisterUpdateCallback
          .get()!
          .withCall(toJsValue(), [
            serverModules,
            makeArrayForServerComponentsPatch(dev, dev.graphs.incrementalResult.clientComponentsAdded.all()),
            makeArrayForServerComponentsPatch(dev, dev.graphs.incrementalResult.clientComponentsRemoved.all()),
          ]);
      } catch (e) {
        if (!(e instanceof ThrownJsError)) throw e;
        result = e;
      }
      if (result instanceof ThrownJsError) {
        const err = result.error;
        virtualMachinePrintErrorLikeObjectToConsole(vm(dev), jsGlobalObjectTakeException(err));
        break block;
      }
    }
  }
  const routeBits = pinned(DynamicBitSet.initEmpty(dev.routeBundles.length));
  const routeBitsClient = pinned(DynamicBitSet.initEmpty(dev.routeBundles.length));
  let hasRouteBitsSet: boolean = false;
  const hotUpdatePayload = pinned(new Buf(0x10000));
  hotUpdatePayload.push(MessageId.HotUpdate);
  // It was discovered that if a tree falls with nobody around it, it does not
  // make any sound. Let's avoid writing into `w` if no sockets are open.
  const hotUpdateSubscribers = numSubscribers(dev, HmrTopic.HotUpdate);
  const willHearHotUpdate = hotUpdateSubscribers > 0;
  // This list of routes affected excludes client code.
  if (
    willHearHotUpdate &&
    currentBundlePtr.hadReloadEvent &&
    dev.graphs.incrementalResult.frameworkRoutesAffected.length + dev.graphs.incrementalResult.htmlRoutesHardAffected.length > 0 &&
    dev.graphs.bundlingFailures.isEmpty()
  ) {
    hasRouteBitsSet = true;
    for (const request of dev.graphs.incrementalResult.frameworkRoutesAffected.all()) {
      const route = dev.router.routePtr(routeIndexAndRecurseFlagRouteIndex(request));
      const id = route.bundle;
      if (id !== null) routeBits.set(genericIndexGet<u32>(id));
      if (routeIndexAndRecurseFlagShouldRecurseWhenVisiting(request))
        markAllRouteChildren(dev.router, [routeBits], routeIndexAndRecurseFlagRouteIndex(request));
    }
    for (const routeBundleIndex of dev.graphs.incrementalResult.htmlRoutesHardAffected.all()) {
      routeBits.set(genericIndexGet<u32>(routeBundleIndex));
      routeBitsClient.set(genericIndexGet<u32>(routeBundleIndex));
    }
    // List 1
    const it = pinned(routeBits.iterator());
    for (let bundledRouteIndex: usize | null = it.next(); bundledRouteIndex !== null; bundledRouteIndex = it.next()) {
      const bundle = dev.routeBundles.room[bundledRouteIndex];
      if (bundle.activeViewers === 0) continue;
      hotUpdatePayload.add32(bundledRouteIndex >>> 0);
    }
  }
  hotUpdatePayload.add32(-1 >>> 0);
  // When client component roots get updated, the `clientComponentsAffected`
  // list contains the server side versions of these roots.
  if (dev.graphs.incrementalResult.clientComponentsAffected.length !== 0) {
    hasRouteBitsSet = true;
    dev.graphs.incrementalResult.frameworkRoutesAffected.length = 0;
    dev.graphs.incrementalResult.htmlRoutesHardAffected.length = 0;
    dev.graphs.incrementalResult.htmlRoutesSoftAffected.length = 0;
    ctx.gts.clear();
    // `traceDependencies` appends to this list.
    for (const index of dev.graphs.incrementalResult.clientComponentsAffected.taken().all()) {
      via_jsErrorFromRuntimeErrorError_ThrownRuntimeErrorError(() =>
        dev.graphs.traceDependenciesSideServer(index, ctx.gts, TraceDependencyGoal.NoStop, index),
      );
    }
    for (const request of dev.graphs.incrementalResult.frameworkRoutesAffected.all()) {
      const route = dev.router.routePtr(routeIndexAndRecurseFlagRouteIndex(request));
      const id = route.bundle;
      if (id !== null) {
        routeBits.set(genericIndexGet<u32>(id));
        routeBitsClient.set(genericIndexGet<u32>(id));
      }
      if (routeIndexAndRecurseFlagShouldRecurseWhenVisiting(request))
        markAllRouteChildren(dev.router, [routeBits, routeBitsClient], routeIndexAndRecurseFlagRouteIndex(request));
    }
    // Free old bundles
    const it = pinned(routeBitsClient.iterator());
    for (let bundledRouteIndex: usize | null = it.next(); bundledRouteIndex !== null; bundledRouteIndex = it.next()) {
      dev.routeBundles.room[bundledRouteIndex].invalidateClientBundle(dev.sourceMaps);
    }
  } else if (dev.graphs.incrementalResult.htmlRoutesHardAffected.length !== 0) {
    // Free old bundles
    const it = pinned(routeBitsClient.iterator());
    for (let bundledRouteIndex: usize | null = it.next(); bundledRouteIndex !== null; bundledRouteIndex = it.next()) {
      dev.routeBundles.room[bundledRouteIndex].invalidateClientBundle(dev.sourceMaps);
    }
  }
  // The browser bundle of a route of a `clientPages` router holds its page and layouts, so an
  // edit to them makes the cached bundle stale: the next page load must not hydrate with it.
  const stale = pinned(DynamicBitSet.initEmpty(dev.routeBundles.length));
  for (const request of dev.graphs.incrementalResult.frameworkRoutesAffected.all()) {
    const route = dev.router.routePtr(routeIndexAndRecurseFlagRouteIndex(request));
    if (!dev.router.typePtrConst(route.type).clientPages) continue;
    const id = route.bundle;
    if (id !== null) stale.set(genericIndexGet<u32>(id));
    if (routeIndexAndRecurseFlagShouldRecurseWhenVisiting(request))
      markAllRouteChildren(dev.router, [stale], routeIndexAndRecurseFlagRouteIndex(request));
  }
  const it = pinned(stale.iterator());
  for (let i: usize | null = it.next(); i !== null; i = it.next()) dev.routeBundles.room[i].invalidateClientBundle(dev.sourceMaps);
  // Softly affected HTML routes only need the bundle invalidated.
  if (dev.graphs.incrementalResult.htmlRoutesSoftAffected.length !== 0) {
    for (const index of dev.graphs.incrementalResult.htmlRoutesSoftAffected.all()) {
      dev.routeBundles.room[genericIndexGet<u32>(index)].invalidateClientBundle(dev.sourceMaps);
      routeBits.set(genericIndexGet<u32>(index));
    }
    hasRouteBitsSet = true;
  }
  // `routeBits` will have all of the routes that were modified.
  if (hasRouteBitsSet && (willHearHotUpdate || dev.graphs.incrementalResult.hadAdjustedEdges)) {
    const hadAdjustedEdges = dev.graphs.incrementalResult.hadAdjustedEdges;
    const it = pinned(routeBits.iterator());
    // List 2
    for (let i: usize | null = it.next(); i !== null; i = it.next()) {
      const routeBundle = dev.routeBundles.room[i];
      // If no edges were changed, then it is impossible to
      // change the list of CSS files.
      if (hadAdjustedEdges) {
        const data = routeBundle.data;
        if (data.kind === DataKind.Framework) {
          data.value.cachedCssFileArray.clearWithoutDeallocation();
        } else {
          const html = data.value;
          const old = html.cachedResponse;
          if (old !== null) old.drop(StaticRoute);
          html.cachedResponse = null;
        }
      }
      if (routeBundle.activeViewers === 0 || !willHearHotUpdate) continue;
      hotUpdatePayload.add32(i >>> 0);
      if (hadAdjustedEdges) {
        ctx.gts.clear();
        dev.graphs.client.currentCssFiles.length = 0;
        const data = routeBundle.data;
        if (data.kind === DataKind.Framework) {
          const routeIndex = data.value.routeIndex;
          via_jsErrorFromRuntimeErrorError_ThrownRuntimeErrorError(() =>
            traceAllRouteImports(dev, routeIndex, ctx.gts, TraceImportGoal.FindCss),
          );
        } else {
          const html = data.value;
          via_jsErrorFromRuntimeErrorError_ThrownRuntimeErrorError(() =>
            dev.graphs.traceImports(html.bundledFile, ctx.gts, TraceImportGoal.FindCss),
          );
        }
        const cssIds = dev.graphs.client.currentCssFiles;
        hotUpdatePayload.add32(cssIds.length >>> 0);
        for (const cssId of cssIds.all()) {
          const hex = zeros(16);
          const n = bytesToHexLower(bytesOf64(cssId), hex);
          hotUpdatePayload.add(hex.subarray(0, n));
        }
      } else {
        hotUpdatePayload.add32(-1 >>> 0);
      }
    }
  }
  hotUpdatePayload.add32(-1 >>> 0);
  // If a chunk failed to print, the page keeps its last good stylesheet.
  const cssChunkPrinted = (chunk: Pinned<BundlerChunkChunk>): boolean => {
    return !chunk.compileResultsForChunk.some(x => {
      return x.kind === CompileResultKind.Css && x.result instanceof ThrownBundlerErrorError;
    });
  };
  let count5 = 0;
  for (const cssChunk of cssChunks) {
    if (!cssChunkPrinted(cssChunk)) continue;
    count5++;
  }
  if (willHearHotUpdate) {
    if (dev.graphs.client.currentChunkLen > 0 || count5 > 0) {
      // Send CSS mutations
      dev.graphs.assets.reindexIfNeeded();
      hotUpdatePayload.add32(count5);
      const sources = multiArrayListItemsSource(bv.graph.inputFiles);
      for (const chunk of cssChunks) {
        if (!cssChunkPrinted(chunk)) continue;
        const key = sources[int(chunk.entryPoint & 0xffffffffn)].path.keyForIncrementalGraph();
        const contentHash = hash(key);
        const hex = zeros(16);
        const n = bytesToHexLower(bytesOf64(contentHash), hex);
        hotUpdatePayload.add(hex.subarray(0, n));
        const route = dev.graphs.assets.get(contentHash);
        const cssData = route !== null ? anyInternalBlob(route.value.blob).bytes.bytes() : NOTHING;
        hotUpdatePayload.add32(cssData.length);
        hotUpdatePayload.add(cssData);
      }
      // Send the JS chunk
      if (dev.graphs.client.currentChunkLen > 0) {
        // Matches the bundler's `ContentHasher` hash (XxHash64).
        let sourceMapHash = newXxHash64Streaming(19218n);
        const keys = dev.graphs.client.bundledFiles.inner.getKeys();
        const values = dev.graphs.client.bundledFiles.inner.getValues<Pinned<File>, Vec<Pinned<File>>, Pinned<File>>();
        for (const part of dev.graphs.client.currentChunkParts.all()) {
          const ref = new Ref<XxHash64>(sourceMapHash);
          xxHash64StreamingUpdate(ref, keys[genericIndexGet<u32>(part)]);
          sourceMapHash = ref.value;
          const map = sharedGet(values[genericIndexGet<u32>(part)].sourceMap);
          if (map !== null) {
            const ref = new Ref<XxHash64>(sourceMapHash);
            xxHash64StreamingUpdate(ref, map.vlq_);
            sourceMapHash = ref.value;
          }
        }
        let scriptId: Key;
        // Set the bottom bit.
        scriptId = keyInit(xxHash64StreamingDigest(sourceMapHash) | 1n);
        let sockets: u32 = 0;
        const iterator = pinned(dev.activeWebsocketConnections.keys());
        for (let socketPtr = iterator.next_2(); socketPtr !== undefined; socketPtr = iterator.next_2()) {
          if (socketPtr!.isSubscribed(HmrTopic.HotUpdate)) {
            const entry = socketPtr!.referencedSourceMaps.getOrPutTrue(scriptId);
            if (!entry.foundExisting) sockets = (sockets + 1) >>> 0;
          }
        }
        const putOrIncrementRefCount = dev.sourceMaps.putOrIncrementRefCount(scriptId, sockets);
        let entry: Pinned<Entry>;
        if (putOrIncrementRefCount.kind === PutOrIncrementRefCountKind.Uninitialized) {
          const putOrIncrementRefCountEntry = putOrIncrementRefCount.value;
          via_jsErrorFromRuntimeErrorError_ThrownRuntimeErrorError(() => dev.graphs.client.takeSourceMap(putOrIncrementRefCountEntry));
          entry = putOrIncrementRefCountEntry;
        } else {
          entry = putOrIncrementRefCount.value;
        }
        hotUpdatePayload.add32(entry.overlappingMemoryCost);
        // Build and send the source chunk
        try {
          const consoleLog = shouldReceiveConsoleLogFromBrowser(dev);
          dev.graphs.client.takeJsBundleToList(
            hotUpdatePayload,
            new TakeJSBundleOptionsClient(
              ChunkKind.HmrChunk,
              scriptId,
              /* root */ NOTHING,
              /* configurationHashKey */ zeros(16),
              /* initialResponseEntryPoint */ NOTHING,
              /* reactRefreshEntryPoint */ NOTHING,
              consoleLog,
              /* routePageFiles */ null,
            ),
          );
        } catch (e) {
          if (!(e instanceof ThrownRuntimeErrorError)) throw e;
          throw new ThrownJsError(jsErrorFrom(e.error));
        }
      }
    } else {
      // The writer used for the hot_update payload
      hotUpdatePayload.add32(0);
    }
    publish(dev, HmrTopic.HotUpdate, hotUpdatePayload.bytes(), Opcode.Binary);
    hadSentHmrEvent.value = true;
  }
  if (dev.graphs.incrementalResult.failuresAdded.length !== 0) {
    dev.bundlesSinceLastError = 0;
    // Borrowed from the VM, where the agent lives, so that `dev` stays free below.
    let inspectorAgent = bunFrontendDevServerAgentOf(dev.vm.get<VirtualMachine>());
    for (;;) {
      const req = currentBundlePtr.requests.popFirst();
      if (req === null) break;
      const rb = routeBundlePtr(dev, req.slot().value.routeBundleIndex);
      rb.serverState = State.PossibleBundlingFailures;
      const handler = req.slot().value.takeHandler();
      const resp = handlerDetachResponseForErrorPage(handler);
      if (resp === null) continue;
      try {
        const failures = dev.graphs.bundlingFailures.getValues<
          Pinned<SerializedFailure>,
          Vec<Pinned<SerializedFailure>>,
          Pinned<SerializedFailure>
        >();
        const old = inspectorAgent;
        inspectorAgent = null;
        sendSerializedFailures(dev, resp, failures, old);
      } catch (e) {
        if (!(e instanceof ThrownRuntimeErrorError)) throw e;
        throw new ThrownJsError(jsErrorFrom(e.error));
      }
    }
    if (inspectorAgent !== null) {
      const buf = pinned(new Buf());
      encodeSerializedFailures(
        dev,
        dev.graphs.bundlingFailures.getValues<Pinned<SerializedFailure>, Vec<Pinned<SerializedFailure>>, Pinned<SerializedFailure>>(),
        buf,
        inspectorAgent,
      );
    }
    return;
  }
  if (dev.graphs.bundlingFailures.isEmpty()) {
    if (currentBundlePtr.hadReloadEvent) {
      const clearTerminal = !DevServerDevServer.isVisible() && !vm(dev).envLoader().hasSetNoClearTerminalOnReload(false);
      if (clearTerminal) {
        using unbuffered = disableBufferingScope();
        resetTerminalAll();
      }
      printMemoryLine(dev);
      dev.bundlesSinceLastError++;
      if (dev.bundlesSinceLastError > 1) {
        const p = dev.bundlesSinceLastError;
        printTintedTo(Destination.Stderr, c => `${c.cyan}[x${p}]${c.r} `);
      }
    } else {
      dev.bundlesSinceLastError = 0;
      printMemoryLine(dev);
    }
    const msElapsed: u64 = new Wide(saturatingSubU64(nanoseconds(true), currentBundlePtr.timer) / 0xf4240n, 0n).low;
    const p = currentBundlePtr.hadReloadEvent ? "Reloaded" : "Bundled page";
    printTintedTo(Destination.Stderr, c => `${c.green}${p} in ${msElapsed}ms${c.r}`);
    // Intentionally creating a new scope here so we can limit the lifetime
    // of the `relativePathBuf`
    const buf = pinned(GenericPath.new());
    // Compute a file name to display
    let fileName: Bytes | null;
    if (currentBundlePtr.hadReloadEvent) {
      if (bv.graph.entryPoints.length !== 0) {
        fileName = relativePath(dev, buf, multiArrayListItemsSource(bv.graph.inputFiles)[bv.graph.entryPoints.room[0]].path.text);
      } else {
        // TODO: How does this happen
        fileName = null;
      }
    } else {
      const first = currentBundlePtr.requests.getFirst();
      if (first === null) {
        fileName = null;
      } else {
        const routeBundleIndex = first.routeBundleIndex;
        // Note: index `routeBundles` immutably so `dev.relativePath`
        // / `dev.router` / `dev.graphs` reads below stay disjoint.
        const data = dev.routeBundles.room[genericIndexGet<u32>(routeBundleIndex)].data;
        if (data.kind === DataKind.Html) {
          const html = data.value;
          fileName = relativePath(dev, buf, html.htmlBundle.value.bundle.value.path);
        } else {
          const fw = data.value;
          const route = dev.router.routePtr(fw.routeIndex);
          const id = route.filePage ?? route.fileLayout;
          if (id === null) {
            fileName = null;
          } else {
            const serverIndex = fromOpaqueFileId(id);
            const absPath = dev.graphs.server.bundledFiles.inner.getKeys()[genericIndexGet<u32>(serverIndex)];
            fileName = relativePath(dev, buf, absPath);
          }
        }
      }
    }
    const totalCount = bv.graph.entryPoints.length;
    if (fileName !== null) {
      const p02 = fileName;
      printTintedTo(Destination.Stderr, c => `${c.d}:${c.r} ${asUtf8(p02)}`);
      if (totalCount > 1) {
        const p03 = totalCount - 1;
        printTintedTo(Destination.Stderr, c => ` ${c.d}+ ${p03} more${c.r}`);
      }
    }
    printTo(Destination.Stderr, "\n");
    flush();
    const agent = inspector(dev);
    if (agent !== null) bunFrontendDevServerAgentNotifyBundleComplete(agent, dev.inspectorServerId, Number(msElapsed));
  }
  // Release the lock because the underlying handler may acquire one.
  // Set the state of all the deferred routes up front
  const iterator = currentBundlePtr.requests.iter();
  for (;;) {
    const req = iterator.iteratorNext();
    if (req === null) break;
    const reachesFailure =
      !dev.graphs.bundlingFailures.isEmpty() &&
      via_jsErrorFromRuntimeErrorError_ThrownRuntimeErrorError(() => traceRouteFailures(dev, req.routeBundleIndex)).failures.length !== 0;
    const next = reachesFailure ? State.PossibleBundlingFailures : State.Loaded;
    routeBundlePtr(dev, req.routeBundleIndex).serverState = next;
  }
  for (;;) {
    const req = currentBundlePtr.requests.popFirst();
    if (req === null) break;
    if (routeBundlePtr(dev, req.slot().value.routeBundleIndex).serverState === State.PossibleBundlingFailures) {
      const failures = via_jsErrorFromRuntimeErrorError_ThrownRuntimeErrorError(() =>
        traceRouteFailures(dev, req.slot().value.routeBundleIndex),
      ).failures;
      if (failures.length !== 0) {
        const handler = req.slot().value.takeHandler();
        const resp = handlerDetachResponseForErrorPage(handler);
        if (resp !== null) {
          via_jsErrorFromRuntimeErrorError_ThrownRuntimeErrorError(() => sendSerializedFailures(dev, resp, failures.all(), null));
        }
        continue;
      }
    }
    const rb = routeBundlePtr(dev, req.slot().value.routeBundleIndex);
    rb.serverState = State.Loaded;
    const handler = req.slot().value.takeHandler();
    switch (handler.kind) {
      case DeferredRequestHandlerKind.Aborted:
        continue;
      case DeferredRequestHandlerKind.ServerHandler: {
        const saved = handler.value;
        dev.onFrameworkRequestWithBundle(
          req.slot().value.routeBundleIndex,
          { kind: SavedRequestUnionKind.Saved, value: saved },
          saved.response,
        );
        break;
      }
      case DeferredRequestHandlerKind.BundledHtmlPage: {
        const ram = handler.value;
        dev.onHtmlRequestWithBundle(req.slot().value.routeBundleIndex, ram.response, ram.method);
        break;
      }
    }
  }
}

function makeArrayForServerComponentsPatch(self: RenderDevServer, items: Lasting<u32[]>): JSValue {
  if (items.length === 0) return JSVALUE_NULL;
  const arr = jsArrayCreateEmpty(items.length);
  const names = self.graphs.server.bundledFiles.inner.getKeys();
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const buf = pinned(GenericPath.new());
    const s = relativePath(self, buf, names[genericIndexGet<u32>(item)]);
    jsValuePutIndex(arr, i, createUtf8ForJs(s));
  }
  return arr;
}

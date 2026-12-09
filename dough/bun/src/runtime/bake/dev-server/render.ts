"use on demand";
import { Buf, bytesOf32, bytesOf64, zeros } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf } from "../../../../rust/bytes.ts";
import { Ref, failureOf, unfailing, unreachable } from "../../../../rust/core.ts";
import { formatted } from "../../../../rust/formatting.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { type Index, indexIsValid } from "../../../ast/base.ts";
import type { ImportRecord } from "../../../ast/import-record.ts";
import type { Log, Source } from "../../../ast/index.ts";
import { type Loader, loaderIsJavascriptLike } from "../../../ast/loader.ts";
import { bytesToHexLower, bytesToHexLowerString } from "../../../bun-core/fmt.ts";
import { isAllAscii } from "../../../bun-core/index.ts";
import { containsChar, withoutSuffixComptime } from "../../../bun-core/string/immutable.ts";
import { CoreString, newStringView, stringViewBorrowUtf8, utf8BytesSlice } from "../../../bun-core/string/index.ts";
import { genericIndexGet, genericIndexGetUsize } from "../../../bun-core/util.ts";
import type { DevServerHandleKind } from "../../../bundler/index.ts";
import type { Transpiler } from "../../../bundler/transpiler.ts";
import type { ArrayHashMap, StringArrayHashMap, StringHashMap } from "../../../collections/array-hash-map.ts";
import type { AutoHashContext, HashMap, OfAutoHashContext11 } from "../../../collections/zig-hash-map.ts";
import type { OfBytes3 } from "../../../common/manuals.ts";
import { put16 } from "../../../common/members.ts";
import type { OwnedTimer } from "../../../event-loop/event-loop-timer.ts";
import type { Method } from "../../../http-types/method.ts";
import { JAVASCRIPT, type MimeType } from "../../../http-types/mime-type.ts";
import { ThrownJsPrinterErrorError } from "../../../js-printer/error.ts";
import { writeJsonString } from "../../../js-printer/index.ts";
import { createUtf8ForJs, stringIntoJs } from "../../../jsc/bun-string-jsc.ts";
import { jsArrayCreateEmpty } from "../../../jsc/jsarray.ts";
import { jsValueCreateEmptyArray, jsValuePutIndex } from "../../../jsc/jsvalue.ts";
import { Optional } from "../../../jsc/strong.ts";
import type { VirtualMachine } from "../../../jsc/virtual-machine.ts";
import { hexBytesFmt } from "../../../model/core/fmt.ts";
import { JSVALUE_NULL, type JSValue } from "../../../model/jsc/js-value.ts";
import type { AnyServer } from "../../../model/runtime/server.ts";
import type { Request } from "../../../model/runtime/webcore/request.ts";
import { guard } from "../../../model/scopeguard.ts";
import { requestUrl } from "../../../model/uws-sys/request.ts";
import type { Reply } from "../../../model/uws-sys/response.ts";
import { basename } from "../../../paths/index.ts";
import { GenericPath } from "../../../paths/path.ts";
import { type BackRef, RefPtr, aliasableBoxFrom_DeferredScriptRequest2 } from "../../../ptr/index.ts";
import type { Framework } from "../config/framework.ts";
import { DEV_SERVER_KIND } from "./bundler-vtable.ts";
import { DeferredScriptRequest, ResponseAndMethod } from "./deferred-request.ts";
import type { DirectoryWatchStore } from "./directory-watch-store.ts";
import type { HTMLRouter } from "./ensure-route.ts";
import { type HmrSocket, shouldReceiveConsoleLogFromBrowser } from "./hmr-socket.ts";
import type { HotReloadEvent, PendingReloadEvent } from "./hot-reload-event.ts";
import { extractPathnameFromUrl, onOutdatedJsCorked } from "./http.ts";
import { ContentKind, type Graphs, TakeJSBundleOptionsClient } from "./incremental-graph.ts";
import {
  ASSET_PREFIX,
  CLIENT_PREFIX,
  ChunkKind,
  type CurrentBundle,
  type NextBundle,
  type PluginState,
  type Plugins,
  type TestingBatchEvents,
  TraceImportGoal,
  vm,
} from "./index.ts";
import { type Data, DataKind, type RouteBundle, State, type TraceRoot, TraceRootKind, dataHtml, dataHtmlMut } from "./route-bundle.ts";
import { type ClientPageFiles, clientPageFiles, fromOpaqueFileId, routerGlueRelativePath } from "./router-glue.ts";
import { type Key, PutOrIncrementRefCountKind, type SourceMapStore } from "./source-map-store.ts";
import { HTML_KEPT } from "./tables.ts";
import { traceAllRouteImports } from "./trace.ts";
import { type FrameworkRouter, MatchedParams } from "../router/index.ts";
import {
  ThrownRuntimeErrorError,
  errorFromJsPrinterErrorError,
  via_jsErrorFromRuntimeErrorError_ThrownRuntimeErrorError,
} from "../../error.ts";
import { type SavedRequestUnion, SavedRequestUnionKind } from "../../server/index.ts";
import { InitFromBytesOptions, StaticRoute } from "../../server/static-route.ts";
import { anyFromOwnedSlice } from "../../webcore/blob.ts";
import type { OwnedWatcher } from "../../../watcher/watcher.ts";

const JAVASCRIPT_KEPT: MimeType = JAVASCRIPT();

class FrameworkRequestArgs implements Value {
  constructor(
    readonly routerTypeMain: JSValue,
    readonly routeModules: JSValue,
    readonly clientId: JSValue,
    readonly styles: JSValue,
    readonly params: JSValue,
  ) {}
}

/**
 * This payload is used to unref the source map weak reference if the page
 * starts loading but the JavaScript code is not reached. The event handler
 * is replaced by the HMR runtime to one that handles things better.
 */
const SCRIPT_UNREF_PAYLOAD: string =
  "<script>((a)=>{document.addEventListener('visibilitychange',globalThis[Symbol.for('bun:loadData')]=()=>document.visibilityState==='hidden'&&navigator.sendBeacon('/_bun/unref',a));})(document.querySelector('[data-bun-dev-server-script]').src.slice(-11,-3))</script>";

export class DevServer {
  constructor(
    /**
     * Unique identifier for this DevServer instance. Used to identify it
     * when using the debugger protocol.
     */
    public inspectorServerId: i32,
    /**
     * Hex string generated by hashing the framework config and bun revision.
     * Emebedding in client bundles and sent when the HMR Socket is opened;
     * When the value mismatches the page is forcibly reloaded.
     */
    readonly configurationHashKey: Inline<Bytes, 16>,
    /**
     * The virtual machine (global object) to execute code in.
     * JSC_BORROW (LIFETIMES.tsv): passed in via `Options.vm`; deinit no-op.
     * [`BackRef`](bun_ptr::BackRef) (not `&'a`) so `DevServer` is not
     * lifetime-generic — it is `Box`-owned by `ServerInstance` which outlives
     * the VM anyway. The back-reference invariant (pointee outlives holder)
     * is the JSC_BORROW guarantee: vm is valid for DevServer's entire
     * lifetime.
     */
    public vm: BackRef<VirtualMachine, VirtualMachine>,
    /**
     * May be `null` if not attached to an HTTP server yet. When no server is
     * available, functions taking in requests and responses are unavailable.
     * However, a lot of testing in this mode is missing, so it may hit assertions.
     */
    public server: AnyServer | null,
    /** Contains the tree of routes. This structure contains FileIndex */
    readonly router: Inline<Pinned<FrameworkRouter>>,
    /** Every navigatable route has bundling state here. */
    readonly routeBundles: Inline<Pinned<Vec<Pinned<RouteBundle>>>>,
    readonly graphs: Inline<Pinned<Graphs>>,
    /**
     * Barrel files with deferred (is_unused) import records. These files must
     * be re-parsed on every incremental build because the set of needed exports
     * may have changed. Populated by applyBarrelOptimization.
     */
    readonly barrelFilesWithDeferrals: Inline<Pinned<StringArrayHashMap<true>>>,
    /**
     * Accumulated barrel export requests across all builds. Maps barrel file
     * path → set of export names that have been requested. This ensures that
     * when a barrel is re-parsed in an incremental build, exports requested
     * by non-stale files (from previous builds) are still kept.
     */
    readonly barrelNeededExports: Inline<Pinned<StringArrayHashMap<Pinned<StringHashMap<true, Vec<true>, typeof OfBytes3>>>>>,
    /**
     * This acts as a duplicate of the lookup table in uws, but only for HTML routes
     * Used to identify what route a connected WebSocket is on, so that only
     * the active pages are notified of a hot updates.
     */
    readonly htmlRouter: Inline<Pinned<HTMLRouter>>,
    /** Similar to `Assets`, specialized for the additional needs of source mappings. */
    public sourceMaps: SourceMapStore,
    /**
     * When set, nothing is ever bundled for the server-side,
     * and DevSever acts purely as a frontend bundler.
     */
    public frontendOnly: boolean,
    /**
     * The Plugin API is missing a way to attach filesystem watchers (addWatchFile)
     * This special case makes `bun-plugin-tailwind` work, which is a requirement
     * to ship initial incremental bundling support for HTML files.
     */
    public hasTailwindPluginHack: Pinned<ArrayHashMap<Bytes, true>> | null,
    readonly serverFetchFunctionCallback: Inline<Pinned<Optional>>,
    readonly serverRegisterUpdateCallback: Inline<Pinned<Optional>>,
    readonly bunWatcher: Inline<Pinned<OwnedWatcher>>,
    readonly directoryWatchers: Inline<Pinned<DirectoryWatchStore>>,
    public pendingReloadEvent: Pinned<PendingReloadEvent>,
    /** Empty. Swapped with the one in `pendingReloadEvent` to reuse its memory. */
    readonly spareReloadEvent: Inline<Pinned<HotReloadEvent>>,
    public testingBatchEvents: TestingBatchEvents,
    /**
     * Number of bundles that have been executed. This is currently not read, but
     * will be used later to determine when to invoke graph garbage collection.
     */
    public generation: usize,
    /** Displayed in the HMR success indicator */
    public bundlesSinceLastError: usize,
    readonly framework: Inline<Pinned<Framework>>,
    public serverTranspiler: Transpiler,
    public clientTranspiler: Transpiler,
    /** `Some` with a separate SSR graph. */
    public ssrTranspiler: Transpiler | null,
    /**
     * The log used by all `serverTranspiler`, `clientTranspiler` and `ssrTranspiler`.
     * Note that it is rarely correct to write messages into it. Instead, associate
     * messages with the IncrementalGraph file or Route using `SerializedFailure`
     */
    public log: Log,
    public pluginState: PluginState,
    public plugins: Plugins | null,
    /** See `CurrentBundle` doc comment. */
    public currentBundle: Pinned<CurrentBundle> | null,
    /**
     * When `currentBundle` is non-null and new requests to bundle come in,
     * those are temporaried here. When the current bundle is finished, it
     * will immediately enqueue this.
     */
    readonly nextBundle: Inline<Pinned<NextBundle>>,
    /** UWS can handle closing the websocket connections themselves */
    readonly activeWebsocketConnections: Inline<
      Pinned<HashMap<Pinned<HmrSocket> | null, true, AutoHashContext, typeof OfAutoHashContext11>>
    >,
    /** Reference count to number of active sockets with the incremental_visualizer enabled. */
    public emitIncrementalVisualizerEvents: u32,
    /** Reference count to number of active sockets with the memory_visualizer enabled. */
    public emitMemoryVisualizerEvents: u32,
    public memoryVisualizerTimer: OwnedTimer,
    public assumePerfectIncrementalBundling: boolean,
    /** If true, console logs from the browser will be echoed to the server console. */
    public broadcastConsoleLogFromBrowserToServer: boolean,
  ) {}

  become(other: DevServer): void {
    this.inspectorServerId = other.inspectorServerId;
    put16(this.configurationHashKey, 0, other.configurationHashKey);
    this.vm = other.vm;
    this.server = other.server;
    this.router.become(other.router);
    this.routeBundles.become(other.routeBundles);
    this.graphs.become(other.graphs);
    this.barrelFilesWithDeferrals.become(other.barrelFilesWithDeferrals);
    this.barrelNeededExports.become(other.barrelNeededExports);
    this.htmlRouter.become(other.htmlRouter);
    this.sourceMaps.become(other.sourceMaps);
    this.frontendOnly = other.frontendOnly;
    this.hasTailwindPluginHack = other.hasTailwindPluginHack;
    this.serverFetchFunctionCallback.become(other.serverFetchFunctionCallback);
    this.serverRegisterUpdateCallback.become(other.serverRegisterUpdateCallback);
    this.bunWatcher.become(other.bunWatcher);
    this.directoryWatchers.become(other.directoryWatchers);
    this.pendingReloadEvent = other.pendingReloadEvent;
    this.spareReloadEvent.become(other.spareReloadEvent);
    this.testingBatchEvents = other.testingBatchEvents;
    this.generation = other.generation;
    this.bundlesSinceLastError = other.bundlesSinceLastError;
    this.framework.become(other.framework);
    this.serverTranspiler.become(other.serverTranspiler);
    this.clientTranspiler.become(other.clientTranspiler);
    this.ssrTranspiler = other.ssrTranspiler;
    this.log.become(other.log);
    this.pluginState = other.pluginState;
    this.plugins = other.plugins;
    this.currentBundle = other.currentBundle;
    this.nextBundle.become(other.nextBundle);
    this.activeWebsocketConnections.become(other.activeWebsocketConnections);
    this.emitIncrementalVisualizerEvents = other.emitIncrementalVisualizerEvents;
    this.emitMemoryVisualizerEvents = other.emitMemoryVisualizerEvents;
    this.memoryVisualizerTimer.become(other.memoryVisualizerTimer);
    this.assumePerfectIncrementalBundling = other.assumePerfectIncrementalBundling;
    this.broadcastConsoleLogFromBrowserToServer = other.broadcastConsoleLogFromBrowserToServer;
  }

  static get KIND(): DevServerHandleKind {
    return DEV_SERVER_KIND;
  }

  computeArgumentsForFrameworkRequest(routeBundleIndex: u32, paramsJsValue: JSValue): FrameworkRequestArgs {
    const at = genericIndexGet<u32>(routeBundleIndex);
    const routeBundle = this.routeBundles.room[at];
    const { clientScriptGeneration, data: x } = routeBundle;
    if (x.kind !== DataKind.Framework) unreachable();
    const frameworkBundle = x.value;
    const routeIndex = frameworkBundle.routeIndex;
    const routerType = this.router.typePtr(this.router.routePtr(routeIndex).type);
    const hasClientFile = routerType.clientFile !== null;
    // params
    const s = routerType.serverFileString.get();
    let routerTypeMain: JSValue;
    if (s !== null) {
      // routerTypeMain
      routerTypeMain = s;
    } else {
      const name = this.graphs.server.bundledFiles.inner.getKeys()[genericIndexGet<u32>(fromOpaqueFileId(routerType.serverFile))];
      const buf = pinned(GenericPath.new());
      const s = createUtf8ForJs(routerGlueRelativePath(this.graphs.root, buf, name));
      routerType.serverFileString.become(Optional.create(s));
      routerTypeMain = s;
    }
    const a = frameworkBundle.cachedModuleList.get();
    let routeModules: JSValue;
    if (a !== null) {
      // routeModules
      routeModules = a;
    } else {
      const keys = this.graphs.server.bundledFiles.inner.getKeys();
      let n: usize = 1;
      let route = this.router.routePtr(routeIndex);
      for (;;) {
        if (route.fileLayout !== null) n++;
        const p = route.parent;
        if (p === null) break;
        route = this.router.routePtr(p);
      }
      const arr = jsValueCreateEmptyArray(n);
      route = this.router.routePtr(routeIndex);
      const buf = pinned(GenericPath.new());
      const routeName = routerGlueRelativePath(this.graphs.root, buf, keys[genericIndexGet<u32>(fromOpaqueFileId(route.filePage!))]);
      jsValuePutIndex(arr, 0, createUtf8ForJs(routeName));
      n = 1;
      for (;;) {
        const layout = route.fileLayout;
        if (layout !== null) {
          const buf2 = pinned(GenericPath.new());
          const layoutName = routerGlueRelativePath(this.graphs.root, buf2, keys[genericIndexGet<u32>(fromOpaqueFileId(layout))]);
          jsValuePutIndex(arr, n, createUtf8ForJs(layoutName));
          n++;
        }
        const p = route.parent;
        if (p === null) break;
        route = this.router.routePtr(p);
      }
      frameworkBundle.cachedModuleList.become(Optional.create(arr));
      routeModules = arr;
    }
    const frameworkBundleS = frameworkBundle.cachedClientBundleUrl.get();
    let clientId: JSValue;
    if (!hasClientFile) {
      // clientId: none when the router has no client entry, so there is no bundle to load.
      clientId = JSVALUE_NULL;
    } else if (frameworkBundleS !== null) {
      clientId = frameworkBundleS;
    } else {
      const bundleIndex = genericIndexGet<u32>(routeBundleIndex);
      // Fixed 8-char native-endian byte hex per u32; `onJsRequest`
      // slices exactly 16 chars and decodes via `parseHexToU64`.
      const js = stringIntoJs(
        CoreString.createFormat(
          `${CLIENT_PREFIX}/route-${formatted(f => hexBytesFmt(bytesOf32(bundleIndex), f, true))}${formatted(f => hexBytesFmt(bytesOf32(clientScriptGeneration), f, true))}.js`,
        ),
      );
      frameworkBundle.cachedClientBundleUrl.become(Optional.create(js));
      clientId = js;
    }
    const frameworkBundleA = frameworkBundle.cachedCssFileArray.get();
    let styles: JSValue;
    if (frameworkBundleA !== null) {
      // styles
      styles = frameworkBundleA;
    } else {
      const js = this.generateCssJsArray(routeIndex);
      const at = genericIndexGet<u32>(routeBundleIndex);
      const data = this.routeBundles.room[at].data;
      if (data.kind !== DataKind.Framework) unreachable();
      const frameworkBundle = data.value;
      frameworkBundle.cachedCssFileArray.become(Optional.create(js));
      styles = js;
    }
    return new FrameworkRequestArgs(routerTypeMain, routeModules, clientId, styles, paramsJsValue);
  }

  onFrameworkRequestWithBundle(routeBundleIndex: u32, req: SavedRequestUnion, resp: Pinned<Reply>): void {
    // Extract route params by re-matching the URL
    // TODO: lazy structure caching since we are making these objects a lot
    vm(this);
    const urlBunstr =
      req.kind === SavedRequestUnionKind.Stack
        ? stringViewBorrowUtf8(requestUrl(req.value.value))
        : newStringView(req.value.request.get<Request>().url);
    const url = urlBunstr.toUtf82();
    // Extract pathname from URL (remove protocol, host, query, hash)
    const pathname = extractPathnameFromUrl(utf8BytesSlice(url));
    const params = MatchedParams.default();
    const paramsJsValue = this.router.matchSlow(pathname, params) !== null ? params.toJs() : JSVALUE_NULL;
    const serverRequestCallback = this.serverFetchFunctionCallback.get()!;
    const args = this.computeArgumentsForFrameworkRequest(routeBundleIndex, paramsJsValue);
    this.server!.onSavedRequest(req, resp, serverRequestCallback, [
      args.routerTypeMain,
      args.routeModules,
      args.clientId,
      args.styles,
      args.params,
    ]);
  }

  onHtmlRequestWithBundle(routeBundleIndex: u32, resp: Pinned<Reply>, method: Method): void {
    const at = genericIndexGet<u32>(routeBundleIndex);
    const routeBundle = this.routeBundles.room[at];
    const blob2 = dataHtml(routeBundle.data).cachedResponse;
    let blob: Pinned<RefPtr<Pinned<StaticRoute>>>;
    if (blob2 !== null) {
      blob = blob2.clone(StaticRoute);
    } else {
      const payload: Pinned<Buf> = unfailing(
        () => DevServer.generateHtmlPayload(this.graphs, routeBundleIndex, routeBundle),
        ThrownRuntimeErrorError,
      );
      const response = StaticRoute.initFromAnyBlob(anyFromOwnedSlice(payload), new InitFromBytesOptions(this.server, HTML_KEPT, 200));
      let responseLives = true;
      try {
        const next = response.clone(StaticRoute);
        const ref = new Ref<Data>(routeBundle.data);
        const mut = dataHtmlMut(ref);
        routeBundle.data = ref.value;
        const old = mut.cachedResponse;
        if (old !== null) old.drop(StaticRoute);
        mut.cachedResponse = next;
        responseLives = false;
        blob = response;
      } finally {
        if (responseLives) response.drop(StaticRoute);
      }
    }
    StaticRoute.onWithMethod(blob, method, resp);
  }

  /** Takes the fields it needs, so that the caller can keep its borrow of `routeBundle`. */
  static generateHtmlPayload(graphs: Pinned<Graphs>, routeBundleIndex: u32, routeBundle: Pinned<RouteBundle>): Buf {
    const html = dataHtml(routeBundle.data);
    // `reportHtmlRoutesWithoutHtml` keeps a route without these out of the loaded state.
    const scriptInjectionOffset = genericIndexGetUsize(html.scriptInjectionOffset!);
    const bundledHtml = html.bundledHtmlText!;
    // The bundler records an offsets in development mode, splitting the HTML
    // file into two chunks. DevServer is able to insert style/script tags
    // using the information available in IncrementalGraph.
    const beforeHeadEnd = bundledHtml.subarray(0, scriptInjectionOffset);
    const afterHeadEnd = bundledHtml.subarray(scriptInjectionOffset);
    let displayName = withoutSuffixComptime(basename(html.htmlBundle.value.bundle.value.path), letters(".html"));
    // TODO: function for URL safe chars
    if (!isAllAscii(displayName) || containsChar(displayName, ch('"'))) displayName = letters("page");
    // Prepare bitsets for tracing
    const gts = graphs.initGraphTraceState(0);
    // Run tracing
    graphs.client.reset();
    graphs.traceImports(html.bundledFile, gts, TraceImportGoal.FindCss);
    const cssIds = graphs.client.currentCssFiles.all();
    const payloadSize =
      bundledHtml.length +
      ('<link rel="stylesheet" href="'.length + ASSET_PREFIX.length + '/0000000000000000.css">'.length) * cssIds.length +
      '<script type="module" crossorigin src="" data-bun-dev-server-script></script>'.length +
      CLIENT_PREFIX.length +
      "/".length +
      displayName.length +
      "-0000000000000000.js".length +
      SCRIPT_UNREF_PAYLOAD.length;
    const array = pinned(new Buf(payloadSize));
    array.add(beforeHeadEnd);
    // Insert all link tags before "</head>"
    const hexBuf = zeros(16);
    for (const name of cssIds) {
      array.addText('<link rel="stylesheet" href="');
      array.addText(ASSET_PREFIX);
      array.push(ch("/"));
      const n = bytesToHexLower(bytesOf64(name), hexBuf);
      array.add(hexBuf.subarray(0, n));
      array.addShort(0x3e227373632en, 6);
    }
    array.addText('<script type="module" crossorigin src="');
    array.addText(CLIENT_PREFIX);
    array.push(ch("/"));
    array.add(displayName);
    array.push(ch("-"));
    const n = bytesToHexLower(bytesOf32(genericIndexGet(routeBundleIndex)), hexBuf);
    array.add(hexBuf.subarray(0, n));
    const n2 = bytesToHexLower(bytesOf32(routeBundle.clientScriptGeneration), hexBuf);
    array.add(hexBuf.subarray(0, n2));
    array.addText('.js" data-bun-dev-server-script></script>');
    array.addText(SCRIPT_UNREF_PAYLOAD);
    // DevServer used to put the script tag before the body end, but to match the regular bundler it does not do this.
    array.add(afterHeadEnd);
    // incorrect memory allocation size
    return array.moved();
  }

  generateJavascriptCodeForHtmlFile(
    index: Index,
    importRecords: Lasting<Pinned<Vec<Pinned<ImportRecord>>>[]>,
    inputFileSources: Lasting<Pinned<Source>[]>,
    loaders: Lasting<Loader[]>,
  ): Bytes {
    const array = pinned(new Buf(0x10000));
    array.addShort(0x2020n, 2);
    const result = writeJsonString(inputFileSources[index].path.pretty, array);
    let e: ThrownJsPrinterErrorError;
    if (result instanceof ThrownJsPrinterErrorError) {
      e = result;
      throw new ThrownRuntimeErrorError(errorFromJsPrinterErrorError(e.error));
    }
    array.addShort(0x5b205b203an, 5);
    let any_: boolean = false;
    for (const import_ of importRecords[index].all()) {
      let moduleId: Bytes;
      if (indexIsValid(import_.sourceIndex)) {
        const importIndex = import_.sourceIndex;
        // ignore non-JavaScript imports
        if (!loaderIsJavascriptLike(loaders[importIndex])) continue;
        // The record can still hold the specifier as written.
        moduleId = inputFileSources[importIndex].path.pretty;
      } else {
        // Find the in-graph import.
        const file = this.graphs.client.bundledFiles.get(import_.path.text);
        if (file === null) continue;
        if (file.content.kind !== ContentKind.Js) continue;
        moduleId = import_.path.pretty;
      }
      if (!any_) {
        any_ = true;
        array.push(ch("\n"));
      }
      array.addShort(0x20202020n, 4);
      const result = writeJsonString(moduleId, array);
      let e: ThrownJsPrinterErrorError;
      if (result instanceof ThrownJsPrinterErrorError) {
        e = result;
        throw new ThrownRuntimeErrorError(errorFromJsPrinterErrorError(e.error));
      }
      array.addShort(0xa2c30202cn, 5);
    }
    if (any_) array.addShort(0x2020n, 2);
    array.addText("], [], [], () => {}, false],\n");
    // Avoid-recloning if it is was moved to the heap
    return array.bytes();
  }

  /** Serves `/_bun/client/<route>-<generation>.js`. */
  serveClientScript(bundleIndex: u32, generation: u32, resp: Pinned<Reply>, method: Method): void {
    const routeBundle = this.routeBundles.room[genericIndexGet<u32>(bundleIndex)];
    if (routeBundle.clientScriptGeneration !== generation || routeBundle.serverState !== State.Loaded) {
      resp.corked(() => {
        onOutdatedJsCorked(resp);
      });
      return;
    }
    // The in-flight bundle already freed the code of every file that failed in it, so wait for it to finish.
    if (routeBundle.clientBundle === null) {
      const currentBundle = this.currentBundle;
      if (currentBundle !== null) {
        const deferred = RefPtr.new<Pinned<DeferredScriptRequest>, typeof RefPtr, Pinned<DeferredScriptRequest>>(
          new DeferredScriptRequest(/* refCount */ 1, bundleIndex, generation, new ResponseAndMethod(resp, method)),
          RefPtr,
          aliasableBoxFrom_DeferredScriptRequest2,
          RefPtr.from2_2,
        );
        // `scriptRequests` keeps `deferred` alive until the response removes this handler.
        resp.onAbortedRef((deferred2, given) => {
          deferred2.value.response = null;
        }, deferred);
        resp.suspendTimeout();
        currentBundle.scriptRequests.push(deferred);
        return;
      }
    }
    // A route of a router with no client entry has no browser bundle.
    const data = routeBundle.data;
    if (data.kind === DataKind.Framework) {
      const fw = data.value;
      if (this.router.typePtrConst(this.router.routePtr(fw.routeIndex).type).clientFile === null) {
        resp.writeStatus(letters("404 Not Found"));
        resp.end(NOTHING, false);
        return;
      }
    }
    const sourceMapId = routeBundle.sourceMapId();
    const routeBundleClientBundle = routeBundle.clientBundle;
    let clientBundle: Pinned<RefPtr<Pinned<StaticRoute>>>;
    if (routeBundleClientBundle !== null) {
      clientBundle = routeBundleClientBundle.clone(StaticRoute);
    } else {
      const data = routeBundle.data;
      const root: TraceRoot =
        data.kind === DataKind.Framework
          ? { kind: TraceRootKind.Framework, value: data.value.routeIndex }
          : { kind: TraceRootKind.Html, value: data.value.bundledFile };
      const payload: Pinned<Buf> = unfailing(() => this.generateClientBundle(root, sourceMapId), ThrownRuntimeErrorError);
      const bundle = StaticRoute.initFromAnyBlob(anyFromOwnedSlice(payload), new InitFromBytesOptions(this.server, JAVASCRIPT_KEPT, 200));
      let bundleLives = true;
      try {
        const next = bundle.clone(StaticRoute);
        const at = genericIndexGet<u32>(bundleIndex);
        const old = this.routeBundles.room[at].clientBundle;
        if (old !== null) old.drop(StaticRoute);
        this.routeBundles.room[at].clientBundle = next;
        bundleLives = false;
        clientBundle = bundle;
      } finally {
        if (bundleLives) bundle.drop(StaticRoute);
      }
    }
    let clientBundleLives = true;
    try {
      this.sourceMaps.addWeakRef(sourceMapId);
      clientBundleLives = false;
      StaticRoute.onWithMethod(clientBundle, method, resp);
      return;
    } finally {
      if (clientBundleLives) clientBundle.drop(StaticRoute);
    }
  }

  /**
   * Used to generate the entry point. Unlike incremental patches, this always
   * contains all needed files for a route.
   */
  generateClientBundle(root: TraceRoot, scriptId: Key): Buf {
    // Prepare bitsets
    const gts = this.graphs.initGraphTraceState(0);
    // Run tracing
    this.graphs.client.reset();
    // `currentChunkParts`/`currentChunkLen` are scratch buffers shared with
    // the HMR pipeline. We must leave them cleared on every exit path.
    const resetOnExit = pinned(
      guard<DevServer>(this, this_ => {
        this_.graphs.client.reset();
      }),
    );
    try {
      const this_ = resetOnExit.value;
      if (this_ === null) unreachable();
      if (root.kind === TraceRootKind.Framework) {
        const routeIndex = root.value;
        traceAllRouteImports(this_, routeIndex, gts, TraceImportGoal.FindClientModules);
      } else {
        const bundledFile = root.value;
        this_.graphs.traceImports(bundledFile, gts, TraceImportGoal.FindClientModules);
      }
      let reactFastRefreshId = NOTHING;
      const rfr = this_.framework.reactFastRefresh;
      if (rfr !== null) {
        const rfrIndex = this_.graphs.client.getFileIndex(utf8BytesSlice(rfr.importSource));
        if (rfrIndex !== null) {
          if (!this_.graphs.client.staleFiles.isSet(genericIndexGet<u32>(rfrIndex))) {
            this_.graphs.traceImports(rfrIndex, gts, TraceImportGoal.FindClientModules);
            reactFastRefreshId = utf8BytesSlice(rfr.importSource);
          }
        }
      }
      const rootClientPageFiles = root.kind === TraceRootKind.Framework ? clientPageFiles(this_, root.value) : null;
      let routePageFiles: ClientPageFiles | null;
      if (rootClientPageFiles !== null) {
        routePageFiles = rootClientPageFiles.page !== null || rootClientPageFiles.layouts.length !== 0 ? rootClientPageFiles : null;
      } else {
        routePageFiles = null;
      }
      let clientFile: u32 | null;
      if (root.kind === TraceRootKind.Framework) {
        const routeIndex = root.value;
        const typeIdx = this_.router.routePtr(routeIndex).type;
        const id = this_.router.typePtr(typeIdx).clientFile;
        clientFile = id !== null ? fromOpaqueFileId(id) : null;
      } else {
        clientFile = root.value;
      }
      // Insert the source map
      const putOrIncrementRefCount = this_.sourceMaps.putOrIncrementRefCount(scriptId, 1);
      if (putOrIncrementRefCount.kind === PutOrIncrementRefCountKind.Uninitialized) {
        const entry = putOrIncrementRefCount.value;
        gts.clearAndFree();
        // allocates internally with the global allocator in the port.
        const result = failureOf(() => this_.graphs.client.takeSourceMap(entry), ThrownRuntimeErrorError);
        if (result instanceof ThrownRuntimeErrorError) {
          const err = result.error;
          this_.sourceMaps.unref(scriptId);
          throw new ThrownRuntimeErrorError(err);
        }
      }
      const initialEntry: Bytes =
        clientFile !== null ? this_.graphs.client.bundledFiles.inner.getKeys()[genericIndexGet<u32>(clientFile)] : NOTHING;
      const consoleLog = shouldReceiveConsoleLogFromBrowser(this_);
      const clientBundle = pinned(
        this_.graphs.client.takeJsBundle(
          new TakeJSBundleOptionsClient(
            ChunkKind.InitialResponse,
            scriptId,
            this_.graphs.root,
            this_.configurationHashKey,
            /* initialResponseEntryPoint */ initialEntry,
            reactFastRefreshId,
            consoleLog,
            routePageFiles,
          ),
        ),
      );
      return clientBundle.moved();
    } finally {
      resetOnExit.drop_2();
    }
  }

  generateCssJsArray(routeIndex: u32): JSValue {
    // Prepare bitsets
    const gts = via_jsErrorFromRuntimeErrorError_ThrownRuntimeErrorError(() => this.graphs.initGraphTraceState(0));
    // Run tracing
    this.graphs.client.reset();
    via_jsErrorFromRuntimeErrorError_ThrownRuntimeErrorError(() => traceAllRouteImports(this, routeIndex, gts, TraceImportGoal.FindCss));
    const names = this.graphs.client.currentCssFiles.all();
    vm(this);
    const arr = jsArrayCreateEmpty(names.length);
    for (let i = 0; i < names.length; i++) {
      const name = names[i];
      const buf = zeros(32);
      const bufLen = 32;
      let cursor = buf;
      const bytes = bytesOf(`${ASSET_PREFIX}/${bytesToHexLowerString(bytesOf64(name))}.css`);
      const fits = Math.min(bytes.length, cursor.length);
      cursor.set(bytes.subarray(0, fits));
      cursor = cursor.subarray(fits);
      const written = bufLen - cursor.length;
      const path = buf.subarray(0, written);
      jsValuePutIndex(arr, i, createUtf8ForJs(path));
    }
    return arr;
  }
}

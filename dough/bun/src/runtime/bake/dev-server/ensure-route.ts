"use on demand";
import type { Any } from "../../../../../bun/rust/script.ts";
import { zeros } from "../../../../rust/buf.ts";
import { type Bytes, isText } from "../../../../rust/bytes.ts";
import { Ref, failureOf, unfailing, unreachable } from "../../../../rust/core.ts";
import { type Aim, aim, aimed, givenUp } from "../../../../rust/pointers.ts";
import { nanoseconds } from "../../../../rust/system.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { letters, load32 } from "dough";
import { JsError, ThrownJsError } from "../../../bun-core/global.ts";
import { contains } from "../../../bun-core/string/immutable.ts";
import { genericIndexGet, genericIndexInit } from "../../../bun-core/util.ts";
import { Graph } from "../../../bundler/bundle-v2.ts";
import { ArrayHashMap, AutoContext, StringHashMap, autoContextEql_U32, autoContextHash_U32 } from "../../../collections/array-hash-map.ts";
import { OfBytes3 } from "../../../common/manuals.ts";
import { dropPlugins } from "../../../common/members.ts";
import { Method, methodWhich } from "../../../http-types/method.ts";
import { Optional } from "../../../jsc/strong.ts";
import { randBytes } from "../../../model/boringssl-sys.ts";
import type { SavedRequest } from "../../../model/runtime/server.ts";
import { anyRequestContextSetDeferredRequest } from "../../../model/runtime/server/any-request-context.ts";
import { requestMethod } from "../../../model/uws-sys/request.ts";
import type { Reply } from "../../../model/uws-sys/response.ts";
import { type RefPtr, refCountRcAssertValid_HtmlBundleRoute2, refCountRcRef_HtmlBundleRoute2 } from "../../../ptr/index.ts";
import { EntryPointList, appendRouteEntryPointsIfNotStale, routeBundlePtr, startAsyncBundle } from "./bundle.ts";
import { DeferredRequestHandlerKind, type Handler, HandlerKind, ResponseAndMethod, queueRequest } from "./deferred-request.ts";
import { sendSerializedFailures } from "./failures.ts";
import { hostForbidden, isAllowedDevHost } from "./http.ts";
import { RouteKind } from "./incremental-graph.ts";
import { type GraphTraceState, PluginState, type Plugins, PluginsKind, TraceImportGoal, vm as bakeDevServerVm } from "./index.ts";
import type { DevServer } from "./render.ts";
import { type Data, DataKind, Framework, Html, RouteBundle, State, type UnresolvedIndex, UnresolvedIndexKind } from "./route-bundle.ts";
import { traceAllRouteImports } from "./trace.ts";
import { MatchedParams, ToBundleOfRouterRoute } from "../router/index.ts";
import { fold } from "../../dispatch.ts";
import { ThrownRuntimeErrorError, viaJsError, via_jsErrorFromRuntimeErrorError_ThrownRuntimeErrorError } from "../../error.ts";
import { OfHtmlBundleRoute, type Route, ToDevServerIdOfRoute } from "../../server/htmlbundle.ts";
import { type SavedRequestUnion, SavedRequestUnionKind } from "../../server/index.ts";
import { GetOrStartLoadResultKind, ServePluginsCallbackKind } from "../../server/server-body.ts";

export class RequestEnsureRouteBundledCtx implements Value {
  constructor(
    public req: ReqOrSaved,
    public resp: Pinned<Reply>,
    readonly kind: HandlerKind,
    readonly routeBundleIndex: u32,
  ) {}

  onDefer(this: Pinned<RequestEnsureRouteBundledCtx>, dev: DevServer, bundleField: BundleQueueType): Deferral {
    const req = this.req;
    this.req = { kind: ReqOrSavedKind.Aborted } as ReqOrSaved;
    return via_jsErrorFromRuntimeErrorError_ThrownRuntimeErrorError(() =>
      deferRequest(dev, bundleField, this.routeBundleIndex, this.kind, req, this.resp),
    );
  }

  onLoaded(this: Pinned<RequestEnsureRouteBundledCtx>, dev: DevServer): void {
    if (this.kind === HandlerKind.ServerHandler) {
      const old = this.req;
      this.req = { kind: ReqOrSavedKind.Aborted } as ReqOrSaved;
      if (old.kind !== ReqOrSavedKind.Req) unreachable();
      const r = old.value;
      const req: SavedRequestUnion = { kind: SavedRequestUnionKind.Stack, value: r };
      dev.onFrameworkRequestWithBundle(this.routeBundleIndex, req, this.resp);
      return;
    }
    const method = reqOrSavedMethod(this.req);
    dev.onHtmlRequestWithBundle(this.routeBundleIndex, this.resp, method);
  }

  onPluginError(this: Pinned<RequestEnsureRouteBundledCtx>): void {
    "use inline";
    this.resp.writeStatus(letters("500 Internal Server Error"));
    this.resp.end(letters("Plugin Error"), false);
  }
}

export const enum BundleQueueType {
  NextBundle,
  CurrentBundle,
}

const enum Deferral {
  Queued,
  /** The response is already written (413, 400), so nothing waits for a bundle. */
  Answered,
}

export function ensureRouteIsBundled(dev: DevServer, routeBundleIndex: u32, ctx: Pinned<RequestEnsureRouteBundledCtx>): void {
  let state = routeBundlePtr(dev, routeBundleIndex).serverState;
  for (;;) {
    switch (state) {
      case State.Unqueued: {
        // We already are bundling something, defer the request
        if (dev.currentBundle !== null) {
          if (ctx.onDefer(dev, BundleQueueType.NextBundle) === Deferral.Answered) return;
          dev.nextBundle.routeQueue.putTrue(routeBundleIndex, true, autoContextHash_U32, autoContextEql_U32);
          routeBundlePtr(dev, routeBundleIndex).serverState = State.DeferredToNextBundle as State;
          return;
        }
        // No current bundle, we'll create a bundle with just this route, but first:
        // If plugins are not yet loaded, prepare them.
        let plugin = dev.pluginState;
        outer2: for (;;) {
          switch (plugin) {
            case PluginState.Unknown:
              if (dev.plugins !== null) {
                // Framework-provided plugin is likely going to be phased out later
                dev.pluginState = PluginState.Loaded;
              } else {
                // TODO: implement a proper solution here
                // `vm()` is the centralized JSC_BORROW accessor (one
                // `unsafe` site for the field); the borrow is dropped
                // before the assignment so no overlap with `&mut dev`.
                const vm = bakeDevServerVm(dev);
                const servePlugins = vm.transpiler.options.servePlugins;
                const all: Lasting<Lasting<Bytes[]>[]> = servePlugins !== null ? [servePlugins] : [];
                const bakeConfigPluginNames = vm.bakeConfigPluginNames;
                let found: Bytes | null = null;
                outer3: {
                  for (const part of all) {
                    for (const item of part) {
                      if (contains(item, letters("tailwind"))) {
                        found = item;
                        break outer3;
                      }
                    }
                  }
                  for (const bakeConfigPluginName of bakeConfigPluginNames) {
                    if (contains(bakeConfigPluginName, letters("tailwind"))) {
                      found = bakeConfigPluginName;
                      break outer3;
                    }
                  }
                }
                const hasTailwind: Pinned<ArrayHashMap<Bytes, true>> | null =
                  found !== null ? ArrayHashMap.default2<Bytes, true, AutoContext, typeof AutoContext>(AutoContext) : null;
                dev.hasTailwindPluginHack = hasTailwind;
                const loadResult = dev.server!.getOrLoadPlugins({ kind: ServePluginsCallbackKind.DevServer });
                switch (loadResult.kind) {
                  case GetOrStartLoadResultKind.Pending:
                    dev.pluginState = PluginState.Pending;
                    plugin = PluginState.Pending;
                    continue;
                  case GetOrStartLoadResultKind.Err:
                    dev.pluginState = PluginState.Err;
                    plugin = PluginState.Err;
                    continue;
                  case GetOrStartLoadResultKind.Ready: {
                    const ready = loadResult.value;
                    dev.pluginState = PluginState.Loaded;
                    const next: Plugins | null = ready !== null ? { kind: PluginsKind.Borrowed, value: ready } : null;
                    const old = dev.plugins;
                    if (old !== null) dropPlugins(old);
                    dev.plugins = next;
                    break;
                  }
                }
              }
              break outer2;
            case PluginState.Pending:
              if (ctx.onDefer(dev, BundleQueueType.NextBundle) === Deferral.Answered) return;
              dev.nextBundle.routeQueue.putTrue(routeBundleIndex, true, autoContextHash_U32, autoContextEql_U32);
              routeBundlePtr(dev, routeBundleIndex).serverState = State.DeferredToNextBundle as State;
              return;
            case PluginState.Err:
              // TODO: render plugin error page
              ctx.onPluginError();
              return;
            default:
              break outer2;
          }
        }
        // Prepare a bundle with just this route.
        const entryPoints = EntryPointList.empty();
        via_jsErrorFromRuntimeErrorError_ThrownRuntimeErrorError(() =>
          appendRouteEntryPointsIfNotStale(dev, entryPoints, routeBundleIndex),
        );
        // If all files were already bundled (possible with layouts),
        // then no entry points will be queued up here. That does
        // not mean the route is ready for presentation.
        if (entryPoints.set.inner.isEmpty()) {
          if (!dev.graphs.bundlingFailures.isEmpty()) {
            routeBundlePtr(dev, routeBundleIndex).serverState = State.PossibleBundlingFailures as State;
            state = State.PossibleBundlingFailures;
            continue;
          }
          routeBundlePtr(dev, routeBundleIndex).serverState = State.Loaded as State;
          state = State.Loaded;
          continue;
        }
        // A bundle moves a route out of `Bundling` only through the requests that wait for it.
        if (ctx.onDefer(dev, BundleQueueType.NextBundle) === Deferral.Answered) return;
        dev.nextBundle.routeQueue.putTrue(routeBundleIndex, true, autoContextHash_U32, autoContextEql_U32);
        routeBundlePtr(dev, routeBundleIndex).serverState = State.Bundling as State;
        unfailing(() => startAsyncBundle(dev, entryPoints, false, nanoseconds(true)), ThrownRuntimeErrorError);
        return;
      }
      case State.DeferredToNextBundle:
        ctx.onDefer(dev, BundleQueueType.NextBundle);
        return;
      case State.Bundling:
        ctx.onDefer(dev, BundleQueueType.CurrentBundle);
        return;
      case State.PossibleBundlingFailures:
        if (!dev.graphs.bundlingFailures.isEmpty()) {
          // Trace the graph to see if there are any failures that are
          // reachable by this route.
          // Errors were cleared or not in the way.
          switch (via_jsErrorFromRuntimeErrorError_ThrownRuntimeErrorError(() => checkRouteFailures(dev, routeBundleIndex, ctx.resp))) {
            case CheckResult.Stop:
              return;
            case CheckResult.Ok:
              break;
            default:
              state = State.Unqueued;
              continue;
          }
        }
        routeBundlePtr(dev, routeBundleIndex).serverState = State.Loaded as State;
        state = State.Loaded;
        continue;
      default:
        ctx.onLoaded(dev);
        return;
    }
  }
}

export const enum ReqOrSavedKind {
  Req,
  Aborted,
}
export type ReqOrSaved = { readonly kind: ReqOrSavedKind.Req; readonly value: Gc<Ref<Any>> } | { readonly kind: ReqOrSavedKind.Aborted };

function reqOrSavedMethod(self: ReqOrSaved): Method {
  if (self.kind === ReqOrSavedKind.Req) {
    const req = self.value;
    return methodWhich(requestMethod(req.value)) ?? Method.POST;
  }
  unreachable();
}

function deferRequest(
  self: DevServer,
  bundleField: BundleQueueType,
  routeBundleIndex: u32,
  kind: HandlerKind,
  req: ReqOrSaved,
  resp: Pinned<Reply>,
): Deferral {
  if (req.kind !== ReqOrSavedKind.Req) unreachable();
  const req2 = req.value;
  const method = methodWhich(requestMethod(req2.value)) ?? Method.GET;
  if (kind === HandlerKind.BundledHtmlPage) {
    const handler: Handler = { kind: DeferredRequestHandlerKind.BundledHtmlPage, value: new ResponseAndMethod(resp, method) };
    const deferred = queueRequest(self, bundleField, routeBundleIndex, handler);
    resp.withOnAborted((deferred2, given) => {
      deferred2!.value.onAbort();
    }, deferred.asPtr());
    resp.suspendTimeout();
  } else {
    bakeDevServerVm(self);
    const via$runtimeErrorErrorFromJsError$ThrownJsError2: SavedRequest | null = viaJsError(() =>
      self.server!.prepareAndSaveJsRequestContext(req2, resp, method),
    );
    if (via$runtimeErrorErrorFromJsError$ThrownJsError2 === null) return Deferral.Answered;
    const saved = via$runtimeErrorErrorFromJsError$ThrownJsError2;
    const ctx = saved.ctx;
    const handler: Handler = { kind: DeferredRequestHandlerKind.ServerHandler, value: saved };
    const deferred = queueRequest(self, bundleField, routeBundleIndex, handler);
    anyRequestContextSetDeferredRequest(ctx, deferred.clone());
  }
  return Deferral.Queued;
}

const enum CheckResult {
  Stop,
  Ok,
  Rebuild,
}

export function traceRouteFailures(dev: DevServer, routeBundleIndex: u32): Pinned<GraphTraceState> {
  const gts = dev.graphs.initGraphTraceState(0);
  const data = dev.routeBundles.room[genericIndexGet<u32>(routeBundleIndex)].data;
  if (data.kind === DataKind.Framework) {
    traceAllRouteImports(dev, data.value.routeIndex, gts, TraceImportGoal.FindErrors);
  } else {
    const html = data.value;
    dev.graphs.traceImports(html.bundledFile, gts, TraceImportGoal.FindErrors);
  }
  return gts;
}

function checkRouteFailures(dev: DevServer, routeBundleIndex: u32, resp: Pinned<Reply>): CheckResult {
  const gts = traceRouteFailures(dev, routeBundleIndex);
  if (gts.failures.length !== 0) {
    // See comment on this field for information
    if (!dev.assumePerfectIncrementalBundling) {
      // Cache bust EVERYTHING reachable
      const it = pinned(gts.clientBits.iterator());
      for (let fileIndex: usize | null = it.next(); fileIndex !== null; fileIndex = it.next()) dev.graphs.client.staleFiles.set(fileIndex);
      const iterator = pinned(gts.serverBits.iterator());
      for (let fileIndex: usize | null = iterator.next(); fileIndex !== null; fileIndex = iterator.next()) {
        dev.graphs.server.staleFiles.set(fileIndex);
      }
      return CheckResult.Rebuild;
    }
    sendSerializedFailures(dev, resp, gts.failures.all(), null);
    return CheckResult.Stop;
  }
  // Failures are unreachable by this route, so it is OK to load.
  return CheckResult.Ok;
}

export function respondForHtmlBundle(self: DevServer, html: Pinned<RefPtr<Pinned<Route>>>, req: Gc<Ref<Any>>, resp: Pinned<Reply>): void {
  if (!isAllowedDevHost(self, req.value)) {
    hostForbidden(resp);
    return;
  }
  let routeBundleIndex: u32;
  try {
    routeBundleIndex = getOrPutRouteBundle(self, { kind: UnresolvedIndexKind.Html, value: html });
  } catch (e) {
    if (!(e instanceof ThrownRuntimeErrorError)) throw e;
    givenUp();
  }
  const ctx = pinned(
    new RequestEnsureRouteBundledCtx({ kind: ReqOrSavedKind.Req, value: req }, resp, HandlerKind.BundledHtmlPage, routeBundleIndex),
  );
  const rbi = ctx.routeBundleIndex;
  const result = failureOf(() => ensureRouteIsBundled(self, rbi, ctx), ThrownJsError);
  if (!!(result instanceof ThrownJsError)) {
    if (result instanceof ThrownJsError && (result.error === JsError.Thrown || result.error === JsError.Terminated)) {
      const err = result.error;
      // This is the dev server's entry from Bun.serve's static-route
      // trampoline (`StaticRouteLike`, which otherwise never enters
      // JS): what bundling left pending is folded at this boundary.
      fold(new ThrownJsError(err));
    } else {
      givenUp();
    }
  }
}

export function getOrPutRouteBundle(self: DevServer, route: UnresolvedIndex): u32 {
  let x: Aim<u32 | null>;
  if (route.kind === UnresolvedIndexKind.Framework) {
    const routeIndex = route.value;
    const route2 = self.router.routePtrMut(routeIndex);
    x = new ToBundleOfRouterRoute(route2);
  } else {
    const html = route.value;
    x = new ToDevServerIdOfRoute(html.value);
  }
  const bundleIndex: u32 | null = aimed(x);
  if (bundleIndex !== null) return bundleIndex;
  // A file delivers its html to one route bundle only: a route `server.reload()` re-registers reuses it.
  if (route.kind === UnresolvedIndexKind.Html) {
    const html = route.value;
    const file = self.graphs.client.bundledFiles.get(html.value.bundle.value.path);
    const existing = file !== null ? file.htmlRouteBundleIndex : null;
    if (existing !== null) {
      html.value.devServerId = existing as u32 | null;
      return existing;
    }
  }
  const bundleIndex2 = genericIndexInit<u32>(self.routeBundles.length);
  self.routeBundles.reserve(1);
  let data: Data;
  if (route.kind === UnresolvedIndexKind.Framework) {
    const routeIndex = route.value;
    data = {
      kind: DataKind.Framework,
      value: new Framework(
        routeIndex,
        /* cachedModuleList */ Optional.empty().moved(),
        /* cachedClientBundleUrl */ Optional.empty().moved(),
        /* cachedCssFileArray */ Optional.empty().moved(),
      ),
    };
  } else {
    const html = route.value;
    const incrementalGraphIndex = self.graphs.insertStaleExtra(html.value.bundle.value.path, Graph.Client, RouteKind.Route);
    const at = genericIndexGet<u32>(incrementalGraphIndex);
    const file = self.graphs.client.bundledFiles.inner.valuesMut()[at];
    file.htmlRouteBundleIndex = bundleIndex2;
    const htmlBundle = html.clone_2(refCountRcAssertValid_HtmlBundleRoute2, refCountRcRef_HtmlBundleRoute2);
    data = {
      kind: DataKind.Html,
      value: new Html(
        htmlBundle.moved(),
        /* bundledFile */ incrementalGraphIndex,
        /* scriptInjectionOffset */ null,
        /* bundledHtmlText */ null,
        /* cachedResponse */ null,
      ),
    };
  }
  const buf = zeros(4);
  randBytes(buf);
  self.routeBundles.push(
    new RouteBundle(
      /* serverState */ State.Unqueued,
      data,
      /* clientBundle */ null,
      /* clientScriptGeneration */ load32(buf, 0),
      /* activeViewers */ 0,
    ),
  );
  aim<u32 | null>(x, bundleIndex2);
  return bundleIndex2;
}

export function routeToBundleIndexSlow(self: DevServer, pattern: Bytes): u32 | null {
  const room = MatchedParams.default();
  const matched = self.router.matchSlow(pattern, room);
  if (matched !== null) {
    const result: u32 = unfailing(
      () => getOrPutRouteBundle(self, { kind: UnresolvedIndexKind.Framework, value: matched }),
      ThrownRuntimeErrorError,
    );
    return result;
  }
  const html = self.htmlRouter.get(pattern);
  if (html !== null) {
    try {
      const result: u32 = unfailing(
        () => getOrPutRouteBundle(self, { kind: UnresolvedIndexKind.Html, value: html }),
        ThrownRuntimeErrorError,
      );
      return result;
    } finally {
      html.drop(OfHtmlBundleRoute);
    }
  }
  return null;
}

export class HTMLRouter implements Value {
  constructor(
    readonly map: Inline<Pinned<StringHashMap<Pinned<RefPtr<Pinned<Route>>>, Vec<Pinned<RefPtr<Pinned<Route>>>>, typeof OfBytes3>>>,
    /** If a catch-all route exists, it is not stored in map, but here. */
    public fallback: Pinned<RefPtr<Pinned<Route>>> | null,
  ) {}

  moved(): HTMLRouter {
    return new HTMLRouter(this.map.moved(), this.fallback);
  }

  become(this: Pinned<HTMLRouter>, other: HTMLRouter): void {
    this.map.become(other.map);
    this.fallback = other.fallback;
  }

  static empty(): Pinned<HTMLRouter> {
    return new HTMLRouter(StringHashMap.new(OfBytes3), null);
  }

  get(this: Pinned<HTMLRouter>, path: Bytes): Pinned<RefPtr<Pinned<Route>>> | null {
    const refPtr = this.map.inner.get(path) ?? this.fallback;
    return refPtr !== null ? refPtr.clone_2(refCountRcAssertValid_HtmlBundleRoute2, refCountRcRef_HtmlBundleRoute2) : null;
  }

  put(this: Pinned<HTMLRouter>, path: Bytes, route: Pinned<RefPtr<Pinned<Route>>>): void {
    let routeLives = true;
    try {
      if (isText(path, "/*")) {
        routeLives = false;
        const old = this.fallback;
        if (old !== null) old.drop(OfHtmlBundleRoute);
        this.fallback = route;
      } else {
        routeLives = false;
        this.map.putRefPtr(path, route);
      }
      return;
    } finally {
      if (routeLives) route.drop(OfHtmlBundleRoute);
    }
  }

  clear(this: Pinned<HTMLRouter>): void {
    "use inline";
    this.map.inner.clear_3();
    const old = this.fallback;
    if (old !== null) old.drop(OfHtmlBundleRoute);
    this.fallback = null;
  }
}

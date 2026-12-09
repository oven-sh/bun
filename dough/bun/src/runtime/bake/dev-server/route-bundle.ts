"use on demand";
import { zeros } from "../../../../rust/buf.ts";
import type { Bytes } from "../../../../rust/bytes.ts";
import { Ref, unreachable } from "../../../../rust/core.ts";
import { load32, u64, wrapU64 } from "dough";
import type { Optional } from "../../../jsc/strong.ts";
import { randBytes } from "../../../model/boringssl-sys.ts";
import type { RefPtr } from "../../../ptr/index.ts";
import type { Key, SourceMapStore } from "./source-map-store.ts";
import type { Route } from "../../server/htmlbundle.ts";
import { StaticRoute } from "../../server/static-route.ts";

export const enum State {
  Unqueued,
  Bundling,
  DeferredToNextBundle,
  PossibleBundlingFailures,
  Loaded,
}

export class Framework implements Value {
  constructor(
    readonly routeIndex: u32,
    readonly cachedModuleList: Inline<Pinned<Optional>>,
    readonly cachedClientBundleUrl: Inline<Pinned<Optional>>,
    readonly cachedCssFileArray: Inline<Pinned<Optional>>,
  ) {}
}

export class Html implements Value {
  constructor(
    /** Ref taken in `getOrPutRouteBundle`. */
    readonly htmlBundle: Inline<Pinned<RefPtr<Pinned<Route>>>>,
    readonly bundledFile: u32,
    public scriptInjectionOffset: u32 | null,
    public bundledHtmlText: Bytes | null,
    /**
     * The rendered page, built on first request. The `StaticRoute::on*`
     * handlers take their own ref per in-flight response, so the route may
     * outlive this handle.
     */
    public cachedResponse: Pinned<RefPtr<Pinned<StaticRoute>>> | null,
  ) {}
}

export const enum DataKind {
  Framework,
  Html,
}
export type Data =
  { readonly kind: DataKind.Framework; readonly value: Pinned<Framework> } | { readonly kind: DataKind.Html; readonly value: Pinned<Html> };

/** What a route's client bundle is traced from. */
export const enum TraceRootKind {
  Framework,
  Html,
}
export type TraceRoot =
  { readonly kind: TraceRootKind.Framework; readonly value: u32 } | { readonly kind: TraceRootKind.Html; readonly value: u32 };

/** `Html` payload accessor (asserts active variant). */
export function dataHtml(self: Data): Pinned<Html> {
  "use inline";
  if (self.kind === DataKind.Html) return self.value;
  unreachable();
}

export function dataHtmlMut(self: Ref<Data>): Pinned<Html> {
  "use inline";
  const x = self.value;
  if (x.kind === DataKind.Html) return x.value;
  unreachable();
}

export const enum UnresolvedIndexKind {
  Framework,
  /**
   * `getOrPutRouteBundle` writes `devServerId` back through this and
   * takes its own ref when stored.
   */
  Html,
}
export type UnresolvedIndex =
  | { readonly kind: UnresolvedIndexKind.Framework; readonly value: u32 }
  | { readonly kind: UnresolvedIndexKind.Html; readonly value: Pinned<RefPtr<Pinned<Route>>> };

export class RouteBundle implements Value {
  constructor(
    public serverState: State,
    public data: Data,
    /** The route's client-side script, built on first request. */
    public clientBundle: Pinned<RefPtr<Pinned<StaticRoute>>> | null,
    public clientScriptGeneration: u32,
    public activeViewers: u32,
  ) {}

  /**
   * Note: takes `&mut SourceMapStore` rather than `&mut DevServer` —
   * only `dev.sourceMaps` is touched, and the two keystone
   * `DevServer` structs (`devServer::DevServer`)
   * both expose that field but cannot be named here without a cycle.
   */
  invalidateClientBundle(this: Pinned<RouteBundle>, sourceMaps: SourceMapStore): void {
    let kept: Pinned<RefPtr<Pinned<StaticRoute>>> | null | null = null;
    let holds: boolean;
    try {
      const old = this.clientBundle;
      this.clientBundle = null;
      kept = old;
      holds = old !== null;
    } finally {
      if (kept !== null) {
        if (kept !== null) kept.drop(StaticRoute);
      }
    }
    if (holds) sourceMaps.unref(this.sourceMapId());
    const buf = zeros(4);
    randBytes(buf);
    this.clientScriptGeneration = load32(buf, 0);
    const data = this.data;
    if (data.kind === DataKind.Framework) {
      data.value.cachedClientBundleUrl.clearWithoutDeallocation();
      return;
    }
    const html = data.value;
    const old = html.cachedResponse;
    if (old !== null) old.drop(StaticRoute);
    html.cachedResponse = null;
  }

  sourceMapId(this: Pinned<RouteBundle>): Key {
    return wrapU64(u64(this.clientScriptGeneration) << 32n);
  }
}

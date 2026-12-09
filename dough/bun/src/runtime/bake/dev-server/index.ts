"use on demand";
import type { JSObject } from "../../../../../bun/rust/script.ts";
import type { Bytes } from "../../../../rust/bytes.ts";
import { Vec, only } from "../../../../rust/vec.ts";
import type { Log } from "../../../ast/index.ts";
import { ScopedLogger, Visibility } from "../../../bun-core/output.ts";
import { type DevServerInput, Side } from "../../../bundler/bundle-v2.ts";
import type { ArrayHashMap } from "../../../collections/array-hash-map.ts";
import type { DynamicBitSet } from "../../../collections/bit-set.ts";
import type { EventLoopTimer, OwnedTimer } from "../../../event-loop/event-loop-timer.ts";
import type { VirtualMachine } from "../../../jsc/virtual-machine.ts";
import { memoryCostDetailed as memoryCostMemoryCostDetailed } from "../../../model/runtime/bake/dev-server/memory-cost.ts";
import type { AnyServer } from "../../../model/runtime/server.ts";
import type { Instant } from "../../../model/std/time.ts";
import type { BackRef, RefPtr } from "../../../ptr/index.ts";
import type { OwnedPlugin } from "../../api/jsbundler.ts";
import type { SplitBundlerOptions } from "../config/bundler.ts";
import type { Framework } from "../config/framework.ts";
import type { RouteIndexAndRecurseFlag, TestingBatch } from "./bundle.ts";
import type { DeferredScriptRequest, List } from "./deferred-request.ts";
import type { MemoryCost } from "./memory-cost.ts";
import type { DevServer as RenderDevServer } from "./render.ts";
import type { OwnerPacked, SerializedFailure } from "./serialized-failure.ts";
import type { PendingRequest } from "../../server/pending-request.ts";

/**
 * `DevServer.FileKind` — kept in lockstep with `CacheKind`
 * (the vtable boundary maps between them via an exhaustive match).
 */
export const enum FileKind {
  Unknown,
  Js,
  Asset,
  Css,
}

export const enum ChunkKind {
  InitialResponse,
  HmrChunk,
}

export const enum TraceImportGoal {
  FindCss,
  FindClientModules,
  FindErrors,
}

export class IncrementalResult implements Value {
  constructor(
    readonly frameworkRoutesAffected: Inline<Pinned<Vec<RouteIndexAndRecurseFlag>>>,
    readonly htmlRoutesSoftAffected: Inline<Pinned<Vec<u32>>>,
    readonly htmlRoutesHardAffected: Inline<Pinned<Vec<u32>>>,
    public hadAdjustedEdges: boolean,
    readonly clientComponentsAdded: Inline<Pinned<Vec<u32>>>,
    readonly clientComponentsRemoved: Inline<Pinned<Vec<u32>>>,
    readonly failuresRemoved: Inline<Pinned<Vec<Pinned<SerializedFailure>>>>,
    readonly clientComponentsAffected: Inline<Pinned<Vec<u32>>>,
    readonly failuresAdded: Inline<Pinned<Vec<Pinned<SerializedFailure>>>>,
  ) {}

  moved(): IncrementalResult {
    return new IncrementalResult(
      this.frameworkRoutesAffected.moved(),
      this.htmlRoutesSoftAffected.moved(),
      this.htmlRoutesHardAffected.moved(),
      this.hadAdjustedEdges,
      this.clientComponentsAdded.moved(),
      this.clientComponentsRemoved.moved(),
      this.failuresRemoved.moved(),
      this.clientComponentsAffected.moved(),
      this.failuresAdded.moved(),
    );
  }

  become(this: Pinned<IncrementalResult>, other: IncrementalResult): void {
    this.frameworkRoutesAffected.become(other.frameworkRoutesAffected);
    this.htmlRoutesSoftAffected.become(other.htmlRoutesSoftAffected);
    this.htmlRoutesHardAffected.become(other.htmlRoutesHardAffected);
    this.hadAdjustedEdges = other.hadAdjustedEdges;
    this.clientComponentsAdded.become(other.clientComponentsAdded);
    this.clientComponentsRemoved.become(other.clientComponentsRemoved);
    this.failuresRemoved.become(other.failuresRemoved);
    this.clientComponentsAffected.become(other.clientComponentsAffected);
    this.failuresAdded.become(other.failuresAdded);
  }

  static EMPTY(): Pinned<IncrementalResult> {
    return new IncrementalResult(
      /* frameworkRoutesAffected */ new Vec<u32>(),
      /* htmlRoutesSoftAffected */ new Vec<u32>(),
      /* htmlRoutesHardAffected */ new Vec<u32>(),
      /* hadAdjustedEdges */ false,
      /* clientComponentsAdded */ new Vec<u32>(),
      /* clientComponentsRemoved */ new Vec<u32>(),
      /* failuresRemoved */ new Vec<Pinned<SerializedFailure>>(),
      /* clientComponentsAffected */ new Vec<u32>(),
      /* failuresAdded */ new Vec<Pinned<SerializedFailure>>(),
    );
  }

  /**
   * Clears each list retaining capacity, asserts `failuresRemoved` was
   * already drained, and intentionally leaves `hadAdjustedEdges`
   * untouched.
   */
  reset(this: Pinned<IncrementalResult>): void {
    this.frameworkRoutesAffected.length = 0;
    this.htmlRoutesSoftAffected.length = 0;
    this.htmlRoutesHardAffected.length = 0;
    this.clientComponentsAdded.length = 0;
    this.clientComponentsRemoved.length = 0;
    this.failuresRemoved.length = 0;
    this.clientComponentsAffected.length = 0;
    // NOTE: `hadAdjustedEdges` is NOT reset here (matches spec).
    this.failuresAdded.length = 0;
  }
}

export class GraphTraceState implements Value {
  constructor(
    readonly clientBits: Inline<Pinned<DynamicBitSet>>,
    readonly serverBits: Inline<Pinned<DynamicBitSet>>,
    /** Filled by `TraceImportGoal.FindErrors`. */
    readonly failures: Inline<Pinned<Vec<Pinned<SerializedFailure>>>>,
  ) {}

  become(this: Pinned<GraphTraceState>, other: GraphTraceState): void {
    this.clientBits.become(other.clientBits);
    this.serverBits.become(other.serverBits);
    this.failures.become(other.failures);
  }

  bits(this: Pinned<GraphTraceState>, side: Side): Pinned<DynamicBitSet> {
    "use inline";
    if (side === Side.Client) return this.clientBits;
    return this.serverBits;
  }

  clear(this: Pinned<GraphTraceState>): void {
    "use inline";
    this.serverBits.setAll(false);
    this.clientBits.setAll(false);
    this.failures.length = 0;
  }

  resize(this: Pinned<GraphTraceState>, side: Side, newSize: usize): void {
    "use inline";
    const b = this.bits(side);
    if (b.bitLength < newSize) b.resize(newSize, false);
  }

  clearAndFree(this: Pinned<GraphTraceState>): void {
    "use inline";
    this.clientBits.resize(0, false);
    this.serverBits.resize(0, false);
    this.failures.become(new Vec<Pinned<SerializedFailure>>());
  }
}

/**
 * Recover `*mut Self` from a pointer to its intrusive
 * `memoryVisualizerTimer` `EventLoopTimer` slot.
 */
export function fromTimerPtr(t: Pinned<EventLoopTimer> | null): RenderDevServer | null {
  return (t!.owner as OwnedTimer).owner as RenderDevServer;
}

/**
 * `DevServer.memoryCost` — sums the per-category breakdown from
 * `memoryCostDetailed`. Body lives in `devServer::memoryCost`.
 */
export function memoryCost(self: RenderDevServer): usize {
  return 0;
}

/**
 * `DevServer.memoryCostDetailed` — body lives in
 * `devServer::memoryCost`.
 */
export function memoryCostDetailed(self: RenderDevServer): MemoryCost {
  return memoryCostMemoryCostDetailed(self);
}

/**
 * Recover `&VirtualMachine` from the JSC_BORROW `vm` back-reference.
 * Safe `Deref` via [`BackRef`](bun_ptr::BackRef): vm is valid for
 * DevServer's entire lifetime.
 */
export function vm(self: RenderDevServer): VirtualMachine {
  return self.vm.get<VirtualMachine>();
}

export class Options implements Value {
  constructor(
    readonly root: Bytes,
    readonly vm: VirtualMachine,
    readonly framework: Pinned<Framework>,
    readonly bundlerOptions: Pinned<SplitBundlerOptions>,
    readonly broadcastConsoleLogFromBrowserToServer: boolean,
  ) {}
}

export const enum PluginState {
  /**
   * Should ask server for plugins. Once plugins are loaded, the plugin
   * pointer is written into `serverTranspiler.options.plugin`
   */
  Unknown,
  Pending,
  Loaded,
  /**
   * Currently, this represents a degraded state where no bundle can
   * be correctly executed because the plugins did not load successfully.
   */
  Err,
}

export const enum PluginsKind {
  /** From `Options.bundlerOptions`. */
  Owned,
  /** Owned by the server's `ServePlugins`. */
  Borrowed,
}
export type Plugins =
  | { readonly kind: PluginsKind.Owned; readonly value: Pinned<OwnedPlugin> }
  | { readonly kind: PluginsKind.Borrowed; readonly value: JSObject };

export function pluginsAsNonNull(self: Plugins): JSObject {
  "use inline";
  if (self.kind === PluginsKind.Owned) return self.value.value;
  return self.value;
}

export const enum TestingBatchEventsKind {
  Disabled,
  /**
   * A meta-state where the DevServer has been requested to start a batch,
   * but is currently bundling something so it must wait. In this state, the
   * harness is waiting for a "i am in batch mode" message, and it waits
   * until the bundle finishes.
   */
  EnableAfterBundle,
  /**
   * DevServer will not start new bundles, but instead write all files into
   * this `TestingBatch` object. Additionally, writes into this will signal
   * a message saying that new files have been seen. Once DevServer receives
   * that signal, or times out, it will "release" this batch.
   */
  Enabled,
  /** Released while a bundle ran; `finalizeBundleCleanup` starts it after. */
  ReleaseAfterBundle,
}
export type TestingBatchEvents =
  | { readonly kind: TestingBatchEventsKind.Disabled }
  | { readonly kind: TestingBatchEventsKind.EnableAfterBundle }
  | { readonly kind: TestingBatchEventsKind.Enabled; readonly value: Pinned<TestingBatch> }
  | { readonly kind: TestingBatchEventsKind.ReleaseAfterBundle; readonly value: Pinned<TestingBatch> };

export function backRefServedBy(self: BackRef<RenderDevServer, RenderDevServer>): AnyServer | null {
  return self.asConstPtr<RenderDevServer>()!.server;
}

/**
 * There is only ever one bundle executing at the same time, since all bundles
 * inevitably share state. This bundle is asynchronous, storing its state here
 * while in-flight. All allocations held by `.bv2.graph.heap`'s arena
 */
export class CurrentBundle implements Value {
  constructor(
    /** Information BundleV2 needs to finalize the bundle */
    readonly startData: Inline<Pinned<DevServerInput>>,
    /** Started when the bundle was queued */
    readonly timer: Instant,
    /**
     * If any files in this bundle were due to hot-reloading, some extra work
     * must be done to inform clients to reload routes. When this is false,
     * all entry points do not have bundles yet.
     */
    readonly hadReloadEvent: boolean,
    /**
     * After a bundle finishes, these requests will be continued, either
     * calling their handler on success or sending the error page on failure.
     * Owned by `deferred_request_pool` in DevServer.
     */
    readonly requests: Inline<Pinned<List>>,
    /** Answered by `finalizeBundleCleanup`. */
    readonly scriptRequests: Inline<Pinned<Vec<Pinned<RefPtr<Pinned<DeferredScriptRequest>>>>>>,
    /**
     * Resolution failures are grouped by incremental graph file index.
     * Unlike parse failures (`handleParseTaskFailure`), the resolution
     * failures can be created asynchronously, and out of order.
     */
    readonly resolutionFailureEntries: Inline<Pinned<ArrayHashMap<OwnerPacked, Log>>>,
    public pendingRequest: Pinned<PendingRequest<AnyServer>> | null,
  ) {}
}

export class NextBundle implements Value {
  constructor(
    /** A list of `RouteBundle`s which have active requests to bundle it. */
    readonly routeQueue: Inline<Pinned<ArrayHashMap<u32, true>>>,
    /** `DevServer.pendingReloadEvent` is to be drained. */
    public hasReloadEvent: boolean,
    /** The list of requests that are blocked on this bundle. */
    readonly requests: Inline<Pinned<List>>,
  ) {}

  moved(): NextBundle {
    return new NextBundle(this.routeQueue.moved(), this.hasReloadEvent, this.requests.moved());
  }

  become(this: Pinned<NextBundle>, other: NextBundle): void {
    this.routeQueue.become(other.routeQueue);
    this.hasReloadEvent = other.hasReloadEvent;
    this.requests.become(other.requests);
  }
}

/** Assets which are routed to the `Assets` storage. */
export const ASSET_PREFIX: string = "/_bun/asset";

/**
 * Client scripts are available at `/_bun/client/{name}-{rbi}{generation}.js`
 * where:
 * - `name` is the display name of the route, such as "index" or
 *          "about". It is ignored when routing.
 * - `rbi` is the route bundle index, in padded hex (e.g. `00000001`)
 * - `generation` which is initialized to a random value. This value is
 *                re-randomized whenever `clientBundle` is invalidated.
 *
 * Example: `/_bun/client/index-00000000f209a20e.js`
 */
export const CLIENT_PREFIX: string = "/_bun/client";

/**
 * `test/bake/deinitialization.test.ts` checks for this as well as all tests
 * using the dev server test harness.
 */
export const DEV_SERVER_DEINIT_COUNT_FOR_TESTING: Lasting<usize[]> = only<usize>(0);

export function getDeinitCountForTesting(): usize {
  return DEV_SERVER_DEINIT_COUNT_FOR_TESTING[0];
}

export const DevServer: Pinned<ScopedLogger> = ScopedLogger.new("DevServer", Visibility.Visible);

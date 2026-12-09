"use on demand";
import type { JSObject } from "../../../../../bun/rust/script.ts";
import { Buf, listed } from "../../../../rust/buf.ts";
import type { Bytes } from "../../../../rust/bytes.ts";
import { unfailing } from "../../../../rust/core.ts";
import { aim, aimed, boxed } from "../../../../rust/pointers.ts";
import { nanoseconds } from "../../../../rust/system.ts";
import { makeOnce } from "../../../../rust/threads.ts";
import { Vec, pinned, roomy } from "../../../../rust/vec.ts";
import { bitOf, catchUp, u64 } from "dough";
import type { Log } from "../../../ast/index.ts";
import { handleOom2 } from "../../../bun-core/global.ts";
import type { CoreString } from "../../../bun-core/string/index.ts";
import { genericIndexGet, genericIndexInit } from "../../../bun-core/util.ts";
import {
  BakeOptions,
  BundleV2,
  type DevServerInput,
  EntryPointList as BundleV2EntryPointList,
  Graph,
  Side,
  sideGraph,
} from "../../../bundler/bundle-v2.ts";
import { ThrownBundlerErrorError } from "../../../bundler/error.ts";
import { ArrayHashMap, AutoContext, StringArrayHashMap } from "../../../collections/array-hash-map.ts";
import { dropBundleV2, dropPlugins } from "../../../common/members.ts";
import { byExtension } from "../../../http-types/mime-type.ts";
import { startFromBakeDevServer } from "../../../model/bundler/bundle-v2.ts";
import { cloneUtf8 } from "../../../model/core/string.ts";
import { anyEventLoopJs } from "../../../model/event-loop/any-event-loop.ts";
import { bunFrontendDevServerAgentNotifyBundleStart } from "../../../model/runtime/bake/dev-server/inspector-agent.ts";
import type { Instant } from "../../../model/std/time.ts";
import type { Path } from "../../../paths/index.ts";
import { type RefPtr } from "../../../ptr/index.ts";
import { replaceAssetPath } from "./assets.ts";
import { bundlerHandle } from "./bundler-vtable.ts";
import { type DeferredScriptRequest, List, handlerFail } from "./deferred-request.ts";
import { publish } from "./hmr-socket.ts";
import { processReloadEvents } from "./hot-reload-event.ts";
import { CurrentBundle, FileKind, PluginState, type Plugins, PluginsKind, pluginsAsNonNull, vm } from "./index.ts";
import { inspector } from "./inspector-agent.ts";
import { dropCurrentBundle } from "./members.ts";
import { HmrTopic, MessageId } from "./protocol.ts";
import type { DevServer } from "./render.ts";
import { DataKind, type RouteBundle, State } from "./route-bundle.ts";
import {
  type OpaqueFileIdOrOptional,
  OpaqueFileIdOrOptionalKind,
  clientPageFiles,
  fromOpaqueFileId,
  opaqueFileIdOrOptionalFrom,
} from "./router-glue.ts";
import type { OwnerPacked } from "./serialized-failure.ts";
import { ThrownRuntimeErrorError, errorFromBundlerErrorError } from "../../error.ts";
import { PendingRequest } from "../../server/pending-request.ts";
import type { BlobAny } from "../../webcore/blob.ts";
import { POOL, create } from "../../../threading/work-pool.ts";
import { Opcode } from "../../../websocket/frame.ts";

const RELEASE_TESTING_BATCH_TABLE: Bytes = listed([MessageId.TestingWatchSynchronization, 2]);

export function appendRouteEntryPointsIfNotStale(devServer: DevServer, entryPoints: Pinned<EntryPointList>, rbi: u32): void {
  const serverFileNames = devServer.graphs.server.bundledFiles.inner.getKeys();
  const clientFileNames = devServer.graphs.client.bundledFiles.inner.getKeys();
  // Build a list of all files that have not yet been bundled.
  // Note: split borrow — `routeBundlePtr`/`typePtr` are `&mut self`;
  // index `routeBundles`/`types` immutably so the SoA key slices above stay live.
  const data = devServer.routeBundles.room[genericIndexGet<u32>(rbi)].data;
  if (data.kind === DataKind.Framework) {
    const bundle = data.value;
    let route = devServer.router.routePtr(bundle.routeIndex);
    const routerType = devServer.router.typePtrConst(route.type);
    const { serverFile: rtServerFile, clientFile: rtClientFile } = routerType;
    appendOpaqueEntryPoint_ServerOpaqueFileIdOrOptional(devServer, serverFileNames, entryPoints, {
      kind: OpaqueFileIdOrOptionalKind.Id,
      value: rtServerFile,
    });
    appendOpaqueEntryPoint(devServer, clientFileNames, entryPoints, rtClientFile, Side.Client);
    appendOpaqueEntryPoint(devServer, serverFileNames, entryPoints, route.filePage, Side.Server);
    appendOpaqueEntryPoint(devServer, serverFileNames, entryPoints, route.fileLayout, Side.Server);
    for (;;) {
      const parentIndex = route.parent;
      if (parentIndex === null) break;
      route = devServer.router.routePtr(parentIndex);
      appendOpaqueEntryPoint(devServer, serverFileNames, entryPoints, route.fileLayout, Side.Server);
    }
    // A router whose pages also run in the browser: the same files, in the client graph.
    const self = clientPageFiles(devServer, bundle.routeIndex);
    const page = self.page;
    const all: Lasting<Bytes[]> = page !== null ? [page] : [];
    const bytess = self.layouts.all();
    for (const path of all) {
      const index = devServer.graphs.client.getFileIndex(path);
      const stale = index !== null ? devServer.graphs.client.staleFiles.isSet(genericIndexGet<u32>(index)) : true;
      if (stale) entryPoints.appendJs(path, Graph.Client);
    }
    for (const path of bytess) {
      const index = devServer.graphs.client.getFileIndex(path);
      const stale = index !== null ? devServer.graphs.client.staleFiles.isSet(genericIndexGet<u32>(index)) : true;
      if (stale) entryPoints.appendJs(path, Graph.Client);
    }
  } else {
    const html = data.value;
    entryPoints.appendHtml(html.htmlBundle.value.bundle.value.path);
  }
  const map = devServer.hasTailwindPluginHack;
  if (map !== null) {
    for (const absPath of map.getKeys()) {
      const file = devServer.graphs.client.bundledFiles.get(absPath);
      if (file === null) continue;
      if (file.kind === FileKind.Css) unfailing(() => entryPoints.appendCss(absPath), ThrownRuntimeErrorError);
    }
  }
}

export type Flags = u8;

export function isFileCached(self: DevServer, path: Bytes, side: Graph): FileKind | null {
  // Barrel files with deferred records must always be re-parsed.
  if (self.barrelFilesWithDeferrals.containsKey(path)) return null;
  // The server and SSR graphs share one record per file. Only a JS record tracks which graph bundled it.
  if (side === Graph.Client) {
    const g = self.graphs.client;
    const index = g.bundledFiles.getIndex(path);
    if (index === null) return null;
    if (g.staleFiles.isSet(index)) return null;
    const file = g.getFileByIndex(genericIndexInit(index));
    return file.kind;
  }
  const g = self.graphs.server;
  const index = g.bundledFiles.getIndex(path);
  if (index === null) return null;
  if (g.staleFiles.isSet(index)) return null;
  const file = g.getFileByIndex(genericIndexInit(index));
  if (!(file.kind !== FileKind.Js || ((side as Graph) === Graph.Ssr ? file.isSsr : file.isRsc))) return null;
  return file.kind;
}

function appendOpaqueEntryPoint<SIDE extends Exact<Side>>(
  self: DevServer,
  fileNames: Lasting<Bytes[]>,
  entryPoints: Pinned<EntryPointList>,
  optionalId: u32 | null,
  side: SIDE,
): void {
  const o = opaqueFileIdOrOptionalFrom(optionalId);
  let file: u32;
  if (o.kind === OpaqueFileIdOrOptionalKind.Optional) {
    const o2 = o.value;
    if (o2 !== null) file = o2;
    else return;
  } else {
    file = o.value;
  }
  const fileIndex = fromOpaqueFileId(file);
  const stale =
    side === Side.Server
      ? self.graphs.server.staleFiles.isSet(genericIndexGet<u32>(fileIndex))
      : self.graphs.client.staleFiles.isSet(genericIndexGet<u32>(fileIndex));
  if (stale) entryPoints.appendJs(fileNames[genericIndexGet<u32>(fileIndex)], sideGraph(side));
}

function appendOpaqueEntryPoint_ServerOpaqueFileIdOrOptional(
  self: DevServer,
  fileNames: Lasting<Bytes[]>,
  entryPoints: Pinned<EntryPointList>,
  optionalId: OpaqueFileIdOrOptional,
): void {
  let file: u32;
  if (optionalId.kind === OpaqueFileIdOrOptionalKind.Optional) {
    const o = optionalId.value;
    if (o !== null) file = o;
    else return;
  } else {
    file = optionalId.value;
  }
  const fileIndex = fromOpaqueFileId(file);
  const stale = self.graphs.server.staleFiles.isSet(genericIndexGet<u32>(fileIndex));
  if (stale) entryPoints.appendJs(fileNames[genericIndexGet<u32>(fileIndex)], sideGraph(Side.Server));
}

export function routeBundlePtr(self: DevServer, idx: u32): Pinned<RouteBundle> {
  return self.routeBundles.room[genericIndexGet<u32>(idx)];
}

export type RouteIndexAndRecurseFlag = u32;

export function newRouteIndexAndRecurseFlag(routeIndex: u32, shouldRecurseWhenVisiting: boolean): RouteIndexAndRecurseFlag {
  "use inline";
  return ((genericIndexGet<u32>(routeIndex) & 0x7fffffff) | (bitOf(shouldRecurseWhenVisiting) << 31)) >>> 0;
}

export function routeIndexAndRecurseFlagRouteIndex(self: RouteIndexAndRecurseFlag): u32 {
  return genericIndexInit<u32>(self & 0x7fffffff);
}

export function routeIndexAndRecurseFlagShouldRecurseWhenVisiting(self: RouteIndexAndRecurseFlag): boolean {
  return self >>> 31 !== 0;
}

/** Bake needs to specify which graph (client/server/ssr) each entry point is. */
export class EntryPointList implements Value {
  constructor(readonly set: Inline<Pinned<StringArrayHashMap<Flags, Buf>>>) {}

  moved(): EntryPointList {
    return new EntryPointList(this.set.moved());
  }

  become(this: Pinned<EntryPointList>, other: EntryPointList): void {
    this.set.become(other.set);
  }

  static default(): Pinned<EntryPointList> {
    return new EntryPointList(StringArrayHashMap.default2_2());
  }

  static empty(): Pinned<EntryPointList> {
    return EntryPointList.default();
  }

  appendJs(this: Pinned<EntryPointList>, absPath: Bytes, side: Graph): void {
    let flags: Flags;
    switch (side) {
      case Graph.Server:
        flags = FLAGS_SERVER;
        break;
      case Graph.Client:
        flags = FLAGS_CLIENT;
        break;
      default:
        flags = FLAGS_SSR;
        break;
    }
    this.append(absPath, flags);
  }

  appendCss(this: Pinned<EntryPointList>, absPath: Bytes): void {
    this.append(absPath, FLAGS_CLIENT | FLAGS_CSS);
  }

  /** The html file of a route: an import attribute or a bunfig `[loader]` entry may have made it html. */
  appendHtml(this: Pinned<EntryPointList>, absPath: Bytes): void {
    this.append(absPath, FLAGS_CLIENT | FLAGS_HTML);
  }

  /** Deduplictes requests to bundle the same file twice. */
  append(this: Pinned<EntryPointList>, absPath: Bytes, flags: Flags): void {
    "use inline";
    const gop = pinned(this.set.getOrPutFlags(absPath));
    if (gop.foundExisting) {
      const to = gop.valuePtr;
      aim<u8>(to, aimed<u8>(to) | flags);
    } else {
      aim<u8>(gop.valuePtr, flags);
    }
  }
}

export function putOrOverwriteAsset(self: DevServer, path: Pinned<Path>, contents: BlobAny, contentHash: u64): void {
  replaceAssetPath(self, path.text, contents, byExtension(path.getName().extWithoutLeadingDot()), contentHash);
}

export function onPluginsResolved(self: DevServer, plugins: JSObject): void {
  "use inline";
  const next: Plugins = { kind: PluginsKind.Borrowed, value: plugins };
  const old = self.plugins;
  if (old !== null) dropPlugins(old);
  self.plugins = next;
  self.pluginState = PluginState.Loaded;
  startNextBundleIfPresent(self);
}

export function onPluginsRejected(self: DevServer): void {
  self.pluginState = PluginState.Err;
  // Completing the last request on a stopped server frees `self`, so count as a pending request until the end.
  const server = self.server;
  const pending = server !== null ? PendingRequest.new(server) : null;
  try {
    for (let item = self.nextBundle.requests.popFirst(); item !== null; item = self.nextBundle.requests.popFirst()) {
      handlerFail(item.slot().value.takeHandler());
    }
    // Reset these routes so their next request gets the plugin error.
    for (const routeBundleIndex of self.nextBundle.routeQueue.getKeys()) {
      self.routeBundles.room[genericIndexGet<u32>(routeBundleIndex)].serverState = State.Unqueued as State;
    }
    self.nextBundle.routeQueue.clearRetainingCapacity();
    // TODO: allow recovery from this state
    return;
  } finally {
    if (pending !== null) pending.drop();
  }
}

export class TestingBatch implements Value {
  constructor(
    /** Keys are borrowed. */
    readonly entryPoints: Inline<Pinned<EntryPointList>>,
  ) {}

  static default(): Pinned<TestingBatch> {
    "use inline";
    return new TestingBatch(EntryPointList.default().moved());
  }

  static empty(): Pinned<TestingBatch> {
    "use inline";
    return new TestingBatch(EntryPointList.empty().moved());
  }

  append(this: Pinned<TestingBatch>, entryPoints: Pinned<EntryPointList>): void {
    const all = entryPoints.set.inner.getKeys();
    const valuesBytes = entryPoints.set.inner.getValuesBytes();
    const count = Math.min(all.length, valuesBytes.length);
    for (let i = 0; i < count; i++) {
      const k = all[i];
      const v = valuesBytes[i];
      this.entryPoints.append(k, v);
    }
  }
}

export function startAsyncBundle(self: DevServer, entryPoints: Pinned<EntryPointList>, hadReloadEvent: boolean, timer: Instant): void {
  "use noinline";
  self.log.clearAndFree();
  // Notify inspector about bundle start
  const agent = inspector(self);
  if (agent !== null) {
    const triggerFiles = pinned(roomy<CoreString>(entryPoints.set.inner.len()));
    for (const key of entryPoints.set.inner.getKeys()) triggerFiles.push(cloneUtf8(key));
    bunFrontendDevServerAgentNotifyBundleStart(agent, self.inspectorServerId, triggerFiles.all());
  }
  self.graphs.incrementalResult.reset();
  const server = self.server;
  const pendingRequest = server !== null ? PendingRequest.new(server) : null;
  let pendingRequestLives = true;
  try {
    // Boxed so its address is stable: `bv2.graph.heap: &'static Arena`
    // borrows it (self-ref via `CurrentBundle`, see Note on
    // `CurrentBundle.bv2`).
    // Borrows `heap`, so AST nodes built during bundle setup
    // live exactly as long as the bundle. The `AstAllocState` is taken
    // into `CurrentBundle` on success and recycled on error paths.
    // The bundler stores
    // `Option<NonNull<AnyEventLoop>>`. Park the value in `heap`
    // — bumpalo chunks are heap-allocated, so the address is stable across
    // the move of `heap` into `bv2.graph.heap` and lives exactly as long
    // as `bv2`.
    const box = boxed(anyEventLoopJs(vm(self).eventLoopPtr()));
    const ssr = self.ssrTranspiler;
    const ssrTranspiler = ssr !== null ? ssr : null;
    const serverTranspiler = self.serverTranspiler;
    const clientTranspiler = self.clientTranspiler;
    const framework = serverTranspiler.options.framework;
    const plugins = self.plugins;
    const x = new BakeOptions(framework!, clientTranspiler, ssrTranspiler, plugins !== null ? pluginsAsNonNull(plugins) : null);
    makeOnce(POOL, 0, () => {
      create();
      return true;
    });
    catchUp();
    const bv = BundleV2.init(serverTranspiler, x, box, true);
    let bv2Lives = true;
    try {
      bv.bunWatcher = self.bunWatcher.value;
      bv.asynchronous = true;
      bv.devServer = bundlerHandle(self);
      self.graphs.client.reset();
      self.graphs.server.reset();
      // LAYERING: `EntryPointList` is the TYPE_ONLY
      // mirror of this file's `EntryPointList` (moved down so `bun_bundler`
      // can name it without depending on `bun_runtime`). Convert by value —
      // both `Flags` are `#[repr(transparent)] u8` with identical bit layout.
      let startData: Pinned<DevServerInput>;
      try {
        const bt = pinned(BundleV2EntryPointList.empty());
        const all = entryPoints.set.inner.keys.all();
        const count = Math.min(all.length, entryPoints.set.inner.values.length);
        for (let i = 0; i < count; i++) {
          const k = all[i];
          const v = entryPoints.set.inner.values.room[i];
          // End the AST scope and move its state into the bundle so the small
          // `AstVec`s built during setup stay alive until the bundle completes.
          bt.set.put(k, v);
          handleOom2(true);
        }
        startData = startFromBakeDevServer(bv, bt);
      } catch (e) {
        if (!(e instanceof ThrownBundlerErrorError)) throw e;
        throw new ThrownRuntimeErrorError(errorFromBundlerErrorError(e.error));
      }
      bv2Lives = false;
      const old = pinned(self.nextBundle.requests.moved());
      self.nextBundle.requests.become(List.default());
      pendingRequestLives = false;
      const next = pinned(
        new CurrentBundle(
          startData.moved(),
          timer,
          hadReloadEvent,
          /* requests */ old.moved(),
          /* scriptRequests */ new Vec<Pinned<RefPtr<Pinned<DeferredScriptRequest>>>>(),
          /* resolutionFailureEntries */ ArrayHashMap.default2<OwnerPacked, Log, AutoContext, typeof AutoContext>(AutoContext),
          pendingRequest,
        ),
      );
      const oldCurrentBundle = self.currentBundle;
      if (oldCurrentBundle !== null) dropCurrentBundle(oldCurrentBundle);
      self.currentBundle = next;
      self.nextBundle.routeQueue.clearRetainingCapacity();
      return;
    } finally {
      if (bv2Lives) dropBundleV2(bv);
    }
  } finally {
    if (pendingRequestLives) {
      if (pendingRequest !== null) pendingRequest.drop();
    }
  }
}

/** Bundle the files a testing batch collected, or report an empty batch. */
export function releaseTestingBatch(self: DevServer, batch: Pinned<TestingBatch>): void {
  if (batch.entryPoints.set.inner.count() === 0) {
    publish(self, HmrTopic.TestingWatchSynchronization, RELEASE_TESTING_BATCH_TABLE, Opcode.Binary);
    return;
  }
  // bun.handleOom(err) — Rust aborts on OOM by default
  unfailing(() => startAsyncBundle(self, batch.entryPoints, true, nanoseconds(true)), ThrownRuntimeErrorError);
}

export function startNextBundleIfPresent(self: DevServer): void {
  // Clear the current bundle
  // If there were pending requests, begin another bundle.
  if (self.nextBundle.hasReloadEvent || self.nextBundle.requests.getFirst() !== null) {
    const entryPoints = EntryPointList.empty();
    const isReload = self.nextBundle.hasReloadEvent;
    self.nextBundle.hasReloadEvent = false;
    const timer = isReload ? processReloadEvents(self, entryPoints) : nanoseconds(true);
    // Note: iterate by index — `routeBundlePtr` /
    // `appendRouteEntryPointsIfNotStale` need `&mut self`,
    // conflicting with the `keys()` iterator borrow.
    const end = self.nextBundle.routeQueue.len();
    for (let i = 0; i < end; i++) {
      const routeBundleIndex = self.nextBundle.routeQueue.getKeys()[i];
      const rb = routeBundlePtr(self, routeBundleIndex);
      rb.serverState = State.Bundling;
      unfailing(() => appendRouteEntryPointsIfNotStale(self, entryPoints, routeBundleIndex), ThrownRuntimeErrorError);
    }
    // The bundle that just finished may have already bundled every file in the queued framework
    // routes. Waiting requests are only answered when a bundle finishes, so bundle their pages again.
    if (entryPoints.set.inner.isEmpty()) {
      const end = self.nextBundle.routeQueue.len();
      for (let i = 0; i < end; i++) {
        const routeBundleIndex = self.nextBundle.routeQueue.getKeys()[i];
        const data = self.routeBundles.room[genericIndexGet<u32>(routeBundleIndex)].data;
        if (data.kind === DataKind.Framework) {
          const bundle = data.value;
          const route = self.router.routePtr(bundle.routeIndex);
          const file = route.filePage ?? self.router.typePtrConst(route.type).serverFile;
          const fileIndex = fromOpaqueFileId(file);
          self.graphs.server.staleFiles.set(genericIndexGet<u32>(fileIndex));
        }
        unfailing(() => appendRouteEntryPointsIfNotStale(self, entryPoints, routeBundleIndex), ThrownRuntimeErrorError);
      }
    }
    if (!entryPoints.set.inner.isEmpty()) unfailing(() => startAsyncBundle(self, entryPoints, isReload, timer), ThrownRuntimeErrorError);
    self.nextBundle.routeQueue.clearRetainingCapacity();
  }
}

const FLAGS_CLIENT: Flags = 1 << 0;

/** When this is set, also set CLIENT */
const FLAGS_CSS: Flags = 1 << 3;

/** The html file of a route. When this is set, also set CLIENT */
const FLAGS_HTML: Flags = 1 << 4;

const FLAGS_SERVER: Flags = 1 << 1;

const FLAGS_SSR: Flags = 1 << 2;

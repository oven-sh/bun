"use on demand";
import type { Any } from "../../../../bun/rust/script.ts";
import { Buf, bytesOf64 } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, isSame, isText, kept, lower } from "../../../rust/bytes.ts";
import { Ref, caught, failureOf, unreachable } from "../../../rust/core.ts";
import { displayed, formatted, u32OfFloat } from "../../../rust/formatting.ts";
import { i32OfFloat } from "../../../rust/integers.ts";
import { bitsIn, boxed } from "../../../rust/pointers.ts";
import { mappedBytes } from "../../../rust/rare.ts";
import { arrayOver, bytesIn, callInternal, functionOf, isTrue, listOf, numberOf } from "../../../rust/script.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { latin1, letters } from "dough";
import {
  AnyRouteKind,
  DevServerOptions as Options,
  FromJSOptions,
  GetOrStartLoadResultKind,
  HmrSocket,
  OfHtmlBundleRoute,
  PluginState,
  ServePlugins,
  ServerConfig,
  StaticRoute,
  ThrownRuntimeErrorError,
  developmentOptionIsHmrEnabled,
  init,
  reportPagesHiddenByServerRoutes,
  virtualMachineGet,
  vm,
} from "../../ahead.ts";
import { formatJsonStringUtf8, jsonFormatterUTF8OptionsDefault } from "../../bun-core/fmt.ts";
import { JsError, ThrownJsError, handleOom_UnitRuntimeErrorError } from "../../bun-core/global.ts";
import type { CoreString } from "../../bun-core/string/index.ts";
import { genericIndexInit, zBoxAsBytes, zBoxAsZstr } from "../../bun-core/util.ts";
import { dropDevServer, dropStaticRouteEntry, dropUserOptions } from "../../common/members.ts";
import { CONTEXT_ID_NONE, type ContextId } from "../../event-loop/concurrent-task.ts";
import { type Method, methodAsStr } from "../../http-types/method.ts";
import { type Optional, OptionalKind } from "../../http-types/mime-type.ts";
import { jsValueIsEmptyOrUndefinedOrNull } from "../../jsc/jsvalue.ts";
import { uuidFmt, uuidInitWith } from "../../jsc/uuid.ts";
import type { VirtualMachine } from "../../jsc/virtual-machine.ts";
import { flush } from "../core/output.ts";
import { cloneUtf8 } from "../core/string.ts";
import { toJsHostCall } from "../jsc/host-fn.ts";
import { JSVALUE_UNDEFINED, type JSValue, jsValueAny, jsValueOf } from "../jsc/js-value.ts";
import { forgetWorker } from "./api/js-bundle-completion-task/bundle-thread.ts";
import { Request } from "./webcore/request.ts";
import { requestMethod, requestUrl } from "../uws-sys/request.ts";
import { Body, type Reply, anyResponseTo } from "../uws-sys/response.ts";
import {
  BackRef,
  type RefPtr,
  newJsCell,
  newJsCell3,
  refCountRcAssertValid_HtmlBundleRoute2,
  refCountRcRef_HtmlBundleRoute2,
  refPtrClone_HtmlBundleRoute,
  refPtrClone_StaticRoute,
  refPtrDrop_ServePlugins,
} from "../../ptr/index.ts";
import type { OwnedPlugin } from "../../runtime/api/jsbundler.ts";
import { SplitBundlerOptions } from "../../runtime/bake/config/bundler.ts";
import { Framework } from "../../runtime/bake/config/framework.ts";
import { ErrorReportRequest } from "../../runtime/bake/dev-server/error-report-request.ts";
import {
  UnrefSourceMapRequest,
  hostForbidden,
  isAllowedDevHost,
  isAllowedDevOrigin,
  notFound,
  onAssetRequest,
  onJsRequest,
  onRequest,
  onSrcRequest,
  originForbidden,
} from "../../runtime/bake/dev-server/http.ts";
import type { DevServer } from "../../runtime/bake/dev-server/render.ts";
import { fold } from "../../runtime/dispatch.ts";
import type { SavedRequestUnion } from "../../runtime/server/index.ts";
import type { AnyRoute, GetOrStartLoadResult, ServePluginsCallback } from "../../runtime/server/server-body.ts";
import { SendStatus } from "../../uws-sys/index.ts";
import { type AnyRequest, AnyRequestKind } from "../../uws-sys/request.ts";
import { type Event, EventKind } from "../../uws-sys/web-socket.ts";
import { Opcode } from "../../websocket/frame.ts";
import { hash as wyhashHash } from "../../wyhash/index.ts";

class Pages implements Value {
  constructor(
    public site: Any,
    readonly config: Inline<Pinned<ServerConfig>>,
    public plugins: Pinned<RefPtr<ServePlugins>> | null,
    public devServer: DevServer | null,
  ) {}
}

export class SavedRequest implements Value {
  constructor(
    readonly request: BackRef<Request, Request>,
    readonly ctx: Pinned<Reply>,
    readonly response: Pinned<Reply>,
  ) {}
}

function handler(run: (a: Gc<Ref<Any>>, b: Pinned<Reply>) => void): Any {
  return functionOf(given => {
    const box = boxed(given[0]);
    run(box, anyResponseTo(given[0]));
    flush();
    return undefined;
  });
}

function route(path: Bytes, method: string, run: (a: Gc<Ref<Any>>, b: Pinned<Reply>) => void): Any {
  "use inline";
  return listOf([latin1(path), latin1(bytesOf(method)), handler(run)]);
}

function upgrade(dev: DevServer, req: Ref<Any>, resp: Pinned<Reply>): void {
  const socket: Pinned<HmrSocket> | null = HmrSocket.new(dev);
  dev.activeWebsocketConnections.insertMaybeHmrSocket(socket, true);
  const tell = functionOf(given => {
    const message = bytesIn(given[1]);
    const event: Event =
      message !== null
        ? { kind: EventKind.Message, first: message, second: Opcode.Binary }
        : message === null && isTrue(given[1])
          ? { kind: EventKind.Open }
          : { kind: EventKind.Close };
    HmrSocket.onEvent(socket, given[0], event);
    return undefined;
  });
  if (!isTrue(callInternal("upgradePage", [req.value, resp.exchange, tell]))) dev.activeWebsocketConnections.removeMaybeHmrSocket(socket);
}

function describeWorkspace(dev: DevServer, given: Ref<Any>, resp: Pinned<Reply>): void {
  const hash = (of: Bytes): Bytes => bytesOf64(wyhashHash(mappedBytes(of, lower).bytes()));
  const main = hash(vm(dev).getMain() ?? NOTHING);
  const root = hash(dev.graphs.root);
  const all = pinned(new Buf());
  all.reserve(16);
  for (let i = 0; i < 16; i++) all.push(i < 8 ? main[i] : root[i - 8]);
  const uuid = uuidInitWith(all.bytes());
  const root2 = formatJsonStringUtf8(dev.graphs.root, jsonFormatterUTF8OptionsDefault());
  resp.writeHeader(letters("Content-Type"), letters("application/json"));
  resp.end(bytesOf(`{ "workspace": { "root": ${displayed(root2)}, "uuid": "${formatted(f => uuidFmt(uuid, f))}" } }`), false);
}

export class AnyServer implements Value {
  constructor(readonly value: Pinned<Pages>) {}

  /** What changes the options, and what ends it */
  static open(site: Any, options: Any): JSValue {
    const how = new FromJSOptions(
      /* allowBakeConfig */ true,
      /* mayStartDevelopmentServer */ true,
      /* previousFetch */ false,
      /* previousRoutes */ false,
    );
    const config = ServerConfig.fromJs(jsValueOf(options), how);
    const this_ = new AnyServer(new Pages(site, config.moved(), newJsCell3(null, refPtrDrop_ServePlugins), null));
    this_.initDevServer();
    this_.reloadStaticRoutes();
    const change = functionOf(given =>
      jsValueAny(
        toJsHostCall(() => {
          this_.change(given[0]);
          return JSVALUE_UNDEFINED;
        }),
      ),
    );
    const end = functionOf(given => {
      const old = this_.value.devServer;
      this_.value.devServer = null;
      if (old !== null) dropDevServer(old);
      const oldPlugins = this_.value.plugins;
      this_.value.plugins = null;
      if (oldPlugins !== null) oldPlugins.drop(ServePlugins);
      forgetWorker();
      const config = this_.value.config;
      for (const item of config.staticRoutes.drain(0, config.staticRoutes.length).all()) dropStaticRouteEntry(item);
      this_.value.site = undefined;
      return undefined;
    });
    return jsValueOf(listOf([change, end]));
  }

  initDevServer(): void {
    const config = this.value.config;
    const bake = config.bake;
    if (bake === null) return;
    const swap = bake.bundlerOptions.pluginSetup.trySwap();
    let pending: [Pinned<OwnedPlugin>, JSValue] | null;
    if (swap !== null) {
      const f = (setup: JSValue): [Pinned<OwnedPlugin>, JSValue] | null => {
        const old = bake.bundlerOptions.plugin;
        bake.bundlerOptions.plugin = null;
        if (old === null) return null;
        return [old, setup];
      };
      pending = f(swap);
    } else {
      pending = null;
    }
    let x2Lives = true;
    try {
      const root = zBoxAsZstr(bake.root);
      const vm = virtualMachineGet();
      const old = pinned(bake.framework.moved());
      bake.framework.become(Framework.default());
      const bakeOld = pinned(bake.bundlerOptions.moved());
      bake.bundlerOptions.become(SplitBundlerOptions.default());
      const dev = init(
        new Options(root, vm, /* framework */ old, /* bundlerOptions */ bakeOld, config.broadcastConsoleLogFromBrowserToServerForBake),
      );
      let devLives = true;
      try {
        dev.inspectorServerId = this.inspectorServerId();
        if (pending !== null) {
          const [plugin, setup] = pending;
          x2Lives = false;
          dev.pluginState = PluginState.Pending;
          const plugins = ServePlugins.initPending(plugin, setup, this);
          const old = this.value.plugins;
          this.value.plugins = plugins;
          if (old !== null) old.drop(ServePlugins);
        }
        devLives = false;
        const old = this.value.devServer;
        this.value.devServer = dev;
        if (old !== null) dropDevServer(old);
        return;
      } finally {
        if (devLives) dropDevServer(dev);
      }
    } finally {
      if (x2Lives && pending !== null) pending[0].drop();
    }
  }

  change(options: Any): void {
    const how = new FromJSOptions(
      /* allowBakeConfig */ false,
      /* mayStartDevelopmentServer */ false,
      /* previousFetch */ true,
      /* previousRoutes */ true,
    );
    const new_ = ServerConfig.fromJs(jsValueOf(options), how);
    let newPartLives = true;
    try {
      const config = this.value.config;
      if (
        this.value.devServer === null &&
        developmentOptionIsHmrEnabled(config.development) &&
        !config.http2 &&
        !config.http3 &&
        config.takeDevServerOptionsFrom(new_)
      ) {
        try {
          this.initDevServer();
        } catch (e) {
          if (!(e instanceof ThrownJsError)) throw e;
          config.dropDevServerOptions();
          throw new ThrownJsError(e.error);
        }
      }
      const dev = this.devServerMut();
      if (dev !== null) {
        dev.htmlRouter.clear();
        const old = dev.htmlRouter.fallback;
        if (old !== null) old.drop(OfHtmlBundleRoute);
        dev.htmlRouter.fallback = null;
      }
      const adopted = pinned(new Vec<[Bytes, Pinned<RefPtr<Pinned<StaticRoute>>>]>());
      let adoptedLives = true;
      try {
        for (const part of new_.staticRoutes.all()) {
          for (const staticRoute of config.staticRoutes.all()) {
            const partNew = part.route;
            const old = staticRoute.route;
            if (partNew.kind === AnyRouteKind.Html && old.kind === AnyRouteKind.Html) {
              const partNewNew = partNew.value;
              const old2 = old.value;
              adopted.add(partNewNew.value.adoptAssets(old2.value).all());
            }
          }
        }
        adoptedLives = false;
        const bytess = adopted.all();
        for (const [path, route] of bytess) {
          new_.appendStaticRoute(path, { kind: AnyRouteKind.Static, value: route }, { kind: OptionalKind.Any });
        }
        if (!jsValueIsEmptyOrUndefinedOrNull(new_.onRequest)) config.onRequest = new_.onRequest;
        newPartLives = false;
        const next = new_.staticRoutes;
        for (const staticRoute of config.staticRoutes.all()) dropStaticRouteEntry(staticRoute);
        config.staticRoutes.become(next);
        if (new_.hadRoutesObject) config.userRoutesToBuild.become(new_.userRoutesToBuild);
        this.reloadStaticRoutes();
        return;
      } finally {
        if (adoptedLives) {
          for (const item of adopted.all()) item[1].drop(StaticRoute);
        }
      }
    } finally {
      if (newPartLives) {
        for (const staticRoute of new_.staticRoutes.all()) dropStaticRouteEntry(staticRoute);
      }
      if (new_.bake !== null) dropUserOptions(new_.bake);
    }
  }

  addFixed<
    T extends { setServer(server: AnyServer): void },
    TClass extends {
      staticRouteLikeOnHeadRequest(self: Pinned<RefPtr<T>>, req: AnyRequest, resp: Pinned<Reply>): void;
      staticRouteLikeOnRequest(self: Pinned<RefPtr<T>>, req: AnyRequest, resp: Pinned<Reply>): void;
      rcDeref(this_: T | null): void;
    },
  >(
    all: Pinned<Vec<Any>>,
    it: Pinned<RefPtr<T>>,
    path: Bytes,
    method: Optional,
    classOfT: TClass,
    clone: (refPtr: Pinned<RefPtr<T>>) => Pinned<RefPtr<T>>,
  ): void {
    it.value.setServer(this);
    const add = (method2: string): void => {
      const it2 = clone(it);
      all.push(
        route(path, method2, (req, resp) => {
          const isHead = isText(requestMethod(req.value), "head");
          const req2: AnyRequest = { kind: AnyRequestKind.H1, value: req };
          if (isHead) {
            classOfT.staticRouteLikeOnHeadRequest(clone(it2), req2, resp);
            return;
          }
          classOfT.staticRouteLikeOnRequest(clone(it2), req2, resp);
        }),
      );
      return;
    };
    if (method.kind === OptionalKind.Any) {
      add("");
      return;
    }
    const set = method.value;
    for (const item of bitsIn(set).map(x => x as Method)) add(methodAsStr(item));
  }

  addOwn(
    all: Pinned<Vec<Any>>,
    path: Bytes,
    method: string,
    checksOrigin: boolean,
    run: (a: DevServer, b: Gc<Ref<Any>>, c: Pinned<Reply>) => void,
  ): void {
    all.push(
      route(path, method, (req, resp) => {
        const dev = this.devServerMut();
        if (dev === null) {
          notFound(resp);
          return;
        }
        if (!isAllowedDevHost(dev, req.value)) {
          if (method === "LOCAL") this.onRequest(req, resp);
          else hostForbidden(resp);
          return;
        }
        if (checksOrigin && !isAllowedDevOrigin(req.value)) {
          originForbidden(resp);
          return;
        }
        run(dev, req, resp);
      }),
    );
  }

  reloadStaticRoutes(): void {
    this.value.config.normalizeStaticRoutesList();
    const config = this.config();
    const vm = this.vm();
    const all = pinned(new Vec<Any>());
    for (const entry of config.staticRoutes.all()) {
      const route = entry.route;
      if (route.kind === AnyRouteKind.Static) {
        this.addFixed(all, route.value, entry.path, entry.method, StaticRoute, refPtrClone_StaticRoute);
      } else if (route.kind === AnyRouteKind.Html) {
        const it = route.value;
        this.addFixed(all, it, entry.path, entry.method, OfHtmlBundleRoute, refPtrClone_HtmlBundleRoute);
        const dev = this.devServerMut();
        if (dev !== null) {
          handleOom_UnitRuntimeErrorError(
            failureOf(
              () => dev.htmlRouter.put(entry.path, it.clone_2(refCountRcAssertValid_HtmlBundleRoute2, refCountRcRef_HtmlBundleRoute2)),
              ThrownRuntimeErrorError,
            ),
          );
        }
      }
    }
    const servePlugins = vm.transpiler.options.servePlugins;
    const bytess: Lasting<Bytes[]> | null = servePlugins !== null ? servePlugins.map(x => kept(x)) : null;
    const names: Lasting<Bytes[]> = bytess !== null ? bytess : [];
    if (this.value.plugins === null && (names.length !== 0 || vm.bakeConfigPlugins.has())) {
      const plugins = ServePlugins.init(names);
      this.value.plugins = plugins;
    }
    const dev = this.devServerMut();
    if (dev !== null) {
      dev.server = this;
      reportPagesHiddenByServerRoutes(dev);
      this.addOwn(all, letters("/_bun/client/:route"), "GET", false, (dev, req, resp) => {
        onJsRequest(dev, req, resp);
      });
      this.addOwn(all, letters("/_bun/asset/:asset"), "GET", false, (dev, req, resp) => {
        onAssetRequest(dev, req, resp);
      });
      this.addOwn(all, letters("/_bun/src/*"), "GET", false, (dev, req, resp) => {
        onSrcRequest(dev, req, resp);
      });
      this.addOwn(all, letters("/_bun/report_error"), "POST", true, (dev, req, resp) => {
        ErrorReportRequest.run(dev, req, pinned(new Body(resp)));
      });
      this.addOwn(all, letters("/_bun/unref"), "POST", true, (dev, req, resp) => {
        UnrefSourceMapRequest.run(dev, req, pinned(new Body(resp)));
      });
      this.addOwn(all, letters("/_bun"), "", false, (given, given2, resp) => {
        notFound(resp);
      });
      this.addOwn(all, letters("/_bun/hmr"), "UPGRADE", true, (a, b, c) => {
        upgrade(a, b, c);
      });
      if (dev.framework.fileSystemRouterTypes.length !== 0) {
        this.addOwn(all, letters("/*"), "", false, (dev, req, resp) => {
          fold(failureOf(() => onRequest(dev, req, resp), ThrownJsError));
        });
      }
      if (config.allowHot && config.enableChromeDevtoolsAutomaticWorkspaceFolders) {
        this.addOwn(all, letters("/.well-known/appspecific/com.chrome.devtools.json"), "LOCAL", false, (a, b, c) => {
          describeWorkspace(a, b, c);
        });
      }
    }
    callInternal("setPages", [this.value.site, listOf(all.all())]);
  }

  vm(): VirtualMachine {
    "use inline";
    return virtualMachineGet();
  }

  contextId(): ContextId {
    return CONTEXT_ID_NONE;
  }

  config(): Pinned<ServerConfig> {
    return this.value.config;
  }

  hasRoute(path: Bytes): boolean {
    return (
      this.config()
        .userRoutesToBuild.all()
        .some(x => isSame(zBoxAsBytes(x.route.path), path)) ||
      this.config()
        .staticRoutes.all()
        .some(x => isSame(x.path, path))
    );
  }

  inspectorServerId(): i32 {
    const virtualmachine = this.vm();
    return genericIndexInit<i32>(
      virtualmachine.debugger_ !== null ? i32OfFloat(numberOf(callInternal("numberOfPages", [this.value.site]))) : 0,
    );
  }

  onPendingRequest(): void {
    callInternal("holdForPages", [this.value.site, true]);
  }

  onRequestComplete(): void {
    callInternal("holdForPages", [this.value.site, false]);
  }

  onRequest(req: Ref<Any>, given: Pinned<Reply>): void {
    callInternal("passOnPage", [req.value]);
  }

  numSubscribers(topic: Bytes): u32 {
    "use inline";
    return u32OfFloat(numberOf(callInternal("listenersToPages", [this.value.site, latin1(topic)])));
  }

  publish(topic: Bytes, message: Bytes, given: Opcode, given2: boolean): SendStatus {
    "use inline";
    callInternal("publishToPages", [this.value.site, latin1(topic), arrayOver(message)]);
    return SendStatus.Success;
  }

  prepareAndSaveJsRequestContext(req: Ref<Any>, response: Pinned<Reply>, given: Method | null): SavedRequest | null {
    callInternal("countPage", [req.value]);
    const request = new Request(newJsCell<CoreString>(cloneUtf8(requestUrl(req.value))));
    return new SavedRequest(BackRef.new(request), response, response);
  }

  onSavedRequest(
    given: SavedRequestUnion,
    resp: Pinned<Reply>,
    callback: JSValue,
    more: [JSValue, JSValue, JSValue, JSValue, JSValue],
  ): void {
    resp.clearAborted();
    callInternal("renderPage", [
      resp.exchange,
      jsValueAny(callback),
      listOf([jsValueAny(more[0]), jsValueAny(more[1]), jsValueAny(more[2]), jsValueAny(more[3]), jsValueAny(more[4])]),
    ]);
  }

  devServerMut(): DevServer | null {
    return this.value.devServer;
  }

  getOrLoadPlugins(callback: ServePluginsCallback): GetOrStartLoadResult {
    const plugins = this.value.plugins;
    if (plugins === null) return { kind: GetOrStartLoadResultKind.Ready, value: null };
    const result = caught(() => ServePlugins.getOrStartLoad(plugins, callback, this), ThrownJsError);
    if (!(result instanceof ThrownJsError)) return result;
    if (result instanceof ThrownJsError && result.error === JsError.OutOfMemory) unreachable();
    return { kind: GetOrStartLoadResultKind.Err };
  }

  appendStaticRoute(path: Bytes, route: AnyRoute, method: Optional): void {
    this.value.config.appendStaticRoute(path, route, method);
  }
}

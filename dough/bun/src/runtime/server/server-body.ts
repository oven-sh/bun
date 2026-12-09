"use on demand";
import type { JSObject } from "../../../../bun/rust/script.ts";
import { Buf } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { failureOf, unreachable } from "../../../rust/core.ts";
import { type Aim, Ptr } from "../../../rust/pointers.ts";
import { absent } from "../../../rust/system.ts";
import { Vec, pinned, roomy, vecOf } from "../../../rust/vec.ts";
import { ch, letters } from "dough";
import { ThrownJsError, handleOom_UnitRuntimeErrorError } from "../../bun-core/global.ts";
import { errGeneric } from "../../bun-core/output.ts";
import { contains, immutableEndsWith, immutableIndexOfChar } from "../../bun-core/string/immutable.ts";
import { type CoreString, type Utf8Bytes, Utf8BytesKind, stringViewFromBytes } from "../../bun-core/string/index.ts";
import { refFromJs } from "../../codegen/generated-bindgen-bun-runtime.ts";
import {
  type AutoHashContext,
  type HashMap,
  type MapEntry,
  MapEntryKind,
  type OfAutoHashContext10,
  autoHashContextCtxEql_PtrHTMLBundle,
} from "../../collections/zig-hash-map.ts";
import { anyPromiseAsValue, anyPromiseResult, anyPromiseStatus } from "../../jsc/any-promise.ts";
import { createUtf8ForJs, toJsArray } from "../../jsc/bun-string-jsc.ts";
import { fromJsHostCall } from "../../jsc/host-fn.ts";
import { jsGlobalObjectThrowInvalidArguments, jsGlobalObjectTryTakeException } from "../../jsc/jsglobal-object.ts";
import { Status, Strong } from "../../jsc/jspromise.ts";
import {
  jsValueArrayIterator,
  jsValueAsAnyPromise,
  jsValueGet,
  jsValueGetBooleanLoose_U8s9,
  jsValueGetOptionalSlice,
  jsValueIsEmptyOrUndefinedOrNull,
  jsValueIsObject,
  jsValuePush,
  jsValueToError,
} from "../../jsc/jsvalue.ts";
import { BunServe__onRejectPlugins, BunServe__onResolvePlugins } from "../../model/jsc/bindgen/made.ts";
import { bunVm } from "../../model/jsc/js-global-object.ts";
import type { JSValue } from "../../model/jsc/js-value.ts";
import { isRemoved } from "../../model/removable-features/state.ts";
import type { AnyServer } from "../../model/runtime/server.ts";
import { virtualMachineRunErrorHandler } from "../../model/runtime/test-runner.ts";
import { dirnameOrRoot } from "../../paths/index.ts";
import {
  RefPtr,
  deref,
  destroy_ServePlugins,
  refCountRcAssertValid_HtmlBundleRoute2,
  refCountRcRef_HtmlBundleRoute2,
} from "../../ptr/index.ts";
import { FileSystem } from "../../resolver/index.ts";
import { BunPluginTarget, OwnedPlugin, pluginLoadAndResolvePluginsForServe } from "../api/jsbundler.ts";
import { FileSystemRouterType } from "../bake/config/framework.ts";
import { onPluginsRejected, onPluginsResolved } from "../bake/dev-server/bundle.ts";
import { styleFromJs } from "../bake/router/style.ts";
import { ThrownRuntimeErrorError } from "../error.ts";
import { dropPendingRequestRefPtrHtmlBundleRoute } from "../members.ts";
import { type HTMLBundle, OfHtmlBundleRoute, Route } from "./htmlbundle.ts";
import { dropServePluginsState } from "./members.ts";
import { PendingRequestRefPtrHtmlBundleRoute } from "./pending-request.ts";
import { type StaticRouteEntry, dropServerInitContext } from "./server-config.ts";
import type { StaticRoute } from "./static-route.ts";
import { Feature } from "../../trim/removable-features/index.ts";

class ToRefCountOfServePlugins extends Ptr<u32> {
  constructor(private readonly it: ServePlugins) {
    super();
  }

  get(): u32 {
    return this.it.refCount;
  }

  set(x: u32): void {
    this.it.refCount = x;
  }
}

function getPluginOfServePluginsState(servePluginsState: ServePluginsState): Pinned<OwnedPlugin> | null {
  switch (servePluginsState.kind) {
    case ServePluginsStateKind.Pending:
      return servePluginsState.plugin;
    default:
      unreachable();
  }
}

function withPluginOfServePluginsState(servePluginsState: ServePluginsState, value: Pinned<OwnedPlugin> | null): ServePluginsState {
  switch (servePluginsState.kind) {
    case ServePluginsStateKind.Pending:
      return {
        kind: ServePluginsStateKind.Pending,
        plugin: value,
        promise: servePluginsState.promise,
        htmlBundleRoutes: servePluginsState.htmlBundleRoutes,
      };
    default:
      unreachable();
  }
}

/** The route table's ref on each route. */
export const enum AnyRouteKind {
  /** Serve a static file — `"/robots.txt": new Response(...)` */
  Static,
  /** Serve a file from disk */
  File,
  /** Serve a directory tree — `"/static/*": { dir: "./public" }` */
  Directory,
  /** Bundle an HTML import — `import html from "./index.html"; "/": html` */
  Html,
  /** Use file-system routing — `"/*": { dir: …, style: "nextjs-pages" }` */
  FrameworkRouter,
}
export type AnyRoute =
  | { readonly kind: AnyRouteKind.Static; readonly value: Pinned<RefPtr<Pinned<StaticRoute>>> }
  | { readonly kind: AnyRouteKind.File }
  | { readonly kind: AnyRouteKind.Directory }
  | { readonly kind: AnyRouteKind.Html; readonly value: Pinned<RefPtr<Pinned<Route>>> }
  | { readonly kind: AnyRouteKind.FrameworkRouter };

function anyRouteHtmlRouteFromJs(argument: JSValue, initCtx: Pinned<ServerInitContext>): AnyRoute | null {
  const htmlBundle = refFromJs(argument);
  if (htmlBundle !== null) {
    const entry: MapEntry<
      HTMLBundle | null,
      Pinned<RefPtr<Pinned<Route>>>,
      AutoHashContext,
      typeof OfAutoHashContext10
    > = initCtx.dedupeHtmlBundleMap.entry(htmlBundle.asPtr(), autoHashContextCtxEql_PtrHTMLBundle);
    // HashMap aborts on OOM (repo-wide abort-on-OOM policy).
    if (entry.kind === MapEntryKind.Vacant) {
      const v = entry.value;
      const route = Route.init(htmlBundle);
      let routeLives = true;
      try {
        v.insertMaybeHTMLBundle(route.clone_2(refCountRcAssertValid_HtmlBundleRoute2, refCountRcRef_HtmlBundleRoute2));
        routeLives = false;
        return { kind: AnyRouteKind.Html, value: route };
      } finally {
        if (routeLives) route.drop(OfHtmlBundleRoute);
      }
    }
    return {
      kind: AnyRouteKind.Html,
      value: entry.value.get().clone_2(refCountRcAssertValid_HtmlBundleRoute2, refCountRcRef_HtmlBundleRoute2),
    };
  }
  return null;
}

export function anyRouteFromJs(path: Bytes, argument: JSValue, initCtx: Pinned<ServerInitContext>): AnyRoute | null {
  const htmlRoute = anyRouteHtmlRouteFromJs(argument, initCtx);
  if (htmlRoute !== null) return htmlRoute;
  if (jsValueIsObject(argument)) {
    const dir = jsValueGetOptionalSlice(argument, letters("dir"));
    if (dir !== null) {
      if (!immutableEndsWith(path, letters("/*")))
        throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("To mount a directory, make sure the path ends in `/*`"));
      const styleJs = jsValueGet(argument, letters("style"));
      if (styleJs === null) {
        if (immutableIndexOfChar(path, ch(":")) !== null)
          throw new ThrownJsError(
            jsGlobalObjectThrowInvalidArguments("Directory routes do not support :parameters; use a fixed prefix ending in `/*`"),
          );
        if (contains(path, letters("//")))
          throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("Directory route paths cannot contain empty segments"));
        const statCache = jsValueGetBooleanLoose_U8s9(argument, letters("statCache")) ?? true;
        absent("bun_runtime::server::directory_route::create");
      }
      if (initCtx.mayStartDevelopmentServer && isRemoved(Feature.Bundler))
        throw new ThrownJsError(
          jsGlobalObjectThrowInvalidArguments(
            "style: the bundler and the dev server were removed by --trim because your code never calls Bun.build or imports an HTML file",
          ),
        );
      const style = styleFromJs(styleJs);
      // Style impls Drop; `?` drops it on the error path.
      // trim the /*
      const prefix: Utf8Bytes =
        path.length === 2
          ? { kind: Utf8BytesKind.Borrowed, value: letters("/") }
          : { kind: Utf8BytesKind.Owned, value: pinned(Buf.of(path.subarray(0, path.length - 2))) };
      // TODO: customizable framework option.
      initCtx.frameworkRouterList.push(
        new FileSystemRouterType(
          /* root */ dir,
          prefix,
          /* entryClient */ { kind: Utf8BytesKind.Borrowed, value: letters("bun-framework-react/client.tsx") },
          /* entryServer */ { kind: Utf8BytesKind.Borrowed, value: letters("bun-framework-react/server.tsx") },
          /* ignoreUnderscores */ true,
          /* ignoreDirs */ vecOf<Utf8Bytes>([
            { kind: Utf8BytesKind.Borrowed, value: letters("node_modules") },
            { kind: Utf8BytesKind.Borrowed, value: letters(".git") },
          ]),
          /* extensions */ vecOf<Utf8Bytes>([
            { kind: Utf8BytesKind.Borrowed, value: letters(".tsx") },
            { kind: Utf8BytesKind.Borrowed, value: letters(".jsx") },
          ]),
          style,
          /* allowLayouts */ true,
          /* clientPages */ false,
          /* serverExports */ new Vec<Utf8Bytes>(),
        ),
      );
      // `@typeInfo(FrameworkRouter.Type.Index).@"enum".tag_type` → the index newtype's backing-int MAX.
      const limit = 255;
      if (initCtx.frameworkRouterList.length > limit) {
        // `{ dir }` without `style` serves the directory tree
        // verbatim; `{ dir, style }` opts into framework routing.
        throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments(`Too many framework routers. Maximum is ${limit}.`));
      }
      return { kind: AnyRouteKind.FrameworkRouter };
    }
  }
  absent("bun_runtime::server::file_route::from_js");
}

export class ServerInitContext implements Value {
  constructor(
    readonly dedupeHtmlBundleMap: Inline<
      Pinned<HashMap<HTMLBundle | null, Pinned<RefPtr<Pinned<Route>>>, AutoHashContext, typeof OfAutoHashContext10>>
    >,
    readonly frameworkRouterList: Inline<Pinned<Vec<Pinned<FileSystemRouterType>>>>,
    readonly userRoutes: Pinned<Vec<StaticRouteEntry>>,
    readonly mayStartDevelopmentServer: boolean,
  ) {}

  [Symbol.dispose](this: Pinned<ServerInitContext>): void {
    "use inline";
    dropServerInitContext(this);
  }
}

/** State machine to handle loading plugins asynchronously. This structure is not thread-safe. */
export class ServePlugins {
  constructor(
    public state: ServePluginsState,
    public loaded: Pinned<OwnedPlugin> | null,
    /** Server whose DevServer is waiting for the plugins to load. */
    public devServer: AnyServer | null,
    public refCount: u32,
  ) {}

  static refCountRaw(self: ServePlugins | null): Aim<u32> {
    return new ToRefCountOfServePlugins(self!);
  }

  static rcDeref(this_: ServePlugins | null): void {
    "use inline";
    deref<ServePlugins, typeof ServePlugins>(this_, ServePlugins, destroy_ServePlugins);
  }

  static rcRef(this_: ServePlugins | null): void {
    this_!.refCount = (this_!.refCount + 1) >>> 0;
  }

  static init(plugins: Lasting<Bytes[]>): Pinned<RefPtr<ServePlugins>> {
    "use inline";
    return RefPtr.newServePlugins(
      new ServePlugins({ kind: ServePluginsStateKind.Unqueued, value: plugins }, /* loaded */ null, /* devServer */ null, /* refCount */ 1),
    );
  }

  /** `setup` is the pending promise of `plugin`'s `setup()` calls, which the DevServer of `server` waits for. */
  static initPending(plugin: Pinned<OwnedPlugin>, setup: JSValue, server: AnyServer): Pinned<RefPtr<ServePlugins>> {
    let pluginLives = true;
    try {
      const promise = Strong.default();
      promise.set(setup);
      pluginLives = false;
      const this_ = RefPtr.newServePlugins(
        new ServePlugins(
          {
            kind: ServePluginsStateKind.Pending,
            plugin,
            promise,
            htmlBundleRoutes: new Vec<Pinned<PendingRequestRefPtrHtmlBundleRoute>>(),
          },
          /* loaded */ null,
          server,
          /* refCount */ 1,
        ),
      );
      let thisLives = true;
      try {
        setup.withThen(this_.clone(ServePlugins).intoRaw(ServePlugins), BunServe__onResolvePlugins, BunServe__onRejectPlugins);
        thisLives = false;
        return this_;
      } finally {
        if (thisLives) this_.drop(ServePlugins);
      }
    } finally {
      if (pluginLives) plugin.drop();
    }
  }

  static getOrStartLoad(self: Pinned<RefPtr<ServePlugins>>, cb: ServePluginsCallback, server: AnyServer): GetOrStartLoadResult {
    const this_ = self.value;
    // Keeps `this` alive across re-entrant JS in `loadAndResolvePlugins`.
    const thisRef = self.clone(ServePlugins);
    try {
      for (;;) {
        const state = this_.state;
        switch (state.kind) {
          case ServePluginsStateKind.Unqueued:
            break;
          case ServePluginsStateKind.Pending: {
            const htmlBundleRoutes = state.htmlBundleRoutes;
            if (cb.kind === ServePluginsCallbackKind.HtmlBundleRoute) {
              const route = cb.value;
              htmlBundleRoutes.push(
                PendingRequestRefPtrHtmlBundleRoute.new(
                  route.clone_2(refCountRcAssertValid_HtmlBundleRoute2, refCountRcRef_HtmlBundleRoute2),
                ),
              );
            } else {
              // one dev server per server
              this_.devServer = server;
            }
            return { kind: GetOrStartLoadResultKind.Pending };
          }
          case ServePluginsStateKind.Settled: {
            const plugins = this_.loaded;
            return plugins !== null
              ? { kind: GetOrStartLoadResultKind.Ready, value: plugins.value }
              : { kind: GetOrStartLoadResultKind.Err };
          }
        }
        // could jump to any branch if synchronously resolved
        ServePlugins.loadAndResolvePlugins(thisRef);
      }
    } finally {
      thisRef.drop(ServePlugins);
    }
  }

  static loadAndResolvePlugins(self: Pinned<RefPtr<ServePlugins>>): void {
    const state = self.value.state;
    if (state.kind !== ServePluginsStateKind.Unqueued) unreachable();
    const pluginList = state.value;
    const bunfigPath = bunVm().transpiler.options.bunfigPath;
    // With no bunfig.toml, only `bake.config.ts` has plugins: their root is the project.
    const bunfigFolder = bunfigPath.length === 0 ? FileSystem.get().topLevelDir() : dirnameOrRoot(bunfigPath);
    const plugin = OwnedPlugin.new(BunPluginTarget.Browser);
    let pluginLives = true;
    try {
      const bunstringArray = pinned(roomy<CoreString>(pluginList.length));
      for (const rawPlugin of pluginList) bunstringArray.push(stringViewFromBytes(rawPlugin));
      const pluginJsArray = toJsArray(bunstringArray.all());
      // `bun bake`: the plugin objects of `bake.config.ts`, after the names of bunfig.toml.
      const configPlugins = bunVm().bakeConfigPlugins.get();
      if (configPlugins !== null) {
        const iter = jsValueArrayIterator(configPlugins);
        for (let configPlugin = iter.next(); configPlugin !== null; configPlugin = iter.next()) jsValuePush(pluginJsArray, configPlugin);
      }
      const bunfigFolderBunstr = createUtf8ForJs(bunfigFolder);
      const promise = Strong.init();
      const old = self.value.state;
      self.value.state = {
        kind: ServePluginsStateKind.Pending,
        plugin: null,
        promise,
        htmlBundleRoutes: new Vec<Pinned<PendingRequestRefPtrHtmlBundleRoute>>(),
      } as ServePluginsState;
      dropServePluginsState(old);
      const entered = bunVm().enterEventLoopScope();
      let result2: JSValue;
      try {
        result2 = fromJsHostCall(() => pluginLoadAndResolvePluginsForServe(plugin.value, pluginJsArray, bunfigFolderBunstr));
      } finally {
        entered.drop();
      }
      if (self.value.state.kind === ServePluginsStateKind.Pending) {
        pluginLives = false;
        const old = getPluginOfServePluginsState(self.value.state);
        if (old !== null) old.drop();
        self.value.state = withPluginOfServePluginsState(self.value.state, plugin);
      }
      // handle the case where js synchronously throws an error
      const e = jsGlobalObjectTryTakeException();
      if (e !== null) {
        self.value.handleOnReject(e);
        return;
      }
      if (!jsValueIsEmptyOrUndefinedOrNull(result2)) {
        // handle the case where js returns a promise
        const promise = jsValueAsAnyPromise(result2);
        if (promise !== null) {
          switch (anyPromiseStatus(promise)) {
            case Status.Pending: {
              // promise not fulfilled yet
              const promiseValue = anyPromiseAsValue(promise);
              const state = self.value.state;
              if (state.kind === ServePluginsStateKind.Pending) state.promise.set(promiseValue);
              // A ref for the promise reaction, adopted by `onResolvePlugins` or `onRejectPlugins`.
              promiseValue.withThen(self.clone(ServePlugins).intoRaw(ServePlugins), BunServe__onResolvePlugins, BunServe__onRejectPlugins);
              return;
            }
            case Status.Fulfilled:
              self.value.handleOnResolve();
              return;
            default: {
              const value = anyPromiseResult(promise);
              self.value.handleOnReject(value);
              return;
            }
          }
        }
        const e = jsValueToError(result2);
        if (e !== null) self.value.handleOnReject(e);
        else self.value.handleOnResolve();
      }
      return;
    } finally {
      if (pluginLives) plugin.drop();
    }
  }

  handleOnResolve(): void {
    "use noinline";
    const held = this.state;
    this.state = { kind: ServePluginsStateKind.Settled } as ServePluginsState;
    const held2 = held;
    let oldLives = true;
    try {
      if (!(held.kind === ServePluginsStateKind.Pending && held.plugin !== null)) unreachable();
      const plugin = held.plugin;
      const htmlBundleRoutes = held.htmlBundleRoutes;
      oldLives = false;
      let pluginLives = true;
      try {
        let htmlBundleRoutesLives = true;
        try {
          const devServer = this.devServer;
          this.devServer = null;
          // Drop on JscStrong releases the slot.
          if (this.loaded === null) {
            pluginLives = false;
            this.loaded = plugin;
          }
          const loaded = this.loaded.value;
          htmlBundleRoutesLives = false;
          for (const route of htmlBundleRoutes.all()) {
            let routeLives = true;
            try {
              let result: true | ThrownRuntimeErrorError;
              try {
                routeLives = false;
                Route.onPluginsResolved(route, loaded);
                result = true;
              } catch (e) {
                if (!(e instanceof ThrownRuntimeErrorError)) throw e;
                result = e;
              }
              handleOom_UnitRuntimeErrorError(result);
            } finally {
              if (routeLives) dropPendingRequestRefPtrHtmlBundleRoute(route);
            }
          }
          if (devServer !== null) {
            const dev = devServer.devServerMut();
            if (dev !== null) {
              handleOom_UnitRuntimeErrorError(failureOf(() => onPluginsResolved(dev, loaded), ThrownRuntimeErrorError));
              return;
            }
            return;
          }
          return;
        } finally {
          if (htmlBundleRoutesLives) {
            for (const htmlBundleRoute of htmlBundleRoutes.all()) dropPendingRequestRefPtrHtmlBundleRoute(htmlBundleRoute);
          }
        }
      } finally {
        if (pluginLives) plugin.drop();
      }
    } finally {
      if (oldLives) dropServePluginsState(held2);
    }
    unreachable();
  }

  handleOnReject(err: JSValue): void {
    "use noinline";
    const old = this.state;
    this.state = { kind: ServePluginsStateKind.Settled } as ServePluginsState;
    if (old.kind !== ServePluginsStateKind.Pending) unreachable();
    const plugin = old.plugin;
    const htmlBundleRoutes = old.htmlBundleRoutes;
    let pluginLives = true;
    try {
      let htmlBundleRoutesLives = true;
      try {
        const devServer = this.devServer;
        this.devServer = null;
        pluginLives = false;
        if (plugin !== null) plugin.drop();
        // Drop on JscStrong releases the slot.
        htmlBundleRoutesLives = false;
        for (const route of htmlBundleRoutes.all()) {
          using route2: Pinned<PendingRequestRefPtrHtmlBundleRoute> = route;
          handleOom_UnitRuntimeErrorError(failureOf(() => route.value.value.onPluginsRejected(), ThrownRuntimeErrorError));
        }
        if (devServer !== null) {
          const dev = devServer.devServerMut();
          if (dev !== null) handleOom_UnitRuntimeErrorError(failureOf(() => onPluginsRejected(dev), ThrownRuntimeErrorError));
        }
        errGeneric("Failed to load plugins for Bun.serve:");
        virtualMachineRunErrorHandler(bunVm(), err, null);
        return;
      } finally {
        if (htmlBundleRoutesLives) {
          for (const htmlBundleRoute of htmlBundleRoutes.all()) dropPendingRequestRefPtrHtmlBundleRoute(htmlBundleRoute);
        }
      }
    } finally {
      if (pluginLives && plugin !== null) plugin.drop();
    }
  }
}

export const enum ServePluginsStateKind {
  Unqueued,
  Pending,
  /** Loaded, or failed. Error information is not stored as it is already reported. */
  Settled,
}
export type ServePluginsState =
  | { readonly kind: ServePluginsStateKind.Unqueued; readonly value: Lasting<Bytes[]> }
  | {
      readonly kind: ServePluginsStateKind.Pending;
      readonly plugin: Pinned<OwnedPlugin> | null;
      readonly promise: Pinned<Strong>;
      readonly htmlBundleRoutes: Pinned<Vec<Pinned<PendingRequestRefPtrHtmlBundleRoute>>>;
    }
  | { readonly kind: ServePluginsStateKind.Settled };

export const enum GetOrStartLoadResultKind {
  /** None = no plugins, used by server implementation */
  Ready,
  Pending,
  Err,
}
export type GetOrStartLoadResult =
  | { readonly kind: GetOrStartLoadResultKind.Ready; readonly value: JSObject | null }
  | { readonly kind: GetOrStartLoadResultKind.Pending }
  | { readonly kind: GetOrStartLoadResultKind.Err };

export const enum ServePluginsCallbackKind {
  HtmlBundleRoute,
  /** The calling server's DevServer. */
  DevServer,
}
export type ServePluginsCallback =
  | { readonly kind: ServePluginsCallbackKind.HtmlBundleRoute; readonly value: Pinned<RefPtr<Pinned<Route>>> }
  | { readonly kind: ServePluginsCallbackKind.DevServer };

export function onResolvePlugins(pluginsResult: JSValue, context: ServePlugins | null): void {
  "use inline";
  const plugins = RefPtr.fromRaw(context);
  try {
    plugins.value.handleOnResolve();
    return;
  } finally {
    plugins.drop(ServePlugins);
  }
}

export function onRejectPlugins(errorJs: JSValue, context: ServePlugins | null): void {
  "use inline";
  const plugins = RefPtr.fromRaw(context);
  try {
    plugins.value.handleOnReject(errorJs);
    return;
  } finally {
    plugins.drop(ServePlugins);
  }
}

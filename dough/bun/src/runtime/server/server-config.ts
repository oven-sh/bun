"use on demand";
import { Buf, stripPrefix } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, isAsciiDigit, isText, kept } from "../../../rust/bytes.ts";
import { caught } from "../../../rust/core.ts";
import { displayed, numberFract, numberIsFinite, u16OfFloat } from "../../../rust/formatting.ts";
import { addAsUtf8 } from "../../../rust/highway.ts";
import { maxI64 } from "../../../rust/integers.ts";
import { bitsIn } from "../../../rust/pointers.ts";
import { absent } from "../../../rust/system.ts";
import { Vec, pinned, roomy } from "../../../rust/vec.ts";
import { ch, letters, u64, wrapU64 } from "dough";
import { OutOfRangeOptions, ThrownParseIntError, f64TypeName, parseInt, quote } from "../../bun-core/fmt.ts";
import { ThrownJsError, handleOom } from "../../bun-core/global.ts";
import { isAllAscii } from "../../bun-core/index.ts";
import { isIpv6Address } from "../../bun-core/ip-address.ts";
import { order, split, trimLeadingChar } from "../../bun-core/string/immutable.ts";
import { CoreString, utf8BytesSlice } from "../../bun-core/string/index.ts";
import { zBoxAsBytes, zBoxFromBytes } from "../../bun-core/util.ts";
import { StringHashMap } from "../../collections/array-hash-map.ts";
import { sortSliceBy } from "../../collections/index-sort.ts";
import { HashMap, OfAutoHashContext10 } from "../../collections/zig-hash-map.ts";
import { u16TryFromTryFrom, u16TryFromWide } from "../../common/answers.ts";
import { OfBytes3 } from "../../common/manuals.ts";
import {
  dropAnyRoute,
  dropServerConfig,
  dropStaticRouteEntry,
  dropUserOptions,
  dropZigHashMapHashMapPtrHTMLBundleRefPtrHtmlBundleRout2m3fx9,
} from "../../common/members.ts";
import { DotEnvBehavior } from "../../dotenv/env-loader.ts";
import { Method, methodAsStr } from "../../http-types/method.ts";
import { type Optional, OptionalKind } from "../../http-types/mime-type.ts";
import type { SSLConfig } from "../../http/ssl-config.ts";
import { compiledProgram } from "../../jsc/compiled-program.ts";
import {
  jsGlobalObjectProcessEnvIfCreated,
  jsGlobalObjectThrowInvalidArguments,
  jsGlobalObjectThrowRangeError,
  jsGlobalObjectThrowTodo,
} from "../../jsc/jsglobal-object.ts";
import { JSPropertyIteratorOptions } from "../../jsc/jsproperty-iterator.ts";
import { jsTypeIsArray } from "../../jsc/jstype.ts";
import {
  jsValueArrayIterator,
  jsValueGet2,
  jsValueGetBooleanStrict,
  jsValueGetOwn,
  jsValueGetStringish,
  jsValueGetTruthy,
  jsValueIsAnyInt,
  jsValueIsArray,
  jsValueIsCallable,
  jsValueIsFalsey,
  jsValueIsObject,
  jsValueIsString,
  jsValueToBoolean,
  jsValueToInt64,
  jsValueToNumber,
  jsValueToUtf8,
  jsValueWithAsyncContextIfNeeded,
} from "../../jsc/jsvalue.ts";
import { Strong } from "../../jsc/strong.ts";
import type { VirtualMachine } from "../../jsc/virtual-machine.ts";
import { bunVm } from "../../model/jsc/js-global-object.ts";
import { JSPropertyIterator } from "../../model/jsc/js-property-iterator.ts";
import { JSVALUE_FALSE, JSVALUE_ZERO, type JSValue } from "../../model/jsc/js-value.ts";
import { isRemoved } from "../../model/removable-features/state.ts";
import { fromJs } from "../../model/runtime/generated-bindgen/server.ts";
import { FileSystem } from "../../paths/index.ts";
import { SplitBundlerOptions } from "../bake/config/bundler.ts";
import { type FileSystemRouterType, Framework } from "../bake/config/framework.ts";
import { UserOptions } from "../bake/config/index.ts";
import { dropSplitBundlerOptions } from "../members.ts";
import { type AnyRoute, AnyRouteKind, ServerInitContext, anyRouteFromJs } from "./server-body.ts";
import { parsedTlsFromJs } from "../socket/sslconfig.ts";
import { Feature } from "../../trim/removable-features/index.ts";
import { URL } from "../../url/index.ts";
import { Wyhash } from "../../wyhash/index.ts";

const ROUTE_PARAMETER_NAMES: Bytes = letters(
  "Route parameter names cannot start with a number.\n\nIf you run into this, please file an issue and we will add support for it.",
);

const SUPPORT_FOR_DUPLICATE: Bytes = letters(
  "Support for duplicate route parameter names is not yet implemented.\n\nIf you run into this, please file an issue and we will add support for it.",
);

export function dropServerInitContext(serverInitContext: Pinned<ServerInitContext>): void {
  dropZigHashMapHashMapPtrHTMLBundleRefPtrHtmlBundleRout2m3fx9(serverInitContext.dedupeHtmlBundleMap);
}

/** Where a server's `SSL_CTX`s come from. */
const enum ServerTlsKind {
  Off,
  /** The `tls` option. `serverNames` are the entries of a `tls` array after the first, each with a `serverName`. */
  Options,
  /** The context a node:http server built in its constructor. */
  Context,
}
type ServerTls =
  | { readonly kind: ServerTlsKind.Off }
  | { readonly kind: ServerTlsKind.Options; readonly serverNames: Pinned<Vec<Pinned<SSLConfig>>> }
  | { readonly kind: ServerTlsKind.Context };

function serverTlsIsOn(self: ServerTls): boolean {
  return self.kind !== ServerTlsKind.Off;
}

export class ServerConfig implements Value {
  constructor(
    public address: Address,
    public baseUri: Bytes,
    public tls: ServerTls,
    public development: DevelopmentOption,
    public broadcastConsoleLogFromBrowserToServerForBake: boolean,
    /**
     * Enable automatic workspace folders for Chrome DevTools
     * https://chromium.googlesource.com/devtools/devtools-frontend/+/main/docs/ecosystem/automatic_workspace_folders.md
     * https://github.com/ChromeDevTools/vite-plugin-devtools-json/blob/76080b04422b36230d4b7a674b90d6df296cbff5/src/index.ts#L60-L77
     *
     * If HMR is not enabled, then this field is ignored.
     */
    public enableChromeDevtoolsAutomaticWorkspaceFolders: boolean,
    public onRequest: JSValue,
    /** Created with `onNodeHTTPRequest`; unlike the handler above, `reload()` never clears this. */
    public isNodeHttpServer: boolean,
    public reusePort: boolean,
    public allowHot: boolean,
    public http3: boolean,
    public http2: boolean,
    public http1: boolean,
    public hadRoutesObject: boolean,
    readonly staticRoutes: Inline<Pinned<Vec<StaticRouteEntry>>>,
    readonly negativeRoutes: Inline<Pinned<Vec<Bytes>>>,
    readonly userRoutesToBuild: Inline<Pinned<Vec<UserRouteBuilder>>>,
    public bake: Pinned<UserOptions> | null,
  ) {}

  moved(): ServerConfig {
    return new ServerConfig(
      this.address,
      this.baseUri,
      this.tls,
      this.development,
      this.broadcastConsoleLogFromBrowserToServerForBake,
      this.enableChromeDevtoolsAutomaticWorkspaceFolders,
      this.onRequest,
      this.isNodeHttpServer,
      this.reusePort,
      this.allowHot,
      this.http3,
      this.http2,
      this.http1,
      this.hadRoutesObject,
      this.staticRoutes.moved(),
      this.negativeRoutes.moved(),
      this.userRoutesToBuild.moved(),
      this.bake,
    );
  }

  isDevelopment(this: Pinned<ServerConfig>): boolean {
    return developmentOptionIsDevelopment(this.development);
  }

  /** Keeps the last route of each method and path, in a deterministic order. */
  normalizeStaticRoutesList(this: Pinned<ServerConfig>): void {
    const staticRoutesDedupeList = pinned(roomy<u64>(this.staticRoutes.length));
    // Iterate through the list of static routes backwards
    // Later ones added override earlier ones
    const list = this.staticRoutes;
    if (list.length !== 0) {
      let index: usize = list.length - 1;
      for (;;) {
        const route = list.room[index];
        const h = hash(route);
        if (staticRoutesDedupeList.all().includes(h)) {
          const remove = list.remove(index);
          try {
          } finally {
            dropStaticRouteEntry(remove);
          }
        } else {
          // _item drops here (deinit)
          staticRoutesDedupeList.push(h);
        }
        if (index === 0) break;
        index--;
      }
    }
    // sort the cloned static routes by name for determinism
    // (descending by path: `order(b, a)`).
    sortSliceBy(list.all(), (a, b) => order(b.path, a.path));
  }

  appendStaticRoute(this: Pinned<ServerConfig>, path: Bytes, route: AnyRoute, method: Optional): void {
    "use inline";
    let routeLives = true;
    try {
      const bytes = kept(path);
      routeLives = false;
      this.staticRoutes.push(new StaticRouteEntry(bytes, route, method));
      return;
    } finally {
      if (routeLives) dropAnyRoute(route);
    }
  }

  /** Returns the DevServer options for HTML and framework router routes. */
  static devServerOptions(
    vm: VirtualMachine,
    framework: Pinned<Framework>,
    bundlerOptions: Pinned<SplitBundlerOptions>,
  ): Pinned<UserOptions> {
    let bundlerOptionsLives = true;
    try {
      const root = zBoxFromBytes(FileSystem.instance().getTopLevelDir());
      bundlerOptionsLives = false;
      const userOptions = pinned(new UserOptions(bundlerOptions.moved(), root, framework.moved()));
      let userOptionsLives = true;
      try {
        const o = vm.transpiler.options.transformOptions;
        switch (o.serveEnvBehavior) {
          case DotEnvBehavior.prefix: {
            const serveEnvPrefix = o.serveEnvPrefix;
            userOptions.bundlerOptions.client.envPrefix = serveEnvPrefix !== null ? kept(serveEnvPrefix) : null;
            userOptions.bundlerOptions.client.env = DotEnvBehavior.prefix;
            break;
          }
          case DotEnvBehavior.load_all:
            userOptions.bundlerOptions.client.env = DotEnvBehavior.load_all;
            break;
          case DotEnvBehavior.disable:
            userOptions.bundlerOptions.client.env = DotEnvBehavior.disable;
            break;
        }
        const define = o.serveDefine;
        if (define !== null) {
          userOptions.bundlerOptions.client.define.become(define.clone());
          userOptions.bundlerOptions.server.define.become(define.clone());
          userOptions.bundlerOptions.ssr.define.become(define.clone());
        }
        userOptionsLives = false;
        return userOptions;
      } finally {
        if (userOptionsLives) dropUserOptions(userOptions);
      }
    } finally {
      if (bundlerOptionsLives) dropSplitBundlerOptions(bundlerOptions);
    }
  }

  /** A reload can't change the server's mode, so an HTML route gets DevServer options even if `newConfig` has `development: false`. */
  takeDevServerOptionsFrom(this: Pinned<ServerConfig>, newConfig: Pinned<ServerConfig>): boolean {
    const hasHtmlRoute = newConfig.staticRoutes.all().some(x => {
      return x.route.kind === AnyRouteKind.Html;
    });
    if (!hasHtmlRoute) return false;
    const old = newConfig.bake;
    newConfig.bake = null;
    const oldBake = this.bake;
    if (oldBake !== null) dropUserOptions(oldBake);
    this.bake = old;
    if (this.bake === null) {
      const t = bunVm().transpiler;
      const framework = Framework.auto(t.resolver, new Vec<Pinned<FileSystemRouterType>>());
      const next = ServerConfig.devServerOptions(bunVm(), framework, SplitBundlerOptions.default());
      const old = this.bake;
      if (old !== null) dropUserOptions(old);
      this.bake = next;
    }
    return true;
  }

  dropDevServerOptions(this: Pinned<ServerConfig>): void {
    "use inline";
    const old = this.bake;
    if (old !== null) dropUserOptions(old);
    this.bake = null;
  }

  static fromJs(arg: JSValue, opts: FromJSOptions): Pinned<ServerConfig> {
    const vm = bunVm();
    const env = vm.envLoader();
    // `bun bake` sets this for its own `Bun.serve()`, with a framework or for the `.tsx` pages
    // of the default one. Taken first: it is for this one call, even when an option throws.
    const bakePages = vm.bakePages;
    vm.bakePages = false;
    // If this is a node:cluster child, let's default to SO_REUSEPORT.
    // That way you don't have to remember to set reusePort: true in Bun.serve() when using node:cluster.
    const hmr = vm.transpiler.options.transformOptions.serveHmr;
    const development =
      hmr !== null ? (!hmr ? DevelopmentOption.DevelopmentWithoutHmr : DevelopmentOption.Development) : DevelopmentOption.Development;
    const reusePort = env.get(letters("NODE_UNIQUE_ID")) !== null;
    const args = pinned(
      new ServerConfig(
        addressDefault(),
        /* baseUri */ NOTHING,
        { kind: ServerTlsKind.Off },
        development,
        /* broadcastConsoleLogFromBrowserToServerForBake */ false,
        /* enableChromeDevtoolsAutomaticWorkspaceFolders */ true,
        /* onRequest */ JSVALUE_ZERO,
        /* isNodeHttpServer */ false,
        reusePort,
        /* allowHot */ true,
        /* http3 */ false,
        /* http2 */ false,
        /* http1 */ true,
        /* hadRoutesObject */ false,
        /* staticRoutes */ new Vec<StaticRouteEntry>(),
        /* negativeRoutes */ new Vec<Bytes>(),
        /* userRoutesToBuild */ new Vec<UserRouteBuilder>(),
        /* bake */ null,
      ),
    );
    let argsLives = true;
    try {
      let hostname: Bytes | null = null;
      let unix: Bytes | null = null;
      if (isText(env.get(letters("NODE_ENV")) ?? NOTHING, "production")) args.development = DevelopmentOption.Production;
      if (vm.transpiler.options.production || processEnvIsProduction()) args.development = DevelopmentOption.Production;
      // Set tcp port from env / options
      let x: u16;
      block: {
        const bytess: Lasting<Bytes[]> = [PORT_ENV[0], PORT_ENV[1], PORT_ENV[2]];
        for (const portEnv of bytess) {
          const port = env.get(portEnv);
          if (port !== null) {
            const result = caught((): u16 => parseInt(port, 10, u16TryFromTryFrom, u16TryFromWide), ThrownParseIntError);
            if (!(result instanceof ThrownParseIntError)) {
              x = result;
              break block;
            }
          }
        }
        const port = vm.transpiler.options.transformOptions.port;
        if (port !== null) {
          x = port;
          break block;
        }
        x = 3000;
      }
      let port: u16 = x;
      const origin = vm.transpiler.options.transformOptions.origin;
      if (origin !== null) args.baseUri = kept(origin);
      // NOTE: SSLConfig drops automatically when `args` drops on error path.
      if (!jsValueIsObject(arg)) throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("Bun.serve expects an object"));
      // "development" impacts other settings like bake.
      const dev = jsValueGet2(arg, "development");
      if (dev !== null) {
        if (jsValueIsObject(dev)) {
          const hmr = jsValueGetBooleanStrict(dev, "hmr");
          if (hmr !== null) args.development = !hmr ? DevelopmentOption.DevelopmentWithoutHmr : DevelopmentOption.Development;
          else args.development = DevelopmentOption.Development;
          const console = jsValueGetBooleanStrict(dev, "console");
          if (console !== null) args.broadcastConsoleLogFromBrowserToServerForBake = console;
          const v = jsValueGetBooleanStrict(dev, "chromeDevToolsAutomaticWorkspaceFolders");
          if (v !== null) args.enableChromeDevtoolsAutomaticWorkspaceFolders = v;
        } else {
          args.development = jsValueToBoolean(dev) ? DevelopmentOption.Development : DevelopmentOption.Production;
        }
        args.reusePort = args.development === DevelopmentOption.Production;
      }
      const static_ = getRoutesObject(arg);
      if (static_ !== null) {
        const staticObj = static_.getObject();
        if (staticObj === null) {
          //bun.com/docs/api/http",
          throw new ThrownJsError(
            jsGlobalObjectThrowInvalidArguments(
              'Bun.serve() expects \'routes\' to be an object shaped like:\n\n  {\n    "/path": {\n      GET: (req) => new Response("Hello"),\n      POST: (req) => new Response("Hello"),\n    },\n    "/path2/:param": new Response("Hello"),\n    "/path3/:param1/:param2": (req) => new Response("Hello")\n  }\n\nLearn more at https://bun.com/docs/api/http',
            ),
          );
        }
        args.hadRoutesObject = true;
        const iter = pinned(
          JSPropertyIterator.init(
            staticObj,
            new JSPropertyIteratorOptions(
              /* skipEmptyName */ true,
              /* includeValue */ true,
              /* ownPropertiesOnly */ true,
              /* onlyNonIndexProperties */ false,
            ),
          ),
        );
        // iter drops at scope end
        using initCtx_ = pinned(
          new ServerInitContext(
            /* dedupeHtmlBundleMap */ HashMap.default2(OfAutoHashContext10),
            /* frameworkRouterList */ new Vec<Pinned<FileSystemRouterType>>(),
            /* userRoutes */ args.staticRoutes,
            opts.mayStartDevelopmentServer,
          ),
        );
        // Vec<StaticRouteEntry> drops elements (which deref route)
        // automatically on error.
        for (let item = iter.next(); item !== null; item = iter.next()) {
          const [key, jsValue] = item;
          // NOTE: `to_owned_slice_returning_all_ascii` not yet on
          // `String`; split into `toOwnedSlice()` + `isAllAscii`.
          const pathVec = pinned(key.toOwnedSlice());
          const isAscii2 = isAllAscii(pathVec.bytes());
          const path = pathVec.bytes();
          // The path Box drops on error.
          if (jsValue.isUndefined()) continue;
          if (path.length === 0 || path[0] !== ch("/")) {
            throw new ThrownJsError(
              jsGlobalObjectThrowInvalidArguments(`Invalid route ${displayed(quote(path))}. Path must start with '/'`),
            );
          }
          if (!isAscii2) {
            throw new ThrownJsError(
              jsGlobalObjectThrowInvalidArguments(
                `Invalid route ${displayed(quote(path))}. Please encode all non-ASCII characters in the path.`,
              ),
            );
          }
          if (jsValue.eq2(JSVALUE_FALSE)) {
            // Appends a sentinel NUL without rejecting interior NULs
            // (which already passed `isAllAscii`).
            const duped = zBoxFromBytes(path);
            args.negativeRoutes.push(duped);
            continue;
          }
          if (jsValueIsCallable(jsValue)) {
            validateRouteName(path);
            const route = new RouteDeclaration(zBoxFromBytes(path));
            Strong.create(jsValueWithAsyncContextIfNeeded(jsValue));
            args.userRoutesToBuild.push(new UserRouteBuilder(route));
            continue;
          }
          if (jsValueIsObject(jsValue)) {
            let found: boolean = false;
            // HEAD must behave like GET without a body (RFC 9110 section 9.3.2),
            // so a route object with a GET handler and no HEAD entry also answers HEAD.
            let derivedHeadRoute: UserRouteBuilder | null = null;
            let hasHeadRoute: boolean = false;
            for (const method of METHODS) {
              const methodName = CoreString.staticString(methodAsStr(method));
              const function_ = jsValueGetOwn(jsValue, methodName);
              if (function_ !== null) {
                if (!found) validateRouteName(path);
                found = true;
                if (jsValueIsCallable(function_)) {
                  const callback = jsValueWithAsyncContextIfNeeded(function_);
                  const route = new RouteDeclaration(zBoxFromBytes(path));
                  Strong.create(callback);
                  args.userRoutesToBuild.push(new UserRouteBuilder(route));
                  if (method === Method.GET) {
                    const route = new RouteDeclaration(zBoxFromBytes(path));
                    Strong.create(callback);
                    derivedHeadRoute = new UserRouteBuilder(route);
                  } else if (method === Method.HEAD) {
                    hasHeadRoute = true;
                  }
                } else {
                  const htmlRoute = anyRouteFromJs(path, function_, initCtx_);
                  if (htmlRoute !== null) {
                    let htmlRouteLives = true;
                    try {
                      let methodSet: u64 = 0n;
                      methodSet |= wrapU64(1n << u64(method));
                      const bytes = kept(path);
                      htmlRouteLives = false;
                      initCtx_.userRoutes.push(new StaticRouteEntry(bytes, htmlRoute, { kind: OptionalKind.Method, value: methodSet }));
                      if (method === Method.HEAD) hasHeadRoute = true;
                    } finally {
                      if (htmlRouteLives) dropAnyRoute(htmlRoute);
                    }
                  }
                }
              }
            }
            if (derivedHeadRoute !== null && !hasHeadRoute) args.userRoutesToBuild.push(derivedHeadRoute);
            if (found) continue;
          }
          const route = anyRouteFromJs(path, jsValue, initCtx_);
          if (route === null) {
            //bun.com/docs/api/http for more information.",
            throw new ThrownJsError(
              jsGlobalObjectThrowInvalidArguments(
                '\'routes\' expects a Record<string, Response | HTMLBundle | {[method: string]: (req: BunRequest) => Response|Promise<Response>}>\n\nTo bundle frontend apps on-demand with Bun.serve(), import HTML files.\n\nExample:\n\n```js\nimport { serve } from "bun";\nimport app from "./app.html";\n\nserve({\n  routes: {\n    "/index.json": Response.json({ message: "Hello World" }),\n    "/app": app,\n    "/path/:param": (req) => {\n      const param = req.params.param;\n      return Response.json({ message: `Hello ${param}` });\n    },\n    "/path": {\n      GET(req) {\n        return Response.json({ message: "Hello World" });\n      },\n      POST(req) {\n        return Response.json({ message: "Hello World" });\n      },\n    },\n  },\n\n  fetch(request) {\n    return new Response("fallback response");\n  },\n});\n```\n\nSee https://bun.com/docs/api/http for more information.',
              ),
            );
          }
          initCtx_.userRoutes.push(new StaticRouteEntry(path, route, { kind: OptionalKind.Any }));
        }
        if (bakePages && initCtx_.frameworkRouterList.length !== 0)
          throw new ThrownJsError(
            jsGlobalObjectThrowInvalidArguments(
              '"bun bake" does not support a route with "dir" and "style". Add a framework to bake.config.ts instead.',
            ),
          );
        // When HTML bundles are provided, ensure DevServer options are ready
        // The presence of these options causes Bun.serve to initialize things.
        if (
          (!initCtx_.dedupeHtmlBundleMap.isEmpty() || initCtx_.frameworkRouterList.length !== 0 || bakePages) &&
          (!isRemoved(Feature.Bundler) || !developmentOptionIsHmrEnabled(args.development))
        ) {
          if (developmentOptionIsHmrEnabled(args.development)) {
            const bundlerOptions = SplitBundlerOptions.default();
            let bundlerOptionsLives = true;
            try {
              const bakeFramework = vm.bakeFramework.get();
              const transpiler = vm.transpiler;
              let framework: Pinned<Framework>;
              if (bakeFramework !== null && bakePages) {
                framework = Framework.fromJs(bakeFramework, bundlerOptions);
              } else if (bakePages) {
                framework = Framework.bakePages(transpiler.resolver);
              } else {
                const x = pinned(initCtx_.frameworkRouterList.taken());
                framework = Framework.auto(transpiler.resolver, x);
              }
              bundlerOptionsLives = false;
              const next = ServerConfig.devServerOptions(vm, framework, bundlerOptions);
              const old = args.bake;
              if (old !== null) dropUserOptions(old);
              args.bake = next;
            } finally {
              if (bundlerOptionsLives) dropSplitBundlerOptions(bundlerOptions);
            }
          } else if (initCtx_.frameworkRouterList.length !== 0) {
            throw new ThrownJsError(
              jsGlobalObjectThrowInvalidArguments("FrameworkRouter is currently only supported when `development: true`"),
            );
          }
        }
      }
      const value = jsValueGet2(arg, "idleTimeout");
      if (value !== null && !value.isUndefinedOrNull()) {
        if (!jsValueIsAnyInt(value))
          throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("Bun.serve expects idleTimeout to be an integer"));
        const idleTimeout = wrapU64(maxI64(jsValueToInt64(value), 0n));
        if (idleTimeout > 255n)
          throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("Bun.serve expects idleTimeout to be 255 or less"));
      }
      const websocketObject = jsValueGetTruthy(arg, "webSocket") ?? jsValueGetTruthy(arg, "websocket");
      if (websocketObject !== null) {
        if (!jsValueIsObject(websocketObject))
          throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("Expected websocket to be an object"));
        absent("bun_runtime::server::web_socket_server_context::on_create");
      }
      const port_ = jsValueGetTruthy(arg, "port");
      if (port_ !== null) {
        const number = jsValueToNumber(port_);
        if (!numberIsFinite(+number) || numberFract(+number) !== 0)
          throw new ThrownJsError(
            jsGlobalObjectThrowRangeError(
              number,
              new OutOfRangeOptions(
                /* min */ 0x7fffffffffffffffn,
                /* max */ 0x7fffffffffffffffn,
                /* fieldName */ letters("options.port"),
                /* msg */ letters("an integer"),
              ),
              f64TypeName,
            ),
          );
        if (!(number >= 0 && number <= 65535))
          throw new ThrownJsError(
            jsGlobalObjectThrowRangeError(
              number,
              new OutOfRangeOptions(/* min */ 0n, /* max */ 0xffffn, /* fieldName */ letters("options.port"), /* msg */ NOTHING),
              f64TypeName,
            ),
          );
        port = u16OfFloat(number);
      }
      const baseUri = jsValueGetTruthy(arg, "baseURI");
      if (baseUri !== null) {
        const utf82 = jsValueToUtf8(baseUri);
        if (utf8BytesSlice(utf82).length !== 0) args.baseUri = kept(utf8BytesSlice(utf82));
      }
      const host = jsValueGetStringish(arg, "hostname") ?? jsValueGetStringish(arg, "host");
      if (host !== null) {
        const hostStr = host.toUtf8();
        // Does not reject interior
        // NUL; the C `bind()` consumer will simply truncate at it.
        if (utf8BytesSlice(hostStr).length !== 0) hostname = zBoxFromBytes(utf8BytesSlice(hostStr));
      }
      const unixValue = jsValueGetStringish(arg, "unix");
      if (unixValue !== null) {
        const unixStr = unixValue.toUtf8();
        if (utf8BytesSlice(unixStr).length !== 0) {
          if (hostname !== null) throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("Cannot specify both hostname and unix"));
          unix = zBoxFromBytes(utf8BytesSlice(unixStr));
        }
      }
      const id = jsValueGet2(arg, "id");
      if (id !== null) {
        if (id.isUndefinedOrNull()) {
          args.allowHot = false;
        } else {
          const idStr = jsValueToUtf8(id);
          if (utf8BytesSlice(idStr).length !== 0) utf8BytesSlice(idStr);
          else args.allowHot = false;
        }
      }
      if (opts.allowBakeConfig) {
        const bakeArgsJs = jsValueGetTruthy(arg, "app");
        if (bakeArgsJs !== null) {
          if (isRemoved(Feature.Bundler))
            throw new ThrownJsError(
              jsGlobalObjectThrowInvalidArguments(
                "app: the bundler and the dev server were removed by --trim because your code never calls Bun.build or imports an HTML file",
              ),
            );
          // The compiler counts on this option only where the object that is passed was written with it.
          compiledProgram();
          if (args.bake !== null) throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("'app' + HTML loader not supported."));
          if (args.development === DevelopmentOption.Production)
            throw new ThrownJsError(
              jsGlobalObjectThrowInvalidArguments(
                "TODO: 'development: false' in serve options with 'app'. For now, use `bun build --app` or set 'development: true'",
              ),
            );
          const next = UserOptions.fromJs(bakeArgsJs);
          const old = args.bake;
          if (old !== null) dropUserOptions(old);
          args.bake = next;
        }
      }
      const switches = fromJs(arg);
      args.reusePort = switches.reusePort ?? args.reusePort;
      args.http3 = switches.http3;
      args.http2 = switches.http2;
      args.http1 = switches.http1;
      const maxRequestBodySize = jsValueGetTruthy(arg, "maxRequestBodySize");
      if (maxRequestBodySize !== null && maxRequestBodySize.isNumber()) maxI64(jsValueToInt64(maxRequestBodySize), 0n);
      // Raw value — async-context wrapping is deferred to the slot-write
      // site (`serve_with!` / `apply_reload`) so the wrapped fn is
      // rooted by the wrapper's WriteBarrier slot the moment it exists.
      const onError = jsValueGetTruthy(arg, "error");
      if (onError !== null && !jsValueIsCallable(onError))
        throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("Expected error to be a function"));
      const onRequest_ = jsValueGetTruthy(arg, "onNodeHTTPRequest");
      if (onRequest_ !== null) {
        if (!jsValueIsCallable(onRequest_))
          throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("Expected onNodeHTTPRequest to be a function"));
        args.isNodeHttpServer = true;
        absent("bun_runtime::generated_bindgen::server::from_js");
      }
      const onRequest = jsValueGetTruthy(arg, "fetch");
      if (onRequest !== null) {
        if (!jsValueIsCallable(onRequest))
          throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("Expected fetch() to be a function"));
        args.onRequest = onRequest;
      } else if (
        args.bake === null &&
        !args.isNodeHttpServer &&
        args.staticRoutes.length + args.userRoutesToBuild.length === 0 &&
        !opts.previousFetch &&
        !(opts.previousRoutes && !args.hadRoutesObject)
      ) {
        // "app" is likely to be removed in favor of the HTML loader.
        //bun.com/docs/api/http",
        throw new ThrownJsError(
          jsGlobalObjectThrowInvalidArguments(
            'Bun.serve() needs either:\n\n  - A routes object:\n     routes: {\n       "/path": {\n         GET: (req) => new Response("Hello")\n       }\n     }\n\n  - Or a fetch handler:\n     fetch: (req) => {\n       return new Response("Hello")\n     }\n\nLearn more at https://bun.com/docs/api/http',
          ),
        );
      }
      const fromOptions = (default_: Pinned<SSLConfig>): ServerTls => ({
        kind: ServerTlsKind.Options,
        serverNames: new Vec<Pinned<SSLConfig>>(),
      });
      const tls = jsValueGetTruthy(arg, "tls");
      if (tls !== null && !jsValueIsFalsey(tls)) {
        if (jsTypeIsArray(tls.jsType())) {
          const valueIter = jsValueArrayIterator(tls);
          for (let item = valueIter.next(); item !== null; item = valueIter.next()) {
            const sslConfig = parsedTlsFromJs(vm, item, true);
            if (sslConfig === null) continue;
            const tls = args.tls;
            if (tls.kind !== ServerTlsKind.Options) {
              args.tls = fromOptions(sslConfig);
              // Backwards-compatibility; we ignored empty tls objects.
              continue;
            }
            const serverNames = tls.serverNames;
            if ((sslConfig.serverNameBytes() ?? NOTHING).length === 0)
              throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("SNI tls object must have a serverName"));
            // Only node:http passes a `secureContext`, so no other server reads the key.
            serverNames.push(sslConfig);
          }
        } else {
          if (args.isNodeHttpServer) absent("bun_runtime::api::bun_secure_context::ctx_from_options");
          const sslConfig = parsedTlsFromJs(vm, tls, true);
          if (sslConfig !== null) args.tls = fromOptions(sslConfig);
        }
      }
      // @compatibility Bun v0.x - v0.2.1
      // this used to be top-level, now it's "tls" object
      if (!serverTlsIsOn(args.tls)) {
        const sslConfig = parsedTlsFromJs(vm, arg, true);
        if (sslConfig !== null) args.tls = fromOptions(sslConfig);
      }
      // QUIC builds its own contexts from the options.
      if (args.http3 && args.tls.kind !== ServerTlsKind.Options)
        throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("HTTP/3 requires 'tls' to be set"));
      if (!args.http1 && !args.http2 && !args.http3)
        throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("Cannot disable http1 without enabling http2 or http3"));
      args.address = unix !== null ? { kind: AddressKind.Unix, value: unix } : { kind: AddressKind.Tcp, hostname };
      if (!args.http1 && !args.http2 && addressIsUnix(args.address))
        throw new ThrownJsError(
          jsGlobalObjectThrowInvalidArguments("Cannot disable http1 with a unix socket \xe2\x80\x94 HTTP/3 over AF_UNIX is not supported"),
        );
      // ---- base_uri / base_url normalization ----
      if (args.baseUri.length !== 0) {
        const baseUrl = pinned(URL.parse(args.baseUri));
        if (baseUrl.hostname.length === 0) {
          args.baseUri = NOTHING;
          throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("baseURI must have a hostname"));
        }
        if (!isAllAscii(args.baseUri)) {
          args.baseUri = NOTHING;
          throw new ThrownJsError(
            jsGlobalObjectThrowInvalidArguments(
              "Unicode baseURI must already be encoded for now.\nnew URL(baseURI).toString() should do the trick.",
            ),
          );
        }
        if (baseUrl.protocol.length === 0) {
          const pathname = trimLeadingChar(baseUrl.pathname, ch("/"));
          args.baseUri = formatBaseUri(serverTlsIsOn(args.tls), baseUrl.hostname, port, pathname);
        }
      } else {
        const address = args.address;
        const hostname: Bytes =
          address.kind === AddressKind.Tcp && address.hostname !== null ? zBoxAsBytes(address.hostname) : letters("0.0.0.0");
        args.baseUri = formatBaseUri(serverTlsIsOn(args.tls), hostname, port, NOTHING);
        if (!isAllAscii(hostname)) {
          args.baseUri = NOTHING;
          throw new ThrownJsError(
            jsGlobalObjectThrowInvalidArguments(
              "Unicode hostnames must already be encoded for now.\nnew URL(input).hostname should do the trick.",
            ),
          );
        }
      }
      // I don't think there's a case where this can happen
      // but let's check anyway, just in case
      const baseUrl = pinned(URL.parse(args.baseUri));
      if (baseUrl.hostname.length === 0) {
        args.baseUri = NOTHING;
        throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("baseURI must have a hostname"));
      }
      if (baseUrl.username.length !== 0 || baseUrl.password.length !== 0) {
        args.baseUri = NOTHING;
        throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("baseURI can't have a username or password"));
      }
      // NOTE: deferred assertion from top of fn
      developmentOptionIsHmrEnabled(args.development);
      argsLives = false;
      return args;
    } finally {
      if (argsLives) dropServerConfig(args);
    }
  }
}

export const enum AddressKind {
  Tcp,
  /** Leading NUL is valid (Linux abstract sockets). */
  Unix,
}
export type Address =
  { readonly kind: AddressKind.Tcp; readonly hostname: Bytes | null } | { readonly kind: AddressKind.Unix; readonly value: Bytes };

function addressDefault(): Address {
  return { kind: AddressKind.Tcp, hostname: null };
}

function addressIsUnix(self: Address): boolean {
  "use inline";
  if (self.kind === AddressKind.Unix) return true;
  return false;
}

const enum DevelopmentOption {
  Development,
  Production,
  DevelopmentWithoutHmr,
}

export function developmentOptionIsHmrEnabled(self: DevelopmentOption): boolean {
  return self === DevelopmentOption.Development;
}

export function developmentOptionIsDevelopment(self: DevelopmentOption): boolean {
  "use inline";
  return self === DevelopmentOption.Development || (self as DevelopmentOption) === DevelopmentOption.DevelopmentWithoutHmr;
}

class RouteDeclaration implements Value {
  constructor(readonly path: Bytes) {}
}

export class StaticRouteEntry implements Value {
  constructor(
    readonly path: Bytes,
    readonly route: AnyRoute,
    readonly method: Optional,
  ) {}
}

function hash(route: StaticRouteEntry): u64 {
  const hasher = Wyhash.init(0n);
  const set = route.method;
  if (set.kind === OptionalKind.Any) {
    hasher.update(letters("ANY"));
  } else {
    const set2 = set.value;
    for (const method of bitsIn(set2).map(x => x as Method)) hasher.update(bytesOf(methodAsStr(method)));
  }
  hasher.update(route.path);
  return hasher.final();
}

function validateRouteName(path: Bytes): void {
  // Already validated by the caller
  // For now, we don't support params that start with a number.
  // Mostly because it makes the params object more complicated to implement and it's easier to cut scope this way for now.
  const dupedRouteNames = pinned(StringHashMap.new<true, typeof OfBytes3>(OfBytes3));
  const iterator = split(path.subarray(1), letters("/"));
  for (let segment = iterator.iteratorNext(); segment !== null; segment = iterator.iteratorNext()) {
    // uWS::HttpRouter only captures a segment that starts with ':'.
    const routeName = stripPrefix(segment, ":");
    if (routeName === null) continue;
    if (routeName.length !== 0 && isAsciiDigit(routeName[0])) throw new ThrownJsError(jsGlobalObjectThrowTodo(ROUTE_PARAMETER_NAMES));
    const entry = handleOom(dupedRouteNames.getOrPutTrue(routeName));
    if (entry.foundExisting) throw new ThrownJsError(jsGlobalObjectThrowTodo(SUPPORT_FOR_DUPLICATE));
  }
}

/** Returns true if JavaScript set `process.env.NODE_ENV` or `BUN_ENV` to "production". `envLoader()` only has the values from startup. */
function processEnvIsProduction(): boolean {
  const processEnv = jsGlobalObjectProcessEnvIfCreated();
  if (processEnv === null) return false;
  for (const key of ["NODE_ENV", "BUN_ENV"] as const) {
    const value = jsValueGet2(processEnv, key);
    if (value !== null && jsValueIsString(value) && value.toJsStringView().view.eqAscii(letters("production"))) return true;
  }
  return false;
}

function getRoutesObject(arg: JSValue): JSValue | null {
  for (const key of ["routes", "static"] as const) {
    const routes = jsValueGet2(arg, key);
    if (routes !== null) {
      // https://github.com/oven-sh/bun/issues/17568
      if (jsValueIsArray(routes)) return null;
      return routes;
    }
  }
  return null;
}

/** `protocol://hostname[:port]/pathname`, without the protocol's default port. */
function formatBaseUri(tls: boolean, hostname: Bytes, port: u16, pathname: Bytes): Bytes {
  let protocol: string;
  let defaultPort: u16;
  if (tls) {
    protocol = "https";
    defaultPort = 443;
  } else {
    protocol = "http";
    defaultPort = 80;
  }
  let open: string;
  let close: string;
  if (isIpv6Address(hostname) && hostname[0] !== ch("[")) {
    open = "[";
    close = "]";
  } else {
    open = "";
    close = "";
  }
  const buf = pinned(new Buf());
  buf.addText(protocol);
  buf.addShort(0x2f2f3an, 3);
  buf.addText(open);
  addAsUtf8(buf, hostname);
  buf.addText(close);
  if (port !== defaultPort) {
    buf.push(58);
    buf.addDigits(port);
  }
  buf.push(47);
  addAsUtf8(buf, pathname);
  return buf.bytes();
}

const PORT_ENV: [Bytes, Bytes, Bytes] = [letters("BUN_PORT"), letters("PORT"), letters("NODE_PORT")];

const METHODS: Lasting<Method[]> = [
  Method.CONNECT,
  Method.DELETE,
  Method.GET,
  Method.HEAD,
  Method.OPTIONS,
  Method.PATCH,
  Method.POST,
  Method.PUT,
  Method.TRACE,
];

export class FromJSOptions implements Value {
  constructor(
    readonly allowBakeConfig: boolean,
    readonly mayStartDevelopmentServer: boolean,
    /**
     * What the running server keeps answering with when a `reload()` config
     * names no handler, as `apply_reload` applies it: `fetch` stays
     * unless the new config replaces it, and callback routes stay as long as
     * the new config has no `routes` object at all (`routes: {}` replaces
     * them). Static routes and the node:http handler are replaced on every
     * reload, so they count for nothing here. Both are false for `Bun.serve()`.
     */
    readonly previousFetch: boolean,
    readonly previousRoutes: boolean,
  ) {}
}

class UserRouteBuilder implements Value {
  constructor(readonly route: RouteDeclaration) {}
}

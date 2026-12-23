// What patches/undici and scripts/update-undici.ts call from undici's code: what undici 5 to 7 had, and Bun's own client under fetch().
const upstream = require("internal/undici/upstream");
const AsyncContextFrame = require("internal/async_context_frame");
const errors = upstream.core_errors();
const { kBody, kClients, kClose, kClosed, kDestroy, kDestroyed } = upstream.core_symbols();
const { kDispatch, kInterceptorKind, kOriginless, kQueuedAbort, kResume, kUrl } = upstream.core_symbols();
const { kHttpProxyAgent, kHttpsProxyAgent, kNoProxyAgent } = upstream.core_symbols();
const { kMockAgent } = upstream.mock_mock_symbols();

const fetch = $bindgen("fetch.bind.ts", "fetchWithoutDispatcher");
const whenUnfollowed = $bindgen("fetch.bind.ts", "whenUnfollowed");
const envProxyFor = $bindgen("node_http_binding.bind.ts", "envProxyFor");
const isNoProxy = $bindgen("node_http_binding.bind.ts", "isNoProxy");
const testIsolationGeneration = $bindgen("node_http_binding.bind.ts", "testIsolationGeneration");
const kBunTls = Symbol.for("::buntls::");
const kController = Symbol("controller");
const kInnerAgent = Symbol("inner agent");
/** On the clients of an Agent that a MockAgent has had. */
const kMocked = Symbol("mocked");
const kNative = Symbol("native client");
const kProxy = Symbol("proxy");

// Loops by hand and `$` names: a spy on a built-in must not make Bun's client drop an option of an agent.

/** What script has put on Object.prototype is no option. */
const own = (options: any) => ({ __proto__: null, ...options });

/** With what `options` inherits from below Object.prototype, of any realm. */
function flatten(options: any) {
  const flat = own(null);
  function take(names: PropertyKey[]) {
    for (let i = 0; i < names.length; i++) {
      if (!(names[i] in flat) && names[i] !== "constructor") flat[names[i]] = options[names[i]];
    }
  }
  for (let from = options; $isObject(from) && from !== $Object.prototype; from = $getPrototypeOf(from)) {
    if ($isCallable(own($Object.$getOwnPropertyDescriptor(from, "__proto__")).get)) break;
    take($Object.$getOwnPropertyNames(from));
    take($Object.$getOwnPropertySymbols(from));
  }
  return flat;
}

/** For node:net and node:tls, which copy their options into ordinary objects. They look for these three on the object itself. */
function shadowInherited(options: any) {
  for (const name in {}) {
    if (name === "checkServerIdentity" || name === "minDHSize" || name === "rejectUnauthorized") continue;
    if (!$Object.$getOwnPropertyDescriptor(options, name)) options[name] = undefined;
  }
  return options;
}

function connectTls(options: any) {
  const { socket: outer, servername } = shadowInherited(options);
  // Socks5ProxyAgent passes the address of an origin as its server name.
  if (outer && require("internal/net/isIP").isIP(servername))
    options = { ...options, host: servername, servername: null };
  const socket: any = require("node:tls").connect(options);
  // ref() and unref() of TLS in TLS do not reach the outer socket, so the inner one decides alone.
  if ($isCallable(outer?.[kBunTls])) {
    outer.unref();
    socket.ref();
  }
  return socket;
}

const controllerOf = (handler: any) => (handler[kController] ??= new (upstream.core_request().Controller)(() => {}));
const parseHeaders = (headers: any) =>
  $isArray(headers) ? upstream.core_util().parseHeaders(headers) : (headers ?? {});

const legacy = {
  onConnect(this: any, abort: unknown, context: unknown) {
    return this.onRequestStart?.((this[kController] = new (upstream.core_request().Controller)(abort)), context);
  },
  onUpgrade(this: any, status: number, headers: unknown, socket: unknown) {
    controllerOf(this).rawHeaders = headers;
    return this.onRequestUpgrade?.(this[kController], status, parseHeaders(headers), socket);
  },
  onHeaders(this: any, status: number, headers: unknown, resume: unknown, statusText: string) {
    const controller = controllerOf(this);
    controller.rawHeaders = headers;
    controller[upstream.core_request().kResume] = resume;
    this.onResponseStart?.(controller, status, parseHeaders(headers), statusText);
    return !controller.paused;
  },
  onData(this: any, chunk: unknown) {
    this.onResponseData?.(controllerOf(this), chunk);
    return !this[kController].paused;
  },
  onComplete(this: any, trailers: unknown) {
    controllerOf(this).rawTrailers = trailers;
    return this.onResponseEnd?.(this[kController], parseHeaders(trailers));
  },
  onError(this: any, error: unknown) {
    return this.onResponseError?.(this[kController], error);
  },
};

function addLegacyCallbacks({ prototype }: any) {
  for (const name in legacy) {
    Object.defineProperty(prototype, name, own({ value: legacy[name], writable: true, configurable: true }));
  }
}

/** undici 7 lets a handler leave callbacks out. */
class Forwarder {
  constructor(public handler: any) {}
  static {
    const response = ["Start", "Started", "Data", "End", "Error"].map(name => "onResponse" + name);
    for (const name of ["onRequestStart", "onRequestUpgrade", "onRequestSent", "onBodySent", ...response]) {
      (this.prototype as any)[name] = function (this: Forwarder, ...args: unknown[]) {
        return this.handler[name]?.(...args);
      };
    }
    addLegacyCallbacks(this);
  }
}

/** A handler with the callbacks of all versions. */
function wrapHandler(handler: any) {
  // undici 8 refuses one that cannot hear of an error.
  if (handler?.onRequestStart) return handler.onConnect || !handler.onResponseError ? handler : new Forwarder(handler);
  if (!$isCallable(handler?.onConnect ?? handler?.onError)) return handler;
  return upstream.dispatcher_dispatcher1_wrapper().wrapHandler(handler);
}

const wrapDispatch = (dispatch: any) => (opts: unknown, handler: unknown) => dispatch(opts, wrapHandler(handler));

function redirect(dispatch: any, maxRedirections: number, opts: any, handler: unknown) {
  const last = (opts: any, handler: unknown) => dispatch({ ...opts, maxRedirections: 0 }, handler);
  const redirectHandler = new (upstream.handler_redirect_handler())(last, maxRedirections, opts, handler);
  redirectHandler.mayComeBack = true;
  return last(redirectHandler.opts, redirectHandler);
}

function decodeLocation(location: unknown) {
  const bytes = Buffer.from(`${location}`, "latin1");
  return bytes.latin1Slice() === location && require("node:buffer").isUtf8(bytes) ? bytes.toString() : location;
}

const levels = ["Agent", "BalancedPool", "Pool", "Client"];

/** For each of undici's dispatchers, which has its options in the argument `at`. */
function adopt(Base: new (...args: any[]) => any, at: number) {
  const { dispatch } = Base.prototype;
  let level = levels.length - 1;
  while (level >= 0 && levels[level] !== Base.name) level--;

  class Adopted extends Base {
    declare [kNative]: NativeClient | undefined;

    constructor(...args: any[]) {
      const isProxyUrl = typeof args[at] === "string" || (Base.name === "ProxyAgent" && args[at] instanceof URL);
      const options = (args[at] = flatten(isProxyUrl ? { uri: args[at] } : args[at]));
      const interceptors: any[] = [];
      for (let i = level < 0 ? levels.length : level; i < levels.length; i++) {
        const some = own(options.interceptors)[levels[i]];
        for (let j = 0; $isArray(some) && j < some.length; j++) {
          const interceptor = some[j];
          // The versions that have cache() ignore this option. Here it would be below `maxRedirections`, which compose() refuses.
          if (interceptor && interceptor[kInterceptorKind] !== "cache") $arrayPush(interceptors, interceptor);
        }
      }
      if (level >= 0) options.interceptors = undefined;
      if (!at) tidy(options);
      options.requestTls &&= own(options.requestTls);
      options.proxyTls &&= own(options.proxyTls);
      super(args[0], args[1]);

      // No private fields: `this` can be a Proxy or an heir of the dispatcher.
      const agent: any = this;
      const frame = AsyncContextFrame.currentGraphFrame();
      // As in node:http, a connection belongs to the Bun.ModuleGraph that made its dispatcher.
      const asOwner = (method: any, a: unknown, b?: unknown) =>
        AsyncContextFrame.graphOf(frame) === AsyncContextFrame.currentGraph()
          ? method.$call(this, a, b)
          : AsyncContextFrame.run(frame, method, this, a, b);
      const resume = agent[kResume];
      if (resume) agent[kResume] = (isSync: unknown) => asOwner(resume, isSync);
      let next = (opts: any, handler: unknown) =>
        ($getByIdDirect(opts, "__bunFetch") && this[kNative]?.dispatch(opts, handler)) ||
        asOwner(super[kDispatch], opts, handler);
      const origin = agent[kOriginless] ? null : agent[kUrl]?.origin;
      for (let i = interceptors.length; i--;) next = interceptors[i](wrapDispatch(next), origin);
      agent[kDispatch] = (opts: any, handler: unknown) => {
        const max = opts.maxRedirections ?? options.maxRedirections;
        return max ? redirect(next, max, { origin: agent[kUrl]?.origin, ...opts }, handler) : next(opts, handler);
      };

      if (at) return;
      let route: () => object | undefined;
      if (Base.name === "Agent") route = (this[kNative] = new NativeClient(this, options)).route;
      else if (Base.name === "ProxyAgent") route = () => agent[kInnerAgent].$fetchRoute();
      else route = routeOfEnvironment(this, options);
      agent.$fetchRoute = function () {
        if (this !== agent || this.dispatch !== dispatch || interceptors.length) return;
        if (!this[kClosed] && !this[kDestroyed]) return route();
      };
    }

    [kClose](): Promise<unknown> {
      return Promise.all([this[kNative]?.end("close"), super[kClose]()]);
    }

    [kDestroy](error: unknown): Promise<unknown> {
      return Promise.all([this[kNative]?.end("destroy", error), super[kDestroy](error)]);
    }
  }
  return Object.defineProperties(Adopted, { name: own({ value: Base.name }), length: own({ value: Base.length }) });
}

/** Whether `text` has `://`, behind an `s` if `isSecure`. */
function endsScheme(text: string, isSecure?: boolean) {
  for (let i = 0; i < text.length; i++) {
    if (text[i] !== ":" || text[i + 1] !== "/" || text[i + 2] !== "/") continue;
    if (!isSecure || text[i - 1] === "s" || text[i - 1] === "S") return true;
  }
  return false;
}

/** For the options of Agent, ProxyAgent and EnvHttpProxyAgent. */
function tidy(options: any) {
  // undici's Client throws on these.
  options.keepAlive = options.socketTimeout = options.requestTimeout = undefined;
  options.idleTimeout = options.maxKeepAliveTimeout = undefined;
  for (const key in options) {
    if (options[key] !== Infinity) continue;
    options[key] = key === "headersTimeout" || key === "bodyTimeout" || key === "connectTimeout" ? 0 : undefined;
  }
  if (!("maxHeaderSize" in options)) options.maxHeaderSize = nativeMaxHeaderSize;
  // As Bun's client reads it: http without a scheme, `DOMAIN\user`.
  const { uri } = options;
  if (typeof uri === "string" && uri) {
    options.uri = endsScheme(uri) ? "" : "http://";
    for (let i = 0; i < uri.length; i++) options.uri += uri[i] === "\\" ? "%5C" : uri[i];
  }
}

/** `throwOnError` and `maxRedirections` of a request, which the dispatchers of undici 7 and 8 refuse. */
function withLegacyOptions(dispatcher: any, given: any) {
  let max = given?.maxRedirections;
  // Ours follow redirects. What compose() returns can have interceptors.redirect(), with a list of headers to strip.
  if (max && ($isProxyObject(dispatcher) || dispatcher instanceof upstream.dispatcher_dispatcher())) max = 0;
  if (given?.throwOnError == null && !max) return dispatcher;
  const send = (opts: object, handler: unknown) => dispatcher.dispatch({ ...opts, throwOnError: undefined }, handler);
  const follow = max ? (opts: object, handler: unknown) => redirect(send, max, opts, handler) : send;
  if (!given.throwOnError) return { dispatch: follow };
  const intercept = upstream.interceptor_response_error()()(follow);
  function dispatch(opts: unknown, handler: any) {
    const { onResponseError } = handler;
    handler.onResponseError = function (controller: unknown, error: any) {
      if (error instanceof errors.ResponseError) {
        const { statusCode, headers, body } = error;
        const message = `Request failed with status code ${statusCode}`;
        error = new errors.ResponseStatusCodeError(message, statusCode, headers, body);
      }
      return onResponseError.$call(this, controller, error);
    };
    return intercept(opts, handler);
  }
  return { dispatch };
}

/** By hand, because the FormData of undici 5 and 6 holds the Blobs of any library. */
function extractBody(entries: Iterable<[string, any]>) {
  const type = new Response(new FormData()).headers.get("content-type")!;
  const boundary = "--" + type.split("=")[1];
  const lines = (text: string) => text.replace(/\r?\n|\r/g, "\r\n");
  const quote = (text: string) => `"${text.replace(/[\r\n"]/g, encodeURIComponent)}"`;
  const parts: any[] = [];
  for (const [name, value] of entries) {
    let head = `${boundary}\r\nContent-Disposition: form-data; name=${quote(lines(name))}`;
    const isText = typeof value === "string";
    if (!isText)
      head += `; filename=${quote(value.name ?? "")}\r\nContent-Type: ${value.type || "application/octet-stream"}`;
    parts.push(Buffer.from(head + "\r\n\r\n"), isText ? Buffer.from(lines(value)) : value, Buffer.from("\r\n"));
  }
  parts.push(Buffer.from(boundary + "--\r\n"));
  const length = parts.reduce((sum, part) => sum + (part.size ?? part.length), 0);
  async function* stream() {
    for (const part of parts) yield* part.stream?.() ?? [part];
  }
  return [{ stream: stream(), length: Number.isFinite(length) ? length : null }, type] as const;
}

function basicAuthorization({ username, password }: URL) {
  return "Basic " + require("node:querystring").unescapeBuffer(`${username}:${password}`).toString("base64");
}

const nativeMaxHeaderSize = 1024 * 1024;
const proxiesOfEnvironment = () => `${envProxyFor("http://")} ${envProxyFor("https://")}`;

function hasValues(object: any) {
  for (const name in own(object)) if (object[name] != null) return true;
  return false;
}
const isPositive = (value: any) => typeof value === "number" && value > 0 && value < Infinity;
/** Native timers tick every 4 seconds. */
const isCoarse = (ms: any) => ms === 0 || (typeof ms === "number" && ms >= 10e3);
const is = (expected: unknown) => (value: unknown) => value === expected;

// What a route says, or what changes nothing for fetch(): these names with any value, and those with some.
// prettier-ignore
const fitAlways = own({
  connect: 1, tls: 1, socketPath: 1, uri: 1, token: 1, auth: 1, headers: 1, requestTls: 1, proxyTls: 1, interceptors: 1,
  maxRedirections: 1, keepAliveTimeoutThreshold: 1, autoSelectFamilyAttemptTimeout: 1, strictContentLength: 1,
  webSocket: 1, eventSource: 1, keepAliveMsecs: 1, maxSockets: 1, maxFreeSockets: 1, maxTotalSockets: 1, timeout: 1,
  rejectUnauthorized: 1,
});
// prettier-ignore
const fitAlwaysInConnect = own({
  autoSelectFamilyAttemptTimeout: 1, ALPNProtocols: 1, requestCert: 1, honorCipherOrder: 1, minDHSize: 1, dhparam: 1,
  sessionTimeout: 1, sessionIdContext: 1, ticketKeys: 1, handshakeTimeout: 1,
});
const fits: Record<string, (value: any) => boolean> = own({
  allowH2: is(false),
  autoSelectFamily: is(true),
  bodyTimeout: isCoarse,
  connections: (count: any) => count === 0 || count >= 256,
  connectTimeout: isCoarse,
  headersTimeout: isCoarse,
  keepAlive: is(true),
  keepAliveMaxTimeout: isPositive,
  keepAliveTimeout: isPositive,
  maxCachedSessions: is(100),
  maxHeaderSize: is(nativeMaxHeaderSize),
  maxResponseSize: is(-1),
  noDelay: is(true),
  pipelining: (count: any) => typeof count === "number" && count % 1 === 0 && count >= 0,
  proxyTunnel: is(false),
  timeout: isCoarse,
});
function hasMisfit(options: any, always: object, isAllowed?: (name: string) => boolean) {
  for (const name in own(options)) {
    if (options[name] != null && !(name in always) && !fits[name]?.(options[name]) && !isAllowed?.(name)) return true;
  }
  return false;
}
function isNativeTls(name: string) {
  const keys = require("internal/tls").nodeClientTlsKeys;
  let i = keys.length - 1;
  while (i >= 0 && keys[i] !== name) i--;
  // Bun's client passes `checkServerIdentity` the certificate without its issuers.
  return name === "secureProtocol" || (name !== "checkServerIdentity" && i >= 0);
}

function routeOfEnvironment(agent: any, options: any) {
  const { [kNoProxyAgent]: direct, [kHttpProxyAgent]: http, [kHttpsProxyAgent]: https } = agent;
  const { httpProxy, httpsProxy, noProxy, token, auth, headers } = options;
  const seen = proxiesOfEnvironment();
  // Bun's client does not take the proxy for http to https.
  const isPlain =
    !hasValues([httpProxy, httpsProxy, noProxy, token, auth, headers]) && (https !== http || http === direct);
  let route: object | undefined;
  return () => {
    const given = isPlain && http.$fetchRoute() && https.$fetchRoute() && direct.$fetchRoute();
    if (given && proxiesOfEnvironment() === seen) return (route ??= own({ ...given, proxy: null }));
  };
}

// Keep in sync with src/http/lib.rs
const enum Phase {
  Connect,
  Head,
  Body,
}
function timeoutError(phase: Phase) {
  if (phase === Phase.Connect) return new errors.ConnectTimeoutError();
  return phase === Phase.Head ? new errors.HeadersTimeoutError() : new errors.BodyTimeoutError();
}

/** MockAgent puts its mocks among the clients of its Agent, which must not send past them. */
const isMock = (client: any) => client?.[kMockAgent]?.isMockActive;

/** Of the caller. An interceptor that drops the hook, as cache() does to refresh, or changes `signal` sends for itself. */
function abortedSignal(opts: any) {
  const signal = opts[kQueuedAbort]?.[kQueuedAbort];
  if (signal?.aborted && signal === opts.signal) return signal;
}

let NativeRequest: any;

class NativeClient {
  #agent: any;
  #options: any;
  #connect: any;
  /** False for none, and undefined for what the environment says. */
  #proxy: any;
  #route: any;
  /** Of each route that may have a request on it. The default agent gets a new one after close(). */
  #sessions = new Map<AbortController, Bun.FetchSession | undefined>();
  #frame = AsyncContextFrame.currentGraphFrame();
  #proxyAgents = new Map<string, any>();

  constructor(agent: any, options: any) {
    const { [kProxy]: proxy, tls, socketPath, connect } = options;
    this.#agent = agent;
    this.#proxy = proxy;
    this.#options = proxy ? proxy.opts : options;
    this.#connect = own(proxy ? proxy.opts.requestTls : { ...tls, socketPath, ...connect });
    // node:tls reads an own `undefined` as true, whatever NODE_TLS_REJECT_UNAUTHORIZED says.
    if ("rejectUnauthorized" in this.#connect)
      this.#connect.rejectUnauthorized = this.#connect.rejectUnauthorized !== false;
    // Bun's client would send `undefined` and `null` as text. An iterator is read in place of the names.
    const headers: any = proxy && own(proxy.headers);
    if (!headers || headers[Symbol.iterator]) return;
    for (const name in headers) if (headers[name] == null) delete headers[name];
    proxy.headers = headers;
  }

  isWatched() {
    const { _events: events, [kClients]: clients } = this.#agent;
    let isWatched = events && (events.connect || events.disconnect || events.connectionError);
    if (clients[kMocked]) clients.$forEach((client: any) => (isWatched ||= isMock(client)));
    return isWatched;
  }

  route = (origin?: string) => {
    if (this.isWatched()) return;
    if (this.#route === undefined) this.#route = this.#findRoute() ?? null;
    const route = this.#route ?? undefined;
    if (!route?.tls) return route;
    // Bun's client has one set of TLS options for the proxy and the origin.
    const proxies = this.#proxy !== undefined ? this.#proxy.url : origin ? envProxyFor(origin) : proxiesOfEnvironment();
    if (!endsScheme(`${proxies}`, true)) return route;
  };

  #findRoute() {
    const options = this.#options;
    const connect = this.#connect;
    const proxy = this.#proxy;
    const { keepAliveTimeout, keepAliveMaxTimeout, proxyTls } = options;
    if (hasMisfit(options, fitAlways) || hasMisfit(connect, fitAlwaysInConnect, isNativeTls)) return;
    if (!proxy) {
      if ($isCallable(options.connect)) return;
    } else if (proxy.protocol === "https:" ? hasValues(proxyTls) : proxy.protocol !== "http:") return;
    else if (hasMisfit(proxyTls, fitAlwaysInConnect, isNativeTls)) return;

    const { headersTimeout, bodyTimeout, connectTimeout, maxRedirections } = options;
    const route = own({ proxy, headersTimeout, bodyTimeout, maxRedirections, timeoutError });
    route.connectTimeout = connect.timeout === Infinity ? 0 : (connect.timeout ?? connectTimeout);
    // Bun's client has the same one for the handshake with the proxy.
    if (proxy?.protocol === "https:" && (route.connectTimeout ?? 10e3) !== (connectTimeout ?? 10e3)) return;
    try {
      if (hasMisfit(connect, fitAlwaysInConnect))
        route.tls = require("internal/tls").nodeClientTlsToNative(own(connect));
    } catch {
      return;
    }
    if (proxy || keepAliveTimeout || keepAliveMaxTimeout) {
      const idle = Math.min(keepAliveTimeout ?? Infinity, keepAliveMaxTimeout ?? Infinity);
      const init = own({ keepAlive: own(idle < Infinity && { idleTimeout: Math.floor(idle / 1e3) || 1 }) });
      route.session = AsyncContextFrame.run(this.#frame, () => new Bun.FetchSession(init));
    }
    if ((connect.allowH2 ?? options.allowH2) === false) route.protocol = "http1.1";
    if (options.pipelining === 0) route.keepalive = false;
    const destroyed = new AbortController();
    this.#sessions.set(destroyed, route.session);
    route.signal = destroyed.signal;
    return route;
  }

  /** For what comes from fetch(). Returns false for what is left to undici's client. */
  dispatch(given: any, handler: unknown) {
    const opts = own(given);
    const origin = `${opts.origin}`;
    const { _events: events, [kClients]: clients } = this.#agent;
    if (opts.servername || isMock(clients.$get(origin)) || isMock(clients.$get(origin + "#http1-only"))) return false;
    // Any library can listen to the default one.
    if (events?.connect && this.#agent !== theDefaultAgent) return false;
    const route = this.route(origin);
    if (route && this.#send(route, origin, opts, handler)) return true;

    const { factory, localAddress, connect } = this.#options;
    const { lookup, socketPath, path, blockList } = this.#connect;
    // These want the socket to the origin.
    if (factory || localAddress || $isCallable(connect) || lookup || socketPath || path || blockList) return false;
    const proxy = this.#proxy === undefined && envProxyFor(origin);
    if (!proxy) return false;
    let proxyAgent = this.#proxyAgents.$get(proxy);
    if (!proxyAgent) {
      const requestTls = hasValues(this.#connect) ? this.#connect : null;
      const options = { ...this.#options, uri: proxy, requestTls, proxyTls: null, token: null, auth: null, headers: null }; // prettier-ignore
      proxyAgent = AsyncContextFrame.run(this.#frame, () => new (upstream.dispatcher_proxy_agent())(options));
      this.#proxyAgents.$set(proxy, proxyAgent);
    }
    proxyAgent.dispatch(given, handler);
    return true;
  }

  #send(route: any, origin: string, opts: any, handler: unknown) {
    const { path, method, headersTimeout, bodyTimeout } = opts;
    // fetch() passes an iterable on, and the bytes or the file in it if it has them. What retries or redirects wraps it.
    let upload = opts.body;
    while (upload?.[kBody]) upload = upload[kBody];
    const body = ($isObject(upload) && $getByIdDirectPrivate(upload, "wholeBody")) || opts.body;
    const isWhole = !$isObject(body) || ArrayBuffer.isView(body) || body instanceof ArrayBuffer || body instanceof Blob;
    const url = URL.parse(origin + path);
    if (url?.origin !== origin || url.href !== origin + path || url.href.includes("#")) return false;
    if (opts.upgrade || opts.onInfo || opts.responseHeaders || opts.allowH2 || opts.typeOfService != null) return false;
    if (opts.idempotent === false || opts.headers?.next || !(isWhole || body[Symbol.asyncIterator])) return false;
    if (!isCoarse(headersTimeout ?? 0) || !isCoarse(bodyTimeout ?? 0) || /^(connect|track)$/i.test(method))
      return false;

    NativeRequest ??= class extends upstream.core_request() {
      /** Native code publishes for what it sends. */
      get channels() {
        return undefined;
      }
    };
    const request = new NativeRequest(origin, own({ ...opts, body, throwOnError: null }), handler);
    if ((request.host ?? url.host) !== url.host || (request.body && /^(get|head|trace)$/i.test(method))) return false;
    if (
      route.proxy &&
      request.headers.some((it: unknown, i: number) => i % 2 === 0 && /^proxy-authorization$/i.test(`${it}`))
    )
      return false;
    const { contentLength } = request;
    if (!isWhole && contentLength != null) request.headers.push("content-length", `${contentLength}`);
    if ((headersTimeout ?? bodyTimeout) != null) {
      route = own({ ...route, headersTimeout: headersTimeout ?? route.headersTimeout });
      route.bodyTimeout = bodyTimeout ?? route.bodyTimeout;
    }
    this.#carry(request, route, opts);
    return true;
  }

  async #carry(request: any, route: any, opts: any) {
    const controller = new AbortController();
    let pending: Promise<Response> | undefined, resume: (() => void) | undefined;
    const abort = (error?: unknown) => {
      if (request.aborted || request.completed) return;
      upstream.core_util().errorRequest(this.#agent, request, error || new errors.RequestAbortedError());
      controller.abort();
      resume?.();
    };
    try {
      request.onRequestStart(abort, null);
      // A revalidation of cache() keeps the controller to itself.
      const signal = abortedSignal(opts);
      if (signal) request.onQueuedAbort(signal.reason);
      if (request.aborted) return;
      const headers: [string, string][] = [];
      for (let i = 0; i < request.headers.length; i += 2) {
        for (const value of [request.headers[i + 1]].flat()) headers.push([request.headers[i], value]);
      }
      const { method, body, reset } = request;
      const keepalive = reset == null ? undefined : !reset;
      const init = {
        method,
        headers,
        body,
        keepalive,
        redirect: "manual",
        decompress: false,
        signal: controller.signal,
      };
      const response: any = await (pending = fetch(request.origin + request.path, own(init), route));
      if (request.aborted) return;
      const received = response.headers.toJSON();
      if (received["set-cookie"]?.length === 1) received["set-cookie"] = received["set-cookie"][0];
      request.onResponseStarted();
      let hasRoom = request.onResponseStart(response.status, received, () => resume?.(), response.statusText);
      for (const reader = response.body?.getReader(); reader;) {
        if (!hasRoom && !request.aborted) await new Promise<void>(resolve => (resume = resolve));
        const { done, value } = await reader.read();
        if (done || request.aborted) break;
        hasRoom = request.onResponseData(Buffer.from(value.buffer, value.byteOffset, value.length));
      }
      if (!request.aborted) request.onResponseEnd([]);
    } catch (error: any) {
      const isNative = pending && error !== route.signal.reason && !$isProxyObject(error);
      if (isNative && Object.isExtensible(error)) error.$nativeFetchError = !(error instanceof errors.UndiciError);
      abort(error);
    }
  }

  end(how: "close" | "destroy", error?: unknown) {
    const proxyAgents = [...this.#proxyAgents.values()];
    this.#proxyAgents.clear();
    this.#route = undefined;
    const routes = Array.from(this.#sessions, async ([destroyed, session]) => {
      session?.close();
      if (how === "destroy") destroyed.abort(error);
      await whenUnfollowed(destroyed.signal);
      session?.close();
      this.#sessions.delete(destroyed);
    });
    return Promise.all([...routes, ...proxyAgents.map(agent => agent[how](error))]);
  }
}

let theDefaultAgent: any;
/** `--isolate=modules` closes the sockets of a file, and tells nobody. */
let forgetClosed: () => void;

/** Every library shares it, so it stays open. */
function defaultAgent() {
  if (theDefaultAgent) return (forgetClosed(), theDefaultAgent);
  const options = { maxHeaderSize: undefined };
  const agent = (theDefaultAgent = AsyncContextFrame.run(undefined, () => new (upstream.dispatcher_agent())(options)));
  const { dispatch, [kNative]: native, [kClients]: clients, [kDispatch]: send } = agent;
  let generation = testIsolationGeneration();
  forgetClosed = () => {
    if (generation === (generation = testIsolationGeneration())) return;
    clients.$forEach((client: any, key: unknown) => client[kMockAgent] || clients.$delete(key));
    native.end("close");
  };
  agent[kDispatch] = (opts: unknown, handler: unknown) => (forgetClosed(), send(opts, handler));
  agent.$fetchRoute = function () {
    if (this === agent && this.dispatch === dispatch && !native.isWatched()) return null;
  };
  const done = (callback: any) => () => (callback ? callback(null, null) : null);
  agent.close = (callback: unknown) => (forgetClosed(), agent[kClose]().then(done(callback)));
  agent.destroy = (error: unknown, callback: unknown) => {
    if ($isCallable(error)) [error, callback] = [undefined, error];
    forgetClosed();
    return agent[kDestroy](error || new errors.ClientDestroyedError()).then(done(callback));
  };
  return agent;
}

export default {
  abortedSignal,
  addLegacyCallbacks,
  adopt,
  basicAuthorization,
  decodeLocation,
  defaultAgent,
  envProxyFor,
  extractBody,
  flatten,
  isNoProxy,
  kInnerAgent,
  kMocked,
  kProxy,
  redirect,
  shadowInherited,
  timeoutError,
  tls: { connect: connectTls },
  webidl: { is: { FormData: () => true } },
  withLegacyOptions,
  wrapDispatch,
  wrapHandler,
};

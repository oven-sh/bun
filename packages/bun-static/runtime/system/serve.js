// Bun.serve. A server with options that are invalid or unknown here, such as HTML routes or HTTP/2, is the engine's.
// Spelled: \bserve\b

const { Request, Response, arrivalOf, noteServerOfEngine } = require("./bodies");
const { OF_TLS, TLS_DEFAULTS, hasNoTLS, mayBeProxyOfList } = require("./tlsOptions");
const { Exchange } = require("./exchanges");
const { bytesIn, codedTypeError, copyOf } = require("./interfaces");
const { addressOf, asNativeClass, call, receivers, start, warn } = require("./serving");

const [EACCES, EADDRINUSE] = [-13, -98];
const invalid = message => codedTypeError("ERR_INVALID_ARG_TYPE", message);

// Options, as in ServerConfig.rs

const FOR_ENGINE = ["app", "baseURI"];
const isGiven = x => x != null && x !== "";
const isPort = port => Number.isInteger(port) && port >= 0 && port <= 65535;
const isText = x => typeof x === "string";
const firstName = (...names) => names.find(x => isGiven(x) && x !== false) ?? "";
function defaultPort() {
  const texts = ["BUN_PORT", "PORT", "NODE_PORT"].map(name => $sys.serverVariable(name)[0] ?? "");
  const options = $sys.startupOptions().flatMap(option => option.split(/(?<=^--port)=/));
  if (options.includes("--port")) texts.push(options[options.lastIndexOf("--port") + 1]);
  return +(texts.find(text => /^\+?\d+$/.test(text) && isPort(+text)) ?? 3000);
}
/** The contexts of TLS of the servers that listen. Others with the same options share them, and so their sessions. */
const contextsInUse = new Map();
/** The program may change its lists and bytes later. */
function snapshotOf(x) {
  const bytes = bytesIn(x);
  return bytes ? copyOf(bytes) : Array.isArray(x) ? Array.from(x, snapshotOf) : x;
}
/** The first one is the default, and the others are for their names. */
function certificatesOf(tls) {
  if (mayBeProxyOfList(tls)) return;
  const certificates = [];
  const list = Array.isArray(tls) ? tls : tls ? [tls] : [];
  for (let n = 0, count = list.length; n < count; n++) {
    const given = list[n];
    if (!$isObject(given) || ![null, Object.prototype].includes(Object.getPrototypeOf(given))) return;
    // A copy would lack the options that are not listed.
    if ($prelude.partsOfProxy(given) || Object.getOwnPropertyNames(given).length > Object.keys(given).length) return;
    const options = { __proto__: null };
    for (const key of new Set([...OF_TLS, "ALPNProtocols", ...Object.keys(given)])) {
      const value = $optionsIn(given)[key];
      if ((value === null && key in TLS_DEFAULTS) || mayBeProxyOfList(value)) return;
      if (OF_TLS.includes(key)) options[key] = value;
      else if (key === "ALPNProtocols" ? value != null : value) return;
    }
    if (hasNoTLS(options)) continue;
    const name = options.serverName ?? options.servername ?? "";
    if (!(options.cert || options.certFile)) return;
    if (!isText(name) || name.includes("\0") || (certificates.length && !name)) return;
    const context = require("./contexts").contextFor(options, true, true, () => [...contextsInUse.values()].flat());
    for (const key in options) options[key] = snapshotOf(options[key]);
    if (!context) return;
    certificates.push({ context, name, options, files: context.stamp && require("./tlsFiles").filesOf(context) });
  }
  return certificates;
}
/** Undefined for those of the engine. The listener is the one that reloads. */
function readOptions(given, listener) {
  if (!$isObject(given)) return;
  const options = $optionsIn(given);
  const { development = listener?.development ?? false, http1 = true, id = "" } = options;
  if (FOR_ENGINE.some(key => isGiven(options[key])) || !hasNoTLS(options)) return;
  // A reload does not make it a server of node:http.
  const { onNodeHTTPRequest } = options;
  if (isGiven(onNodeHTTPRequest) && !(listener && typeof onNodeHTTPRequest === "function")) return;
  if (options.http2 || options.http3 || !http1) return;
  if ($isObject(development)) {
    const {
      hmr = true,
      console = true,
      chromeDevToolsAutomaticWorkspaceFolders: folders = true,
      allowedHosts,
    } = $optionsIn(development);
    if (allowedHosts != null || [hmr, console, folders].some(flag => typeof flag !== "boolean")) return;
  }

  const { routes: table = options.static } = options;
  const hasRoutes = table !== undefined && !Array.isArray(table);
  const routes = hasRoutes && $isObject(table) ? require("./routes").readRoutes(table) : undefined;
  if (hasRoutes && !routes) return;
  const handlers = [options.webSocket, options.websocket].find(isGiven);
  const webSocket = $isObject(handlers) ? require("./peers").readWebSocketOptions(handlers) : undefined;
  if (handlers !== undefined && !webSocket) return;
  const [onRequest, onError] = [options.fetch, options.error].map(callback =>
    isGiven(callback) ? { callback, context: $sys.context() } : undefined,
  );
  if ([onRequest, onError].some(handler => handler && typeof handler.callback !== "function")) return;
  const count = routes ? routes.handled.length + routes.fixed.length : listener?.handled.length;
  if (!onRequest && !listener?.onRequest && !count) return;

  const {
    idleTimeout,
    maxRequestBodySize: limit,
    port: givenPort,
    reusePort = !!$sys.serverVariable("NODE_UNIQUE_ID"),
  } = options;
  if (idleTimeout != null && !(Number.isSafeInteger(idleTimeout) && idleTimeout <= 255)) return;
  const port = !isGiven(givenPort) ? defaultPort() : isText(givenPort) ? +givenPort : givenPort;
  const [hostname, unix] = [firstName(options.hostname, options.host), firstName(options.unix)];
  if (!isPort(port) || ![hostname, unix, id ?? ""].every(isText)) return;
  if (!/^[\w.:[\]%-]*$/.test(hostname) || (hostname && unix) || unix.includes("\0", 1)) return;
  const certificates = certificatesOf(options.tls);
  // prettier-ignore
  return certificates && {
    routes, webSocket, onRequest, onError, development: !!development, certificates, idleTimeout,
    ofDevelopment: $isObject(development) ? { ...development } : !!development,
    maxBodySize: typeof limit === "number" ? limit : 128 * 2 ** 20,
    place: { id: id ?? "", port: port + 0, hostname, unix, reusePort: !!reusePort, ipv6Only: !!options.ipv6Only },
  };
}

// The state of a server

let lastRouteKey = 0;
/** A handler with the names of its parameters. That of "fetch" has none, not even an empty list. */
class Route {
  key = --lastRouteKey;
  constructor(listener, { callback, context }, names) {
    [this.listener, this.callback, this.context, this.names] = [listener, callback, context, names];
  }
  receive(id, method, url, lines, values, hasBody, mayUpgrade, oddTarget, isTurn) {
    $sys.setContext(this.context);
    const exchange = new Exchange(id, this.listener, method, url, lines, mayUpgrade !== 0, oddTarget);
    const request = this.names
      ? require("./routes").routedRequest(exchange, hasBody, this.names, values)
      : exchange.newRequest(hasBody, Request);
    exchange.handle(this.callback, request, isTurn);
  }
}
const releaser = id => () => $prelude.soon(() => call($sys.serverFree, [id]));

class Listener {
  server;
  onRequest;
  onError;
  webSocket;
  /** The routes that are functions. Unlike the others, they outlast a reload without routes. */
  handled = [];
  peers = 0;
  /** For the addresses of "fetch". */
  firstPort;
  isListening = false;
  isTerminated = false;
  /** Once a reload has needed it, the engine's server has the port. */
  real;
  /** The options that no reload changes, in case the engine's server needs them. */
  #settings;
  #token;
  #certificates;
  #contexts;
  #routes = [];
  #fd = -1;
  #isHeld = false;
  /** Until its last connection has closed. */
  isOpen = false;
  /** While "stop" walks the connections, which their handlers must not do again. */
  #isClosing = false;
  #closed;
  constructor(id, { place, development, certificates, idleTimeout, maxBodySize, ofDevelopment }) {
    [this.id, this.place, this.development] = [id, place, development];
    this.#settings = { __proto__: null, idleTimeout, maxRequestBodySize: maxBodySize, development: ofDevelopment };
    this.protocol = certificates.length ? "https" : "http";
    this.#certificates = certificates;
    this.#contexts = certificates.map(({ context }) => context);
    this.#token = $prelude.whenUnused(releaser(id));
  }
  /** As "add_routes" of mod.rs. It returns false and changes nothing if a route needs the engine. */
  configure({ routes, onRequest = this.onRequest, onError = this.onError, webSocket = this.webSocket }) {
    const { id } = this;
    const { handled, fixed, excluded } = routes ?? { handled: this.handled, fixed: [], excluded: [] };
    const fallback = onRequest && new Route(this, onRequest);
    const all = fallback ? [fallback] : [];
    const add = (method, path, route, upgrades = false) =>
      $sys.serverHandlerRoute(id, method, path, route?.key ?? 0, route?.names?.length ?? 0, upgrades);
    const takesAll = ({ method, path }) => !method && path === "/*";
    for (const handler of handled) {
      const [{ method, path }, route] = [handler, new Route(this, handler, handler.names)];
      (all.push(route), add(method, path, route));
      if (webSocket && (!method || method === "GET")) add(method, path, route, true);
    }
    for (const path of excluded) (add("HEAD", path, fallback), add("", path, fallback));
    const withHead = new Set(handled.flatMap(({ method, path }) => (method === "HEAD" ? path : [])));
    for (const { method, path, content } of fixed) {
      const answersHead = (!method || method === "GET") && !withHead.has(path);
      if (call(content[0], [id, method, path, answersHead, ...content.slice(1)]) !== 0)
        return ($sys.serverUseRoutes(id, false), false);
    }
    if (this.development) $sys.serverInfoRoute(id, "GET", "/bun:info", !!this.place.unix);
    if (webSocket && !handled.some(takesAll)) add("GET", "/*", fallback, true);
    if (!handled.some(takesAll) && !fixed.some(takesAll)) add("", "/*", fallback);
    if (webSocket) call($sys.serverWebSockets, [id, ...webSocket.behavior]);
    $sys.serverUseRoutes(id, true);
    this.#register(this.isOpen, all);
    [this.handled, this.onRequest, this.onError, this.webSocket] = [handled, onRequest, onError, webSocket];
    return true;
  }
  /** Nothing but the program refers to a closed server. */
  #register(isOpen, routes) {
    for (const route of this.#routes) receivers.delete(route.key);
    if (isOpen) for (const route of routes) receivers.set(route.key, route);
    isOpen ? receivers.set(this.id, this) : receivers.delete(this.id);
    if (isOpen !== this.isOpen) $prelude.expectEvents(isOpen ? 1 : -1);
    [this.isOpen, this.#routes] = [isOpen, routes];
  }
  /** Returns false if the engine has to say what is wrong. */
  listen() {
    const { unix, hostname, port, reusePort, ipv6Only } = this.place;
    const fd = $sys.serverListen(this.id, unix, hostname, port, reusePort, ipv6Only);
    if ($prelude.mayOpenAgain(fd, true)) return this.listen();
    if (fd < 0) throw listenError(fd, this.place);
    if (!(fd >= 0)) return false;
    this.#register(true, this.#routes);
    this.firstPort = this.port ?? port;
    if (this.#contexts.length) contextsInUse.set(this, this.#contexts);
    [this.#fd, this.isListening] = [fd, true];
    return (this.hold(true), true);
  }
  hold(wantsTo) {
    const isHeld = wantsTo && this.isOpen;
    if (isHeld !== this.#isHeld) $prelude.hold(isHeld ? 1 : -1);
    if (this.isListening) $sys.noteListener(this.#fd, true, isHeld);
    this.#isHeld = isHeld;
  }
  get port() {
    if (!this.place.unix) return $sys.serverAddress(this.id)[1] ?? this.real?.port ?? this.place.port;
  }
  origin(defaultHost, port) {
    const host = this.place.hostname || defaultHost;
    return `${this.protocol}://${/^[^[]*:/.test(host) ? `[${host}]` : host}:${port}`;
  }
  reload(given) {
    if (this.real) return this.#reloadInEngine(given);
    const options = readOptions(given, this);
    if (!options || !this.configure(options)) return this.#moveToEngine(given);
    if (options.development !== this.development)
      warn("A running server keeps its `development` option. Restart it to change that.");
  }
  #moveToEngine(given) {
    const routes = {};
    for (const { method, path, callback } of this.handled)
      routes[path] = method ? { ...routes[path], [method]: callback } : callback;
    const tls = this.#certificates.map(require("./movedserver").optionsOfCertificate);
    const current = {
      routes,
      fetch: this.onRequest?.callback,
      error: this.onError?.callback,
      webSocket: this.webSocket?.asRead(),
      tls: tls.length > 1 ? tls : tls.at(0),
    };
    // Bun wants some route.
    if (!this.onRequest && !this.handled.length) routes["/"] = new Response();
    const options = { __proto__: this.#settings, ...current, id: null };
    const remaining = this.#readRemaining(given);
    // If the options are invalid, this throws while the server still runs.
    withTrialServer(options, trial => trial.reload(given));
    if (!this.isListening) return;
    const [{ port }, isHeld] = [this, this.#isHeld];
    const converted = require("./movedserver").optionsForEngine(this, options);
    noteServerOfEngine();
    let real;
    try {
      $sys.serverLend(this.id, true);
      real = $inEngine("Bun.serve")({ __proto__: converted, ...this.place, port });
    } finally {
      $sys.serverLend(this.id, false);
    }
    this.stop(false, true);
    this.real = real;
    if (!isHeld) this.real.unref();
    this.#reloadInEngine(given, remaining);
  }
  /** The new routes for the connections that are still here. A body cannot be read once the engine has had it. */
  #readRemaining(given) {
    if (!this.isOpen || !$isObject(given)) return;
    const { optionsForEngine, withoutEngine, askAgain } = require("./movedserver");
    const converted = optionsForEngine(this, given);
    const { fetch, routes = converted.static } = converted;
    const read = routes => readOptions({ __proto__: null, fetch, routes }, this);
    return read(withoutEngine(routes)) ?? read({ "/*": askAgain });
  }
  #reloadInEngine(given, remaining = this.#readRemaining(given)) {
    const { optionsForEngine, askAgain } = require("./movedserver");
    this.real.reload(optionsForEngine(this, given));
    const { error, webSocket, websocket } = $optionsIn(given);
    const handlers = [webSocket, websocket].find(isGiven);
    if (handlers) this.webSocket = require("./peers").readWebSocketOptions(handlers) ?? this.webSocket;
    if (isGiven(error)) this.onError = { callback: error, context: $sys.context() };
    if (!this.isOpen || !remaining || this.configure(remaining)) return;
    this.configure({ ...remaining, routes: require("./routes").readRoutes({ "/*": askAgain }) });
  }
  closeIdle() {
    return this.#isClosing ? 0 : call($sys.serverCloseIdle, [this.id]);
  }
  /** Whether its connections still take requests, although the engine's server has the port. */
  #hasSuccessor = false;
  stop(closesAll, hasSuccessor = false) {
    const closed = this.isOpen ? (this.#closed ??= Promise.withResolvers()).promise : Promise.resolve();
    if (
      this.isListening ||
      (this.#hasSuccessor && !this.#isClosing) ||
      (closesAll && !this.isTerminated && !this.#isClosing)
    ) {
      if (this.isListening) $sys.noteListener(this.#fd, false, false);
      [this.isListening, this.isTerminated, this.#hasSuccessor] = [false, closesAll, hasSuccessor];
      contextsInUse.delete(this);
      if (closesAll) this.hold(false);
      this.#isClosing = true;
      try {
        call($sys.serverStop, [this.id, closesAll, hasSuccessor, hasSuccessor ? "" : this.place.unix]);
      } finally {
        this.#isClosing = false;
      }
    }
    return this.real?.stop(closesAll).then(() => closed) ?? closed;
  }
  onEnd() {
    this.#register(false, []);
    this.hold(false);
    $prelude.soon(() => this.#closed?.resolve());
  }
}
/** Calls the function with a server of the engine that no client reaches. */
function withTrialServer(options, f) {
  const trial = $inEngine("Bun.serve")({
    __proto__: options,
    hostname: "",
    host: "",
    unix: `\0${crypto.randomUUID()}`,
  });
  try {
    return f(trial);
  } finally {
    trial.stop(true);
  }
}
function listenError(errno, { unix, hostname, port }) {
  const error = require("./errors").systemError(errno, "listen", unix);
  if (errno === EADDRINUSE && !unix) error.message = `Failed to start server. Is port ${port} in use?`;
  if (errno === EACCES && !unix) error.message = `permission denied ${hostname || "0.0.0.0"}:${port}`;
  if (unix || hostname) error.address = unix || hostname;
  return unix ? error : Object.assign(error, { port });
}

// What the program sees

/** Undefined for a Request that none of these servers has received. */
function exchangeOf(request, complaint) {
  const exchange = arrivalOf(request);
  if (!exchange && !(request instanceof Request)) throw invalid(complaint);
  return exchange;
}
function requestFor(listener, input, init) {
  if (input instanceof Request) return input.bodyUsed ? new Request(input) : Request.prototype.clone.call(input);
  const text = $isObject(input) ? $prelude.hrefFor(input) : input;
  if (!isText(text)) {
    const type = input === null ? "null" : typeof input;
    throw invalid(
      `fetch() expects a string, but received ${type[0].toUpperCase()}${type.slice(1).replace("int", "Int")}`,
    );
  }
  if (!text) throw new Error("fetch() URL must not be a blank string.");
  const url = /^\/(?!\/)/.test(text) ? listener.origin("0.0.0.0", listener.firstPort) + text : text;
  const { method, headers, body } = $optionsIn($isObject(init) ? init : {});
  return require("./bodies").requestWithAnyURL(url, { method, headers, body });
}
const classes = { __proto__: null };
/** Each of the two has its own prototype. */
function newClass(name) {
  class Server {
    #listener;
    #address;
    #url;
    constructor(listener) {
      this.#listener = listener;
    }
    get address() {
      const { id, place, real } = this.#listener;
      return (this.#address ??= place.unix || real?.address || addressOf($sys.serverAddress(id)));
    }
    closeIdleConnections() {
      return this.#listener.closeIdle() + (this.#listener.real?.closeIdleConnections() ?? 0);
    }
    get development() {
      return this.#listener.development;
    }
    fetch(input, init = undefined) {
      const { onRequest, real } = this.#listener;
      if (real) return real.fetch(input, init);
      const outer = $sys.context();
      try {
        if (!onRequest) throw new Error("fetch() requires the server to have a fetch handler");
        const request = requestFor(this.#listener, input, init);
        $sys.setContext(onRequest.context ?? outer);
        const result = Reflect.apply(onRequest.callback, this, [request, this]);
        if (Error.isError(result)) throw result;
        if (result == null) throw new Error("fetch() returned an empty value");
        require("./bodies").setURLOfResponse(result, request.url);
        return Promise.resolve(result);
      } catch (error) {
        return Promise.reject(error);
      } finally {
        $sys.setContext(outer);
      }
    }
    get hostname() {
      const { unix, hostname } = this.#listener.place;
      if (!unix) return hostname || "localhost";
    }
    get id() {
      return this.#listener.place.id;
    }
    get pendingRequests() {
      const { id, real } = this.#listener;
      return $sys.serverPendingRequests(id) + (real?.pendingRequests ?? 0);
    }
    get pendingWebSockets() {
      const { peers, real } = this.#listener;
      return peers + (real?.pendingWebSockets ?? 0);
    }
    get port() {
      return this.#listener.port;
    }
    get protocol() {
      return this.#listener.protocol;
    }
    publish(topic, ...rest) {
      const size = require("./peers").publish(this.#listener, topic, rest);
      return this.#listener.real?.publish(topic, ...rest) || size;
    }
    ref() {
      return (this.#listener.hold(true), this.#listener.real?.ref(), this);
    }
    reload(options, _) {
      return (this.#listener.reload(options), this);
    }
    requestIP(request) {
      const { place, real } = this.#listener;
      const exchange = exchangeOf(request, "server.requestIP() expects a Request object");
      if (!exchange) return real?.requestIP(request) ?? null;
      return place.unix ? null : addressOf($sys.exchangeAddress(exchange.id));
    }
    stop(closesAll) {
      return this.#listener.stop(closesAll === true);
    }
    subscriberCount(topic) {
      const { id, real } = this.#listener;
      if (topic == null) throw invalid("subscriberCount requires a topic name as a string");
      return $sys.serverSubscribers(id, `${topic}`) + (real?.subscriberCount(topic) ?? 0);
    }
    timeout(request, seconds) {
      const { real } = this.#listener;
      if (request == null) throw codedTypeError("ERR_MISSING_ARGS", "Not enough arguments to 'timeout'. Expected 2.");
      if (typeof seconds !== "number") throw new Error("timeout() requires a number");
      const exchange = exchangeOf(request, "timeout() requires a Request object");
      exchange ? $sys.exchangeTimeout(exchange.id, seconds) : real?.timeout(request, seconds);
    }
    unref() {
      return (this.#listener.hold(false), this.#listener.real?.unref(), this);
    }
    upgrade(request, options = undefined) {
      const listener = this.#listener;
      if (listener.real && !arrivalOf(request)) return listener.real.upgrade(request, options);
      if (!listener.webSocket)
        throw invalid('To enable websocket support, set the "websocket" object in Bun.serve({})');
      if (listener.isTerminated) return false;
      const exchange = exchangeOf(request, "upgrade requires a Request object");
      // The engine knows whether one of its servers has received it.
      if (!exchange)
        return (
          $prelude.isHost(request) &&
          withTrialServer({ fetch() {}, websocket: { message() {} } }, trial => trial.upgrade(request))
        );
      if (exchange.isOver) return false;
      if (exchange.listener !== listener)
        throw invalid("upgrade() must be called on the same server that received the request");
      return require("./peers").upgrade(exchange, request, options);
    }
    get url() {
      const { unix } = this.#listener.place;
      return (this.#url ??= new URL(
        !unix ? this.#listener.origin("localhost", this.#listener.port) : $sys.serverSocketURL(unix)[0],
      ));
    }
    [Symbol.dispose]() {
      this.#listener.stop(true);
    }
  }
  Object.defineProperty(Server.prototype.publish, "length", { value: 3 });
  Object.defineProperty(Server.prototype[Symbol.dispose], "displayName", { value: "[Symbol.dispose]" });
  delete asNativeClass(Object.defineProperty(Server, "name", { value: name })).prototype.constructor;
  $prelude.addUnexported(name, Server.prototype);
  return Server;
}

function create(options) {
  const { certificates, idleTimeout, maxBodySize, development } = options;
  const id = $sys.serverNew(certificates.at(0)?.context.id ?? 0, idleTimeout ?? 10, maxBodySize, idleTimeout == null);
  if (!id) return;
  const listener = new Listener(id, options);
  certificates.forEach(({ context, name }, n) => name && $sys.serverAddName(id, name, context.id, n > 0));
  const name = certificates.length ? "HTTPSServer" : "HTTPServer";
  listener.server = new (classes[name] ??= $making(() => newClass(name)))(listener);
  if (listener.configure(options) && listener.listen()) return listener.server;
}
$provide("Bun.serve", function serve(given) {
  const options = !$isInModuleGraph() && readOptions(given);
  return (options && start() && create(options)) || (noteServerOfEngine(), $inEngine("Bun.serve")(...arguments));
});

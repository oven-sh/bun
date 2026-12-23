// fetch() and the classes of the web are Bun's. The rest is undici's own code (internal/undici), which loads when a program gets to it.
const kEmptyObject = Object.create(null);

var fetch: (input: string | URL | Request, init?: object) => Promise<Response> = Bun.fetch;
const fetchWithoutDispatcher = $bindgen("fetch.bind.ts", "fetchWithoutDispatcher");
const routeOrDispatcher = $bindgen("fetch.bind.ts", "routeOrDispatcher");

class FileReader extends EventTarget {
  constructor() {
    super();
  }

  static EMPTY = 0;
  static LOADING = 1;
  static DONE = 2;
}

function notImplemented(): never {
  throw new Error("This function is not yet implemented in Bun");
}

function invalidArgument(message: string) {
  return new (require("internal/undici/upstream").core_errors().InvalidArgumentError)(message);
}

/** Not one that script has put on Object.prototype. */
function dispatcherOf(options: any) {
  const dispatcher = options?.dispatcher;
  return dispatcher === ({} as any).dispatcher ? undefined : dispatcher;
}

// https://github.com/nodejs/undici/blob/v8.14.1/index.js#L74-L119
function resolve(url: any, opts: any) {
  const util = require("internal/undici/upstream").core_util();
  if (!url || (typeof url !== "string" && typeof url !== "object")) throw invalidArgument("invalid url");
  if (opts != null && typeof opts !== "object") throw invalidArgument("invalid opts");

  if (opts?.path != null) {
    if (typeof opts.path !== "string") throw invalidArgument("invalid opts.path");
    url = new URL(util.parseOrigin(url).origin + (opts.path.startsWith("/") ? "" : "/") + opts.path);
  } else {
    opts ||= typeof url === "object" ? url : {};
    url = util.parseURL(require("internal/url").isURL(url) ? url.href : url);
  }

  const { agent: _agent, dispatcher: _dispatcher, ...rest } = opts;
  rest.origin = url.origin;
  rest.path = url.pathname + url.search;
  rest.method ||= opts.method || (rest.body ? "PUT" : "GET");
  return rest;
}

/**
 * An object representing a URL.
 * @typedef {Object} UrlObject
 * @property {string | number} [port]
 * @property {string} [path]
 * @property {string} [pathname]
 * @property {string} [hostname]
 * @property {string} [origin]
 * @property {string} [protocol]
 * @property {string} [search]
 */

/**
 * @typedef {import('http').IncomingHttpHeaders} IncomingHttpHeaders
 * @typedef {'GET' | 'HEAD' | 'POST' | 'PUT' | 'DELETE' | 'CONNECT' | 'OPTIONS' | 'TRACE' | 'PATCH'} HttpMethod
 * @typedef {import('stream').Readable} Readable
 * @typedef {import('events').EventEmitter} EventEmitter
 */

// NOT IMPLEMENTED
// *   idempotent?: boolean;
// *   onInfo?: (info: { statusCode: number, headers: Object<string, string | string[]> }) => void;
// *   responseHeader: 'raw' | null;
// *   upgrade?: boolean | string | null;
// *   blocking?: boolean;

/**
 * Performs an HTTP request.
 * @param {string | URL | UrlObject} url
 * @param {{
 *   dispatcher: Dispatcher;
 *   method: HttpMethod;
 *   signal?: AbortSignal | EventEmitter | null;
 *   maxRedirections?: number;
 *   body?: string | Buffer | Uint8Array | Readable | null | FormData;
 *   headers?: IncomingHttpHeaders | string[] | null;
 *   query?: Record<string, any>;
 *   reset?: boolean;
 *   throwOnError?: boolean;
 * }} [options]
 * @returns {{
 *   statusCode: number;
 *   headers: IncomingHttpHeaders;
 *   body: ResponseBody;
 *   trailers: Object<string, string>;
 *   opaque: *;
 *   context: Object<string, *>;
 * }}
 */
interface RequestOptions {
  path?: string | null;
  method?: string | null;
  signal?: AbortSignal | null;
  maxRedirections?: number;
  body?: $Node.BodyInit;
  headers?: $Node.HeadersInit | null;
  query?: ConstructorParameters<typeof globalThis.URLSearchParams>[0] | null;
  reset?: boolean;
  throwOnError?: boolean;
  opaque?: unknown;
  headersTimeout?: number | null;
  bodyTimeout?: number | null;
}

const refusedByUndici = /^(expect|keep-alive|transfer-encoding|upgrade):|^connection:(?!.*close|keep-alive$)/i;

/** What fetch() takes, as every version of undici takes it. */
function toUndiciHeaders(given: any, url: URL, type: unknown) {
  if ($isArray(given) && !$isArray(given[0] ?? given)) return given;
  const isList = given && require("internal/undici/upstream").core_util().hasSafeIterator(given);
  const entries = Object.entries(isList ? new Headers(given).toJSON() : given || {});
  const kept = entries.filter(([name, value]) => !refusedByUndici.test(`${name}:${value}`));
  const isSame = !isList && kept.length === entries.length;
  const { length } = kept;
  if ((url.username || url.password) && !kept.some(([name]) => /^authorization$/i.test(name)))
    kept.push(["authorization", require("internal/undici/bun").basicAuthorization(url)]);
  if (type && !kept.some(([name]) => /^content-type$/i.test(name))) kept.push(["content-type", type]);
  return isSame && kept.length === length ? given || undefined : Object.fromEntries(kept);
}

/** undici goes by `size`, which is not true of a pipe or of a file in /proc or /sys. This reads what fetch() reads. No more than `size` is read of a file that was asked. */
async function withTrueSize(value: any, isPart: boolean) {
  const { stat, bytes, stream } = Blob.prototype as any;
  const stats = $inheritsBlob(value) && (await stat.$call(value));
  if (!stats || (stats.isFile?.() && stats.size >= 32 * 1024)) return value;
  if (isPart) return new File([await bytes.$call(value)], (value as File).name ?? "", { type: value.type });
  const isS3 = !stats.isFile;
  return isS3 ? stream.$call(value) : new Blob([await bytes.$call(value)], { type: value.type });
}

async function toUndiciBody(body: any, dispatcher: unknown) {
  if ($inheritsBlob(body)) return withTrueSize(body, false);
  // Another copy of undici knows its own FormData only.
  const isOurs = dispatcher instanceof require("internal/undici/upstream").dispatcher_dispatcher();
  if (!isOurs || body instanceof URLSearchParams) return new Response(body).blob();
  const copy = new FormData();
  let isSame = true;
  for (const [name, part] of body) {
    const sized = await withTrueSize(part, true);
    isSame &&= sized === part;
    copy.append(name, sized);
  }
  return isSame ? body : copy;
}

const timeoutOr = (ms: unknown, other: unknown) =>
  typeof ms !== "number" || !(ms >= 0) ? other : ms === Infinity ? 0 : ms;

async function send(url: string | URL, options?: RequestOptions) {
  const dispatcher = dispatcherOf(options ?? url);
  const isUrlObject = $isObject(url) && !(url instanceof URL) && !require("internal/url").isURL(url);
  if (isUrlObject || (options?.path != null && Object.hasOwn(options, "path"))) {
    const { origin, path } = (options = resolve(url, options));
    url = origin + path;
  }

  let {
    method,
    headers: inputHeaders,
    query,
    signal,
    // idempotent, // GET and HEAD requests are idempotent by default
    // blocking = false,
    // upgrade = false,
    headersTimeout,
    bodyTimeout,
    reset = false,
    throwOnError = false,
    body: inputBody,
    maxRedirections,
    opaque = kEmptyObject,
  } = options ?? kEmptyObject;

  // TODO: More validations

  if (typeof url === "string") {
    if (query) url = new URL(url);
  } else if (typeof url === "object" && url !== null) {
    if (query || !(url instanceof URL)) url = new URL((url as URL).href);
  } else throw new TypeError("url must be a string, URL, or UrlObject");

  if (query) (url as URL).search = new URLSearchParams(query).toString();

  // https://github.com/nodejs/undici/blob/v6.21.3/index.js#L99
  if (!method) method = inputBody ? "PUT" : "GET";
  // https://github.com/nodejs/undici/blob/v6.21.3/lib/core/request.js#L59-L63
  else if (typeof method !== "string") throw invalidArgument("method must be a string");
  else if (!require("internal/validators").checkIsHttpToken(method)) throw invalidArgument("invalid request method");
  method = method.toUpperCase();
  if (method === "CONNECT") throw invalidArgument("invalid method");
  // idempotent = idempotent === undefined ? method === "GET" || method === "HEAD" : idempotent;

  const selected = routeOrDispatcher(dispatcher);
  // fetch() knows what a dispatcher means for other schemes, and for none.
  const isHttp = (selected || (headersTimeout ?? bodyTimeout) != null) && /^\s*https?:/i.test(`${url}`);
  if (isHttp && $isCallable(selected?.dispatch)) {
    const { flatten, withLegacyOptions } = require("internal/undici/bun");
    const { origin, pathname, search } = (url = new URL(url));
    const { agent: _agent, dispatcher: _dispatcher, query: _query, ...rest } = flatten(options);
    const opts = { ...rest, origin, path: pathname + search, method, __bunFetch: true };
    const isBlob = $inheritsBlob(inputBody);
    const isForm = inputBody instanceof FormData || inputBody instanceof URLSearchParams;
    if ((isBlob || isForm) && !selected.isMockActive) opts.body = await toUndiciBody(inputBody, selected);
    const lostType = isBlob && $inheritsReadableStream(opts.body) && (inputBody as Blob).type;
    const headers = toUndiciHeaders(inputHeaders, url, lostType);
    if (headers !== inputHeaders) opts.headers = headers;
    // undici writes a record in its own way, which mocks match.
    if ($isObject(query) && !query[Symbol.iterator]) Object.assign(opts, { path: pathname, query });
    return require("internal/undici/upstream").api_api_request().$call(withLegacyOptions(selected, opts), opts);
  }
  maxRedirections ??= selected?.maxRedirections;

  if (inputBody && (method === "GET" || method === "HEAD")) {
    throw new Error("Body not allowed for GET or HEAD requests");
  }

  if (maxRedirections != null && (!Number.isInteger(maxRedirections) || maxRedirections < 0)) {
    throw new Error("maxRedirections must be a positive number");
  }

  if (signal && !(signal instanceof AbortSignal)) {
    // TODO: Add support for event emitter signal
    throw new Error("signal must be an instance of AbortSignal");
  }

  const followRedirects = maxRedirections != null && maxRedirections > 0;

  let route: any;
  if (isHttp && (!selected || $isCallable($isObject(selected) && $getByIdDirect(selected, "timeoutError")))) {
    route = { __proto__: null, timeoutError: require("internal/undici/bun").timeoutError, ...selected };
    route.headersTimeout = timeoutOr(headersTimeout, route.headersTimeout);
    route.bodyTimeout = timeoutOr(bodyTimeout, route.bodyTimeout);
    // The agent has to refuse it.
    if (route.proxy !== undefined && (inputHeaders = new Headers(inputHeaders || undefined)).has("proxy-authorization"))
      route = undefined;
  }

  const init = {
    __proto__: null,
    signal: signal || undefined,
    mode: "cors",
    method,
    headers: inputHeaders || kEmptyObject,
    body: inputBody,
    redirect: followRedirects ? "follow" : "manual",
    maxRedirects: followRedirects ? maxRedirections : undefined,
    keepalive: reset ? false : undefined,
    dispatcher,
  };
  const resp: Response = await (route ? fetchWithoutDispatcher(url, init, route) : fetch(url, init)).catch(error => {
    error ||= new (require("internal/undici/upstream").core_errors().RequestAbortedError)();
    throw (Error.isError(error) && error.message === "fetch failed" && error.cause) || error;
  });

  const { status: statusCode, statusText, headers } = resp;

  // Throw if received 4xx or 5xx response indicating HTTP error
  if (throwOnError && statusCode >= 400 && statusCode < 600) {
    const { ResponseStatusCodeError } = require("internal/undici/upstream").core_errors();
    throw new ResponseStatusCodeError(`Request failed with status code ${statusCode}`, statusCode, headers.toJSON());
  }

  const body = new (require("internal/undici/body_readable").BodyReadable)(resp);

  return { statusCode, statusText, headers: headers.toJSON(), body, trailers: {}, opaque, context: kEmptyObject };
}

function request(url: string | URL, options?: any, callback?: any) {
  if ($isCallable(options)) [options, callback] = [undefined, options];
  if (!$isCallable(callback)) return send(url, options);
  const opaque = (options ?? url)?.opaque;
  send(url, options).then(
    data => callback(null, data),
    error => callback(error, { opaque }),
  );
}

function call(method: any, url: any, options: any, last: unknown) {
  if ($isCallable(options)) [options, last] = [undefined, options];
  const opts = resolve(url, options);
  const dispatcher = dispatcherOf(options ?? url) || getGlobalDispatcher();
  return method.$call(require("internal/undici/bun").withLegacyOptions(dispatcher, opts), opts, last);
}
function stream(url: unknown, options?: any, factory?: unknown) {
  return call(require("internal/undici/upstream").api_api_stream(), url, options, factory);
}
function pipeline(url: unknown, options?: any, handler?: unknown) {
  return call(require("internal/undici/upstream").api_api_pipeline(), url, options, handler);
}
function connect(url: unknown, options?: any, callback?: unknown) {
  return call(require("internal/undici/upstream").api_api_connect(), url, options, callback);
}
function upgrade(url: unknown, options?: any, callback?: unknown) {
  return call(require("internal/undici/upstream").api_api_upgrade(), url, options, callback);
}

function ping(ws: WebSocket, body?: Buffer) {
  if (Buffer.isBuffer(body)) {
    if (body!.length > 125) throw new TypeError("A PING frame cannot have a body larger than 125 bytes.");
  } else if (body !== undefined) {
    throw new TypeError("Expected buffer payload");
  }
  if (!(ws instanceof WebSocket)) throw new TypeError("Expected a WebSocket");
  if (ws.readyState === WebSocket.OPEN) ws.ping(body);
}

class WebSocketStream {
  constructor() {
    notImplemented();
  }
}

class WebSocketError {
  constructor() {
    notImplemented();
  }
}

class EventSource extends EventTarget {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSED = 2;

  constructor() {
    super();
  }
}

// Add missing cookie functions
function deleteCookie() {
  notImplemented();
}

function getCookies() {
  notImplemented();
}

function getSetCookies() {
  notImplemented();
}

function parseCookie() {
  notImplemented();
}

function setCookie() {
  notImplemented();
}

// Add missing MIME type functions
function parseMIMEType() {
  notImplemented();
}

function serializeAMimeType() {
  notImplemented();
}

const { fallback } = require("internal/fetch_dispatcher");

// The compiler loses sight of the global object if it goes to defineProperty(), or if a key is not written out where it is used.
function setGlobalDispatcher(dispatcher: any) {
  if (!$isCallable(dispatcher?.dispatch)) throw invalidArgument("Argument agent must implement Agent");
  const Wrapper = require("internal/undici/upstream").dispatcher_dispatcher1_wrapper();
  let first = dispatcher;
  if (!(dispatcher instanceof Wrapper) && dispatcher !== require("internal/undici/bun").defaultAgent()) {
    first = new Wrapper(dispatcher);
    Object.defineProperty(first, "isMockActive", { __proto__: null, get: () => dispatcher.isMockActive });
  }
  // The read defines what is missing, and not as enumerable.
  store("second", dispatcher, () => {
    if ((globalThis as any)[Symbol.for("undici.globalDispatcher.2")] !== dispatcher)
      (globalThis as any)[Symbol.for("undici.globalDispatcher.2")] = dispatcher;
  });
  store("first", first, () => {
    if ((globalThis as any)[Symbol.for("undici.globalDispatcher.1")] !== first)
      (globalThis as any)[Symbol.for("undici.globalDispatcher.1")] = first;
  });
}

function store(slot: "first" | "second", dispatcher: unknown, assign: () => void) {
  try {
    assign();
    dispatcher = undefined;
  } catch (error) {
    if (Object.isExtensible(globalThis)) throw error;
  }
  fallback[slot] = dispatcher;
}

// Every version of undici writes the first one. What undici 8 writes there is a wrapper of the second one.
function getGlobalDispatcher() {
  const first = fallback.first ?? (globalThis as any)[Symbol.for("undici.globalDispatcher.1")];
  const agent = require("internal/undici/bun").defaultAgent();
  try {
    // The read finds nothing in a compiled program that does not name the symbol.
    if (!first) (globalThis as any)[Symbol.for("undici.globalDispatcher.1")] = agent;
  } catch {
    fallback.first = agent;
  }
  if (first && first !== agent && !$isCallable(first.constructor?.wrapHandler)) return first;
  return fallback.second || (globalThis as any)[Symbol.for("undici.globalDispatcher.2")] || first || agent;
}

// Add missing origin functions
function setGlobalOrigin() {}

function getGlobalOrigin() {}

// Create empty CacheStorage
const caches = {};

function install() {
  globalThis.fetch = moduleExports.fetch as typeof globalThis.fetch;
  globalThis.Headers = moduleExports.Headers;
  globalThis.Response = moduleExports.Response;
  globalThis.Request = moduleExports.Request;
  globalThis.FormData = moduleExports.FormData;
  globalThis.WebSocket = moduleExports.WebSocket;
  globalThis.CloseEvent = moduleExports.CloseEvent;
  globalThis.ErrorEvent = moduleExports.ErrorEvent;
  globalThis.MessageEvent = moduleExports.MessageEvent;
}

// Not on `this`: the compiler keeps every export if a setter names it.
function define<T>(name: string, value: T): T {
  Reflect.defineProperty(moduleExports, name, { __proto__: null, value, writable: true });
  return value;
}

// prettier-ignore
const moduleExports = {
  // With a global dispatcher in its place, fetch() sees what the program puts on these two prototypes.
  get Agent() { getGlobalDispatcher(); return define("Agent", require("internal/undici/upstream").dispatcher_agent()); },
  set Agent(value) { define("Agent", value); },
  get BalancedPool() { return define("BalancedPool", require("internal/undici/upstream").dispatcher_balanced_pool()); },
  set BalancedPool(value) { define("BalancedPool", value); },
  get buildConnector() { return define("buildConnector", require("internal/undici/upstream").core_connect()); },
  set buildConnector(value) { define("buildConnector", value); },
  get Client() { return define("Client", require("internal/undici/upstream").dispatcher_client()); },
  set Client(value) { define("Client", value); },
  get createRedirectInterceptor() { return define("createRedirectInterceptor", require("internal/undici/upstream").interceptor_redirect()); },
  set createRedirectInterceptor(value) { define("createRedirectInterceptor", value); },
  get DecoratorHandler() { return define("DecoratorHandler", require("internal/undici/upstream").handler_decorator_handler()); },
  set DecoratorHandler(value) { define("DecoratorHandler", value); },
  get Dispatcher() { getGlobalDispatcher(); return define("Dispatcher", require("internal/undici/upstream").dispatcher_dispatcher()); },
  set Dispatcher(value) { define("Dispatcher", value); },
  get Dispatcher1Wrapper() { return define("Dispatcher1Wrapper", require("internal/undici/upstream").dispatcher_dispatcher1_wrapper()); },
  set Dispatcher1Wrapper(value) { define("Dispatcher1Wrapper", value); },
  get EnvHttpProxyAgent() { return define("EnvHttpProxyAgent", require("internal/undici/upstream").dispatcher_env_http_proxy_agent()); },
  set EnvHttpProxyAgent(value) { define("EnvHttpProxyAgent", value); },
  get errors() { return define("errors", require("internal/undici/upstream").core_errors()); },
  set errors(value) { define("errors", value); },
  get H2CClient() { return define("H2CClient", require("internal/undici/upstream").dispatcher_h2c_client()); },
  set H2CClient(value) { define("H2CClient", value); },
  get MockAgent() { return define("MockAgent", require("internal/undici/upstream").mock_mock_agent()); },
  set MockAgent(value) { define("MockAgent", value); },
  get MockCallHistory() { return define("MockCallHistory", require("internal/undici/upstream").mock_mock_call_history().MockCallHistory); },
  set MockCallHistory(value) { define("MockCallHistory", value); },
  get MockCallHistoryLog() { return define("MockCallHistoryLog", require("internal/undici/upstream").mock_mock_call_history().MockCallHistoryLog); },
  set MockCallHistoryLog(value) { define("MockCallHistoryLog", value); },
  get MockClient() { return define("MockClient", require("internal/undici/upstream").mock_mock_client()); },
  set MockClient(value) { define("MockClient", value); },
  get mockErrors() { return define("mockErrors", require("internal/undici/upstream").mock_mock_errors()); },
  set mockErrors(value) { define("mockErrors", value); },
  get MockPool() { return define("MockPool", require("internal/undici/upstream").mock_mock_pool()); },
  set MockPool(value) { define("MockPool", value); },
  get Pool() { return define("Pool", require("internal/undici/upstream").dispatcher_pool()); },
  set Pool(value) { define("Pool", value); },
  get ProxyAgent() { return define("ProxyAgent", require("internal/undici/upstream").dispatcher_proxy_agent()); },
  set ProxyAgent(value) { define("ProxyAgent", value); },
  get RedirectHandler() { return define("RedirectHandler", require("internal/undici/upstream").handler_redirect_handler()); },
  set RedirectHandler(value) { define("RedirectHandler", value); },
  get RetryAgent() { return define("RetryAgent", require("internal/undici/upstream").dispatcher_retry_agent()); },
  set RetryAgent(value) { define("RetryAgent", value); },
  get RetryHandler() { return define("RetryHandler", require("internal/undici/upstream").handler_retry_handler()); },
  set RetryHandler(value) { define("RetryHandler", value); },
  get RoundRobinPool() { return define("RoundRobinPool", require("internal/undici/upstream").dispatcher_round_robin_pool()); },
  set RoundRobinPool(value) { define("RoundRobinPool", value); },
  get SnapshotAgent() { return define("SnapshotAgent", require("internal/undici/upstream").mock_snapshot_agent()); },
  set SnapshotAgent(value) { define("SnapshotAgent", value); },
  get Socks5ProxyAgent() { return define("Socks5ProxyAgent", require("internal/undici/upstream").dispatcher_socks5_proxy_agent()); },
  set Socks5ProxyAgent(value) { define("Socks5ProxyAgent", value); },
  get cacheStores() {
    const { cache_memory_cache_store, cache_sqlite_cache_store } = require("internal/undici/upstream");
    return define("cacheStores", { MemoryCacheStore: cache_memory_cache_store(), SqliteCacheStore: cache_sqlite_cache_store() });
  },
  set cacheStores(value) { define("cacheStores", value); },
  get interceptors() {
    return define("interceptors", {
      redirect: require("internal/undici/upstream").interceptor_redirect(),
      responseError: require("internal/undici/upstream").interceptor_response_error(),
      retry: require("internal/undici/upstream").interceptor_retry(),
      dump: require("internal/undici/upstream").interceptor_dump(),
      dns: (opts?: unknown) => require("internal/undici/upstream").interceptor_dns()(opts),
      cache: (opts?: unknown) => require("internal/undici/upstream").interceptor_cache()(opts),
      decompress: (opts?: unknown) => require("internal/undici/upstream").interceptor_decompress()(opts),
      deduplicate: (opts?: unknown) => require("internal/undici/upstream").interceptor_deduplicate()(opts),
    });
  },
  set interceptors(value) { define("interceptors", value); },
  get util() {
    const { parseHeaders, headerNameToString } = require("internal/undici/upstream").core_util();
    return define("util", { parseHeaders, headerNameToString });
  },
  set util(value) { define("util", value); },
  get default(): unknown { return moduleExports; },
  set default(value) { define("default", value); },
  caches,
  CloseEvent,
  connect,
  deleteCookie,
  ErrorEvent,
  EventSource,
  fetch,
  File,
  FileReader,
  FormData,
  getCookies,
  getGlobalDispatcher,
  getGlobalOrigin,
  getSetCookies,
  Headers,
  install,
  MessageEvent,
  parseCookie,
  parseMIMEType,
  ping,
  pipeline,
  Request,
  request,
  Response,
  serializeAMimeType,
  setCookie,
  setGlobalDispatcher,
  setGlobalOrigin,
  stream,
  upgrade,
  WebSocket,
  WebSocketError,
  WebSocketStream,
};

export default moduleExports;

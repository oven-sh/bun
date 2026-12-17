const EventEmitter = require("node:events");
const { checkIsHttpToken } = require("internal/validators");
const { _ReadableFromWeb: ReadableFromWeb } = require("internal/webstreams_adapters");

const ObjectCreate = Object.create;
const kEmptyObject = ObjectCreate(null);
const noop = () => {};

var fetch: (input: string | URL | Request, init?: object) => Promise<Response> = Bun.fetch;
const bindings = $cpp("Undici.cpp", "createUndiciInternalBinding");
const Response: typeof globalThis.Response = bindings[0];
const Request: typeof globalThis.Request = bindings[1];
const Headers: typeof globalThis.Headers = bindings[2];
const FormData = bindings[3];
const File = bindings[4];
const URL: typeof globalThis.URL = bindings[5];
const AbortSignal: typeof globalThis.AbortSignal = bindings[6];
const URLSearchParams: typeof globalThis.URLSearchParams = bindings[7];
const WebSocket: typeof globalThis.WebSocket = bindings[8];
const CloseEvent = bindings[9];
const ErrorEvent = bindings[10];
const MessageEvent = bindings[11];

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

function closeEmptyBody(controller: ReadableStreamDefaultController) {
  controller.close();
}

class BodyReadable extends ReadableFromWeb {
  #response: Response;
  #bodyUsed: boolean;

  constructor(response: Response, options: object = {}) {
    // A response with no body (204, HEAD) still gets a body, as in undici:
    // https://github.com/nodejs/undici/blob/v6.21.3/lib/api/api-request.js#L118-L126
    super({ ...options, responseBody: true }, response.body ?? new ReadableStream({ start: closeEmptyBody }));

    this.#response = response;
    this.#bodyUsed = response.bodyUsed;
  }

  get bodyUsed() {
    // return this.#response.bodyUsed;
    return this.#bodyUsed;
  }

  #consume() {
    if (this.#bodyUsed) throw new TypeError("unusable");
    this.#bodyUsed = true;
  }

  async arrayBuffer() {
    this.#consume();
    return await this.#response.arrayBuffer();
  }

  async blob() {
    this.#consume();
    return await this.#response.blob();
  }

  async formData() {
    this.#consume();
    return await this.#response.formData();
  }

  async json() {
    this.#consume();
    return await this.#response.json();
  }

  async text() {
    this.#consume();
    return await this.#response.text();
  }

  async bytes() {
    this.#consume();
    return await this.#response.bytes();
  }

  // https://github.com/nodejs/undici/blob/v6.21.3/lib/api/readable.js#L158-L199
  async dump(opts?: { limit?: number; signal?: AbortSignal | null }) {
    const signal = opts?.signal;
    if (signal != null && (typeof signal !== "object" || !("aborted" in signal))) {
      throw new InvalidArgumentError("signal must be an AbortSignal");
    }
    const limit = Number.isFinite(opts?.limit) ? opts!.limit! : 128 * 1024;
    signal?.throwIfAborted();
    this.#bodyUsed = true;
    if (this._readableState.closeEmitted) return null;

    const { promise, resolve, reject } = Promise.withResolvers<null>();
    if (Number(this.#response.headers.get("content-length")) > limit) this.destroy(new AbortError());

    const onAbort = () => this.destroy((signal!.reason ?? new AbortError()) as Error);
    signal?.addEventListener("abort", onAbort);

    let bytesRead = 0;
    this.on("close", () => {
      signal?.removeEventListener("abort", onAbort);
      if (signal?.aborted) reject(signal.reason ?? new AbortError());
      else resolve(null);
    })
      .on("error", noop)
      .on("data", (chunk: Buffer) => {
        bytesRead += chunk.length;
        if (bytesRead >= limit) this.destroy();
      })
      .resume();
    return await promise;
  }
}

// NOT IMPLEMENTED
// *   idempotent?: boolean;
// *   onInfo?: (info: { statusCode: number, headers: Object<string, string | string[]> }) => void;
// *   opaque?: *;
// *   responseHeader: 'raw' | null;
// *   headersTimeout?: number | null;
// *   bodyTimeout?: number | null;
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
  method?: string | null;
  signal?: AbortSignal | null;
  maxRedirections?: number;
  body?: $Node.BodyInit;
  headers?: $Node.HeadersInit | null;
  query?: ConstructorParameters<typeof globalThis.URLSearchParams>[0] | null;
  reset?: boolean;
  throwOnError?: boolean;
}

async function request(
  url: string | URL,
  options: RequestOptions = {
    method: "GET",
    signal: null,
    headers: null,
    query: null,
    // idempotent: false, // GET and HEAD requests are idempotent by default
    // blocking = false,
    // upgrade = false,
    // headersTimeout: 30000,
    // bodyTimeout: 30000,
    reset: false,
    throwOnError: false,
    body: null,
    // dispatcher,
  },
) {
  let {
    method,
    headers: inputHeaders,
    query,
    signal,
    // idempotent, // GET and HEAD requests are idempotent by default
    // blocking = false,
    // upgrade = false,
    // headersTimeout = 30000,
    // bodyTimeout = 30000,
    reset = false,
    throwOnError = false,
    body: inputBody,
    maxRedirections,
    // dispatcher,
  } = options;

  // TODO: More validations

  if (typeof url === "string") {
    if (query) url = new URL(url);
  } else if (typeof url === "object" && url !== null) {
    if (!(url instanceof URL)) {
      // TODO: Parse undici UrlObject
      if (!require("internal/url").isURL(url)) throw new Error("not implemented");
      url = new URL((url as URL).href);
    }
  } else throw new TypeError("url must be a string, URL, or UrlObject");

  if (typeof url === "string" && query) url = new URL(url);
  if (typeof url === "object" && url !== null && query) if (query) url.search = new URLSearchParams(query).toString();

  // https://github.com/nodejs/undici/blob/v6.21.3/index.js#L99
  if (!method) method = inputBody ? "PUT" : "GET";
  // https://github.com/nodejs/undici/blob/v6.21.3/lib/core/request.js#L59-L63
  else if (typeof method !== "string") throw new InvalidArgumentError("method must be a string");
  else if (!checkIsHttpToken(method)) throw new InvalidArgumentError("invalid request method");
  method = method.toUpperCase();
  if (method === "CONNECT") throw new InvalidArgumentError("invalid method");
  // idempotent = idempotent === undefined ? method === "GET" || method === "HEAD" : idempotent;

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

  const resp: Response & { trailers?: undefined } = await fetch(url, {
    signal,
    mode: "cors",
    method,
    headers: inputHeaders || kEmptyObject,
    body: inputBody,
    redirect: followRedirects ? "follow" : "manual",
    maxRedirects: followRedirects ? maxRedirections : undefined,
    keepalive: !reset,
  });

  const { status: statusCode, headers, trailers } = resp;

  // Throw if received 4xx or 5xx response indicating HTTP error
  if (throwOnError && statusCode >= 400 && statusCode < 600) {
    throw new Error(`Request failed with status code ${statusCode}`);
  }

  const body = new BodyReadable(resp);

  return { statusCode, headers: headers.toJSON(), body, trailers, opaque: kEmptyObject, context: kEmptyObject };
}

function stream() {
  notImplemented();
}
function pipeline() {
  notImplemented();
}
function connect() {
  notImplemented();
}
function upgrade() {
  notImplemented();
}

class MockClient {
  constructor() {}
}
class MockPool {
  constructor() {}
}
class MockAgent {
  constructor() {}
}

function mockErrors() {}

class Dispatcher extends EventEmitter {}
// `new WebSocket(url, { dispatcher })` reads its TLS options from this property.
function storeConnectOptions(agent: object, options?: { connect?: unknown }) {
  const value = options?.connect;
  if (typeof value === "object")
    Object.defineProperty(agent, Symbol.for("::bunundiciconnect::"), { __proto__: null, value });
}

// fetch() follows a dispatcher in an executable that was started as `node`: src/runtime/webcore/fetch/node_mode.rs
const fetchUsesDispatcher = !IS_COMPILED_AHEAD_OF_TIME && require("internal/options").startedAsNode();
function setFetchRoute(agent: object, connect: any, proxy?: object, proxies?: object) {
  const isObject = typeof connect === "object" && connect !== null;
  const session = new Bun.FetchSession({
    tls: isObject ? { ...connect, serverName: connect.servername } : undefined,
    unix: (isObject && connect.socketPath) || undefined,
    proxy,
  } as any);
  $putByIdDirectPrivate(agent as any, "fetchRoute", { __proto__: null, session, ...proxies });
}

class Agent extends Dispatcher {
  constructor(options?) {
    super();
    storeConnectOptions(this, options);
    if (fetchUsesDispatcher) setFetchRoute(this, options?.connect);
  }
}
class Pool extends Dispatcher {
  request() {}
}
class BalancedPool extends Dispatcher {}
class Client extends Dispatcher {
  request() {}
}

class DispatcherBase extends EventEmitter {}

class ProxyAgent extends DispatcherBase {
  constructor(options?) {
    super();
    if (!fetchUsesDispatcher) return;
    if (typeof options === "string" || options instanceof URL) options = { uri: options };
    if (!options?.uri) throw new InvalidArgumentError("Proxy uri is mandatory");
    const { uri, auth, token } = options;
    if (auth && token) throw new InvalidArgumentError("opts.auth cannot be used in combination with opts.token");
    if (options.proxyTls || options.requestTls) {
      const url = URL.parse(uri);
      if (url === null) throw $ERR_INVALID_URL(require("internal/http").redactInvalidProxyUrl(uri));
      if (url.protocol === "https:") {
        throw new NotSupportedError("opts.proxyTls and opts.requestTls are not supported with an https: proxy");
      }
    }
    const headers = { ...options.headers };
    if (auth || token) headers["proxy-authorization"] = auth ? `Basic ${auth}` : token;
    setFetchRoute(this, options.requestTls, { url: uri, headers, respectNoProxy: false });
  }
}

class EnvHttpProxyAgent extends DispatcherBase {
  constructor(options?) {
    super();
    storeConnectOptions(this, options);
    if (!fetchUsesDispatcher) return;
    const { env } = process;
    const all = env.all_proxy ?? env.ALL_PROXY;
    setFetchRoute(this, options?.connect, undefined, {
      httpProxy: options?.httpProxy ?? env.http_proxy ?? env.HTTP_PROXY ?? (/^socks/i.test(all!) ? undefined : all),
      httpsProxy: options?.httpsProxy ?? env.https_proxy ?? env.HTTPS_PROXY,
      noProxy: options?.noProxy ?? env.no_proxy ?? env.NO_PROXY,
    });
  }

  // `fetch` ignores `dispatcher`, so no interceptor runs. Only this class has `compose()`:
  // packages that see `interceptors.decompress` call it here, and packages that probe
  // `typeof agent.compose` on an `Agent` or a `RetryAgent` must keep their path for Bun.
  compose() {
    return this;
  }
}

class RetryAgent extends Dispatcher {
  constructor() {
    super();
  }
}

class RetryHandler {
  constructor() {}
}

class DecoratorHandler {
  constructor() {}
}

class RedirectHandler {
  constructor() {}
}

function createRedirectInterceptor() {
  return new RedirectHandler();
}

function decompressInterceptor(_dispatch: unknown): never {
  notImplemented();
}

const interceptors = {
  redirect: () => {},
  retry: () => {},
  dump: () => {},
  // Bun's `fetch` decodes the body. No built-in dispatcher has a `dispatch` for this to wrap.
  decompress: () => decompressInterceptor,
};

// https://github.com/nodejs/undici/blob/v6.21.3/lib/core/errors.js
class UndiciError extends Error {
  constructor(message?: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "UndiciError";
    this.code = "UND_ERR";
  }
}

function defineError(className: string, code: string, defaultMessage: string, name = className, Base = UndiciError) {
  const ErrorClass = class extends Base {
    constructor(message?: string) {
      super(message || defaultMessage);
      this.name = name;
      this.code = code;
    }
  };
  Object.defineProperty(ErrorClass, "name", { __proto__: null, value: className });
  return ErrorClass;
}

const AbortError = defineError("AbortError", "UND_ERR_ABORT", "The operation was aborted");
const HeadersTimeoutError = defineError("HeadersTimeoutError", "UND_ERR_HEADERS_TIMEOUT", "Headers Timeout Error");
const HeadersOverflowError = defineError("HeadersOverflowError", "UND_ERR_HEADERS_OVERFLOW", "Headers Overflow Error");
const BodyTimeoutError = defineError("BodyTimeoutError", "UND_ERR_BODY_TIMEOUT", "Body Timeout Error");
const RequestContentLengthMismatchError = defineError(
  "RequestContentLengthMismatchError",
  "UND_ERR_REQ_CONTENT_LENGTH_MISMATCH",
  "Request body length does not match content-length header",
);
const ConnectTimeoutError = defineError("ConnectTimeoutError", "UND_ERR_CONNECT_TIMEOUT", "Connect Timeout Error");
const InvalidArgumentError = defineError("InvalidArgumentError", "UND_ERR_INVALID_ARG", "Invalid Argument Error");
const InvalidReturnValueError = defineError(
  "InvalidReturnValueError",
  "UND_ERR_INVALID_RETURN_VALUE",
  "Invalid Return Value Error",
);
const RequestAbortedError = defineError(
  "RequestAbortedError",
  "UND_ERR_ABORTED",
  "Request aborted",
  "AbortError",
  AbortError,
);
const ClientDestroyedError = defineError("ClientDestroyedError", "UND_ERR_DESTROYED", "The client is destroyed");
const ClientClosedError = defineError("ClientClosedError", "UND_ERR_CLOSED", "The client is closed");
const InformationalError = defineError("InformationalError", "UND_ERR_INFO", "Request information");
const NotSupportedError = defineError("NotSupportedError", "UND_ERR_NOT_SUPPORTED", "Not supported error");
const ResponseContentLengthMismatchError = defineError(
  "ResponseContentLengthMismatchError",
  "UND_ERR_RES_CONTENT_LENGTH_MISMATCH",
  "Response body length does not match content-length header",
);
const BalancedPoolMissingUpstreamError = defineError(
  "BalancedPoolMissingUpstreamError",
  "UND_ERR_BPL_MISSING_UPSTREAM",
  "No upstream has been added to the BalancedPool",
  "MissingUpstreamError",
);
const ResponseExceededMaxSizeError = defineError(
  "ResponseExceededMaxSizeError",
  "UND_ERR_RES_EXCEEDED_MAX_SIZE",
  "Response content exceeded max size",
);

class HTTPParserError extends Error {
  declare data: string | undefined;

  constructor(message?: string, code?: string, data?: Buffer) {
    super(message);
    this.name = "HTTPParserError";
    this.code = code ? `HPE_${code}` : undefined;
    this.data = data ? data.toString() : undefined;
  }
}

class ResponseStatusCodeError extends UndiciError {
  declare body: unknown;
  declare status: number | undefined;
  declare statusCode: number | undefined;
  declare headers: unknown;

  constructor(message?: string, statusCode?: number, headers?: unknown, body?: unknown) {
    super(message || "Response Status Code Error");
    this.name = "ResponseStatusCodeError";
    this.code = "UND_ERR_RESPONSE_STATUS_CODE";
    this.body = body;
    this.status = statusCode;
    this.statusCode = statusCode;
    this.headers = headers;
  }
}

class SocketError extends UndiciError {
  declare socket: unknown;

  constructor(message?: string, socket?: unknown) {
    super(message || "Socket error");
    this.name = "SocketError";
    this.code = "UND_ERR_SOCKET";
    this.socket = socket;
  }
}

class RequestRetryError extends UndiciError {
  declare statusCode: number | undefined;
  declare data: unknown;
  declare headers: unknown;

  constructor(
    message?: string,
    code?: number,
    { headers, data }: { headers?: unknown; data?: unknown } = kEmptyObject,
  ) {
    super(message || "Request retry error");
    this.name = "RequestRetryError";
    this.code = "UND_ERR_REQ_RETRY";
    this.statusCode = code;
    this.data = data;
    this.headers = headers;
  }
}

class SecureProxyConnectionError extends UndiciError {
  constructor(cause?: unknown, message?: string, options?: ErrorOptions) {
    super(message || "Secure Proxy Connection failed", { cause, ...options });
    this.name = "SecureProxyConnectionError";
    this.code = "UND_ERR_PRX_TLS";
  }
}

const errors = {
  AbortError,
  HTTPParserError,
  UndiciError,
  HeadersTimeoutError,
  HeadersOverflowError,
  BodyTimeoutError,
  RequestContentLengthMismatchError,
  ConnectTimeoutError,
  ResponseStatusCodeError,
  InvalidArgumentError,
  InvalidReturnValueError,
  RequestAbortedError,
  ClientDestroyedError,
  ClientClosedError,
  InformationalError,
  SocketError,
  NotSupportedError,
  ResponseContentLengthMismatchError,
  BalancedPoolMissingUpstreamError,
  ResponseExceededMaxSizeError,
  RequestRetryError,
  SecureProxyConnectionError,
};

const util = {
  parseHeaders: () => {
    notImplemented();
  },
  headerNameToString: () => {
    notImplemented();
  },
};

function ping(ws: WebSocket, body?: Buffer) {
  if (Buffer.isBuffer(body)) {
    if (body!.length > 125) throw new TypeError("A PING frame cannot have a body larger than 125 bytes.");
  } else if (body !== undefined) {
    throw new TypeError("Expected buffer payload");
  }
  if (!(ws instanceof WebSocket)) throw new TypeError("Expected a WebSocket");
  if (ws.readyState === WebSocket.OPEN) ws.ping(body);
}

const { EventSource } = require("internal/eventsource");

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

let globalDispatcher: Dispatcher | undefined;

// Add missing dispatcher functions
function setGlobalDispatcher(dispatcher: Dispatcher) {
  globalDispatcher = dispatcher;
  if (fetchUsesDispatcher) {
    const route = $isObject(dispatcher) ? $getByIdDirectPrivate(dispatcher, "fetchRoute") : undefined;
    $putByIdDirectPrivate(globalThis as any, "fetchRoute", route);
  }
}

function getGlobalDispatcher() {
  return (globalDispatcher ??= new Dispatcher());
}

// Add missing origin functions
function setGlobalOrigin() {}

function getGlobalOrigin() {}

// Create empty CacheStorage
const caches = {};

/**
 * Builds a connector function for making network connections
 * @param {Object} [options] Configuration options for the connector
 * @param {boolean} [options.rejectUnauthorized] Whether to reject unauthorized SSL/TLS connections
 * @param {number} [options.connectTimeout] Connection timeout in milliseconds
 * @param {number} [options.maxCachedSessions] Maximum number of cached TLS sessions
 * @param {boolean} [options.allowH2] Whether to allow HTTP/2 connections
 * @returns {function} A connector function
 */
function buildConnector(_options: object = {}) {
  /**
   * @param {Object} options
   * @param {string} options.hostname
   * @param {number} options.port
   * @param {string} [options.servername]
   * @param {AbortSignal} [options.signal]
   */
  return function connect(_options: object) {
    notImplemented();
  };
}

// Update the exports to match the exact structure
const moduleExports = {
  Agent,
  BalancedPool,
  buildConnector,
  caches,
  Client,
  CloseEvent,
  connect,
  createRedirectInterceptor,
  DecoratorHandler,
  deleteCookie,
  Dispatcher,
  EnvHttpProxyAgent,
  ErrorEvent,
  errors,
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
  interceptors,
  MessageEvent,
  MockAgent,
  MockClient,
  mockErrors,
  MockPool,
  parseMIMEType,
  ping,
  pipeline,
  Pool,
  ProxyAgent,
  RedirectHandler,
  Request,
  request,
  Response,
  RetryAgent,
  RetryHandler,
  serializeAMimeType,
  setCookie,
  setGlobalDispatcher,
  setGlobalOrigin,
  stream,
  upgrade,
  util,
  WebSocket,
};

(moduleExports as typeof moduleExports & { default?: unknown }).default = moduleExports;
export default moduleExports;

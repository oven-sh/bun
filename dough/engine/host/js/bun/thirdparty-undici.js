// From Bun's src/js/thirdparty/undici by tools/port-node.ts
"use strict";
const { $natives } = require("internal/node-natives");
var EventEmitter = require("events"), { checkIsHttpToken } = require("internal/bun/validators"), { _ReadableFromWeb: ReadableFromWeb } = require("internal/bun/webstreams_adapters"), ObjectCreate = Object.create, kEmptyObject = ObjectCreate(null), noop = () => {}, fetch = Bun.fetch, bindings = $natives.createUndiciInternalBinding, Response = bindings[0], Request = bindings[1], Headers = bindings[2], FormData = bindings[3], File = bindings[4], URL = bindings[5], AbortSignal = bindings[6], URLSearchParams = bindings[7], WebSocket = bindings[8], CloseEvent = bindings[9], ErrorEvent = bindings[10], MessageEvent = bindings[11];

class FileReader extends EventTarget {
  constructor() {
    super();
  }
  static EMPTY = 0;
  static LOADING = 1;
  static DONE = 2;
}
function notImplemented() {
  throw Error("This function is not yet implemented in Bun");
}
function closeEmptyBody(controller) {
  controller.close();
}

class BodyReadable extends ReadableFromWeb {
  #response;
  #bodyUsed;
  constructor(response, options = {}) {
    super({ ...options, responseBody: !0 }, response.body ?? new ReadableStream({ start: closeEmptyBody }));
    this.#response = response, this.#bodyUsed = response.bodyUsed;
  }
  get bodyUsed() {
    return this.#bodyUsed;
  }
  #consume() {
    if (this.#bodyUsed)
      throw TypeError("unusable");
    this.#bodyUsed = !0;
  }
  async arrayBuffer() {
    return this.#consume(), await this.#response.arrayBuffer();
  }
  async blob() {
    return this.#consume(), await this.#response.blob();
  }
  async formData() {
    return this.#consume(), await this.#response.formData();
  }
  async json() {
    return this.#consume(), await this.#response.json();
  }
  async text() {
    return this.#consume(), await this.#response.text();
  }
  async bytes() {
    return this.#consume(), await this.#response.bytes();
  }
  async dump(opts) {
    let signal = opts?.signal;
    if (signal != null && (typeof signal !== "object" || !("aborted" in signal)))
      throw new InvalidArgumentError("signal must be an AbortSignal");
    let limit = Number.isFinite(opts?.limit) ? opts.limit : 131072;
    if (signal?.throwIfAborted(), this.#bodyUsed = !0, this._readableState.closeEmitted)
      return null;
    let { promise, resolve, reject } = Promise.withResolvers();
    if (Number(this.#response.headers.get("content-length")) > limit)
      this.destroy(new AbortError);
    let onAbort = () => this.destroy(signal.reason ?? new AbortError);
    signal?.addEventListener("abort", onAbort);
    let bytesRead = 0;
    return this.on("close", () => {
      if (signal?.removeEventListener("abort", onAbort), signal?.aborted)
        reject(signal.reason ?? new AbortError);
      else
        resolve(null);
    }).on("error", noop).on("data", (chunk) => {
      if (bytesRead += chunk.length, bytesRead >= limit)
        this.destroy();
    }).resume(), await promise;
  }
}
async function request(url, options = {
  method: "GET",
  signal: null,
  headers: null,
  query: null,
  reset: !1,
  throwOnError: !1,
  body: null
}) {
  let {
    method,
    headers: inputHeaders,
    query,
    signal,
    reset = !1,
    throwOnError = !1,
    body: inputBody,
    maxRedirections
  } = options;
  if (typeof url === "string") {
    if (query)
      url = new URL(url);
  } else if (typeof url === "object" && url !== null) {
    if (!(url instanceof URL)) {
      if (!require("internal/bun/url").isURL(url))
        throw Error("not implemented");
      url = new URL(url.href);
    }
  } else
    throw TypeError("url must be a string, URL, or UrlObject");
  if (typeof url === "string" && query)
    url = new URL(url);
  if (typeof url === "object" && url !== null && query) {
    if (query)
      url.search = new URLSearchParams(query).toString();
  }
  if (!method)
    method = inputBody ? "PUT" : "GET";
  else if (typeof method !== "string")
    throw new InvalidArgumentError("method must be a string");
  else if (!checkIsHttpToken(method))
    throw new InvalidArgumentError("invalid request method");
  if (method = method.toUpperCase(), method === "CONNECT")
    throw new InvalidArgumentError("invalid method");
  if (inputBody && (method === "GET" || method === "HEAD"))
    throw Error("Body not allowed for GET or HEAD requests");
  if (maxRedirections != null && (!Number.isInteger(maxRedirections) || maxRedirections < 0))
    throw Error("maxRedirections must be a positive number");
  if (signal && !(signal instanceof AbortSignal))
    throw Error("signal must be an instance of AbortSignal");
  let followRedirects = maxRedirections != null && maxRedirections > 0, resp = await fetch(url, {
    signal,
    mode: "cors",
    method,
    headers: inputHeaders || kEmptyObject,
    body: inputBody,
    redirect: followRedirects ? "follow" : "manual",
    maxRedirects: followRedirects ? maxRedirections : void 0,
    keepalive: !reset
  }), { status: statusCode, headers, trailers } = resp;
  if (throwOnError && statusCode >= 400 && statusCode < 600)
    throw Error(`Request failed with status code ${statusCode}`);
  let body = new BodyReadable(resp);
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

class Dispatcher extends EventEmitter {
}

class Agent extends Dispatcher {
}

class Pool extends Dispatcher {
  request() {}
}

class BalancedPool extends Dispatcher {
}

class Client extends Dispatcher {
  request() {}
}

class DispatcherBase extends EventEmitter {
}

class ProxyAgent extends DispatcherBase {
  constructor() {
    super();
  }
}

class EnvHttpProxyAgent extends DispatcherBase {
  constructor() {
    super();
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
  return new RedirectHandler;
}
var interceptors = {
  redirect: () => {},
  retry: () => {},
  dump: () => {}
};

class UndiciError extends Error {
  constructor(message, options) {
    super(message, options);
    this.name = "UndiciError", this.code = "UND_ERR";
  }
}
function defineError(className, code, defaultMessage, name = className, Base = UndiciError) {
  let ErrorClass = class extends Base {
    constructor(message) {
      super(message || defaultMessage);
      this.name = name, this.code = code;
    }
  };
  return Object.defineProperty(ErrorClass, "name", { value: className }), ErrorClass;
}
var AbortError = defineError("AbortError", "UND_ERR_ABORT", "The operation was aborted"), HeadersTimeoutError = defineError("HeadersTimeoutError", "UND_ERR_HEADERS_TIMEOUT", "Headers Timeout Error"), HeadersOverflowError = defineError("HeadersOverflowError", "UND_ERR_HEADERS_OVERFLOW", "Headers Overflow Error"), BodyTimeoutError = defineError("BodyTimeoutError", "UND_ERR_BODY_TIMEOUT", "Body Timeout Error"), RequestContentLengthMismatchError = defineError("RequestContentLengthMismatchError", "UND_ERR_REQ_CONTENT_LENGTH_MISMATCH", "Request body length does not match content-length header"), ConnectTimeoutError = defineError("ConnectTimeoutError", "UND_ERR_CONNECT_TIMEOUT", "Connect Timeout Error"), InvalidArgumentError = defineError("InvalidArgumentError", "UND_ERR_INVALID_ARG", "Invalid Argument Error"), InvalidReturnValueError = defineError("InvalidReturnValueError", "UND_ERR_INVALID_RETURN_VALUE", "Invalid Return Value Error"), RequestAbortedError = defineError("RequestAbortedError", "UND_ERR_ABORTED", "Request aborted", "AbortError", AbortError), ClientDestroyedError = defineError("ClientDestroyedError", "UND_ERR_DESTROYED", "The client is destroyed"), ClientClosedError = defineError("ClientClosedError", "UND_ERR_CLOSED", "The client is closed"), InformationalError = defineError("InformationalError", "UND_ERR_INFO", "Request information"), NotSupportedError = defineError("NotSupportedError", "UND_ERR_NOT_SUPPORTED", "Not supported error"), ResponseContentLengthMismatchError = defineError("ResponseContentLengthMismatchError", "UND_ERR_RES_CONTENT_LENGTH_MISMATCH", "Response body length does not match content-length header"), BalancedPoolMissingUpstreamError = defineError("BalancedPoolMissingUpstreamError", "UND_ERR_BPL_MISSING_UPSTREAM", "No upstream has been added to the BalancedPool", "MissingUpstreamError"), ResponseExceededMaxSizeError = defineError("ResponseExceededMaxSizeError", "UND_ERR_RES_EXCEEDED_MAX_SIZE", "Response content exceeded max size");

class HTTPParserError extends Error {
  constructor(message, code, data) {
    super(message);
    this.name = "HTTPParserError", this.code = code ? `HPE_${code}` : void 0, this.data = data ? data.toString() : void 0;
  }
}

class ResponseStatusCodeError extends UndiciError {
  constructor(message, statusCode, headers, body) {
    super(message || "Response Status Code Error");
    this.name = "ResponseStatusCodeError", this.code = "UND_ERR_RESPONSE_STATUS_CODE", this.body = body, this.status = statusCode, this.statusCode = statusCode, this.headers = headers;
  }
}

class SocketError extends UndiciError {
  constructor(message, socket) {
    super(message || "Socket error");
    this.name = "SocketError", this.code = "UND_ERR_SOCKET", this.socket = socket;
  }
}

class RequestRetryError extends UndiciError {
  constructor(message, code, { headers, data } = kEmptyObject) {
    super(message || "Request retry error");
    this.name = "RequestRetryError", this.code = "UND_ERR_REQ_RETRY", this.statusCode = code, this.data = data, this.headers = headers;
  }
}

class SecureProxyConnectionError extends UndiciError {
  constructor(cause, message, options) {
    super(message || "Secure Proxy Connection failed", { cause, ...options });
    this.name = "SecureProxyConnectionError", this.code = "UND_ERR_PRX_TLS";
  }
}
var errors = {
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
  SecureProxyConnectionError
}, util = {
  parseHeaders: () => {
    notImplemented();
  },
  headerNameToString: () => {
    notImplemented();
  }
};
function ping(ws, body) {
  if (Buffer.isBuffer(body)) {
    if (body.length > 125)
      throw TypeError("A PING frame cannot have a body larger than 125 bytes.");
  } else if (body !== void 0)
    throw TypeError("Expected buffer payload");
  if (!(ws instanceof WebSocket))
    throw TypeError("Expected a WebSocket");
  if (ws.readyState === WebSocket.OPEN)
    ws.ping(body);
}

class EventSource extends EventTarget {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSED = 2;
  constructor() {
    super();
  }
}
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
function parseMIMEType() {
  notImplemented();
}
function serializeAMimeType() {
  notImplemented();
}
var globalDispatcher;
function setGlobalDispatcher(dispatcher) {
  globalDispatcher = dispatcher;
}
function getGlobalDispatcher() {
  return globalDispatcher ??= new Dispatcher;
}
function setGlobalOrigin() {}
function getGlobalOrigin() {}
var caches = {};
function buildConnector(_options = {}) {
  return function connect(_options) {
    notImplemented();
  };
}
var moduleExports = {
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
  WebSocket
};
moduleExports.default = moduleExports;
var in_default = moduleExports;
module.exports = in_default;

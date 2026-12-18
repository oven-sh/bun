const EventEmitter = require("node:events");
const { checkIsHttpToken, validateBoolean, validateFunction } = require("internal/validators");
const { _ReadableFromWeb: ReadableFromWeb } = require("internal/webstreams_adapters");

const ObjectCreate = Object.create;
const ObjectDefineProperty = Object.defineProperty;
const ObjectPrototype = Object.prototype;
const ArrayPrototypeIncludes = Array.prototype.includes;
const ArrayPrototypeMap = Array.prototype.map;
const MathMax = Math.max;
const MathMin = Math.min;
const NumberIsFinite = Number.isFinite;
const RegExpPrototypeExec = RegExp.prototype.exec;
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
const createSession = $bindgen("dispatcher.bind.ts", "createSession");
const answerLookup = $bindgen("dispatcher.bind.ts", "answerLookup");
const setNativeGlobalDispatcher = $bindgen("dispatcher.bind.ts", "setGlobal");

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
  dispatcher?: object;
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
    dispatcher,
  } = options;

  if (dispatcher === (ObjectPrototype as Options).dispatcher) dispatcher = undefined;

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

  let resp: Response & { trailers?: undefined };
  try {
    resp = await fetch(url, {
      dispatcher,
      signal,
      mode: "cors",
      method,
      headers: inputHeaders || kEmptyObject,
      body: inputBody,
      redirect: followRedirects ? "follow" : "manual",
      maxRedirects: followRedirects ? maxRedirections : undefined,
      keepalive: !reset,
    });
  } catch (error) {
    throw $isObject(error) && kReason in error ? error[kReason] : error;
  }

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

// A dispatcher has no `dispatch()`. It stands for a session of the native fetch(), which asks resolveDispatcher() for it.
const kRoute = Symbol("kRoute");
const kConnector = Symbol("kConnector");
const kReason = Symbol("kReason");

type Options = Record<string, any>;

interface Route {
  session?: object;
  /** The only ones that the session is for. */
  origins?: string[];
  /** Why no request can be made. */
  error?: unknown;
}

/** Those of `Bun.FetchSession`, and what `FetchSession::for_dispatcher` adds. */
interface SessionOptions {
  tls?: Options;
  proxy?: false | { url: string; headers: Options; respectNoProxy: false };
  unix?: string;
  proxyPerScheme?: { http?: string; https?: string; noProxy?: string; headers: Options; fallsBackToEnv: boolean };
  proxyTls?: Options;
  tunneledTls?: Options;
  lookup?: (id: number, hostname: string, port: number, isProxy: boolean) => object;
  pinsOrigin?: boolean;
  makeRefusal?: typeof makeRefusal;
}

/** Keep in sync with dispatcher.rs */
const enum Refusal {
  Origin,
  ProxyAuthorization,
  S3Stream,
}

function hide(object: object, key: symbol, value: unknown) {
  ObjectDefineProperty(object, key, { __proto__: null, value });
}

// https://github.com/nodejs/undici/blob/v7.30.3/lib/web/fetch/index.js#L237
function fetchFailed(reason: any) {
  // https://github.com/nodejs/undici/blob/v7.30.3/lib/web/fetch/response.js#L385-L392
  const cause = $isObject(reason) ? reason : new Error(reason ? String(reason) : reason);
  const error = new TypeError("fetch failed");
  ObjectDefineProperty(error, "cause", { __proto__: null, value: cause, writable: true, configurable: true });
  // Where the other errors of Bun's fetch() have it.
  const { code } = cause as Options;
  if (code !== undefined) (error as Options).code = code;
  hide(error, kReason, reason);
  return error;
}

function makeRefusal(refusal: Refusal) {
  switch (refusal) {
    case Refusal.Origin:
      return fetchFailed(new NotSupportedError("A Pool or Client does not leave its origin in Bun"));
    case Refusal.ProxyAuthorization:
      // https://github.com/nodejs/undici/blob/v7.30.3/lib/dispatcher/proxy-agent.js#L311-L317
      return fetchFailed(new InvalidArgumentError("Proxy-Authorization should be sent in ProxyAgent constructor"));
    case Refusal.S3Stream:
      return fetchFailed(new NotSupportedError("fetch() cannot stream a body to S3 through this dispatcher"));
  }
}

function resolveDispatcher(dispatcher: Options, href: string) {
  // Not an error: packages such as miniflare pass one, and work without it.
  const hasDispatch = $isCallable(dispatcher.dispatch);
  if (hasDispatch) warnIfIgnored("dispatch()", true);
  const route: Route | undefined = dispatcher[kRoute as any];
  if (route === undefined) return hasDispatch || dispatcher instanceof Dispatcher;
  if ("error" in route) throw fetchFailed(route.error);
  const { session, origins } = route;
  if (origins !== undefined && !ArrayPrototypeIncludes.$call(origins, new URL(href).origin)) {
    throw makeRefusal(Refusal.Origin);
  }
  return session;
}
$bindgen("dispatcher.bind.ts", "setResolver")(resolveDispatcher);

// What `describe` throws rejects the requests, like the options that undici hands to net.connect() and tls.connect().
function setRoute(dispatcher: object, describe: () => SessionOptions | undefined, origins?: string[]) {
  let route: Route;
  try {
    const options = describe();
    if (options === undefined) return;
    options.makeRefusal = makeRefusal;
    route = { __proto__: null, session: createSession(options), origins } as Route;
  } catch (error) {
    route = { __proto__: null, error } as Route;
  }
  hide(dispatcher, kRoute, route);
}

let warned: Set<string> | undefined;
function warnIfIgnored(name: string, value: unknown) {
  if (value == null || (warned ??= new Set()).$has(name)) return;
  warned.$add(name);
  process.emitWarning(`The "${name}" of an undici dispatcher does not apply in Bun.`, {
    code: "BUN_UNDICI_DISPATCH_IGNORED",
  });
}

const optionNames = [
  "auth",
  "autoSelectFamily",
  "clientFactory",
  "connect",
  "connectTimeout",
  "factory",
  "headers",
  "httpProxy",
  "httpsProxy",
  "interceptors",
  "localAddress",
  "noProxy",
  "proxyTls",
  "requestTls",
  "socketPath",
  "tls",
  "token",
  "uri",
];

// Like undici, it reads inherited options too. Unlike it, not those of a polluted Object.prototype.
function copyOptions(options: Options | undefined): Options {
  const copy = { __proto__: null } as Options;
  for (let i = 0; i < optionNames.length; i++) {
    const name = optionNames[i];
    const value = options?.[name];
    if (value !== ObjectPrototype[name]) copy[name] = value;
  }
  warnIfIgnored("factory", copy.factory);
  warnIfIgnored("clientFactory", copy.clientFactory);
  warnIfIgnored("interceptors", copy.interceptors);
  return copy;
}

function copyAgentOptions(options: Options | undefined): Options {
  const copy = copyOptions(options);
  const { connect } = copy;
  if (connect != null && typeof connect !== "function" && typeof connect !== "object") {
    throw new InvalidArgumentError("connect must be a function or an object");
  }
  return copy;
}

function refuse(options: Options, prefix: string, names: string[]) {
  for (let i = 0; i < names.length; i++) {
    if (options[names[i]] != null) {
      throw new NotSupportedError(`The "${prefix}${names[i]}" option is not supported in Bun`);
    }
  }
}

function nativeTls(options: Options | undefined, prefix: string): Options | undefined {
  const copy = { __proto__: null, ...options } as Options;
  refuse(copy, prefix, ["secureContext", "pskCallback"]);
  return require("internal/tls").nodeClientTlsToNative(copy);
}

// The argument of buildConnector(): https://github.com/nodejs/undici/blob/v7.30.3/lib/dispatcher/client.js#L229-L240
function connectorOf(options: Options): Options {
  const { connect, autoSelectFamily, localAddress } = options;
  let connector: Options;
  if (typeof connect === "function") {
    const built = connect[kConnector];
    if (built === undefined) throw new NotSupportedError('A "connect" function is not supported in Bun');
    connector = { __proto__: null, ...built };
  } else {
    connector = {
      __proto__: null,
      ...options.tls,
      socketPath: options.socketPath,
      timeout: options.connectTimeout,
      ...(typeof autoSelectFamily === "boolean" ? { autoSelectFamily } : undefined),
      ...connect,
    };
  }
  if (localAddress != null && (typeof localAddress !== "string" || !isIP(localAddress))) {
    throw new InvalidArgumentError("localAddress must be valid string IP address");
  }
  // It replaces the connector's: https://github.com/nodejs/undici/blob/v7.30.3/lib/core/connect.js#L114-L120
  connector.localAddress = localAddress;
  refuse(connector, "connect.", ["localPort", "fd", "handle"]);
  return connector;
}

// https://github.com/nodejs/undici/blob/v7.30.3/lib/core/connect.js#L73
function socketPathOf(connector: Options) {
  const path = "path" in connector ? connector.path : connector.socketPath;
  if (path != null && typeof path !== "string") throw new InvalidArgumentError("invalid socketPath");
  return path || undefined;
}

function isIP(address: string): 0 | 4 | 6 {
  return require("internal/net/isIP").isIP(address);
}

function guardsAddresses(connector: Options) {
  return connector.lookup != null || !!connector.blockList;
}

function choosesAddresses(connector: Options) {
  return guardsAddresses(connector) || !!connector.family || !!connector.hints || connector.localAddress != null;
}

function nativeLookup(direct: Options, proxy: Options): SessionOptions["lookup"] {
  if (!choosesAddresses(direct) && !choosesAddresses(proxy)) return;
  return (id, hostname, port, isProxy) => startLookup(isProxy ? proxy : direct, id, hostname, port);
}

// fetch() rejects with the `error` of the result when it gets no address.
function startLookup(connector: Options, id: number, hostname: string, port: number) {
  const outcome = { __proto__: null, error: undefined, cancel } as Options;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function cancel() {
    outcome.cancel = undefined;
    clearTimeout(timer);
  }
  function settle(allowed: () => string[]) {
    if (outcome.cancel === undefined) return;
    cancel();
    try {
      answerLookup(id, allowed(), connector.localAddress ?? undefined);
    } catch (reason) {
      answerLookup(id);
      outcome.error = fetchFailed(reason);
    }
  }
  function fail(reason: unknown) {
    settle(() => {
      throw reason;
    });
  }

  try {
    resolveAddresses(connector, hostname, port, settle);
  } catch (reason) {
    fail(reason);
  }
  // https://github.com/nodejs/undici/blob/v7.30.3/lib/core/connect.js#L75. The resolver of the system gives up by itself.
  const timeout = connector.timeout ?? (connector.lookup ? 10e3 : 0);
  // undici's timer never fires for what is not a number.
  if (outcome.cancel !== undefined && +timeout) {
    timer = setTimeout(
      () => {
        // https://github.com/nodejs/undici/blob/v7.30.3/lib/core/util.js#L902-L911
        const attempted = `attempted address: ${hostname}:${port}, timeout: ${timeout}ms`;
        fail(new ConnectTimeoutError(`Connect Timeout Error (${attempted})`));
      },
      MathMax(1, MathMin(timeout, 2 ** 31 - 1)),
    ).unref();
  }
  return outcome;
}

// lookupAndConnect() of node:net, up to the connect.
function resolveAddresses(
  connector: Options,
  hostname: string,
  port: number,
  settle: (allowed: () => string[]) => void,
) {
  const { lookup, blockList, localAddress } = connector;
  let { family, autoSelectFamily } = connector;
  if (blockList && !require("node:net").BlockList.isBlockList(blockList)) {
    throw $ERR_INVALID_ARG_TYPE("options.blockList", "net.BlockList", blockList);
  }
  if (autoSelectFamily != null) validateBoolean(autoSelectFamily, "options.autoSelectFamily");
  else autoSelectFamily = require("node:net").getDefaultAutoSelectFamily();

  if (isIP(hostname)) return settle(() => withoutBlocked([hostname], blockList));

  if (lookup != null) validateFunction(lookup, "options.lookup");
  const dns = require("node:dns");
  if (family === "IPv4") family = 4;
  else if (family === "IPv6") family = 6;
  const isAnyFamily = family !== 4 && family !== 6;
  const options: Options = { family, hints: connector.hints || 0 };
  if (process.platform !== "win32" && isAnyFamily && options.hints === 0) options.hints = dns.ADDRCONFIG;
  const all = isAnyFamily && !localAddress && autoSelectFamily;
  if (all) options.all = true;

  (lookup || dns.lookup)(hostname, options, (error: unknown, address: any, family: unknown) =>
    settle(() => {
      if (error) throw error;
      return withoutBlocked(validAddresses(all ? address : [{ address, family }], hostname, port), blockList);
    }),
  );
}

function validAddresses(entries: ArrayLike<Options> | undefined, hostname: string, port: number) {
  const valid: string[] = [];
  let firstError: Error | undefined;
  for (let i = 0, length = entries?.length ?? 0; i < length; i++) {
    const { address, family } = entries![i];
    if (typeof address !== "string" || !isIP(address)) {
      firstError ??= $ERR_INVALID_IP_ADDRESS(address);
    } else if (family !== isIP(address)) {
      firstError ??= $ERR_INVALID_ADDRESS_FAMILY(family, hostname, port);
    } else if (!ArrayPrototypeIncludes.$call(valid, address)) {
      $arrayPush(valid, address);
    }
  }
  if (valid.length === 0) throw firstError ?? $ERR_INVALID_IP_ADDRESS(undefined);
  return valid;
}

function withoutBlocked(addresses: string[], blockList: import("node:net").BlockList | undefined) {
  if (!blockList) return addresses;
  const allowed: string[] = [];
  const errors: Error[] = [];
  for (let i = 0; i < addresses.length; i++) {
    const address = addresses[i];
    if (blockList.check(address, isIP(address) === 4 ? "ipv4" : "ipv6")) $arrayPush(errors, $ERR_IP_BLOCKED(address));
    else $arrayPush(allowed, address);
  }
  if (allowed.length > 0) return allowed;
  throw errors.length === 1 ? errors[0] : new (require("internal/shared").NodeAggregateError)(errors);
}

function describeAgent(options: Options, pinsOrigin = false): SessionOptions | undefined {
  const connector = connectorOf(options);
  const tls = options.connect || options.tls ? nativeTls(connector, "connect.") : undefined;
  const unix = socketPathOf(connector);
  const lookup = nativeLookup(connector, connector);
  if (tls === undefined && unix === undefined && lookup === undefined && !pinsOrigin) return;
  // A proxy from the environment would resolve the name by itself.
  const proxy = guardsAddresses(connector) ? false : undefined;
  return { __proto__: null, tls, unix, lookup, proxy, pinsOrigin } as SessionOptions;
}

// https://github.com/nodejs/undici/blob/v7.30.3/lib/core/util.js#L177-L263
function originOf(url: any): string {
  if (typeof url === "string") url = new URL(url);
  else if (!url || typeof url !== "object") {
    throw new InvalidArgumentError("Invalid URL: The URL argument must be a non-null object.");
  }
  const { origin, protocol, hostname, port, path, pathname, search, hash } = url;
  if (!RegExpPrototypeExec.$call(/^https?:/, origin || protocol)) {
    throw new InvalidArgumentError("Invalid URL protocol: the URL must start with `http:` or `https:`.");
  }
  const rest = path ?? `${pathname || ""}${search || ""}`;
  if ((rest && rest !== "/") || (hash && url instanceof URL)) throw new InvalidArgumentError("invalid url");
  return new URL(origin ?? `${protocol}//${hostname || ""}:${port ?? (protocol === "https:" ? 443 : 80)}`).origin;
}

function proxyHref(uri: string | URL) {
  const { href, protocol } = new URL(uri);
  // fetch() rejects with UnsupportedProxyProtocol for SOCKS, which undici has.
  if (protocol !== "http:" && protocol !== "https:" && protocol !== "socks5:" && protocol !== "socks:") {
    throw new InvalidArgumentError("Invalid URL protocol: the URL must start with `http:` or `https:`.");
  }
  return href;
}

// https://github.com/nodejs/undici/blob/v7.30.3/lib/dispatcher/proxy-agent.js#L116-L128
function proxyHeaders({ headers, auth, token }: Options): Options {
  if (auth && token) throw new InvalidArgumentError("opts.auth cannot be used in combination with opts.token");
  const result = { __proto__: null, ...headers } as Options;
  if (auth) result["proxy-authorization"] = `Basic ${auth}`;
  else if (token) result["proxy-authorization"] = token;
  return result;
}

function proxyConnectorOf({ proxyTls }: Options): Options {
  const connector = { __proto__: null, ...proxyTls, localAddress: undefined } as Options;
  refuse(connector, "proxyTls.", ["checkServerIdentity", "socketPath", "path", "localPort", "fd", "handle"]);
  return connector;
}

class Dispatcher extends EventEmitter {}

class Agent extends Dispatcher {
  constructor(options?: object) {
    super();
    const copy = copyAgentOptions(options);
    setRoute(this, () => describeAgent(copy));
  }
}

class Pool extends Dispatcher {
  constructor(origin?: unknown, options?: object) {
    super();
    const copy = copyAgentOptions(options);
    setRoute(this, () => describeAgent(copy, true), [originOf(origin)]);
  }

  request() {}
}

class BalancedPool extends Dispatcher {
  constructor(upstreams: unknown = [], options?: object) {
    super();
    const copy = copyAgentOptions(options);
    const origins = ArrayPrototypeMap.$call($isJSArray(upstreams) ? upstreams : [upstreams], originOf) as string[];
    setRoute(this, () => describeAgent(copy, true), origins);
  }
}

class Client extends Dispatcher {
  constructor(origin?: unknown, options?: object) {
    super();
    const copy = copyAgentOptions(options);
    const { connectTimeout } = copy;
    // Only this class checks it: https://github.com/nodejs/undici/blob/v7.30.3/lib/dispatcher/client.js#L155-L157
    if (connectTimeout != null && (!NumberIsFinite(connectTimeout) || connectTimeout < 0)) {
      throw new InvalidArgumentError("invalid connectTimeout");
    }
    setRoute(this, () => describeAgent(copy, true), [originOf(origin)]);
  }

  request() {}
}

class DispatcherBase extends EventEmitter {}

class ProxyAgent extends DispatcherBase {
  constructor(options?: string | URL | object) {
    super();
    const copy = copyOptions(
      typeof options === "string" || options instanceof URL ? ({ __proto__: null, uri: options } as Options) : options,
    );
    if (!copy.uri) throw new InvalidArgumentError("Proxy uri is mandatory");
    const url = proxyHref(copy.uri);
    const headers = proxyHeaders(copy);
    setRoute(this, () => {
      // `connect` has no part in it: https://github.com/nodejs/undici/blob/v7.30.3/lib/dispatcher/proxy-agent.js#L168-L171
      const connector = proxyConnectorOf(copy);
      return {
        __proto__: null,
        proxy: { __proto__: null, url, headers, respectNoProxy: false },
        tls: nativeTls(copy.requestTls, "requestTls."),
        proxyTls: nativeTls(connector, "proxyTls."),
        lookup: nativeLookup(kEmptyObject, connector),
      } as SessionOptions;
    });
  }
}

class EnvHttpProxyAgent extends DispatcherBase {
  constructor(options?: object) {
    super();
    const copy = copyAgentOptions(options);
    const { httpProxy, httpsProxy, noProxy } = copy;
    const http = httpProxy ? proxyHref(httpProxy) : httpProxy == null ? undefined : "";
    const https = httpsProxy ? proxyHref(httpsProxy) : httpsProxy == null ? undefined : "";
    const headers = proxyHeaders(copy);
    setRoute(this, () => {
      const connector = connectorOf(copy);
      refuse(connector, "", ["socketPath", "path"]);
      const proxyConnector = proxyConnectorOf(copy);
      const tls: Options = nativeTls(connector, "connect.") ?? { __proto__: null };
      const tunneledTls: Options = nativeTls(copy.requestTls, "requestTls.") ?? { __proto__: null };
      // A request has script check the names of all its hops, or of none.
      if (tls.checkServerIdentity || tunneledTls.checkServerIdentity) {
        const { checkServerIdentity } = require("node:tls");
        tls.checkServerIdentity ??= checkServerIdentity;
        tunneledTls.checkServerIdentity ??= checkServerIdentity;
      }
      // ALL_PROXY, which undici does not read, gets neither credentials nor requests that an option sends elsewhere.
      const fallsBackToEnv =
        http === undefined &&
        https === undefined &&
        !(copy.headers || copy.auth || copy.token || copy.proxyTls) &&
        !guardsAddresses(connector);
      return {
        __proto__: null,
        proxyPerScheme: { __proto__: null, http, https, noProxy: noProxy ?? undefined, headers, fallsBackToEnv },
        tls,
        tunneledTls,
        proxyTls: nativeTls(proxyConnector, "proxyTls."),
        lookup: nativeLookup(connector, proxyConnector),
      } as SessionOptions;
    });
  }

  // No interceptor runs. Only this class has `compose()`: packages that see `interceptors.decompress` call it
  // here, and packages that probe `typeof agent.compose` on an `Agent` or a `RetryAgent` must keep their path for Bun.
  compose(...args: unknown[]) {
    const list = ($isJSArray(args[0]) ? args[0] : args) as unknown[];
    for (let i = 0; i < list.length; i++) {
      if (list[i] !== decompressInterceptor) warnIfIgnored("compose()", list[i]);
    }
    return this;
  }
}

class RetryAgent extends Dispatcher {
  constructor(agent?: Options) {
    super();
    const route = agent?.[kRoute as any];
    if (route !== undefined) hide(this, kRoute, route);
    if ($isCallable(agent?.dispatch)) warnIfIgnored("dispatch()", agent!.dispatch);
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
  Object.defineProperty(ErrorClass, "name", { value: className });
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
  const matters = dispatcher?.[kRoute] !== undefined || $isCallable((dispatcher as Options)?.dispatch);
  setNativeGlobalDispatcher(matters ? dispatcher : undefined);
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
function buildConnector(options: object = {}) {
  /**
   * @param {Object} options
   * @param {string} options.hostname
   * @param {number} options.port
   * @param {string} [options.servername]
   * @param {AbortSignal} [options.signal]
   */
  function connect(_options: object) {
    notImplemented();
  }
  hide(connect, kConnector, { __proto__: null, ...options });
  return connect;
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

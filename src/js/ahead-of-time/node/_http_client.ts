// What the compiler reads in place of src/js/node/_http_client.ts, which `bun run` evaluates. The two do the same.
// Written against that file with the SHA-256 55177517c26c043a1e3f9768da4fcab7a5e33ac15fa52a13c58d23047999529f.
// When that file changes, bring the change here and write the new hash: test/internal/second-texts-of-modules.test.ts.

// Hardcoded module "node:_http_client"
// This is a port of Node.js's lib/_http_client.js built on top of node:net /
// node:tls sockets and the HTTPParser binding, matching the upstream
// implementation as closely as possible.
// https://github.com/nodejs/node/blob/v26.3.0/lib/_http_client.js
const {
  kEmptyObject,
  once,
  ConnResetException,
  hasObserver,
  startPerf,
  stopPerf,
  builtinChannel,
  readOption,
} = require("internal/shared");
const kClientRequestStatistics = Symbol("ClientRequestStatistics");
const {
  _checkIsHttpToken: checkIsHttpToken,
  freeParser,
  parsers,
  HTTPParser,
  calculateLenientFlags,
  prepareError,
} = require("node:_http_common");
const { detachAbortSignal } = require("node:_http_incoming");
const { parseUniqueHeadersOption, OutgoingMessage } = require("node:_http_outgoing");
const http = require("internal/http");
const Agent = require("node:_http_agent");
const { isURL, urlToHttpOptions } = require("internal/url");
const { checkShouldUseProxy } = http;
// A symbol taken out of a pattern is a plain `symbol` for the type checker, and what it keys is untyped.
const kSkipPendingData: typeof http.kSkipPendingData = http.kSkipPendingData;
const kUniqueHeaders: typeof http.kUniqueHeaders = http.kUniqueHeaders;
const kHighWaterMark: typeof http.kHighWaterMark = http.kHighWaterMark;
const kOutHeaders: typeof http.kOutHeaders = http.kOutHeaders;
const kNeedDrain: typeof http.kNeedDrain = http.kNeedDrain;
const kProxyConfig: typeof http.kProxyConfig = http.kProxyConfig;
const kPerRequestCheckServerIdentity: typeof http.kPerRequestCheckServerIdentity = http.kPerRequestCheckServerIdentity;
const kError: typeof http.kError = http.kError;
const {
  validateInteger,
  validateBoolean,
  validateString,
  validateOneOf,
  validatePort,
} = require("internal/validators");
const { getTimerDuration } = require("internal/timers");
const { addAbortSignal } = require("internal/streams/add-abort-signal");
const finished = require("internal/streams/end-of-stream");

const ObjectAssign = Object.assign;
const ObjectDefineProperty = Object.defineProperty;
const ObjectKeys = Object.keys;
const ObjectPrototypePropertyIsEnumerable = Object.prototype.propertyIsEnumerable;
const NumberIsFinite = Number.isFinite;
const ArrayIsArray = Array.isArray;

const onClientRequestCreatedChannel = builtinChannel("http.client.request.created");
const onClientRequestStartChannel = builtinChannel("http.client.request.start");
const onClientRequestErrorChannel = builtinChannel("http.client.request.error");
const onClientResponseFinishChannel = builtinChannel("http.client.response.finish");

function emitErrorEvent(request: $Node.ClientRequest, error: Error) {
  if (onClientRequestErrorChannel.hasSubscribers) {
    onClientRequestErrorChannel.publish({
      request,
      error,
    });
  }
  // Every request-error path funnels here (ECONNREFUSED, DNS, parse error,
  // reset): close the trace span; deduped by the per-request flag.
  traceClientResponseEnd(request);
  request.emit("error", error);
}

function onCreateConnection(this: $Node.ClientRequest, err: unknown, socket?: $Node.HttpClientSocket | null) {
  if (err) {
    process.nextTick(emitErrorEvent, this, err);
  } else {
    this.onSocket(socket);
  }
}

const RegExpPrototypeExec = RegExp.prototype.exec;
const INVALID_PATH_REGEX = /[^\u0021-\u00ff]/;
let perRequestCheckServerIdentityIndex = 0;
const kPath = Symbol("kPath");
const kAuthority = Symbol("kAuthority");
const kProxyRewrittenToAbsolute = Symbol("kProxyRewrittenToAbsolute");
// Chunks queued while parser.execute() is already running on this socket
// (undefined when no execute() is in progress).
const kPendingParserData = Symbol("kPendingParserData");

function validateHost(host: string | null | undefined, name: string) {
  if (host !== null && host !== undefined && typeof host !== "string") {
    // node passes ['string', 'undefined', 'null'] and its formatter renders the non-type
    // entries as "one of undefined or null"; pass the pre-formatted text to match.
    // https://github.com/nodejs/node/blob/v26.3.0/lib/_http_client.js#L83-L89
    throw $ERR_INVALID_ARG_TYPE(`options.${name}`, "string or one of undefined or null", host);
  }
  return host;
}

class HTTPClientAsyncResource {
  type: string;
  req: $Node.ClientRequest;
  constructor(type: string, req: $Node.ClientRequest) {
    this.type = type;
    this.req = req;
  }
}

// Node's parser AsyncWrap + _http_agent asyncResetHandle() make every socket
// callback re-enter the current request's async scope; Bun bridges this in
// JS by snapshotting the frame at tickOnSocket and running each socket
// listener (data/end/error/close/drain/timeout) inside it.
const kClientAsyncContext = Symbol("kClientAsyncContext");
const runInFrame = require("internal/async_context_frame").run;

function closeRequest(req: $Node.ClientRequest) {
  if (req[kClientAsyncContext] !== undefined) req[kClientAsyncContext] = undefined;
  req._closed = true;
  req.emit("close");
}

type ProxyAuthority = { host: string; port: string | number };

function getHostFromHeaderArray(headers: unknown[]): string | undefined {
  let host: string | undefined;
  const isPairs = headers.length > 0 && ArrayIsArray(headers[0]);
  if (isPairs) {
    for (let i = 0; i < headers.length; i++) {
      const entry = headers[i];
      if (!ArrayIsArray(entry)) {
        throw $ERR_INVALID_ARG_VALUE(
          `options.headers[${i}]`,
          typeof entry,
          "must be an array when headers is passed as an array of pairs",
        );
      }
      if (`${entry[0]}`.toLowerCase() === "host") {
        if (host !== undefined) {
          throw $ERR_INVALID_ARG_VALUE("options.headers", "(redacted)", "must not contain duplicate Host headers");
        }
        host = `${entry[1]}`;
      }
    }
  } else {
    for (let i = 0; i + 1 < headers.length; i += 2) {
      if (`${headers[i]}`.toLowerCase() === "host") {
        if (host !== undefined) {
          throw $ERR_INVALID_ARG_VALUE("options.headers", "(redacted)", "must not contain duplicate Host headers");
        }
        host = `${headers[i + 1]}`;
      }
    }
  }
  return host;
}

function authoritiesMatch(canonicalHost: string, hostFromHeader: unknown): boolean {
  let parsed: URL;
  try {
    parsed = new URL(`http://${hostFromHeader}`);
  } catch {
    return false;
  }
  if (parsed.username || parsed.password || parsed.pathname !== "/" || parsed.search || parsed.hash) {
    return false;
  }
  return parsed.host === canonicalHost;
}

function validateRequestAuthority(
  path: unknown,
  proxyAuthority: ProxyAuthority,
  userHostHeader: unknown,
  headerArray: unknown[] | undefined,
) {
  validatePort(proxyAuthority.port, "options.port", true);
  const pathOption = `${path}`;
  const requestBase = new URL(`http://${proxyAuthority.host}`);
  requestBase.port = proxyAuthority.port as string;
  const authority = requestBase.host;

  const result: { requestBase: URL; requestURL?: URL } = { requestBase };
  if (headerArray !== undefined) {
    const host = getHostFromHeaderArray(headerArray);
    if (host !== undefined && host !== authority) {
      throw $ERR_INVALID_ARG_VALUE("Host in options.headers", host, `must match the request authority (${authority})`);
    }
  } else if (userHostHeader !== undefined) {
    if (!authoritiesMatch(authority, userHostHeader)) {
      throw $ERR_INVALID_ARG_VALUE(
        "Host in options.headers",
        userHostHeader,
        `must match the request authority (${authority})`,
      );
    }
  }

  let requestURL: URL;
  let isAbsoluteForm = false;
  try {
    requestURL = new URL(pathOption);
    isAbsoluteForm = true;
  } catch {
    if (pathOption.charCodeAt(0) !== 0x2f) {
      throw $ERR_INVALID_ARG_VALUE("options.path", pathOption, "must be in absolute-form or start with /");
    }
    requestURL = new URL(requestBase.origin + pathOption);
  }
  result.requestURL = requestURL;
  if (!isAbsoluteForm) {
    return result;
  }

  if (requestURL.username || requestURL.password) {
    requestURL.username = "";
    requestURL.password = "";
    throw $ERR_INVALID_ARG_VALUE(
      "options.path",
      requestURL.href,
      "must not contain userinfo, use options.auth instead",
    );
  }

  const { protocol } = requestURL;
  if (protocol !== "http:") {
    throw $ERR_INVALID_ARG_VALUE("options.path", protocol, "must use http: scheme when specified as an absolute URL");
  }

  if (authority !== requestURL.host) {
    throw $ERR_INVALID_ARG_VALUE("options.path", requestURL, `must match the request authority (${authority})`);
  }

  return result;
}

// When proxying a HTTP request, the following needs to be done:
// https://datatracker.ietf.org/doc/html/rfc9112#section-3.2.2
// 1. Rewrite the request path to absolute-form.
// 2. Add proxy-connection and proxy-authorization headers appropriately.
//
// This function checks whether the request should be rewritten for proxying
// and modifies the headers as well as req.path if necessary.
// The handling of the proxy server connection is done in createConnection.
function rewriteForProxiedHttp(
  req: $Node.ClientRequest,
  reqOptions: $Node.ClientRequestOptions,
  proxyAuthority: ProxyAuthority,
  userHostHeader?: unknown,
  headerArray?: unknown[],
) {
  if (req._header) {
    $debug("request._header is already sent, skipping rewriteForProxiedHttp", reqOptions);
    return false;
  }
  const agent = req.agent;
  if (!agent || !agent[kProxyConfig]) {
    return false;
  }
  if ((reqOptions.protocol || agent.protocol) !== "http:") {
    return false;
  }
  const shouldUseProxy = checkShouldUseProxy(agent[kProxyConfig], reqOptions);
  if (!shouldUseProxy) {
    return false;
  }
  // Per RFC 9112 Section 3.2.2, CONNECT and OPTIONS * requests are not rewritten.

  let requestURL;
  const { method, path } = req;
  if (method !== "CONNECT" && !(method === "OPTIONS" && path === "*")) {
    const result = validateRequestAuthority(path, proxyAuthority, userHostHeader, headerArray);
    if (headerArray === undefined) {
      const currentHost = req.getHeader("host");
      const { host } = result.requestBase;
      if (currentHost !== undefined && currentHost !== host) req.setHeader("Host", host);
    }
    requestURL = result.requestURL;
  }

  // Add proxy headers.
  const { auth } = agent[kProxyConfig];
  if (auth) {
    req.setHeader("proxy-authorization", auth);
  }
  if (req.shouldKeepAlive) {
    req.setHeader("proxy-connection", "keep-alive");
  } else {
    req.setHeader("proxy-connection", "close");
  }

  if (requestURL !== undefined) {
    req.path = requestURL.href;
    req[kProxyRewrittenToAbsolute] = true;
  }
  return true;
}

// node.http trace events ('http.client.request' b/e). 'b' is emitted at the
// end of the constructor (like Node); the per-request flag dedupes the single
// 'e' across the response/error/destroy/close paths. Near-zero cost when off.
const kHttpTraceCat = "node,node.http";
const kTraceRequestActive = Symbol("kTraceRequestActive");
let traceEvents: typeof import("internal/trace_event_recorder").default;
function traceClientResponseEnd(req: $Node.ClientRequest) {
  if (req[kTraceRequestActive]) {
    req[kTraceRequestActive] = false;
    traceEvents.emitEvent("e", kHttpTraceCat, "http.client.request");
  }
}

type ResponseListener = (response: $Node.IncomingMessage) => void;

declare global {
  namespace $Node {
    /** With the options of `net.connect()` and `tls.connect()`, which go on to the agent and to the connection. */
    interface ClientRequestOptions {
      __proto__?: null;
      agent?: Agent | false | null;
      _defaultAgent?: Agent;
      createConnection?: (
        options: ClientRequestOptions,
        oncreate: (err: Error | null, socket?: HttpClientSocket | null) => void,
      ) => HttpClientSocket | null | undefined | void;
      protocol?: string | null;
      hostname?: string | null;
      host?: string | null;
      port?: number | string | null;
      defaultPort?: number | string;
      path?: string | null;
      socketPath?: string;
      localAddress?: string;
      family?: number;
      servername?: string | null;
      method?: string;
      headers?: Record<string, HttpHeaderValue> | string[];
      auth?: string | null;
      setHost?: boolean;
      setDefaultHeaders?: boolean;
      timeout?: number;
      signal?: AbortSignal;
      maxHeaderSize?: number;
      insecureHTTPParser?: boolean;
      httpValidation?: "strict" | "relaxed" | "insecure";
      joinDuplicateHeaders?: boolean;
      uniqueHeaders?: string[];
      checkServerIdentity?: (hostname: string, cert: object) => Error | undefined;
      keepAlive?: boolean;
      keepAliveInitialDelay?: number;
      encoding?: null;
      _agentKey?: string;
      [kPerRequestCheckServerIdentity]?: number;
      [option: string]: unknown;
    }

    /** The connection of a `ClientRequest`: a `net.Socket`, or what a `createConnection()` of the user's answered. */
    interface HttpClientSocket extends HttpSocket {
      _httpMessage?: ClientRequest | null;
      parser?: HTTPParser | null;
      connecting?: boolean;
      setTimeout(msecs: number, callback?: () => void): this | undefined;
      ref(): this;
      unref(): this;
      setNoDelay(noDelay?: boolean): this;
      setKeepAlive(enable?: boolean, initialDelay?: number): this;
      /** The chunks that arrived while `parser.execute()` was running on this socket. */
      [kPendingParserData]?: Buffer[];
    }

    interface ClientRequest extends OutgoingMessage {
      [kAuthority]: string;
      [kProxyRewrittenToAbsolute]: boolean | undefined;
      agent: Agent | null | undefined;
      socket: HttpClientSocket | null;
      socketPath: string | undefined;
      timeout?: number;
      method: string;
      path: string;
      host: string;
      protocol: string;
      maxHeaderSize: number | undefined;
      maxHeadersCount: number | null;
      insecureHTTPParser: boolean | undefined;
      httpValidation: "strict" | "relaxed" | "insecure" | undefined;
      joinDuplicateHeaders: boolean | undefined;
      res: IncomingMessage | null;
      parser: HTTPParser | null;
      aborted: boolean;
      reusedSocket: boolean;
      upgradeOrConnect: boolean;
      timeoutCb: ((this: HttpClientSocket) => void) | null;
      domain?: Domain;
      _ended: boolean;
      abort(): void;
      onSocket(socket: HttpClientSocket | null | undefined, err?: Error | null): void;
      /** Calls the method of the socket once the request has a socket that is connected. */
      _deferToConnect(method: string | null | undefined, arguments_: unknown[]): void;
      setNoDelay(noDelay?: boolean): void;
      setSocketKeepAlive(enable?: boolean, initialDelay?: number): void;
      clearTimeout(callback?: () => void): void;
      [kPath]: string;
      [kClientAsyncContext]?: import("./async_hooks").Frame;
      [kTraceRequestActive]?: boolean;
      [kClientRequestStatistics]?: object;
    }

    type ClientRequestConstructor = typeof ClientRequest;

    interface IncomingMessage {
      /** Of a response: the domain that was active when its request was made. */
      domain?: Domain;
    }
  }
}

// Compiled ahead of time, a store that names the property makes it a field of the class, and every read of the name on another message first takes that message for a request of a client.
function storeUnderName(request: $Node.ClientRequest, name: string, value: unknown) {
  (request as any)[name] = value;
}

function ClientRequest(
  this: $Node.ClientRequest,
  input?: string | URL | $Node.ClientRequestOptions | ReturnType<typeof urlToHttpOptions> | null,
  options?: $Node.ClientRequestOptions | ResponseListener | null,
  cb?: ResponseListener,
): void {
  if (!(this instanceof ClientRequest)) {
    return new ClientRequest(input, options, cb) as any;
  }
  OutgoingMessage.$call(this);

  let pathIsFromURL = false;
  if (typeof input === "string") {
    const urlStr = input;
    input = urlToHttpOptions(new URL(urlStr));
    pathIsFromURL = true;
  } else if (isURL(input)) {
    // url.URL instance
    input = urlToHttpOptions(input as URL);
    pathIsFromURL = true;
  } else {
    cb = options as ResponseListener | undefined;
    options = input as $Node.ClientRequestOptions | ResponseListener | null | undefined;
    input = null;
  }

  if (typeof options === "function") {
    cb = options;
    options = (input || kEmptyObject) as $Node.ClientRequestOptions;
  } else {
    const hasPathOverride = pathIsFromURL && options != null && Object.hasOwn(options, "path");
    if (hasPathOverride) {
      pathIsFromURL = false;
    }

    options = ObjectAssign({ __proto__: null }, input, options) as $Node.ClientRequestOptions;
  }

  const { highWaterMark } = options;
  if (highWaterMark != null) this[kHighWaterMark] = highWaterMark as number;

  let agent = options.agent;
  const defaultAgent = options._defaultAgent || Agent.globalAgent;
  if (agent === false) {
    agent = new defaultAgent.constructor() as $Node.Agent;
  } else if (agent === null || agent === undefined) {
    if (typeof options.createConnection !== "function") {
      agent = defaultAgent;
    }
    // Explicitly pass through this statement as agent will not be used
    // when createConnection is provided.
  } else if (typeof agent.addRequest !== "function") {
    // node renders ['Agent-like Object', 'undefined', 'false'] as "must be one of ..."
    // (none of the entries are type names); Bun's native formatter always says
    // "must be of type ...", so patch the fixed prefix while keeping its
    // "Received ..." rendering of the offending value.
    // https://github.com/nodejs/node/blob/v26.3.0/lib/_http_client.js#L168-L170
    const err = $ERR_INVALID_ARG_TYPE("options.agent", ["Agent-like Object", "undefined", "false"], agent);
    err.message = err.message.replace(" must be of type ", " must be one of ");
    throw err;
  }
  this.agent = agent as $Node.Agent | null | undefined;

  const protocol = options.protocol || defaultAgent.protocol;
  let expectedProtocol = defaultAgent.protocol;
  const agentProtocol = this.agent?.protocol;
  if (agentProtocol) expectedProtocol = agentProtocol;

  const optionsPath = options.path;
  if (optionsPath) {
    const path = String(optionsPath);
    if (INVALID_PATH_REGEX.test(path)) {
      throw $ERR_UNESCAPED_CHARACTERS("Request path");
    }
  }

  if (protocol !== expectedProtocol) {
    throw $ERR_INVALID_PROTOCOL(protocol, expectedProtocol);
  }

  // Port of nodejs/node 52a8ace880 (CVE-2026-58040), here and not in https.request() so that no route to an Agent skips it.
  const checkServerIdentity = options.checkServerIdentity;
  if (
    checkServerIdentity !== undefined &&
    protocol === "https:" &&
    checkServerIdentity !== require("node:tls").checkServerIdentity &&
    this.agent?.options?.checkServerIdentity === undefined
  ) {
    options[kPerRequestCheckServerIdentity] = ++perRequestCheckServerIdentityIndex;
  }

  // The same mark keeps what this request's key established out of the Agent's pools and sessions.
  // The Agent spreads its options over the request's, so only a callback that a spread copies replaces this one.
  if (
    readOption(options, "pskCallback") &&
    protocol === "https:" &&
    !ObjectPrototypePropertyIsEnumerable.$call(this.agent?.options ?? kEmptyObject, "pskCallback")
  ) {
    options[kPerRequestCheckServerIdentity] = ++perRequestCheckServerIdentityIndex;
  }

  const defaultPort = options.defaultPort || this.agent?.defaultPort;

  const optsWithoutSignal: $Node.ClientRequestOptions = { __proto__: null, ...options };

  const port = (optsWithoutSignal.port = options.port || defaultPort || 80);
  const host = (optsWithoutSignal.host =
    validateHost(options.hostname, "hostname") || validateHost(options.host, "host") || "localhost");

  const setHost = options.setHost !== undefined ? Boolean(options.setHost) : options.setDefaultHeaders !== false;

  this._removedConnection = options.setDefaultHeaders === false;
  this._removedContLen = options.setDefaultHeaders === false;
  this._removedTE = options.setDefaultHeaders === false;

  this.socketPath = options.socketPath;

  const optionsTimeout = options.timeout;
  if (optionsTimeout !== undefined) this.timeout = getTimerDuration(optionsTimeout, "timeout");

  const signal = options.signal;
  if (signal) {
    addAbortSignal(signal, this);
    delete optsWithoutSignal.signal;
  }
  let method = options.method;
  if (method != null) {
    validateString(method, "options.method");
  }

  if (method) {
    if (!checkIsHttpToken(method)) {
      throw $ERR_INVALID_HTTP_TOKEN("Method", method);
    }
    method = this.method = method.toUpperCase();
  } else {
    method = this.method = "GET";
  }

  const maxHeaderSize = options.maxHeaderSize;
  if (maxHeaderSize !== undefined) validateInteger(maxHeaderSize, "maxHeaderSize", 0);
  this.maxHeaderSize = maxHeaderSize;

  const insecureHTTPParser = options.insecureHTTPParser;
  if (insecureHTTPParser !== undefined) {
    validateBoolean(insecureHTTPParser, "options.insecureHTTPParser");
  }

  storeUnderName(this, "insecureHTTPParser", insecureHTTPParser);

  const httpValidation = options.httpValidation;
  if (httpValidation !== undefined) {
    validateOneOf(httpValidation, "options.httpValidation", ["strict", "relaxed", "insecure"]);
    if (insecureHTTPParser !== undefined) {
      throw $ERR_INVALID_ARG_VALUE(
        "options.httpValidation",
        httpValidation,
        "cannot be used together with options.insecureHTTPParser",
      );
    }
  }

  storeUnderName(this, "httpValidation", httpValidation);

  const joinDuplicateHeaders = options.joinDuplicateHeaders;
  if (joinDuplicateHeaders !== undefined) {
    validateBoolean(joinDuplicateHeaders, "options.joinDuplicateHeaders");
  }

  this.joinDuplicateHeaders = joinDuplicateHeaders;

  let path = options.path || "/";
  if (method === "CONNECT" && pathIsFromURL && path[0] === "/") {
    path = path.slice(1) || "/";
  }

  this[kPath] = path;
  if (cb) {
    this.once("response", cb);
  }

  if (
    method === "GET" ||
    method === "HEAD" ||
    method === "DELETE" ||
    method === "OPTIONS" ||
    method === "TRACE" ||
    method === "CONNECT"
  ) {
    this.useChunkedEncodingByDefault = false;
  } else {
    this.useChunkedEncodingByDefault = true;
  }

  this._ended = false;
  this.res = null;
  this.aborted = false;
  this.timeoutCb = null;
  this.upgradeOrConnect = false;
  this.parser = null;
  this.maxHeadersCount = null;
  this.reusedSocket = false;
  this.host = host;
  this.protocol = protocol;
  this[kProxyRewrittenToAbsolute] = false;

  // node's domain integration attaches every EventEmitter created inside
  // domain.run() to that domain via async context propagation. Capture the
  // active domain here so the response can be bound to it when it arrives.
  const activeDomain = process.domain;
  if (activeDomain != null) {
    this.domain = activeDomain;
  }

  const thisAgent = this.agent;
  if (thisAgent) {
    // If there is an agent we should default to Connection:keep-alive,
    // but only if the Agent will actually reuse the connection!
    // If it's not a keepAlive agent, and the maxSockets==Infinity, then
    // there's never a case where this socket will actually be reused
    if (!thisAgent.keepAlive && !NumberIsFinite(thisAgent.maxSockets)) {
      this._last = true;
      this.shouldKeepAlive = false;
    } else {
      this._last = false;
      this.shouldKeepAlive = true;
    }
  }

  let hostHeaderFromOptions = host;
  const posColon = hostHeaderFromOptions.indexOf(":");
  if (
    posColon !== -1 &&
    hostHeaderFromOptions.includes(":", posColon + 1) &&
    hostHeaderFromOptions.charCodeAt(0) !== 91 /* '[' */
  ) {
    hostHeaderFromOptions = `[${hostHeaderFromOptions}]`;
  }
  const proxyAuthority = { host: hostHeaderFromOptions, port };

  if (port && +port !== defaultPort) {
    hostHeaderFromOptions += ":" + port;
  }
  this[kAuthority] = hostHeaderFromOptions;
  const optionsHeaders = options.headers;
  const headersArray = ArrayIsArray(optionsHeaders);
  if (!headersArray) {
    if (optionsHeaders) {
      const keys = ObjectKeys(optionsHeaders);
      // Retain for(;;) loop for performance reasons
      // Refs: https://github.com/nodejs/node/pull/30958
      for (let i = 0; i < keys.length; i++) {
        const key = keys[i];
        this.setHeader(key, optionsHeaders[key]);
      }
    }

    const userHostHeader = this.getHeader("host");

    if (host && !this.getHeader("host") && setHost) {
      const hostHeader = method === "CONNECT" && options.path ? String(this.path) : hostHeaderFromOptions;
      this.setHeader("Host", hostHeader);
    }

    const auth = options.auth;
    if (auth && !this.getHeader("Authorization")) {
      this.setHeader("Authorization", "Basic " + Buffer.from(auth).toString("base64"));
    }

    if (this.getHeader("expect")) {
      if (this._header) {
        throw $ERR_HTTP_HEADERS_SENT("render");
      }

      rewriteForProxiedHttp(this, optsWithoutSignal, proxyAuthority, userHostHeader);
      this._storeHeader(requestLine(this), this[kOutHeaders]);
    } else {
      rewriteForProxiedHttp(this, optsWithoutSignal, proxyAuthority, userHostHeader);
    }
  } else {
    rewriteForProxiedHttp(this, optsWithoutSignal, proxyAuthority, undefined, optionsHeaders);
    this._storeHeader(requestLine(this), optionsHeaders);
  }

  this[kUniqueHeaders] = parseUniqueHeadersOption(options.uniqueHeaders);

  // initiate connection
  if (thisAgent) {
    thisAgent.addRequest(this, optsWithoutSignal);
  } else {
    // No agent, default to Connection:close.
    this._last = true;
    this.shouldKeepAlive = false;
    let opts = optsWithoutSignal;
    let socketPath;
    if (opts.path || (socketPath = opts.socketPath)) {
      opts = { ...optsWithoutSignal };
      socketPath ??= opts.socketPath;
      if (socketPath) {
        opts.path = socketPath;
      } else {
        opts.path &&= undefined;
      }
    }
    if (typeof opts.createConnection === "function") {
      const oncreate = once(onCreateConnection.bind(this));

      try {
        const newSocket = opts.createConnection(opts, oncreate);
        if (newSocket) {
          oncreate(null, newSocket);
        }
      } catch (err) {
        oncreate(err);
      }
    } else {
      $debug("CLIENT use net.createConnection", opts);
      this.onSocket(require("node:net").createConnection(opts) as $Node.HttpClientSocket);
    }
  }
  if (onClientRequestCreatedChannel.hasSubscribers) {
    onClientRequestCreatedChannel.publish({
      request: this,
    });
  }

  traceEvents ??= require("internal/trace_event_recorder");
  if (traceEvents.isCategoryGroupEnabled(kHttpTraceCat)) {
    traceEvents.emitEvent("b", kHttpTraceCat, "http.client.request");
    this[kTraceRequestActive] = true;
  }
}
$toClass(ClientRequest, "ClientRequest", OutgoingMessage);

ObjectDefineProperty(ClientRequest.prototype, "path", {
  __proto__: null,
  get(this: $Node.ClientRequest) {
    return this[kPath];
  },
  set(this: $Node.ClientRequest, value: string) {
    const path = String(value);
    if (INVALID_PATH_REGEX.test(path)) {
      throw $ERR_UNESCAPED_CHARACTERS("Request path");
    }
    this[kPath] = path;
  },
  configurable: true,
  enumerable: true,
});

ClientRequest.prototype._finish = function _finish(this: $Node.ClientRequest) {
  (OutgoingMessage.prototype as $Node.OutgoingMessage)._finish.$call(this);
  if (hasObserver("http")) {
    startPerf(this, kClientRequestStatistics, {
      type: "http",
      name: "HttpClient",
      detail: {
        req: {
          method: this.method,
          url: this[kProxyRewrittenToAbsolute] ? this.path : `${this.protocol}//${this[kAuthority]}${this.path}`,
          headers: typeof this.getHeaders === "function" ? this.getHeaders() : {},
        },
      },
    });
  }
  if (onClientRequestStartChannel.hasSubscribers) {
    onClientRequestStartChannel.publish({
      request: this,
    });
  }
};

// The method and the path can have changed since the constructor checked them.
function requestLine(req: $Node.ClientRequest): string {
  const method = "" + req.method;
  if (!checkIsHttpToken(method)) throw $ERR_INVALID_HTTP_TOKEN("Method", method);
  const path = "" + req.path;
  if (RegExpPrototypeExec.$call(INVALID_PATH_REGEX, path) !== null) throw $ERR_UNESCAPED_CHARACTERS("Request path");
  return method + " " + path + " HTTP/1.1\r\n";
}

ClientRequest.prototype._implicitHeader = function _implicitHeader(this: $Node.ClientRequest) {
  if (this._header) {
    throw $ERR_HTTP_HEADERS_SENT("render");
  }
  this._storeHeader(requestLine(this), this[kOutHeaders]);
};

ClientRequest.prototype.abort = function abort(this: $Node.ClientRequest) {
  if (this.aborted) {
    return;
  }
  this.aborted = true;
  process.nextTick(emitAbortNT, this);
  this.destroy();
};

ClientRequest.prototype.destroy = function destroy(this: $Node.ClientRequest, err?: Error | null) {
  if (this.destroyed) {
    return this;
  }
  this.destroyed = true;

  // Close the http.client.request trace span if no response ever arrived
  // (req.destroy()/abort before headers); deduped by the per-request flag.
  traceClientResponseEnd(this);

  // If we're aborting, we don't care about any more response data.
  const res = this.res;
  if (res) {
    res._dump();
  }

  if (this.writableFinished && this.res?.complete) {
    return this;
  }

  this[kError] = err;
  this.socket?.destroy(err);

  return this;
};

function emitAbortNT(req: $Node.ClientRequest) {
  req.emit("abort");
}

function ondrain(this: $Node.HttpClientSocket) {
  return runInFrame(this._httpMessage?.[kClientAsyncContext], ondrainInner, this);
}

function ondrainInner(this: $Node.HttpClientSocket) {
  const msg = this._httpMessage;
  if (msg && !msg.finished && msg[kNeedDrain]) {
    msg[kNeedDrain] = false;
    msg.emit("drain");
  }
}

function socketCloseListener(this: $Node.HttpClientSocket) {
  return runInFrame(this._httpMessage?.[kClientAsyncContext], socketCloseListenerInner, this);
}

function socketCloseListenerInner(this: $Node.HttpClientSocket) {
  const socket = this;
  const req = socket._httpMessage!;
  $debug("HTTP socket close");

  // NOTE: It's important to get parser here, because it could be freed by
  // the `socketOnData`.
  const parser = socket.parser;
  const res = req.res;

  req.destroyed = true;
  // Socket-level close without a response (connection reset, abort):
  // close the trace span so it doesn't stay open forever.
  traceClientResponseEnd(req);
  if (res) {
    // Socket closed before we emitted 'end' below.
    if (!res.complete) {
      res.destroy(new ConnResetException("aborted", req[kError] ? { cause: req[kError] } : undefined));
    }
    closeRequest(req);
    if (!res.aborted && res.readable) {
      res.push(null);
    }
  } else {
    if (!req.socket!._hadError) {
      // This socket error fired before we started to
      // receive a response. The error needs to
      // fire on the request.
      req.socket!._hadError = true;
      emitErrorEvent(req, new ConnResetException("socket hang up"));
    }
    closeRequest(req);
  }

  // Too bad.  That output wasn't getting written.
  // This is pretty terrible that it doesn't raise an error.
  // Fixed better in v0.10
  const outputData = req.outputData;
  if (outputData) outputData.length = 0;

  if (parser) {
    parser.finish();
    freeParser(parser, req, socket);
  }
}

function socketErrorListener(this: $Node.HttpClientSocket, err: Error) {
  return runInFrame(this._httpMessage?.[kClientAsyncContext], socketErrorListenerInner, this, err);
}

function socketErrorListenerInner(this: $Node.HttpClientSocket, err: Error) {
  const socket = this;
  const req = socket._httpMessage;
  $debug("SOCKET ERROR:", err);

  if (req) {
    // For Safety. Some additional errors might fire later on
    // and we need to make sure we don't double-fire the error event.
    socket._hadError = true;
    emitErrorEvent(req, err);
    req[kError] ||= err;
  }

  const parser = socket.parser;
  if (parser) {
    parser.finish();
    freeParser(parser, req, socket);
  }

  // Ensure that no further data will come out of the socket
  socket.removeListener("data", socketOnData);
  socket.removeListener("end", socketOnEnd);
  socket.destroy();
}

function socketOnEnd(this: $Node.HttpClientSocket) {
  return runInFrame(this._httpMessage?.[kClientAsyncContext], socketOnEndInner, this);
}

function socketOnEndInner(this: $Node.HttpClientSocket) {
  const socket = this;
  const req = this._httpMessage!;
  const parser = this.parser;

  if (!req.res && !req.socket!._hadError) {
    // If we don't have a response then we know that the socket
    // ended prematurely and we need to emit an error on the request.
    req.socket!._hadError = true;
    emitErrorEvent(req, new ConnResetException("socket hang up"));
  }
  if (parser) {
    parser.finish();
    freeParser(parser, req, socket);
  }
  socket.destroy();
}

function socketOnData(this: $Node.HttpClientSocket, d: Buffer) {
  return runInFrame(this._httpMessage?.[kClientAsyncContext], socketOnDataInner, this, d);
}

function socketOnDataInner(this: $Node.HttpClientSocket, d: Buffer) {
  const socket = this;

  // HTTPParser.execute() is not reentrant. User code can synchronously push
  // more response data from inside an event emitted by execute() (e.g. an
  // 'information' handler writing to a custom createConnection duplex), which
  // re-enters this 'data' listener while the previous execute() is still on
  // the stack. Queue those chunks and process them once the outer call
  // finishes.
  const pending = socket[kPendingParserData];
  if (pending !== undefined) {
    pending.push(d);
    return;
  }

  const queue = (socket[kPendingParserData] = [d]);
  try {
    while (queue.length !== 0) {
      const parser = socket.parser;
      // The previous chunk may have freed the parser (response complete,
      // upgrade, parse error); any data queued after that point would have
      // been emitted with no 'data' listener attached in node, so drop it.
      if (!parser) break;
      processClientData(socket, queue.shift()!, parser);
    }
  } finally {
    socket[kPendingParserData] = undefined;
  }
}

function processClientData(socket: $Node.HttpClientSocket, d: Buffer, parser: $Node.HTTPParser) {
  const req = socket._httpMessage!;

  $assert(parser && parser.socket === socket);

  const ret = parser.execute(d);
  if (ret instanceof Error) {
    prepareError(ret, parser, d);
    $debug("parse error", ret);
    freeParser(parser, req, socket);
    socket.removeListener("data", socketOnData);
    socket.removeListener("end", socketOnEnd);
    socket.destroy();
    req.socket!._hadError = true;
    emitErrorEvent(req, ret);
  } else {
    const res = parser.incoming;
    if (res?.upgrade) {
      // Upgrade (if status code 101) or CONNECT
      const bytesParsed = ret;
      req.res = res;

      socket.removeListener("data", socketOnData);
      socket.removeListener("end", socketOnEnd);
      socket.removeListener("drain", ondrain);

      const timeoutCb = req.timeoutCb;
      if (timeoutCb) socket.removeListener("timeout", timeoutCb);
      socket.removeListener("timeout", responseOnTimeout);

      parser.finish();
      freeParser(parser, req, socket);

      const bodyHead = d.slice(bytesParsed, d.length);

      const eventName = req.method === "CONNECT" ? "connect" : "upgrade";
      if (req.listenerCount(eventName) > 0) {
        req.upgradeOrConnect = true;

        // detach the socket
        socket.emit("agentRemove");
        socket.removeListener("close", socketCloseListener);
        socket.removeListener("error", socketErrorListener);

        socket._httpMessage = null;
        socket.readableFlowing = null;

        // Clear before the emit: a throwing upgrade/connect handler would skip
        // closeRequest() and leave the retained request pinning the store.
        req[kClientAsyncContext] = undefined;
        req.emit(eventName, res, socket, bodyHead);
        req.destroyed = true;
        closeRequest(req);
      } else {
        // Requested Upgrade or used CONNECT method, but have no handler.
        socket.destroy();
      }
    } else if (
      res?.complete &&
      // When the status code is informational (100, 102-199),
      // the server will send a final response after this client
      // sends a request body, so we must not free the parser.
      // 101 (Switching Protocols) and all other status codes
      // should be processed normally.
      !statusIsInformational(res.statusCode!)
    ) {
      socket.removeListener("data", socketOnData);
      socket.removeListener("end", socketOnEnd);
      socket.removeListener("drain", ondrain);
      freeParser(parser, req, socket);
    }
  }
}

function statusIsInformational(status: number) {
  // 100 (Continue)    RFC7231 Section 6.2.1
  // 102 (Processing)  RFC2518
  // 103 (Early Hints) RFC8297
  // 104-199 (Unassigned)
  return status < 200 && status >= 100 && status !== 101;
}

// client
function parserOnIncomingClient(this: $Node.HTTPParser, res: $Node.IncomingMessage, shouldKeepAlive: boolean) {
  const socket = this.socket as $Node.HttpClientSocket;
  const req = socket._httpMessage!;

  $debug("AGENT incoming response!");

  const existingRes = req.res;
  if (existingRes) {
    // We already have a response object, this means the server
    // sent a double response.
    socket.destroy();
    const parser = socket.parser;
    if (parser) {
      // https://github.com/nodejs/node/issues/60025
      // Now, parser.incoming is pointed to the new IncomingMessage,
      // we need to rewrite it to the first one and skip all the pending IncomingMessage
      parser.incoming = existingRes;
      parser.incoming[kSkipPendingData] = true;
    }
    return 0;
  }
  req.res = res;

  // Skip body and treat as Upgrade.
  if (res.upgrade) return 2;

  // Responses to CONNECT request is handled as Upgrade.
  const method = req.method;
  if (method === "CONNECT") {
    res.upgrade = true;
    return 2; // Skip body and treat as Upgrade.
  }

  const statusCode = res.statusCode!;
  if (statusIsInformational(statusCode)) {
    // Restart the parser, as this is a 1xx informational message.
    req.res = null; // Clear res so that we don't hit double-responses.
    // Maintain compatibility by sending 100-specific events
    if (statusCode === 100) {
      req.emit("continue");
    }
    // Send information events to all 1xx responses except 101 Upgrade.
    req.emit("information", {
      statusCode,
      statusMessage: res.statusMessage,
      httpVersion: res.httpVersion,
      httpVersionMajor: res.httpVersionMajor,
      httpVersionMinor: res.httpVersionMinor,
      headers: res.headers,
      rawHeaders: res.rawHeaders,
    });

    return 1; // Skip body but don't treat as Upgrade.
  }

  if (req.shouldKeepAlive && !shouldKeepAlive && !req.upgradeOrConnect) {
    // Server MUST respond with Connection:keep-alive for us to enable it.
    // If we've been upgraded (via WebSockets) we also shouldn't try to
    // keep the connection open.
    req.shouldKeepAlive = false;
  }

  if (req[kClientRequestStatistics] && hasObserver("http")) {
    stopPerf(req, kClientRequestStatistics, {
      detail: {
        res: {
          statusCode: res.statusCode,
          statusMessage: res.statusMessage,
          headers: res.headers,
        },
      },
    });
  }

  if (onClientResponseFinishChannel.hasSubscribers) {
    onClientResponseFinishChannel.publish({
      request: req,
      response: res,
    });
  }
  // The response arrived: close the 'http.client.request' span (Node ends it
  // here, in parserOnIncomingClient, before handing the response to the user).
  traceClientResponseEnd(req);
  req.res = res;
  res.req = req;

  // Bind the response to the domain that was active when the request was
  // created, so unhandled 'error' events on the response are routed to
  // domain.on('error') like in node.
  const reqDomain = req.domain;
  if (reqDomain != null && typeof reqDomain.add === "function" && res.domain == null) {
    res.domain = reqDomain;
    reqDomain.add(res);
  }

  // Add our listener first, so that we guarantee socket cleanup
  res.on("end", responseOnEnd);
  req.on("finish", requestOnFinish);
  socket.on("timeout", responseOnTimeout);

  // If the user did not listen for the 'response' event, then they
  // can't possibly read the data, so we ._dump() it into the void
  // so that the socket doesn't hang there in a paused state.
  if (req.aborted || !req.emit("response", res)) res._dump();

  if (method === "HEAD") return 1; // Skip body but don't treat as Upgrade.

  if (res.statusCode === 304) {
    res.complete = true;
    return 1; // Skip body as there won't be any
  }

  return 0; // No special treatment.
}

// client
function responseKeepAlive(req: $Node.ClientRequest) {
  const socket = req.socket!;
  // Its listeners still have to report the error and close the request.
  if (socket.errored) return;

  $debug("AGENT socket keep-alive");
  if (req.timeoutCb) {
    socket.setTimeout(0, req.timeoutCb);
    req.timeoutCb = null;
  }
  socket.removeListener("close", socketCloseListener);
  socket.removeListener("error", socketErrorListener);
  socket.removeListener("data", socketOnData);
  socket.removeListener("end", socketOnEnd);

  // TODO(ronag): Between here and emitFreeNT the socket
  // has no 'error' handler.

  // Mark this socket as available, AFTER user-added end
  // handlers have a chance to run.
  process.nextTick(emitFreeNT, req);

  req.destroyed = true;
  const reqRes = req.res;
  if (reqRes) {
    // Detach socket from IncomingMessage to avoid destroying the freed
    // socket in IncomingMessage.destroy().
    reqRes.socket = null;
  }
}

function responseOnEnd(this: $Node.IncomingMessage) {
  const req = this.req!;
  const socket = req.socket;

  detachAbortSignal(this);

  if (socket) {
    if (req.timeoutCb) socket.removeListener("timeout", emitRequestTimeout);
    socket.removeListener("timeout", responseOnTimeout);
  }

  req._ended = true;

  if (!req.shouldKeepAlive) {
    if (socket!.writable) {
      $debug("AGENT socket.destroySoon()");
      if (typeof socket!.destroySoon === "function") socket!.destroySoon();
      else socket!.end();
    }
    $assert(!socket!.writable);
  } else if (req.writableFinished && !this.aborted) {
    $assert(req.finished);
    // We can assume `req.finished` means all data has been written since:
    // - `'responseOnEnd'` means we have been assigned a socket.
    // - when we have a socket we write directly to it without buffering.
    // - `req.finished` means `end()` has been called and no further data.
    //   can be written
    // In addition, `req.writableFinished` means all data written has been
    // accepted by the kernel. (i.e. the `req.socket` is drained).Without
    // this constraint, we may assign a non drained socket to a request.
    responseKeepAlive(req);
  }
}

function responseOnTimeout(this: $Node.HttpClientSocket) {
  return runInFrame(this._httpMessage?.[kClientAsyncContext], responseOnTimeoutInner, this);
}

function responseOnTimeoutInner(this: $Node.HttpClientSocket) {
  const req = this._httpMessage;
  if (!req) return;
  const res = req.res;
  if (!res) return;
  res.emit("timeout");
}

// This function is necessary in the case where we receive the entire response
// from the server before we finish sending out the request.
function requestOnFinish(this: $Node.ClientRequest) {
  const req = this;

  // If the response ends before this request finishes writing, `responseOnEnd()`
  // already released the socket. When `finish` fires later, that socket may
  // belong to a different request, so only call `responseKeepAlive()` when the
  // original request is still alive (`!req.destroyed`).
  if (req.shouldKeepAlive && req._ended && !req.destroyed) responseKeepAlive(req);
}

function emitFreeNT(req: $Node.ClientRequest) {
  closeRequest(req);
  const socket = req.socket;
  if (socket) {
    socket.emit("free");
  }
}

function tickOnSocket(req: $Node.ClientRequest, socket: $Node.HttpClientSocket) {
  const parser: $Node.HTTPParser = parsers.alloc();
  req.socket = socket;
  req[kClientAsyncContext] = $getInternalField($asyncContext, 0);
  const lenientFlags = calculateLenientFlags(req.httpValidation, req.insecureHTTPParser);
  parser.initialize(
    HTTPParser.RESPONSE,
    new HTTPClientAsyncResource("HTTPINCOMINGMESSAGE", req),
    req.maxHeaderSize || 0,
    lenientFlags,
  );
  parser.socket = socket;
  parser.outgoing = req;
  req.parser = parser;

  socket.parser = parser;
  socket._httpMessage = req;

  // Propagate headers limit from request object to parser
  const maxHeadersCount = req.maxHeadersCount;
  if (typeof maxHeadersCount === "number") {
    parser.maxHeaderPairs = maxHeadersCount << 1;
  }

  parser.joinDuplicateHeaders = req.joinDuplicateHeaders;

  parser.onIncoming = parserOnIncomingClient;
  socket.on("data", socketOnData);
  socket.on("end", socketOnEnd);
  socket.on("close", socketCloseListener);
  socket.on("drain", ondrain);

  if (req.timeout !== undefined || req.agent?.options?.timeout) {
    listenSocketTimeout(req);
  }
  req.emit("socket", socket);
}

function emitRequestTimeout(this: $Node.HttpClientSocket) {
  return runInFrame(this._httpMessage?.[kClientAsyncContext], emitRequestTimeoutInner, this);
}

function emitRequestTimeoutInner(this: $Node.HttpClientSocket) {
  const req = this._httpMessage;
  if (req) {
    req.emit("timeout");
  }
}

function onSocketListenTimeout(socket: $Node.HttpClientSocket) {
  socket.once("timeout", emitRequestTimeout);
}

function listenSocketTimeout(req: $Node.ClientRequest) {
  if (req.timeoutCb) {
    return;
  }
  // Set timeoutCb so it will get cleaned up on request end.
  req.timeoutCb = emitRequestTimeout;
  // Delegate socket timeout event.
  const reqSocket = req.socket;
  if (reqSocket) {
    reqSocket.once("timeout", emitRequestTimeout);
  } else {
    req.on("socket", onSocketListenTimeout);
  }
}

ClientRequest.prototype.onSocket = function onSocket(
  this: $Node.ClientRequest,
  socket: $Node.HttpClientSocket | null | undefined,
  err?: Error | null,
) {
  // Attach the error listener synchronously so that any errors emitted on
  // the socket before onSocketNT runs (e.g. from a blocklist check or other
  // next-tick error) are forwarded to the request and can be caught by the
  // user's error handler. socketErrorListener requires socket._httpMessage
  // to be set so we set it here too.
  if (socket && !err) {
    socket._httpMessage = this;
    // Capture the frame here, not just in tickOnSocket: onSocket runs in the
    // request's context, and an error in the window before onSocketNT would
    // otherwise run socketErrorListener with no frame and clear the context.
    this[kClientAsyncContext] = $getInternalField($asyncContext, 0);
    socket.on("error", socketErrorListener);
  }
  process.nextTick(onSocketNT, this, socket, err);
};

function destroyRequestOnSocketNT(
  req: $Node.ClientRequest,
  socket: $Node.HttpClientSocket | null | undefined,
  err: Error | null | undefined,
) {
  if (!req.aborted && !err) {
    err = new ConnResetException("socket hang up");
  }
  // ERR_PROXY_TUNNEL is handled by the proxying logic.
  // Skip if the error was already emitted by the early socketErrorListener.
  if (err && err.code !== "ERR_PROXY_TUNNEL" && !socket?._hadError) {
    emitErrorEvent(req, err);
  }
  // The request is dead with no parser: close the trace span on the paths
  // that skip emitErrorEvent above (proxy tunnel; error already emitted).
  traceClientResponseEnd(req);
  closeRequest(req);
}

function onSocketNT(
  req: $Node.ClientRequest,
  socket: $Node.HttpClientSocket | null | undefined,
  err: Error | null | undefined,
) {
  if (req.destroyed || err) {
    req.destroyed = true;

    if (socket) {
      if (!err && req.agent && !socket.destroyed) {
        socket.emit("free");
        socket.removeListener("error", socketErrorListener);
      } else {
        finished(socket.destroy(err || req[kError]), onSocketFinishedDestroy.bind(undefined, req, socket, err));
        return;
      }
    }

    destroyRequestOnSocketNT(req, socket, err || req[kError]);
  } else {
    tickOnSocket(req, socket!);
    req._flush();
  }
}

function onSocketFinishedDestroy(
  req: $Node.ClientRequest,
  socket: $Node.HttpClientSocket,
  err: Error | null | undefined,
  er?: Error | null,
) {
  if (er?.code === "ERR_STREAM_PREMATURE_CLOSE") {
    er = null;
  }
  destroyRequestOnSocketNT(req, socket, er || err);
}

function callSocketMethod(this: $Node.ClientRequest, method: string | null | undefined, arguments_: unknown[]) {
  if (method) this.socket![method].$apply(this.socket, arguments_);
}

function deferToConnectOnSocket(this: $Node.ClientRequest, method: string | null | undefined, arguments_: unknown[]) {
  if (this.socket!.writable) {
    callSocketMethod.$call(this, method, arguments_);
  } else {
    this.socket!.once("connect", callSocketMethod.bind(this, method, arguments_));
  }
}

ClientRequest.prototype._deferToConnect = _deferToConnect;
function _deferToConnect(this: $Node.ClientRequest, method: string | null | undefined, arguments_: unknown[]) {
  // This function is for calls that need to happen once the socket is
  // assigned to this request and writable. It's an important promisy
  // thing for all the socket calls that happen either now
  // (when a socket is assigned) or in the future (when a socket gets
  // assigned out of the pool and is eventually writable).

  if (!this.socket) {
    this.once("socket", deferToConnectOnSocket.bind(this, method, arguments_));
  } else {
    deferToConnectOnSocket.$call(this, method, arguments_);
  }
}

ClientRequest.prototype.setTimeout = function setTimeout(
  this: $Node.ClientRequest,
  msecs: number,
  callback?: () => void,
) {
  if (this._ended) {
    return this;
  }

  listenSocketTimeout(this);
  msecs = getTimerDuration(msecs, "msecs");
  if (callback) this.once("timeout", callback);

  const socket = this.socket;
  if (socket) {
    setSocketTimeout(socket, msecs);
  } else {
    this.once("socket", onSocketSetTimeout.bind(undefined, msecs));
  }

  return this;
};

function onSocketSetTimeout(msecs: number, sock: $Node.HttpClientSocket) {
  setSocketTimeout(sock, msecs);
}

function setSocketTimeout(sock: $Node.HttpClientSocket, msecs: number) {
  if (sock.connecting) {
    sock.once("connect", function () {
      sock.setTimeout(msecs);
    });
  } else {
    sock.setTimeout(msecs);
  }
}

ClientRequest.prototype.setNoDelay = function setNoDelay(this: $Node.ClientRequest, noDelay?: boolean) {
  this._deferToConnect("setNoDelay", [noDelay]);
};

ClientRequest.prototype.setSocketKeepAlive = function setSocketKeepAlive(
  this: $Node.ClientRequest,
  enable?: boolean,
  initialDelay?: number,
) {
  this._deferToConnect("setKeepAlive", [enable, initialDelay]);
};

ClientRequest.prototype.clearTimeout = function clearTimeout(this: $Node.ClientRequest, cb?: () => void) {
  this.setTimeout(0, cb);
};

export default {
  ClientRequest,
};

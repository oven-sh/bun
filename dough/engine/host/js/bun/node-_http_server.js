// From Bun's src/js/node/_http_server by tools/port-node.ts
"use strict";
const { $ERR_HTTP_BODY_NOT_ALLOWED, $ERR_HTTP_HEADERS_SENT, $ERR_HTTP_INVALID_STATUS_CODE, $ERR_HTTP_REQUEST_TIMEOUT, $ERR_HTTP_SOCKET_ASSIGNED, $ERR_HTTP_SOCKET_ENCODING, $ERR_HTTP_TRAILER_INVALID, $ERR_INVALID_ARG_VALUE, $ERR_INVALID_CHAR, $ERR_INVALID_HANDLE_TYPE, $ERR_INVALID_STATE, $ERR_OUT_OF_RANGE, $ERR_SERVER_ALREADY_LISTEN, $ERR_SERVER_NOT_RUNNING, $ERR_STREAM_DESTROYED, $HPE_CHUNK_EXTENSIONS_OVERFLOW, $HPE_CLOSED_CONNECTION, $HPE_HEADER_OVERFLOW, $HPE_INTERNAL, $HPE_INVALID_CHUNK_SIZE, $HPE_INVALID_CONSTANT, $HPE_INVALID_CONTENT_LENGTH, $HPE_INVALID_EOF_STATE, $HPE_INVALID_HEADER_TOKEN, $HPE_INVALID_METHOD, $HPE_INVALID_TRANSFER_ENCODING, $HPE_INVALID_URL, $HPE_INVALID_VERSION, $HPE_LF_EXPECTED, $HPE_PAUSED_H2_UPGRADE, $HPE_STRICT, $HPE_UNEXPECTED_CONTENT_LENGTH, $getAsyncContext, $isArray, $isCallable, $isObject, $natives, $newArrayWithSize, $newPromise, $putByValDirect, $resolvePromiseWithFirstResolvingFunctionCallCheck, $setAsyncContext, $thenOf, $toClass } = require("internal/net-natives");
var EventEmitter = require("events"), { Stream, Duplex } = require("stream"), { isIP } = require("internal/bun/net/isIP"), {
  _checkInvalidHeaderChar: checkInvalidHeaderChar,
  chunkExpression,
  continueExpression,
  validateHeaderName,
  validateHeaderValue,
  HTTPParser,
  calculateLenientFlags,
  parsers,
  freeParser,
  prepareError,
  kIncomingMessage
} = require("_http_common"), { ConnectionsList } = process.binding("http_parser"), AsyncContextFrame = require("internal/bun/async_context_frame"), {
  validateObject,
  validateLinkHeaderValue,
  validateBoolean,
  validateInteger,
  validateNumber,
  validateFunction,
  validateOneOf,
  validatePort
} = require("internal/bun/validators"), {
  ConnResetException,
  ErrnoException,
  ExceptionWithHostPort,
  hasObserver,
  startPerf,
  stopPerf,
  kClusterOwner,
  kInternalSendOptions,
  isStoppedModuleGraphRunning,
  builtinChannel
} = require("internal/bun/shared"), kServerResponseStatistics = Symbol("ServerResponseStatistics"), clustering = require("internal/bun/cluster/isPrimary"), isPrimary = !0;
binding.whenAskedFor(() => void ({ isPrimary } = clustering));
var { addServerAbortSignalOption } = require("internal/bun/net/server_abort_signal"), {
  kSharesWrites,
  kForeignListener,
  kHandleClosed,
  kRealListen,
  kSNIContexts,
  readInProgress
} = require("internal/bun/net/symbols"), { getDefaultHighWaterMark } = require("internal/bun/streams/state"), {
  kInternalSocketData,
  serverSymbol,
  kHandle,
  kLeaveHttp,
  httpServerParts,
  kUpgradeStream,
  tlsSymbol,
  kPendingCallbacks,
  kCloseCallback,
  NodeHTTPResponseFlags,
  callCloseCallback,
  emitCloseNT,
  NodeHTTPResponseAbortEvent,
  STATUS_CODES,
  isTlsSymbol,
  drainMicrotasks,
  getMaxHTTPHeaderSize,
  fakeSocketSymbol,
  kOutHeaders,
  kNeedDrain,
  kFailHeldWrites,
  kFinishesWithoutLastWrite,
  onDataIncomingMessage,
  RE_CONN_CLOSE
} = require("internal/bun/http"), kTimeout = Symbol.for("::buntimeout::"), { FakeSocket } = require("internal/bun/http/FakeSocket"), NumberIsNaN = Number.isNaN, { IncomingMessage, kReqShouldKeepAlive, readStart } = require("_http_incoming"), {
  OutgoingMessage,
  kErrored,
  kHighWaterMark,
  kSocket,
  kRejectNonStandardBodyWrites,
  kUniqueHeaders,
  parseUniqueHeadersOption
} = require("_http_outgoing"), OutgoingMessagePrototype = OutgoingMessage.prototype, outgoingSocketSetter = Object.getOwnPropertyDescriptor(OutgoingMessagePrototype, "socket").set, kConnections = Symbol("http.server.connections"), buntls = Symbol.for("::buntls::"), kConnectionsCheckingInterval = Symbol("http.server.connectionsCheckingInterval"), kTrackedConnections = Symbol("http.server.trackedConnections"), kPendingDrainClose = Symbol("http.server.pendingDrainClose"), kPendingCloseGenerations = Symbol("http.server.pendingCloseGenerations"), kListenerGeneration = Symbol("http.server.listenerGeneration"), kClusterHandle = Symbol("http.server.clusterHandle"), kClusterListeningId = Symbol("http.server.clusterListeningId"), kClusterPendingBind = Symbol("http.server.clusterPendingBind"), nativeServerOwners, kHandedOff = Symbol("http.server.socketHandedOff");
function closeHandle(handle) {
  if (!handle.closed)
    handle.close();
}
var kHttpAllowHalfOpen = Symbol("http.server.httpAllowHalfOpen"), kMaxHeadersCount = Symbol("http.server.maxHeadersCount"), kHttpTraceCat = "node,node.http", traceEvents;
function observeRequest(req, res) {
  if (hasObserver("http"))
    startPerf(res, kServerResponseStatistics, {
      type: "http",
      name: "HttpRequest",
      detail: { req: { method: req.method, url: req.url, headers: req.headers } }
    }), res.once("finish", stopServerResponsePerf);
  if (traceEvents ??= require("internal/bun/trace_events"), !traceEvents.isCategoryGroupEnabled(kHttpTraceCat))
    return;
  traceEvents.emitEvent("b", kHttpTraceCat, "http.server.request"), res.once("finish", traceServerRequestEnd);
}
function traceServerRequestEnd() {
  traceEvents.emitEvent("e", kHttpTraceCat, "http.server.request");
}
var addServerName = $natives.addServerName, setServerAppFlags = $natives.setServerAppFlags, setServerCustomOptions = $natives.setServerCustomOptions, setServerMaxHeadersCount = $natives.setServerMaxHeadersCount, setBunServerSocketHandlers = $natives.setBunServerSocketHandlers, httpConnectionOf = $natives.httpConnectionOf, kServerResponse = Symbol("ServerResponse"), kOptimizeEmptyRequests = Symbol("kOptimizeEmptyRequests"), kEmptyBuffer = Buffer.alloc(0), ObjectKeys = Object.keys, ArrayBufferIsView = ArrayBuffer.isView, { min: MathMin, floor: MathFloor } = Math, timerClockMs = $natives.timerClockMs, cluster;
function emitCloseServer(self) {
  if (!self[kPendingDrainClose])
    return;
  let pendingGenerations = self[kPendingCloseGenerations], drainedAtClose = !0;
  for (let generation of pendingGenerations) {
    if (!generation.nativeClosed)
      return;
    drainedAtClose &&= generation.drainedAtClose;
  }
  let relistened = !!self[serverSymbol];
  if (relistened ? !drainedAtClose : self._connections > 0)
    return;
  if (self[kPendingDrainClose] = !1, pendingGenerations.clear(), !relistened)
    self[kListenerGeneration] = void 0;
  self.emit("close");
}
function emitCloseNotRunning(self) {
  self.emit("close");
}
function markListenerGenerationClosed(self, generation) {
  generation.nativeClosed = !0, emitCloseServerInImmediate(self);
}
function emitCloseNTServer(generation) {
  process.nextTick(markListenerGenerationClosed, this, generation);
}
function queueCloseNTServer(self, stopped, generation) {
  let frame = generation.frame;
  generation.frame = void 0;
  let current = $getAsyncContext();
  if (frame !== current)
    $setAsyncContext(frame);
  try {
    if (frame === void 0 || !isStoppedModuleGraphRunning())
      $thenOf(stopped, emitCloseNTServer.bind(self, generation));
  } finally {
    if (frame !== current)
      $setAsyncContext(current);
  }
}
function setCloseCallback(self, callback) {
  if (callback === self[kCloseCallback])
    return;
  if (self[kCloseCallback])
    throw Error("Close callback already set");
  self[kCloseCallback] = callback;
}
function assignSocketInternal(self, socket) {
  if (socket._httpMessage)
    throw $ERR_HTTP_SOCKET_ASSIGNED();
  socket._httpMessage = self, setCloseCallback(socket, onServerResponseClose), self.socket = socket, self.emit("socket", socket);
}
function onServerResponseClose() {
  let httpMessage = this._httpMessage;
  if (httpMessage && httpMessage !== this[kFinishedAtClose])
    emitCloseNT(httpMessage);
}
function strictContentLength(response, hadHeader, fromEnd) {
  if (!response.strictContentLength)
    return;
  if (!fromEnd && !hadHeader)
    return;
  let contentLength = response._contentLength ?? response.getHeader("content-length");
  if (contentLength != null && response._hasBody && !response.chunkedEncoding && !response.hasHeader("transfer-encoding")) {
    if (typeof contentLength !== "number") {
      if (contentLength = +contentLength, NumberIsNaN(contentLength))
        return;
    }
    return contentLength;
  }
}
var kParserOnTimeout = HTTPParser.kOnTimeout | 0;
function serverParserShimFree() {}
function serverParserShimClose() {}
function serverParserShimOnTimeout() {}
function createServerParserShim(socket) {
  return {
    incoming: null,
    outgoing: null,
    socket,
    _consumed: !0,
    free: serverParserShimFree,
    close: serverParserShimClose,
    resume: serverParserShimClose,
    [kParserOnTimeout]: serverParserShimOnTimeout
  };
}
function releaseServerParserShim(socket, req) {
  let parser = socket.parser;
  if (parser == null || parser instanceof HTTPParser)
    return;
  if (socket.parser = null, parser.incoming = null, parser.socket = null, parser[kParserOnTimeout] = null, parser.free(), req != null && req.parser != null)
    req.parser = null;
}
function socketOnTimeout() {
  if (this[kKeepAliveTimeoutSet])
    this[kTimeout] = null;
  let req = this.parser?.incoming, reqTimeout = req && !req.complete && req.emit("timeout", this), res = this._httpMessage, resTimeout = res && res.emit("timeout", this), serverTimeout = this.server.emit("timeout", this);
  if (!reqTimeout && !resTimeout && !serverTimeout)
    this.destroy();
}
function emitListeningNextTick(self, hostname, port) {
  if (!self[serverSymbol] || isStoppedModuleGraphRunning())
    return;
  self.emit("listening", null, hostname, port);
}
var onRequestStartChannel = builtinChannel("http.server.request.start"), onResponseCreatedChannel = builtinChannel("http.server.response.created"), onResponseFinishChannel = builtinChannel("http.server.response.finish"), listenStartChannel = builtinChannel("tracing:net.server.listen:asyncStart"), listenEndChannel = builtinChannel("tracing:net.server.listen:asyncEnd"), listenErrorChannel = builtinChannel("tracing:net.server.listen:error");
function announceListening(server, isWildcard) {
  let { hostname, port } = server[serverSymbol];
  if (listenEndChannel.hasSubscribers)
    listenEndChannel.publish({ server });
  process.nextTick(emitListeningNextTick, server, isWildcard ? "localhost" : hostname, port);
}
function publishListenError(server, error) {
  if (listenErrorChannel.hasSubscribers)
    listenErrorChannel.publish({ server, error });
}
function emitListenErrorNextTick(self, err) {
  self.emit("error", err);
}
function emitListenError(server, err, port, host, socketPath, fd) {
  let { listenException } = require("internal/bun/net/errors");
  if (fd !== void 0)
    err = listenException(err, null);
  else if (socketPath)
    err = listenException(err, socketPath, -1);
  else
    err = listenException(err, host || err?.address, port);
  publishListenError(server, err), process.nextTick(emitListenErrorNextTick, server, err);
}
function normalizeServerTls(tls) {
  return tls.requestCert = tls.requestCert === !0, tls.rejectUnauthorized = tls.rejectUnauthorized !== !1, tls;
}
function connectionListener(socket) {
  if (staysWithNativeParser(socket))
    return;
  let tlsServer = this[tlsSymbol];
  if (tlsServer)
    tlsServer.emit("connection", socket);
  else
    connectionListenerInternal(this, socket);
}
function secureConnectionListener(socket) {
  if (!staysWithNativeParser(socket))
    connectionListenerInternal(this, socket);
}
function staysWithNativeParser(socket) {
  if (socket[kHandle] === void 0 || socket[kHandedOff])
    return !1;
  if (!tookReadsFromParser(socket))
    return !0;
  return socket[kHandle].detachParser(!1), detachFromHttp(socket, void 0), connectionState(socket), startNextResponse(socket), !1;
}
function onTLSClientError(err, socket) {
  if (!this.emit("clientError", err, socket))
    socket.destroy(err);
  else if (err?.code === "ERR_TLS_HANDSHAKE_TIMEOUT")
    process.nextTick(destroyUnlessSecure, socket);
}
function destroyUnlessSecure(socket) {
  if (!socket._secureEstablished)
    socket.destroy();
}
var kConstructed = Symbol("kConstructed");
function hasOwnTLSIdentity(options) {
  let isOwn = Object.prototype.propertyIsEnumerable;
  return !!(isOwn.call(options, "pfx") && options.pfx || isOwn.call(options, "cert") && options.cert || isOwn.call(options, "key") && options.key || isOwn.call(options, "ca") && options.ca);
}
function Server(options, callback) {
  if (!(this instanceof Server))
    return new Server(options, callback);
  return initHttpServer.call(this, options, callback);
}
function initHttpServer(options, callback) {
  EventEmitter.call(this), this.on("listening", setupConnectionsTracking), this.on("connection", connectionListener), this._handle = null, this._unref = !1, this.timeout = 0, this.maxRequestsPerSocket = 0, defineMaxHeadersCount(this), defineHttpAllowHalfOpen(this), this[kInternalSocketData] = void 0, this[kTrackedConnections] = /* @__PURE__ */ new Set, this[kHandedOffSockets] = /* @__PURE__ */ new Set, this._connections = 0, this[kPendingDrainClose] = !1, this[kPendingCloseGenerations] = /* @__PURE__ */ new Set, this[kListenerGeneration] = void 0, this[tlsSymbol] ??= null, this.noDelay = !0;
  let isTLS = !1;
  if (typeof options === "function")
    callback = options, options = {};
  else if (options == null)
    options = {};
  else
    validateObject(options, "options"), isTLS = this[isTlsSymbol] && !this[tlsSymbol] || hasOwnTLSIdentity(options);
  storeHTTPOptions.call(this, options);
  let transportOptions = this[isTlsSymbol] ? { ...options } : options;
  if (this.allowHalfOpen = this[isTlsSymbol] ? !!transportOptions.allowHalfOpen : !0, isTLS) {
    let { ignoredByHttpsServer } = require("internal/bun/tls"), tlsServer = this[tlsSymbol] = new (require("tls")).Server({
      ...transportOptions,
      ...ignoredByHttpsServer
    });
    tlsServer.on("secureConnection", (socket) => this.emit("secureConnection", socket)), tlsServer.on("tlsClientError", (err, socket) => this.emit("tlsClientError", err, socket)), this.on("secureConnection", secureConnectionListener), this.on("tlsClientError", onTLSClientError);
  }
  this[kConstructed] = !0, this[kHighWaterMark] = transportOptions.highWaterMark, this.highWaterMark = transportOptions.highWaterMark ?? getDefaultHighWaterMark(), this[kUniqueHeaders] = parseUniqueHeadersOption(options.uniqueHeaders);
  let keepAliveInitialDelay = transportOptions.keepAliveInitialDelay;
  if (keepAliveInitialDelay !== void 0) {
    if (validateNumber(keepAliveInitialDelay, "options.keepAliveInitialDelay"), keepAliveInitialDelay < 0)
      keepAliveInitialDelay = 0;
  }
  if (this.keepAlive = Boolean(transportOptions.keepAlive), this.keepAliveInitialDelay = ~~(keepAliveInitialDelay / 1000), callback)
    this.on("request", callback);
  return this;
}
$toClass(Server, "Server", EventEmitter);
function assignTLSOption(server, name, value) {
  let tlsServer = server[tlsSymbol];
  if (tlsServer)
    tlsServer[name] = value;
  else
    Object.defineProperty(server, name, { value, writable: !0, configurable: !0, enumerable: !0 });
}
Object.defineProperties(Server.prototype, {
  _requestCert: {
    configurable: !0,
    get() {
      let tlsServer = this[tlsSymbol];
      return tlsServer ? tlsServer._requestCert : this[kListenerGeneration]?.tls?.requestCert;
    },
    set(value) {
      assignTLSOption(this, "_requestCert", value);
    }
  },
  _rejectUnauthorized: {
    configurable: !0,
    get() {
      let tlsServer = this[tlsSymbol];
      return tlsServer ? tlsServer._rejectUnauthorized : this[kListenerGeneration]?.tls?.rejectUnauthorized;
    },
    set(value) {
      assignTLSOption(this, "_rejectUnauthorized", value);
    }
  },
  _handshakeTimeout: {
    configurable: !0,
    get() {
      return this[tlsSymbol]?._handshakeTimeout ?? 120000;
    },
    set(value) {
      assignTLSOption(this, "_handshakeTimeout", value);
    }
  },
  _ALPNCallback: {
    configurable: !0,
    get() {
      return this[tlsSymbol]?._ALPNCallback;
    },
    set(value) {
      assignTLSOption(this, "_ALPNCallback", value);
    }
  },
  _SNICallback: {
    configurable: !0,
    get() {
      return this[tlsSymbol]?._SNICallback;
    },
    set(value) {
      assignTLSOption(this, "_SNICallback", value);
    }
  },
  _sharedCreds: {
    configurable: !0,
    get() {
      return this[tlsSymbol]?._sharedCreds;
    },
    set(value) {
      assignTLSOption(this, "_sharedCreds", value);
    }
  }
});
Object.defineProperty(Server.prototype, "listening", {
  __proto__: null,
  get() {
    return !!this[serverSymbol];
  },
  configurable: !0,
  enumerable: !0
});
Server.prototype[kIncomingMessage] = void 0;
Server.prototype[kServerResponse] = void 0;
Server.prototype[kConnectionsCheckingInterval] = void 0;
Server.prototype[kClusterHandle] = void 0;
Server.prototype[kClusterListeningId] = 0;
function rethrowUncaught(err) {
  throw err;
}
function setupConnectionsTracking() {
  if (this[kConnectionsCheckingInterval])
    clearInterval(this[kConnectionsCheckingInterval]);
  let delay = this.connectionsCheckingInterval ?? 30000;
  if (this[kConnectionsCheckingInterval] = setInterval(checkConnections.bind(this), delay), this[kConnectionsCheckingInterval].unref(), lostListener(this))
    releaseListener(this);
}
function checkConnections() {
  let headersTimeout = this.headersTimeout, requestTimeout = this.requestTimeout, sweep = headersTimeout !== 0 || requestTimeout !== 0, parsed = this[kConnections];
  if (sweep && parsed !== void 0) {
    let expired = parsed.expired(headersTimeout, requestTimeout);
    for (let i = 0;i < expired.length; i++) {
      let socket = expired[i].socket;
      if (socket)
        onRequestTimeout(socket);
    }
  }
  let connections = this[kTrackedConnections];
  if (!connections || connections.size === 0) {
    if (lostListener(this))
      clearInterval(this[kConnectionsCheckingInterval]);
    return;
  }
  if (!sweep)
    return;
  for (let socket of connections)
    if (socket[kHandle]?.isRequestTimedOut?.(headersTimeout, requestTimeout))
      onRequestTimeout(socket);
}
function onRequestTimeout(socket) {
  refuseRequest(socket, $ERR_HTTP_REQUEST_TIMEOUT("Request timeout"));
}
Server.prototype.ref = function() {
  let handedOff = this[kHandedOffSockets];
  if (this._unref && handedOff)
    for (let socket of handedOff)
      socket.ref();
  return this._unref = !1, this[serverSymbol]?.ref?.(), this;
};
Server.prototype.unref = function() {
  this._unref = !0, this[serverSymbol]?.unref?.();
  let handedOff = this[kHandedOffSockets];
  if (handedOff)
    for (let socket of handedOff)
      socket.unref();
  return this;
};
Server.prototype.closeAllConnections = function() {
  let parsed = this[kConnections];
  if (parsed !== void 0) {
    let connections = parsed.all();
    for (let i = 0, l = connections.length;i < l; i++)
      connections[i].socket.destroy();
  }
  let tracked = this[kTrackedConnections];
  if (tracked && tracked.size > 0)
    for (let socket of Array.from(tracked))
      destroyNow(socket);
  let handedOff = this[kHandedOffSockets];
  if (handedOff) {
    for (let socket of handedOff)
      if (socket[kHandle] === void 0 && socket._httpMessage?.[kHandle])
        socket.destroy();
  }
};
Server.prototype._emitCloseIfDrained = function() {
  let handedOff = this[kHandedOffSockets];
  if (handedOff && handedOff.size > 2 * this._connections + 16) {
    for (let socket of handedOff)
      if (socket.destroyed)
        handedOff.delete(socket);
  }
  if (this._connections === 0 && this[kPendingDrainClose])
    queueMicrotask(emitCloseServerInImmediate.bind(void 0, this));
};
function emitCloseServerInImmediate(self) {
  setImmediate(emitCloseServer, self);
}
Server.prototype.getConnections = function(callback) {
  let count = this._connections;
  if (typeof callback === "function")
    process.nextTick(callback, null, count);
  return this;
};
function lastRequestWaits(socket) {
  let { parser, _httpMessage: res } = socket;
  return parser != null && res != null && parser.incoming !== null && parser.incoming !== res.req;
}
function closeIdleParsedConnections(server) {
  let parsed = server[kConnections];
  if (parsed === void 0)
    return;
  let connections = parsed.idle();
  for (let i = 0, l = connections.length;i < l; i++) {
    let socket = connections[i].socket;
    if (socket._httpMessage && !socket._httpMessage.finished)
      continue;
    if (lastRequestWaits(socket))
      continue;
    socket.destroy();
  }
}
function httpServerPreClose(server) {
  server.closeIdleConnections(), clearInterval(server[kConnectionsCheckingInterval]);
}
Server.prototype.closeIdleConnections = function() {
  closeIdleParsedConnections(this);
  let server = this[serverSymbol];
  if (server) {
    server.closeIdleConnections();
    return;
  }
  let tracked = this[kTrackedConnections];
  if (tracked && tracked.size > 0)
    for (let socket of Array.from(tracked))
      socket[kHandle]?.closeIfIdle();
};
Server.prototype.close = function(optionalCallback) {
  let server = this[serverSymbol];
  if (clearInterval(this[kConnectionsCheckingInterval]), closeIdleParsedConnections(this), !isPrimary) {
    this[kClusterListeningId]++;
    let clusterHandle = this[kClusterHandle];
    if (clusterHandle)
      this[kClusterHandle] = void 0, clusterHandle[kClusterOwner] = null, clusterHandle.close();
  }
  if (!server) {
    if (typeof optionalCallback === "function")
      this.once("close", () => optionalCallback($ERR_SERVER_NOT_RUNNING()));
    if (this._connections === 0)
      process.nextTick(emitCloseNotRunning, this);
    return this;
  }
  if (typeof optionalCallback === "function")
    this.once("close", optionalCallback);
  let generation = this[kListenerGeneration];
  if (generation)
    this[kPendingCloseGenerations].add(generation);
  this[serverSymbol] = void 0, this._handle = null, this[kPendingDrainClose] = !0;
  let swept = server.closeIdleConnections();
  if (generation)
    generation.drainedAtClose = this._connections === swept;
  if (nativeServerOwners !== void 0) {
    let owner = nativeServerOwners.get(server);
    if (owner != null && owner !== this)
      nativeServerOwners.set(server, null);
  }
  return queueCloseNTServer(this, server.stop(), generation), this;
};
Server.prototype[EventEmitter.captureRejectionSymbol] = function(err, event, ...args) {
  switch (event) {
    case "request": {
      let { 1: res } = args;
      if (!res.headersSent && !res.writableEnded) {
        let names = res.getHeaderNames();
        for (let i = 0;i < names.length; i++)
          res.removeHeader(names[i]);
        res.statusCode = 500, res.end(STATUS_CODES[500]);
      } else
        res.destroy();
      break;
    }
    default:
      require("net").Server.prototype[EventEmitter.captureRejectionSymbol].apply(this, arguments);
  }
};
Server.prototype[Symbol.asyncDispose] = function() {
  let { resolve, reject, promise } = Promise.withResolvers();
  return this.close(function(err, ...args) {
    if (err)
      reject(err);
    else
      resolve(...args);
  }), promise;
};
Server.prototype.address = function() {
  if (!this[serverSymbol])
    return null;
  return this[serverSymbol].address;
};
Server.prototype.listen = function() {
  let pendingBind = this[kClusterPendingBind], isBinding = pendingBind !== void 0 && pendingBind === this[kClusterListeningId] && !cluster.worker?.exitedAfterDisconnect;
  if (this[serverSymbol] || isBinding)
    throw $ERR_SERVER_ALREADY_LISTEN();
  let server = this, port, host, socketPath, fd, reusePort = !1, ipv6Only = !1, exclusive = !1, tlsServer = this[tlsSymbol], tls = tlsServer && {
    __proto__: null,
    secureContext: tlsServer[buntls](null)[0].secureContext,
    requestCert: tlsServer._requestCert === !0,
    serverName: tlsServer.servername
  }, argc = arguments.length, arg0 = arguments[0], options;
  if (argc === 0 || $isCallable(arg0))
    options = {};
  else if ($isObject(arg0))
    options = arg0;
  else if (typeof arg0 === "string" && !(Number(arg0) >= 0))
    options = { path: arg0 };
  else {
    let arg1 = arguments[1];
    options = typeof arg1 === "string" ? { port: arg0, host: arg1 } : { port: arg0 };
  }
  if (listenStartChannel.hasSubscribers)
    listenStartChannel.publish({ server, options });
  if (options !== arg0)
    options = { __proto__: null, ...options };
  try {
    addServerAbortSignalOption(this, options);
    let { fd: fdOption } = options;
    if (typeof fdOption === "number" && fdOption >= 0)
      fd = fdOption;
    else {
      if ("fd" in options && !(("port" in options) || ("path" in options)))
        throw $ERR_INVALID_ARG_VALUE("options", options, 'must have the property "port" or "path"');
      if (port = options.port, host = options.host, socketPath = options.path, reusePort = options.reusePort === !0, ipv6Only = options.ipv6Only === !0, exclusive = reusePort || !!options.exclusive, port === void 0 && "port" in options || port === null)
        port = 0;
    }
    let otherTLS = options.tls;
    if ($isObject(otherTLS))
      tls = normalizeServerTls({ __proto__: null, ...otherTLS, secureContext: void 0 });
    if (port == null && !socketPath)
      port = 0;
    if (typeof port === "number" || typeof port === "string")
      validatePort(port, "options.port"), port = +port | 0, socketPath = void 0;
    else if (socketPath)
      host = void 0;
  } catch (error) {
    throw publishListenError(server, error), error;
  }
  let lastArg = arguments[argc - 1];
  if ($isCallable(lastArg))
    this.once("listening", lastArg);
  try {
    if (fd !== void 0 && (fd !== (fd | 0) || !1))
      throw new ErrnoException(process.binding("uv").UV_EINVAL, "listen");
    if (isPrimary)
      return announceListening(server, listenHere(server, tls, port, host, socketPath, reusePort, ipv6Only, fd)), this;
    if (cluster === void 0)
      cluster = require("cluster");
    if (!exclusive && cluster.worker?.exitedAfterDisconnect)
      return this;
    if (process.connected && !0 && (fd !== void 0 || !exclusive && (socketPath || port === 0)))
      return listenInCluster(server, tls, port, host, socketPath, ipv6Only, fd), this;
    let listeningId = ++server[kClusterListeningId];
    if (server.once("listening", () => {
      if (!process.connected || listeningId !== server[kClusterListeningId])
        return;
      cluster.worker.state = "listening";
      let address = server.address(), isObjectAddress = address !== null && typeof address === "object", boundHost = host && isObjectAddress ? address : null, message = {
        cmd: "NODE_CLUSTER",
        act: "listening",
        port: socketPath ? -1 : isObjectAddress && address.port || port,
        data: null,
        address: socketPath ?? (boundHost && boundHost.address) ?? null,
        addressType: socketPath ? -1 : boundHost && boundHost.family === "IPv6" ? 6 : 4
      };
      process.send(message, void 0, kInternalSendOptions);
    }), exclusive)
      return announceListening(server, listenHere(server, tls, port, host, socketPath, !0, ipv6Only, fd)), this;
    server[kClusterPendingBind] = listeningId, cluster._trackServer(server, (track) => {
      if (listeningId !== server[kClusterListeningId])
        return;
      if (server[kClusterPendingBind] = void 0, cluster.worker?.exitedAfterDisconnect)
        return;
      try {
        let isWildcard = listenHere(server, tls, port, host, socketPath, !0, ipv6Only, fd);
        server[kClusterHandle] = track(), announceListening(server, isWildcard);
      } catch (err) {
        emitListenError(server, err, port, host, socketPath, fd);
      }
    });
  } catch (err) {
    emitListenError(server, err, port, host, socketPath, fd);
  }
  return this;
};
function listenHere(server, tls, port, host, socketPath, reusePort, ipv6Only, fd) {
  if (host || socketPath || fd !== void 0)
    return server[kRealListen](tls, port, host, socketPath, reusePort, ipv6Only, fd), !1;
  try {
    server[kRealListen](tls, port, host, socketPath, reusePort, ipv6Only, fd, "::");
  } catch (err) {
    if (err?.syscall !== "listen" || err.code === "EADDRINUSE")
      throw err;
    server[kRealListen](tls, port, host, socketPath, reusePort, ipv6Only, fd, "0.0.0.0");
  }
  return !0;
}
function listenInCluster(server, tls, port, host, socketPath, ipv6Only, fd) {
  let listeningId = server[kClusterPendingBind] = ++server[kClusterListeningId];
  function query(address, queryPort, addressType) {
    let serverQuery = { address, port: queryPort, addressType, fd, flags: ipv6Only ? 1 : 0, sharedOnly: !0, isHttp: !0 };
    cluster._getServer(server, serverQuery, (errno, handle, reply) => {
      if (listeningId !== server[kClusterListeningId]) {
        handle?.close();
        return;
      }
      if (server[kClusterPendingBind] = void 0, errno) {
        let ex = new ExceptionWithHostPort(errno, "bind", address, queryPort);
        if (typeof reply?.bunHint === "string")
          ex.message += `
  note: ${reply.bunHint}`;
        publishListenError(server, ex), server.emit("error", ex);
        return;
      }
      server[kClusterHandle] = handle, handle[kClusterOwner] = server;
      try {
        server[kRealListen](tls, port, host, socketPath, !1, !1, handle.sharedFd), handle.adopted = !0, announceListening(server, !1);
      } catch (err) {
        handle.adopted = !!server[serverSymbol], server.close(), emitListenError(server, err, port, host, socketPath, fd);
      }
    });
  }
  if (fd !== void 0)
    return query(null, null, null);
  if (socketPath)
    return query(socketPath, -1, -1);
  if (!host)
    return query(null, port, 4);
  let address = host[0] === "[" ? host.slice(1, -1) : host, addressType = isIP(address);
  if (addressType !== 0)
    return query(address, port, addressType);
  try {
    require("dns").lookup(address, (err, ip, family) => {
      if (listeningId !== server[kClusterListeningId])
        return;
      if (!err)
        return query(ip, port, family === 6 ? 6 : 4);
      server[kClusterPendingBind] = void 0, publishListenError(server, err), server.emit("error", err);
    });
  } catch (err) {
    if (server[kClusterPendingBind] === listeningId)
      server[kClusterPendingBind] = void 0;
    throw err;
  }
}
Server.prototype[kRealListen] = function(tls, port, host, socketPath, reusePort, ipv6Only, fd, wildcard) {
  {
    if (loadNet(tls), tls && this.listenerCount("secureConnection", secureConnectionListener) === 0)
      this.prependListener("secureConnection", secureConnectionListener), this.prependListener("tlsClientError", onTLSClientError);
    if (traceEvents ??= require("internal/bun/trace_events"), !this[kConstructed])
      throw $ERR_INVALID_STATE("The server's constructor threw");
    let ResponseClass = this[kServerResponse], RequestClass = this[kIncomingMessage], canUseInternalAssignSocket = ResponseClass?.prototype.assignSocket === ServerResponse.prototype.assignSocket, server = this, listenerGeneration;
    if (tls)
      this.serverName = tls.serverName || host || "localhost";
    this[serverSymbol] = Bun.serve({
      idleTimeout: 0,
      tls,
      port,
      hostname: wildcard ?? host,
      unix: socketPath,
      fd,
      reusePort,
      ipv6Only,
      maxRequestBodySize: Number.MAX_SAFE_INTEGER,
      onNodeHTTPRequest(url, method, dispatchBits, handle, hasBody, socketHandle, isSocketNew, socket, isAncientHTTP, connectHead, isPipelinedDispatch) {
        let pipeline;
        if (isPipelinedDispatch)
          pipeline = connectionState(socket), pipeline.outgoing.push(null);
        if (socket[kKeepAliveTimeoutSet]) {
          socket[kKeepAliveTimeoutSet] = !1;
          let serverTimeout = server.timeout;
          if (serverTimeout)
            socket.setTimeout(serverTimeout);
          else
            socket.timeout = 0;
        } else
          socket._unrefTimer();
        let http_req = new RequestClass(kHandle, url, method, void 0, void 0, handle, hasBody, socket);
        if (isAncientHTTP)
          http_req.httpVersion = "1.0", http_req.httpVersionMajor = 1, http_req.httpVersionMinor = 0;
        if (http_req[kReqShouldKeepAlive] = isAncientHTTP ? !1 : (dispatchBits & DISPATCH_CONN_CLOSE) === 0, server.joinDuplicateHeaders)
          http_req.joinDuplicateHeaders = !0;
        let socketParser = socket.parser;
        if (socketParser == null)
          socketParser = socket.parser = createServerParserShim(socket);
        if (socketParser.incoming = http_req, socketParser[kParserOnTimeout] = serverParserShimOnTimeout, method === "CONNECT") {
          if (server.listenerCount("connect") > 0) {
            let head = connectHead ? connectHead : kEmptyBuffer;
            http_req.upgrade = !0, http_req.complete = !0, handOffSocket(socket, http_req, pipeline);
            try {
              server.emit("connect", http_req, socket, head);
            } catch (err) {
              process.nextTick(rethrowUncaught, err);
            }
            return;
          } else
            socketHandle.close();
          return;
        }
        if (handle.tellOfAbort(socket[kBoundOnAbort] ??= onServerRequestEvent.bind(socket)), hasBody)
          handle.ondata = onDataIncomingMessage.bind(http_req);
        if (pipeline === void 0)
          drainMicrotasks();
        let is_upgrade = !1;
        if ((dispatchBits & DISPATCH_HAS_UPGRADE) !== 0 && (dispatchBits & DISPATCH_CONN_UPGRADE) !== 0 && !(hasBody && pipeline !== void 0))
          http_req.upgrade = !0, is_upgrade = !!server.shouldUpgradeCallback(http_req);
        if (http_req.upgrade = is_upgrade, is_upgrade) {
          if (hasBody) {
            socketHandle.leaveHttpAfterBody(), handle.ondata = onUpgradeBodyData.bind(http_req), handle.notifyWhenReadParsed();
            return;
          }
          http_req.complete = !0, handOffSocket(socket, http_req, pipeline);
          let upgradeHead = !hasBody && connectHead ? connectHead : kEmptyBuffer, upgradeHandled;
          try {
            upgradeHandled = server.emit("upgrade", http_req, socket, upgradeHead);
          } catch (err) {
            process.nextTick(rethrowUncaught, err), upgradeHandled = !0;
          }
          if (!upgradeHandled)
            socket.destroy();
          return;
        }
        let http_res;
        if (ResponseClass === ServerResponse)
          scratchResponseOptions[kHandle] = handle, scratchResponseOptions.highWaterMark = socket.writableHighWaterMark, scratchResponseOptions.rejectNonStandardBodyWrites = server.rejectNonStandardBodyWrites, http_res = new ResponseClass(http_req, scratchResponseOptions), scratchResponseOptions[kHandle] = void 0;
        else
          http_res = new ResponseClass(http_req, {
            [kHandle]: handle,
            highWaterMark: socket.writableHighWaterMark,
            rejectNonStandardBodyWrites: server.rejectNonStandardBodyWrites
          });
        http_res._keepAliveTimeout = server.keepAliveTimeout;
        let uniqueHeaders = server[kUniqueHeaders];
        if (uniqueHeaders != null)
          http_res[kUniqueHeaders] = uniqueHeaders;
        if (!http_req[kReqShouldKeepAlive])
          http_res._last = !0;
        if (pipeline !== void 0)
          waitForSocket(http_res, socket, pipeline);
        if (onRequestStartChannel.hasSubscribers)
          onRequestStartChannel.publish({ request: http_req, response: http_res, socket, server });
        http_res.on("finish", emitResponseFinish);
        let pendingPromise, didFinish = !1;
        if (!socket[kStopParsingOnCloseListener])
          socket[kStopParsingOnCloseListener] = !0, socket.on("close", onSocketCloseStopParsing);
        if (pipeline === void 0)
          if (canUseInternalAssignSocket)
            assignSocketInternal(http_res, socket);
          else
            http_res.assignSocket(socket);
        function onClose() {
          if (didFinish = !0, pendingPromise)
            $resolvePromiseWithFirstResolvingFunctionCallCheck(pendingPromise, void 0);
        }
        if (setCloseCallback(http_res, onClose), observeRequest(http_req, http_res), server[kOptimizeEmptyRequests] && (dispatchBits & (DISPATCH_HAS_CONTENT_LENGTH | DISPATCH_HAS_TRANSFER_ENCODING)) === 0)
          http_req._dumpAndCloseReadable();
        let expectation = isAncientHTTP ? kNoExpectation : expectationFromBits(server, http_res, socket, dispatchBits);
        if (expectation === kOverRequestsLimit)
          http_res._last = !0;
        if (emitRequest(server, socket, http_req, http_res, expectation), !hasBody)
          completeWithoutBody(http_req, socket);
        if (handle.finished || didFinish && pipeline === void 0) {
          handle = void 0, http_res[kCloseCallback] = void 0, http_res[kDetachedFrom] = socket, http_res.detachSocket(socket), startNextResponse(socket);
          return;
        }
        return pendingPromise = $newPromise(), pendingPromise;
      }
    });
    let handle = this[serverSymbol];
    if (this._handle = handle, listenerGeneration = {
      server: this,
      isUnix: !!socketPath || fd !== void 0 && handle.address === null,
      tls,
      nativeClosed: !1,
      drainedAtClose: !1,
      frame: $getAsyncContext()
    }, this[kListenerGeneration] = listenerGeneration, applyServerCustomOptions(this), handle.id !== "") {
      let owners = nativeServerOwners ??= new (require("internal/bun/primordials")).SafeWeakMap, previous = owners.get(handle);
      if (owners.set(handle, this), previous != null)
        releaseListener(previous);
    }
    let tlsServer = this[tlsSymbol];
    if (tlsServer)
      for (let { 0: hostname, 1: context } of tlsServer[kSNIContexts])
        addServerName(handle, hostname, context.context);
    if (this._unref)
      handle.unref();
  }
};
function applyServerCustomOptions(server) {
  let handle = server[serverSymbol];
  if (!handle)
    return;
  setServerCustomOptions(handle, serverLenientFlags(server), !!server.httpAllowHalfOpen, typeof server.maxHeaderSize < "u" ? server.maxHeaderSize : getMaxHTTPHeaderSize(), onServerClientError.bind(server, server[kListenerGeneration])), setServerMaxHeadersCount(handle, nativeMaxHeadersCount(server.maxHeadersCount));
  let SocketClass = server[kListenerGeneration].tls ? TLSSocket : NetSocket, { 0: handlers, 1: data } = require("net").Server.prototype[kForeignListener].call(server, SocketClass, attachConnection, attachSecureConnection), frame = AsyncContextFrame.current(), socketFrame = AsyncContextFrame.currentGraphFrame();
  AsyncContextFrame.run(socketFrame, setBunServerSocketHandlers, void 0, handle, frame === socketFrame ? handlers : withServerEventsIn(frame, handlers), server[tlsSymbol]?.ALPNProtocols ?? kEmptyBuffer, data);
}
function withServerEventsIn(frame, handlers) {
  let table = { ...handlers };
  for (let name of ["open", "handshake", "keylog", "serverName", "alpnCallback"]) {
    let handler = handlers[name];
    if (handler)
      table[name] = (...args) => AsyncContextFrame.run(frame, handler, void 0, ...args);
  }
  return table;
}
function lostListener(server) {
  if (nativeServerOwners === void 0)
    return !1;
  let owner = nativeServerOwners.get(server[serverSymbol]);
  return owner !== void 0 && owner !== server;
}
function releaseListener(server) {
  if (server[kTrackedConnections].size === 0)
    clearInterval(server[kConnectionsCheckingInterval]);
}
function serverLenientFlags(server) {
  let lenient = calculateLenientFlags(server.httpValidation, server.insecureHTTPParser);
  if (lenient === HTTPParser.kLenientNone)
    return 0;
  return lenient === HTTPParser.kLenientAll ? 3 : 1;
}
function httpAllowHalfOpenGet() {
  return this[kHttpAllowHalfOpen];
}
function httpAllowHalfOpenSet(value) {
  let previous = !!this[kHttpAllowHalfOpen];
  this[kHttpAllowHalfOpen] = value;
  let next = !!value;
  if (previous === next)
    return;
  let handle = this[serverSymbol];
  if (handle)
    setServerAppFlags(handle, serverLenientFlags(this), next);
}
function defineHttpAllowHalfOpen(server) {
  server[kHttpAllowHalfOpen] = !1, Object.defineProperty(server, "httpAllowHalfOpen", {
    configurable: !0,
    enumerable: !0,
    get: httpAllowHalfOpenGet,
    set: httpAllowHalfOpenSet
  });
}
function nativeMaxHeadersCount(maxHeadersCount) {
  if (typeof maxHeadersCount !== "number")
    return 0;
  let maxHeaderPairs = maxHeadersCount << 1;
  return maxHeaderPairs > 0 ? maxHeaderPairs >>> 1 : 0;
}
function maxHeadersCountGet() {
  return this[kMaxHeadersCount];
}
function maxHeadersCountSet(value) {
  this[kMaxHeadersCount] = value;
  let handle = this[serverSymbol];
  if (handle)
    setServerMaxHeadersCount(handle, nativeMaxHeadersCount(value));
}
function defineMaxHeadersCount(server) {
  server[kMaxHeadersCount] = null, Object.defineProperty(server, "maxHeadersCount", {
    configurable: !0,
    enumerable: !0,
    get: maxHeadersCountGet,
    set: maxHeadersCountSet
  });
}
Server.prototype.setTimeout = function(msecs, callback) {
  if (this.timeout = msecs, typeof callback === "function")
    this.on("timeout", callback);
  return this;
};
function onServerRequestEvent(event) {
  let socket = this;
  switch (event) {
    case NodeHTTPResponseAbortEvent.abort:
      break;
    case NodeHTTPResponseAbortEvent.timeout: {
      socket.emit("timeout");
      break;
    }
  }
}
function onServerClientError(listenerGeneration, socket, errorCode, rawPacket) {
  let nodeSocket = socket.duplex, err;
  switch (errorCode) {
    case 1 /* HTTP_PARSER_ERROR_INVALID_CHUNKED_ENCODING */:
      err = $HPE_INVALID_CHUNK_SIZE("Parse Error: Invalid character in chunk size");
      break;
    case 2 /* HTTP_PARSER_ERROR_INVALID_CONTENT_LENGTH */:
      err = $HPE_INVALID_CONTENT_LENGTH("Parse Error: Invalid character in Content-Length");
      break;
    case 19 /* HTTP_PARSER_ERROR_EMPTY_CONTENT_LENGTH */:
      err = $HPE_INVALID_CONTENT_LENGTH("Parse Error: Empty Content-Length");
      break;
    case 20 /* HTTP_PARSER_ERROR_CONTENT_LENGTH_OVERFLOW */:
      err = $HPE_INVALID_CONTENT_LENGTH("Parse Error: Content-Length overflow");
      break;
    case 21 /* HTTP_PARSER_ERROR_DUPLICATE_CONTENT_LENGTH */:
      err = $HPE_UNEXPECTED_CONTENT_LENGTH("Parse Error: Duplicate Content-Length");
      break;
    case 3 /* HTTP_PARSER_ERROR_INVALID_TRANSFER_ENCODING */:
      err = $HPE_INVALID_TRANSFER_ENCODING("Parse Error: Request has invalid `Transfer-Encoding`");
      break;
    case 17 /* HTTP_PARSER_ERROR_TRAILER_CONTENT_LENGTH */:
      err = $HPE_INVALID_CONTENT_LENGTH("Parse Error: Content-Length can't be present with Transfer-Encoding");
      break;
    case 5 /* HTTP_PARSER_ERROR_INVALID_REQUEST */:
      err = $HPE_INVALID_CONSTANT("Parse Error: Expected HTTP/");
      break;
    case 8 /* HTTP_PARSER_ERROR_INVALID_EOF */:
      err = $HPE_INVALID_EOF_STATE("Parse Error: Invalid EOF state");
      break;
    case 9 /* HTTP_PARSER_ERROR_INVALID_METHOD */:
      err = $HPE_INVALID_METHOD("Parse Error: Invalid method encountered"), err.bytesParsed = 1;
      break;
    case 10 /* HTTP_PARSER_ERROR_INVALID_HEADER_TOKEN */:
      err = $HPE_INVALID_HEADER_TOKEN("Parse Error: Invalid header token encountered");
      break;
    case 6 /* HTTP_PARSER_ERROR_REQUEST_HEADER_FIELDS_TOO_LARGE */:
    case 15 /* HTTP_PARSER_ERROR_TRAILER_FIELDS_TOO_LARGE */:
      err = $HPE_HEADER_OVERFLOW("Parse Error: Header overflow"), err.bytesParsed = rawPacket.byteLength;
      break;
    case 7 /* HTTP_PARSER_ERROR_INVALID_HTTP_VERSION */:
      err = $HPE_INVALID_VERSION("Parse Error: Invalid HTTP version");
      break;
    case 11 /* HTTP_PARSER_ERROR_LF_EXPECTED */:
      err = $HPE_LF_EXPECTED("Parse Error: Missing expected LF after header value");
      break;
    case 12 /* HTTP_PARSER_ERROR_CHUNK_EXTENSIONS_OVERFLOW */:
      err = $HPE_CHUNK_EXTENSIONS_OVERFLOW("Parse Error: Chunk extensions overflow");
      break;
    case 13 /* HTTP_PARSER_ERROR_PAUSED_H2_UPGRADE */:
      err = $HPE_PAUSED_H2_UPGRADE("Parse Error: Pause on PRI/Upgrade"), err.bytesParsed = 24;
      break;
    case 14 /* HTTP_PARSER_ERROR_CLOSED_CONNECTION */:
      err = $HPE_CLOSED_CONNECTION("Parse Error: Data after `Connection: close`");
      break;
    case 16 /* HTTP_PARSER_ERROR_CHUNK_TERMINATOR_EXPECTED */:
      err = $HPE_STRICT("Parse Error: Expected LF after chunk data");
      break;
    case 18 /* HTTP_PARSER_ERROR_INVALID_URL */:
      err = $HPE_INVALID_URL("Parse Error: Invalid characters in url");
      break;
    default:
      err = $HPE_INTERNAL("Parse Error");
      break;
  }
  err.reason = err.message.slice(13), err.rawPacket = Buffer.from(rawPacket), refuseRequest(nodeSocket, err);
}
var kHandedOffSockets = Symbol("kHandedOffSockets");
function detachFromHttp(socket, req) {
  if (socket[kHandedOff] = !0, socket.removeListener("error", socketOnError), socket.removeListener("timeout", socketOnTimeout), socket.removeListener("close", nativeSocketOnClose), socket.removeListener("close", onSocketCloseStopParsing), socket.removeListener("end", nativeSocketOnEnd), socket.removeListener("pause", onSocketPause), socket.removeListener("resume", nativeSocketOnResume), socket.removeListener("data", noopOnData), socket.removeListener("newListener", unconsumeForListener), delete socket._onTimeout, socket.timeout === 0)
    socket.setTimeout(0);
  delete socket._destroy;
  let server = socket.server;
  if (server[kTrackedConnections].delete(socket), socket.encrypted)
    socket.allowHalfOpen = server.allowHalfOpen;
  if (server[kHandedOffSockets].add(socket), server._unref)
    socket.unref();
  socket[kHandleClosed] = destroyUnreadSocket, socket.readableFlowing = null, socket._handle?.resume(), releaseServerParserShim(socket, req), socket._getpeername();
}
function destroyUnreadSocket() {
  if (this.readableLength > 0 && !this.readableFlowing)
    this.destroy();
}
function handOffSocket(socket, req, pipeline) {
  if (detachFromHttp(socket, req), pipeline === void 0)
    return leaveHttp(socket);
  pipeline.outgoing.pop(), socket[kHandle].detachParser(!0), startNextResponse(socket);
}
function leaveHttp(socket) {
  if (socket[kHandle].leaveHttp(!0))
    leftHttp(socket);
}
function leftHttp(socket) {
  if (socket[kHandle] = void 0, socket[kSharesWrites])
    socket[kSharesWrites] = !1;
  delete socket._final;
}
Server.prototype[kLeaveHttp] = function(socket, req) {
  let http = socket[kHandle];
  if (http === void 0)
    return;
  if (req[kHandle] === void 0)
    req = socket.parser?.incoming ?? socket[kUpgradeStream]?.[kIncomingMessage];
  if (req == null || http.response !== req[kHandle])
    return;
  let res = socket._httpMessage;
  if (req[kHandle].resume(), socket[kHandle] === void 0)
    return;
  if (!socket[kHandedOff])
    detachFromHttp(socket, req);
  if (!http.leaveHttp(!1))
    return;
  if (leftHttp(socket), socket[kUpgradeStream] = void 0, res != null)
    socket.prependListener("close", nativeSocketOnClose);
  else if (socket[kConnectionState] !== void 0)
    socket.once("close", abortWaitingResponses.bind(void 0, socket));
  if (!req.complete)
    onDataIncomingMessage.call(req, void 0, !0, NodeHTTPResponseAbortEvent.none);
};
function onUpgradeBodyData(chunk, isLast, event) {
  let socket = this.socket;
  if (event === NodeHTTPResponseAbortEvent.readParsed) {
    if (!socket[kHandedOff])
      emitUpgrade(socket, this, void 0);
    return;
  }
  if (isLast && !socket[kHandedOff])
    socket[kUpgradeRequest] = this;
  onDataIncomingMessage.call(this, chunk, isLast, event);
}
var kUpgradeRequest = Symbol("kUpgradeRequest");
function emitUpgrade(socket, req, head) {
  if (socket.destroyed)
    return;
  let server = socket.server;
  detachFromHttp(socket, req);
  let stream = socket;
  if (head === void 0) {
    socket.on("end", socket.end), stream = socket[kUpgradeStream] = new UpgradeStream(socket, req);
    let handle = req[kHandle];
    req.once("close", () => handle.resume());
  }
  try {
    if (!server.emit("upgrade", req, stream, head ?? kEmptyBuffer))
      socket.destroy();
  } catch (err) {
    process.nextTick(rethrowUncaught, err);
  }
}
var scratchResponseOptions = {
  [kHandle]: void 0,
  highWaterMark: 0,
  rejectNonStandardBodyWrites: !1
}, kBoundOnAbort = Symbol("kBoundOnAbort"), kKeepAliveTimeoutSet = Symbol("keepAliveTimeoutSet"), kLastResponseWrite = Symbol("lastResponseWrite"), kStopParsingOnCloseListener = Symbol("kStopParsingOnCloseListener"), kDetachedFrom = Symbol("kDetachedFrom"), badRequestResponse = Buffer.from(`HTTP/1.1 400 Bad Request\r
Connection: close\r
\r
`, "latin1"), requestTimeoutResponse = Buffer.from(`HTTP/1.1 408 Request Timeout\r
Connection: close\r
\r
`, "latin1"), requestHeaderFieldsTooLargeResponse = Buffer.from(`HTTP/1.1 431 Request Header Fields Too Large\r
Connection: close\r
\r
`, "latin1"), requestChunkExtensionsTooLargeResponse = Buffer.from(`HTTP/1.1 413 Payload Too Large\r
Connection: close\r
\r
`, "latin1");
function socketOnError(err) {
  if (this.removeListener("error", socketOnError), this.listenerCount("error", noopOnError) === 0)
    this.on("error", noopOnError);
  let server = this.server;
  if (!server || !server.emit("clientError", err, this)) {
    let message = this._httpMessage;
    if (this.writable && (!message || !message._headerSent)) {
      let response;
      switch (err?.code) {
        case "HPE_HEADER_OVERFLOW":
          response = requestHeaderFieldsTooLargeResponse;
          break;
        case "HPE_CHUNK_EXTENSIONS_OVERFLOW":
          response = requestChunkExtensionsTooLargeResponse;
          break;
        case "ERR_HTTP_REQUEST_TIMEOUT":
          response = requestTimeoutResponse;
          break;
        default:
          response = badRequestResponse;
          break;
      }
      this.write(response);
    }
    this.destroy(err);
  }
}
function noopOnError() {}
function refuseRequest(socket, err) {
  let upgradeStream = socket[kUpgradeStream];
  if (upgradeStream?.listenerCount("error") === 0)
    upgradeStream.on("error", noopOnError);
  socketOnError.call(socket, err);
}
function connectionListenerInternal(server, socket) {
  socket.server = server;
  let { timeout } = server;
  if (timeout && typeof socket.setTimeout === "function")
    socket.setTimeout(timeout);
  socket.on("timeout", socketOnTimeout);
  let parser = parsers.alloc(), lenientFlags = calculateLenientFlags(server.httpValidation, server.insecureHTTPParser), connections = server[kConnections] ??= new ConnectionsList;
  parser.initialize(HTTPParser.REQUEST, {}, server.maxHeaderSize || 0, lenientFlags, connections), parser.socket = socket, socket.parser = parser;
  let { maxHeadersCount } = server;
  if (typeof maxHeadersCount === "number")
    parser.maxHeaderPairs = maxHeadersCount << 1;
  let state = {
    onData: null,
    onEnd: null,
    onClose: null,
    onDrain: null,
    outgoing: [],
    incoming: [],
    outgoingData: 0,
    onPendingData: void 0,
    frame: AsyncContextFrame.current()
  };
  if (state.onData = socketOnData.bind(void 0, server, socket, parser, state), state.onEnd = socketOnEnd.bind(void 0, server, socket, parser, state), state.onClose = socketOnClose.bind(void 0, socket, state), state.onDrain = socketOnDrain.bind(void 0, socket, state), socket.on("data", state.onData), socket.on("error", socketOnError), socket.on("end", state.onEnd), socket.on("close", state.onClose), socket.on("drain", state.onDrain), parser.onIncoming = parserOnIncoming.bind(void 0, server, socket, state), socket.on("resume", onSocketResume), socket.setEncoding = socketSetEncoding, socket._paused = !1, readInProgress.socket === socket)
    readInProgress.socket = void 0;
  socket.resume(), process.nextTick(readStartAfterAttach, socket);
}
function readStartAfterAttach(socket) {
  if (socket.parser?.incoming === null)
    readStart(socket);
}
function socketSetEncoding() {
  throw $ERR_HTTP_SOCKET_ENCODING();
}
function updateOutgoingData(socket, state, delta) {
  state.outgoingData += delta, socketOnDrain(socket, state);
}
function socketOnDrain(socket, state) {
  let needPause = state.outgoingData > socket.writableHighWaterMark;
  if (socket._paused && !needPause)
    socket._paused = !1, socket.parser?.resume(), socket.resume();
  let msg = socket._httpMessage;
  if (msg && !msg.finished && msg[kNeedDrain] && msg.writableLength === 0)
    msg[kNeedDrain] = !1, msg.emit("drain");
}
function socketOnClose(socket, state) {
  freeParser(socket.parser, null, socket), abortIncoming(state.incoming), abortOutgoing(state.outgoing);
}
function abortIncoming(incoming) {
  while (incoming.length)
    incoming.shift().destroy(new ConnResetException("aborted"));
}
function abortOutgoing(outgoing) {
  let error;
  while (outgoing.length) {
    let res = outgoing.shift();
    res[kFailHeldWrites](error ??= $ERR_STREAM_DESTROYED("write")), res.destroy(new ConnResetException("aborted"));
  }
}
function socketOnEnd(server, socket, parser, state) {
  let ret = parser.finish();
  if (ret instanceof Error)
    socketOnError.call(socket, ret);
  else if (!server.httpAllowHalfOpen)
    socket.end();
  else {
    let { outgoing } = state, { length } = outgoing;
    if (length)
      outgoing[length - 1]._last = !0;
    else {
      let { _httpMessage } = socket;
      if (_httpMessage)
        _httpMessage._last = !0;
      else
        socket.end();
    }
  }
}
function socketOnData(server, socket, parser, state, d) {
  AsyncContextFrame.run(state.frame, executeParser, void 0, server, socket, parser, state, d);
}
function executeParser(server, socket, parser, state, d) {
  parser._consumed = readInProgress.socket === socket && readInProgress.chunk === d && socket._handle?.fd >= 0;
  let ret = parser.execute(d);
  onParserExecuteCommon(server, socket, parser, state, ret, d);
}

class UpgradeStream extends Duplex {
  constructor(socket, req) {
    super({
      allowHalfOpen: socket.allowHalfOpen || socket[kHandleClosed] !== void 0
    });
    this[kSocket] = socket, this[kIncomingMessage] = req, socket.on("error", (err) => this.destroy(err)), socket.on("close", () => this.destroy()), this.on("close", () => socket.destroy()), socket.on("timeout", () => this.emit("timeout")), socket.on("end", () => {
      if (this.push(null), this.readableLength === 0)
        this.resume();
    });
  }
  requestBodyCompleted(upgradeHead) {
    if (this[kIncomingMessage] = null, upgradeHead?.length > 0) {
      if (!this.push(upgradeHead))
        this[kSocket].pause();
    }
    this[kSocket].on("data", (data) => {
      if (!this.push(data))
        this[kSocket].pause();
    });
  }
  _read(_size) {
    this[kIncomingMessage]?.resume(), this[kSocket].resume();
  }
  _final(callback) {
    let socket = this[kSocket];
    if (socket.writableEnded)
      callback();
    else
      socket.end(afterSocketWrite.bind(void 0, this, callback));
  }
  _write(chunk, encoding, callback) {
    let socket = this[kSocket], done = afterSocketWrite.bind(void 0, this, callback);
    if (socket.writableEnded && socket[kHandleClosed] !== void 0)
      process.nextTick(done, $ERR_STREAM_DESTROYED("write"));
    else
      socket.write(chunk, encoding, done);
  }
  _destroy(err, callback) {
    this[kSocket].destroy(err), callback(err);
  }
  setTimeout(msecs, callback) {
    if (this[kSocket].removeListener("timeout", socketOnTimeout), this[kSocket].setTimeout?.(msecs), callback !== void 0)
      if (msecs === 0)
        this.removeListener("timeout", callback);
      else
        this.once("timeout", callback);
    return this;
  }
  setNoDelay(enable) {
    return this[kSocket].setNoDelay?.(enable), this;
  }
  setKeepAlive(enable, initialDelay) {
    return this[kSocket].setKeepAlive?.(enable, initialDelay), this;
  }
  ref() {
    return this[kSocket].ref?.(), this;
  }
  unref() {
    return this[kSocket].unref?.(), this;
  }
  address() {
    return this[kSocket].address?.();
  }
  resetAndDestroy() {
    return this[kSocket].resetAndDestroy?.(), this.destroy();
  }
  destroySoon() {
    if (this.writable)
      this.end();
    if (this.writableFinished)
      this.destroy();
    else
      this.once("finish", this.destroy);
  }
  get bytesRead() {
    return this[kSocket].bytesRead;
  }
  set bytesRead(value) {
    keepAssignedValue(this, "bytesRead", value);
  }
  get bytesWritten() {
    return this[kSocket].bytesWritten;
  }
  set bytesWritten(value) {
    keepAssignedValue(this, "bytesWritten", value);
  }
  get connecting() {
    return this[kSocket].connecting;
  }
  set connecting(value) {
    keepAssignedValue(this, "connecting", value);
  }
  get localAddress() {
    return this[kSocket].localAddress;
  }
  set localAddress(value) {
    keepAssignedValue(this, "localAddress", value);
  }
  get localFamily() {
    return this[kSocket].localFamily;
  }
  set localFamily(value) {
    keepAssignedValue(this, "localFamily", value);
  }
  get localPort() {
    return this[kSocket].localPort;
  }
  set localPort(value) {
    keepAssignedValue(this, "localPort", value);
  }
  get pending() {
    return this[kSocket].pending;
  }
  set pending(value) {
    keepAssignedValue(this, "pending", value);
  }
  get readyState() {
    return this[kSocket].readyState;
  }
  set readyState(value) {
    keepAssignedValue(this, "readyState", value);
  }
  get remoteAddress() {
    return this[kSocket].remoteAddress;
  }
  set remoteAddress(value) {
    keepAssignedValue(this, "remoteAddress", value);
  }
  get remoteFamily() {
    return this[kSocket].remoteFamily;
  }
  set remoteFamily(value) {
    keepAssignedValue(this, "remoteFamily", value);
  }
  get remotePort() {
    return this[kSocket].remotePort;
  }
  set remotePort(value) {
    keepAssignedValue(this, "remotePort", value);
  }
  get timeout() {
    return this[kSocket].timeout;
  }
  set timeout(value) {
    keepAssignedValue(this, "timeout", value);
  }
}
function keepAssignedValue(object, name, value) {
  Object.defineProperty(object, name, { value, writable: !0, configurable: !0, enumerable: !0 });
}
function afterSocketWrite(stream, callback, err) {
  let socket = stream[kSocket];
  if (err && err.code !== "ENOMEM" && socket[kHandleClosed] !== void 0)
    stream.destroy();
  callback(err);
}
function onParserExecuteCommon(server, socket, parser, state, ret, d) {
  let req = parser.incoming;
  if (ret instanceof Error)
    prepareError(ret, parser, d), socketOnError.call(socket, ret);
  else if (req?.upgrade) {
    let eventName = req.method === "CONNECT" ? "connect" : "upgrade", upgradeStream;
    if (req.complete) {
      if (socket.removeListener("data", state.onData), socket.removeListener("end", state.onEnd), state.outgoing.length === 0)
        socket.removeListener("close", state.onClose);
      socket.removeListener("drain", state.onDrain), socket.removeListener("error", socketOnError), socket.removeListener("timeout", socketOnTimeout), socket.removeListener("resume", onSocketResume), parser.finish(), freeParser(parser, req, socket), parser = null, upgradeStream = socket;
    } else {
      if (socket[kUpgradeStream])
        return;
      d = kEmptyBuffer, upgradeStream = new UpgradeStream(socket, req), socket[kUpgradeStream] = upgradeStream;
    }
    if (server.listenerCount(eventName) > 0) {
      let bodyHead = d.slice(ret, d.length);
      if (req.complete && socket[kUpgradeStream])
        socket[kUpgradeStream].requestBodyCompleted(bodyHead);
      else
        socket.readableFlowing = null, server.emit(eventName, req, upgradeStream, bodyHead);
    } else
      socket.destroy();
  } else if (req && req.method === "PRI")
    socket.destroy();
  if (socket._paused)
    socket.parser?.pause();
}
function clearIncoming(req, socket) {
  req ||= this;
  let parser = (socket ?? req.socket)?.parser;
  if (parser && parser.incoming === req)
    if (req.readableEnded || req.destroyed)
      parser.incoming = null;
    else
      req.on("end", clearIncoming);
}
function resOnFinish(req, res, socket, state, server) {
  if (onResponseFinishChannel.hasSubscribers)
    onResponseFinishChannel.publish({ request: req, response: res, socket, server });
  if (state.incoming.shift(), !req._consuming && !req._readableState.resumeScheduled && !req.readableDidRead)
    req._dump();
  if (res.detachSocket(socket), clearIncoming(req, socket), process.nextTick(emitCloseNT, res), res._last)
    closeBehindLastWrite(socket);
  else if (state.outgoing.length === 0) {
    let idleTimeout = keepAliveIdleTimeout(server);
    if (idleTimeout && typeof socket.setTimeout === "function")
      socket.setTimeout(idleTimeout), socket[kKeepAliveTimeoutSet] = !0;
  } else {
    let m = state.outgoing.shift();
    if (!m.destroyed)
      m.assignSocket(socket);
    else if (typeof socket.destroySoon === "function")
      socket.destroySoon();
    else
      socket.destroy();
  }
}
function closeBehindLastWrite(socket) {
  if (typeof socket.destroySoon === "function")
    socket.destroySoon();
  else
    socket.end();
}
function pauseIfBackedUp(socket, state) {
  if (socket._paused)
    return;
  if (socket._writableState.needDrain || state.outgoingData >= socket.writableHighWaterMark)
    socket._paused = !0, socket.pause();
}
var kConnectionState = Symbol("kConnectionState");
function connectionState(socket) {
  let state = socket[kConnectionState];
  if (state === void 0)
    state = socket[kConnectionState] = { outgoing: [], outgoingData: 0, onPendingData: void 0 }, state.onPendingData = updateOutgoingData.bind(void 0, socket, state), socket.on("drain", socketOnDrain.bind(void 0, socket, state));
  return state;
}
function waitForSocket(res, socket, state) {
  state.outgoingData += res.outputSize, pauseIfBackedUp(socket, state), res._onPendingData = state.onPendingData, res[fakeSocketSymbol] = null;
  let { outgoing } = state;
  outgoing[outgoing.length - 1] = res, startNextResponse(socket);
}
function closeWithoutReset(socket, lastResponse) {
  if (lastResponse?.req.complete && !socket._paused)
    return void socket.destroySoon();
  socket[kHandle].detachParser(!1), socket._paused = !1, socket.resume(), socket.setTimeout(keepAliveIdleTimeout(socket.server), destroyNow.bind(void 0, socket));
}
function startNextResponse(socket) {
  let state = socket?.[kConnectionState];
  if (state === void 0 || socket._httpMessage != null || socket.destroyed)
    return;
  if (socket[kHandle] === void 0)
    return;
  if (socket.writableEnded) {
    let { length } = state.outgoing;
    if (length !== 0 && !socket[kHandedOff])
      closeWithoutReset(socket, state.outgoing[length - 1]);
    return;
  }
  let res = state.outgoing[0];
  if (res === void 0) {
    if (socket[kHandedOff])
      leaveHttp(socket);
  } else if (res !== null && !res.destroyed && res[kHandle]?.start()) {
    if (state.outgoing.shift(), res._onPendingData(-res.outputSize), res.outputSize = 0, res[kHandle].bufferedAmount > 0)
      res[kNeedDrain] = !0;
    res.assignSocket(socket), noteResponseWrite(res);
  } else
    socket.destroySoon();
}
function keepAliveIdleTimeout(server) {
  let { keepAliveTimeout, keepAliveTimeoutBuffer } = server;
  if (!(Number.isFinite(keepAliveTimeout) && keepAliveTimeout > 0))
    return 0;
  return keepAliveTimeout + (Number.isFinite(keepAliveTimeoutBuffer) && keepAliveTimeoutBuffer >= 0 ? keepAliveTimeoutBuffer : 1000);
}
function hasBodyHeaders(headers) {
  return "content-length" in headers || "transfer-encoding" in headers;
}
function parserOnIncoming(server, socket, state, req, keepAlive) {
  let frame = AsyncContextFrame.current();
  try {
    return dispatchIncoming(server, socket, state, req, keepAlive);
  } finally {
    AsyncContextFrame.exchange(frame);
  }
}
function dispatchIncoming(server, socket, state, req, keepAlive) {
  if (resetSocketTimeout(server, socket), req.upgrade) {
    if (req.upgrade = req.method === "CONNECT" || !!server.shouldUpgradeCallback(req), req.upgrade)
      return 0;
  }
  state.incoming.push(req), pauseIfBackedUp(socket, state);
  let res = new server[kServerResponse](req, {
    [kHandle]: null,
    highWaterMark: socket.writableHighWaterMark,
    rejectNonStandardBodyWrites: server.rejectNonStandardBodyWrites
  });
  if (res._keepAliveTimeout = server.keepAliveTimeout, res._maxRequestsPerSocket = server.maxRequestsPerSocket, res._onPendingData = state.onPendingData ??= updateOutgoingData.bind(void 0, socket, state), state.outgoingData += res.outputSize, res.shouldKeepAlive = keepAlive, res[kUniqueHeaders] = server[kUniqueHeaders], res[fakeSocketSymbol] = null, observeRequest(req, res), onRequestStartChannel.hasSubscribers)
    onRequestStartChannel.publish({ request: req, response: res, socket, server });
  if (server[kOptimizeEmptyRequests] === !0 && !hasBodyHeaders(req.headers))
    req._dumpAndCloseReadable(), req._read();
  if (socket._httpMessage)
    state.outgoing.push(res);
  else
    res.assignSocket(socket);
  res.on("finish", resOnFinish.bind(void 0, req, res, socket, state, server));
  let expectation = kNoExpectation;
  if (req.httpVersionMajor === 1 && req.httpVersionMinor === 1) {
    let { host, expect } = req.headers, dispatchBits = host === void 0 ? 0 : DISPATCH_HAS_HOST;
    if (expect !== void 0)
      dispatchBits |= continueExpression.test(expect) ? DISPATCH_HAS_EXPECT | DISPATCH_EXPECT_CONTINUE : DISPATCH_HAS_EXPECT;
    expectation = expectationFromBits(server, res, socket, dispatchBits);
  }
  return emitRequest(server, socket, req, res, expectation), 0;
}
var kNoExpectation = 0, kMissingHost = 1, kOverRequestsLimit = 2, kExpectContinue = 3, kExpectOther = 4;
function expectationFromBits(server, res, socket, dispatchBits) {
  if (server.requireHostHeader && (dispatchBits & DISPATCH_HAS_HOST) === 0)
    return kMissingHost;
  if (isOverRequestsLimit(server, res, socket))
    return kOverRequestsLimit;
  if ((dispatchBits & DISPATCH_HAS_EXPECT) === 0)
    return kNoExpectation;
  return (dispatchBits & DISPATCH_EXPECT_CONTINUE) !== 0 ? kExpectContinue : kExpectOther;
}
function isOverRequestsLimit(server, res, socket) {
  let { maxRequestsPerSocket } = server;
  if (typeof maxRequestsPerSocket !== "number" || maxRequestsPerSocket <= 0)
    return !1;
  let requestsCount = socket.requestsCount = (socket.requestsCount | 0) + 1;
  return res._maxRequestsPerSocket = maxRequestsPerSocket, res.maxRequestsOnConnectionReached = maxRequestsPerSocket <= requestsCount, maxRequestsPerSocket < requestsCount;
}
function emitRequest(server, socket, req, res, expectation) {
  switch (expectation) {
    case kNoExpectation:
      server.emit("request", req, res);
      break;
    case kMissingHost:
      res.writeHead(400, ["Connection", "close"]), res.end();
      break;
    case kOverRequestsLimit:
      server.emit("dropRequest", req, socket), res.writeHead(503), res.end();
      break;
    case kExpectContinue:
      if (res._expect_continue = !0, server.listenerCount("checkContinue") > 0)
        server.emit("checkContinue", req, res);
      else
        res.writeContinue(), server.emit("request", req, res);
      break;
    default:
      if (server.listenerCount("checkExpectation") > 0)
        server.emit("checkExpectation", req, res);
      else
        res.writeHead(417), res.end();
  }
}
function completeWithoutBody(req, socket) {
  if (req.complete = !0, !socket._paused && socket.readable && socket.isPaused())
    socket.resume();
}
function resetSocketTimeout(server, socket) {
  if (!socket[kKeepAliveTimeoutSet])
    return;
  socket.setTimeout(server.timeout || 0), socket[kKeepAliveTimeoutSet] = !1;
}
function onSocketResume() {
  if (this._paused)
    this.pause();
}
function onSocketTimeoutTimerExpired() {
  let socket = this;
  if (socket.timeout === 0 && !socket[kKeepAliveTimeoutSet]) {
    socket[kTimeout]?.refresh();
    return;
  }
  let lastWrite = socket[kLastResponseWrite];
  if (lastWrite !== void 0) {
    socket[kLastResponseWrite] = void 0;
    let timer = socket[kTimeout];
    if (timer != null && lastWrite > timer._idleStart) {
      timer.refresh(), timer._idleStart = lastWrite;
      return;
    }
  }
  NetSocket.prototype._onTimeout.call(socket);
}
var NetSocket, TLSSocket, assignablePeerAddress;
function assignablePeerMember(name, member) {
  return {
    configurable: !0,
    get() {
      let getPeerName = this._getpeername;
      return getPeerName === void 0 ? void 0 : getPeerName.call(this)[member];
    },
    set(value) {
      Object.defineProperty(this, name, { value, writable: !0, configurable: !0, enumerable: !0 });
    }
  };
}
function loadNet(tls) {
  if (NetSocket === void 0)
    NetSocket = require("net").Socket, assignablePeerAddress = Object.create(null, {
      remoteAddress: assignablePeerMember("remoteAddress", "address"),
      remotePort: assignablePeerMember("remotePort", "port"),
      remoteFamily: assignablePeerMember("remoteFamily", "family")
    });
  if (tls)
    TLSSocket ??= require("tls").TLSSocket;
}
function attachConnection(server, socket) {
  let http = httpConnectionOf(socket._handle);
  if (socket[kHandle] = http, http.duplex = socket, http.onclose = onConnectionClosed.bind(http, server[kTrackedConnections]), socket.encrypted)
    socket._SNICallback = server._SNICallback, socket.resetAndDestroy = resetAndDestroyNotTCP;
  else {
    if (server[kListenerGeneration]?.isUnix)
      socket.resetAndDestroy = resetAndDestroyNotTCP;
    nativeConnectionListener(server, socket);
  }
}
function attachSecureConnection(server, socket) {
  if (socket[kHandle] === void 0)
    return;
  socket.allowHalfOpen = !0, socket[kSharesWrites] = !0, nativeConnectionListener(server, socket);
}
function resetAndDestroyNotTCP() {
  throw $ERR_INVALID_HANDLE_TYPE();
}
function nativeConnectionListener(server, socket) {
  server[kTrackedConnections].add(socket);
  let serverTimeout = server.timeout;
  if (serverTimeout && !(socket.timeout > 0 && socket.timeout < serverTimeout))
    socket.setTimeout(serverTimeout);
  else
    socket._unrefTimer();
  if (socket.parser = createServerParserShim(socket), socket.on("data", noopOnData), socket.on("end", nativeSocketOnEnd), socket._eventsCount !== 2)
    socket.on("timeout", socketOnTimeout), socket.on("error", socketOnError), socket.on("close", nativeSocketOnClose), socket.on("resume", nativeSocketOnResume), socket.on("pause", onSocketPause), socket.on("newListener", unconsumeForListener);
  else {
    let events = socket._events;
    events.timeout = socketOnTimeout, events.error = socketOnError, events.close = nativeSocketOnClose, events.resume = nativeSocketOnResume, events.pause = onSocketPause, events.newListener = unconsumeForListener, socket._eventsCount = 8;
  }
  socket.removeAllListeners = removeAllListeners, socket.setEncoding = socketSetEncoding, socket._onTimeout = onSocketTimeoutTimerExpired, socket._final = nativeSocketFinal, socket._destroy = nativeSocketDestroy, socket._paused = !1, socket[kBoundOnAbort] = void 0, socket[kCloseCallback] = void 0, socket[kKeepAliveTimeoutSet] = !1, socket[kLastResponseWrite] = void 0, socket[kFinishedAtClose] = void 0, socket[kDetachedWhileClosing] = void 0, socket[kConnectionState] = void 0, socket[kHandedOff] = !1, socket[kHandle].copyAccessors(socket, assignablePeerAddress);
}
function unconsumeForListener(event) {
  if (event === "data" || event === "readable")
    unconsume(this);
}
function noopOnData() {}
function unconsume(socket) {
  let parser = socket.parser;
  if (parser == null || !parser._consumed)
    return;
  if (parser._consumed = !1, socket[kHandle]?.setRawReads(!0), tookReadsFromParser(socket))
    stopParsing(socket);
}
function stopParsing(socket) {
  if (socket[kHandle]?.detachParserAfterRead(), socket.removeListener("pause", onSocketPause), socket.removeListener("resume", nativeSocketOnResume), socket._handle?.resume(), socket.encrypted)
    socket.allowHalfOpen = socket.server.allowHalfOpen;
}
function tookReadsFromParser(socket) {
  return socket.parser?._consumed === !1 && socket[kStopParsingOnCloseListener] === !0 && socket.listenerCount("data", noopOnData) === 0;
}
function removeAllListeners(_event) {
  let socket = this;
  if (NetSocket.prototype.removeAllListeners.apply(socket, arguments), socket[kHandle] === void 0 || socket[kHandedOff])
    return socket;
  if (tookReadsFromParser(socket))
    stopParsing(socket);
  else if (socket.parser?._consumed && socket.listenerCount("newListener", unconsumeForListener) === 0)
    socket.on("newListener", unconsumeForListener);
  return socket;
}
function nativeSocketOnResume() {
  if (this._paused) {
    this.pause();
    return;
  }
  if (this.readableLength <= this.readableHighWaterMark)
    this._handle?.resume();
}
function onSocketPause() {
  this._handle?.pause();
}
function nativeSocketFinal(callback) {
  if (this[kHandedOff]) {
    NetSocket.prototype._final.call(this, finishBehindResponses.bind(void 0, this, callback));
    return;
  }
  this._handle?.shutdown(), finishBehindResponses(this, finishAndReadToFin.bind(void 0, this, callback));
}
function finishAndReadToFin(socket, callback) {
  if (socket.isPaused() && socket.parser?._consumed && !socket.parser.incoming?._consuming)
    socket._handle?.resume();
  callback();
}
function finishBehindResponses(socket, callback) {
  let http = socket[kHandle];
  if (http === void 0 || http.closed || http.finSent)
    callback();
  else
    NetSocket.prototype._write.call(socket, kEmptyBuffer, "buffer", () => callback());
}
function nativeSocketDestroy(err, callback) {
  let scheduleClose = this[kHandle] !== void 0 ? closeWithConnection : void 0, frame = AsyncContextFrame.currentGraphFrame();
  AsyncContextFrame.run(frame, NetSocket.prototype._destroy, this, err, callback, scheduleClose);
}
function closeWithConnection(emitClose, socket, isException) {
  let http = socket[kHandle], onclose = http.onclose, isOwed = !0;
  function emit() {
    if (!isOwed)
      return;
    isOwed = !1, emitClose(socket, isException);
  }
  if (http.onclose = function(left, head) {
    try {
      onclose.call(this, left, head);
    } catch (error) {
      throw setImmediate(emit), error;
    }
    emit();
  }, http.mayCloseLate)
    setImmediate(emit);
}
function nativeSocketOnEnd() {
  if (tookReadsFromParser(this)) {
    if (!this.server.httpAllowHalfOpen)
      this.end();
    return;
  }
  if (!this[kHandle]?.finishParsing())
    return;
  let err = $HPE_INVALID_EOF_STATE("Parse Error: Invalid EOF state");
  err.reason = "Invalid EOF state", err.rawPacket = kEmptyBuffer, socketOnError.call(this, err);
}
function onConnectionClosed(tracked, left, head) {
  let http = this, socket = left ?? http.duplex;
  if (socket[kHandle] !== http)
    return;
  if (left === void 0)
    socket[kHandle] = void 0;
  else if (http.closed)
    leftHttp(socket);
  if (left !== void 0) {
    socket.removeListener("end", socket.end);
    let req = socket[kUpgradeRequest];
    if (req !== void 0)
      socket[kUpgradeRequest] = void 0, emitUpgrade(socket, req, head);
    else if (socket[kUpgradeStream]?.requestBodyCompleted(), head.length !== 0)
      socket.push(head);
    return;
  }
  tracked.delete(socket);
  let pending = socket[kDetachedWhileClosing], message = socket._httpMessage ?? (pending?.destroyed ? pending : void 0);
  if (message) {
    if (failPendingWriteCallbacks(message, socket.errored ?? $ERR_STREAM_DESTROYED("write")), message[kPendingFinish] !== void 0)
      flushPendingFinish.call(message), socket[kFinishedAtClose] = message;
  }
  if (socket.destroyed || http.closeError)
    ;
  else if (socket[kHandedOff] && socket.writableFinished)
    ;
  else if (!http.peerEnded)
    socket.destroy();
  else if (socket.readableEnded)
    socket.end();
  else if (socket.readableFlowing)
    socket.once("end", socket.end);
  else
    socket.destroy();
  if (socket[kHandedOff])
    nativeSocketOnClose.call(socket);
}
var kFinishedAtClose = Symbol("kFinishedAtClose");
function nativeSocketOnClose() {
  let socket = this;
  releaseServerParserShim(socket);
  let pending = socket[kDetachedWhileClosing];
  socket[kDetachedWhileClosing] = void 0;
  let message = socket._httpMessage ?? (pending?.destroyed ? pending : void 0);
  if (message != null && socket[kFinishedAtClose] !== message)
    abortRequest(message.req), emitCloseNT(message);
  abortWaitingResponses(socket);
}
function abortWaitingResponses(socket) {
  let outgoing = socket[kConnectionState]?.outgoing;
  if (outgoing === void 0)
    return;
  for (let i = 0;i < outgoing.length; i++)
    abortRequest(outgoing[i]?.req);
  let error;
  while (outgoing.length) {
    let res = outgoing.shift();
    if (res === null)
      continue;
    failHeldCallbacks(res, error ??= $ERR_STREAM_DESTROYED("write")), res.destroy(new ConnResetException("aborted"));
  }
}
function abortRequest(req) {
  if (!req || req.destroyed)
    return;
  if (req[kHandle] = void 0, req.listenerCount("error") > 0)
    req.destroy(new ConnResetException("aborted"));
  else
    req.destroy();
}
var kDetachedWhileClosing = Symbol("kDetachedWhileClosing");
function destroyNow(socket) {
  let http = socket[kHandle];
  if (socket.destroy(), !http || http.closed)
    return;
  if (http.close(), !http.closed)
    setImmediate(closeHandle, http);
}
function willBeChunked(response) {
  let outHeaders = response[kOutHeaders], te = outHeaders !== null ? outHeaders["transfer-encoding"] : void 0;
  if (te !== void 0)
    return chunkExpression.test(String(te[1]));
  if (outHeaders !== null && outHeaders["content-length"] !== void 0)
    return !1;
  if (response._hasBody === !1)
    return !1;
  if (response._removedTE)
    return !1;
  return response.useChunkedEncodingByDefault === !0;
}
function bodyEndsAtClose(response) {
  if (response._hasBody === !1)
    return !1;
  let outHeaders = response[kOutHeaders];
  if (outHeaders !== null) {
    if (outHeaders["content-length"] !== void 0)
      return !1;
    let te = outHeaders["transfer-encoding"];
    if (te !== void 0)
      return !chunkExpression.test(String(te[1]));
    if (outHeaders.trailer !== void 0)
      return response._removedTE;
  }
  return response._removedTE && (response._removedContLen || typeof response._contentLength !== "number");
}
function hasInvalidTrailer(response) {
  if (willBeChunked(response))
    return !1;
  let outHeaders = response[kOutHeaders];
  return outHeaders !== null && outHeaders.trailer !== void 0;
}
function validateStatusCode(statusCode) {
  let originalStatusCode = statusCode;
  if (statusCode |= 0, statusCode < 100 || statusCode > 999)
    throw $ERR_HTTP_INVALID_STATUS_CODE(require("internal/bun/util/inspect").format("%s", originalStatusCode));
  return statusCode;
}
function validateImplicitHead(response) {
  let statusCode = response.statusCode = validateStatusCode(response.statusCode), statusMessage = response.statusMessage;
  if (statusMessage !== void 0 && checkInvalidHeaderChar(statusMessage))
    throw $ERR_INVALID_CHAR("statusMessage");
  updateHasBody(response, statusCode);
}
function snapshotHeaderValue(value) {
  if (!$isArray(value))
    return value;
  let length = value.length, copy = $newArrayWithSize(length);
  for (let i = 0;i < length; i++)
    $putByValDirect(copy, i, value[i]);
  return copy;
}
function _writeHead(statusCode, reason, obj, response, explicit) {
  if (statusCode = validateStatusCode(statusCode), typeof reason === "string")
    response.statusMessage = reason;
  else {
    if (!response.statusMessage)
      response.statusMessage = STATUS_CODES[statusCode] || "unknown";
    obj ??= reason;
  }
  if (checkInvalidHeaderChar(response.statusMessage))
    throw $ERR_INVALID_CHAR("statusMessage");
  response.statusCode = statusCode, updateHasBody(response, statusCode);
  {
    let k;
    if ($isArray(obj)) {
      let length = obj.length;
      if (length && $isArray(obj[0]))
        for (let i = 0;i < length; i++) {
          let k = obj[i];
          if (k)
            response.appendHeader(k[0], snapshotHeaderValue(k[1]));
        }
      else {
        if (length % 2 !== 0)
          throw $ERR_INVALID_ARG_VALUE("headers", obj);
        if (hasInvalidTrailer(response))
          throw $ERR_HTTP_TRAILER_INVALID();
        for (let n = 0;n < length; n += 2)
          k = obj[n + 0], response.removeHeader(k);
        for (let n = 0;n < length; n += 2)
          if (k = obj[n], k)
            response.appendHeader(k, snapshotHeaderValue(obj[n + 1]));
      }
    } else if (obj) {
      let keys = Object.keys(obj), length = keys.length;
      for (let i = 0;i < length; i++)
        if (k = keys[i], k)
          response.setHeader(k, snapshotHeaderValue(obj[k]));
    }
    if (explicit && hasInvalidTrailer(response))
      throw response.removeHeader("trailer"), $ERR_HTTP_TRAILER_INVALID();
  }
}
function ServerResponse(req, options) {
  if (!(this instanceof ServerResponse))
    return new ServerResponse(req, options);
  if (OutgoingMessage.call(this, options), this.req = req, this.sendDate = !0, this._sent100 = !1, this._expect_continue = !1, this[kPendingCallbacks] = [], req.method === "HEAD")
    this._hasBody = !1;
  if (req.httpVersionMajor < 1 || req.httpVersionMinor < 1)
    this.useChunkedEncodingByDefault = chunkExpression.test(req.headers?.te ?? ""), this.shouldKeepAlive = !1;
  let handle = options?.[kHandle];
  if (handle === void 0 && (handle = req[kHandle]) && (req.upgrade || handle.flags & NodeHTTPResponseFlags.closed_or_completed))
    handle = void 0;
  if (this[kHandle] = handle, this.statusCode = 200, this.statusMessage = void 0, onResponseCreatedChannel.hasSubscribers)
    publishResponseCreated(req, this);
}
$toClass(ServerResponse, "ServerResponse", OutgoingMessage);
function publishResponseCreated(request, response) {
  let handle = response[kHandle];
  if (handle === null || handle && holdsOutput(handle))
    response[fakeSocketSymbol] = null;
  onResponseCreatedChannel.publish({ request, response });
}
ServerResponse.prototype.statusCode = 200;
ServerResponse.prototype[kFinishesWithoutLastWrite] = !0;
var scratchFlatHeaders = [], scratchFlatHeadersBusy = !1;
function releaseRenderedHeaders(flat) {
  if (flat === scratchFlatHeaders)
    scratchFlatHeadersBusy = !1;
}
var AUTO_HEADER_DATE = 1, AUTO_HEADER_CONN_KEEP_ALIVE = 2, AUTO_HEADER_CONN_CLOSE = 4, AUTO_HEADER_KEEP_ALIVE_TIMEOUT = 8, AUTO_HEADER_TRANSFER_ENCODING_CHUNKED = 16, AUTO_HEADER_BODY_CHUNKED = 32, AUTO_HEADER_BODY_UNTIL_CLOSE = 64, AUTO_HEADER_BODY_NONE = 96, kMaxNativeKeepAliveSecs = 2147483647, renderedAutoHeaders = 0, renderedKeepAliveSecs = 0;
function renderNativeHeaders(res) {
  let autoHeaders = 0, keepAliveSecs = 0, headersMap = res[kOutHeaders], flat;
  if (scratchFlatHeadersBusy)
    flat = [];
  else
    scratchFlatHeadersBusy = !0, scratchFlatHeaders.length = 0, flat = scratchFlatHeaders;
  let hasDate = !1, hasConnection = !1, hasKeepAlive = !1;
  try {
    if (headersMap !== null && headersMap !== void 0)
      for (let key in headersMap) {
        let entry = headersMap[key], name = String(entry[0]), value = entry[1];
        if (key === "date")
          hasDate = !0;
        else if (key === "connection") {
          if (hasConnection = !0, RE_CONN_CLOSE.test($isArray(value) ? value.join(", ") : String(value)))
            res._last = !0;
        } else if (key === "keep-alive")
          hasKeepAlive = !0;
        if ($isArray(value)) {
          let valueLength = value.length;
          if (valueLength >= 2 && (key === "cookie" || res[kUniqueHeaders] != null && res[kUniqueHeaders].has(key)))
            flat.push(name, String(value.join("; ")));
          else
            for (let i = 0;i < valueLength; i++)
              flat.push(name, String(value[i]));
        } else
          flat.push(name, String(value));
      }
    if (res.sendDate && !hasDate)
      autoHeaders |= AUTO_HEADER_DATE;
    let storedTransferEncoding = headersMap === null ? void 0 : headersMap["transfer-encoding"], storedContentLength = headersMap === null ? void 0 : headersMap["content-length"], defectiveNoBodyResponse = !1;
    if (storedTransferEncoding !== void 0) {
      let statusCode = res[kSnapshotStatusCode] ?? res.statusCode;
      if (statusCode === 204 || statusCode === 304)
        defectiveNoBodyResponse = !0, res._last = !0;
    }
    let closeDelimited = !1, forceChunked = !1, chunkedByDefault = !!res.useChunkedEncodingByDefault, canPersist = chunkedByDefault || storedContentLength !== void 0;
    if (storedContentLength === void 0 && storedTransferEncoding === void 0) {
      if (res._hasBody === !1)
        ;
      else if (!chunkedByDefault)
        closeDelimited = !0, res._last = !0;
      else if (res._removedTE)
        closeDelimited = !0, res._last = !0;
      else if (res._removedContLen || res[kFramingFrozenChunked]) {
        let req = res.req;
        if (req.httpVersionMajor >= 1 && req.httpVersionMinor >= 1)
          forceChunked = !0;
        else
          closeDelimited = !0, res._last = !0;
      }
    } else if (storedTransferEncoding !== void 0 && res._hasBody !== !1) {
      if (chunkExpression.test(String(storedTransferEncoding[1])))
        autoHeaders |= AUTO_HEADER_BODY_CHUNKED;
      else if (storedContentLength === void 0)
        closeDelimited = !0, res._last = !0;
    }
    if (res._expect_continue && !res._sent100 && !hasConnection)
      res.shouldKeepAlive = !1;
    if (res._removedConnection) {
      if (res.shouldKeepAlive === !1)
        res._last = !0;
    } else if (!hasConnection)
      if (!defectiveNoBodyResponse && !closeDelimited && canPersist && !res.maxRequestsOnConnectionReached && res.shouldKeepAlive !== !1 && requestShouldKeepAlive(res.req)) {
        let { _keepAliveTimeout: keepAliveTimeout, _maxRequestsPerSocket: maxRequestsPerSocket } = res;
        if (keepAliveTimeout && !hasKeepAlive) {
          let timeoutSecs = MathFloor(keepAliveTimeout / 1000), hasMax = ~~maxRequestsPerSocket > 0;
          if (!hasMax && timeoutSecs >= 0 && timeoutSecs <= kMaxNativeKeepAliveSecs)
            autoHeaders |= AUTO_HEADER_CONN_KEEP_ALIVE | AUTO_HEADER_KEEP_ALIVE_TIMEOUT, keepAliveSecs = timeoutSecs;
          else
            flat.push("Connection", "keep-alive"), flat.push("Keep-Alive", hasMax ? `timeout=${timeoutSecs}, max=${maxRequestsPerSocket}` : `timeout=${timeoutSecs}`);
        } else
          autoHeaders |= AUTO_HEADER_CONN_KEEP_ALIVE;
      } else {
        if (res.shouldKeepAlive === !1 || !canPersist)
          res._last = !0;
        autoHeaders |= AUTO_HEADER_CONN_CLOSE;
      }
    if (res._hasBody === !1)
      autoHeaders |= AUTO_HEADER_BODY_NONE;
    else if (closeDelimited)
      autoHeaders |= AUTO_HEADER_BODY_UNTIL_CLOSE;
    else if (forceChunked)
      autoHeaders |= AUTO_HEADER_TRANSFER_ENCODING_CHUNKED | AUTO_HEADER_BODY_CHUNKED;
  } catch (e) {
    if (flat === scratchFlatHeaders)
      scratchFlatHeadersBusy = !1;
    throw e;
  }
  return renderedAutoHeaders = autoHeaders, renderedKeepAliveSecs = keepAliveSecs, flat;
}
function stopServerResponsePerf() {
  if (this[kServerResponseStatistics] && hasObserver("http"))
    stopPerf(this, kServerResponseStatistics, {
      detail: {
        res: {
          statusCode: this.statusCode,
          statusMessage: this.statusMessage,
          headers: typeof this.getHeaders === "function" ? this.getHeaders() : {}
        }
      }
    });
}
function publishResponseFinish(response, socket, isDetached) {
  if (isDetached)
    response.socket = socket;
  try {
    onResponseFinishChannel.publish({ request: response.req, response, socket, server: socket?.server });
  } finally {
    if (isDetached)
      response.socket = null;
  }
}
function emitResponseFinish() {
  let req = this.req, detachedFrom = this[kDetachedFrom], socket = detachedFrom ?? this.req?.socket ?? this.socket;
  if (socket != null && !Object.hasOwn(socket, kHandedOff))
    socket = this[kSocket];
  if (onResponseFinishChannel.hasSubscribers)
    publishResponseFinish(this, socket, detachedFrom !== void 0);
  if (req && !req._consuming && !req._readableState?.resumeScheduled)
    req._dump();
  let parser = socket?.parser;
  if (parser != null && parser.incoming === req && (req.readableEnded || req.destroyed))
    parser.incoming = null;
  if (onResponseFinishHandleSocket(socket?.server, socket, this), detachedFrom !== void 0)
    return;
  if (socket != null)
    this.detachSocket(socket);
  startNextResponse(socket);
}
function onResponseFinishHandleSocket(server, socket, res) {
  if (res._last) {
    socket?.destroySoon();
    return;
  }
  if (!socket || socket.destroyed)
    return;
  let inFlight = socket._httpMessage;
  if (inFlight && inFlight !== res)
    return;
  let state = socket[kConnectionState];
  if (state !== void 0 && (state.outgoing.length !== 0 || socket[kHandedOff]))
    return;
  let total = keepAliveIdleTimeout(server);
  if (total) {
    socket[kLastResponseWrite] = timerClockMs();
    let timer = socket[kTimeout];
    if (timer != null && !timer._destroyed && timer._idleTimeout === total)
      socket.timeout = total;
    else
      socket.setTimeout(total);
    socket[kKeepAliveTimeoutSet] = !0;
  }
}
function onSocketCloseStopParsing() {
  this[kHandle]?.stopParsing?.();
}
function markResponseEndedNT(res) {
  res._ended = !0;
}
var DISPATCH_CONN_CLOSE = 1, DISPATCH_CONN_UPGRADE = 2, DISPATCH_HAS_UPGRADE = 4, DISPATCH_HAS_HOST = 8, DISPATCH_HAS_EXPECT = 16, DISPATCH_EXPECT_CONTINUE = 32, DISPATCH_HAS_CONTENT_LENGTH = 64, DISPATCH_HAS_TRANSFER_ENCODING = 128;
function shouldKeepAliveForConnection(req, connection) {
  if (!req)
    return !0;
  if (req.httpVersionMajor === 1 && req.httpVersionMinor === 0)
    return !1;
  return !(typeof connection === "string" && RE_CONN_CLOSE.test(connection));
}
function requestShouldKeepAlive(req) {
  if (!req)
    return !0;
  let cached = req[kReqShouldKeepAlive];
  if (cached !== void 0)
    return cached;
  return req[kReqShouldKeepAlive] = shouldKeepAliveForConnection(req, req.headers.connection);
}
Object.defineProperty(ServerResponse.prototype, "headers", {
  get() {
    return this.getHeaders();
  },
  set(value) {
    if (this._header)
      throw $ERR_HTTP_HEADERS_SENT("set");
    if (this[kOutHeaders] = null, !value)
      return;
    if ($isArray(value))
      for (let { 0: key, 1: val } of value)
        this.appendHeader(key, snapshotHeaderValue(val));
    else if (typeof value.entries === "function")
      for (let { 0: key, 1: val } of value.entries())
        this.appendHeader(key, snapshotHeaderValue(val));
    else {
      let keys = ObjectKeys(value);
      for (let i = 0;i < keys.length; i++)
        this.setHeader(keys[i], value[keys[i]]);
    }
  }
});
Object.defineProperty(ServerResponse.prototype, "socket", {
  get() {
    let socket = this[fakeSocketSymbol];
    return socket !== void 0 ? socket : this[fakeSocketSymbol] = new FakeSocket(this);
  },
  set(value) {
    this[fakeSocketSymbol] = value ?? void 0, outgoingSocketSetter.call(this, value);
  }
});
Object.defineProperty(ServerResponse.prototype, "connection", {
  get() {
    return this.socket;
  },
  set(value) {
    this.socket = value;
  }
});
Object.defineProperty(ServerResponse.prototype, "writableCorked", {
  get() {
    let handle = this[kHandle];
    if (!handle || holdsOutput(handle))
      return outgoingWritableCorked.call(this);
    return this.socket?.writableCorked ?? 0;
  },
  set(_value) {}
});
ServerResponse.prototype.cork = function cork() {
  let handle = this[kHandle];
  if (!handle || holdsOutput(handle))
    return OutgoingMessagePrototype.cork.call(this);
  this.socket?.cork();
};
ServerResponse.prototype.uncork = function uncork() {
  if (!this[kHandle] || outgoingWritableCorked.call(this) > 0)
    return OutgoingMessagePrototype.uncork.call(this);
  this.socket?.uncork();
};
function holdsOutput(handle) {
  return (handle.flags & NodeHTTPResponseFlags.holds) !== 0;
}
function countHeldOutput(res, handle) {
  let size = handle.bufferedAmount;
  res._onPendingData(size - res.outputSize), res.outputSize = size;
}
function afterHeldWrite(res, handle, callback) {
  if (typeof callback === "function")
    res[kPendingCallbacks].push(callback);
  return handle.onwritable ??= onHeldWritesSent.bind(res), countHeldOutput(res, handle), res.outputSize < res[kHighWaterMark];
}
function onHeldWritesSent() {
  if (this[kNeedDrain])
    process.nextTick(emitOwedDrainNT, this);
  this._callPendingCallbacks();
}
function emitOwedDrainNT(res) {
  if (!res[kNeedDrain])
    return;
  if (res[kNeedDrain] = !1, !res.destroyed && !res.finished)
    res.emit("drain");
}
function failHeldCallbacks(res, error) {
  let callback = res[kPendingFinish];
  if (res[kPendingFinish] = void 0, callback)
    res[kPendingCallbacks].push(callback);
  failPendingWriteCallbacks(res, error);
}
ServerResponse.prototype._ended = !1;
var kPendingFinish = Symbol("kPendingFinish");
ServerResponse.prototype[kPendingFinish] = void 0;
ServerResponse.prototype._writeRaw = function(chunk, encoding, callback) {
  let handle = this[kHandle];
  if (!handle)
    return OutgoingMessagePrototype._writeRaw.apply(this, arguments);
  return handle.writeInformational(chunk, encoding), afterHeadWrite(this, handle, callback);
};
function afterHeadWrite(res, handle, callback) {
  if (holdsOutput(handle))
    return afterHeldWrite(res, handle, callback);
  if (noteResponseWrite(res), typeof callback === "function")
    process.nextTick(callback);
  return !0;
}
ServerResponse.prototype.writeEarlyHints = function(hints, cb) {
  if (validateObject(hints, "hints"), hints.link === null || hints.link === void 0)
    return;
  let link = validateLinkHeaderValue(hints.link);
  if (link.length === 0)
    return;
  if (checkInvalidHeaderChar(link))
    throw $ERR_INVALID_CHAR("header content", "Link");
  let headers = { __proto__: null, Link: link }, keys = ObjectKeys(hints);
  for (let i = 0;i < keys.length; i++) {
    let key = keys[i];
    if (key !== "link")
      headers[key] = hints[key];
  }
  this.writeInformation(103, headers, cb);
};
function processInformationHeader(name, value) {
  return validateHeaderName(name), validateHeaderValue(name, value), `${name}: ${value}\r
`;
}
ServerResponse.prototype.writeInformation = function writeInformation(statusCode, headers, cb) {
  if (this.headersSent)
    throw $ERR_HTTP_HEADERS_SENT("write");
  if (validateInteger(statusCode, "statusCode", 100, 199), statusCode === 101)
    throw $ERR_HTTP_INVALID_STATUS_CODE(statusCode);
  let statusMessage = STATUS_CODES[statusCode] || "unknown", head = `HTTP/1.1 ${statusCode} ${statusMessage}\r
`;
  if (headers !== void 0 && headers !== null)
    if ($isArray(headers)) {
      let headersLength = headers.length;
      if (headersLength && $isArray(headers[0]))
        for (let i = 0;i < headersLength; i++) {
          let entry = headers[i];
          head += processInformationHeader(entry[0], entry[1]);
        }
      else {
        if (headersLength % 2 !== 0)
          throw $ERR_INVALID_ARG_VALUE("headers", headers);
        for (let i = 0;i < headersLength; i += 2)
          head += processInformationHeader(headers[i], headers[i + 1]);
      }
    } else {
      validateObject(headers, "headers");
      let keys = ObjectKeys(headers);
      for (let i = 0;i < keys.length; i++) {
        let key = keys[i];
        head += processInformationHeader(key, headers[key]);
      }
    }
  return head += `\r
`, this._writeRaw(head, "ascii", cb);
};
ServerResponse.prototype.writeProcessing = function(cb) {
  return this.writeInformation(102, null, cb);
};
ServerResponse.prototype.writeContinue = function(cb) {
  if (this.headersSent)
    throw $ERR_HTTP_HEADERS_SENT("write");
  let handle = this[kHandle];
  if (!handle) {
    this.writeInformation(100, null, cb), this._sent100 = !0;
    return;
  }
  handle.writeContinue(), this._sent100 = !0, afterHeadWrite(this, handle, cb);
};
function toOutgoingChunk(res, chunk) {
  if (typeof chunk === "string" || typeof chunk === "function" || chunk == null)
    return chunk;
  if (!res._header)
    updateHasBody(res, res.statusCode);
  if (!res._hasBody)
    return "";
  if (ArrayBufferIsView(chunk))
    return chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength);
  let { isAnyArrayBuffer, isStringObject } = require("util/types");
  if (isAnyArrayBuffer(chunk))
    return new Uint8Array(chunk);
  return isStringObject(chunk) ? `${chunk}` : chunk;
}
ServerResponse.prototype.end = function(chunk, encoding, callback) {
  let handle = this[kHandle];
  if (!handle || this.finished)
    return OutgoingMessagePrototype.end.call(this, toOutgoingChunk(this, chunk), encoding, callback);
  if ($isCallable(chunk))
    callback = chunk, chunk = void 0, encoding = void 0;
  else if ($isCallable(encoding))
    callback = encoding, encoding = void 0;
  else if (!$isCallable(callback))
    callback = void 0;
  let droppedChunk = !!chunk && this.destroyed;
  if (droppedChunk)
    chunk = void 0;
  if (!this._header)
    validateImplicitHead(this);
  if (chunk && !this._hasBody)
    if (this[kRejectNonStandardBodyWrites])
      throw $ERR_HTTP_BODY_NOT_ALLOWED();
    else
      chunk = void 0;
  let trailer = this._trailer;
  if (trailer && this._hasBody && willBeChunked(this))
    handle.setTrailers(trailer);
  if (!droppedChunk)
    callWriteHeadIfObservable(this, !0);
  let flags = handle.flags;
  if (flags & NodeHTTPResponseFlags.closed_or_completed) {
    if (!droppedChunk || this._header)
      this._header = " ", this._headerSent = !0;
    return this.finished = !0, process.nextTick(markResponseEndedNT, this), this.emit("prefinish"), this;
  }
  let draining = !1, isQueued = !1;
  if (!this._headerSent) {
    let renderedHeaders = renderNativeHeaders(this), contentLength;
    try {
      contentLength = handle.writeHeadAndEnd(this[kSnapshotStatusCode] ?? this.statusCode, this[kSnapshotStatusMessage] ?? this.statusMessage, renderedHeaders, chunk, encoding, strictContentLength(this, !0, !0), renderedAutoHeaders, renderedKeepAliveSecs);
    } finally {
      releaseRenderedHeaders(renderedHeaders);
    }
    if (this._headerSent = !0, contentLength < 0)
      draining = !0, contentLength = -contentLength - 1;
    this._contentLength = contentLength;
  } else if (!(!chunk && flags & NodeHTTPResponseFlags.ended) && !(flags & NodeHTTPResponseFlags.socket_closed))
    isQueued = handle.bufferedAmount > 0, draining = handle.end(chunk, encoding, void 0, strictContentLength(this, !0, !0)) < 0;
  if (this._header = " ", !(isQueued && draining))
    noteResponseWrite(this);
  let socket = this[kSocket], socketWritableState = socket?._writableState;
  if (socketWritableState?.corked)
    socketWritableState.corked = 1, socket.uncork();
  if (this.finished = !0, process.nextTick(markResponseEndedNT, this), draining && holdsOutput(handle))
    countHeldOutput(this, handle);
  else
    this.emit("prefinish");
  if (draining)
    this[kPendingFinish] = callback ?? null, handle.onwritable = flushPendingFinish.bind(this);
  else
    queueResponseFinished(this, callback);
  return this;
};
function queueResponseFinished(res, callback) {
  res._callPendingCallbacks(), process.nextTick(emitResponseFinished, res, callback);
}
function emitResponseFinished(res, callback) {
  if (process.nextTick(emitCloseNT, res), res.emit("finish"), callback)
    try {
      callback();
    } catch (err) {
      res.emit("error", err);
    }
}
function flushPendingFinish() {
  let callback = this[kPendingFinish];
  if (callback === void 0)
    return;
  this[kPendingFinish] = void 0, noteResponseDrain(this), queueResponseFinished(this, callback);
}
ServerResponse.prototype.write = function(chunk, encoding, callback) {
  let handle = this[kHandle];
  if (!handle || this.finished || this.destroyed) {
    if (handle !== void 0)
      chunk ??= "";
    return OutgoingMessagePrototype.write.call(this, toOutgoingChunk(this, chunk), encoding, callback);
  }
  if ($isCallable(chunk))
    callback = chunk, chunk = void 0, encoding = void 0;
  else if ($isCallable(encoding))
    callback = encoding, encoding = void 0;
  else if (!$isCallable(callback))
    callback = void 0;
  let hadHeader = !!this._header;
  if (callWriteHeadIfObservable(this), !this._header)
    validateImplicitHead(this);
  let flags = handle.flags;
  if (flags & NodeHTTPResponseFlags.closed_or_completed) {
    if (callback)
      this[kPendingCallbacks].push(callback), failPendingWriteCallbacks(this, this[kSocket]?.errored);
    return !1;
  }
  if (!this._hasBody) {
    if ((chunk || chunk === "") && this[kRejectNonStandardBodyWrites])
      throw $ERR_HTTP_BODY_NOT_ALLOWED();
    if (this._implicitHeader(), callback)
      process.nextTick(callback);
    return !0;
  }
  if (writeToHandle(this, handle, chunk, encoding, strictContentLength(this, hadHeader, !1)) < 0) {
    if (flags & NodeHTTPResponseFlags.holds) {
      let takesMore = afterHeldWrite(this, handle, callback);
      if (!takesMore)
        this[kNeedDrain] = !0;
      return takesMore;
    }
    if (handle.onwritable = allowWritesToContinue.bind(this), callback)
      this[kPendingCallbacks].push(callback);
    return !1;
  }
  if (noteResponseWrite(this), this._callPendingCallbacks(), callback) {
    if (handle.flushHeaders(), handle.bufferedAmount > 0)
      return this[kPendingCallbacks].push(callback), handle.onwritable = allowWritesToContinue.bind(this), !1;
    process.nextTick(callback);
  }
  let written = 0;
  if (chunk) {
    if (written = typeof chunk === "string" ? Buffer.byteLength(chunk, encoding) : chunk.length, written > 0 && this.getHeader("content-length") === void 0)
      written += written.toString(16).length + 4;
  }
  if (written > 0)
    this[kBytesBuffered] = (this[kBytesBuffered] ?? 0) + written, scheduleWriteAccountingFlush(this);
  let buffered = this[kBytesBuffered];
  return !buffered || buffered < this.writableHighWaterMark;
};
var kBytesBuffered = Symbol("kBytesBuffered"), kAccountingFlushScheduled = Symbol("kAccountingFlushScheduled");
function flushWriteAccountingNT(res) {
  res[kAccountingFlushScheduled] = !1;
  let needsDrain = (res[kBytesBuffered] ?? 0) >= res.writableHighWaterMark;
  if (res[kBytesBuffered] = 0, !needsDrain || res.destroyed || res.finished)
    return;
  let handle = res[kHandle];
  if (handle?.bufferedAmount > 0) {
    handle.onwritable ??= allowWritesToContinue.bind(res);
    return;
  }
  res.emit("drain");
}
function scheduleWriteAccountingFlush(res) {
  if (res[kAccountingFlushScheduled])
    return;
  res[kAccountingFlushScheduled] = !0, process.nextTick(flushWriteAccountingNT, res);
}
ServerResponse.prototype._callPendingCallbacks = function() {
  let originalLength = this[kPendingCallbacks].length;
  for (let i = 0;i < originalLength; ++i)
    process.nextTick(this[kPendingCallbacks][i]);
  if (this[kPendingCallbacks].length == originalLength)
    this[kPendingCallbacks] = [];
  else
    this[kPendingCallbacks].splice(0, originalLength);
};
ServerResponse.prototype.detachSocket = function(socket) {
  if (socket && socket._httpMessage === this) {
    if (socket[kCloseCallback])
      socket[kCloseCallback] = void 0;
    if (socket.removeListener("close", onServerResponseClose), socket._httpMessage = null, this.destroyed && socket.destroyed)
      socket[kDetachedWhileClosing] = this;
  }
  this.socket = null;
};
ServerResponse.prototype._implicitHeader = function() {
  if (this._header)
    return;
  if (this.writeHead === OriginalWriteHeadFn)
    writeHead(this, this.statusCode, void 0, void 0, !1);
  else
    this.writeHead(this.statusCode);
};
var outgoingWritableCorked = Object.getOwnPropertyDescriptor(OutgoingMessagePrototype, "writableCorked").get, outgoingWritableNeedDrain = Object.getOwnPropertyDescriptor(OutgoingMessagePrototype, "writableNeedDrain").get, outgoingWritableFinished = Object.getOwnPropertyDescriptor(OutgoingMessagePrototype, "writableFinished").get, outgoingWritableLength = Object.getOwnPropertyDescriptor(OutgoingMessagePrototype, "writableLength").get;
Object.defineProperty(ServerResponse.prototype, "writableNeedDrain", {
  get() {
    let handle = this[kHandle];
    if (!handle || holdsOutput(handle))
      return outgoingWritableNeedDrain.call(this);
    if (this.destroyed || this.finished)
      return !1;
    return handle.bufferedAmount !== 0 || handle.onwritable !== void 0 || (this[kBytesBuffered] ?? 0) >= this.writableHighWaterMark;
  }
});
Object.defineProperty(ServerResponse.prototype, "writableFinished", {
  get() {
    let handle = this[kHandle];
    if (!handle)
      return outgoingWritableFinished.call(this);
    return !!(this.finished && (handle.finished || handle.flags & NodeHTTPResponseFlags.closed_or_completed));
  }
});
Object.defineProperty(ServerResponse.prototype, "writableLength", {
  get() {
    let handle = this[kHandle];
    if (!handle)
      return outgoingWritableLength.call(this);
    if (this.writableFinished)
      return 0;
    return (this[kBytesBuffered] ?? 0) + handle.bufferedAmount;
  }
});
ServerResponse.prototype._send = function(data, encoding, callback, _byteLength) {
  let handle = this[kHandle];
  if (!handle)
    return OutgoingMessagePrototype._send.apply(this, arguments);
  if (typeof encoding === "function")
    callback = encoding, encoding = null;
  let hadHeader = !!this._header;
  if (!hadHeader)
    validateImplicitHead(this);
  if (writeToHandle(this, handle, data, encoding, strictContentLength(this, hadHeader, !1)) >= 0)
    return;
  if (holdsOutput(handle))
    afterHeldWrite(this, handle, callback);
  else if (callback)
    handle.onwritable = callback;
};
function writeToHandle(res, handle, chunk, encoding, strict) {
  if (res._headerSent)
    return handle.write(chunk, encoding, void 0, strict);
  let renderedHeaders = renderNativeHeaders(res), result;
  try {
    result = handle.writeHeadAndWrite(res[kSnapshotStatusCode] ?? res.statusCode, res[kSnapshotStatusMessage] ?? res.statusMessage, renderedHeaders, chunk, encoding, void 0, strict, renderedAutoHeaders, renderedKeepAliveSecs);
  } finally {
    releaseRenderedHeaders(renderedHeaders);
  }
  return res._header = " ", res._headerSent = !0, result;
}
var kSnapshotStatusCode = Symbol("kSnapshotStatusCode"), kSnapshotStatusMessage = Symbol("kSnapshotStatusMessage"), kFramingFrozenChunked = Symbol("kFramingFrozenChunked"), kImplicitHeaderFromEnd = Symbol("kImplicitHeaderFromEnd");
ServerResponse.prototype.writeHead = function(statusCode, statusMessage, headers) {
  return writeHead(this, statusCode, statusMessage, headers, !0);
};
function statusLine(statusCode, statusMessage) {
  let reason = `${statusMessage}`;
  if (checkInvalidHeaderChar(reason))
    throw $ERR_INVALID_CHAR("statusMessage");
  return `HTTP/1.1 ${statusCode | 0} ${reason}\r
`;
}
function writeHead(self, statusCode, statusMessage, headers, explicit) {
  if (self._header)
    throw $ERR_HTTP_HEADERS_SENT("writeHead");
  if (_writeHead(statusCode, statusMessage, headers, self, explicit), self[kSnapshotStatusCode] = self.statusCode, self[kSnapshotStatusMessage] = self.statusMessage, !self[kImplicitHeaderFromEnd] && !self.hasHeader("content-length") && !self.hasHeader("transfer-encoding"))
    self[kFramingFrozenChunked] = !0;
  if (self[kHandle])
    self._header = " ";
  else {
    if (self._expect_continue && !self._sent100)
      self.shouldKeepAlive = !1;
    let endsAtClose = bodyEndsAtClose(self);
    if (endsAtClose)
      self.shouldKeepAlive = !1;
    if (self._storeHeader(statusLine(self.statusCode, self.statusMessage), self[kOutHeaders], !0), endsAtClose)
      self._last = !0;
  }
  return self;
}
ServerResponse.prototype.assignSocket = function(socket) {
  if (socket._httpMessage)
    throw $ERR_HTTP_SOCKET_ASSIGNED();
  socket._httpMessage = this, socket.on("close", onServerResponseClose), this.socket = socket, this.emit("socket", socket), this._flush();
};
ServerResponse.prototype.destroy = function(err) {
  if (this.destroyed)
    return this;
  let handle = this[kHandle];
  if (this.destroyed = !0, this[kErrored] = err, handle)
    handle.abort();
  let socket = this[kSocket];
  if (socket)
    socket.destroy(err);
  else
    process.nextTick(emitCloseNT, this);
  return this;
};
ServerResponse.prototype.emit = function(event) {
  if (event === "close") {
    let callback = this[kPendingFinish];
    if (callback !== void 0) {
      if (holdsOutput(this[kHandle]))
        return failHeldCallbacks(this, void 0), process.nextTick(emitClose, this), !1;
      return this[kPendingFinish] = void 0, this._closed = !0, this._callPendingCallbacks(), process.nextTick(emitResponseFinishedThenClose, this, callback), !1;
    }
    let callbacks = this[kPendingCallbacks];
    if (callbacks !== void 0) {
      let pending = callbacks.length !== 0;
      if (pending)
        failPendingWriteCallbacks(this, void 0);
      if (this[kFailHeldWrites]() || pending)
        return process.nextTick(emitClose, this), !1;
    }
    callCloseCallback(this);
  }
  return Stream.prototype.emit.apply(this, arguments);
};
function emitClose(res) {
  res.emit("close");
}
function emitResponseFinishedThenClose(res, callback) {
  emitResponseFinished(res, callback), res.emit("close");
}
ServerResponse.prototype.flushHeaders = function() {
  let handle = this[kHandle];
  if (!this._header)
    if (this._implicitHeader === OriginalImplicitHeadFn)
      this.writeHead(this.statusCode);
    else
      this._implicitHeader();
  if (!handle)
    return OutgoingMessagePrototype.flushHeaders.call(this);
  if (this._headerSent)
    return;
  if (this[kImplicitHeaderFromEnd])
    return;
  if (this._headerSent = !0, handle.flags & NodeHTTPResponseFlags.closed_or_completed)
    return;
  let renderedHeaders;
  try {
    renderedHeaders = renderNativeHeaders(this), handle.writeHead(this[kSnapshotStatusCode] ?? this.statusCode, this[kSnapshotStatusMessage] ?? this.statusMessage, renderedHeaders, renderedAutoHeaders, renderedKeepAliveSecs);
  } catch (err) {
    throw this._headerSent = !1, err;
  } finally {
    releaseRenderedHeaders(renderedHeaders);
  }
  handle.flushHeaders(), afterHeadWrite(this, handle, void 0);
};
function updateHasBody(response, statusCode) {
  if (statusCode === 204 || statusCode === 304 || statusCode >= 100 && statusCode <= 199)
    response._hasBody = !1;
}
var OriginalWriteHeadFn, OriginalImplicitHeadFn;
function callWriteHeadIfObservable(self, fromEnd) {
  if (!self._header && !(self.writeHead === OriginalWriteHeadFn && self._implicitHeader === OriginalImplicitHeadFn)) {
    if (fromEnd)
      self[kImplicitHeaderFromEnd] = !0;
    try {
      self.writeHead(self.statusCode, self.statusMessage);
    } finally {
      if (fromEnd)
        self[kImplicitHeaderFromEnd] = !1;
    }
  }
}
function noteResponseWrite(res) {
  let socket = res[kSocket];
  if (socket?.timeout && !socket.writableEnded)
    noteResponseBytesSent(socket);
}
function noteResponseDrain(res) {
  let socket = res[kSocket];
  if (socket?.timeout)
    noteResponseBytesSent(socket);
}
function noteResponseBytesSent(socket) {
  if (socket[kLastResponseWrite] === void 0)
    socket._unrefTimer();
  socket[kLastResponseWrite] = timerClockMs();
}
function allowWritesToContinue() {
  noteResponseDrain(this), this._callPendingCallbacks(), this[kNeedDrain] = !1, this.emit("drain");
}
function failPendingWriteCallbacks(res, error) {
  let callbacks = res[kPendingCallbacks], length = callbacks?.length ?? 0;
  if (length === 0)
    return;
  res[kPendingCallbacks] = [];
  let failure = error ?? $ERR_STREAM_DESTROYED("write");
  for (let i = 0;i < length; i++)
    process.nextTick(callbacks[i], failure);
}
OriginalWriteHeadFn = ServerResponse.prototype.writeHead;
OriginalImplicitHeadFn = ServerResponse.prototype._implicitHeader;
function defaultShouldUpgradeCallback() {
  return this.listenerCount("upgrade") > 0;
}
function storeHTTPOptions(options) {
  this[kIncomingMessage] = options.IncomingMessage || IncomingMessage, this[kServerResponse] = options.ServerResponse || ServerResponse;
  let maxHeaderSize = options.maxHeaderSize;
  if (maxHeaderSize !== void 0)
    validateInteger(maxHeaderSize, "maxHeaderSize", 0);
  this.maxHeaderSize = maxHeaderSize;
  let insecureHTTPParser = options.insecureHTTPParser;
  if (insecureHTTPParser !== void 0)
    validateBoolean(insecureHTTPParser, "options.insecureHTTPParser");
  this.insecureHTTPParser = insecureHTTPParser;
  let httpValidation = options.httpValidation;
  if (httpValidation !== void 0) {
    if (validateOneOf(httpValidation, "options.httpValidation", ["strict", "relaxed", "insecure"]), insecureHTTPParser !== void 0)
      throw $ERR_INVALID_ARG_VALUE("options.httpValidation", httpValidation, "cannot be used with options.insecureHTTPParser");
    this.httpValidation = httpValidation;
  }
  let requestTimeout = options.requestTimeout;
  if (requestTimeout !== void 0)
    validateInteger(requestTimeout, "requestTimeout", 0), this.requestTimeout = requestTimeout;
  else
    this.requestTimeout = 300000;
  let headersTimeout = options.headersTimeout;
  if (headersTimeout !== void 0)
    validateInteger(headersTimeout, "headersTimeout", 0), this.headersTimeout = headersTimeout;
  else
    this.headersTimeout = MathMin(60000, this.requestTimeout);
  if (this.requestTimeout > 0 && this.headersTimeout > 0 && this.headersTimeout > this.requestTimeout)
    throw $ERR_OUT_OF_RANGE("headersTimeout", "<= requestTimeout", headersTimeout);
  let keepAliveTimeout = options.keepAliveTimeout;
  if (keepAliveTimeout !== void 0)
    validateInteger(keepAliveTimeout, "keepAliveTimeout", 0), this.keepAliveTimeout = keepAliveTimeout;
  else
    this.keepAliveTimeout = 5000;
  let keepAliveTimeoutBuffer = options.keepAliveTimeoutBuffer;
  if (keepAliveTimeoutBuffer !== void 0)
    validateInteger(keepAliveTimeoutBuffer, "keepAliveTimeoutBuffer", 0), this.keepAliveTimeoutBuffer = keepAliveTimeoutBuffer;
  else
    this.keepAliveTimeoutBuffer = 1000;
  let connectionsCheckingInterval = options.connectionsCheckingInterval;
  if (connectionsCheckingInterval !== void 0)
    validateInteger(connectionsCheckingInterval, "connectionsCheckingInterval", 0), this.connectionsCheckingInterval = connectionsCheckingInterval;
  else
    this.connectionsCheckingInterval = 30000;
  let requireHostHeader = options.requireHostHeader;
  if (requireHostHeader !== void 0)
    validateBoolean(requireHostHeader, "options.requireHostHeader"), this.requireHostHeader = requireHostHeader;
  else
    this.requireHostHeader = !0;
  let joinDuplicateHeaders = options.joinDuplicateHeaders;
  if (joinDuplicateHeaders !== void 0)
    validateBoolean(joinDuplicateHeaders, "options.joinDuplicateHeaders");
  this.joinDuplicateHeaders = joinDuplicateHeaders;
  let shouldUpgradeCallback = options.shouldUpgradeCallback;
  if (shouldUpgradeCallback !== void 0)
    validateFunction(shouldUpgradeCallback, "options.shouldUpgradeCallback"), this.shouldUpgradeCallback = shouldUpgradeCallback;
  else
    this.shouldUpgradeCallback = defaultShouldUpgradeCallback;
  let rejectNonStandardBodyWrites = options.rejectNonStandardBodyWrites;
  if (rejectNonStandardBodyWrites !== void 0)
    validateBoolean(rejectNonStandardBodyWrites, "options.rejectNonStandardBodyWrites"), this.rejectNonStandardBodyWrites = rejectNonStandardBodyWrites;
  else
    this.rejectNonStandardBodyWrites = !1;
  let optimizeEmptyRequests = options.optimizeEmptyRequests;
  if (optimizeEmptyRequests !== void 0)
    validateBoolean(optimizeEmptyRequests, "options.optimizeEmptyRequests");
  this[kOptimizeEmptyRequests] = optimizeEmptyRequests || !1;
}
var serverPrototypeDescriptors = Object.create(null);
for (let key of Reflect.ownKeys(Server.prototype)) {
  if (key === "constructor")
    continue;
  serverPrototypeDescriptors[key] = { __proto__: null, ...Object.getOwnPropertyDescriptor(Server.prototype, key) };
}
httpServerParts.initHttpServer = initHttpServer;
httpServerParts.serverPrototypeDescriptors = serverPrototypeDescriptors;
var in_default = {
  Server,
  ServerResponse,
  setupConnectionsTracking,
  storeHTTPOptions,
  _connectionListener: connectionListener,
  httpServerPreClose,
  kConnectionsCheckingInterval
};
module.exports = in_default;

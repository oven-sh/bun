// From Bun's src/js/internal/http by tools/port-node.ts
"use strict";
const { $ERR_PROXY_INVALID_CONFIG, $isCallable, $natives } = require("internal/net-natives");
var { isIPv4 } = require("internal/bun/net/isIP"), { drainMicrotasks } = $natives.createNodeHTTPInternalBinding, abortedSymbol = Symbol("aborted"), eofInProgress = Symbol("eofInProgress"), fakeSocketSymbol = Symbol("fakeSocket"), isTlsSymbol = Symbol("is_tls"), kHandle = Symbol("handle"), kLeaveHttp = Symbol("kLeaveHttp"), kUpgradeStream = Symbol("kUpgradeStream"), noBodySymbol = Symbol("noBody"), tlsSymbol = Symbol("tls"), kAbortController = Symbol.for("kAbortController"), kInternalSocketData = Symbol.for("::bunternal::"), serverSymbol = Symbol.for("::bunternal::"), kPendingCallbacks = Symbol("pendingCallbacks"), kHeaderSource = Symbol("kHeaderSource"), kCloseCallback = Symbol("closeCallback"), httpServerParts = {}, NodeHTTPResponseAbortEvent;
((NodeHTTPResponseAbortEvent) => {
  NodeHTTPResponseAbortEvent[NodeHTTPResponseAbortEvent.none = 0] = "none";
  NodeHTTPResponseAbortEvent[NodeHTTPResponseAbortEvent.abort = 1] = "abort";
  NodeHTTPResponseAbortEvent[NodeHTTPResponseAbortEvent.timeout = 2] = "timeout";
  NodeHTTPResponseAbortEvent[NodeHTTPResponseAbortEvent.readParsed = 3] = "readParsed";
})(NodeHTTPResponseAbortEvent ||= {});
var NodeHTTPBodyReadState;
((NodeHTTPBodyReadState) => {
  NodeHTTPBodyReadState[NodeHTTPBodyReadState.none = 0] = "none";
  NodeHTTPBodyReadState[NodeHTTPBodyReadState.pending = 2] = "pending";
  NodeHTTPBodyReadState[NodeHTTPBodyReadState.done = 4] = "done";
  NodeHTTPBodyReadState[NodeHTTPBodyReadState.aborted = 8] = "aborted";
})(NodeHTTPBodyReadState ||= {});
var NodeHTTPResponseFlags;
((NodeHTTPResponseFlags) => {
  NodeHTTPResponseFlags[NodeHTTPResponseFlags.socket_closed = 1] = "socket_closed";
  NodeHTTPResponseFlags[NodeHTTPResponseFlags.request_has_completed = 2] = "request_has_completed";
  NodeHTTPResponseFlags[NodeHTTPResponseFlags.ended = 4] = "ended";
  NodeHTTPResponseFlags[NodeHTTPResponseFlags.holds = 64] = "holds";
  NodeHTTPResponseFlags[NodeHTTPResponseFlags.closed_or_completed = 3] = "closed_or_completed";
})(NodeHTTPResponseFlags ||= {});
function emitErrorNextTickIfErrorListenerNT(self, err, cb) {
  process.nextTick(emitErrorNextTickIfErrorListener, self, err, cb);
}
function emitErrorNextTickIfErrorListener(self, err, cb) {
  if ($isCallable(cb))
    if (self.listenerCount("error") == 0)
      cb();
    else
      cb(err);
}
function callCloseCallback(self) {
  if (self[kCloseCallback])
    self[kCloseCallback](), self[kCloseCallback] = void 0;
}
function emitCloseNT(self) {
  if (!self._closed)
    self.destroyed = !0, self._closed = !0, callCloseCallback(self), self.emit("close");
}
function emitEOFIncomingMessageOuter(self) {
  if (self.complete = !0, self[kHandle] !== void 0 && !self[noBodySymbol]) {
    let server = self.socket?.server, { calculateLenientFlags, HTTPParser } = require("_http_common"), rawTrailers = self[kHandle].takeRequestTrailers(server != null && calculateLenientFlags(server.httpValidation, server.insecureHTTPParser) !== HTTPParser.kLenientNone);
    if (rawTrailers !== void 0)
      self._addHeaderLines(rawTrailers, rawTrailers.length);
  }
  self.push(null);
  let socket = self.socket;
  if (socket != null) {
    let parser = socket.parser;
    if (parser != null && parser.incoming === self)
      process.nextTick(clearServerParserIncoming, parser, self);
  }
}
function clearServerParserIncoming(parser, req) {
  if (parser.incoming === req)
    parser.incoming = null;
}
function emitEOFIncomingMessage(self) {
  self[eofInProgress] = !0, process.nextTick(emitEOFIncomingMessageOuter, self);
}
function onDataIncomingMessage(chunk, isLast, aborted) {
  if (aborted === 1 /* abort */)
    return;
  let socket = this.socket;
  if (socket?.timeout)
    socket._unrefTimer?.();
  if (chunk && !this._dumped) {
    if (!this.push(chunk)) {
      let finSent = socket?.[kHandle]?.finSent === !0;
      if (this.upgrade)
        this[kHandle]?.pause();
      else if (finSent && !this._consuming)
        socket[kHandle].stopParsing();
      else if (socket && (finSent || !socket.writableEnded))
        socket.pause();
    }
  }
  if (isLast)
    try {
      emitEOFIncomingMessage(this);
    } catch (err) {
      throw this.destroy(err), err;
    } finally {
      if (!this.upgrade && socket && !socket._paused && socket.readable)
        socket.resume();
    }
}
var METHODS = [
  "ACL",
  "BIND",
  "CHECKOUT",
  "CONNECT",
  "COPY",
  "DELETE",
  "GET",
  "HEAD",
  "LINK",
  "LOCK",
  "M-SEARCH",
  "MERGE",
  "MKACTIVITY",
  "MKCALENDAR",
  "MKCOL",
  "MOVE",
  "NOTIFY",
  "OPTIONS",
  "PATCH",
  "POST",
  "PROPFIND",
  "PROPPATCH",
  "PURGE",
  "PUT",
  "QUERY",
  "REBIND",
  "REPORT",
  "SEARCH",
  "SOURCE",
  "SUBSCRIBE",
  "TRACE",
  "UNBIND",
  "UNLINK",
  "UNLOCK",
  "UNSUBSCRIBE"
], STATUS_CODES = {
  100: "Continue",
  101: "Switching Protocols",
  102: "Processing",
  103: "Early Hints",
  200: "OK",
  201: "Created",
  202: "Accepted",
  203: "Non-Authoritative Information",
  204: "No Content",
  205: "Reset Content",
  206: "Partial Content",
  207: "Multi-Status",
  208: "Already Reported",
  226: "IM Used",
  300: "Multiple Choices",
  301: "Moved Permanently",
  302: "Found",
  303: "See Other",
  304: "Not Modified",
  305: "Use Proxy",
  307: "Temporary Redirect",
  308: "Permanent Redirect",
  400: "Bad Request",
  401: "Unauthorized",
  402: "Payment Required",
  403: "Forbidden",
  404: "Not Found",
  405: "Method Not Allowed",
  406: "Not Acceptable",
  407: "Proxy Authentication Required",
  408: "Request Timeout",
  409: "Conflict",
  410: "Gone",
  411: "Length Required",
  412: "Precondition Failed",
  413: "Payload Too Large",
  414: "URI Too Long",
  415: "Unsupported Media Type",
  416: "Range Not Satisfiable",
  417: "Expectation Failed",
  418: "I'm a Teapot",
  421: "Misdirected Request",
  422: "Unprocessable Entity",
  423: "Locked",
  424: "Failed Dependency",
  425: "Too Early",
  426: "Upgrade Required",
  428: "Precondition Required",
  429: "Too Many Requests",
  431: "Request Header Fields Too Large",
  451: "Unavailable For Legal Reasons",
  500: "Internal Server Error",
  501: "Not Implemented",
  502: "Bad Gateway",
  503: "Service Unavailable",
  504: "Gateway Timeout",
  505: "HTTP Version Not Supported",
  506: "Variant Also Negotiates",
  507: "Insufficient Storage",
  508: "Loop Detected",
  509: "Bandwidth Limit Exceeded",
  510: "Not Extended",
  511: "Network Authentication Required"
}, setMaxHTTPHeaderSize = $natives.setMaxHTTPHeaderSize, getMaxHTTPHeaderSize = $natives.getMaxHTTPHeaderSize, RE_CONN_CLOSE = /(?:^|\W)close(?:$|\W)/i, kOutHeaders = Symbol("kOutHeaders"), kNeedDrain = Symbol("kNeedDrain"), kFinishesWithoutLastWrite = Symbol("kFinishesWithoutLastWrite"), kFailHeldWrites = Symbol("kFailHeldWrites"), kProxyConfig = Symbol("kProxyConfig"), kWaitForProxyTunnel = Symbol("kWaitForProxyTunnel"), kPerRequestCheckServerIdentity = Symbol("kPerRequestCheckServerIdentity"), utcCache, utcCacheSecond = -1;
function utcDate() {
  let now = Date.now(), second = Math.floor(now / 1000);
  if (second !== utcCacheSecond)
    utcCacheSecond = second, utcCache = new Date(now).toUTCString();
  return utcCache;
}
function ipToInt(ip) {
  let octets = ip.split("."), result = 0;
  for (let i = 0;i < octets.length; i++)
    result = (result << 8) + Number.parseInt(octets[i]);
  return result >>> 0;
}
function redactInvalidProxyUrl(proxyUrl) {
  proxyUrl = `${proxyUrl}`;
  let userinfoEnd = proxyUrl.lastIndexOf("@");
  if (userinfoEnd === -1)
    return proxyUrl;
  let scheme = /^[a-z][a-z0-9+.-]*:\/\//i.exec(proxyUrl);
  return (scheme === null ? "" : scheme[0]) + proxyUrl.slice(userinfoEnd + 1);
}

class ProxyConfig {
  href;
  protocol;
  auth;
  bypassList;
  proxyConnectionOptions;
  constructor(proxyUrl, noProxyList) {
    let parsedURL;
    try {
      parsedURL = new URL(proxyUrl);
    } catch {
      throw $ERR_PROXY_INVALID_CONFIG(`Invalid proxy URL: ${redactInvalidProxyUrl(proxyUrl)}`);
    }
    let { hostname, port, protocol, username, password } = parsedURL;
    if (username || password)
      parsedURL.username = "", parsedURL.password = "", this.href = parsedURL.href;
    else
      this.href = proxyUrl;
    if (this.protocol = protocol, username || password) {
      let auth = `${decodeURIComponent(username)}:${decodeURIComponent(password)}`;
      this.auth = `Basic ${Buffer.from(auth).toString("base64")}`;
    }
    if (noProxyList)
      this.bypassList = noProxyList.split(",").map((entry) => entry.trim().toLowerCase());
    else
      this.bypassList = [];
    this.proxyConnectionOptions = {
      host: hostname[0] === "[" ? hostname.slice(1, -1) : hostname,
      port: port ? Number(port) : protocol === "https:" ? 443 : 80
    };
  }
  shouldUseProxy(hostname, port) {
    let bypassList = this.bypassList;
    if (this.bypassList.length === 0)
      return !0;
    let host = hostname.toLowerCase(), hostWithPort = port ? `${host}:${port}` : host;
    for (let i = 0;i < bypassList.length; i++) {
      let entry = bypassList[i];
      if (entry === "*")
        return !1;
      if (entry === host || entry === hostWithPort)
        return !1;
      if (entry.startsWith(".")) {
        let suffix = entry.substring(1);
        if (host === suffix || host.endsWith(suffix) && host[host.length - suffix.length - 1] === ".")
          return !1;
      }
      if (entry.startsWith("*.") && host.endsWith(entry.substring(1)))
        return !1;
      if (entry.includes("-") && isIPv4(host)) {
        let { 0: startIP, 1: endIP } = entry.split("-");
        if (startIP = startIP.trim(), endIP = endIP.trim(), startIP && endIP && isIPv4(startIP) && isIPv4(endIP)) {
          let hostInt = ipToInt(host), startInt = ipToInt(startIP), endInt = ipToInt(endIP);
          if (hostInt >= startInt && hostInt <= endInt)
            return !1;
        }
      }
    }
    return !0;
  }
}
function parseProxyUrl(env, protocol) {
  let proxyUrl = protocol === "https:" ? env.https_proxy || env.HTTPS_PROXY : env.http_proxy || env.HTTP_PROXY;
  if (!proxyUrl)
    return null;
  if (proxyUrl.includes("\r") || proxyUrl.includes(`
`))
    throw $ERR_PROXY_INVALID_CONFIG(`Invalid proxy URL: ${redactInvalidProxyUrl(proxyUrl)}`);
  return proxyUrl;
}
function parseProxyConfigFromEnv(env, protocol) {
  if (protocol !== "http:" && protocol !== "https:")
    return null;
  let proxyUrl = parseProxyUrl(env, protocol);
  if (proxyUrl === null)
    return null;
  if (!proxyUrl.startsWith("http://") && !proxyUrl.startsWith("https://"))
    return null;
  return new ProxyConfig(proxyUrl, env.no_proxy || env.NO_PROXY);
}
function checkShouldUseProxy(proxyConfig, reqOptions) {
  if (!proxyConfig)
    return !1;
  if (reqOptions.socketPath)
    return !1;
  return proxyConfig.shouldUseProxy(reqOptions.host || "localhost", reqOptions.port);
}
module.exports = {
  METHODS,
  NodeHTTPBodyReadState,
  NodeHTTPResponseAbortEvent,
  NodeHTTPResponseFlags,
  RE_CONN_CLOSE,
  STATUS_CODES,
  abortedSymbol,
  callCloseCallback,
  checkShouldUseProxy,
  drainMicrotasks,
  emitCloseNT,
  emitEOFIncomingMessage,
  emitErrorNextTickIfErrorListenerNT,
  eofInProgress,
  fakeSocketSymbol,
  getMaxHTTPHeaderSize,
  httpServerParts,
  isTlsSymbol,
  kAbortController,
  kCloseCallback,
  kFailHeldWrites,
  kFinishesWithoutLastWrite,
  kHandle,
  kHeaderSource,
  kInternalSocketData,
  kLeaveHttp,
  kNeedDrain,
  kOutHeaders,
  kPendingCallbacks,
  kPerRequestCheckServerIdentity,
  kProxyConfig,
  kUpgradeStream,
  kWaitForProxyTunnel,
  noBodySymbol,
  onDataIncomingMessage,
  parseProxyConfigFromEnv,
  parseProxyUrl,
  redactInvalidProxyUrl,
  serverSymbol,
  setMaxHTTPHeaderSize,
  tlsSymbol,
  utcDate
};

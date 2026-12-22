// What the compiler reads in place of src/js/internal/http.ts, which `bun run` evaluates. The two do the same.
// Written against that file with the SHA-256 1ca0ac9f0975b414154cc131edc1795aae7cfc0bc64447aa16d25ec925f71693.
// When that file changes, bring the change here and write the new hash: test/internal/second-texts-of-modules.test.ts.

const { isIPv4 } = require("internal/net/isIP");
const { queueTick1, queueTick2 } = require("internal/process/next_tick_queue");

const { drainMicrotasks } = $cpp("NodeHTTP.cpp", "createNodeHTTPInternalBinding") as { drainMicrotasks: () => void };

const abortedSymbol = Symbol("aborted");
const fakeSocketSymbol = Symbol("fakeSocket");
const eofInProgress = Symbol("eofInProgress");
const isTlsSymbol = Symbol("is_tls");
const kHandle = Symbol("handle");
const kMadeOverHandle = Symbol("handle");
// http.Server.prototype method for the `ws` package: takes a connection out of HTTP.
const kLeaveHttp = Symbol("kLeaveHttp");
// On a server socket: the stream that 'upgrade' got in its place, while the body of the request is incomplete.
const kUpgradeStream = Symbol("kUpgradeStream");
const noBodySymbol = Symbol("noBody");
const tlsSymbol = Symbol("tls");
const kAbortController = Symbol.for("kAbortController");
const kInternalSocketData = Symbol.for("::bunternal::");
// One symbol under two names. Asked for twice, as in the other text: a test may have replaced Symbol.for.
const serverSymbol: typeof kInternalSocketData = Symbol.for("::bunternal::") as typeof kInternalSocketData;
const kPendingCallbacks = Symbol("pendingCallbacks");
// IncomingMessage slot for the request's native response. null if the request was parsed in JS.
const kHeaderSource = Symbol("kHeaderSource");
const kCloseCallback = Symbol("closeCallback");
const kCorked = Symbol("corked");
const kChunkedBuffer = Symbol("kChunkedBuffer");
const kChunkedLength = Symbol("kChunkedLength");
const kBytesWritten = Symbol("kBytesWritten");
const kLenientValidation = Symbol("kLenientValidation");
// Filled by node:_http_server at module initialization. node:https builds https.Server from these.
const httpServerParts: {
  initHttpServer?: (this: $Node.HttpServer, options?: any, callback?: any) => $Node.HttpServer;
  serverPrototypeDescriptors?: PropertyDescriptorMap;
} = {};
const requestRoad: {
  endsUnseen?: (request: $Node.IncomingMessage) => boolean;
  endUnseen?: (request: $Node.IncomingMessage) => void;
  beginUnseenDump?: (request: $Node.IncomingMessage) => void;
  staysUnseen?: (request: $Node.IncomingMessage) => boolean;
  continueDump?: (request: $Node.IncomingMessage, state: $Node.ReadableState) => void;
  queueDump?: (request: $Node.IncomingMessage, state: $Node.ReadableState) => void;
  mayDumpInPlace?: (request: $Node.IncomingMessage) => boolean;
  beginDump?: (request: $Node.IncomingMessage) => boolean;
  readsUnseen?: (request: $Node.IncomingMessage) => boolean;
  chainIsPlain?: () => boolean;
  readsDestroyedUnseen?: (socket: $Node.HttpSocket) => boolean;
  resumeUnlessFlowing?: (socket: $Node.HttpSocket, asksWhetherReadable: boolean) => void;
} = {};
const responseRoad: {
  IncomingMessage?: $Node.IncomingMessageConstructor;
  makeExchange?: (
    response: $Node.ServerResponse,
    connection: $Node.HttpServerSocket | null,
    events: $Node.HttpResponseEvents,
    requestState: $Node.ReadableState | null,
  ) => $Node.HttpExchange;
  storeHeader?: (exchange: $Node.HttpExchange, name: string, value: $Node.HttpHeaderValue) => void;
  storeOnMessageAsFirstHeaderDoes?: (
    message: $Node.OutgoingMessage,
    exchange: $Node.HttpExchange,
    name: string,
  ) => void;
  spillHeaders?: (exchange: $Node.HttpExchange) => void;
  spillHeadersReachedThrough?: (receiver: $Node.OutgoingMessage) => void;
  spillStateReachedThrough?: (receiver: $Node.OutgoingMessage) => void;
  hasHeaderUnderKey?: (
    exchange: $Node.HttpExchange,
    message: $Node.OutgoingMessage,
    key: string,
    bit: number,
  ) => boolean;
  flatHeadersOf?: (exchange: $Node.HttpExchange) => unknown[] | null;
  headerEntriesOf?: (exchange: $Node.HttpExchange | undefined) => unknown[] | null;
  pushRenderedHeader?: (
    flat: unknown[],
    message: $Node.OutgoingMessage,
    key: string,
    name: string,
    value: $Node.HttpHeaderValue,
  ) => void;
  outgoingSetHeader?: $Node.OutgoingMessage["setHeader"];
  noChunks?: (string | $Node.HttpChunk | $Node.HttpWriteCallback | null | undefined)[];
} = {};

export const enum NodeHTTPResponseAbortEvent {
  none = 0,
  abort = 1,
  timeout = 2,
  readParsed = 3,
}
export const enum NodeHTTPBodyReadState {
  none,
  pending = 1 << 1,
  /** The last chunk arrived, or the reader let go of the body. */
  done = 1 << 2,
  /** The connection closed before the last chunk. */
  aborted = 1 << 3,
}

// Must be kept in sync with NodeHTTPResponse.Flags
export const enum NodeHTTPResponseFlags {
  socket_closed = 1 << 0,
  request_has_completed = 1 << 1,
  ended = 1 << 2,
  /** The response waits behind an earlier one on its connection, and the handle holds what it's given. */
  holds = 1 << 6,

  closed_or_completed = socket_closed | request_has_completed,
}

function emitErrorNextTickIfErrorListenerNT(
  self: $Node.EventEmitter,
  err: Error | null | undefined,
  cb: $Node.ErrorCallback,
) {
  process.nextTick(emitErrorNextTickIfErrorListener, self, err, cb);
}

function emitErrorNextTickIfErrorListener(
  self: $Node.EventEmitter,
  err: Error | null | undefined,
  cb: $Node.ErrorCallback,
) {
  if ($isCallable(cb)) {
    // This is to keep backward compatible behavior.
    // An error is emitted only if there are listeners attached to the event.
    if (self.listenerCount("error") == 0) {
      cb();
    } else {
      cb(err);
    }
  }
}

function takeRequestTrailers(self: $Node.IncomingMessage) {
  // The lenient value bytes must match what the parser accepted on the wire, or a CTL byte in a trailer value would make the trailers vanish here.
  const server = self.socket?.server;
  const { calculateLenientFlags, HTTPParser } = require("node:_http_common");
  return self[kHandle]!.takeRequestTrailers(
    server != null &&
      calculateLenientFlags(server.httpValidation, server.insecureHTTPParser) !== HTTPParser.kLenientNone,
  );
}

function emitEOFIncomingMessageOuter(self: $Node.IncomingMessage) {
  self.complete = true;
  // node:http server: trailer fields received after a chunked request body
  // populate req.trailers/rawTrailers before 'end' is emitted, like Node's
  // parserOnMessageComplete. Native moved the section onto THIS request's
  // handle at its body fin, so pipelined requests can neither inherit nor
  // overwrite another request's trailers.
  // Trailers can only follow a chunked request body: a no-body request has
  // none, so skip the native call (and the socket/server option walk) for the
  // common GET/HEAD case.
  if (self[kHandle] !== undefined && !self[noBodySymbol]) {
    const rawTrailers = takeRequestTrailers(self);
    if (rawTrailers !== undefined) {
      ("unlikely");
      self._addHeaderLines(rawTrailers, rawTrailers.length);
    }
  }
  // The parser shim must not retain the request once it has ended. Node clears
  // parser.incoming on the tick after 'end' so 'end' listeners still see
  // `parser.incoming === req` (test-http-server-keepalive-end). push(null)
  // schedules 'end' via nextTick (endReadableNT); a second nextTick scheduled
  // here runs after that.
  self.push(null);
  const socket = self.socket;
  if (socket != null) {
    const parser = socket.parser;
    if (parser != null && parser.incoming === self) {
      queueTick2(clearServerParserIncoming, parser, self);
    }
  }
}
function clearServerParserIncoming(parser: $Node.HTTPParser | $Node.HttpServerParserShim, req: $Node.IncomingMessage) {
  if (parser.incoming === req) parser.incoming = null;
}
function emitEOFIncomingMessage(self: $Node.IncomingMessage) {
  self[eofInProgress] = true;
  queueTick1(emitEOFIncomingMessageOuter, self);
}

function onDataIncomingMessage(
  this: $Node.IncomingMessage,
  chunk: Buffer | undefined,
  isLast: boolean,
  aborted: NodeHTTPResponseAbortEvent,
) {
  if (aborted === NodeHTTPResponseAbortEvent.abort) {
    // The request is aborted from the socket's #onClose (like Node.js's
    // socketOnClose → abortIncoming), which the native close path always
    // reaches right after this callback; destroying here would drop the
    // ECONNRESET and emit req 'close' before res 'close'.
    return;
  }

  // Incoming request-body bytes are socket activity: push the connection's
  // inactivity timeout (socket.setTimeout / server.timeout) further out, like
  // Node.js does for reads on the socket.
  const socket = this.socket;
  if (socket?.timeout || socket?._parent) socket._unrefTimer?.();
  return takeBodyDataInFull(this, socket, chunk, isLast);
}

const takeBodyDataInFull = function onDataIncomingMessage(
  req: $Node.IncomingMessage,
  socket: $Node.IncomingMessage["socket"],
  chunk: Buffer | undefined,
  isLast: boolean,
) {
  if (chunk && !req._dumped) {
    if (!req.push(chunk)) {
      ("unlikely");
      // Like Node's parserOnBody: pause the connection once the buffer fills.
      // Upgrade-with-body routes through its own handle so the socket's flow
      // state stays with the upgrade listener; _read() balances it.
      const finSent = socket?.[kHandle]?.finSent === true;
      if (req.upgrade) req[kHandle]?.pause();
      // Nothing reads this body and a pause would hide the peer's FIN: uWS drops the later reads, so that FIN closes the connection.
      else if (finSent && !req._consuming) socket![kHandle]!.stopParsing();
      else if (socket && (finSent || !socket.writableEnded)) {
        socket.pause();
      }
    }
  }

  if (isLast) {
    try {
      emitEOFIncomingMessage(req);
    } catch (err) {
      // No read is left to end this request.
      req.destroy(err as Error);
      throw err;
    } finally {
      // Like Node's parserOnMessageComplete: a readStop above left the socket not flowing, which would swallow the next request's 'pause'.
      if (!req.upgrade && socket && !socket._paused && socket.readable) {
        if (socket.$resumeUnlessFlowing !== undefined) socket.$resumeUnlessFlowing(false);
        else {
          ("unlikely");
          socket.resume();
        }
      }
    }
  }
};

const METHODS = [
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
  "UNSUBSCRIBE",
];

const STATUS_CODES: Record<number, string | undefined> = {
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
  511: "Network Authentication Required",
};

const setMaxHTTPHeaderSize: (maxHeaderSize: number) => void = $bindgen(
  "node_http_binding.bind.ts",
  "setMaxHTTPHeaderSize",
);
const getMaxHTTPHeaderSize: () => number = $bindgen("node_http_binding.bind.ts", "getMaxHTTPHeaderSize");
const RE_CONN_CLOSE = /(?:^|\W)close(?:$|\W)/i;
const kOutHeaders = Symbol("kOutHeaders");
const kNeedDrain = Symbol("kNeedDrain");
const kWritableFinished = Symbol("kWritableFinished");
const kEndCallbacks = Symbol("kEndCallbacks");
const kFlushError = Symbol("kFlushError");

// As for a Writable: null once the message has finished, or else the error that kept it from being flushed.
function flushEndCallbacks(msg: $Node.OutgoingMessage, err: Error | null): void {
  if (err === null) msg[kWritableFinished] = true;
  else msg[kFlushError] = err;
  const callbacks = msg[kEndCallbacks];
  if (!callbacks) return;
  msg[kEndCallbacks] = null;
  for (let i = 0; i < callbacks.length; i++) callbacks[i](err);
}
const kFailHeldWrites = Symbol("kFailHeldWrites");
const kError = Symbol("kError");
const kErrored = Symbol("errored");
const kHighWaterMark = Symbol("kHighWaterMark");
const kSocket = Symbol("kSocket");
const kRejectNonStandardBodyWrites = Symbol("kRejectNonStandardBodyWrites");
const kUniqueHeaders = Symbol("kUniqueHeaders");
// Cache slot for the server dispatcher's keep-alive decision (stamped once per request in _http_server.ts); declared in the constructor of IncomingMessage so the stamp never shape-transitions the request.
const kReqShouldKeepAlive = Symbol("kReqShouldKeepAlive");
const kIncomingMessage = Symbol("IncomingMessage");
const kSkipPendingData = Symbol("SkipPendingData");
const kProxyConfig = Symbol("kProxyConfig");
const kWaitForProxyTunnel = Symbol("kWaitForProxyTunnel");
const kPerRequestCheckServerIdentity = Symbol("kPerRequestCheckServerIdentity");

// What the modules of `node:http` share, and the members of their classes whose keys are the symbols above.
declare global {
  namespace $Node {
    /** An object without a prototype that serves as a table. */
    type Dictionary<T> = { [key: string]: T } & { __proto__?: null };
    type HttpHeaderValue = number | string | (number | string)[];
    /** `kOutHeaders`: lowercased name -> the name as it was given, and the value. */
    type OutgoingHttpHeaders = Dictionary<[name: string, value: HttpHeaderValue]>;
    /** The forms in which `writeHead()` and its relatives take headers. */
    type HttpHeadersInit = Record<string, HttpHeaderValue> | string[] | [name: string, value: HttpHeaderValue][];
    type HttpWriteCallback = (error?: Error | null) => void;
    type HttpChunk = string | Buffer | Uint8Array;
    /** What waits for a socket to drain. The native response calls it with the offset it has written up to. */
    type HttpDrainCallback = ((offset: number) => void) | HttpWriteCallback;

    /** `socket.parser` of a connection that the native listener parses. */
    interface HttpServerParserShim {
      incoming: IncomingMessage | null;
      outgoing: null;
      socket: HttpServerSocket | null;
      /** False once a 'data' or 'readable' listener of the program gets every read ahead of the parser. */
      _consumed: boolean;
      [callback: number]: (() => void) | null;
      free(): void;
      close(): void;
      resume(): void;
    }

    /** A stream that carries HTTP messages, with what `node:http` keeps on it: a `net.Socket`, or a `Duplex` that was given to `node:http`. */
    interface HttpSocket extends Duplex {
      _httpMessage?: OutgoingMessage | null;
      parser?: HTTPParser | HttpServerParserShim | null;
      server?: HttpSocketServer | null;
      /** The server stopped reading: the responses that wait for their turn hold too many bytes. */
      _paused?: boolean;
      _hadError?: boolean;
      timeout?: number;
      setTimeout?(msecs: number, callback?: () => void): this | undefined;
      destroySoon?(): void;
      _unrefTimer?(): void;
      _parent?: Socket | null;
      /** The HTTP side of the connection, while the native listener parses it. */
      [kHandle]?: NodeHTTPServerSocket;
      [kCloseCallback]?: (this: HttpSocket) => void;
      [kUpgradeStream]?: HttpUpgradeStream;
      $resumeUnlessFlowing?(asksWhetherReadable: boolean): void;
    }

    // The members that symbols of this module name are declared here and not in node/_http_server.ts. Every program reads both
    // declarations, but not every one loads this module: there, a symbol that another file takes from it is `any`.
    interface Socket {
      [kHandle]: NodeHTTPServerSocket | undefined;
      [kCloseCallback]: ((this: HttpSocket) => void) | undefined;
      [kUpgradeStream]?: HttpUpgradeStream;
    }

    /** A stream that a program passes to a response in place of a connection. It may not be a `Duplex`. */
    interface SubstituteSocket extends Writable, Omit<HttpSocket, keyof Writable> {
      _readableState: ReadableState;
      allowHalfOpen: boolean;
      get readable(): boolean;
      set readable(value: boolean);
    }

    /** The server of a connection, as `node:http` reads it: an `http.Server`, or a `net.Server` (an `Http2SecureServer` that allows HTTP/1, a server whose sockets are handed on) that has some of an `http.Server`'s options or none. */
    interface HttpSocketServer extends EventEmitter {
      timeout?: number;
      maxHeaderSize?: number;
      maxHeadersCount?: number | null;
      maxRequestsPerSocket?: number | null;
      insecureHTTPParser?: boolean;
      httpValidation?: "strict" | "relaxed" | "insecure";
      keepAliveTimeout?: number;
      keepAliveTimeoutBuffer?: number;
      joinDuplicateHeaders?: boolean;
      requireHostHeader?: boolean;
      httpAllowHalfOpen?: boolean;
      shouldUpgradeCallback?: (request: IncomingMessage) => boolean;
      [kIncomingMessage]?: IncomingMessageConstructor;
    }

    interface IncomingMessage {
      /** The native response of a request of the native listener, until the request is destroyed. */
      [kHandle]?: NodeHTTPResponse;
      [kHeaderSource]: NodeHTTPResponse | null | undefined;
      [abortedSymbol]: boolean;
      [eofInProgress]: boolean;
      [noBodySymbol]: boolean;
      [kReqShouldKeepAlive]: boolean | undefined;
      [kSkipPendingData]?: boolean;
    }

    interface OutgoingMessage {
      [kOutHeaders]: OutgoingHttpHeaders | null;
      [kNeedDrain]: boolean;
      [kErrored]: Error | null | undefined;
      [kHighWaterMark]: number;
      [kSocket]: HttpSocket | SubstituteSocket | null;
      [kRejectNonStandardBodyWrites]: boolean | undefined;
      [kUniqueHeaders]?: Set<string> | null;
      /** Of a `ServerResponse`. */
      [kHandle]?: NodeHTTPResponse | null;
      [kWritableFinished]: boolean;
      [kEndCallbacks]: HttpWriteCallback[] | null;
      [kFlushError]: Error | null;
      /** What a `ClientRequest` was destroyed with. */
      [kError]?: Error | null;
      /** Whether the message held anything. */
      [kFailHeldWrites](error?: Error): boolean;
    }

    interface ServerResponse {
      /** `null`: the response writes to the socket it is assigned, like in Node. */
      [kHandle]: NodeHTTPResponse | null | undefined;
      [kPendingCallbacks]: HttpWriteCallback[];
      /** `null` while the response waits for its turn on the connection. */
      [fakeSocketSymbol]: HttpSocket | SubstituteSocket | null | undefined;
      [kCloseCallback]: (() => void) | undefined;
    }

    interface HttpServer {
      [serverSymbol]: NativeHTTPServer | undefined;
      [isTlsSymbol]?: boolean;
      /** An `https.Server` keeps its TLS state in a `tls.Server` that never listens. */
      [tlsSymbol]: TLSServer | null;
      [kHighWaterMark]: number | undefined;
      [kUniqueHeaders]: Set<string> | null;
      [kIncomingMessage]: IncomingMessageConstructor | undefined;
      [kLeaveHttp](socket: HttpServerSocket, request: IncomingMessage): void;
    }

    interface Agent {
      [kProxyConfig]: ProxyConfig | null;
    }
  }
}

// The `date` header, formatted once per second like Node.js does
// (https://github.com/nodejs/node/blob/v26.3.0/lib/internal/http.js). Keyed by the second rather than reset by a timer:
// a timer belongs to whoever happened to be running when it was set, and if that was a
// Bun.ModuleGraph disposed within the second, nothing would ever clear the cache again.
let utcCache: string | undefined;
let utcCacheSecond = -1;
function utcDate() {
  const now = Date.now();
  const second = Math.floor(now / 1000);
  if (second !== utcCacheSecond) {
    utcCacheSecond = second;
    utcCache = new Date(now).toUTCString();
  }
  return utcCache;
}

function ipToInt(ip: string) {
  const octets = ip.split(".");
  let result = 0;
  for (let i = 0; i < octets.length; i++) result = (result << 8) + Number.parseInt(octets[i]);
  return result >>> 0;
}

// Node prints these raw (nodejs/node@3e9954a88b lib/internal/http.js#L114). An unescaped "/" in a password ends the authority early, so cut at the last "@".
function redactInvalidProxyUrl(proxyUrl: string) {
  proxyUrl = `${proxyUrl}`;
  const userinfoEnd = proxyUrl.lastIndexOf("@");
  if (userinfoEnd === -1) return proxyUrl;
  const scheme = /^[a-z][a-z0-9+.-]*:\/\//i.exec(proxyUrl);
  return (scheme === null ? "" : scheme[0]) + proxyUrl.slice(userinfoEnd + 1);
}

class ProxyConfig {
  href: string;
  protocol: string;
  auth: string | undefined;
  bypassList: string[];
  proxyConnectionOptions: { host: string; port: number };

  constructor(proxyUrl: string, noProxyList: string | undefined) {
    let parsedURL: URL;
    try {
      parsedURL = new URL(proxyUrl);
    } catch {
      throw $ERR_PROXY_INVALID_CONFIG(`Invalid proxy URL: ${redactInvalidProxyUrl(proxyUrl)}`);
    }
    const { hostname, port, protocol, username, password } = parsedURL;

    // `href` ends up in ERR_PROXY_TUNNEL messages, so it must not carry the credentials.
    if (username || password) {
      parsedURL.username = "";
      parsedURL.password = "";
      this.href = parsedURL.href;
    } else {
      this.href = proxyUrl;
    }
    this.protocol = protocol;

    if (username || password) {
      // If username or password is provided, prepare the proxy-authorization header.
      const auth = `${decodeURIComponent(username)}:${decodeURIComponent(password)}`;
      this.auth = `Basic ${Buffer.from(auth).toString("base64")}`;
    }
    if (noProxyList) {
      this.bypassList = noProxyList.split(",").map(entry => entry.trim().toLowerCase());
    } else {
      this.bypassList = [];
    }

    this.proxyConnectionOptions = {
      // The host name comes from parsed URL so if it starts with '[' it must be an IPv6 address ending with ']'. Remove the brackets for net.connect().
      host: hostname[0] === "[" ? hostname.slice(1, -1) : hostname,
      // The port comes from parsed URL so it is either '' or a valid number string.
      port: port ? Number(port) : protocol === "https:" ? 443 : 80,
    };
  }

  // See: https://about.gitlab.com/blog/we-need-to-talk-no-proxy
  shouldUseProxy(hostname: string, port: number | string | null | undefined) {
    const bypassList = this.bypassList;
    if (this.bypassList.length === 0) return true; // No bypass list, always use the proxy.
    const host = hostname.toLowerCase();
    const hostWithPort = port ? `${host}:${port}` : host;

    for (let i = 0; i < bypassList.length; i++) {
      const entry = bypassList[i];

      if (entry === "*") return false; // * bypasses all hosts.
      if (entry === host || entry === hostWithPort) return false; // Matching host and host:port

      // Follow curl's behavior: strip leading dot before matching suffixes.
      if (entry.startsWith(".")) {
        const suffix = entry.substring(1);
        if (host === suffix || (host.endsWith(suffix) && host[host.length - suffix.length - 1] === ".")) return false;
      }

      // Handle wildcards like *.example.com
      if (entry.startsWith("*.") && host.endsWith(entry.substring(1))) return false;

      // Handle IP ranges (simple format like 192.168.1.0-192.168.1.255)
      // TODO: support IPv6.
      if (entry.includes("-") && isIPv4(host)) {
        let { 0: startIP, 1: endIP } = entry.split("-");
        startIP = startIP.trim();
        endIP = endIP.trim();
        if (startIP && endIP && isIPv4(startIP) && isIPv4(endIP)) {
          const hostInt = ipToInt(host);
          const startInt = ipToInt(startIP);
          const endInt = ipToInt(endIP);
          if (hostInt >= startInt && hostInt <= endInt) return false;
        }
      }

      // It might be useful to support CIDR notation, but it's not so widely supported
      // in other tools as a de-facto standard to follow, so we don't implement it for now.
    }

    return true;
  }
}

function parseProxyUrl(env: Record<string, string | undefined>, protocol: string) {
  // Get the proxy url - following the most popular convention, lower case takes precedence.
  // See https://about.gitlab.com/blog/we-need-to-talk-no-proxy/#http_proxy-and-https_proxy
  const proxyUrl = protocol === "https:" ? env.https_proxy || env.HTTPS_PROXY : env.http_proxy || env.HTTP_PROXY;
  // No proxy settings from the environment, ignore.
  if (!proxyUrl) {
    return null;
  }

  if (proxyUrl.includes("\r") || proxyUrl.includes("\n")) {
    throw $ERR_PROXY_INVALID_CONFIG(`Invalid proxy URL: ${redactInvalidProxyUrl(proxyUrl)}`);
  }

  return proxyUrl;
}

function parseProxyConfigFromEnv(env: Record<string, string | undefined>, protocol: string) {
  // We only support proxying for HTTP and HTTPS requests.
  if (protocol !== "http:" && protocol !== "https:") return null;
  const proxyUrl = parseProxyUrl(env, protocol);
  if (proxyUrl === null) return null;

  // Only http:// and https:// proxies are supported. Ignore instead of throw, in case other protocols are supposed to be handled by the user land.
  if (!proxyUrl.startsWith("http://") && !proxyUrl.startsWith("https://")) return null;
  return new ProxyConfig(proxyUrl, env.no_proxy || env.NO_PROXY);
}

function checkShouldUseProxy(
  proxyConfig: ProxyConfig | null | undefined,
  reqOptions: { socketPath?: string; host?: string | null; port?: number | string | null },
) {
  if (!proxyConfig) return false;
  if (reqOptions.socketPath) return false; // If socketPath is set, the endpoint is a Unix domain socket, which can't be proxied.
  return proxyConfig.shouldUseProxy(reqOptions.host || "localhost", reqOptions.port);
}

// Code that is loaded at run time may ask for any module of node:http. Where such code can come, all of them are compiled with this
// one, which each of them loads: the text that `bun run` evaluates for one of them does not fit this text of another.
function loadAllOfNodeHttp() {
  if (CAN_LOAD_CODE_AT_RUN_TIME) require("node:http");
}

const nop = () => {};

// For a value that is already on its way out, where nobody expects a throw. A space is what RFC 9110 5.5 puts in their place.
function replaceInvalidHeaderChars(text: string, lenient: boolean, isUTF8: boolean): string {
  let result = "";
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    let isValid: boolean;
    if (char > "\xff") isValid = isUTF8;
    else if (lenient) isValid = char !== "\0" && char !== "\n" && char !== "\r";
    else isValid = char === "\t" || (char >= " " && char !== "\x7f");
    result += isValid ? char : " ";
  }
  return result;
}

export {
  METHODS,
  RE_CONN_CLOSE,
  STATUS_CODES,
  abortedSymbol,
  checkShouldUseProxy,
  clearServerParserIncoming,
  drainMicrotasks,
  emitEOFIncomingMessage,
  emitEOFIncomingMessageOuter,
  emitErrorNextTickIfErrorListenerNT,
  eofInProgress,
  fakeSocketSymbol,
  flushEndCallbacks,
  getMaxHTTPHeaderSize,
  httpServerParts,
  isTlsSymbol,
  kAbortController,
  kBytesWritten,
  kChunkedBuffer,
  kChunkedLength,
  kCloseCallback,
  kCorked,
  kEndCallbacks,
  kError,
  kErrored,
  kFailHeldWrites,
  kFlushError,
  kHandle,
  kHeaderSource,
  kHighWaterMark,
  kIncomingMessage,
  kInternalSocketData,
  kLeaveHttp,
  kLenientValidation,
  kMadeOverHandle,
  kNeedDrain,
  kOutHeaders,
  kPendingCallbacks,
  kPerRequestCheckServerIdentity,
  kProxyConfig,
  kRejectNonStandardBodyWrites,
  kReqShouldKeepAlive,
  kSkipPendingData,
  kSocket,
  kUniqueHeaders,
  kUpgradeStream,
  kWaitForProxyTunnel,
  kWritableFinished,
  loadAllOfNodeHttp,
  noBodySymbol,
  nop,
  onDataIncomingMessage,
  parseProxyConfigFromEnv,
  parseProxyUrl,
  redactInvalidProxyUrl,
  replaceInvalidHeaderChars,
  requestRoad,
  responseRoad,
  serverSymbol,
  setMaxHTTPHeaderSize,
  takeBodyDataInFull,
  takeRequestTrailers,
  tlsSymbol,
  utcDate,
};

"use dough";
import { captureRejectionSymbol, EventEmitter } from "node:events";
import { requestsToNode } from "node:io/messages";
import { Duplex } from "node:stream";
import { feeding, IncomingMessage, reset } from "./http-incoming.ts";
import { Reader, STATUS_CODES } from "./http-messages.ts";
import { close, isDestroyed } from "./http-outgoing.ts";
import { kServed, kStays, letWait, ServerResponse } from "./http-response.ts";
import { Server as Listener } from "./net-sockets.ts";

const errors = require("internal/errors"), kState = Symbol("state"), HAS_HOST = 8, EXPECTS = 16, CONTINUES = 32, IS_ENCODED = 128;
const FAULTS = [
  ";INVALID_CHUNK_SIZE Invalid character in chunk size;INVALID_CONTENT_LENGTH Invalid character in Content-Length;INVALID_TRANSFER_ENCODING Request has invalid `Transfer-Encoding`;;INVALID_CONSTANT Expected HTTP/",
  "HEADER_OVERFLOW Header overflow;INVALID_VERSION Invalid HTTP version;INVALID_EOF_STATE Invalid EOF state;INVALID_METHOD Invalid method encountered;INVALID_HEADER_TOKEN Invalid header token encountered",
  "LF_EXPECTED Missing expected LF after header value;CHUNK_EXTENSIONS_OVERFLOW Chunk extensions overflow;PAUSED_H2_UPGRADE Pause on PRI/Upgrade;CLOSED_CONNECTION Data after `Connection: close`",
  "HEADER_OVERFLOW Header overflow;STRICT Expected LF after chunk data;INVALID_CONTENT_LENGTH Content-Length can't be present with Transfer-Encoding;INVALID_URL Invalid characters in url",
  "INVALID_CONTENT_LENGTH Empty Content-Length;INVALID_CONTENT_LENGTH Content-Length overflow;UNEXPECTED_CONTENT_LENGTH Duplicate Content-Length",
].join(";").split(";");

export const kListener = Symbol("listener");

function faultOf(number, rawPacket) {
  const [code, ...words] = FAULTS[number].split(" "), reason = words.join(" "), bytesParsed = { 6: rawPacket.length, 9: 1, 13: 24, 15: rawPacket.length }[number];
  return Object.assign($$coded("Error", "HPE_" + code, "Parse Error: " + reason), bytesParsed !== undefined && { bytesParsed }, { reason, rawPacket: Buffer.from(rawPacket) });
}

function ignore() {}

function setEncoding() {
  throw $$coded("Error", "ERR_HTTP_SOCKET_ENCODING", "Changing the socket encoding is not allowed per RFC7230 Section 3.");
}

function abort(req) {
  if (!req.destroyed) req.destroy(req.listenerCount("error") > 0 ? reset("aborted") : undefined);
}

/** It stands for the connection as long as the body of the request is coming in. */
function afterBody(socket, req) {
  const stream = new Duplex({
    allowHalfOpen: true,
    read: () => void (req.closed || req.resume(), socket.resume()),
    write: (chunk, encoding, done) => void socket.write(chunk, encoding, done),
    final: done => void (socket.writableEnded ? done() : socket.end(done)),
  });
  socket.on("end", socket.end).on("error", e => stream.destroy(e)).on("close", () => stream.destroy());
  socket.on("end", () => (stream.push(null), stream.readableLength === 0 && stream.resume()));
  req.once("close", () => socket.on("data", chunk => stream.push(chunk) || socket.pause()));
  return stream.on("close", () => socket.destroy());
}

function serve(socket) {
  const server = this, { options, connections } = server[kState], { IncomingMessage: Request = IncomingMessage, ServerResponse: Response = ServerResponse } = options, waiting = [];
  let req, since = Date.now(), hasHead = false, count = 0, isIdle = false, isLeft = false, leaves = false, isChunked = false, fault = 0;
  $$check(server.maxHeadersCount === null && server.maxConnections === undefined);
  const answered = res => {
    if (!res.req._consuming && !res.req._readableState.resumeScheduled) res.req._dump();
    const { keepAliveTimeout: time, keepAliveTimeoutBuffer: spare } = server;
    if (res._last) socket.destroySoon();
    else if (waiting.length === 0 && !isLeft && Number.isFinite(time) && time > 0 && !socket.destroyed) (isIdle = true), socket.setTimeout(time + (Number.isFinite(spare) && spare >= 0 ? spare : 1000));
    res.detachSocket(socket);
    if (!socket.writable) return;
    if (waiting[0]?.destroyed) socket.destroySoon();
    else waiting.shift()?.assignSocket(socket);
  };
  const handOver = (event, stream, rest) => {
    for (const [name, f] of Object.entries(on)) if (name === "close" ? !socket._httpMessage : name !== "data" || stream === socket) socket.removeListener(name, f);
    socket.setTimeout(0).readableFlowing = null;
    connections.delete(socket);
    isLeft = true;
    $$asCallback(() => server.emit(event, req, stream, rest) || socket.destroy());
  };
  const handOverNow = event => handOver(event, socket, (Object.assign(req, { upgrade: true, complete: true }), reader.leave()));
  const head = (method, url, minor, rawHeaders, staysOpen, upgrades, hasBody, says) => {
    if (isIdle) (isIdle = false), socket.setTimeout(server.timeout || 0);
    [hasHead, isChunked] = [true, !!(says & IS_ENCODED)];
    req = Object.assign(new Request(socket), { url, method, rawHeaders, httpVersion: "1." + minor, httpVersionMajor: 1, httpVersionMinor: minor, joinDuplicateHeaders: !!server.joinDuplicateHeaders, [kServed]: true, [kStays]: staysOpen });
    if (method === "CONNECT") return server.listenerCount("connect") > 0 ? handOverNow("connect") : (reader.leave(), socket.destroy());
    if ((req.upgrade = upgrades && !(hasBody && socket._httpMessage)) && (req.upgrade = !!server.shouldUpgradeCallback(req))) return hasBody ? void (leaves = true) : handOverNow("upgrade");
    const res = new Response(req, { highWaterMark: socket.writableHighWaterMark, rejectNonStandardBodyWrites: server.rejectNonStandardBodyWrites }), most = server.maxRequestsPerSocket;
    Object.assign(res, { _keepAliveTimeout: server.keepAliveTimeout, _last: res._last || !staysOpen }).on("finish", () => answered(res));
    if (socket._httpMessage) letWait(res), waiting.push(res);
    else res.assignSocket(socket);
    const isRefused = minor === 1 && server.requireHostHeader && !(says & HAS_HOST), isCounted = minor === 1 && !isRefused && typeof most === "number" && most > 0;
    if (hasBody) reader.breathe();
    if (isCounted) Object.assign(res, { _maxRequestsPerSocket: most, maxRequestsOnConnectionReached: most <= ++count });
    $$asCallback(() => {
      if (isRefused) res.writeHead(400, ["Connection", "close"]).end();
      else if (isCounted && most < count) (res._last = true), server.emit("dropRequest", req, socket), res.writeHead(503).end();
      else if (minor === 0 || !(says & EXPECTS)) server.emit("request", req, res);
      else if (!(says & CONTINUES)) server.emit("checkExpectation", req, res) || res.writeHead(417).end();
      else (res._expect_continue = true), server.emit("checkContinue", req, res) || (res.writeContinue(), server.emit("request", req, res));
    });
  };
  const refuse = e => {
    if (!socket.removeListener("error", refuse).listeners("error").includes(ignore)) socket.on("error", ignore);
    if (server.emit("clientError", e, socket)) return;
    const status = { HPE_HEADER_OVERFLOW: 431, HPE_CHUNK_EXTENSIONS_OVERFLOW: 413, ERR_HTTP_REQUEST_TIMEOUT: 408 }[e?.code] ?? 400;
    if (socket.writable && !socket._httpMessage?._headerSent) socket.write(`HTTP/1.1 ${status} ${STATUS_CODES[status]}\r\nConnection: close\r\n\r\n`);
    socket.destroy(e);
  };
  const feed = feeding(socket, () => req);
  const end = trailers => {
    [since, hasHead] = [0, false];
    feed.end(trailers);
    if (!leaves) return reader.breathe();
    const rest = reader.leave();
    socket.removeListener("data", on.data).readableFlowing = null;
    if (rest.length > 0) socket.unshift(rest);
  };
  const reader = new Reader(requestsToNode(), { head, end, body: part => (feed.body(part), isChunked && !leaves && reader.breathe()), fail: ([number], chunk) => refuse(faultOf((fault = number), chunk)) });
  const on = {
    data(chunk) {
      if (fault !== 0) return refuse(faultOf(fault, chunk));
      since ||= Date.now();
      reader.take(chunk);
      if (leaves && !isLeft && !socket.destroyed) handOver("upgrade", req.complete ? socket : afterBody(socket, req), Buffer.alloc(0));
    },
    end() {
      if (!reader.finish()) refuse(faultOf(8, Buffer.alloc(0)));
      else if (!server.httpAllowHalfOpen || !socket._httpMessage) socket.end();
      else (waiting.at(-1) ?? socket._httpMessage)._last = true;
    },
    error: refuse,
    timeout: () => [req?.complete === false && req.emit("timeout", socket), socket._httpMessage?.emit("timeout", socket), server.emit("timeout", socket)].includes(true) || socket.destroy(),
    close() {
      reader.leave();
      connections.delete(socket);
      if (socket._httpMessage) abort(socket._httpMessage.req), close(socket._httpMessage);
      else if (req?.complete === false) abort(req);
      for (const res of waiting) abort(res.req);
      for (const res of waiting.splice(0)) {
        for (const { callback } of res.outputData.splice(0)) if (callback) process.nextTick(callback, isDestroyed("write"));
        res.destroy(reset("aborted"));
      }
    },
  };
  connections.set(socket, {
    isIdle: () => (req === undefined ? socket.bytesRead === 0 : since === 0) && (socket._httpMessage?.finished ?? true) && waiting.length === 0,
    check() {
      if (since === 0 || ![hasHead ? 0 : server.headersTimeout, server.requestTimeout].some(most => most > 0 && Date.now() - since >= most)) return;
      since = 0;
      refuse($$coded("Error", "ERR_HTTP_REQUEST_TIMEOUT", "Request timeout"));
    },
  });
  Object.assign(socket, { server, _httpMessage: null, setEncoding });
  if (server.timeout) socket.setTimeout?.(server.timeout);
  for (const [name, f] of Object.entries(on)) socket.on(name, f);
}

function watch() {
  const state = this[kState];
  clearInterval(state.timer);
  state.timer = setInterval(() => state.connections.forEach(it => it.check()), this.connectionsCheckingInterval ?? 30000).unref();
}

function serveUnlessSecure(socket) {
  if (!this[kState].options[kListener]) serve.call(this, socket);
}

export function Server(options, listener) {
  if (!(this instanceof Server)) return new Server(options, listener);
  setUp.call(this, options, listener);
}

export function setUp(options, listener) {
  EventEmitter.call(this);
  this.on("listening", watch).on("connection", serveUnlessSecure);
  Object.assign(this, { timeout: 0, maxRequestsPerSocket: 0, maxHeadersCount: null, httpAllowHalfOpen: false });
  Object.defineProperty(this, "noDelay", { value: true, writable: true, enumerable: true, configurable: true });
  if (typeof options === "function") [options, listener] = [{}, options];
  else if (options == null) options = {};
  else errors.expectObject(options, "options");
  const secure = options[kListener], time = (name, usual) => (this[name] = options[name] === undefined ? usual : errors.expectInteger(options[name], name, 0));
  const flag = (name, usual) => (options[name] === undefined || errors.expectBoolean(options[name], "options." + name), (this[name] = options[name] ?? usual));
  $$unheeded(options, "maxHeaderSize insecureHTTPParser httpValidation uniqueHeaders optimizeEmptyRequests noDelay blockList");
  if (!secure) $$unheeded(options, "pfx cert key ca");
  time("headersTimeout", Math.min(60000, time("requestTimeout", 300000)));
  if (this.requestTimeout > 0 && this.headersTimeout > this.requestTimeout) throw errors.ERR_OUT_OF_RANGE("headersTimeout", "<= requestTimeout", options.headersTimeout);
  time("keepAliveTimeout", 5000), time("keepAliveTimeoutBuffer", 1000), time("connectionsCheckingInterval", 30000);
  flag("requireHostHeader", true), flag("joinDuplicateHeaders", undefined), flag("rejectNonStandardBodyWrites", false);
  if (options.shouldUpgradeCallback !== undefined) errors.expectFunction(options.shouldUpgradeCallback, "options.shouldUpgradeCallback");
  this.shouldUpgradeCallback = options.shouldUpgradeCallback ?? hearsOfUpgrades;
  const { highWaterMark, keepAlive, keepAliveInitialDelay } = options, below = secure ?? new Listener({ allowHalfOpen: true, noDelay: true, highWaterMark, keepAlive, keepAliveInitialDelay });
  this[kState] = { options, below, connections: new Map(), timer: undefined };
  if (secure) this.on("secureConnection", serve);
  for (const name of ["error", "close", "connection", "secureConnection", "tlsClientError"]) below.on(name, (...args) => this.emit(name, ...args));
  below.on("listening", () => this.emit("listening", null, this[kState].host, this.address()?.port));
  if (listener) this.on("request", listener);
}

function hearsOfUpgrades() {
  return this.listenerCount("upgrade") > 0;
}

Object.setPrototypeOf(Server.prototype, EventEmitter.prototype);
Object.setPrototypeOf(Server, EventEmitter);

const METHODS = {
  listen(...args) {
    const done = typeof args.at(-1) === "function" ? args.pop() : undefined;
    $$unheeded(args[0], "tls");
    this[kState].below.listen(...args);
    this[kState].host = typeof this.address() === "string" ? undefined : args[0]?.host || (typeof args[1] === "string" && args[1]) || "localhost";
    if (done) this.once("listening", done);
    return this;
  },

  close(done) {
    const { below, timer } = this[kState], wasListening = below.listening;
    clearInterval(timer);
    if (typeof done === "function") this.once("close", wasListening ? done : () => done($$coded("Error", "ERR_SERVER_NOT_RUNNING", "Server is not running.")));
    this.closeIdleConnections();
    below.close();
    return this;
  },

  closeAllConnections() {
    for (const socket of [...this[kState].connections.keys()]) socket.destroy();
  },

  closeIdleConnections() {
    for (const [socket, it] of [...this[kState].connections]) if (it.isIdle()) socket.destroy();
  },

  address() {
    return this[kState].below.address();
  },

  getConnections(done) {
    if (typeof done === "function") this[kState].below.getConnections(done);
    return this;
  },

  setTimeout(ms, done) {
    this.timeout = ms;
    if (done) this.on("timeout", done);
    return this;
  },

  ref() {
    this[kState].below.ref();
    return this;
  },

  unref() {
    this[kState].below.unref();
    return this;
  },

  [captureRejectionSymbol](e, event, req, res) {
    $$check(event === "request");
    if (res.headersSent || res.writableEnded) return void res.destroy();
    for (const name of res.getHeaderNames()) res.removeHeader(name);
    res.statusCode = 500;
    res.end(STATUS_CODES[500]);
  },

  [Symbol.asyncDispose]() {
    return new Promise((resolve, reject) => this.close(e => (e ? reject(e) : resolve())));
  },
};

export function equip(prototype) {
  Object.defineProperty(Object.assign(prototype, METHODS), "listening", {
    get() {
      return this[kState].below.listening;
    },
    configurable: true,
    enumerable: true,
  });
  $$unlisted(prototype, "_handle _unref _connections maxHeaderSize insecureHTTPParser httpValidation allowHalfOpen highWaterMark keepAlive keepAliveInitialDelay _requestCert _rejectUnauthorized _handshakeTimeout _ALPNCallback _SNICallback _sharedCreds _emitCloseIfDrained ALPNProtocols ALPNCallback");
}

equip(Server.prototype);

export function createServer(options, listener) {
  return new Server(options, listener);
}

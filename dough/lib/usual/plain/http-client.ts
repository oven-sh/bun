"use dough";
import { answersToNode } from "node:io/messages";
import { addAbortSignal, finished } from "node:stream";
import { urlToHttpOptions } from "node:url";
import { globalAgent, kOwnJudge, ways } from "./http-agent.ts";
import { feeding, IncomingMessage, reset } from "./http-incoming.ts";
import { Reader } from "./http-messages.ts";
import { kFields, kNeedDrain, OutgoingMessage, validateHeaderName } from "./http-outgoing.ts";
import { durationOf } from "./net-sockets.ts";

const errors = require("internal/errors"), kPath = Symbol("path"), kError = Symbol("error"), kReader = Symbol("reader");
let judges = 0;

function hostIn(given, name) {
  if (given != null && typeof given !== "string") throw errors.ERR_INVALID_ARG_TYPE("options." + name, "of type string or one of undefined or null", given);
  return given;
}

function pathFrom(given) {
  if (/[^\x21-\xff]/.test(`${given}`)) throw $$coded("TypeError", "ERR_UNESCAPED_CHARACTERS", "Request path contains unescaped characters");
  return given;
}

export function ClientRequest(input, more, done) {
  if (!(this instanceof ClientRequest)) return new ClientRequest(input, more, done);
  OutgoingMessage.call(this);
  const isUrl = typeof input === "string" || input instanceof URL;
  $$check(isUrl || !(input?.href && input.protocol && input.auth === undefined && input.path === undefined));
  if (!isUrl) [more, done] = [input, more];
  if (typeof more === "function") [more, done] = [undefined, more];
  const options = { __proto__: null, ...(isUrl && urlToHttpOptions(typeof input === "string" ? new URL(input) : input)), ...more }, usual = options._defaultAgent || $$exported("http", "globalAgent", globalAgent);
  const agent = options.agent === false ? new usual.constructor() : options.agent == null && typeof options.createConnection !== "function" ? usual : options.agent;
  if (agent != null && typeof agent.addRequest !== "function") throw errors.ERR_INVALID_ARG_TYPE("options.agent", "one of Agent-like Object, undefined, or false", agent);
  $$unheeded(options, "maxHeaderSize insecureHTTPParser httpValidation uniqueHeaders");
  const { headers, auth, timeout, signal, joinDuplicateHeaders, checkServerIdentity: judge } = options, protocol = options.protocol || usual.protocol, expected = agent?.protocol || usual.protocol;
  this.agent = agent;
  if (options.path) pathFrom(options.path);
  if (protocol !== expected) throw $$coded("TypeError", "ERR_INVALID_PROTOCOL", `Protocol "${protocol}" not supported. Expected "${expected}"`);
  if (judge !== undefined && protocol === "https:" && judge !== ways.judge && agent?.options?.checkServerIdentity === undefined) options[kOwnJudge] = ++judges;
  const usualPort = options.defaultPort || agent?.defaultPort, port = options.port || usualPort || 80, host = hostIn(options.hostname, "hostname") || hostIn(options.host, "host") || "localhost";
  this._removedConnection = this._removedContLen = this._removedTE = options.setDefaultHeaders === false;
  this.socketPath = options.socketPath;
  if (timeout !== undefined) this.timeout = durationOf(timeout, "timeout");
  if (signal) addAbortSignal(signal, this);
  if (options.method != null) errors.expectString(options.method, "options.method");
  if (options.method) validateHeaderName(options.method, "Method");
  if (joinDuplicateHeaders !== undefined) errors.expectBoolean(joinDuplicateHeaders, "options.joinDuplicateHeaders");
  Object.assign(this, { method: (options.method || "GET").toUpperCase(), joinDuplicateHeaders, [kPath]: options.path || "/" });
  if (done) this.once("response", done);
  this.useChunkedEncodingByDefault = !["GET", "HEAD", "DELETE", "OPTIONS", "TRACE", "CONNECT"].includes(this.method);
  Object.assign(this, { _ended: false, res: null, aborted: false, timeoutCb: null, upgradeOrConnect: false, maxHeadersCount: null, reusedSocket: false, host, protocol });
  if (agent) this._last = !(this.shouldKeepAlive = !!agent.keepAlive || Number.isFinite(agent.maxSockets));
  if (Array.isArray(headers)) {
    this._storeHeader(`${this.method} ${this.path} HTTP/1.1\r\n`, headers);
  } else {
    for (const name of Object.keys(headers || {})) this.setHeader(name, headers[name]);
    const isSix = host.includes(":", host.indexOf(":") + 1) && host.includes(":") && host[0] !== "[", setsHost = options.setHost !== undefined ? !!options.setHost : options.setDefaultHeaders !== false;
    if (!this.getHeader("host") && setsHost) this.setHeader("Host", (isSix ? `[${host}]` : host) + (+port === usualPort ? "" : ":" + port));
    if (auth && !this.getHeader("authorization")) this.setHeader("Authorization", "Basic " + Buffer.from(auth).toString("base64"));
    if (this.getHeader("expect")) this._implicitHeader();
  }
  const where = { __proto__: null, ...options, port, host };
  if (signal) delete where.signal;
  if (agent) return void agent.addRequest(this, where);
  this._last = !(this.shouldKeepAlive = false);
  let isMade = false;
  const made = (e, socket) => void (isMade || ((isMade = true), e ? process.nextTick(() => this.emit("error", e)) : this.onSocket(socket)));
  try {
    const socket = options.createConnection(where.path || where.socketPath ? { ...where, path: where.socketPath || (where.path && undefined) } : where, made);
    if (socket) made(null, socket);
  } catch (e) {
    made(e);
  }
}

Object.setPrototypeOf(ClientRequest.prototype, OutgoingMessage.prototype);
Object.setPrototypeOf(ClientRequest, OutgoingMessage);

Object.defineProperty(ClientRequest.prototype, "path", {
  get() {
    return this[kPath];
  },
  set(given) {
    this[kPath] = pathFrom(`${given}`);
  },
  configurable: true,
  enumerable: true,
});

function close(req) {
  req._closed = true;
  req.emit("close");
}

function stopReading(socket) {
  socket.removeListener("data", onData).removeListener("end", onEnd);
}

function fail(socket, e) {
  socket._hadError = true;
  socket._httpMessage?.emit("error", e);
}

function onError(e) {
  if (this._httpMessage) fail(this, e);
  this[kReader]?.finish();
  stopReading(this);
  this.destroy();
}

function onClose() {
  const req = this._httpMessage, { res } = req;
  req.destroyed = true;
  if (res) {
    if (!res.complete) res.destroy(reset("aborted"));
    close(req);
    if (!res.aborted && res.readable) res.push(null);
  } else {
    if (!req.socket._hadError) fail(req.socket, reset("socket hang up"));
    close(req);
  }
  req.outputData.length = 0;
  this[kReader]?.finish();
}

function onEnd() {
  const req = this._httpMessage;
  if (!req.res && !req.socket._hadError) fail(req.socket, reset("socket hang up"));
  this[kReader].finish();
  this.destroy();
}

function onData(chunk) {
  const req = this._httpMessage, reader = this[kReader];
  reader.take(chunk);
  if (!req.res?.complete || req.res.upgrade) return;
  reader.leave();
  stopReading(this);
  this.removeListener("drain", onDrain);
}

function onDrain() {
  const req = this._httpMessage;
  if (!req || req.finished || !req[kNeedDrain]) return;
  req[kNeedDrain] = false;
  req.emit("drain");
}

function lateToAsk() {
  this._httpMessage?.emit("timeout");
}

function lateToAnswer() {
  this._httpMessage?.res?.emit("timeout");
}

function hearOfTimeout(req) {
  if (req.timeoutCb) return;
  req.timeoutCb = lateToAsk;
  if (req.socket) req.socket.once("timeout", lateToAsk);
  else req.on("socket", socket => socket.once("timeout", lateToAsk));
}

function release(req) {
  const { socket } = req;
  if (req.timeoutCb) socket.setTimeout(0, req.timeoutCb), (req.timeoutCb = null);
  socket.removeListener("close", onClose).removeListener("error", onError);
  stopReading(socket);
  process.nextTick(() => (close(req), req.socket?.emit("free")));
  req.destroyed = true;
  if (req.res) req.res.socket = null;
}

function answered() {
  const { req } = this, { socket } = req;
  if (req.timeoutCb) socket?.removeListener("timeout", lateToAsk);
  socket?.removeListener("timeout", lateToAnswer);
  req._ended = true;
  if (!req.shouldKeepAlive) socket.writable && (typeof socket.destroySoon === "function" ? socket.destroySoon() : socket.end());
  else if (req.writableFinished && !this.aborted) release(req);
}

function ask(req, socket) {
  $$check(req.maxHeadersCount === null);
  let res, isOneTooMany = false;
  const feed = feeding(socket, () => res);
  const head = (statusCode, statusMessage, rawHeaders, staysOpen, upgrade, httpVersionMajor, httpVersionMinor) => {
    if ((isOneTooMany = !!req.res)) return void socket.destroy();
    const httpVersion = `${httpVersionMajor}.${httpVersionMinor}`;
    res = req.res = Object.assign(new IncomingMessage(socket), { httpVersionMajor, httpVersionMinor, httpVersion, joinDuplicateHeaders: req.joinDuplicateHeaders, upgrade, rawHeaders, statusCode, statusMessage });
    if ((res.upgrade ||= req.method === "CONNECT")) return reader.skipBody(true);
    if (statusCode < 200 && statusCode >= 100 && statusCode !== 101) {
      req.res = null;
      if (statusCode === 100) req.emit("continue");
      req.emit("information", { statusCode, statusMessage, httpVersion, httpVersionMajor, httpVersionMinor, headers: res.headers, rawHeaders });
      return reader.skipBody(false);
    }
    if (!staysOpen) req.shouldKeepAlive = false;
    res.req = req;
    res.on("end", answered);
    req.on("finish", () => req.shouldKeepAlive && req._ended && !req.destroyed && release(req));
    socket.on("timeout", lateToAnswer);
    if (req.aborted || !req.emit("response", res)) res._dump();
    if (statusCode === 304) res.complete = true;
    if (req.method === "HEAD" || statusCode === 304) reader.skipBody(false);
  };
  const leave = rest => {
    const event = req.method === "CONNECT" ? "connect" : "upgrade";
    stopReading(socket);
    socket.removeListener("drain", onDrain).removeListener("timeout", lateToAsk).removeListener("timeout", lateToAnswer);
    if (req.listenerCount(event) === 0) return void socket.destroy();
    req.upgradeOrConnect = true;
    socket.emit("agentRemove");
    socket.removeListener("close", onClose).removeListener("error", onError);
    socket._httpMessage = socket.readableFlowing = null;
    req.emit(event, res, socket, rest);
    req.destroyed = true;
    close(req);
  };
  const refuse = ([code, reason, position], rawPacket, before) => {
    stopReading(socket);
    socket.destroy();
    fail(socket, Object.assign(new Error("Parse Error: " + reason), { bytesParsed: Math.min(Math.max(position - before, 0), rawPacket.length), code, reason, rawPacket }));
  };
  const reader = new Reader(answersToNode(), { head, leave, fail: refuse, body: part => isOneTooMany || res.destroyed || feed.body(part), end: trailers => isOneTooMany || feed.end(trailers) });
  req.socket = socket;
  Object.assign(socket, { _httpMessage: req, [kReader]: reader }).on("data", onData).on("end", onEnd).on("close", onClose).on("drain", onDrain);
  if (req.timeout !== undefined || req.agent?.options?.timeout) hearOfTimeout(req);
  req.emit("socket", socket);
  req._flush();
}

function giveUp(req, socket, e) {
  const over = why => {
    if (!req.aborted) why ||= reset("socket hang up");
    if (why && !socket?._hadError) req.emit("error", why);
    close(req);
  };
  req.destroyed = true;
  if (socket && (e || !req.agent || socket.destroyed)) return finished(socket.destroy(e || req[kError]), other => over((other?.code !== "ERR_STREAM_PREMATURE_CLOSE" && other) || e));
  socket?.emit("free");
  socket?.removeListener("error", onError);
  over(e || req[kError]);
}

function onceConnected(req, name, ...args) {
  const call = () => req.socket[name](...args), soon = () => (req.socket.writable ? call() : req.socket.once("connect", call));
  if (req.socket) soon();
  else req.once("socket", soon);
}

Object.assign(ClientRequest.prototype, {
  _implicitHeader() {
    if (this._header) throw $$coded("Error", "ERR_HTTP_HEADERS_SENT", "Cannot render headers after they are sent to the client");
    this._storeHeader(`${this.method} ${this.path} HTTP/1.1\r\n`, this[kFields]);
  },

  abort() {
    if (this.aborted) return;
    this.aborted = true;
    process.nextTick(() => this.emit("abort"));
    this.destroy();
  },

  destroy(e) {
    if (this.destroyed) return this;
    this.destroyed = true;
    this.res?._dump();
    this[kError] = e;
    this.socket?.destroy(e);
    return this;
  },

  onSocket(socket, e) {
    if (socket && !e) (socket._httpMessage = this), socket.on("error", onError);
    process.nextTick(() => (this.destroyed || e ? giveUp(this, socket, e) : ask(this, socket)));
  },

  setTimeout(ms, done) {
    if (this._ended) return this;
    hearOfTimeout(this);
    durationOf(ms, "msecs");
    if (done) this.once("timeout", done);
    const set = socket => (socket.connecting ? socket.once("connect", () => socket.setTimeout(ms)) : socket.setTimeout(ms));
    if (this.socket) set(this.socket);
    else this.once("socket", set);
    return this;
  },

  setNoDelay(isOn) {
    onceConnected(this, "setNoDelay", isOn);
  },

  setSocketKeepAlive(isOn, delay) {
    onceConnected(this, "setKeepAlive", isOn, delay);
  },

  clearTimeout(done) {
    this.setTimeout(0, done);
  },
});

$$lacks(ClientRequest.prototype, "maxHeaderSize insecureHTTPParser httpValidation parser _deferToConnect");

export function request(input, options, done) {
  return new ClientRequest(input, options, done);
}

export function get(input, options, done) {
  const made = request(input, options, done);
  made.end();
  return made;
}

"use strict";
const errors = require("internal/errors");
const { CloseEvent, ErrorEvent, Event, EventTarget, MessageEvent, dispatchAt, handlerProperty, listenersOf, trusted } = require("internal/web");
const { isAnyArrayBuffer, isSharedArrayBuffer } = require("internal/types");
const { URL } = require("internal/whatwg-url");
const net = binding.net();
const STATES = ["CONNECTING", "OPEN", "CLOSING", "CLOSED"];
const [CONNECTING, OPEN, CLOSING, CLOSED] = STATES.keys();
const SCHEMES = ["ws:", "wss:", "ws+unix:", "wss+unix:"];
const isObject = v => Object(v) === v;
const withoutCredentials = href => href.replace(/\/\/[^/@]*@/, "//");

function escaped(s) {
  let text = "";
  for (let i = 0; i < s.length; i++) {
    if (text.length >= 1024) return text + "...";
    text += s[i] >= " " && s[i] <= "~" ? s[i] : "\\u" + s.charCodeAt(i).toString(16).toUpperCase().padStart(4, "0");
  }
  return text;
}

function targetOf(text, protocols) {
  const url = URL.parse(text);
  if (!url) throw new SyntaxError(`Invalid url for WebSocket ${text}`);
  const { protocol } = url, scheme = protocol === "http:" ? "ws:" : protocol === "https:" ? "wss:" : protocol;
  const href = scheme === protocol ? url.href : scheme + url.href.slice(protocol.length);
  if (!SCHEMES.includes(scheme)) throw new SyntaxError(`Wrong url scheme for WebSocket ${withoutCredentials(href)}`);
  if (href.includes("#")) throw new SyntaxError(`URL has fragment component ${withoutCredentials(href)}`);
  checkProtocols(protocols);
  if (!scheme.endsWith("+unix:")) return { href, url: href, unix: "", origin: `${scheme}//${url.host}` };
  const [path, ...rest] = url.pathname.split(":");
  if (path === "") throw new SyntaxError(`Invalid url for WebSocket ${href} (missing unix socket path)`);
  const target = rest.join(":");
  const inner = `${scheme.slice(0, -6)}://${url.host || "localhost"}${target.startsWith("/") ? "" : "/"}${target}${url.search}`;
  return { href, url: inner, unix: decodeURIComponent(path), origin: "null" };
}

function checkProtocols(protocols) {
  if (protocols.length === 0) return;
  const seen = new Set();
  for (const p of protocols) if (!/^[!#-'*+\-.0-9A-Z^-z|~]+$/.test(p)) throw new SyntaxError(`Wrong protocol for WebSocket '${escaped(p)}'`);
  for (const p of protocols) {
    if (seen.has(p.toLowerCase())) throw new SyntaxError(`WebSocket protocols contain duplicates: '${escaped(p)}'`);
    seen.add(p.toLowerCase());
  }
}

const optionOf = binding.option;
const hasOption = (all, name) => name in all && (!(name in Object.prototype) || optionOf(all, name) !== undefined);

function readProxy(how, proxy) {
  const url = typeof proxy === "string" || proxy instanceof URL ? proxy : isObject(proxy) ? optionOf(proxy, "url") : undefined;
  if (url == null || url === "") return;
  const parsed = URL.parse(`${url}`);
  if (!parsed) throw new SyntaxError(`Invalid proxy URL: ${url}`);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") throw new SyntaxError(`Unsupported proxy protocol "${parsed.protocol.slice(0, -1)}" (expected "http" or "https")`);
  how.proxy = parsed.href;
  if (url !== proxy) [how.proxyHeaders, how.proxyTls] = [optionOf(proxy, "headers"), optionOf(proxy, "tls")];
}

function optionsFrom(second) {
  const how = { __proto__: null, protocols: [], compresses: true, url: "", unix: "" };
  if (second === undefined) return how;
  if (!isObject(second) || Symbol.iterator in second) {
    how.protocols = isObject(second) ? Array.from(second, p => `${p}`) : [`${second}`];
    return how;
  }
  const [headers, protocols, protocol, tls, proxy, compresses] = ["headers", "protocols", "protocol", "tls", "proxy", "perMessageDeflate"].map(name => optionOf(second, name));
  how.headers = headers ?? undefined;
  if (headers != null && !isObject(headers)) throw new TypeError("Type error");
  if (isObject(headers) && Object.values(headers).some(v => typeof v === "string" && /[^\0-\xff]/.test(v))) throw new TypeError("Type error");
  const wanted = protocols ?? protocol;
  if (isObject(wanted) && wanted[Symbol.iterator] == null) throw new TypeError("Type error");
  if (wanted != null) how.protocols = isObject(wanted) ? Array.from(wanted, p => `${p}`) : [`${wanted}`];
  how.tls = tls;
  how.compresses = !!compresses || !hasOption(second, "perMessageDeflate");
  readProxy(how, proxy);
  net.checkTls(tls, how.proxyTls);
  return how;
}

function textOf(v) {
  if (typeof v === "symbol") throw new TypeError("Cannot convert a Symbol value to a string");
  return `${v}`;
}

function payloadOf(name, v) {
  if (net.isElsewhere(v)) throw new Error(`${name} cannot send a file- or S3-backed Blob synchronously; await blob.bytes() first`);
  if (!ArrayBuffer.isView(v) && !isAnyArrayBuffer(v)) return net.isBlob(v) ? v : textOf(v);
  const buffer = ArrayBuffer.isView(v) ? v.buffer : v;
  if (isSharedArrayBuffer(buffer) || buffer.resizable) {
    const message = `Argument 1 ('data') to WebSocket.${name} must be an instance of ArrayBuffer${buffer === v ? "" : "View"}`;
    throw errors.withCode("ERR_INVALID_ARG_TYPE", message);
  }
  return v;
}

const isValidCode = code => (code >= 1000 && code <= 1014 && (code < 1004 || code > 1006)) || (code >= 3000 && code <= 4999);

function clamped(v) {
  const n = Math.min(Math.max(+v || 0, 0), 65535);
  const rounded = Math.round(n);
  return rounded - n === 0.5 && rounded % 2 === 1 ? rounded - 1 : rounded;
}

class WebSocket extends EventTarget {
  #wire;
  #target;
  #state = CONNECTING;
  #protocol = "";
  #extensions = "";
  #binaryType = "nodebuffer";
  /** What has been sent after it was closed */
  #dropped = 0;

  static {
    exports.reference = (socket, yes) => socket.#wire.reference(yes);
    exports.wireOf = socket => socket.#wire;
  }

  constructor(url, protocols = undefined) {
    if (arguments.length === 0) throw errors.ERR_MISSING_ARGS.plain();
    if (typeof url === "symbol") throw new TypeError("Cannot convert a Symbol value to a string");
    super();
    const text = `${url}`.toWellFormed();
    const how = optionsFrom(protocols);
    this.#target = targetOf(text, how.protocols);
    how.protocols = how.protocols.join(", ");
    how.url = this.#target.url;
    how.unix = this.#target.unix;
    this.#wire = net.dial(how, (what, a, b) => this.#hear(what, a, b));
  }

  #fire(event) {
    dispatchAt(this, trusted(event));
  }

  #deliver(message) {
    if (listenersOf(this, "message").length > 0) this.#fire(message);
    else setImmediate(() => this.#state === OPEN && this.#fire(message));
  }

  /** To node:diagnostics_channel */
  #publish(event, ...about) {
    binding.diagnosticsHook("undici:websocket")?.(event, this, ...about);
  }

  #publishBytes(event, data) {
    binding.diagnosticsHook("undici:websocket")?.(event, this, Buffer.from(net.isBlob(data) ? net.contents(data) : data));
  }

  #closed(code, reason, wasClean) {
    this.#state = CLOSED;
    this.#publish(1, code, reason);
    this.#fire(new CloseEvent("close", { __proto__: null, code, reason, wasClean }));
  }

  #failed(complaint, cause) {
    const message = `WebSocket connection to '${withoutCredentials(this.#target.href)}' failed: ${complaint}`;
    const error = isObject(cause) ? cause : Object.assign(new Error(message), cause && { code: cause });
    this.#wire.traceFailure(error, this.#state === CLOSING);
    this.#state = CLOSED;
    this.#fire(new ErrorEvent("error", { __proto__: null, message, error }));
    this.#closed(1006, "", false);
  }

  #hear(what, a, b) {
    if (this.#state === CLOSED) return;
    if (what === "message") return this.#state === OPEN && this.#deliver(new MessageEvent(what, { __proto__: null, data: a, origin: this.#target.origin }));
    if (what === "close" || what === "cut") return this.#closed(a, b, what === "close");
    if (what === "error") return this.#failed(a, b);
    if (what === "closing" || what === "gone") return void (this.#state = what === "gone" ? CLOSED : CLOSING);
    if (what === "broke") return typeof a === "string" ? this.#publish(3, a) : this.#publish(2, { errno: a, code: b }, "read");
    if (what === "ping" || what === "pong") this.#publishBytes(what === "ping" ? 4 : 5, a);
    if (what !== "open") return listenersOf(this, what).length > 0 && this.#fire(new MessageEvent(what, { __proto__: null, data: a }));
    this.#state = OPEN;
    [this.#protocol, this.#extensions] = a;
    if (b !== undefined) this.#publish(0, b[0].statusCode, b[0].statusMessage, b[0].rawHeaders, b[1], b[2]);
    this.#fire(new Event("open"));
  }

  get URL() {
    return this.#target.href;
  }

  get url() {
    return this.#target.href;
  }

  get readyState() {
    return this.#state;
  }

  get bufferedAmount() {
    return this.#wire.buffered() + this.#dropped;
  }

  get protocol() {
    return this.#protocol;
  }

  get extensions() {
    return this.#extensions;
  }

  get binaryType() {
    return this.#binaryType;
  }

  set binaryType(v) {
    const type = `${v}`;
    if (!["blob", "arraybuffer", "nodebuffer"].includes(type)) return void console.error(`'${type}' is not a valid value for binaryType; binaryType remains unchanged.`);
    this.#wire.setBinaryType((this.#binaryType = type));
  }

  #transmit(how, payload) {
    if (this.#state === CONNECTING) throw new DOMException("The object is in an invalid state.", "InvalidStateError");
    if (this.#state === OPEN) this.#wire[how](payload);
    else if (how === "send") this.#dropped += this.#wire.sizeOf(payload);
  }

  send(data) {
    if (arguments.length === 0) throw errors.ERR_MISSING_ARGS.plain();
    this.#transmit("send", payloadOf("send", data));
  }

  close(code = undefined, reason = undefined) {
    const number = code === undefined ? 0 : clamped(code);
    const text = reason === undefined ? "" : textOf(reason).toWellFormed();
    if (code !== undefined && !isValidCode(number)) {
      const rule = "1000-1014, excluding the reserved codes 1004-1006, or in the range of 3000 to 4999";
      throw new DOMException(`The close code must be a valid WebSocket close code (${rule}). Received ${number}.`, "InvalidAccessError");
    }
    const size = this.#wire.sizeOf(text);
    if (size > 123) throw new SyntaxError(`The close reason must not be greater than 123 UTF-8 bytes. Received ${size} bytes.`);
    if (this.#state >= CLOSING) return;
    this.#state = CLOSING;
    this.#wire.close(number || (text ? 1000 : 0), text);
  }

  ping(data) {
    this.#transmit("ping", data == null ? "" : payloadOf("ping", data));
  }

  pong(data) {
    this.#transmit("pong", data == null ? "" : payloadOf("pong", data));
  }

  terminate() {
    if (this.#state === CLOSED) return;
    this.#state = CLOSING;
    this.#wire.terminate();
  }

  pause() {
    return this.#state <= OPEN && this.#wire.pause(true);
  }

  resume() {
    return this.#state <= OPEN && this.#wire.pause(false);
  }

  get isPaused() {
    return this.#state <= OPEN && this.#wire.isPaused();
  }
}

errors.webInterface(WebSocket);
const later = Object.getOwnPropertyDescriptors(WebSocket.prototype);
for (const name of Object.keys(later).slice(5)) delete WebSocket.prototype[name];
for (const name of Reflect.ownKeys(later)) Object.setPrototypeOf(later[name], null);
for (const type of ["open", "message", "error", "close"]) handlerProperty(WebSocket.prototype, type);
Object.defineProperties(WebSocket.prototype, later);
Object.defineProperty(WebSocket.prototype, "URL", { __proto__: null, enumerable: false });
for (const o of [WebSocket, WebSocket.prototype]) STATES.forEach((name, value) => Object.defineProperty(o, name, { __proto__: null, value, enumerable: true }));
exports.WebSocket = WebSocket;

exports.dialForWs = (url, options, owner, handlers) => {
  const how = optionsFrom(options);
  if (/[^\t -~\x80-\xff]/.test(optionOf(options, "extensions") ?? ""))
    throw Object.assign(new TypeError('Invalid character in header content ["Sec-WebSocket-Extensions"]'), { code: "ERR_INVALID_CHAR" });
  how.protocols = how.protocols.join(", ");
  return net.dialForWs(Object.assign(how, targetOf(`${url}`.toWellFormed(), [])), options, owner, handlers);
};

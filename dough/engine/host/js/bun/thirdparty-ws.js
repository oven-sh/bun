// From Bun's src/js/thirdparty/ws by tools/port-node.ts
"use strict";
const { $ERR_HTTP_HEADERS_SENT, $ERR_STREAM_DESTROYED, $getAsyncContext, $isArray, $isCallable, $isObject, $makeAbortError, $natives, $private } = require("internal/net-natives");
var EventEmitter = require("events"), {
  createWebSocket,
  createWebSocketOverStream,
  detach,
  feed,
  remoteAddress,
  sendFrame: clientSendFrame,
  setRef,
  streamClosed
} = $natives.createWebSocketBindingForWs, upgradeSocketToWebSocket = $natives.upgradeSocketToWebSocket, closedWithAllDataSent = $natives.closedWithAllDataSent, serverSendFrame = $natives.sendWebSocketFrame, BINARY_TYPES = ["nodebuffer", "arraybuffer", "fragments", "blob"];
var EMPTY_BUFFER = Buffer.alloc(0);
var NOOP = () => {}, kAborted = Symbol("kAborted"), kCallbacks = Symbol("kCallbacks"), kFirstFragment = Symbol("kFirstFragment"), kForOnEventAttribute = Symbol("kIsForOnEventAttribute"), kHandshake = Symbol("kHandshake"), kFinalCallback = Symbol("kFinalCallback"), kHandshakeTimer = Symbol("kHandshakeTimer"), kIdentityError = Symbol("kIdentityError"), kHeaders = Symbol("kHeaders"), kInternalSocketData = Symbol.for("::bunternal::"), kListener = Symbol("kListener"), kNative = Symbol("kNative"), kNativeOptions = Symbol("kNativeOptions"), kOptions = Symbol("kOptions"), kRemoveAbortListener = Symbol("kRemoveAbortListener"), kProxyUrl = Symbol("kProxyUrl"), kRequest = Symbol("kRequest"), kResponse = Symbol("kResponse"), kStatusCode = Symbol("status-code"), kThrowSynchronously = Symbol("kThrowSynchronously"), kTransport = Symbol("kTransport"), kUrl = Symbol("kUrl"), kWebSocket = Symbol("websocket"), kWriteCallback = Symbol("kWriteCallback");
var protocolVersions = [8, 13], readyStates = ["CONNECTING", "OPEN", "CLOSING", "CLOSED"], subprotocolRegex = /^[!#$%&'*+\-.0-9A-Z^_`|a-z~]+$/, keyRegex = /^[+/0-9A-Za-z]{22}==$/, http, kHeaderSource, kLeaveHttp, serverSymbol, kSocketHandle = Symbol("kSocketHandle");
function lazyHttp() {
  return http ??= require("http");
}
var tokenChars = [
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  1,
  0,
  1,
  1,
  1,
  1,
  1,
  0,
  0,
  1,
  1,
  0,
  1,
  1,
  0,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  0,
  0,
  0,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  0,
  1,
  0,
  1,
  0
];
function isValidStatusCode(code) {
  return code >= 1000 && code <= 1014 && code !== 1004 && code !== 1005 && code !== 1006 || code >= 3000 && code <= 4999;
}
function isBlob(value) {
  return typeof value === "object" && value instanceof Blob;
}
function toBuffer(data) {
  if (Buffer.isBuffer(data))
    return data;
  if (data instanceof ArrayBuffer)
    return Buffer.from(data);
  if (ArrayBuffer.isView(data))
    return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  if (data instanceof SharedArrayBuffer)
    return Buffer.from(new Uint8Array(data));
  return Buffer.from(data);
}
function toArrayBuffer(buf) {
  if (buf.length === buf.buffer.byteLength)
    return buf.buffer;
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length);
}
function subprotocolParse(header) {
  let protocols = /* @__PURE__ */ new Set, start = -1, end = -1, i = 0;
  for (i;i < header.length; i++) {
    let code = header.charCodeAt(i);
    if (end === -1 && tokenChars[code] === 1) {
      if (start === -1)
        start = i;
    } else if (i !== 0 && (code === 32 || code === 9)) {
      if (end === -1 && start !== -1)
        end = i;
    } else if (code === 44) {
      if (start === -1)
        throw SyntaxError(`Unexpected character at index ${i}`);
      if (end === -1)
        end = i;
      let protocol = header.slice(start, end);
      if (protocols.has(protocol))
        throw SyntaxError(`The "${protocol}" subprotocol is duplicated`);
      protocols.add(protocol), start = end = -1;
    } else
      throw SyntaxError(`Unexpected character at index ${i}`);
  }
  if (start === -1 || end !== -1)
    throw SyntaxError("Unexpected end of input");
  let protocol = header.slice(start, i);
  if (protocols.has(protocol))
    throw SyntaxError(`The "${protocol}" subprotocol is duplicated`);
  return protocols.add(protocol), protocols;
}
function extensionPush(dest, name, elem) {
  if (dest[name] === void 0)
    dest[name] = [elem];
  else
    dest[name].push(elem);
}
function extensionParse(header) {
  let offers = Object.create(null), params = Object.create(null), mustUnescape = !1, isEscaping = !1, inQuotes = !1, extensionName, paramName, start = -1, code = -1, end = -1, i = 0;
  for (;i < header.length; i++)
    if (code = header.charCodeAt(i), extensionName === void 0)
      if (end === -1 && tokenChars[code] === 1) {
        if (start === -1)
          start = i;
      } else if (i !== 0 && (code === 32 || code === 9)) {
        if (end === -1 && start !== -1)
          end = i;
      } else if (code === 59 || code === 44) {
        if (start === -1)
          throw SyntaxError(`Unexpected character at index ${i}`);
        if (end === -1)
          end = i;
        let name = header.slice(start, end);
        if (code === 44)
          extensionPush(offers, name, params), params = Object.create(null);
        else
          extensionName = name;
        start = end = -1;
      } else
        throw SyntaxError(`Unexpected character at index ${i}`);
    else if (paramName === void 0)
      if (end === -1 && tokenChars[code] === 1) {
        if (start === -1)
          start = i;
      } else if (code === 32 || code === 9) {
        if (end === -1 && start !== -1)
          end = i;
      } else if (code === 59 || code === 44) {
        if (start === -1)
          throw SyntaxError(`Unexpected character at index ${i}`);
        if (end === -1)
          end = i;
        if (extensionPush(params, header.slice(start, end), !0), code === 44)
          extensionPush(offers, extensionName, params), params = Object.create(null), extensionName = void 0;
        start = end = -1;
      } else if (code === 61 && start !== -1 && end === -1)
        paramName = header.slice(start, i), start = end = -1;
      else
        throw SyntaxError(`Unexpected character at index ${i}`);
    else if (isEscaping) {
      if (tokenChars[code] !== 1)
        throw SyntaxError(`Unexpected character at index ${i}`);
      if (start === -1)
        start = i;
      else if (!mustUnescape)
        mustUnescape = !0;
      isEscaping = !1;
    } else if (inQuotes)
      if (tokenChars[code] === 1) {
        if (start === -1)
          start = i;
      } else if (code === 34 && start !== -1)
        inQuotes = !1, end = i;
      else if (code === 92)
        isEscaping = !0;
      else
        throw SyntaxError(`Unexpected character at index ${i}`);
    else if (code === 34 && header.charCodeAt(i - 1) === 61)
      inQuotes = !0;
    else if (end === -1 && tokenChars[code] === 1) {
      if (start === -1)
        start = i;
    } else if (start !== -1 && (code === 32 || code === 9)) {
      if (end === -1)
        end = i;
    } else if (code === 59 || code === 44) {
      if (start === -1)
        throw SyntaxError(`Unexpected character at index ${i}`);
      if (end === -1)
        end = i;
      let value = header.slice(start, end);
      if (mustUnescape)
        value = value.replace(/\\/g, ""), mustUnescape = !1;
      if (extensionPush(params, paramName, value), code === 44)
        extensionPush(offers, extensionName, params), params = Object.create(null), extensionName = void 0;
      paramName = void 0, start = end = -1;
    } else
      throw SyntaxError(`Unexpected character at index ${i}`);
  if (start === -1 || inQuotes || code === 32 || code === 9)
    throw SyntaxError("Unexpected end of input");
  if (end === -1)
    end = i;
  let token = header.slice(start, end);
  if (extensionName === void 0)
    extensionPush(offers, token, params);
  else {
    if (paramName === void 0)
      extensionPush(params, token, !0);
    else if (mustUnescape)
      extensionPush(params, paramName, token.replace(/\\/g, ""));
    else
      extensionPush(params, paramName, token);
    extensionPush(offers, extensionName, params);
  }
  return offers;
}
function extensionFormat(extensions) {
  return Object.keys(extensions).map((extension) => {
    let configurations = extensions[extension];
    if (!$isArray(configurations))
      configurations = [configurations];
    return configurations.map((params) => [extension].concat(Object.keys(params).map((k) => {
      let values = params[k];
      if (!$isArray(values))
        values = [values];
      return values.map((v) => v === !0 ? k : `${k}=${v}`).join("; ");
    })).join("; ")).join(", ");
  }).join(", ");
}
var extensionName = "permessage-deflate";

class PerMessageDeflate {
  constructor(options) {
    this._options = options || {}, this._threshold = this._options.threshold !== void 0 ? this._options.threshold : 1024, this._isServer = !!this._options.isServer, this.params = null;
  }
  static get extensionName() {
    return extensionName;
  }
  offer() {
    let params = {}, { serverNoContextTakeover, clientNoContextTakeover, serverMaxWindowBits, clientMaxWindowBits } = this._options;
    if (serverNoContextTakeover)
      params.server_no_context_takeover = !0;
    if (clientNoContextTakeover)
      params.client_no_context_takeover = !0;
    if (serverMaxWindowBits)
      params.server_max_window_bits = serverMaxWindowBits;
    if (clientMaxWindowBits)
      params.client_max_window_bits = clientMaxWindowBits;
    else if (clientMaxWindowBits == null)
      params.client_max_window_bits = !0;
    return params;
  }
  accept(configurations) {
    return configurations = this.normalizeParams(configurations), this.params = this._isServer ? this.acceptAsServer(configurations) : this.acceptAsClient(configurations), this.params;
  }
  cleanup() {}
  acceptAsServer(offers) {
    let opts = this._options, accepted = offers.find((params) => {
      if (opts.serverNoContextTakeover === !1 && params.server_no_context_takeover || params.server_max_window_bits && (opts.serverMaxWindowBits === !1 || typeof opts.serverMaxWindowBits === "number" && opts.serverMaxWindowBits > params.server_max_window_bits) || typeof opts.clientMaxWindowBits === "number" && (typeof params.client_max_window_bits === "number" ? opts.clientMaxWindowBits > params.client_max_window_bits : !params.client_max_window_bits))
        return !1;
      return !0;
    });
    if (!accepted)
      throw Error("None of the extension offers can be accepted");
    if (opts.serverNoContextTakeover)
      accepted.server_no_context_takeover = !0;
    if (opts.clientNoContextTakeover)
      accepted.client_no_context_takeover = !0;
    let { serverMaxWindowBits, clientMaxWindowBits } = opts;
    if (typeof serverMaxWindowBits === "number")
      accepted.server_max_window_bits = serverMaxWindowBits;
    if (typeof clientMaxWindowBits === "number")
      accepted.client_max_window_bits = clientMaxWindowBits;
    else if (accepted.client_max_window_bits === !0 || clientMaxWindowBits === !1)
      delete accepted.client_max_window_bits;
    return accepted;
  }
  acceptAsClient(response) {
    let params = response[0], { clientNoContextTakeover, clientMaxWindowBits } = this._options;
    if (clientNoContextTakeover === !1 && params.client_no_context_takeover)
      throw Error('Unexpected parameter "client_no_context_takeover"');
    if (!params.client_max_window_bits) {
      if (typeof clientMaxWindowBits === "number")
        params.client_max_window_bits = clientMaxWindowBits;
    } else if (clientMaxWindowBits === !1 || typeof clientMaxWindowBits === "number" && params.client_max_window_bits > clientMaxWindowBits)
      throw Error('Unexpected or invalid parameter "client_max_window_bits"');
    return params;
  }
  normalizeParams(configurations) {
    return configurations.forEach((params) => {
      Object.keys(params).forEach((key) => {
        let value = params[key];
        if (value.length > 1)
          throw Error(`Parameter "${key}" must have only a single value`);
        if (value = value[0], key === "client_max_window_bits") {
          if (value !== !0) {
            let num = +value;
            if (!Number.isInteger(num) || num < 8 || num > 15)
              throw TypeError(`Invalid value for parameter "${key}": ${value}`);
            value = num;
          } else if (!this._isServer)
            throw TypeError(`Invalid value for parameter "${key}": ${value}`);
        } else if (key === "server_max_window_bits") {
          let num = +value;
          if (!Number.isInteger(num) || num < 8 || num > 15)
            throw TypeError(`Invalid value for parameter "${key}": ${value}`);
          value = num;
        } else if (key === "client_no_context_takeover" || key === "server_no_context_takeover") {
          if (value !== !0)
            throw TypeError(`Invalid value for parameter "${key}": ${value}`);
        } else
          throw Error(`Unknown parameter "${key}"`);
        params[key] = value;
      });
    }), configurations;
  }
}
var kCode = Symbol("kCode"), kData = Symbol("kData"), kError = Symbol("kError"), kMessage = Symbol("kMessage"), kReason = Symbol("kReason"), kTarget = Symbol("kTarget"), kType = Symbol("kType"), kWasClean = Symbol("kWasClean");

class Event {
  constructor(type) {
    this[kTarget] = null, this[kType] = type;
  }
  get target() {
    return this[kTarget];
  }
  get type() {
    return this[kType];
  }
}
Object.defineProperty(Event.prototype, "target", { enumerable: !0 });
Object.defineProperty(Event.prototype, "type", { enumerable: !0 });

class CloseEvent extends Event {
  constructor(type, options = {}) {
    super(type);
    this[kCode] = options.code === void 0 ? 0 : options.code, this[kReason] = options.reason === void 0 ? "" : options.reason, this[kWasClean] = options.wasClean === void 0 ? !1 : options.wasClean;
  }
  get code() {
    return this[kCode];
  }
  get reason() {
    return this[kReason];
  }
  get wasClean() {
    return this[kWasClean];
  }
}
Object.defineProperty(CloseEvent.prototype, "code", { enumerable: !0 });
Object.defineProperty(CloseEvent.prototype, "reason", { enumerable: !0 });
Object.defineProperty(CloseEvent.prototype, "wasClean", { enumerable: !0 });

class ErrorEvent extends Event {
  constructor(type, options = {}) {
    super(type);
    this[kError] = options.error === void 0 ? null : options.error, this[kMessage] = options.message === void 0 ? "" : options.message;
  }
  get error() {
    return this[kError];
  }
  get message() {
    return this[kMessage];
  }
}
Object.defineProperty(ErrorEvent.prototype, "error", { enumerable: !0 });
Object.defineProperty(ErrorEvent.prototype, "message", { enumerable: !0 });

class MessageEvent extends Event {
  constructor(type, options = {}) {
    super(type);
    this[kData] = options.data === void 0 ? null : options.data;
  }
  get data() {
    return this[kData];
  }
}
Object.defineProperty(MessageEvent.prototype, "data", { enumerable: !0 });
function callListener(listener, thisArg, event) {
  let handleEvent = typeof listener === "object" && listener.handleEvent;
  if (handleEvent)
    handleEvent.call(listener, event);
  else
    listener.call(thisArg, event);
}
function addEventListener(type, handler, options = {}) {
  for (let listener of this.listeners(type))
    if (!options[kForOnEventAttribute] && listener[kListener] === handler && !listener[kForOnEventAttribute])
      return;
  let wrapper;
  if (type === "message")
    wrapper = function onMessage(data, isBinary) {
      let event = new MessageEvent("message", {
        data: isBinary ? data : data.toString()
      });
      event[kTarget] = this, callListener(handler, this, event);
    };
  else if (type === "close")
    wrapper = function onClose(code, message) {
      let event = new CloseEvent("close", {
        code,
        reason: message.toString(),
        wasClean: this._closeFrameReceived && this._closeFrameSent
      });
      event[kTarget] = this, callListener(handler, this, event);
    };
  else if (type === "error")
    wrapper = function onError(error) {
      let event = new ErrorEvent("error", {
        error,
        message: error.message
      });
      event[kTarget] = this, callListener(handler, this, event);
    };
  else if (type === "open")
    wrapper = function onOpen() {
      let event = new Event("open");
      event[kTarget] = this, callListener(handler, this, event);
    };
  else if (type === "ping" || type === "pong")
    wrapper = function onControl(data) {
      let event = new MessageEvent(type, { data });
      event[kTarget] = this, callListener(handler, this, event);
    };
  else
    return;
  if (wrapper[kForOnEventAttribute] = !!options[kForOnEventAttribute], wrapper[kListener] = handler, options.once)
    this.once(type, wrapper);
  else
    this.on(type, wrapper);
}
function removeEventListener(type, handler) {
  for (let listener of this.listeners(type))
    if (listener[kListener] === handler && !listener[kForOnEventAttribute]) {
      this.removeListener(type, listener);
      break;
    }
}

class WebSocket extends EventEmitter {
  constructor(address, protocols, options) {
    super();
    if (this._binaryType = BINARY_TYPES[0], this._bufferedAmount = 0, this._closeCode = 1006, this._closeFrameReceived = !1, this._closeFrameSent = !1, this._closeMessage = EMPTY_BUFFER, this._closeTimer = null, this._errorEmitted = !1, this._extensions = {}, this._paused = !1, this._protocol = "", this._readyState = 0, this._receiver = null, this._sender = null, this._socket = null, this[kNative] = null, this[kCallbacks] = null, this[kFirstFragment] = !0, this[kTransport] = 0, this[kWriteCallback] = void 0, address !== null) {
      if (this._isServer = !1, this._redirects = 0, protocols === void 0)
        protocols = protocolsOption(options);
      else if (!$isArray(protocols))
        if (typeof protocols === "object" && protocols !== null)
          options = protocols, protocols = protocolsOption(options);
        else
          protocols = [protocols];
      initAsClient(this, address, protocols, options);
    } else
      this._autoPong = options.autoPong, this._closeTimeout = options.closeTimeout, this._isServer = !0;
  }
  get binaryType() {
    return this._binaryType;
  }
  set binaryType(type) {
    if (!BINARY_TYPES.includes(type))
      return;
    this._binaryType = type;
  }
  get bufferedAmount() {
    if (this[kNative] === null)
      return this._bufferedAmount;
    return this._bufferedAmount + nativeBufferedAmount(this);
  }
  get extensions() {
    return Object.keys(this._extensions).join();
  }
  get isPaused() {
    return this._paused;
  }
  get protocol() {
    return this._protocol;
  }
  get readyState() {
    return this._readyState;
  }
  get url() {
    return this._url;
  }
  setSocket(socket, head, options) {
    let maxPayload = Math.max(options.maxPayload | 0, 0), native;
    if (options[kResponse] && head.length === 0 && socket.readableLength === 0) {
      if (this[kSocketHandle] = socket._handle, native = upgradeSocketToWebSocket(options[kResponse], this[kSocketHandle], this, serverHandlers, options[kHandshake], maxPayload, (this._autoPong ? 1 : 0) | (options.skipUTF8Validation ? 2 : 0), nativeDeflateParams(this)), native === void 0 && socket.destroyed)
        return !1;
    }
    if (native !== void 0)
      this[kNative] = native, this[kTransport] = 1;
    else {
      if (options[kHandshake])
        socket.write(options[kHandshake]);
      this[kNative] = createWebSocketOverStream({
        isServer: this._isServer,
        url: this._url || "",
        protocol: this._protocol,
        extensions: this.extensions,
        maxPayload,
        autoPong: !1,
        skipUTF8Validation: !!options.skipUTF8Validation,
        deflate: nativeDeflateParams(this)
      }, this, clientHandlers), this[kTransport] = 2;
    }
    if (this._socket = socket, socket[kWebSocket] = this, socket.setTimeout)
      socket.setTimeout(0);
    if (socket.on("close", socketOnClose), socket.on("error", socketOnError), socket.on("end", socketOnEnd), this[kTransport] === 2) {
      if (socket.setNoDelay)
        socket.setNoDelay();
      if (head.length > 0)
        socket.unshift(head);
      socket.on("data", socketOnData);
    }
    return this._readyState = 1, this.emit("open"), !0;
  }
  emitClose() {
    this._readyState = 3;
    try {
      settleCallbacks(this, !wroteEverything(this));
    } finally {
      finishStream(this), this.emit("close", this._closeCode, this._closeMessage);
    }
  }
  close(code, data) {
    if (this.readyState === 3)
      return;
    if (this.readyState === 0) {
      abortHandshake(this, this._req, "WebSocket was closed before the connection was established");
      return;
    }
    if (this.readyState === 2)
      return;
    if (code === void 0)
      data = void 0;
    else if (typeof code !== "number" || !isValidStatusCode(code))
      throw TypeError("First argument must be a valid error code number");
    else if (data === void 0 || !data.length)
      data = void 0;
    else {
      if (Buffer.byteLength(data) > 123)
        throw RangeError("The message must not be greater than 123 bytes");
      if (typeof data !== "string") {
        if (!(data instanceof Uint8Array))
          throw TypeError("Second argument must be a string or a Uint8Array");
        if (data = toBuffer(data).toString(), Buffer.byteLength(data) > 123)
          throw RangeError("The message must not be greater than 123 bytes");
      }
    }
    if (this._closeFrameSent = !0, this._readyState = 2, setCloseTimer(this), this[kTransport] === 1)
      this[kNative].close(code === void 0 ? 1005 : code, data);
    else
      this[kNative].close(code, data);
  }
  pause() {
    if (this.readyState === 0 || this.readyState === 3)
      return;
    if (this._paused = !0, this[kTransport] !== 0)
      this._socket.pause();
    this[kNative].pause();
  }
  ping(data, mask, cb) {
    sendControl(this, 9, data, mask, cb);
  }
  pong(data, mask, cb) {
    sendControl(this, 10, data, mask, cb);
  }
  resume() {
    if (this.readyState === 0 || this.readyState === 3)
      return;
    if (this._paused = !1, this[kTransport] !== 0)
      this._socket.resume();
    this[kNative].resume();
  }
  send(data, options, cb) {
    if (this.readyState === 0)
      throw Error("WebSocket is not open: readyState 0 (CONNECTING)");
    if (typeof options === "function")
      cb = options, options = void 0;
    if (typeof data === "number")
      data = data.toString();
    if (this.readyState !== 1) {
      sendAfterClose(this, data, cb);
      return;
    }
    let binary = typeof data !== "string", compress = !0, fin = !0;
    if ($isObject(options)) {
      if ("binary" in options)
        binary = options.binary;
      if ("compress" in options)
        compress = options.compress;
      if ("fin" in options)
        fin = options.fin;
    }
    if (!data)
      data = EMPTY_BUFFER;
    else if (typeof data !== "string" && !isBlob(data))
      data = toBuffer(data);
    let opcode = binary ? 2 : 1;
    if (this[kFirstFragment]) {
      let perMessageDeflate = this._extensions[extensionName];
      if (!perMessageDeflate)
        compress = !1;
      else if (compress && perMessageDeflate.params[this._isServer ? "server_no_context_takeover" : "client_no_context_takeover"])
        compress = (typeof data === "string" ? Buffer.byteLength(data) : isBlob(data) ? data.size : data.length) >= perMessageDeflate._threshold;
    } else
      compress = !1, opcode = 0;
    let transport = this[kTransport];
    if (transport === 1) {
      let status = serverSendFrame(this[kNative], data, opcode, !!fin, !!compress);
      this[kFirstFragment] = !!fin, scheduleSendCallback(this, status === -1, cb);
    } else if (transport === 0) {
      let sent = clientSendFrame(this[kNative], data, opcode, !!fin, !!compress);
      this[kFirstFragment] = !!fin, scheduleSendCallback(this, sent === !1 || this[kNative].bufferedAmount !== 0, cb);
    } else {
      this[kWriteCallback] = cb ? waitingCallback(cb) : void 0;
      try {
        clientSendFrame(this[kNative], data, opcode, !!fin, !!compress);
      } catch (err) {
        throw this[kWriteCallback] = void 0, err;
      }
      this[kFirstFragment] = !!fin, flushUnusedWriteCallback(this);
    }
  }
  terminate() {
    if (this.readyState === 3)
      return;
    if (this.readyState === 0) {
      abortHandshake(this, this._req, "WebSocket was closed before the connection was established");
      return;
    }
    if (this[kNative] === null)
      return;
    this._readyState = 2, destroySocket(this);
  }
}
for (let i = 0;i < readyStates.length; i++) {
  let descriptor = { enumerable: !0, value: i };
  Object.defineProperty(WebSocket, readyStates[i], descriptor), Object.defineProperty(WebSocket.prototype, readyStates[i], descriptor);
}
["binaryType", "bufferedAmount", "extensions", "isPaused", "protocol", "readyState", "url"].forEach((property) => {
  Object.defineProperty(WebSocket.prototype, property, { enumerable: !0 });
});
["open", "error", "close", "message"].forEach((method) => {
  Object.defineProperty(WebSocket.prototype, `on${method}`, {
    configurable: !0,
    enumerable: !0,
    get() {
      for (let listener of this.listeners(method))
        if (listener[kForOnEventAttribute])
          return listener[kListener];
      return null;
    },
    set(handler) {
      for (let listener of this.listeners(method))
        if (listener[kForOnEventAttribute]) {
          this.removeListener(method, listener);
          break;
        }
      if (typeof handler !== "function")
        return;
      this.addEventListener(method, handler, {
        [kForOnEventAttribute]: !0
      });
    }
  });
});
WebSocket.prototype.addEventListener = addEventListener;
WebSocket.prototype.removeEventListener = removeEventListener;
function protocolsOption(options) {
  let protocols = options?.protocols;
  if (protocols === void 0)
    return [];
  return $isArray(protocols) ? protocols : [protocols];
}
function sendControl(websocket, opcode, data, mask, cb) {
  if (websocket.readyState === 0)
    throw Error("WebSocket is not open: readyState 0 (CONNECTING)");
  if (typeof data === "function")
    cb = data, data = mask = void 0;
  else if (typeof mask === "function")
    cb = mask, mask = void 0;
  if (typeof data === "number")
    data = data.toString();
  if (websocket.readyState !== 1) {
    sendAfterClose(websocket, data, cb);
    return;
  }
  let native = websocket[kNative], isStream = websocket[kTransport] === 2;
  if (!data)
    data = void 0;
  else {
    if (typeof data !== "string" && !isBlob(data))
      data = toBuffer(data);
    if ((typeof data === "string" ? Buffer.byteLength(data) : isBlob(data) ? data.size : data.length) > 125)
      throw RangeError("The data size must not be greater than 125 bytes");
  }
  if (isStream)
    websocket[kWriteCallback] = cb ? waitingCallback(cb) : void 0;
  try {
    if (opcode === 9)
      native.ping(data);
    else
      native.pong(data);
  } catch (err) {
    throw websocket[kWriteCallback] = void 0, err;
  }
  if (isStream)
    flushUnusedWriteCallback(websocket);
  else
    scheduleSendCallback(websocket, endedNatively(websocket) || nativeBufferedAmount(websocket) !== 0, cb);
}
function endedNatively(websocket) {
  return websocket[kTransport] === 0 && websocket[kNative].readyState !== 1;
}
function nativeBufferedAmount(websocket) {
  switch (websocket[kTransport]) {
    case 0:
      return websocket[kNative].bufferedAmount;
    case 1:
      return websocket[kNative].getBufferedAmount();
    default:
      return websocket._socket.writableLength;
  }
}
function waitingCallback(callback) {
  return { callback, asyncContext: $getAsyncContext() };
}
function runWaitingCallback(entry, err) {
  let { callback, asyncContext } = entry;
  if (callback === void 0)
    return;
  if (entry.callback = void 0, asyncContext === $getAsyncContext())
    callback(err);
  else
    require("internal/bun/async_context_frame").run(asyncContext, callback, void 0, err);
}
function scheduleSendCallback(websocket, buffered, cb) {
  if (buffered) {
    if (cb)
      (websocket[kCallbacks] ??= []).push(waitingCallback(cb));
    return;
  }
  let queued = websocket[kCallbacks];
  if (queued !== null) {
    websocket[kCallbacks] = null;
    for (let i = 0;i < queued.length; i++)
      process.nextTick(runWaitingCallback, queued[i], null);
  }
  if (cb)
    process.nextTick(cb, null);
}
function flushUnusedWriteCallback(websocket) {
  let entry = websocket[kWriteCallback];
  if (entry === void 0)
    return;
  websocket[kWriteCallback] = void 0, process.nextTick(runWaitingCallback, entry, $ERR_STREAM_DESTROYED("write"));
}
function settleCallbacks(websocket, failed) {
  let callbacks = websocket[kCallbacks];
  if (callbacks === null)
    return;
  websocket[kCallbacks] = null, runCallbacks(callbacks, 0, failed ? $ERR_STREAM_DESTROYED("write") : null);
}
function wroteEverything(websocket) {
  return websocket[kTransport] === 1 && closedWithAllDataSent(websocket[kSocketHandle]);
}
function runCallbacks(callbacks, start, err) {
  let i = start;
  try {
    for (;i < callbacks.length; i++)
      runWaitingCallback(callbacks[i], err);
  } finally {
    if (++i < callbacks.length)
      process.nextTick(runCallbacks, callbacks, i, err);
  }
}
function sendAfterClose(websocket, data, cb) {
  if (data)
    websocket._bufferedAmount += isBlob(data) ? data.size : toBuffer(data).length;
  if (cb) {
    let err = Error(`WebSocket is not open: readyState ${websocket.readyState} (${readyStates[websocket.readyState]})`);
    process.nextTick(cb, err);
  }
}
function emitErrorAndClose(websocket, err) {
  websocket._readyState = 2, websocket._errorEmitted = !0, websocket.emit("error", err), websocket.emitClose();
}
function emitError(websocket, err) {
  websocket._errorEmitted = !0, websocket.emit("error", err);
}
function emitWebSocketClose(websocket) {
  websocket.emitClose();
}
function abortHandshake(websocket, req, message, upgraded = !1) {
  websocket._readyState = 2;
  let err = Error(message);
  Error.captureStackTrace(err, abortHandshake), req[kAborted] = !0, req.abort();
  let { socket } = req;
  if (socket && !socket.destroyed)
    socket.destroy();
  if (upgraded)
    process.nextTick(emitError, websocket, err), process.nextTick(emitWebSocketClose, websocket);
  else
    process.nextTick(emitErrorAndClose, websocket, err);
}
function destroySocket(websocket) {
  if (websocket[kTransport] !== 2) {
    let closeFrameSent = websocket._closeFrameSent;
    websocket[kNative].terminate(), websocket._closeFrameSent = closeFrameSent;
  }
  if (websocket[kTransport] !== 0)
    websocket._socket.destroy();
}
function setCloseTimer(websocket) {
  websocket._closeTimer = globalThis.setTimeout(destroySocket, websocket._closeTimeout, websocket);
}
var receiverErrors = {
  __proto__: null,
  WS_ERR_EXPECTED_FIN: [RangeError, "FIN must be set", !0, 1002],
  WS_ERR_EXPECTED_MASK: [RangeError, "MASK must be set", !0, 1002],
  WS_ERR_INVALID_CLOSE_CODE: [RangeError, "invalid status code ", !0, 1002],
  WS_ERR_INVALID_CONTROL_PAYLOAD_LENGTH: [RangeError, "invalid payload length ", !0, 1002],
  WS_ERR_INVALID_OPCODE: [RangeError, "invalid opcode ", !0, 1002],
  WS_ERR_INVALID_UTF8: [Error, "invalid UTF-8 sequence", !0, 1007],
  WS_ERR_UNEXPECTED_MASK: [RangeError, "MASK must be clear", !0, 1002],
  WS_ERR_UNEXPECTED_RSV_1: [RangeError, "RSV1 must be clear", !0, 1002],
  WS_ERR_UNEXPECTED_RSV_2_3: [RangeError, "RSV2 and RSV3 must be clear", !0, 1002],
  WS_ERR_UNSUPPORTED_DATA_PAYLOAD_LENGTH: [
    RangeError,
    "Unsupported WebSocket frame: payload length > 2^53 - 1",
    !1,
    1009
  ],
  WS_ERR_UNSUPPORTED_MESSAGE_LENGTH: [RangeError, "Max payload size exceeded", !1, 1009],
  Z_DATA_ERROR: [Error, "invalid compressed data", !1, 1007],
  ERR_MEMORY_ALLOCATION_FAILED: [RangeError, "Out of memory", !1, 1011]
}, serverFailures = [
  void 0,
  "WS_ERR_EXPECTED_MASK",
  "WS_ERR_UNEXPECTED_RSV_1",
  "WS_ERR_UNEXPECTED_RSV_2_3",
  "WS_ERR_INVALID_OPCODE",
  "WS_ERR_EXPECTED_FIN",
  "WS_ERR_INVALID_CONTROL_PAYLOAD_LENGTH",
  "WS_ERR_INVALID_CLOSE_CODE",
  "WS_ERR_INVALID_UTF8",
  "WS_ERR_UNSUPPORTED_MESSAGE_LENGTH",
  "WS_ERR_UNSUPPORTED_DATA_PAYLOAD_LENGTH",
  "Z_DATA_ERROR",
  "ERR_MEMORY_ALLOCATION_FAILED"
];
function createReceiverError(code, detail) {
  let { 0: ErrorCtor, 1: message, 2: prefix, 3: statusCode } = receiverErrors[code], text = message.endsWith(" ") ? message + detail : message, err = new ErrorCtor(prefix ? `Invalid WebSocket frame: ${text}` : text);
  return Error.captureStackTrace(err, createReceiverError), err.code = code, err[kStatusCode] = statusCode, err;
}
function receiverOnError(websocket, err) {
  if (websocket._closeFrameSent = !0, websocket._readyState === 1)
    websocket._readyState = 2, setCloseTimer(websocket);
  if (!websocket._errorEmitted)
    websocket._errorEmitted = !0, websocket.emit("error", err);
}
function binaryMessage(websocket, data) {
  switch (websocket._binaryType) {
    case "nodebuffer":
      return data;
    case "arraybuffer":
      return toArrayBuffer(data);
    case "fragments":
      return data.length ? [data] : [];
    default:
      return new Blob([data]);
  }
}
function receiverOnConclude(websocket, code, reason) {
  if (code !== 1006) {
    if (websocket._closeFrameReceived = !0, websocket._closeFrameSent = !0, websocket._closeMessage = reason, websocket._closeCode = code, websocket._readyState === 1)
      setCloseTimer(websocket);
    if (websocket._paused)
      process.nextTick(resumeSocket, websocket);
    finishStream(websocket);
  }
  if (websocket._readyState !== 3)
    websocket._readyState = 2;
}
function finishStream(websocket) {
  let callback = websocket[kFinalCallback];
  if (callback === void 0)
    return;
  websocket[kFinalCallback] = void 0, callback();
}
function resumeSocket(websocket) {
  if (websocket[kTransport] !== 0)
    websocket._socket?.resume();
  websocket[kNative]?.resume();
}
var serverHandlers = {
  message(data, isBinary) {
    this.emit("message", isBinary ? binaryMessage(this, data) : data, isBinary);
  },
  ping(data) {
    if (this[kTransport] === 2 && this._autoPong && nativeBufferedAmount(this) <= 16777216)
      this.pong(data, NOOP);
    this.emit("ping", data);
  },
  pong(data) {
    this.emit("pong", data);
  },
  drain() {
    if (nativeBufferedAmount(this) === 0)
      settleCallbacks(this, !1);
  },
  close(code, reason) {
    if (code < 0)
      receiverOnError(this, createReceiverError(serverFailures[-code], reason.toString()));
    else
      receiverOnConclude(this, code, reason);
  }
}, clientHandlers = {
  message: serverHandlers.message,
  ping: serverHandlers.ping,
  pong: serverHandlers.pong,
  drain: serverHandlers.drain,
  handshake(statusCode, statusMessage, rawHeaders, isUpgrade) {
    let req = this._req;
    if (!isUpgrade) {
      if (followRedirect(this, req, statusCode, headerValue(rawHeaders, "location")))
        return;
      let res = req.res = makeHandshakeResponse(statusCode, statusMessage, rawHeaders);
      if (res[kRequest] = req, res._read = responseRead, res.once("close", responseOnClose), !this.emit("unexpected-response", req, res))
        abortHandshake(this, req, `Unexpected server response: ${statusCode}`);
      return;
    }
    if (globalThis.clearTimeout(this[kHandshakeTimer]), this.listenerCount("upgrade") > 0) {
      let res = makeHandshakeResponse(statusCode, statusMessage, rawHeaders);
      if (res.complete = !0, res.push(null), this.emit("upgrade", res), this.readyState !== 0 || req.destroyed)
        return;
    }
    if (!validateUpgrade(this, req, rawHeaders, headerValue(rawHeaders, "upgrade")))
      return;
    return req[kNative] = null, req.upgradeOrConnect = !0, this[kRequest] = req, { deflate: nativeDeflateParams(this) };
  },
  body(chunk, aborted, reset) {
    let req = this._req, res = req?.res;
    if (!res)
      return;
    if (this[kHandshakeTimer]?.refresh(), aborted)
      res.destroy(connResetException("aborted"));
    else {
      if (chunk === null)
        res.complete = !0;
      if (!res.push(chunk) && chunk !== null)
        req[kNative]?.pause();
    }
    if (reset)
      emitRequestError(req, new (require("internal/bun/shared")).ErrnoException(process.binding("uv").UV_ECONNRESET, "read"));
  },
  open() {
    globalThis.clearTimeout(this[kHandshakeTimer]), this._socket = new ClientSocket(this[kNative]), this._readyState = 1;
    let req = this[kRequest];
    if (this[kRequest] = void 0, this.emit("open"), !req.destroyed)
      req.destroyed = !0, req.emit("close");
  },
  error(error, viaProxy) {
    let { code } = error;
    if (this._readyState !== 0) {
      if (code in receiverErrors)
        receiverOnError(this, createReceiverError(code, error[$private.detail]));
      else if (this._readyState === 1)
        this._readyState = 2;
      return;
    }
    let native = this[kNative];
    globalThis.clearTimeout(this[kHandshakeTimer]);
    let req = this._req;
    if (req)
      removeAbortListener(req);
    detach(native), this[kNative] = null, this._req = null;
    let identityError = code === "ERR_TLS_CERT_ALTNAME_INVALID" && this[kIdentityError], proxyUrl = viaProxy ? this[kProxyUrl] : void 0, dialled = proxyUrl !== void 0 && URL.canParse(proxyUrl) ? proxyUrl : native.url;
    emitErrorAndClose(this, identityError || connectError(dialled, error));
  },
  conclude(code, reason) {
    receiverOnConclude(this, code, Buffer.from(reason));
  },
  close() {
    if (this[kTransport] === 2)
      return;
    globalThis.clearTimeout(this._closeTimer), this.emitClose();
  },
  write(chunk) {
    let entry = this[kWriteCallback], socket = this._socket;
    if (entry === void 0) {
      socket.write(chunk);
      return;
    }
    this[kWriteCallback] = void 0;
    let callbacks = this[kCallbacks] ??= [];
    callbacks.push(entry), socket.write(chunk, (err) => {
      if (entry.callback === void 0 || this[kCallbacks] !== callbacks)
        return;
      callbacks.splice(callbacks.indexOf(entry), 1), runWaitingCallback(entry, err);
    });
  },
  end() {
    this._socket.end();
  },
  destroy() {
    this._socket.destroy();
  }
};
function socketOnClose() {
  let websocket = this[kWebSocket];
  if (this.removeListener("close", socketOnClose), this.removeListener("end", socketOnEnd), websocket._readyState = 2, websocket[kTransport] === 2) {
    let native = websocket[kNative];
    this.removeListener("data", socketOnData);
    let { readableLength } = this;
    if (!this.readableEnded && !websocket._closeFrameReceived && !websocket._errorEmitted && readableLength) {
      let closeFrameSent = websocket._closeFrameSent;
      feed(native, this.read(readableLength)), websocket._closeFrameSent = closeFrameSent;
    }
    streamClosed(native);
  }
  this[kWebSocket] = void 0, globalThis.clearTimeout(websocket._closeTimer), websocket.emitClose();
}
function socketOnData(chunk) {
  feed(this[kWebSocket][kNative], chunk);
}
function socketOnEnd() {
  this[kWebSocket]._readyState = 2, this.end();
}
function socketOnError() {
  let websocket = this[kWebSocket];
  if (this.removeListener("error", socketOnError), this.on("error", NOOP), websocket)
    websocket._readyState = 2, this.destroy();
}

class ClientSocket {
  constructor(native) {
    this[kNative] = native;
  }
  get [kInternalSocketData]() {
    return this[kNative];
  }
  get remoteAddress() {
    return remoteAddress(this[kNative])?.address;
  }
  get remoteFamily() {
    return remoteAddress(this[kNative])?.family;
  }
  get remotePort() {
    return remoteAddress(this[kNative])?.port;
  }
  ref() {
    return setRef(this[kNative], !0), this;
  }
  unref() {
    return setRef(this[kNative], !1), this;
  }
  destroy() {
    return this[kNative].terminate(), this;
  }
  setKeepAlive() {
    return this;
  }
  setNoDelay() {
    return this;
  }
  setTimeout() {
    return this;
  }
}
Object.defineProperty(ClientSocket, "name", { value: "Socket" });
function keepIdentityError(websocket, tls) {
  let checkServerIdentity = getIgnoringObjectPrototype(tls, "checkServerIdentity");
  if (!$isCallable(checkServerIdentity))
    return tls;
  let rejectUnauthorized = getIgnoringObjectPrototype(tls, "rejectUnauthorized"), enforced = typeof rejectUnauthorized === "boolean" ? rejectUnauthorized : process.env.NODE_TLS_REJECT_UNAUTHORIZED !== "0", asyncContext = $getAsyncContext();
  return require("internal/bun/shared").withMembers(tls, {
    checkServerIdentity: (hostname, cert) => {
      let verdict = asyncContext === $getAsyncContext() ? checkServerIdentity(hostname, cert) : require("internal/bun/async_context_frame").run(asyncContext, checkServerIdentity, void 0, hostname, cert);
      if (enforced)
        websocket[kIdentityError] = verdict;
      return verdict;
    }
  });
}
function connectError(dialled, error) {
  let { code } = error;
  if (code === void 0)
    return error;
  let detail = error[$private.detail], errno = process.binding("uv")["UV_" + code], err;
  if (detail) {
    if (err = Error(detail), detail.startsWith("read "))
      err.syscall = "read";
  } else if (code === "ECONNRESET")
    err = Error("socket hang up");
  else if (code === "HPE_INVALID_CONSTANT")
    err = Error("Parse Error: Expected HTTP/, RTSP/ or ICE/");
  else {
    let url = new URL(dialled);
    if (code === "ENOTFOUND")
      err = Error(`getaddrinfo ENOTFOUND ${url.hostname}`), err.syscall = "getaddrinfo", err.hostname = url.hostname;
    else if (errno === void 0)
      return error;
    else if (url.protocol === "ws+unix:" || url.protocol === "wss+unix:")
      return new (require("internal/bun/shared")).ExceptionWithHostPort(errno, "connect", url.pathname.split(":")[0]);
    else {
      let port = +url.port || (url.protocol === "wss:" || url.protocol === "https:" ? 443 : 80), host = url.hostname.startsWith("[") ? url.hostname.slice(1, -1) : url.hostname;
      return new (require("internal/bun/shared")).ExceptionWithHostPort(errno, "connect", host, port);
    }
  }
  if (errno !== void 0)
    err.errno = errno;
  return err.code = code, err;
}
function responseRead(n) {
  lazyHttp().IncomingMessage.prototype._read.call(this, n), this[kRequest][kNative]?.resume();
}
function responseOnClose() {
  this[kRequest].destroy();
}
function makeHandshakeResponse(statusCode, statusMessage, rawHeaders) {
  let res = new (lazyHttp()).IncomingMessage(null);
  return res._addHeaderLines(rawHeaders, rawHeaders.length), res.statusCode = statusCode, res.statusMessage = statusMessage, res.httpVersion = "1.1", res.httpVersionMajor = 1, res.httpVersionMinor = 1, res;
}
function headerValue(rawHeaders, name) {
  let value;
  for (let i = 0;i < rawHeaders.length; i += 2)
    if (rawHeaders[i].toLowerCase() === name)
      value = value === void 0 ? rawHeaders[i + 1] : `${value}, ${rawHeaders[i + 1]}`;
  return value;
}
function followRedirect(websocket, req, statusCode, location) {
  let { opts, address, protocols, options } = req[kOptions];
  if (!location || !opts.followRedirects || statusCode < 300 || statusCode >= 400)
    return !1;
  if (++websocket._redirects > opts.maxRedirects)
    return abortHandshake(websocket, req, "Maximum redirects exceeded"), !0;
  req[kAborted] = !0, req.abort();
  let addr;
  try {
    addr = new URL(location, address);
  } catch {
    let err = SyntaxError(`Invalid URL: ${location}`);
    return emitErrorAndClose(websocket, err), !0;
  }
  return initAsClient(websocket, addr, protocols, options), !0;
}
function nativeDeflateParams(websocket) {
  let params = websocket._extensions[extensionName]?.params;
  if (!params)
    return;
  return {
    serverNoContextTakeover: !!params.server_no_context_takeover,
    clientNoContextTakeover: !!params.client_no_context_takeover,
    serverMaxWindowBits: params.server_max_window_bits || 15,
    clientMaxWindowBits: typeof params.client_max_window_bits === "number" ? params.client_max_window_bits : 15
  };
}
function validateUpgrade(websocket, req, rawHeaders, upgrade) {
  let { protocolSet, perMessageDeflate } = req[kOptions];
  if (websocket._req = null, removeAbortListener(req), upgrade === void 0 || upgrade.toLowerCase() !== "websocket")
    return abortHandshake(websocket, req, "Invalid Upgrade header", !0), !1;
  if (headerValue(rawHeaders, "sec-websocket-accept") !== Bun.SHA1.hash(req.getHeader("sec-websocket-key") + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11", "base64"))
    return abortHandshake(websocket, req, "Invalid Sec-WebSocket-Accept header", !0), !1;
  let serverProt = headerValue(rawHeaders, "sec-websocket-protocol"), protError;
  if (serverProt !== void 0) {
    if (!protocolSet.size)
      protError = "Server sent a subprotocol but none was requested";
    else if (!protocolSet.has(serverProt))
      protError = "Server sent an invalid subprotocol";
  } else if (protocolSet.size)
    protError = "Server sent no subprotocol";
  if (protError)
    return abortHandshake(websocket, req, protError, !0), !1;
  if (serverProt)
    websocket._protocol = serverProt;
  let secWebSocketExtensions = headerValue(rawHeaders, "sec-websocket-extensions");
  if (secWebSocketExtensions !== void 0) {
    if (!perMessageDeflate)
      return abortHandshake(websocket, req, "Server sent a Sec-WebSocket-Extensions header but no extension was requested", !0), !1;
    let extensions;
    try {
      extensions = extensionParse(secWebSocketExtensions);
    } catch {
      return abortHandshake(websocket, req, "Invalid Sec-WebSocket-Extensions header", !0), !1;
    }
    let extensionNames = Object.keys(extensions);
    if (extensionNames.length !== 1 || extensionNames[0] !== extensionName)
      return abortHandshake(websocket, req, "Server indicated an extension that was not requested", !0), !1;
    try {
      perMessageDeflate.accept(extensions[extensionName]);
    } catch {
      return abortHandshake(websocket, req, "Invalid Sec-WebSocket-Extensions header", !0), !1;
    }
    websocket._extensions[extensionName] = perMessageDeflate;
  }
  return !0;
}
function abortOnSignal(req, signal) {
  let onAbort = () => void req.destroy($makeAbortError(void 0, { cause: signal.reason }));
  req[kRemoveAbortListener] = require("internal/bun/abort_listener").addAbortListener(signal, onAbort)[Symbol.dispose];
}
function removeAbortListener(req) {
  let remove = req[kRemoveAbortListener];
  if (remove !== void 0)
    req[kRemoveAbortListener] = void 0, remove();
}
function handshakeOnTimeout(websocket) {
  abortHandshake(websocket, websocket._req, "Opening handshake has timed out");
}
function getIgnoringObjectPrototype(object, key) {
  for (let current = object;current !== null; current = Object.getPrototypeOf(current)) {
    if (current === Object.prototype)
      return;
    if (Object.hasOwn(current, key))
      return object[key];
  }
}
function extractAgentOptions(agent) {
  let options = Object.hasOwn(agent, "options") ? agent.options : void 0;
  if (!$isObject(options))
    options = void 0;
  let connectOpts = Object.hasOwn(agent, "connectOpts") ? agent.connectOpts : Object.hasOwn(agent, "proxyRequestOptions") ? agent.proxyRequestOptions : void 0;
  if (!$isObject(connectOpts))
    connectOpts = void 0;
  let proxy = null, proxySource = connectOpts || options, agentProxy = proxySource && getIgnoringObjectPrototype(proxySource, "proxy") || getIgnoringObjectPrototype(agent, "proxy"), proxyUrl = agentProxy?.href || agentProxy;
  if (typeof proxyUrl === "string" && (proxyUrl.startsWith("http:") || proxyUrl.startsWith("https:"))) {
    let proxyHeaders = getIgnoringObjectPrototype(agent, "proxyHeaders") ?? (connectOpts && getIgnoringObjectPrototype(connectOpts, "headers")), headers = $isCallable(proxyHeaders) ? proxyHeaders.call(agent) : proxyHeaders, { username, password } = new URL(proxyUrl);
    if ((username || password) && $isObject(headers))
      if (headers instanceof Headers)
        headers = new Headers(headers), headers.delete("proxy-authorization");
      else {
        headers = { ...headers };
        for (let name of Object.keys(headers))
          if (name.toLowerCase() === "proxy-authorization")
            delete headers[name];
      }
    proxy = { url: proxyUrl, headers: headers || void 0 };
  }
  return { options, connectOpts, proxy, isSecureProxy: proxy !== null && proxyUrl.startsWith("https:") };
}
function hasCustomConnect(agent) {
  let { prototype } = lazyHttp().Agent;
  return agent.addRequest !== prototype.addRequest || agent.createSocket !== prototype.createSocket || agent.createConnection !== prototype.createConnection && agent.createConnection !== require("https").Agent.prototype.createConnection;
}

class ClientRequest extends EventEmitter {
  constructor(websocket, url, nativeOptions, state) {
    super();
    this.aborted = !1, this.destroyed = !1, this.finished = !1, this.headersSent = !1, this.host = state.opts.host, this.method = "GET", this.path = state.opts.path, this.protocol = url.startsWith("wss") ? "https:" : "http:", this.res = null, this.reusedSocket = !1, this.socket = null, this.upgradeOrConnect = !1, this[kAborted] = !1, this[kThrowSynchronously] = !1, this[kRemoveAbortListener] = void 0, this[kHeaders] = { __proto__: null }, this[kNative] = null, this[kNativeOptions] = nativeOptions, this[kOptions] = state, this[kUrl] = url, this[kWebSocket] = websocket;
  }
  get writableEnded() {
    return this.finished;
  }
  setHeader(name, value) {
    if (this.headersSent)
      throw $ERR_HTTP_HEADERS_SENT("set");
    let { validateHeaderName, validateHeaderValue } = lazyHttp();
    return validateHeaderName(name), validateHeaderValue(name, value), this[kHeaders][name.toLowerCase()] = [name, value], this;
  }
  getHeader(name) {
    return this[kHeaders][`${name}`.toLowerCase()]?.[1];
  }
  getHeaders() {
    let headers = { __proto__: null };
    for (let key in this[kHeaders])
      headers[key] = this[kHeaders][key][1];
    return headers;
  }
  getHeaderNames() {
    return Object.keys(this[kHeaders]);
  }
  getRawHeaderNames() {
    return Object.values(this[kHeaders]).map((entry) => entry[0]);
  }
  hasHeader(name) {
    return `${name}`.toLowerCase() in this[kHeaders];
  }
  removeHeader(name) {
    if (this.headersSent)
      throw $ERR_HTTP_HEADERS_SENT("remove");
    delete this[kHeaders][`${name}`.toLowerCase()];
  }
  flushHeaders() {}
  setNoDelay() {}
  setSocketKeepAlive() {}
  setTimeout() {
    return this;
  }
  write() {
    return !0;
  }
  end() {
    if (this.finished || this.destroyed)
      return this;
    this.finished = !0, this.headersSent = !0;
    let websocket = this[kWebSocket], nativeOptions = this[kNativeOptions], headers = { __proto__: null };
    for (let key in this[kHeaders]) {
      let entry = this[kHeaders][key], value = entry[1];
      if (!$isArray(value))
        headers[entry[0]] = value;
      else if (value.length)
        headers[entry[0]] = value.join(key === "cookie" ? "; " : ", ");
    }
    nativeOptions.headers = headers, nativeOptions.extensions = this[kHeaders]["sec-websocket-extensions"]?.[1];
    let native;
    try {
      native = createWebSocket(this[kUrl], nativeOptions, websocket, clientHandlers);
    } catch (err) {
      if (this[kThrowSynchronously])
        throw err;
      return this.destroy(err), this;
    }
    if (this[kNative] = websocket[kNative] = native, this.listenerCount("socket") > 0)
      process.nextTick(emitSocket, this, native);
    return this;
  }
  abort() {
    if (this.aborted)
      return;
    this.aborted = !0, process.nextTick(emitAbort, this), this.destroy();
  }
  destroy(err) {
    if (this.destroyed)
      return this;
    if (this.destroyed = !0, this.upgradeOrConnect)
      return this[kWebSocket].terminate(), process.nextTick(emitRequestClose, this), this;
    globalThis.clearTimeout(this[kWebSocket][kHandshakeTimer]), removeAbortListener(this);
    let { res } = this;
    if (res !== null && !res.complete)
      res.resume(), process.nextTick(releaseNative, this);
    else
      releaseNative(this);
    if (!err && res === null)
      err = connResetException("socket hang up");
    if (err)
      process.nextTick(emitRequestError, this, err);
    return process.nextTick(emitRequestClose, this), this;
  }
}
function connResetException(message) {
  return new (require("internal/bun/shared")).ConnResetException(message);
}
function releaseNative(req) {
  let websocket = req[kWebSocket], native = req[kNative], { res } = req;
  if (native !== null) {
    if (req[kNative] = null, detach(native), native.terminate(), websocket[kNative] === native)
      websocket[kNative] = null;
  }
  if (res !== null && !res.complete)
    res.destroy(connResetException("aborted"));
}
function emitRequestError(req, err) {
  let aborted = req[kAborted];
  if (requestFailed(req, err), !aborted && req.listenerCount("error") > 0)
    req.emit("error", err);
}
function requestFailed(req, err) {
  let websocket = req[kWebSocket];
  if (websocket._req !== req || req[kAborted])
    return;
  websocket._req = null, emitErrorAndClose(websocket, err);
}
function emitSocket(req, native) {
  if (!req.destroyed)
    req.emit("socket", new ClientSocket(native));
}
function emitAbort(req) {
  req.emit("abort");
}
function emitRequestClose(req) {
  req.emit("close");
}
function requestOnError(err) {
  requestFailed(this, err);
}
function requestOnResponse(res) {
  let websocket = this[kWebSocket];
  if (followRedirect(websocket, this, res.statusCode, res.headers.location))
    return;
  if (!websocket.emit("unexpected-response", this, res))
    abortHandshake(websocket, this, `Unexpected server response: ${res.statusCode}`);
}
function requestOnTimeout() {
  abortHandshake(this[kWebSocket], this, "Opening handshake has timed out");
}
function requestOnUpgrade(res, socket, head) {
  let websocket = this[kWebSocket];
  if (websocket.emit("upgrade", res), websocket.readyState !== 0)
    return;
  if (!validateUpgrade(websocket, this, res.rawHeaders, res.headers.upgrade))
    return;
  let { opts } = this[kOptions];
  websocket.setSocket(socket, head, {
    maxPayload: opts.maxPayload,
    skipUTF8Validation: opts.skipUTF8Validation,
    [kHandshake]: "",
    [kResponse]: void 0
  });
}
function netConnect(options) {
  return options.path = options.socketPath, require("net").connect(options);
}
function tlsConnect(args) {
  let options = args;
  if (options.path = void 0, !options.servername && options.servername !== "")
    options.servername = require("net").isIP(options.host) ? "" : options.host;
  return require("tls").connect(options);
}
function initAsClient(websocket, address, protocols, options) {
  let opts = {
    __proto__: null,
    allowSynchronousEvents: !0,
    autoPong: !0,
    closeTimeout: 30000,
    protocolVersion: protocolVersions[1],
    maxPayload: 104857600,
    skipUTF8Validation: !1,
    perMessageDeflate: !0,
    followRedirects: !1,
    maxRedirects: 10,
    ...options,
    socketPath: void 0,
    hostname: void 0,
    protocol: void 0,
    protocols: void 0,
    timeout: void 0,
    method: "GET",
    host: void 0,
    path: void 0,
    port: void 0
  };
  websocket._autoPong = opts.autoPong, websocket._closeTimeout = opts.closeTimeout;
  let { protocolVersion, origin, handshakeTimeout, agent } = opts;
  if (!protocolVersions.includes(protocolVersion))
    throw RangeError(`Unsupported protocol version: ${protocolVersion} (supported versions: ${protocolVersions.join(", ")})`);
  let parsedUrl;
  if (address instanceof URL)
    parsedUrl = address;
  else
    try {
      parsedUrl = new URL(address);
    } catch {
      throw SyntaxError(`Invalid URL: ${address}`);
    }
  if (parsedUrl.protocol === "http:")
    parsedUrl.protocol = "ws:";
  else if (parsedUrl.protocol === "https:")
    parsedUrl.protocol = "wss:";
  websocket._url = parsedUrl.href;
  let isSecure = parsedUrl.protocol === "wss:" || parsedUrl.protocol === "wss+unix:", isIpcUrl = parsedUrl.protocol === "ws+unix:" || parsedUrl.protocol === "wss+unix:", invalidUrlMessage;
  if (parsedUrl.protocol !== "ws:" && !isSecure && !isIpcUrl)
    invalidUrlMessage = `The URL's protocol must be one of "ws:", "wss:", "http:", "https:", or "ws+unix:"`;
  else if (isIpcUrl && !parsedUrl.pathname)
    invalidUrlMessage = "The URL's pathname is empty";
  else if (parsedUrl.hash)
    invalidUrlMessage = "The URL contains a fragment identifier";
  if (invalidUrlMessage) {
    let err = SyntaxError(invalidUrlMessage);
    if (websocket._redirects === 0)
      throw err;
    else {
      emitErrorAndClose(websocket, err);
      return;
    }
  }
  let defaultPort = isSecure ? 443 : 80, protocolSet = /* @__PURE__ */ new Set, perMessageDeflate;
  opts.port = parsedUrl.port || defaultPort, opts.host = parsedUrl.hostname.startsWith("[") ? parsedUrl.hostname.slice(1, -1) : parsedUrl.hostname, opts.headers = {
    ...opts.headers,
    "Sec-WebSocket-Version": protocolVersion,
    "Sec-WebSocket-Key": Buffer.from(crypto.getRandomValues(new Uint8Array(16)).buffer).toString("base64"),
    Connection: "Upgrade",
    Upgrade: "websocket"
  }, opts.path = parsedUrl.pathname + parsedUrl.search;
  let deflateOptions = opts.perMessageDeflate;
  if (deflateOptions)
    perMessageDeflate = new PerMessageDeflate({
      ...deflateOptions,
      isServer: !1
    }), opts.headers["Sec-WebSocket-Extensions"] = extensionFormat({ [extensionName]: perMessageDeflate.offer() });
  if (protocols.length) {
    for (let protocol of protocols) {
      if (typeof protocol !== "string" || !subprotocolRegex.test(protocol) || protocolSet.has(protocol))
        throw SyntaxError("An invalid or duplicated subprotocol was specified");
      protocolSet.add(protocol);
    }
    opts.headers["Sec-WebSocket-Protocol"] = protocols.join(",");
  }
  if (origin)
    if (protocolVersion < 13)
      opts.headers["Sec-WebSocket-Origin"] = origin;
    else
      opts.headers.Origin = origin;
  let { username, password } = parsedUrl;
  if (username || password)
    opts.auth = `${username}:${password}`;
  if (isIpcUrl) {
    let parts = opts.path.split(":");
    opts.socketPath = parts[0], opts.path = parts[1];
  }
  if (opts.followRedirects) {
    if (websocket._redirects === 0) {
      websocket._originalIpc = isIpcUrl, websocket._originalSecure = isSecure, websocket._originalHostOrSocketPath = isIpcUrl ? opts.socketPath : parsedUrl.host;
      let headers = options && options.headers;
      if (options = { ...options, headers: {} }, headers)
        for (let [key, value] of Object.entries(headers))
          options.headers[key.toLowerCase()] = value;
    } else if (websocket.listenerCount("redirect") === 0) {
      let isSameHost = isIpcUrl ? websocket._originalIpc ? opts.socketPath === websocket._originalHostOrSocketPath : !1 : websocket._originalIpc ? !1 : parsedUrl.host === websocket._originalHostOrSocketPath;
      if (!isSameHost || websocket._originalSecure && !isSecure) {
        if (delete opts.headers.authorization, delete opts.headers.cookie, !isSameHost)
          delete opts.headers.host;
        opts.auth = void 0;
      }
    }
    let { auth } = opts;
    if (auth && !options.headers.authorization)
      options.headers.authorization = "Basic " + Buffer.from(auth).toString("base64");
  }
  let state = { opts, address, protocols, options, protocolSet, perMessageDeflate }, proxy = opts.proxy, agentOptions;
  if ($isObject(agent)) {
    let agentOpts = extractAgentOptions(agent);
    if (agentOptions = agentOpts.options, !proxy) {
      proxy = agentOpts.proxy;
      let { connectOpts } = agentOpts;
      if (agentOpts.isSecureProxy && connectOpts && !$isObject(opts.tls))
        agentOpts.proxy.tls = require("internal/bun/tls").nodeClientTlsToNative({ __proto__: null, ...connectOpts }) ?? {};
    }
  }
  if (!proxy && (opts.createConnection || opts.lookup || protocolVersion !== 13 || opts.family || opts.localAddress || opts.localPort || opts.finishRequest || opts.signal || opts.secureContext || $isObject(agent) && hasCustomConnect(agent))) {
    let defaultCreateConnection = isSecure ? tlsConnect : netConnect;
    opts.createConnection = opts.createConnection || defaultCreateConnection, opts.defaultPort = opts.defaultPort || defaultPort, opts.timeout = handshakeTimeout;
    let tlsOption = opts.tls;
    if ($isObject(tlsOption)) {
      let { serverName, ...tls } = { __proto__: null, ...tlsOption }, requestOptions = opts, { nodeClientTlsKeys } = require("internal/bun/tls"), connectionOptions = $isObject(agent) && !hasCustomConnect(agent) ? { __proto__: null, ...agentOptions } : void 0;
      for (let target of connectionOptions ? [requestOptions, connectionOptions] : [requestOptions]) {
        for (let i = 0;i < nodeClientTlsKeys.length; i++)
          delete target[nodeClientTlsKeys[i]];
        delete target.ALPNProtocols, delete target.secureContext, delete target.secureProtocol;
      }
      delete requestOptions.tls;
      for (let key of Object.keys(tls))
        if (tls[key] !== void 0)
          requestOptions[key] = tls[key];
      if (serverName !== void 0)
        requestOptions.servername = serverName;
      if (connectionOptions)
        opts.agent = void 0, opts.createConnection = (args) => defaultCreateConnection({ ...args, ...connectionOptions });
    }
    let request = isSecure ? require("https").request : lazyHttp().request, req = websocket._req = request(opts);
    if (req[kAborted] = !1, req[kOptions] = state, req[kWebSocket] = websocket, websocket._redirects)
      websocket.emit("redirect", websocket.url, req);
    if (opts.timeout)
      req.on("timeout", requestOnTimeout);
    if (req.on("error", requestOnError), req.on("response", requestOnResponse), req.on("upgrade", requestOnUpgrade), opts.finishRequest)
      opts.finishRequest(req, websocket);
    else
      req.end();
    return;
  }
  let nativeOptions = {
    __proto__: null,
    protocols,
    headers: void 0,
    maxPayload: Math.max(opts.maxPayload | 0, 0),
    autoPong: !!opts.autoPong,
    skipUTF8Validation: !!opts.skipUTF8Validation,
    extensions: void 0
  };
  if (proxy) {
    let proxyTls = $isObject(proxy) ? getIgnoringObjectPrototype(proxy, "tls") : void 0, wrapped = $isObject(proxyTls) ? keepIdentityError(websocket, require("internal/bun/tls").unsealPfxForNative(proxyTls)) : proxyTls;
    if (nativeOptions.proxy = wrapped === proxyTls ? proxy : require("internal/bun/shared").withMembers(proxy, { tls: wrapped }), websocket._redirects === 0) {
      let url = $isObject(proxy) && getIgnoringObjectPrototype(proxy, "url") || proxy;
      if (typeof url === "string" || url instanceof URL)
        websocket[kProxyUrl] = String(url);
    }
  }
  let tls = opts.tls;
  if ($isObject(tls))
    tls = require("internal/bun/tls").unsealPfxForNative(tls);
  else if (!tls && options)
    tls = require("internal/bun/tls").nodeClientTlsToNative({ __proto__: null, ...options, ...agentOptions });
  if (tls)
    nativeOptions.tls = keepIdentityError(websocket, tls);
  let url = parsedUrl.href;
  if (username || password || url.endsWith("#")) {
    let bare = new URL(url);
    bare.username = bare.password = bare.hash = "", url = bare.href;
  }
  let req = websocket._req = new ClientRequest(websocket, url, nativeOptions, state), headers = req[kHeaders], extraHeaders = opts.headers;
  for (let name of Object.keys(extraHeaders)) {
    let value = extraHeaders[name];
    if (value !== void 0)
      headers[name.toLowerCase()] = [name, value];
  }
  if (headers.host === void 0) {
    let host = isIpcUrl ? "localhost" : parsedUrl.hostname;
    headers.host = ["Host", +opts.port === defaultPort ? host : `${host}:${opts.port}`];
  }
  let { auth } = opts;
  if (auth && headers.authorization === void 0)
    headers.authorization = ["Authorization", "Basic " + Buffer.from(auth).toString("base64")];
  if (websocket._redirects)
    websocket.emit("redirect", websocket.url, req);
  let { signal } = opts;
  if (signal)
    abortOnSignal(req, signal);
  if (handshakeTimeout)
    websocket[kHandshakeTimer] = globalThis.setTimeout(handshakeOnTimeout, handshakeTimeout, websocket);
  req[kThrowSynchronously] = websocket._redirects === 0;
  try {
    if (opts.finishRequest)
      opts.finishRequest(req, websocket);
    else
      req.end();
  } catch (err) {
    throw globalThis.clearTimeout(websocket[kHandshakeTimer]), removeAbortListener(req), err;
  } finally {
    req[kThrowSynchronously] = !1;
  }
}
var RUNNING = 0, SERVER_CLOSING = 1, SERVER_CLOSED = 2;

class WebSocketServer extends EventEmitter {
  constructor(options, callback) {
    super();
    options = {
      allowSynchronousEvents: !0,
      autoPong: !0,
      maxPayload: 104857600,
      skipUTF8Validation: !1,
      perMessageDeflate: !1,
      handleProtocols: null,
      clientTracking: !0,
      closeTimeout: 30000,
      verifyClient: null,
      noServer: !1,
      backlog: null,
      server: null,
      host: null,
      path: null,
      port: null,
      WebSocket,
      ...options
    };
    let { port, noServer } = options, { server } = options;
    if (port == null && !server && !noServer || port != null && (server || noServer) || server && noServer)
      throw TypeError('One and only one of the "port", "server", or "noServer" options must be specified');
    if (port != null) {
      let http = lazyHttp();
      server = http.createServer((req, res) => {
        let body = http.STATUS_CODES[426];
        res.writeHead(426, {
          "Content-Length": body.length,
          "Content-Type": "text/plain"
        }), res.end(body);
      }), server.listen(port, options.host, options.backlog, callback);
    }
    if (server) {
      let emitConnection = this.emit.bind(this, "connection");
      this._server = server, this._removeListeners = addListeners(server, {
        listening: this.emit.bind(this, "listening"),
        error: this.emit.bind(this, "error"),
        upgrade: (req, socket, head) => {
          this.handleUpgrade(req, socket, head, emitConnection);
        }
      });
    }
    if (options.perMessageDeflate === !0)
      options.perMessageDeflate = {};
    if (options.clientTracking)
      this.clients = /* @__PURE__ */ new Set, this._shouldEmitClose = !1;
    this.options = options, this._state = RUNNING;
  }
  address() {
    if (this.options.noServer)
      throw Error('The server is operating in "noServer" mode');
    if (!this._server)
      return null;
    return this._server.address();
  }
  close(cb) {
    if (this._state === SERVER_CLOSED) {
      if (cb)
        this.once("close", () => {
          cb(Error("The server is not running"));
        });
      process.nextTick(emitClose, this);
      return;
    }
    if (cb)
      this.once("close", cb);
    if (this._state === SERVER_CLOSING)
      return;
    if (this._state = SERVER_CLOSING, this.options.noServer || this.options.server) {
      if (this._server)
        this._removeListeners(), this._removeListeners = this._server = null;
      let { clients } = this;
      if (clients)
        if (!clients.size)
          process.nextTick(emitClose, this);
        else
          this._shouldEmitClose = !0;
      else
        process.nextTick(emitClose, this);
    } else {
      let server = this._server;
      this._removeListeners(), this._removeListeners = this._server = null, server.close(() => {
        emitClose(this);
      });
    }
  }
  shouldHandle(req) {
    let { path } = this.options;
    if (path) {
      let index = req.url.indexOf("?");
      if ((index !== -1 ? req.url.slice(0, index) : req.url) !== path)
        return !1;
    }
    return !0;
  }
  handleUpgrade(req, socket, head, cb) {
    socket.on("error", serverSocketOnError);
    let key = req.headers["sec-websocket-key"], upgrade = req.headers.upgrade, version = +req.headers["sec-websocket-version"];
    if (req.method !== "GET") {
      abortHandshakeOrEmitwsClientError(this, req, socket, 405, "Invalid HTTP method");
      return;
    }
    if (upgrade === void 0 || upgrade.toLowerCase() !== "websocket") {
      abortHandshakeOrEmitwsClientError(this, req, socket, 400, "Invalid Upgrade header");
      return;
    }
    if (key === void 0 || !keyRegex.test(key)) {
      abortHandshakeOrEmitwsClientError(this, req, socket, 400, "Missing or invalid Sec-WebSocket-Key header");
      return;
    }
    if (version !== 13 && version !== 8) {
      abortHandshakeOrEmitwsClientError(this, req, socket, 400, "Missing or invalid Sec-WebSocket-Version header", {
        "Sec-WebSocket-Version": "13, 8"
      });
      return;
    }
    if (!this.shouldHandle(req)) {
      abortServerHandshake(req, socket, 400);
      return;
    }
    let secWebSocketProtocol = req.headers["sec-websocket-protocol"], protocols = /* @__PURE__ */ new Set;
    if (secWebSocketProtocol !== void 0)
      try {
        protocols = subprotocolParse(secWebSocketProtocol);
      } catch {
        abortHandshakeOrEmitwsClientError(this, req, socket, 400, "Invalid Sec-WebSocket-Protocol header");
        return;
      }
    let secWebSocketExtensions = req.headers["sec-websocket-extensions"], extensions = {}, deflateOptions = this.options.perMessageDeflate;
    if (deflateOptions && secWebSocketExtensions !== void 0) {
      let perMessageDeflate = new PerMessageDeflate({
        ...deflateOptions,
        isServer: !0
      });
      try {
        let offers = extensionParse(secWebSocketExtensions);
        if (offers[extensionName])
          perMessageDeflate.accept(offers[extensionName]), extensions[extensionName] = perMessageDeflate;
      } catch {
        abortHandshakeOrEmitwsClientError(this, req, socket, 400, "Invalid or unacceptable Sec-WebSocket-Extensions header");
        return;
      }
    }
    if (this.options.verifyClient) {
      let info = {
        origin: req.headers[`${version === 8 ? "sec-websocket-origin" : "origin"}`],
        secure: !!(req.socket.authorized || req.socket.encrypted),
        req
      };
      if (this.options.verifyClient.length === 2) {
        this.options.verifyClient(info, (verified, code, message, headers) => {
          if (!verified)
            return abortServerHandshake(req, socket, code || 401, message, headers);
          this.completeUpgrade(extensions, key, protocols, req, socket, head, cb);
        });
        return;
      }
      if (!this.options.verifyClient(info))
        return abortServerHandshake(req, socket, 401);
    }
    this.completeUpgrade(extensions, key, protocols, req, socket, head, cb);
  }
  completeUpgrade(extensions, key, protocols, req, socket, head, cb) {
    let requestSocket = req.socket;
    if (wrapsNativeConnection(requestSocket, socket))
      socket = requestSocket;
    if (!socket.readable || !socket.writable)
      return socket.destroy();
    if (socket[kWebSocket])
      throw Error("server.handleUpgrade() was called more than once with the same socket, possibly due to a misconfiguration");
    if (this._state > RUNNING)
      return abortServerHandshake(req, socket, 503);
    let headers = [
      "HTTP/1.1 101 Switching Protocols",
      "Upgrade: websocket",
      "Connection: Upgrade",
      `Sec-WebSocket-Accept: ${Bun.SHA1.hash(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11", "base64")}`
    ], ws = new this.options.WebSocket(null, void 0, this.options);
    if (protocols.size) {
      let protocol = this.options.handleProtocols ? this.options.handleProtocols(protocols, req) : protocols.values().next().value;
      if (protocol)
        headers.push(`Sec-WebSocket-Protocol: ${protocol}`), ws._protocol = protocol;
    }
    if (extensions[extensionName]) {
      let params = extensions[extensionName].params, value = extensionFormat({
        [extensionName]: [params]
      });
      headers.push(`Sec-WebSocket-Extensions: ${value}`), ws._extensions = extensions;
    }
    if (this.emit("headers", headers, req), socket.removeListener("error", serverSocketOnError), !ws.setSocket(socket, head, {
      maxPayload: this.options.maxPayload,
      skipUTF8Validation: this.options.skipUTF8Validation,
      [kHandshake]: headers.concat(`\r
`).join(`\r
`),
      [kResponse]: nativeResponse(req, socket)
    }))
      return socket.on("error", serverSocketOnError), abortServerHandshake(req, socket, 500);
    let { clients } = this;
    if (clients)
      clients.add(ws), ws.on("close", () => {
        if (clients.delete(ws), this._shouldEmitClose && !clients.size)
          process.nextTick(emitClose, this);
      });
    cb(ws, req);
  }
}
function wrapsNativeConnection(connection, socket) {
  if (connection == null || connection === socket)
    return !1;
  let { kHandle, kUpgradeStream } = require("internal/bun/http");
  return connection[kUpgradeStream] === socket && connection[kHandle] !== void 0;
}
function nativeResponse(req, socket) {
  let server = socket.server, leaveHttp = server?.[kLeaveHttp ??= require("internal/bun/http").kLeaveHttp];
  if (leaveHttp === void 0)
    return;
  if (req[kHeaderSource ??= require("internal/bun/http").kHeaderSource] !== void 0 && req.socket !== socket)
    return;
  return leaveHttp.call(server, socket, req), server[serverSymbol ??= require("internal/bun/http").serverSymbol];
}
function addListeners(server, map) {
  for (let event of Object.keys(map))
    server.on(event, map[event]);
  return function removeListeners() {
    for (let event of Object.keys(map))
      server.removeListener(event, map[event]);
  };
}
function emitClose(server) {
  server._state = SERVER_CLOSED, server.emit("close");
}
function serverSocketOnError() {
  this.destroy();
}
function abortServerHandshake(req, socket, code, message, headers) {
  let { STATUS_CODES } = lazyHttp();
  message = message || STATUS_CODES[code], headers = {
    Connection: "close",
    "Content-Type": "text/html",
    "Content-Length": Buffer.byteLength(message),
    ...headers
  };
  let response = socket._httpMessage;
  if (response && response.req === req) {
    response.writeHead(code, headers), response.end(message);
    return;
  }
  if (socket[kWebSocket])
    return;
  socket.once("finish", socket.destroy), socket.end(`HTTP/1.1 ${code} ${STATUS_CODES[code]}\r
` + Object.keys(headers).map((h) => `${h}: ${headers[h]}`).join(`\r
`) + `\r
\r
` + message);
}
function abortHandshakeOrEmitwsClientError(server, req, socket, code, message, headers) {
  if (server.listenerCount("wsClientError")) {
    let err = Error(message);
    Error.captureStackTrace(err, abortHandshakeOrEmitwsClientError), server.emit("wsClientError", err, socket, req);
  } else
    abortServerHandshake(req, socket, code, message, headers);
}
function emitStreamClose(stream) {
  stream.emit("close");
}
function duplexOnEnd() {
  if (!this.destroyed && this._writableState.finished)
    this.destroy();
}
function duplexOnError(err) {
  if (this.removeListener("error", duplexOnError), this.destroy(), this.listenerCount("error") === 0)
    this.emit("error", err);
}
function createWebSocketStream(ws, options) {
  let { Duplex } = require("stream"), terminateOnDestroy = !0, duplex = new Duplex({
    ...options,
    autoDestroy: !1,
    emitClose: !1,
    objectMode: !1,
    writableObjectMode: !1
  });
  return ws.on("message", function message(msg, isBinary) {
    let data = !isBinary && duplex._readableState.objectMode ? msg.toString() : msg;
    if (!duplex.push(data))
      ws.pause();
  }), ws.once("error", function error(err) {
    if (duplex.destroyed)
      return;
    terminateOnDestroy = !1, duplex.destroy(err);
  }), ws.once("close", function close() {
    if (duplex.destroyed)
      return;
    duplex.push(null);
  }), duplex._destroy = function(err, callback) {
    if (ws.readyState === ws.CLOSED) {
      callback(err), process.nextTick(emitStreamClose, duplex);
      return;
    }
    let called = !1;
    if (ws.once("error", function error(err) {
      called = !0, callback(err);
    }), ws.once("close", function close() {
      if (!called)
        callback(err);
      process.nextTick(emitStreamClose, duplex);
    }), terminateOnDestroy)
      ws.terminate();
  }, duplex._final = function(callback) {
    if (ws.readyState === ws.CONNECTING) {
      ws.once("open", function open() {
        duplex._final(callback);
      });
      return;
    }
    if (ws[kNative] === null)
      return;
    if (ws.readyState === ws.CLOSED || ws._closeFrameSent && ws._closeFrameReceived) {
      if (callback(), duplex._readableState.endEmitted)
        duplex.destroy();
    } else
      ws[kFinalCallback] = callback, ws.close();
  }, duplex._read = function() {
    if (ws.isPaused)
      ws.resume();
  }, duplex._write = function(chunk, encoding, callback) {
    if (ws.readyState === ws.CONNECTING) {
      ws.once("open", function open() {
        duplex._write(chunk, encoding, callback);
      });
      return;
    }
    ws.send(chunk, callback);
  }, duplex.on("end", duplexOnEnd), duplex.on("error", duplexOnError), duplex;
}

class Sender {
  constructor() {
    throw Error("Not supported yet in Bun");
  }
}

class Receiver {
  constructor() {
    throw Error("Not supported yet in Bun");
  }
}
var in_default = Object.assign(WebSocket, {
  createWebSocketStream,
  extension: { format: extensionFormat, parse: extensionParse },
  Receiver,
  Sender,
  Server: WebSocketServer,
  subprotocol: { parse: subprotocolParse },
  WebSocket,
  WebSocketServer
});
module.exports = in_default;

// From src/js/thirdparty/ws.ts:
// Hardcoded module "ws"
// Implements the https://github.com/websockets/ws API on top of Bun's native WebSocket client and server sockets.
// lib/websocket.js, websocket-server.js, event-target.js, stream.js, extension.js and subprotocol.js are
// ported from ws 8.22.0 (MIT). Framing (upstream's Sender and Receiver) is native.

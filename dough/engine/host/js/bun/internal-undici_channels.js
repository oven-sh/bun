// From Bun's src/js/internal/undici_channels by tools/port-node.ts
"use strict";
const { $ERR_INVALID_STATE, $arrayPush, $isJSArray, $putByValDirect } = require("internal/node-natives");
var { builtinChannel, reportUncaughtException } = require("internal/bun/shared"), { checkIsHttpToken } = require("internal/bun/validators"), { isIP } = require("internal/bun/net/isIP"), ArrayPrototypeSlice = Array.prototype.slice, NumberParseInt = Number.parseInt, { assign: ObjectAssign, defineProperty: ObjectDefineProperty, hasOwn: ObjectHasOwn } = Object, RegExpPrototypeExec = RegExp.prototype.exec, SafeError = Error, StringPrototypeIndexOf = String.prototype.indexOf, StringPrototypeSlice = String.prototype.slice, StringPrototypeSplit = String.prototype.split, StringPrototypeToLowerCase = String.prototype.toLowerCase, StringPrototypeTrim = String.prototype.trim, onBeforeConnect = builtinChannel("undici:client:beforeConnect"), onConnected = builtinChannel("undici:client:connected"), onConnectError = builtinChannel("undici:client:connectError"), onSendHeaders = builtinChannel("undici:client:sendHeaders"), onCreate = builtinChannel("undici:request:create"), onBodySent = builtinChannel("undici:request:bodySent"), onBodyChunkSent = builtinChannel("undici:request:bodyChunkSent"), onBodyChunkReceived = builtinChannel("undici:request:bodyChunkReceived"), onHeaders = builtinChannel("undici:request:headers"), onTrailers = builtinChannel("undici:request:trailers"), onError = builtinChannel("undici:request:error"), onOpen = builtinChannel("undici:websocket:open"), onClose = builtinChannel("undici:websocket:close"), onSocketError = builtinChannel("undici:websocket:socket_error"), onPing = builtinChannel("undici:websocket:ping"), onPong = builtinChannel("undici:websocket:pong");
class UndiciError extends Error {
  code;
  constructor(name, code, message) {
    super(message);
    this.name = name, this.code = code, ObjectDefineProperty(this, Symbol.for("undici.error.UND_ERR"), { __proto__: null, value: !0 }), ObjectDefineProperty(this, Symbol.for(`undici.error.${code}`), { __proto__: null, value: !0 });
  }
}
function invalidArgument(message) {
  return new UndiciError("InvalidArgumentError", "UND_ERR_INVALID_ARG", message);
}
function validateName(key) {
  if (typeof key !== "string" || !checkIsHttpToken(key))
    throw invalidArgument("invalid header key");
  return StringPrototypeToLowerCase.call(key);
}
var refusedByAddHeader = /[^\t\x20-\x7e\x80-\xff]/, refusedByHeaders = /[\0\n\r]|[^\0-\xff]/;
function validateValue(key, value, refused) {
  if (value === null)
    return "";
  if (typeof value === "object")
    throw invalidArgument(`invalid ${key} header`);
  let text = `${value}`;
  if (RegExpPrototypeExec.call(refused, text) !== null)
    throw invalidArgument(`invalid ${key} header`);
  return text;
}
function validateValues(key, value, refused) {
  if (!$isJSArray(value))
    return validateValue(key, value, refused);
  let values = [];
  for (let i = 0;i < value.length; i++)
    $arrayPush(values, validateValue(key, value[i], refused));
  return values;
}
function hasCloseToken(value) {
  let tokens = StringPrototypeSplit.call(StringPrototypeToLowerCase.call(value), ","), found = !1;
  for (let i = 0;i < tokens.length; i++) {
    let token = StringPrototypeTrim.call(tokens[i]);
    if (!checkIsHttpToken(token))
      return;
    if (token === "close")
      found = !0;
  }
  return found;
}
function endOfHostname(host) {
  let colon = StringPrototypeIndexOf.call(host, ":", StringPrototypeIndexOf.call(host, "]") + 1);
  return colon === -1 ? host.length : colon;
}
function getHostname(host) {
  let end = endOfHostname(host);
  return host[0] === "[" ? StringPrototypeSlice.call(host, 1, end - 1) : StringPrototypeSlice.call(host, 0, end);
}
function getServerName(host) {
  if (!host)
    return null;
  let hostname = getHostname(host);
  return hostname === "" || isIP(hostname) ? null : hostname;
}
async function* unreadableBody() {
  throw $ERR_INVALID_STATE("The body of a request is published on undici:request:bodyChunkSent");
}

class Request {
  headersTimeout = void 0;
  bodyTimeout = void 0;
  method;
  typeOfService = void 0;
  abort = null;
  body;
  completed = !1;
  aborted = !1;
  upgrade = null;
  path;
  origin;
  protocol;
  idempotent;
  blocking;
  reset = null;
  host = null;
  contentLength;
  contentType = null;
  headers = [];
  expectContinue = !1;
  servername = null;
  constructor(method, origin, path, hasBody, contentLength) {
    this.method = method, this.body = hasBody ? unreadableBody() : null, this.path = path, this.origin = origin, this.protocol = origin[4] === "s" ? "https:" : "http:", this.idempotent = method === "HEAD" || method === "GET" || method === "QUERY", this.blocking = method !== "HEAD", this.contentLength = contentLength;
  }
  addHeader(key, value) {
    if (value === void 0)
      return this;
    let name = validateName(key), values = validateValues(key, value, refusedByAddHeader);
    switch (name) {
      case "host":
        if (this.host !== null)
          throw invalidArgument("duplicate host header");
        if (typeof values !== "string")
          throw invalidArgument("invalid host header");
        this.host = values;
        break;
      case "content-length":
        if (this.contentLength !== null)
          throw invalidArgument("duplicate content-length header");
        if (typeof values !== "string" || RegExpPrototypeExec.call(/^\d+$/, values) === null)
          throw invalidArgument("invalid content-length header");
        this.contentLength = NumberParseInt(values, 10);
        break;
      case "transfer-encoding":
      case "keep-alive":
      case "upgrade":
        throw invalidArgument(`invalid ${name} header`);
      case "connection": {
        let closes = typeof values === "string" ? hasCloseToken(values) : void 0;
        if (closes === void 0)
          throw invalidArgument("invalid connection header");
        if (closes)
          this.reset = !0;
        break;
      }
      case "expect":
        throw new UndiciError("NotSupportedError", "UND_ERR_NOT_SUPPORTED", "expect header not supported");
      default:
        if (name === "content-type")
          this.contentType ??= values;
        $arrayPush(this.headers, key), $arrayPush(this.headers, values);
    }
    return this;
  }
}
function readFields(request, fields) {
  let fixed = [];
  for (let i = 0;i < fields.length; i += 2) {
    let key = fields[i], value = fields[i + 1], target = fixed, name = StringPrototypeToLowerCase.call(key);
    switch (name) {
      case "host":
        request.host = value, request.servername = getServerName(value);
        continue;
      case "connection":
        if (hasCloseToken(value))
          request.reset = !0;
        break;
      case "upgrade":
        request.upgrade = value;
        break;
      case "content-length":
      case "transfer-encoding":
        break;
      default:
        if (name === "content-type")
          request.contentType = value;
        target = request.headers;
    }
    $arrayPush(target, key), $arrayPush(target, value);
  }
  return fixed;
}
function appendField(fields, key, value) {
  switch (validateName(key)) {
    case "host":
    case "connection":
    case "upgrade":
    case "content-length":
    case "transfer-encoding":
      throw invalidArgument(`invalid ${key} header`);
  }
  let values = validateValues(key, value, refusedByHeaders);
  if (typeof values === "string") {
    $arrayPush(fields, key), $arrayPush(fields, values);
    return;
  }
  for (let i = 0;i < values.length; i++)
    $arrayPush(fields, key), $arrayPush(fields, values[i]);
}
function writeFields(fixed, host, closes, headers) {
  let fields = [];
  for (let i = 0;i < fixed.length; i += 2) {
    if (closes && StringPrototypeToLowerCase.call(fixed[i]) === "connection")
      continue;
    $arrayPush(fields, fixed[i]), $arrayPush(fields, fixed[i + 1]);
  }
  try {
    if (typeof host === "string")
      host = validateValue("host", host, refusedByHeaders), $arrayPush(fields, "Host"), $arrayPush(fields, host);
  } catch (error) {
    process.nextTick(reportUncaughtException, error);
  }
  if (closes)
    $arrayPush(fields, "Connection"), $arrayPush(fields, "close");
  if ($isJSArray(headers))
    for (let i = 0;i < headers.length; i += 2)
      try {
        appendField(fields, headers[i], headers[i + 1]);
      } catch (error) {
        process.nextTick(reportUncaughtException, error);
      }
  return fields;
}
function isSameList(value, list) {
  if (!$isJSArray(value) || value.length !== list.length)
    return !1;
  for (let i = 0;i < list.length; i++)
    if (value[i] !== list[i])
      return !1;
  return !0;
}
function publishCreate(request, fields) {
  let fixed = readFields(request, fields);
  if (!onCreate.hasSubscribers)
    return;
  let { host, reset, upgrade } = request, before = ArrayPrototypeSlice.call(request.headers);
  onCreate.publish({ request });
  let { host: newHost, headers } = request, closes = request.reset === !0 && !reset && upgrade === null;
  if (closes || newHost !== host || !isSameList(headers, before))
    return writeFields(fixed, newHost, closes, headers);
}
function familyOf(address) {
  return address === void 0 ? void 0 : isIP(address) === 6 ? "IPv6" : "IPv4";
}

class Socket {
  remoteAddress;
  remoteFamily;
  remotePort;
  localAddress;
  localFamily;
  localPort;
  _host;
  constructor({ protocol, hostname, version }, remoteAddress, remotePort, localAddress, localPort) {
    let name = isIP(hostname) ? null : hostname;
    if (this.remoteAddress = remoteAddress, this.remoteFamily = familyOf(remoteAddress), this.remotePort = remotePort, this.localAddress = localAddress, this.localFamily = familyOf(localAddress), this.localPort = localPort, this._host = name, protocol === "https:")
      this.encrypted = !0, this.servername = name ?? !1, this.alpnProtocol = version === "h1" ? "http/1.1" : version;
  }
  address() {
    let { localAddress: address, localFamily: family, localPort: port } = this;
    return address === void 0 ? {} : { address, family, port };
  }
}
function makeConnectParams(origin, servername, version) {
  let colon = StringPrototypeIndexOf.call(origin, ":"), host = StringPrototypeSlice.call(origin, colon + 3);
  return {
    host,
    hostname: getHostname(host),
    protocol: StringPrototypeSlice.call(origin, 0, colon + 1),
    port: StringPrototypeSlice.call(host, endOfHostname(host) + 1),
    version,
    servername,
    localAddress: null
  };
}
function publishError(request, error) {
  if (onError.hasSubscribers)
    onError.publish({ request, error });
  request.aborted = !0;
}
function publishAbort(request, reason) {
  queueMicrotask(() => publishError(request, reason));
}
function traceRequests() {
  let request, origin, servername, hasBody = !1, isConnecting = !1, isBodySent = !1, isOver = !1;
  return (event, a, b, c, d, e, f) => {
    switch (event) {
      case 0 /* WantedChunks */:
        return (onBodyChunkSent.hasSubscribers ? 1 : 0) | (onBodyChunkReceived.hasSubscribers ? 2 : 0);
      case 1 /* Create */: {
        isConnecting = isBodySent = isOver = !1, request = new Request(a, origin = b, c, hasBody = e, f);
        let fields = publishCreate(request, d);
        return servername = request.servername, fields;
      }
    }
    if (isOver)
      return;
    switch (event) {
      case 2 /* Connecting */:
        if (isConnecting = !0, onBeforeConnect.hasSubscribers)
          onBeforeConnect.publish({ connectParams: makeConnectParams(origin, servername), connector: void 0 });
        break;
      case 3 /* HeadSent */: {
        let wasConnecting = isConnecting;
        if (isConnecting = !1, !onConnected.hasSubscribers && !onSendHeaders.hasSubscribers)
          break;
        let connectParams = makeConnectParams(origin, servername, `h${b}`), socket = new Socket(connectParams, c, d, e, f);
        if (wasConnecting && onConnected.hasSubscribers)
          onConnected.publish({ connectParams, connector: void 0, socket });
        if (onSendHeaders.hasSubscribers)
          onSendHeaders.publish({ request, headers: a, socket });
        break;
      }
      case 4 /* BodyChunkSent */:
        if (hasBody)
          onBodyChunkSent.publish({ request, chunk: a });
        break;
      case 5 /* BodySent */:
        if (isBodySent || a && !hasBody)
          break;
        if (isBodySent = !0, onBodySent.hasSubscribers)
          onBodySent.publish({ request });
        break;
      case 6 /* ResponseHead */:
        if (onHeaders.hasSubscribers)
          onHeaders.publish({ request, response: { statusCode: a, headers: c, statusText: b } });
        break;
      case 7 /* BodyChunkReceived */:
        if (onBodyChunkReceived.hasSubscribers)
          onBodyChunkReceived.publish({ request, chunk: a });
        break;
      case 8 /* ResponseEnd */:
        if (isOver = request.completed = !0, onTrailers.hasSubscribers)
          onTrailers.publish({ request, trailers: [] });
        break;
      case 9 /* Error */:
        if (isOver = !0, isConnecting && !b && onConnectError.hasSubscribers) {
          let connectParams = makeConnectParams(origin, servername);
          onConnectError.publish({ connectParams, connector: void 0, error: a });
        }
        publishError(request, a);
        break;
      case 10 /* Abort */:
        isOver = !0, publishAbort(request, a);
        break;
    }
  };
}
function joinFields(fields) {
  let headers = {};
  for (let i = 0;i < fields.length; i += 2) {
    let name = StringPrototypeToLowerCase.call(fields[i]), value = fields[i + 1];
    $putByValDirect(headers, name, ObjectHasOwn(headers, name) ? `${headers[name]}, ${value}` : value);
  }
  return headers;
}
function publishWebSocketEvent(event, websocket, a, b, c, d, e) {
  switch (event) {
    case 0 /* Open */:
      if (onOpen.hasSubscribers)
        onOpen.publish({
          address: d === void 0 ? {} : { address: d, family: familyOf(d), port: e },
          protocol: websocket.protocol,
          extensions: websocket.extensions,
          websocket,
          handshakeResponse: { status: a, statusText: b, headers: joinFields(c) }
        });
      break;
    case 1 /* Close */:
      onClose.publish({ websocket, code: a, reason: b });
      break;
    case 2 /* SocketError */:
      if (onSocketError.hasSubscribers) {
        let { errno, code } = a;
        onSocketError.publish(ObjectAssign(new SafeError(`${b} ${code}`), { errno, code, syscall: b }));
      }
      break;
    case 3 /* TLSError */:
      if (onSocketError.hasSubscribers) {
        let error = require("internal/bun/tls").tlsHandshakeError({ code: "EPROTO", reason: a });
        if (error.code !== "ERR_SSL_SSL_HANDSHAKE_FAILURE")
          onSocketError.publish(error);
      }
      break;
    case 4 /* Ping */:
      onPing.publish({ payload: a, websocket });
      break;
    case 5 /* Pong */:
      onPong.publish({ payload: a, websocket });
      break;
  }
}
var in_default = {
  requestHook() {
    return onBeforeConnect.hasSubscribers || onConnected.hasSubscribers || onConnectError.hasSubscribers || onSendHeaders.hasSubscribers || onCreate.hasSubscribers || onBodySent.hasSubscribers || onBodyChunkSent.hasSubscribers || onBodyChunkReceived.hasSubscribers || onHeaders.hasSubscribers || onTrailers.hasSubscribers || onError.hasSubscribers ? traceRequests : void 0;
  },
  webSocketHook() {
    return onOpen.hasSubscribers || onClose.hasSubscribers || onSocketError.hasSubscribers || onPing.hasSubscribers || onPong.hasSubscribers ? publishWebSocketEvent : void 0;
  }
};
module.exports = in_default;

// From src/js/internal/undici_channels.ts:
// What fetch() and WebSocket publish to node:diagnostics_channel in Node, where undici implements them.
// Reference: https://github.com/nodejs/undici/blob/v8.12.2/docs/docs/api/DiagnosticsChannel.md

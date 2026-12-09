// From Bun's src/js/node/http2 by tools/port-node.ts
"use strict";
const { $ERR_HTTP2_ALTSVC_INVALID_ORIGIN, $ERR_HTTP2_ALTSVC_LENGTH, $ERR_HTTP2_CONNECT_AUTHORITY, $ERR_HTTP2_CONNECT_PATH, $ERR_HTTP2_CONNECT_SCHEME, $ERR_HTTP2_ERROR, $ERR_HTTP2_HEADERS_AFTER_RESPOND, $ERR_HTTP2_HEADERS_SENT, $ERR_HTTP2_INFO_STATUS_NOT_ALLOWED, $ERR_HTTP2_INVALID_CONNECTION_HEADERS, $ERR_HTTP2_INVALID_HEADER_VALUE, $ERR_HTTP2_INVALID_INFO_STATUS, $ERR_HTTP2_INVALID_ORIGIN, $ERR_HTTP2_INVALID_PSEUDOHEADER, $ERR_HTTP2_INVALID_SESSION, $ERR_HTTP2_INVALID_STREAM, $ERR_HTTP2_MAX_PENDING_SETTINGS_ACK, $ERR_HTTP2_NO_SOCKET_MANIPULATION, $ERR_HTTP2_OUT_OF_STREAMS, $ERR_HTTP2_PAYLOAD_FORBIDDEN, $ERR_HTTP2_PING_CANCEL, $ERR_HTTP2_PING_LENGTH, $ERR_HTTP2_PSEUDOHEADER_NOT_ALLOWED, $ERR_HTTP2_PUSH_DISABLED, $ERR_HTTP2_SEND_FILE, $ERR_HTTP2_SEND_FILE_NOSEEK, $ERR_HTTP2_SESSION_ERROR, $ERR_HTTP2_SOCKET_UNBOUND, $ERR_HTTP2_STATUS_101, $ERR_HTTP2_STATUS_INVALID, $ERR_HTTP2_STREAM_ERROR, $ERR_HTTP2_TOO_MANY_CUSTOM_SETTINGS, $ERR_HTTP2_TOO_MANY_INVALID_FRAMES, $ERR_HTTP2_TOO_MANY_ORIGINS, $ERR_HTTP2_TRAILERS_ALREADY_SENT, $ERR_HTTP2_TRAILERS_NOT_READY, $ERR_HTTP2_UNSUPPORTED_PROTOCOL, $ERR_INVALID_ARG_TYPE, $ERR_INVALID_ARG_VALUE, $ERR_INVALID_CHAR, $ERR_INVALID_HTTP_TOKEN, $ERR_INVALID_URL, $ERR_OUT_OF_RANGE, $ERR_SOCKET_CLOSED, $ERR_STREAM_DESTROYED, $ERR_STREAM_WRITE_AFTER_END, $arrayPush, $getAsyncContext, $isArray, $isObject, $makeAbortError, $natives } = require("internal/net-natives");
var { isTypedArray } = require("util/types"), {
  hideFromStack,
  hasObserver,
  enqueueNodeEntry,
  PerformanceNodeEntry,
  builtinChannel
} = require("internal/bun/shared"), { STATUS_CODES, utcDate } = require("internal/bun/http"), { kTimeout, getTimerDuration } = require("internal/bun/timers"), tls = require("tls"), net = require("net"), fs = require("fs");
require("fs/promises");
var { FileHandle } = binding.fileHandles, bunSocketServerOptions = Symbol.for("::bunnetserveroptions::"), kInfoHeaders = Symbol("sent-info-headers"), kDeferWriteCallback = Symbol("deferWriteCallback"), kTransportClosed = Symbol("transportClosed"), kProxySocket = Symbol("proxySocket"), kSessions = Symbol("sessions"), kOptions = Symbol("options"), kQuotedString = /^[\x09\x20-\x5b\x5d-\x7e\x80-\xff]*$/, MAX_ADDITIONAL_SETTINGS = 10, Stream = require("stream"), onClientStreamCreatedChannel = builtinChannel("http2.client.stream.created"), onClientStreamStartChannel = builtinChannel("http2.client.stream.start"), onClientStreamErrorChannel = builtinChannel("http2.client.stream.error"), onClientStreamBodyChunkSentChannel = builtinChannel("http2.client.stream.bodyChunkSent"), onClientStreamBodySentChannel = builtinChannel("http2.client.stream.bodySent"), onClientStreamFinishChannel = builtinChannel("http2.client.stream.finish"), onClientStreamCloseChannel = builtinChannel("http2.client.stream.close"), onServerStreamCreatedChannel = builtinChannel("http2.server.stream.created"), onServerStreamStartChannel = builtinChannel("http2.server.stream.start"), onServerStreamErrorChannel = builtinChannel("http2.server.stream.error"), onServerStreamFinishChannel = builtinChannel("http2.server.stream.finish"), onServerStreamCloseChannel = builtinChannel("http2.server.stream.close"), { Readable } = Stream, TLSSocket = tls.TLSSocket, EventEmitter = require("events"), { Duplex } = Stream, { SafeArrayIterator, SafeSet } = require("internal/bun/primordials"), { promisify } = require("internal/bun/promisify"), ObjectAssign = Object.assign, ArrayIsArray = Array.isArray, ObjectKeys = Object.keys, FunctionPrototypeBind = Function.prototype.bind, StringPrototypeTrim = String.prototype.trim, ArrayPrototypePush = Array.prototype.push, ArrayPrototypeSlice = Array.prototype.slice, StringPrototypeToLowerCase = String.prototype.toLowerCase, StringPrototypeIncludes = String.prototype.includes, StringPrototypeSlice = String.prototype.slice, StringPrototypeStartsWith = String.prototype.startsWith, ObjectPrototypeHasOwnProperty = Object.prototype.hasOwnProperty, H2FrameParser = $natives.H2FrameParser, kSettingIds = {
  1: "headerTableSize",
  2: "enablePush",
  3: "maxConcurrentStreams",
  4: "initialWindowSize",
  5: "maxFrameSize",
  6: "maxHeaderListSize",
  8: "enableConnectProtocol"
}, kDefaultSettings = {
  headerTableSize: 4096,
  enablePush: !0,
  maxConcurrentStreams: 4294967295,
  initialWindowSize: 65535,
  maxFrameSize: 16384,
  maxHeaderListSize: 65535,
  maxHeaderSize: 65535,
  enableConnectProtocol: !1
};
function initialLocalSettings(submitted) {
  let settings = { ...kDefaultSettings }, custom = submitted?.customSettings;
  if (custom != null && typeof custom === "object")
    settings.customSettings = { ...custom };
  return settings;
}
function throwSettingRangeError(name, value) {
  let err = RangeError(`Invalid value for setting "${name}": ${value}`);
  throw err.code = "ERR_HTTP2_INVALID_SETTING_VALUE", err;
}
function throwSettingTypeError(name, value) {
  let err = TypeError(`Invalid value for setting "${name}": ${value}`);
  throw err.code = "ERR_HTTP2_INVALID_SETTING_VALUE", err;
}
function validateSettings(settings) {
  if (settings === void 0)
    return;
  if (typeof settings !== "object" || settings === null || $isArray(settings))
    throw $ERR_INVALID_ARG_TYPE("settings", "object", settings);
  validateSettingValues(settings);
}
function validateSettingValues(settings) {
  if (settings.headerTableSize !== void 0) {
    let v = settings.headerTableSize;
    if (typeof v !== "number" || v < 0 || v > kMaxInt || Number.isNaN(v))
      throwSettingRangeError("headerTableSize", v);
  }
  if (settings.enablePush !== void 0) {
    let v = settings.enablePush;
    if (typeof v !== "boolean")
      throwSettingTypeError("enablePush", v);
  }
  if (settings.initialWindowSize !== void 0) {
    let v = settings.initialWindowSize;
    if (typeof v !== "number" || v < 0 || v > 2147483647 || Number.isNaN(v))
      throwSettingRangeError("initialWindowSize", v);
  }
  if (settings.maxFrameSize !== void 0) {
    let v = settings.maxFrameSize;
    if (typeof v !== "number" || v < 16384 || v > 16777215 || Number.isNaN(v))
      throwSettingRangeError("maxFrameSize", v);
  }
  if (settings.maxConcurrentStreams !== void 0) {
    let v = settings.maxConcurrentStreams;
    if (typeof v !== "number" || v < 0 || v > kMaxInt || Number.isNaN(v))
      throwSettingRangeError("maxConcurrentStreams", v);
  }
  if (settings.maxHeaderListSize !== void 0) {
    let v = settings.maxHeaderListSize;
    if (typeof v !== "number" || v < 0 || v > kMaxInt || Number.isNaN(v))
      throwSettingRangeError("maxHeaderListSize", v);
  }
  if (settings.maxHeaderSize !== void 0) {
    let v = settings.maxHeaderSize;
    if (typeof v !== "number" || v < 0 || v > kMaxInt || Number.isNaN(v))
      throwSettingRangeError("maxHeaderSize", v);
  }
  if (settings.enableConnectProtocol !== void 0) {
    let v = settings.enableConnectProtocol;
    if (typeof v !== "boolean")
      throwSettingTypeError("enableConnectProtocol", v);
  }
  if (settings.customSettings !== void 0) {
    let cs = settings.customSettings;
    if (typeof cs !== "object" || cs === null)
      throwSettingRangeError("customSettings", cs);
    let keys = ObjectKeys(cs);
    if (keys.length > MAX_ADDITIONAL_SETTINGS) {
      let err = Error("Number of custom settings exceeds MAX_ADDITIONAL_SETTINGS");
      throw err.code = "ERR_HTTP2_TOO_MANY_CUSTOM_SETTINGS", err;
    }
    for (let key of keys) {
      let id = Number(key);
      if (!Number.isInteger(id) || id < 0 || id > 65535 || `${id}` !== key)
        throwSettingRangeError(key, cs[key]);
      let val = cs[key];
      if (typeof val !== "number" || val < 0 || val > kMaxInt || !Number.isFinite(val))
        throwSettingRangeError(key, val);
    }
  }
}
function getPackedSettings(settings) {
  if (settings === void 0)
    return Buffer.alloc(0);
  validateSettings(settings);
  let entries = [];
  if (settings.headerTableSize !== void 0)
    entries.push([1, settings.headerTableSize]);
  if (settings.enablePush !== void 0)
    entries.push([2, settings.enablePush ? 1 : 0]);
  if (settings.maxConcurrentStreams !== void 0)
    entries.push([3, settings.maxConcurrentStreams]);
  if (settings.initialWindowSize !== void 0)
    entries.push([4, settings.initialWindowSize]);
  if (settings.maxFrameSize !== void 0)
    entries.push([5, settings.maxFrameSize]);
  if (settings.maxHeaderListSize !== void 0)
    entries.push([6, settings.maxHeaderListSize]);
  else if (settings.maxHeaderSize !== void 0)
    entries.push([6, settings.maxHeaderSize]);
  if (settings.enableConnectProtocol !== void 0)
    entries.push([8, settings.enableConnectProtocol ? 1 : 0]);
  if (settings.customSettings) {
    let cs = settings.customSettings, keys = ObjectKeys(cs);
    keys.sort((a, b) => Number(a) - Number(b));
    for (let key of keys)
      entries.push([Number(key), cs[key]]);
  }
  let buf = Buffer.alloc(entries.length * 6);
  for (let i = 0;i < entries.length; i++) {
    let offset = i * 6;
    buf.writeUInt16BE(entries[i][0], offset), buf.writeUInt32BE(entries[i][1], offset + 2);
  }
  return buf;
}
function getUnpackedSettings(buf, options) {
  if (buf === void 0)
    return { ...kDefaultSettings };
  if (!Buffer.isBuffer(buf) && !isTypedArray(buf)) {
    let err = TypeError('The "buf" argument must be an instance of Buffer or TypedArray. Received ' + receivedValueLabel(buf));
    throw err.code = "ERR_INVALID_ARG_TYPE", err;
  }
  if (buf.length % 6 !== 0) {
    let err = RangeError("Packed settings length must be a multiple of six");
    throw err.code = "ERR_HTTP2_INVALID_PACKED_SETTINGS_LENGTH", err;
  }
  let settings = {}, customSettings = {}, hasCustom = !1;
  for (let i = 0;i < buf.length; i += 6) {
    let type = buf[i] * 256 + buf[i + 1], value = (buf[i + 2] << 24 | buf[i + 3] << 16 | buf[i + 4] << 8 | buf[i + 5]) >>> 0, name = kSettingIds[type];
    if (name) {
      if (name === "enablePush")
        settings[name] = value !== 0;
      else if (name === "enableConnectProtocol")
        settings[name] = value !== 0;
      else
        settings[name] = value;
      if (name === "maxHeaderListSize")
        settings.maxHeaderSize = value;
    } else
      customSettings[String(type)] = value, hasCustom = !0;
  }
  if (hasCustom)
    settings.customSettings = customSettings;
  if (options && options.validate)
    validateSettings(settings);
  return settings;
}
var sensitiveHeaders = Symbol.for("nodejs.http2.sensitiveHeaders"), bunHTTP2Native = Symbol.for("::bunhttp2native::"), bunHTTP2Socket = Symbol.for("::bunhttp2socket::"), bunHTTP2OriginSet = Symbol("::bunhttp2originset::"), bunHTTP2StreamFinal = Symbol.for("::bunHTTP2StreamFinal::"), bunHTTP2WaitForTrailers = Symbol("::bunhttp2waitfortrailers::"), bunHTTP2StreamStatus = Symbol.for("::bunhttp2StreamStatus::"), bunHTTP2Session = Symbol.for("::bunhttp2session::"), bunHTTP2Headers = Symbol.for("::bunhttp2headers::"), bunHTTP2AsyncContextFrame = Symbol("::bunhttp2asynccontextframe::"), bunHTTP2SessionTeardownFrame = Symbol("::bunhttp2sessionteardownframe::"), kNoSessionTeardown = Symbol("::bunhttp2noteardown::"), runInFrame = require("internal/bun/async_context_frame").run, moduleGraphOfFrame = require("internal/bun/async_context_frame").graphOf, ReflectGetPrototypeOf = Reflect.getPrototypeOf, kBeginSend = Symbol("begin-send"), kServer = Symbol("server"), kState = Symbol("state"), kStream = Symbol("stream"), kResponse = Symbol("response"), kHeaders = Symbol("headers"), kRawHeaders = Symbol("rawHeaders"), kTrailers = Symbol("trailers"), kRawTrailers = Symbol("rawTrailers"), kSetHeader = Symbol("setHeader"), kAppendHeader = Symbol("appendHeader"), kAborted = Symbol("aborted"), kSetStreamId = Symbol("setStreamId"), kRequest = Symbol("request"), kHeadRequest = Symbol("headRequest"), kSessionDestroyError = Symbol("sessionDestroyError"), kOwnsFd = Symbol("ownsFd"), kRequestHeaders = Symbol("requestHeaders"), kSendingHeaders = Symbol("sendingHeaders"), kSettingsAckGraceTimer = Symbol("settingsAckGraceTimer"), kBoundSession = Symbol("boundSession"), kInspect = Symbol.for("nodejs.util.inspect.custom"), util, addAbortListener, priorityDeprecationWarned = !1, priorityWeightDeprecationWarned = !1, kPush = Symbol("pushStream"), kOpenPushes = Symbol("openPushes"), kPendingWrite = Symbol("pendingWrite"), kAwaitedUnreadStreams = Symbol("awaitedUnreadStreams"), kQueuedRequest = Symbol("queuedRequest"), kRemoveQueuedRequest = Symbol("removeQueuedRequest"), kCancelQueuedRequest = Symbol("cancelQueuedRequest"), kReceivedGoaway = Symbol("receivedGoaway"), kGoawayCode = Symbol("goawayCode"), kGoawayLastStreamID = Symbol("goawayLastStreamID"), kReleaseUnannouncedStream = Symbol("releaseUnannouncedStream"), kGoawaySent = Symbol("goawaySent"), kInternalDestroy = Symbol("internalDestroy");
function isEconnresetAfterGoaway(session, error) {
  return error?.code === "ECONNRESET" && session[kGoawayCode] !== void 0;
}
var kMaxStreams = 4294967295, kMaxUint32 = 4294967295, kMaxInt = 4294967295, kMaxWindowSize = 2147483647, {
  validateInteger,
  validateString,
  validateObject,
  validateFunction,
  checkIsHttpToken,
  validateLinkHeaderValue,
  validateUint32,
  validateBuffer,
  validateNumber,
  validateBoolean,
  validateAbortSignal
} = require("internal/bun/validators");
function emitEventNT(self, event, ...args) {
  if (self.listenerCount(event) > 0)
    self.emit(event, ...args);
}
function emitSessionCloseNT(self, frame) {
  if (self.listenerCount("close") > 0)
    runInFrame(frame, self.emit, self, "close");
}
function emitOutofStreamErrorNT(self) {
  self.destroy($ERR_HTTP2_OUT_OF_STREAMS());
}
function getAuthority(headers) {
  if (headers[HTTP2_HEADER_AUTHORITY] !== void 0)
    return headers[HTTP2_HEADER_AUTHORITY];
  if (headers[HTTP2_HEADER_HOST] !== void 0)
    return headers[HTTP2_HEADER_HOST];
}
function onStreamData(chunk) {
  let request = this[kRequest];
  if (request !== void 0 && !request.push(chunk))
    this.pause();
}
function onStreamTrailers(trailers, flags, rawTrailers) {
  let request = this[kRequest];
  if (request !== void 0)
    ObjectAssign(request[kTrailers], trailers), ArrayPrototypePush.call(request[kRawTrailers], ...new SafeArrayIterator(rawTrailers));
}
function onStreamEnd() {
  if (this[kRequest] !== void 0)
    this[kRequest].push(null);
}
function onStreamError(error) {}
function onRequestPause() {
  this[kStream].pause();
}
function onRequestResume() {
  this[kStream].resume();
}
function onStreamDrain() {
  let response = this[kResponse];
  if (response !== void 0)
    response.emit("drain");
}
function onStreamAbortedResponse() {}
function onStreamAbortedRequest() {
  let request = this[kRequest];
  if (request !== void 0 && request[kState].closed === !1)
    request[kAborted] = !0, request.emit("aborted");
}
function resumeStream(stream) {
  stream.resume();
}
function onStreamTrailersReady() {
  this.sendTrailers(this[kResponse][kTrailers]);
}
function onStreamCloseResponse() {
  let res = this[kResponse];
  if (res === void 0)
    return;
  let state = res[kState];
  if (this.headRequest !== state.headRequest)
    return;
  state.closed = !0, this.removeListener("wantTrailers", onStreamTrailersReady), this[kResponse] = void 0, res.emit("finish"), res.emit("close");
}
function onStreamCloseRequest() {
  let req = this[kRequest];
  if (req === void 0)
    return;
  let state = req[kState];
  if (state.closed = !0, req.push(null), !state.didRead && !req._readableState.resumeScheduled)
    req.resume();
  this[kRequest] = void 0, req.emit("close");
}
function onStreamTimeout() {
  this.emit("timeout");
}
function isPseudoHeader(name) {
  switch (name) {
    case HTTP2_HEADER_STATUS:
    case HTTP2_HEADER_METHOD:
    case HTTP2_HEADER_PATH:
    case HTTP2_HEADER_AUTHORITY:
    case HTTP2_HEADER_SCHEME:
      return !0;
    default:
      return !1;
  }
}
var statusConnectionHeaderWarned = !1, statusMessageWarned = !1;
function statusMessageWarn() {
  if (statusMessageWarned === !1)
    process.emitWarning("Status message is not supported by HTTP/2 (RFC7540 8.1.2.4)", "UnsupportedWarning"), statusMessageWarned = !0;
}
function connectionHeaderMessageWarn() {
  if (statusConnectionHeaderWarned === !1)
    process.emitWarning("The provided connection header is not valid, the value will be dropped from the header and will never be in use.", "UnsupportedWarning"), statusConnectionHeaderWarned = !0;
}
function assertValidHeader(name, value) {
  if (name === "" || typeof name !== "string" || StringPrototypeIncludes.call(name, " "))
    throw $ERR_INVALID_HTTP_TOKEN("Header name", name);
  if (isPseudoHeader(name))
    throw $ERR_HTTP2_PSEUDOHEADER_NOT_ALLOWED();
  if (value === void 0 || value === null)
    throw $ERR_HTTP2_INVALID_HEADER_VALUE(value, name);
  if (isConnectionSpecificHeader(name, value))
    connectionHeaderMessageWarn();
}
function assertIsObject(value, name, types) {
  if (value !== void 0 && (value === null || typeof value !== "object" || $isArray(value)))
    throw $ERR_INVALID_ARG_TYPE(name, $isArray(types) ? types : [types || "Object"], value);
}
function assertIsArray(value, name, types) {
  if (value !== void 0 && !$isArray(value))
    throw $ERR_INVALID_ARG_TYPE(name, $isArray(types) ? types : [types || "Array"], value);
}
hideFromStack(assertIsObject);
hideFromStack(assertIsArray);
hideFromStack(assertValidHeader);

class Http2ServerRequest extends Readable {
  [kState];
  [kHeaders];
  [kRawHeaders];
  [kTrailers];
  [kRawTrailers];
  [kStream];
  [kAborted];
  constructor(stream, headers, options, rawHeaders) {
    super({ autoDestroy: !1, ...options });
    this[kState] = {
      closed: !1,
      didRead: !1
    }, this[kHeaders] = headers, this[kRawHeaders] = rawHeaders, this[kTrailers] = {}, this[kRawTrailers] = [], this[kStream] = stream, this[kAborted] = !1, stream[kRequest] = this, stream.on("trailers", onStreamTrailers), stream.on("end", onStreamEnd), stream.on("error", onStreamError), stream.on("aborted", onStreamAbortedRequest), stream.on("close", onStreamCloseRequest), stream.on("timeout", onStreamTimeout.bind(this)), this.on("pause", onRequestPause), this.on("resume", onRequestResume);
  }
  get aborted() {
    return this[kAborted];
  }
  get complete() {
    return this[kAborted] || this.readableEnded || this[kState].closed || this[kStream].destroyed;
  }
  get stream() {
    return this[kStream];
  }
  get headers() {
    return this[kHeaders];
  }
  get rawHeaders() {
    return this[kRawHeaders];
  }
  get trailers() {
    return this[kTrailers];
  }
  get rawTrailers() {
    return this[kRawTrailers];
  }
  get httpVersionMajor() {
    return 2;
  }
  get httpVersionMinor() {
    return 0;
  }
  get httpVersion() {
    return "2.0";
  }
  get socket() {
    let stream = this[kStream], proxySocket = stream[kProxySocket];
    if (proxySocket == null)
      return stream[kProxySocket] = new Proxy(stream, proxyCompatSocketHandler);
    return proxySocket;
  }
  get connection() {
    return this.socket;
  }
  _read(nread) {
    let state = this[kState];
    if (!state.didRead)
      state.didRead = !0, this[kStream].on("data", onStreamData);
    else
      process.nextTick(resumeStream, this[kStream]);
  }
  get method() {
    return this[kHeaders][HTTP2_HEADER_METHOD];
  }
  set method(method) {
    if (validateString(method, "method"), StringPrototypeTrim.call(method) === "")
      throw $ERR_INVALID_ARG_VALUE("method", method);
    this[kHeaders][HTTP2_HEADER_METHOD] = method;
  }
  get authority() {
    return getAuthority(this[kHeaders]);
  }
  get scheme() {
    return this[kHeaders][HTTP2_HEADER_SCHEME];
  }
  get url() {
    return this[kHeaders][HTTP2_HEADER_PATH];
  }
  set url(url) {
    this[kHeaders][HTTP2_HEADER_PATH] = url;
  }
  setTimeout(msecs, callback) {
    if (!this[kState].closed)
      this[kStream].setTimeout(msecs, callback);
    return this;
  }
}

class Http2ServerResponse extends Stream {
  [kState];
  [kHeaders];
  [kTrailers];
  [kStream];
  constructor(stream, options) {
    super(options);
    this[kState] = {
      closed: !1,
      ending: !1,
      destroyed: !1,
      headRequest: !1,
      sendDate: !0,
      statusCode: HTTP_STATUS_OK
    }, this[kHeaders] = Object.create(null), this[kTrailers] = Object.create(null), this[kStream] = stream, stream[kResponse] = this, this.writable = !0, this.req = stream[kRequest], stream.on("drain", onStreamDrain), stream.on("aborted", onStreamAbortedResponse), stream.on("close", onStreamCloseResponse), stream.on("wantTrailers", onStreamTrailersReady), stream.on("timeout", onStreamTimeout.bind(this));
  }
  get _header() {
    return this.headersSent;
  }
  get writableEnded() {
    return this[kState].ending;
  }
  get finished() {
    return this[kState].ending;
  }
  get socket() {
    if (this[kState].closed)
      return;
    let stream = this[kStream], proxySocket = stream[kProxySocket];
    if (proxySocket == null)
      return stream[kProxySocket] = new Proxy(stream, proxyCompatSocketHandler);
    return proxySocket;
  }
  get connection() {
    return this.socket;
  }
  get stream() {
    return this[kStream];
  }
  get headersSent() {
    return this[kStream].headersSent;
  }
  get sendDate() {
    return this[kState].sendDate;
  }
  set sendDate(bool) {
    this[kState].sendDate = Boolean(bool);
  }
  get statusCode() {
    return this[kState].statusCode;
  }
  get writableCorked() {
    return this[kStream].writableCorked;
  }
  get writableHighWaterMark() {
    return this[kStream].writableHighWaterMark;
  }
  get writableObjectMode() {
    return this[kStream].writableObjectMode;
  }
  get writableNeedDrain() {
    return this[kStream].writableNeedDrain;
  }
  get writableFinished() {
    return this[kStream].writableFinished;
  }
  get writableLength() {
    return this[kStream].writableLength;
  }
  set statusCode(code) {
    if (code |= 0, code >= 100 && code < 200)
      throw $ERR_HTTP2_INFO_STATUS_NOT_ALLOWED();
    if (code < 100 || code > 599)
      throw $ERR_HTTP2_STATUS_INVALID(code);
    this[kState].statusCode = code;
  }
  setTrailer(name, value) {
    if (validateString(name, "name"), name = StringPrototypeToLowerCase.call(StringPrototypeTrim.call(name)), assertValidHeader(name, value), isConnectionSpecificHeader(name, value))
      return;
    this[kTrailers][name] = value;
  }
  addTrailers(headers) {
    let keys = ObjectKeys(headers), key = "";
    for (let i = 0;i < keys.length; i++)
      key = keys[i], this.setTrailer(key, headers[key]);
  }
  getHeader(name) {
    return validateString(name, "name"), name = StringPrototypeToLowerCase.call(StringPrototypeTrim.call(name)), this[kHeaders][name];
  }
  getHeaderNames() {
    return ObjectKeys(this[kHeaders]);
  }
  getHeaders() {
    let headers = Object.create(null);
    return ObjectAssign(headers, this[kHeaders]);
  }
  hasHeader(name) {
    return validateString(name, "name"), name = StringPrototypeToLowerCase.call(StringPrototypeTrim.call(name)), ObjectPrototypeHasOwnProperty.call(this[kHeaders], name);
  }
  removeHeader(name) {
    if (validateString(name, "name"), this[kStream].headersSent)
      throw $ERR_HTTP2_HEADERS_SENT();
    if (name = StringPrototypeToLowerCase.call(StringPrototypeTrim.call(name)), name === "date") {
      this[kState].sendDate = !1;
      return;
    }
    delete this[kHeaders][name];
  }
  setHeader(name, value) {
    if (validateString(name, "name"), this[kStream].headersSent)
      throw $ERR_HTTP2_HEADERS_SENT();
    this[kSetHeader](name, value);
  }
  [kSetHeader](name, value) {
    if (name = StringPrototypeToLowerCase.call(StringPrototypeTrim.call(name)), assertValidHeader(name, value), isConnectionSpecificHeader(name, value))
      return;
    if (name[0] === ":")
      assertValidPseudoHeader(name);
    else if (!checkIsHttpToken(name))
      this.destroy($ERR_INVALID_HTTP_TOKEN("Header name", name));
    this[kHeaders][name] = value;
  }
  appendHeader(name, value) {
    if (validateString(name, "name"), this[kStream].headersSent)
      throw $ERR_HTTP2_HEADERS_SENT();
    this[kAppendHeader](name, value);
  }
  [kAppendHeader](name, value) {
    if (name = StringPrototypeToLowerCase.call(StringPrototypeTrim.call(name)), assertValidHeader(name, value), isConnectionSpecificHeader(name, value))
      return;
    if (name[0] === ":")
      assertValidPseudoHeader(name);
    else if (!checkIsHttpToken(name))
      this.destroy($ERR_INVALID_HTTP_TOKEN("Header name", name));
    let headers = this[kHeaders];
    if (headers === null || !headers[name])
      return this.setHeader(name, value);
    if (!ArrayIsArray(headers[name]))
      headers[name] = [headers[name]];
    let existingValues = headers[name];
    if (ArrayIsArray(value))
      for (let i = 0, length = value.length;i < length; i++)
        existingValues.push(value[i]);
    else
      existingValues.push(value);
  }
  get statusMessage() {
    return statusMessageWarn(), "";
  }
  set statusMessage(msg) {
    statusMessageWarn();
  }
  flushHeaders() {
    let state = this[kState];
    if (!state.closed && !this[kStream].headersSent)
      this.writeHead(state.statusCode);
  }
  writeHead(statusCode, statusMessage, headers) {
    let state = this[kState];
    if (state.closed || this.stream.destroyed || this.stream.closed)
      return this;
    if (this[kStream].headersSent)
      throw $ERR_HTTP2_HEADERS_SENT();
    if (typeof statusMessage === "string")
      statusMessageWarn();
    if (headers === void 0 && typeof statusMessage === "object")
      headers = statusMessage;
    let i;
    if (ArrayIsArray(headers)) {
      if (this[kHeaders])
        if (headers.length && ArrayIsArray(headers[0]))
          for (let n = 0;n < headers.length; n += 1) {
            let key = headers[n + 0][0];
            this.removeHeader(key);
          }
        else
          for (let n = 0;n < headers.length; n += 2) {
            let key = headers[n + 0];
            this.removeHeader(key);
          }
      if (headers.length && ArrayIsArray(headers[0]))
        for (i = 0;i < headers.length; i++) {
          let header = headers[i];
          this[kAppendHeader](header[0], header[1]);
        }
      else {
        if (headers.length % 2 !== 0)
          throw $ERR_INVALID_ARG_VALUE("headers", headers);
        for (i = 0;i < headers.length; i += 2)
          this[kAppendHeader](headers[i], headers[i + 1]);
      }
    } else if (typeof headers === "object") {
      let keys = ObjectKeys(headers), key = "";
      for (i = 0;i < keys.length; i++)
        key = keys[i], this[kSetHeader](key, headers[key]);
    }
    return state.statusCode = statusCode, this[kBeginSend](), this;
  }
  cork() {
    this[kStream].cork();
  }
  uncork() {
    this[kStream].uncork();
  }
  write(chunk, encoding, cb) {
    let state = this[kState];
    if (typeof encoding === "function")
      cb = encoding, encoding = "utf8";
    let err;
    if (state.ending)
      err = $ERR_STREAM_WRITE_AFTER_END();
    else if (state.closed)
      err = $ERR_HTTP2_INVALID_STREAM();
    else if (state.destroyed)
      return !1;
    if (err) {
      if (typeof cb === "function")
        process.nextTick(cb, err);
      return this.destroy(err), !1;
    }
    let stream = this[kStream];
    if (!stream.headersSent)
      this.writeHead(state.statusCode);
    return stream.write(chunk, encoding, cb);
  }
  end(chunk, encoding, cb) {
    let stream = this[kStream], state = this[kState];
    if (typeof chunk === "function")
      cb = chunk, chunk = null;
    else if (typeof encoding === "function")
      cb = encoding, encoding = "utf8";
    if ((state.closed || state.ending) && state.headRequest === stream.headRequest) {
      if (typeof cb === "function")
        process.nextTick(cb);
      return this;
    }
    if (chunk !== null && chunk !== void 0)
      this.write(chunk, encoding);
    if (state.headRequest = stream.headRequest, state.ending = !0, typeof cb === "function")
      if (stream.writableEnded)
        this.once("finish", cb);
      else {
        let onFinish = () => {
          stream.removeListener("finish", onFinish), this.removeListener("finish", onFinish), cb();
        };
        stream.once("finish", onFinish), this.once("finish", onFinish);
      }
    if (!stream.headersSent)
      this.writeHead(this[kState].statusCode);
    if (this[kState].closed || stream.destroyed)
      onStreamCloseResponse.call(stream);
    else
      stream.end();
    return this;
  }
  destroy(err) {
    if (this[kState].destroyed)
      return;
    this[kState].destroyed = !0, this[kStream].destroy(err);
  }
  setTimeout(msecs, callback) {
    if (this[kState].closed)
      return;
    this[kStream].setTimeout(msecs, callback);
  }
  createPushResponse(headers, callback) {
    if (validateFunction(callback, "callback"), this[kState].closed) {
      let error = $ERR_HTTP2_INVALID_STREAM();
      process.nextTick(callback, error);
      return;
    }
    this[kStream].pushStream(headers, {}, (err, stream, headers, options) => {
      if (err) {
        callback(err);
        return;
      }
      callback(null, new Http2ServerResponse(stream));
    });
  }
  [kBeginSend]() {
    let state = this[kState], headers = this[kHeaders];
    headers[HTTP2_HEADER_STATUS] = state.statusCode;
    let options = {
      endStream: state.ending,
      waitForTrailers: !0,
      sendDate: state.sendDate
    };
    this[kStream].respond(headers, options);
  }
  writeContinue() {
    let stream = this[kStream];
    if (stream.headersSent || this[kState].closed)
      return !1;
    return stream.additionalHeaders({
      [HTTP2_HEADER_STATUS]: HTTP_STATUS_CONTINUE
    }), !0;
  }
  writeInformation(statusCode, headers) {
    if (typeof statusCode !== "number" || (statusCode | 0) !== statusCode || statusCode < 100 || statusCode > 199 || statusCode === 101)
      throw $ERR_HTTP2_STATUS_INVALID(statusCode);
    let stream = this[kStream];
    if (stream.headersSent || this[kState].closed)
      return !1;
    let outHeaders = { __proto__: null }, keys = ObjectKeys(headers || {});
    for (let i = 0;i < keys.length; i++) {
      let value = headers[keys[i]];
      if (isConnectionSpecificHeader(StringPrototypeToLowerCase.call(keys[i]), value))
        connectionHeaderMessageWarn();
      else
        outHeaders[keys[i]] = value;
    }
    return outHeaders[HTTP2_HEADER_STATUS] = statusCode, stream.additionalHeaders(outHeaders), !0;
  }
  writeEarlyHints(hints) {
    validateObject(hints, "hints");
    let headers = Object.create(null), linkHeaderValue = validateLinkHeaderValue(hints.link);
    for (let key of ObjectKeys(hints))
      if (key !== "link") {
        let name = StringPrototypeToLowerCase.call(StringPrototypeTrim.call(key));
        if (assertValidHeader(name, hints[key]), !checkIsHttpToken(name))
          throw $ERR_INVALID_HTTP_TOKEN("Header name", name);
        headers[name] = hints[key];
      }
    if (linkHeaderValue.length === 0)
      return !1;
    return headers.Link = linkHeaderValue, this.writeInformation(HTTP_STATUS_EARLY_HINTS, headers);
  }
}
function onServerStream(Http2ServerRequest, Http2ServerResponse, stream, headers, flags, rawHeaders) {
  let server = this, request = new Http2ServerRequest(stream, headers, void 0, rawHeaders), response = new Http2ServerResponse(stream);
  if (headers[HTTP2_HEADER_METHOD] === "CONNECT") {
    if (!server.emit("connect", request, response))
      response.statusCode = HTTP_STATUS_METHOD_NOT_ALLOWED, response.end();
    return;
  }
  if (headers.expect !== void 0) {
    if (headers.expect === "100-continue")
      if (server.listenerCount("checkContinue"))
        server.emit("checkContinue", request, response);
      else
        response.writeContinue(), server.emit("request", request, response);
    else if (server.listenerCount("checkExpectation"))
      server.emit("checkExpectation", request, response);
    else
      response.statusCode = HTTP_STATUS_EXPECTATION_FAILED, response.end();
    return;
  }
  server.emit("request", request, response);
}
function socketBytesWritten(socket) {
  let native = socket._handle?.bytesWritten || 0, js = socket.bytesWritten || 0;
  return native > js ? native : js;
}
var proxyCompatSocketHandler = {
  has(stream, prop) {
    let ref = stream.session !== void 0 ? stream.session[bunHTTP2Socket] : stream;
    return prop in stream || prop in ref;
  },
  get(stream, prop) {
    switch (prop) {
      case "on":
      case "once":
      case "end":
      case "emit":
      case "destroy":
        return stream[prop].bind(stream);
      case "writable":
      case "destroyed":
        return stream[prop];
      case "readable": {
        if (stream.destroyed)
          return !1;
        let request = stream[kRequest];
        return request ? request.readable : stream.readable;
      }
      case "setTimeout": {
        let session = stream.session;
        if (session !== void 0)
          return session.setTimeout.bind(session);
        return stream.setTimeout.bind(stream);
      }
      case "write":
      case "read":
      case "pause":
      case "resume":
        throw $ERR_HTTP2_NO_SOCKET_MANIPULATION();
      case "bytesWritten": {
        let ref = stream.session !== void 0 ? stream.session[bunHTTP2Socket] : stream;
        return socketBytesWritten(ref);
      }
      default: {
        let ref = stream.session !== void 0 ? stream.session[bunHTTP2Socket] : stream, value = ref[prop];
        return typeof value === "function" ? value.bind(ref) : value;
      }
    }
  },
  getPrototypeOf(stream) {
    if (stream.session !== void 0)
      return ReflectGetPrototypeOf(stream.session[bunHTTP2Socket]);
    return ReflectGetPrototypeOf(stream);
  },
  set(stream, prop, value) {
    switch (prop) {
      case "writable":
      case "readable":
      case "destroyed":
      case "on":
      case "once":
      case "end":
      case "emit":
      case "destroy":
        return stream[prop] = value, !0;
      case "setTimeout": {
        let session = stream.session;
        if (session !== void 0)
          session.setTimeout = value;
        else
          stream.setTimeout = value;
        return !0;
      }
      case "write":
      case "read":
      case "pause":
      case "resume":
        throw $ERR_HTTP2_NO_SOCKET_MANIPULATION();
      default: {
        let ref = stream.session !== void 0 ? stream.session[bunHTTP2Socket] : stream;
        return ref[prop] = value, !0;
      }
    }
  }
}, proxySocketHandler = {
  get(session, prop) {
    switch (prop) {
      case "setTimeout":
      case "ref":
      case "unref":
        return FunctionPrototypeBind.call(session[prop], session);
      case "destroy":
      case "emit":
      case "end":
      case "pause":
      case "read":
      case "resume":
      case "write":
      case "setEncoding":
      case "setKeepAlive":
      case "setNoDelay":
        throw $ERR_HTTP2_NO_SOCKET_MANIPULATION();
      case "bytesWritten": {
        let socket = session[bunHTTP2Socket];
        if (!socket)
          throw $ERR_HTTP2_SOCKET_UNBOUND();
        return socketBytesWritten(socket);
      }
      default: {
        let socket = session[bunHTTP2Socket];
        if (!socket)
          throw $ERR_HTTP2_SOCKET_UNBOUND();
        let value = socket[prop];
        return typeof value === "function" ? FunctionPrototypeBind.call(value, socket) : value;
      }
    }
  },
  getPrototypeOf(session) {
    let socket = session[bunHTTP2Socket];
    if (!socket)
      throw $ERR_HTTP2_SOCKET_UNBOUND();
    return ReflectGetPrototypeOf(socket);
  },
  set(session, prop, value) {
    switch (prop) {
      case "setTimeout":
      case "ref":
      case "unref":
        return session[prop] = value, !0;
      case "destroy":
      case "emit":
      case "end":
      case "pause":
      case "read":
      case "resume":
      case "write":
      case "setEncoding":
      case "setKeepAlive":
      case "setNoDelay":
        throw $ERR_HTTP2_NO_SOCKET_MANIPULATION();
      default: {
        let socket = session[bunHTTP2Socket];
        if (!socket)
          throw $ERR_HTTP2_SOCKET_UNBOUND();
        return socket[prop] = value, !0;
      }
    }
  }
}, nameForErrorCode = [
  "NGHTTP2_NO_ERROR",
  "NGHTTP2_PROTOCOL_ERROR",
  "NGHTTP2_INTERNAL_ERROR",
  "NGHTTP2_FLOW_CONTROL_ERROR",
  "NGHTTP2_SETTINGS_TIMEOUT",
  "NGHTTP2_STREAM_CLOSED",
  "NGHTTP2_FRAME_SIZE_ERROR",
  "NGHTTP2_REFUSED_STREAM",
  "NGHTTP2_CANCEL",
  "NGHTTP2_COMPRESSION_ERROR",
  "NGHTTP2_CONNECT_ERROR",
  "NGHTTP2_ENHANCE_YOUR_CALM",
  "NGHTTP2_INADEQUATE_SECURITY",
  "NGHTTP2_HTTP_1_1_REQUIRED"
], constants = {
  NGHTTP2_ERR_FRAME_SIZE_ERROR: -522,
  NGHTTP2_SESSION_SERVER: 0,
  NGHTTP2_SESSION_CLIENT: 1,
  NGHTTP2_STREAM_STATE_IDLE: 1,
  NGHTTP2_STREAM_STATE_OPEN: 2,
  NGHTTP2_STREAM_STATE_RESERVED_LOCAL: 3,
  NGHTTP2_STREAM_STATE_RESERVED_REMOTE: 4,
  NGHTTP2_STREAM_STATE_HALF_CLOSED_LOCAL: 5,
  NGHTTP2_STREAM_STATE_HALF_CLOSED_REMOTE: 6,
  NGHTTP2_STREAM_STATE_CLOSED: 7,
  NGHTTP2_FLAG_NONE: 0,
  NGHTTP2_FLAG_END_STREAM: 1,
  NGHTTP2_FLAG_END_HEADERS: 4,
  NGHTTP2_FLAG_ACK: 1,
  NGHTTP2_FLAG_PADDED: 8,
  NGHTTP2_FLAG_PRIORITY: 32,
  DEFAULT_SETTINGS_HEADER_TABLE_SIZE: 4096,
  DEFAULT_SETTINGS_ENABLE_PUSH: 1,
  DEFAULT_SETTINGS_MAX_CONCURRENT_STREAMS: 4294967295,
  DEFAULT_SETTINGS_INITIAL_WINDOW_SIZE: 65535,
  DEFAULT_SETTINGS_MAX_FRAME_SIZE: 16384,
  DEFAULT_SETTINGS_MAX_HEADER_LIST_SIZE: 65535,
  DEFAULT_SETTINGS_ENABLE_CONNECT_PROTOCOL: 0,
  MAX_MAX_FRAME_SIZE: 16777215,
  MIN_MAX_FRAME_SIZE: 16384,
  MAX_INITIAL_WINDOW_SIZE: 2147483647,
  NGHTTP2_SETTINGS_HEADER_TABLE_SIZE: 1,
  NGHTTP2_SETTINGS_ENABLE_PUSH: 2,
  NGHTTP2_SETTINGS_MAX_CONCURRENT_STREAMS: 3,
  NGHTTP2_SETTINGS_INITIAL_WINDOW_SIZE: 4,
  NGHTTP2_SETTINGS_MAX_FRAME_SIZE: 5,
  NGHTTP2_SETTINGS_MAX_HEADER_LIST_SIZE: 6,
  NGHTTP2_SETTINGS_ENABLE_CONNECT_PROTOCOL: 8,
  PADDING_STRATEGY_NONE: 0,
  PADDING_STRATEGY_ALIGNED: 1,
  PADDING_STRATEGY_MAX: 2,
  PADDING_STRATEGY_CALLBACK: 1,
  NGHTTP2_NO_ERROR: 0,
  NGHTTP2_PROTOCOL_ERROR: 1,
  NGHTTP2_INTERNAL_ERROR: 2,
  NGHTTP2_FLOW_CONTROL_ERROR: 3,
  NGHTTP2_SETTINGS_TIMEOUT: 4,
  NGHTTP2_STREAM_CLOSED: 5,
  NGHTTP2_FRAME_SIZE_ERROR: 6,
  NGHTTP2_REFUSED_STREAM: 7,
  NGHTTP2_CANCEL: 8,
  NGHTTP2_COMPRESSION_ERROR: 9,
  NGHTTP2_CONNECT_ERROR: 10,
  NGHTTP2_ENHANCE_YOUR_CALM: 11,
  NGHTTP2_INADEQUATE_SECURITY: 12,
  NGHTTP2_HTTP_1_1_REQUIRED: 13,
  NGHTTP2_DEFAULT_WEIGHT: 16,
  HTTP2_HEADER_STATUS: ":status",
  HTTP2_HEADER_METHOD: ":method",
  HTTP2_HEADER_AUTHORITY: ":authority",
  HTTP2_HEADER_SCHEME: ":scheme",
  HTTP2_HEADER_PATH: ":path",
  HTTP2_HEADER_PROTOCOL: ":protocol",
  HTTP2_HEADER_ACCEPT_ENCODING: "accept-encoding",
  HTTP2_HEADER_ACCEPT_LANGUAGE: "accept-language",
  HTTP2_HEADER_ACCEPT_RANGES: "accept-ranges",
  HTTP2_HEADER_ACCEPT: "accept",
  HTTP2_HEADER_ACCESS_CONTROL_ALLOW_CREDENTIALS: "access-control-allow-credentials",
  HTTP2_HEADER_ACCESS_CONTROL_ALLOW_HEADERS: "access-control-allow-headers",
  HTTP2_HEADER_ACCESS_CONTROL_ALLOW_METHODS: "access-control-allow-methods",
  HTTP2_HEADER_ACCESS_CONTROL_ALLOW_ORIGIN: "access-control-allow-origin",
  HTTP2_HEADER_ACCESS_CONTROL_EXPOSE_HEADERS: "access-control-expose-headers",
  HTTP2_HEADER_ACCESS_CONTROL_REQUEST_HEADERS: "access-control-request-headers",
  HTTP2_HEADER_ACCESS_CONTROL_REQUEST_METHOD: "access-control-request-method",
  HTTP2_HEADER_AGE: "age",
  HTTP2_HEADER_AUTHORIZATION: "authorization",
  HTTP2_HEADER_CACHE_CONTROL: "cache-control",
  HTTP2_HEADER_CONNECTION: "connection",
  HTTP2_HEADER_CONTENT_DISPOSITION: "content-disposition",
  HTTP2_HEADER_CONTENT_ENCODING: "content-encoding",
  HTTP2_HEADER_CONTENT_LENGTH: "content-length",
  HTTP2_HEADER_CONTENT_TYPE: "content-type",
  HTTP2_HEADER_COOKIE: "cookie",
  HTTP2_HEADER_DATE: "date",
  HTTP2_HEADER_ETAG: "etag",
  HTTP2_HEADER_FORWARDED: "forwarded",
  HTTP2_HEADER_HOST: "host",
  HTTP2_HEADER_IF_MODIFIED_SINCE: "if-modified-since",
  HTTP2_HEADER_IF_NONE_MATCH: "if-none-match",
  HTTP2_HEADER_IF_RANGE: "if-range",
  HTTP2_HEADER_LAST_MODIFIED: "last-modified",
  HTTP2_HEADER_LINK: "link",
  HTTP2_HEADER_LOCATION: "location",
  HTTP2_HEADER_RANGE: "range",
  HTTP2_HEADER_REFERER: "referer",
  HTTP2_HEADER_SERVER: "server",
  HTTP2_HEADER_SET_COOKIE: "set-cookie",
  HTTP2_HEADER_STRICT_TRANSPORT_SECURITY: "strict-transport-security",
  HTTP2_HEADER_TRANSFER_ENCODING: "transfer-encoding",
  HTTP2_HEADER_TE: "te",
  HTTP2_HEADER_UPGRADE_INSECURE_REQUESTS: "upgrade-insecure-requests",
  HTTP2_HEADER_UPGRADE: "upgrade",
  HTTP2_HEADER_USER_AGENT: "user-agent",
  HTTP2_HEADER_VARY: "vary",
  HTTP2_HEADER_X_CONTENT_TYPE_OPTIONS: "x-content-type-options",
  HTTP2_HEADER_X_FRAME_OPTIONS: "x-frame-options",
  HTTP2_HEADER_KEEP_ALIVE: "keep-alive",
  HTTP2_HEADER_PROXY_CONNECTION: "proxy-connection",
  HTTP2_HEADER_X_XSS_PROTECTION: "x-xss-protection",
  HTTP2_HEADER_ALT_SVC: "alt-svc",
  HTTP2_HEADER_CONTENT_SECURITY_POLICY: "content-security-policy",
  HTTP2_HEADER_EARLY_DATA: "early-data",
  HTTP2_HEADER_EXPECT_CT: "expect-ct",
  HTTP2_HEADER_ORIGIN: "origin",
  HTTP2_HEADER_PURPOSE: "purpose",
  HTTP2_HEADER_TIMING_ALLOW_ORIGIN: "timing-allow-origin",
  HTTP2_HEADER_X_FORWARDED_FOR: "x-forwarded-for",
  HTTP2_HEADER_PRIORITY: "priority",
  HTTP2_HEADER_ACCEPT_CHARSET: "accept-charset",
  HTTP2_HEADER_ACCESS_CONTROL_MAX_AGE: "access-control-max-age",
  HTTP2_HEADER_ALLOW: "allow",
  HTTP2_HEADER_CONTENT_LANGUAGE: "content-language",
  HTTP2_HEADER_CONTENT_LOCATION: "content-location",
  HTTP2_HEADER_CONTENT_MD5: "content-md5",
  HTTP2_HEADER_CONTENT_RANGE: "content-range",
  HTTP2_HEADER_DNT: "dnt",
  HTTP2_HEADER_EXPECT: "expect",
  HTTP2_HEADER_EXPIRES: "expires",
  HTTP2_HEADER_FROM: "from",
  HTTP2_HEADER_IF_MATCH: "if-match",
  HTTP2_HEADER_IF_UNMODIFIED_SINCE: "if-unmodified-since",
  HTTP2_HEADER_MAX_FORWARDS: "max-forwards",
  HTTP2_HEADER_PREFER: "prefer",
  HTTP2_HEADER_PROXY_AUTHENTICATE: "proxy-authenticate",
  HTTP2_HEADER_PROXY_AUTHORIZATION: "proxy-authorization",
  HTTP2_HEADER_REFRESH: "refresh",
  HTTP2_HEADER_RETRY_AFTER: "retry-after",
  HTTP2_HEADER_TRAILER: "trailer",
  HTTP2_HEADER_TK: "tk",
  HTTP2_HEADER_VIA: "via",
  HTTP2_HEADER_WARNING: "warning",
  HTTP2_HEADER_WWW_AUTHENTICATE: "www-authenticate",
  HTTP2_HEADER_HTTP2_SETTINGS: "http2-settings",
  HTTP2_METHOD_ACL: "ACL",
  HTTP2_METHOD_BASELINE_CONTROL: "BASELINE-CONTROL",
  HTTP2_METHOD_BIND: "BIND",
  HTTP2_METHOD_CHECKIN: "CHECKIN",
  HTTP2_METHOD_CHECKOUT: "CHECKOUT",
  HTTP2_METHOD_CONNECT: "CONNECT",
  HTTP2_METHOD_COPY: "COPY",
  HTTP2_METHOD_DELETE: "DELETE",
  HTTP2_METHOD_GET: "GET",
  HTTP2_METHOD_HEAD: "HEAD",
  HTTP2_METHOD_LABEL: "LABEL",
  HTTP2_METHOD_LINK: "LINK",
  HTTP2_METHOD_LOCK: "LOCK",
  HTTP2_METHOD_MERGE: "MERGE",
  HTTP2_METHOD_MKACTIVITY: "MKACTIVITY",
  HTTP2_METHOD_MKCALENDAR: "MKCALENDAR",
  HTTP2_METHOD_MKCOL: "MKCOL",
  HTTP2_METHOD_MKREDIRECTREF: "MKREDIRECTREF",
  HTTP2_METHOD_MKWORKSPACE: "MKWORKSPACE",
  HTTP2_METHOD_MOVE: "MOVE",
  HTTP2_METHOD_OPTIONS: "OPTIONS",
  HTTP2_METHOD_ORDERPATCH: "ORDERPATCH",
  HTTP2_METHOD_PATCH: "PATCH",
  HTTP2_METHOD_POST: "POST",
  HTTP2_METHOD_PRI: "PRI",
  HTTP2_METHOD_PROPFIND: "PROPFIND",
  HTTP2_METHOD_PROPPATCH: "PROPPATCH",
  HTTP2_METHOD_PUT: "PUT",
  HTTP2_METHOD_REBIND: "REBIND",
  HTTP2_METHOD_REPORT: "REPORT",
  HTTP2_METHOD_SEARCH: "SEARCH",
  HTTP2_METHOD_TRACE: "TRACE",
  HTTP2_METHOD_UNBIND: "UNBIND",
  HTTP2_METHOD_UNCHECKOUT: "UNCHECKOUT",
  HTTP2_METHOD_UNLINK: "UNLINK",
  HTTP2_METHOD_UNLOCK: "UNLOCK",
  HTTP2_METHOD_UPDATE: "UPDATE",
  HTTP2_METHOD_UPDATEREDIRECTREF: "UPDATEREDIRECTREF",
  HTTP2_METHOD_VERSION_CONTROL: "VERSION-CONTROL",
  HTTP_STATUS_CONTINUE: 100,
  HTTP_STATUS_SWITCHING_PROTOCOLS: 101,
  HTTP_STATUS_PROCESSING: 102,
  HTTP_STATUS_EARLY_HINTS: 103,
  HTTP_STATUS_OK: 200,
  HTTP_STATUS_CREATED: 201,
  HTTP_STATUS_ACCEPTED: 202,
  HTTP_STATUS_NON_AUTHORITATIVE_INFORMATION: 203,
  HTTP_STATUS_NO_CONTENT: 204,
  HTTP_STATUS_RESET_CONTENT: 205,
  HTTP_STATUS_PARTIAL_CONTENT: 206,
  HTTP_STATUS_MULTI_STATUS: 207,
  HTTP_STATUS_ALREADY_REPORTED: 208,
  HTTP_STATUS_IM_USED: 226,
  HTTP_STATUS_MULTIPLE_CHOICES: 300,
  HTTP_STATUS_MOVED_PERMANENTLY: 301,
  HTTP_STATUS_FOUND: 302,
  HTTP_STATUS_SEE_OTHER: 303,
  HTTP_STATUS_NOT_MODIFIED: 304,
  HTTP_STATUS_USE_PROXY: 305,
  HTTP_STATUS_TEMPORARY_REDIRECT: 307,
  HTTP_STATUS_PERMANENT_REDIRECT: 308,
  HTTP_STATUS_BAD_REQUEST: 400,
  HTTP_STATUS_UNAUTHORIZED: 401,
  HTTP_STATUS_PAYMENT_REQUIRED: 402,
  HTTP_STATUS_FORBIDDEN: 403,
  HTTP_STATUS_NOT_FOUND: 404,
  HTTP_STATUS_METHOD_NOT_ALLOWED: 405,
  HTTP_STATUS_NOT_ACCEPTABLE: 406,
  HTTP_STATUS_PROXY_AUTHENTICATION_REQUIRED: 407,
  HTTP_STATUS_REQUEST_TIMEOUT: 408,
  HTTP_STATUS_CONFLICT: 409,
  HTTP_STATUS_GONE: 410,
  HTTP_STATUS_LENGTH_REQUIRED: 411,
  HTTP_STATUS_PRECONDITION_FAILED: 412,
  HTTP_STATUS_PAYLOAD_TOO_LARGE: 413,
  HTTP_STATUS_URI_TOO_LONG: 414,
  HTTP_STATUS_UNSUPPORTED_MEDIA_TYPE: 415,
  HTTP_STATUS_RANGE_NOT_SATISFIABLE: 416,
  HTTP_STATUS_EXPECTATION_FAILED: 417,
  HTTP_STATUS_TEAPOT: 418,
  HTTP_STATUS_MISDIRECTED_REQUEST: 421,
  HTTP_STATUS_UNPROCESSABLE_ENTITY: 422,
  HTTP_STATUS_LOCKED: 423,
  HTTP_STATUS_FAILED_DEPENDENCY: 424,
  HTTP_STATUS_TOO_EARLY: 425,
  HTTP_STATUS_UPGRADE_REQUIRED: 426,
  HTTP_STATUS_PRECONDITION_REQUIRED: 428,
  HTTP_STATUS_TOO_MANY_REQUESTS: 429,
  HTTP_STATUS_REQUEST_HEADER_FIELDS_TOO_LARGE: 431,
  HTTP_STATUS_UNAVAILABLE_FOR_LEGAL_REASONS: 451,
  HTTP_STATUS_INTERNAL_SERVER_ERROR: 500,
  HTTP_STATUS_NOT_IMPLEMENTED: 501,
  HTTP_STATUS_BAD_GATEWAY: 502,
  HTTP_STATUS_SERVICE_UNAVAILABLE: 503,
  HTTP_STATUS_GATEWAY_TIMEOUT: 504,
  HTTP_STATUS_HTTP_VERSION_NOT_SUPPORTED: 505,
  HTTP_STATUS_VARIANT_ALSO_NEGOTIATES: 506,
  HTTP_STATUS_INSUFFICIENT_STORAGE: 507,
  HTTP_STATUS_LOOP_DETECTED: 508,
  HTTP_STATUS_BANDWIDTH_LIMIT_EXCEEDED: 509,
  HTTP_STATUS_NOT_EXTENDED: 510,
  HTTP_STATUS_NETWORK_AUTHENTICATION_REQUIRED: 511
}, {
  NGHTTP2_SESSION_SERVER,
  NGHTTP2_SESSION_CLIENT,
  NGHTTP2_NO_ERROR,
  NGHTTP2_INTERNAL_ERROR,
  NGHTTP2_CANCEL,
  HTTP2_HEADER_STATUS,
  HTTP2_HEADER_METHOD,
  HTTP2_HEADER_AUTHORITY,
  HTTP2_HEADER_SCHEME,
  HTTP2_HEADER_PATH,
  HTTP2_HEADER_PROTOCOL,
  HTTP2_HEADER_CONTENT_LENGTH,
  HTTP2_HEADER_COOKIE,
  HTTP2_HEADER_DATE,
  HTTP2_HEADER_HOST,
  HTTP2_HEADER_SET_COOKIE,
  HTTP2_HEADER_ORIGIN,
  HTTP2_METHOD_CONNECT,
  HTTP2_METHOD_DELETE,
  HTTP2_METHOD_GET,
  HTTP2_METHOD_HEAD,
  HTTP_STATUS_CONTINUE,
  HTTP_STATUS_SWITCHING_PROTOCOLS,
  HTTP_STATUS_EARLY_HINTS,
  HTTP_STATUS_OK,
  HTTP_STATUS_NO_CONTENT,
  HTTP_STATUS_RESET_CONTENT,
  HTTP_STATUS_NOT_MODIFIED,
  HTTP_STATUS_METHOD_NOT_ALLOWED,
  HTTP_STATUS_EXPECTATION_FAILED
} = constants, { kSingleValueFields: kSingleValueHeaders, assertValidPseudoHeader } = require("internal/bun/quic/http2util");
function sessionName(type) {
  switch (type) {
    case NGHTTP2_SESSION_SERVER:
      return "server";
    case NGHTTP2_SESSION_CLIENT:
      return "client";
    default:
      return "<invalid>";
  }
}
function assertWithinRange(name, value, min = 0, max = 1 / 0) {
  if (value !== void 0 && (value < min || value > max || !Number.isFinite(value)))
    throwSettingRangeError(name, value);
}
var kNghttp2ErrorMessages = {
  0: "Success",
  [-501]: "Invalid argument",
  [-502]: "Out of buffer space",
  [-505]: "Protocol error",
  [-510]: "Stream was already closed or invalid",
  [-517]: "GOAWAY has already been sent",
  [-522]: "The length of the frame is invalid",
  [-523]: "Header compression/decompression error",
  [-524]: "Flow control error",
  [-901]: "Out of memory",
  [-903]: "Received bad client magic byte string",
  [-904]: "Flooding was detected in this HTTP/2 session, and it must be closed",
  [-905]: "Too many CONTINUATION frames following a HEADER frame"
};

class NghttpError extends Error {
  code;
  errno;
  constructor(integerCode, customErrorCode) {
    super(customErrorCode ? customErrorCode : kNghttp2ErrorMessages[integerCode] || "Unknown error code");
    this.code = customErrorCode || "ERR_HTTP2_ERROR", this.errno = integerCode;
  }
  toString() {
    return `${this.name} [${this.code}]: ${this.message}`;
  }
}
var NoPayloadMethods = /* @__PURE__ */ new Set([HTTP2_METHOD_DELETE, HTTP2_METHOD_GET, HTTP2_METHOD_HEAD]);

class Http2Session extends EventEmitter {
  [bunHTTP2SessionTeardownFrame] = kNoSessionTeardown;
  [bunHTTP2Socket];
  [bunHTTP2OriginSet] = void 0;
  [bunHTTP2AsyncContextFrame] = $getAsyncContext();
  [kDeferWriteCallback] = setImmediate;
  [kTransportClosed] = !1;
  get goawayCode() {
    return this[kGoawayCode] || NGHTTP2_NO_ERROR;
  }
  get goawayLastStreamID() {
    return this[kGoawayLastStreamID] || 0;
  }
  goaway(code = NGHTTP2_NO_ERROR, lastStreamID = 0, opaqueData) {
    if (this.destroyed)
      throw $ERR_HTTP2_INVALID_SESSION();
    sendGoaway(this, code, lastStreamID, opaqueData);
  }
  [EventEmitter.captureRejectionSymbol](err, event, ...args) {
    switch (event) {
      case "stream": {
        args[0].destroy(err);
        break;
      }
      default:
        this.destroy(err);
    }
  }
}
function sendGoaway(session, code, lastStreamID, opaqueData) {
  if (opaqueData !== void 0)
    validateBuffer(opaqueData, "opaqueData");
  validateInteger(code, "code", 0, kMaxUint32), validateNumber(lastStreamID, "lastStreamID"), session[bunHTTP2Native]?.goaway(code, lastStreamID, opaqueData ?? kNoOpaqueData);
}
function streamErrorFromCode(code) {
  return $ERR_HTTP2_STREAM_ERROR(nameForErrorCode[code] || code);
}
hideFromStack(streamErrorFromCode);
function submitSettings(self, parser, pending, settings, callback) {
  if (!parser)
    return;
  let socket = self[bunHTTP2Socket], frame = socket?.connecting || socket?.secureConnecting ? self[bunHTTP2AsyncContextFrame] : $getAsyncContext(), entry = [callback || void 0, Date.now(), frame];
  parser.settings(settings, pending, entry), parser.flush();
}
function deliverSettingsAck(self, settings, callback, start) {
  if (callback !== void 0)
    callback(null, settings, Date.now() - start);
  self.emit("localSettings", settings);
}
function onSettingsAck(self, settings, queued) {
  if (queued == null)
    return void self.emit("localSettings", settings);
  let current = $getAsyncContext(), frame = moduleGraphOfFrame(queued[2]) === moduleGraphOfFrame(current) ? queued[2] : current;
  runInFrame(frame, deliverSettingsAck, void 0, self, settings, queued[0], queued[1]);
}
var { AsyncResource } = require("async_hooks"), kEmptyPingPayload = Buffer.alloc(8), kNoOpaqueData = Buffer.alloc(0);
function makeHttp2Ping(callback) {
  let resource = new AsyncResource("HTTP2PING");
  return function done(err, duration, payload) {
    if (err)
      resource.runInAsyncScope(callback, null, err);
    else
      resource.runInAsyncScope(callback, null, null, duration, payload);
    resource.emitDestroy();
  };
}
function cancelPendingPings(callbacks) {
  if (!callbacks)
    return;
  let err = $ERR_HTTP2_PING_CANCEL();
  for (let i = 0;i < callbacks.length; i++)
    process.nextTick(callbacks[i][0], err);
}
function createPendingStreamCancelError(cause) {
  let message = "The pending stream has been canceled", cancelError = Error(message);
  if (cause != null && typeof cause === "object") {
    if (cancelError.cause = cause, typeof cause.message === "string")
      cancelError.message = `${message} (caused by: ${cause.message})`;
  }
  return cancelError.code = "ERR_HTTP2_STREAM_CANCEL", cancelError;
}
function nativeSessionSettings(options) {
  let settings = options?.settings;
  if (settings !== void 0 && (typeof settings !== "object" || settings === null || $isArray(settings)))
    throw $ERR_INVALID_ARG_TYPE("settings", "object", settings);
  let merged = { ...options, ...settings };
  return validateSettingValues(merged), merged;
}
function serverNativeSettings(options) {
  let merged = nativeSessionSettings(options);
  if (merged.enablePush !== void 0)
    merged.enablePush = !1;
  return merged;
}
function sessionErrorFromCode(code) {
  return $ERR_HTTP2_SESSION_ERROR(code);
}
hideFromStack(sessionErrorFromCode);
function assertSession(session) {
  if (!session)
    throw $ERR_HTTP2_INVALID_SESSION();
}
hideFromStack(assertSession);
function validateWindowSize(windowSize) {
  if (typeof windowSize !== "number")
    throw $ERR_INVALID_ARG_TYPE("windowSize", "number", windowSize);
  if (!Number.isInteger(windowSize))
    throw $ERR_OUT_OF_RANGE("windowSize", "an integer", windowSize);
  if (windowSize < 0 || windowSize > kMaxWindowSize)
    throw $ERR_OUT_OF_RANGE("windowSize", `>= 0 && <= ${kMaxWindowSize}`, windowSize);
}
hideFromStack(validateWindowSize);
function pushToStream(stream, data) {
  if (data && (stream[bunHTTP2StreamStatus] & 4 /* Closed */ || stream._readableState.ended))
    return;
  let perf = stream[kPerfState];
  if (perf !== void 0 && data !== null) {
    if (perf.firstByte === 0)
      perf.firstByte = performance.now() - perf.start;
    perf.bytesRead += data.length;
  }
  if (stream[kTimeout])
    stream[kTimeout].refresh();
  let sessionTimer = stream[bunHTTP2Session]?.[kTimeout];
  if (sessionTimer)
    sessionTimer.refresh();
  if (!stream.push(data) && data !== null)
    streamOnPause.call(stream);
}
function endInboundHalf(stream) {
  if (!stream.rstCode)
    stream.rstCode = 0;
  pushToStream(stream, null);
}
function endReadableAtHalfClose(stream) {
  if (!stream.readable || stream.closed)
    return;
  if (stream._readableState.ended) {
    if (stream.readableFlowing === null && stream.readableLength === 0 && stream.listenerCount("end") > 0)
      stream.resume();
    return;
  }
  endInboundHalf(stream), stream.read(0);
}
function endReadableAtClose(stream) {
  if (endInboundHalf(stream), stream instanceof ServerHttp2Stream && !stream.readableDidRead && stream.readableFlowing === null)
    stream.resume();
  else if (stream.writableFinished)
    stream.read(0);
  else
    stream.once("finish", readNothing);
}
var kWriteFlushedWithoutCallback = 16;
function deferWriteCallbackForSocket(nativeSocket) {
  return nativeSocket ? process.nextTick : setImmediate;
}
function isFinalWrite(stream, pendingLength) {
  return (stream._writableState.ending || stream[kEndingWithChunk] === !0) && stream.writableLength === pendingLength && !stream[bunHTTP2WaitForTrailers] && (stream[bunHTTP2StreamStatus] & 128 /* RstPending */) === 0;
}
function markWritableDone(stream) {
  let _final = stream[bunHTTP2StreamFinal];
  if (typeof _final === "function")
    stream[bunHTTP2StreamFinal] = null, _final();
  if (stream[bunHTTP2StreamStatus] |= 16 /* WritableClosed */, stream instanceof ServerHttp2Stream)
    maybeCloseUnreadServerStream(stream);
}
var kCloseChannelPublished = Symbol("closeChannelPublished");
function publishStreamCloseChannel(stream) {
  if (stream[kCloseChannelPublished])
    return;
  if (stream[kCloseChannelPublished] = !0, stream instanceof ClientHttp2Stream) {
    if (onClientStreamCloseChannel.hasSubscribers)
      onClientStreamCloseChannel.publish({ stream });
  } else if (onServerStreamCloseChannel.hasSubscribers && (stream[bunHTTP2StreamStatus] & 64 /* Delivered */) !== 0)
    onServerStreamCloseChannel.publish({ stream });
}
function publishClientStreamCreated(stream, headers) {
  if (onClientStreamCreatedChannel.hasSubscribers)
    onClientStreamCreatedChannel.publish({ stream, headers });
}
function publishClientStreamStart(stream, headers) {
  if (onClientStreamStartChannel.hasSubscribers && !stream.destroyed)
    onClientStreamStartChannel.publish({ stream, headers });
}
function startQueuedRequest(stream, headers) {
  process.nextTick(emitEventNT, stream, "ready"), publishClientStreamStart(stream, headers);
}
function deliverPushedStreamNT(callback, stream, headers) {
  if (onServerStreamStartChannel.hasSubscribers)
    onServerStreamStartChannel.publish({ stream, headers });
  callback(null, stream, headers);
}
var kEndingWithChunk = Symbol("http2EndingWithChunk"), kPerfStats = Symbol("http2PerfStats"), kPerfState = Symbol("http2PerfState");
function initHttp2SessionPerf(session, type) {
  if (!hasObserver("http2"))
    return;
  session[kPerfStats] = {
    type,
    start: performance.now(),
    streamCount: 0,
    streamDurationSum: 0,
    closedStreams: 0,
    live: 0,
    maxConcurrentStreams: 0,
    pingRTT: 0,
    emitted: !1
  };
}
function trackHttp2StreamStart(stream, session) {
  let stats = session?.[kPerfStats];
  if (stats === void 0)
    return;
  if (stats.streamCount++, stats.live++, stats.live > stats.maxConcurrentStreams)
    stats.maxConcurrentStreams = stats.live;
  stream[kPerfState] = {
    start: performance.now(),
    bytesRead: 0,
    bytesWritten: 0,
    firstHeader: 0,
    firstByte: 0,
    firstByteSent: 0
  };
}
function emitHttp2StreamPerf(stream) {
  let state = stream[kPerfState];
  if (state === void 0)
    return;
  stream[kPerfState] = void 0;
  let now = performance.now(), stats = stream[bunHTTP2Session]?.[kPerfStats];
  if (stats !== void 0)
    stats.live--, stats.closedStreams++, stats.streamDurationSum += now - state.start;
  enqueueNodeEntry(new PerformanceNodeEntry("Http2Stream", "http2", state.start, now - state.start, {
    id: typeof stream.id === "number" ? stream.id : 0,
    timeToFirstByte: state.firstByte,
    timeToFirstByteSent: state.firstByteSent,
    timeToFirstHeader: state.firstHeader,
    bytesWritten: state.bytesWritten,
    bytesRead: state.bytesRead
  }));
}
function captureHttp2PerfFrameSnapshot(session, parser) {
  let stats = session[kPerfStats];
  if (stats !== void 0 && stats.frameSnapshot === void 0 && parser)
    stats.frameSnapshot = parser.getFrameCounters();
}
function emitHttp2SessionPerf(session, parser, socket) {
  let stats = session[kPerfStats];
  if (stats === void 0 || stats.emitted)
    return;
  stats.emitted = !0;
  let now = performance.now(), counters = stats.frameSnapshot ?? parser?.getFrameCounters() ?? { framesReceived: 0, framesSent: 0 };
  enqueueNodeEntry(new PerformanceNodeEntry("Http2Session", "http2", stats.start, now - stats.start, {
    bytesWritten: socket?.bytesWritten ?? 0,
    bytesRead: socket?.bytesRead ?? 0,
    framesReceived: counters.framesReceived,
    framesSent: counters.framesSent,
    maxConcurrentStreams: stats.maxConcurrentStreams,
    pingRTT: stats.pingRTT,
    streamAverageDuration: stats.closedStreams > 0 ? stats.streamDurationSum / stats.closedStreams : 0,
    streamCount: stats.streamCount,
    type: stats.type
  }));
}
function emitAbortedOnce(stream) {
  if (stream[kAborted])
    return;
  stream[kAborted] = !0, stream.emit("aborted");
}
function closeStreamOnce(stream, endWritable = !1) {
  let status = stream[bunHTTP2StreamStatus];
  if ((status & 4 /* Closed */) !== 0)
    return !1;
  if (stream[bunHTTP2StreamStatus] = status | 4 /* Closed */, stream[kPush])
    stream[bunHTTP2Session][kOpenPushes]--;
  if (stream[kTimeout])
    clearTimeout(stream[kTimeout]);
  if (stream[kTimeout] = null, stream.removeAllListeners("timeout"), endWritable && !stream._writableState.ending)
    emitAbortedOnce(stream), endWritableForUser(stream);
  return publishStreamCloseChannel(stream), !0;
}
function markStreamClosed(stream) {
  if (closeStreamOnce(stream))
    markWritableDone(stream);
}
function abortIfWritableOpen(stream) {
  if (stream._writableState.ending)
    return !1;
  if ((stream[bunHTTP2StreamStatus] & 4 /* Closed */) === 0)
    emitAbortedOnce(stream);
  return !0;
}
function endWritableForUser(stream) {
  if (stream.destroyed)
    return;
  stream[bunHTTP2StreamStatus] |= 512 /* EndedForUser */, stream.end();
}
function keepsOwnRstCode(stream) {
  return (stream[bunHTTP2StreamStatus] & 4 /* Closed */) !== 0 && !!stream.rstCode;
}
function abortOnPeerCancel(stream) {
  if (stream[bunHTTP2StreamStatus] |= 16 /* WritableClosed */, !keepsOwnRstCode(stream) || stream.listenerCount("error") === 0)
    stream.rstCode = NGHTTP2_CANCEL;
  if (abortIfWritableOpen(stream))
    endWritableForUser(stream);
}
function rstNextTick(session, id, rstCode) {
  session[bunHTTP2Native]?.rstStream(id, rstCode);
}
function streamOnPause() {
  let session = this[bunHTTP2Session], id = this.id;
  if (session && id)
    session[bunHTTP2Native]?.setStreamReading(id, !1);
}
function streamOnResume() {
  let session = this[bunHTTP2Session], id = this.id;
  if (session && id)
    session[bunHTTP2Native]?.setStreamReading(id, !0);
}
function sendRstOnReady(session, code) {
  let id = this.id;
  if (typeof id !== "number")
    return;
  setImmediate(rstNextTick, session, id, code);
}
function uncorkNT(stream) {
  stream.uncork();
}
function runPendingWrite() {
  let write = this[kPendingWrite];
  this[kPendingWrite] = void 0, write?.();
}
function readNothing() {
  this.read(0);
}
function ignoreError() {}
function abortRequestStream(signal) {
  this.destroy($makeAbortError(void 0, { cause: signal.reason }));
}
function setupRequestEndAndSignal(req, options, signal) {
  if (options?.endStream)
    req.end();
  if (signal?.aborted)
    abortRequestStream.call(req, signal);
  else if (signal) {
    addAbortListener ??= require("internal/bun/abort_listener").addAbortListener;
    let disposable = addAbortListener(signal, abortRequestStream.bind(req, signal));
    req.once("close", disposable[Symbol.dispose]), req[bunHTTP2StreamStatus] |= 4096 /* HasSignal */;
  }
}
function destroyStreamForSessionDestroy(error, rstCode, stream, closedOnWire) {
  if (stream.destroyed)
    return;
  if (rstCode && !stream.rstCode)
    stream.rstCode = rstCode;
  if (error === void 0 && closedOnWire && stream.readable && stream.readableFlowing !== null) {
    stream.push(null), stream.once("end", destroySelfOnEnd);
    return;
  }
  stream.destroy(error !== void 0 && stream.listenerCount("error") > 0 ? error : void 0);
}
function cancelStreamForSessionDestroy(session, rstCode, stream) {
  if (stream.destroyed || stream.closed)
    return;
  emitStreamErrorNT(session, stream, rstCode, !1);
}

class Http2Stream extends Duplex {
  #id;
  [bunHTTP2Session] = null;
  [bunHTTP2StreamFinal] = null;
  [bunHTTP2StreamStatus] = 0;
  [bunHTTP2AsyncContextFrame] = $getAsyncContext();
  rstCode = 0;
  timeout = void 0;
  [kTimeout] = null;
  [bunHTTP2Headers];
  [kRequestHeaders];
  [kInfoHeaders];
  #sentTrailers;
  [kSendingHeaders] = !1;
  [kAborted] = !1;
  [kHeadRequest] = !1;
  [kPendingWrite] = void 0;
  constructor(streamId, session, headers, writable = !0) {
    super({
      decodeStrings: !1,
      autoDestroy: !1,
      writable
    });
    this.#id = streamId, this[bunHTTP2Session] = session, this[bunHTTP2Headers] = headers, trackHttp2StreamStart(this, session), this.on("pause", streamOnPause), this.on("resume", streamOnResume);
  }
  get scheme() {
    let headers = this[kRequestHeaders] || this[bunHTTP2Headers];
    if (headers)
      return headers[":scheme"] || "https";
    return "https";
  }
  get id() {
    return this.#id;
  }
  get pending() {
    return !this.#id;
  }
  [kSetStreamId](id) {
    this.#id = id;
  }
  [kInspect](depth, opts) {
    if (typeof depth === "number" && depth < 0)
      return this;
    let obj = {
      id: this.#id || "<pending>",
      closed: this.closed,
      destroyed: this.destroyed,
      state: this.state,
      readableState: this._readableState,
      writableState: this._writableState
    };
    return util ??= require("util"), `Http2Stream ${util.inspect(obj, opts)}`;
  }
  get bufferSize() {
    return this.writableLength;
  }
  get sentHeaders() {
    return this[bunHTTP2Headers];
  }
  get sentInfoHeaders() {
    return this[kInfoHeaders] || [];
  }
  get sentTrailers() {
    return this.#sentTrailers;
  }
  get headRequest() {
    return !!this[kHeadRequest];
  }
  sendTrailers(headers) {
    let session = this[bunHTTP2Session];
    if (this.destroyed || this.closed)
      throw $ERR_HTTP2_INVALID_STREAM();
    if (this.#sentTrailers)
      throw $ERR_HTTP2_TRAILERS_ALREADY_SENT();
    if (assertSession(session), (this[bunHTTP2StreamStatus] & 2 /* WantTrailer */) === 0)
      throw $ERR_HTTP2_TRAILERS_NOT_READY();
    if (this[kTimeout])
      this[kTimeout].refresh();
    if (headers == null)
      headers = {};
    else if (!$isObject(headers) || $isArray(headers))
      throw $ERR_INVALID_ARG_TYPE("headers", "object", headers);
    else
      headers = { ...headers };
    let sensitives = headers[sensitiveHeaders];
    if (sensitives !== void 0 && !$isArray(sensitives))
      throw $ERR_INVALID_ARG_VALUE("headers[http2.neverIndex]", sensitives);
    let sensitiveNames = buildSensitiveNames(headers, sensitives);
    if (assertNoConnectionHeaders(headers), sensitives !== void 0)
      headers[sensitiveHeaders] = sensitives;
    this.#sentTrailers = headers, this[kSendingHeaders] = !0;
    try {
      session[bunHTTP2Native]?.sendTrailers(this.#id, headers, sensitiveNames);
    } catch (error) {
      throw this.#sentTrailers = void 0, error;
    } finally {
      this[kSendingHeaders] = !1;
    }
  }
  setTimeout(msecs, callback) {
    return setIdleTimeout.call(this, msecs, callback, this[bunHTTP2Session], streamTimerExpired);
  }
  get closed() {
    return (this[bunHTTP2StreamStatus] & 4 /* Closed */) !== 0;
  }
  get destroyed() {
    return this[bunHTTP2Session] === null || this._readableState !== void 0 && this._writableState !== void 0 && this._readableState.destroyed === !0 && this._writableState.destroyed === !0;
  }
  set destroyed(value) {
    if (this._readableState !== void 0 && this._writableState !== void 0)
      this._readableState.destroyed = value, this._writableState.destroyed = value;
  }
  get state() {
    let session = this[bunHTTP2Session];
    if (session && !this.destroyed && typeof this.#id === "number") {
      let native = session[bunHTTP2Native];
      if (!native)
        return {};
      return ((this[bunHTTP2StreamStatus] & 1024 /* AwaitsReader */) !== 0 ? void 0 : native.getStreamState(this.#id)) ?? {
        state: constants.NGHTTP2_STREAM_STATE_IDLE,
        weight: 0,
        sumDependencyWeight: 0,
        localClose: 0,
        remoteClose: 0,
        localWindowSize: 0
      };
    }
    return {};
  }
  priority(_options) {
    if (!priorityDeprecationWarned)
      priorityDeprecationWarned = !0, process.emitWarning("http2Stream.priority is longer supported after priority signalling was deprecated in RFC 9113", "DeprecationWarning", "DEP0194");
    if (this.destroyed || this.session === void 0)
      throw $ERR_HTTP2_INVALID_STREAM();
    return !0;
  }
  get endAfterHeaders() {
    return (this[bunHTTP2StreamStatus] & 256 /* EndAfterHeaders */) !== 0;
  }
  get aborted() {
    return this[kAborted] || !1;
  }
  get session() {
    let session = this[bunHTTP2Session];
    if (session == null || session[bunHTTP2Socket] === null)
      return;
    return session;
  }
  get pushAllowed() {
    let session = this[bunHTTP2Session];
    return session != null && session.type === 0 && !session.closed && !!session.remoteSettings?.enablePush && !this.destroyed && !this.closed;
  }
  close(code, callback) {
    if ((this[bunHTTP2StreamStatus] & 4 /* Closed */) === 0) {
      let session = this[bunHTTP2Session];
      if (assertSession(session), code === void 0)
        code = 0;
      if (validateInteger(code, "code"), code < 0 || code > kMaxInt)
        throw $ERR_OUT_OF_RANGE("code", `>= 0 && <= ${kMaxInt}`, code);
      if (typeof callback < "u")
        validateFunction(callback, "callback"), this.once("close", callback);
      this.rstCode = code;
      let endWritable = abortIfWritableOpen(this);
      if (this.pending || code === NGHTTP2_NO_ERROR || code === NGHTTP2_CANCEL)
        this.push(null);
      if (endWritable) {
        if (!this.pending)
          this[bunHTTP2StreamStatus] |= 128 /* RstPending */;
        this.end();
      }
      if (this.rstCode = code, markStreamClosed(this), this.pending) {
        if ((endWritable || code !== NGHTTP2_NO_ERROR || this.writableLength === 0) && session[kCancelQueuedRequest](this))
          return;
        this.once("ready", sendRstOnReady.bind(this, session, code));
      } else if (this.writableFinished || code)
        this[bunHTTP2StreamStatus] |= 128 /* RstPending */, setImmediate(rstNextTick, session, this.#id, code);
      else
        this.once("finish", rstNextTick.bind(null, session, this.#id, code));
      if (this.writableFinished)
        scheduleDestroyIfNotDestroyed(this);
      else
        this.once("finish", scheduleDestroyIfNotDestroyed.bind(null, this));
    }
  }
  _destroy(err, callback) {
    if (this[bunHTTP2AsyncContextFrame] = void 0, this[kQueuedRequest] !== void 0)
      this[bunHTTP2Session]?.[kRemoveQueuedRequest](this);
    if (this.push(null), abortIfWritableOpen(this))
      this.end();
    let session = this[bunHTTP2Session];
    assertSession(session);
    let id = this.#id, native = session[bunHTTP2Native], closedOnWire = typeof id === "number" && (!native || native.releaseStream(id)), rstCode = this.rstCode;
    if (!rstCode)
      if (err != null && !closedOnWire)
        if (err.code === "ABORT_ERR")
          rstCode = NGHTTP2_CANCEL;
        else
          rstCode = NGHTTP2_INTERNAL_ERROR;
      else
        rstCode = this.rstCode = 0;
    if (this.rstCode = rstCode, emitHttp2StreamPerf(this), markStreamClosed(this), err == null && rstCode !== NGHTTP2_NO_ERROR && rstCode !== NGHTTP2_CANCEL)
      err = session?.[kSessionDestroyError] ?? $ERR_HTTP2_STREAM_ERROR(nameForErrorCode[rstCode] || rstCode);
    if (err != null && this instanceof ServerHttp2Stream && (this[bunHTTP2StreamStatus] & 64 /* Delivered */) === 0)
      err = null;
    if (err != null && this[kPush] && this.listenerCount("error") === 0)
      this.on("error", ignoreError);
    if (session[kAwaitedUnreadStreams]?.delete(this), this[bunHTTP2Session] = null, this[kPendingWrite] !== void 0)
      process.nextTick(FunctionPrototypeBind.call(runPendingWrite, this));
    if (typeof id === "number" && !closedOnWire)
      setImmediate(rstNextTick, session, id, rstCode);
    if (err != null) {
      if (this instanceof ClientHttp2Stream) {
        if (onClientStreamErrorChannel.hasSubscribers)
          onClientStreamErrorChannel.publish({ stream: this, error: err });
      } else if (onServerStreamErrorChannel.hasSubscribers)
        onServerStreamErrorChannel.publish({ stream: this, error: err });
    }
    callback(err);
  }
  _final(callback) {
    if (this.pending) {
      this.once("ready", this._final.bind(this, callback));
      return;
    }
    let status = this[bunHTTP2StreamStatus];
    if (onClientStreamBodySentChannel.hasSubscribers && this instanceof ClientHttp2Stream)
      onClientStreamBodySentChannel.publish({ stream: this });
    if ((status & 32 /* EndStreamSent */) !== 0) {
      if ((status & 20) !== 0)
        callback();
      else
        this[bunHTTP2StreamFinal] = callback;
      return;
    }
    if ((status & 128 /* RstPending */) !== 0 && ((status & 4 /* Closed */) !== 0 || this[bunHTTP2WaitForTrailers])) {
      this[bunHTTP2WaitForTrailers] = !1, this[bunHTTP2StreamStatus] |= 16 /* WritableClosed */, callback();
      return;
    }
    let session = this[bunHTTP2Session];
    if (session) {
      let native = session[bunHTTP2Native];
      if (native) {
        if (this instanceof ServerHttp2Stream && !this.headersSent && !native.isStreamClosed(this.#id)) {
          this[bunHTTP2StreamStatus] |= 2064, callback();
          return;
        }
        if (this[bunHTTP2WaitForTrailers]) {
          if (this[bunHTTP2WaitForTrailers] = !1, (this[bunHTTP2StreamStatus] & 2 /* WantTrailer */) === 0) {
            if (this[bunHTTP2StreamStatus] |= 2 /* WantTrailer */, this[bunHTTP2StreamFinal] = callback, (this[bunHTTP2StreamStatus] & 4 /* Closed */) !== 0 || session[kTransportClosed] || this.listenerCount("wantTrailers") === 0)
              native.noTrailers(this.#id), this.#sentTrailers = {};
            else
              this.emit("wantTrailers");
            if (native.flush(), this[bunHTTP2StreamFinal] !== callback)
              return;
            this[bunHTTP2StreamFinal] = null;
          }
          callback();
          return;
        }
        let settled = native.writeStream(this.#id, "", "ascii", !0, callback);
        if (native.flush(), settled === 5)
          markWritableDone(this);
        return;
      }
    }
    if ((status & 16 /* WritableClosed */) !== 0 || (status & 4 /* Closed */) !== 0)
      callback();
    else
      this[bunHTTP2StreamFinal] = callback;
  }
  _read(_size) {
    if (this.destroyed) {
      this.push(null);
      return;
    }
    if (!this.pending)
      streamOnResume.call(this);
    else
      this.once("ready", streamOnResume);
  }
  write(chunk, encoding, callback) {
    if ((this[bunHTTP2StreamStatus] & 512 /* EndedForUser */) !== 0 && this.listenerCount("error") === 0) {
      if (typeof encoding === "function")
        callback = encoding;
      if (typeof callback === "function")
        process.nextTick(callback, $ERR_STREAM_WRITE_AFTER_END());
      return !1;
    }
    return super.write(chunk, encoding, callback);
  }
  end(chunk, encoding, callback) {
    let status = this[bunHTTP2StreamStatus];
    if (typeof callback > "u") {
      if (typeof chunk === "function")
        callback = chunk, chunk = void 0;
      else if (typeof encoding === "function")
        callback = encoding, encoding = void 0;
    }
    if ((status & 1 /* EndedCalled */) !== 0)
      return super.end(void 0, void 0, callback);
    this[bunHTTP2StreamStatus] = status | 1 /* EndedCalled */;
    let hasChunk = chunk !== void 0 && chunk !== null && chunk.length > 0;
    if (hasChunk)
      this[kEndingWithChunk] = !0;
    try {
      return super.end(chunk, encoding, callback);
    } catch (err) {
      if (!this._writableState.ending)
        this[bunHTTP2StreamStatus] &= -2;
      throw err;
    } finally {
      if (hasChunk)
        this[kEndingWithChunk] = !1;
    }
  }
  _writev(data, callback) {
    if (this.pending) {
      if (this.destroyed)
        return callback($ERR_STREAM_DESTROYED("write"));
      this[kPendingWrite] = this._writev.bind(this, data, callback), this.once("ready", runPendingWrite);
      return;
    }
    let writevPerf = this[kPerfState];
    if (writevPerf !== void 0) {
      if (writevPerf.firstByteSent === 0)
        writevPerf.firstByteSent = performance.now() - writevPerf.start;
      for (let i = 0;i < data.length; i++) {
        let { chunk, encoding } = data[i];
        writevPerf.bytesWritten += typeof chunk === "string" ? Buffer.byteLength(chunk, encoding) : chunk.length;
      }
    }
    let session = this[bunHTTP2Session];
    if (session) {
      let native = session[bunHTTP2Native];
      if (native) {
        if (session[kTransportClosed]) {
          session[kDeferWriteCallback](callback);
          return;
        }
        let batchLength = 0;
        for (let i = 0;i < data.length; i++)
          batchLength += data[i].chunk.length;
        let allBuffers = data.allBuffers, chunks;
        if (allBuffers) {
          chunks = data;
          for (let i = 0;i < data.length; i++)
            data[i] = data[i].chunk;
        } else {
          chunks = Array(data.length);
          for (let i = 0;i < data.length; i++) {
            let { chunk, encoding } = data[i];
            if (typeof chunk === "string")
              chunks[i] = Buffer.from(chunk, encoding);
            else
              chunks[i] = chunk;
          }
        }
        let chunk = Buffer.concat(chunks || []);
        if (session[kTimeout])
          session[kTimeout].refresh();
        if (this[kTimeout])
          this[kTimeout].refresh();
        let endStream = isFinalWrite(this, batchLength), status = native.writeStream(this.#id, chunk, void 0, endStream, callback, !0);
        if (status === !1)
          return;
        if (status & kWriteFlushedWithoutCallback)
          session[kDeferWriteCallback](callback);
        if (endStream) {
          if (this[bunHTTP2StreamStatus] |= 32 /* EndStreamSent */, (status & ~kWriteFlushedWithoutCallback) === 5)
            markWritableDone(this);
        }
        if (onClientStreamBodyChunkSentChannel.hasSubscribers && this instanceof ClientHttp2Stream)
          onClientStreamBodyChunkSentChannel.publish({ stream: this, writev: !0, data, encoding: "" });
        return;
      }
    }
    if (typeof callback == "function")
      callback();
  }
  _write(chunk, encoding, callback) {
    if (this.pending) {
      if (this.destroyed)
        return callback($ERR_STREAM_DESTROYED("write"));
      this[kPendingWrite] = this._write.bind(this, chunk, encoding, callback), this.once("ready", runPendingWrite);
      return;
    }
    let writePerf = this[kPerfState];
    if (writePerf !== void 0) {
      if (writePerf.firstByteSent === 0)
        writePerf.firstByteSent = performance.now() - writePerf.start;
      writePerf.bytesWritten += typeof chunk === "string" ? Buffer.byteLength(chunk, encoding) : chunk.length;
    }
    let session = this[bunHTTP2Session];
    if (session) {
      let native = session[bunHTTP2Native];
      if (native) {
        if (session[kTransportClosed]) {
          session[kDeferWriteCallback](callback);
          return;
        }
        let wireChunk = chunk, wireEncoding = encoding;
        if (typeof chunk === "string" && (encoding === "utf-16le" || encoding === "utf16le" || encoding === "ucs-2"))
          wireChunk = Buffer.from(chunk, encoding), wireEncoding = void 0;
        if (session[kTimeout])
          session[kTimeout].refresh();
        if (this[kTimeout])
          this[kTimeout].refresh();
        let endStream = isFinalWrite(this, chunk.length), status = native.writeStream(this.#id, wireChunk, wireEncoding, endStream, callback, !0);
        if (status === !1)
          return;
        if (status & kWriteFlushedWithoutCallback)
          session[kDeferWriteCallback](callback);
        if (endStream) {
          if (this[bunHTTP2StreamStatus] |= 32 /* EndStreamSent */, (status & ~kWriteFlushedWithoutCallback) === 5)
            markWritableDone(this);
        }
        if (onClientStreamBodyChunkSentChannel.hasSubscribers && this instanceof ClientHttp2Stream)
          onClientStreamBodyChunkSentChannel.publish({ stream: this, writev: !1, data: chunk, encoding });
        return;
      }
    }
    if (typeof callback == "function")
      callback();
  }
  [EventEmitter.captureRejectionSymbol](err, event, ...args) {
    switch (event) {
      case "stream": {
        args[0].destroy(err);
        break;
      }
      default:
        this.destroy(err);
    }
  }
}

class ClientHttp2Stream extends Http2Stream {
  headersSent = !0;
  [kQueuedRequest] = void 0;
}
function withStreamFrame(handler) {
  return function(self, stream, a, b, c) {
    if (typeof stream !== "object" || stream === null)
      return handler(self, stream, a, b, c);
    let teardownFrame = self != null ? self[bunHTTP2SessionTeardownFrame] : kNoSessionTeardown, frame = teardownFrame !== kNoSessionTeardown ? teardownFrame : stream[bunHTTP2AsyncContextFrame];
    return runInFrame(frame, handler, void 0, self, stream, a, b, c);
  };
}
function tryClose(fd) {
  try {
    fs.close(fd);
  } catch {}
}
function doSendFileFD(options, fd, headers, err, stat) {
  let onError = options.onError, ownsFd = this[kOwnsFd] === !0, respondOptions = {
    waitForTrailers: options.waitForTrailers,
    sendDate: options.sendDate,
    paddingStrategy: options.paddingStrategy
  };
  if (err) {
    if (ownsFd && err.code !== "EBADF")
      tryClose(fd);
    if (onError)
      onError(err);
    else {
      if (!this.destroyed && !this.closed)
        this.respond(headers, respondOptions);
      this.destroy(streamErrorFromCode(NGHTTP2_INTERNAL_ERROR));
    }
    return;
  }
  if (!stat.isFile()) {
    let isDirectory = stat.isDirectory();
    if (options.offset !== void 0 || options.offset > 0 || options.length !== void 0 || options.length >= 0 || isDirectory) {
      let err = isDirectory ? $ERR_HTTP2_SEND_FILE() : $ERR_HTTP2_SEND_FILE_NOSEEK();
      if (ownsFd)
        tryClose(fd);
      if (onError)
        onError(err);
      else {
        if (!ownsFd && !this.destroyed && !this.closed)
          this.respond(headers, respondOptions);
        this.destroy(err);
      }
      return;
    }
    options.offset = 0, options.length = -1;
  }
  if (this.destroyed || this.closed) {
    if (ownsFd)
      tryClose(fd);
    this.destroy($ERR_HTTP2_INVALID_STREAM());
    return;
  }
  let statOptions = {
    offset: options.offset !== void 0 ? options.offset : 0,
    length: options.length !== void 0 ? options.length : -1
  };
  if (statOptions.offset <= 0)
    statOptions.offset = 0;
  if (statOptions.length < 0)
    if (stat.isFile())
      statOptions.length = stat.size;
    else
      statOptions.length = void 0;
  if (typeof options.statCheck === "function" && options.statCheck.call(this, stat, headers, options) === !1 || this.headersSent) {
    if (this[kOwnsFd] === !0)
      tryClose(fd);
    return;
  }
  if (stat.isFile()) {
    statOptions.length = statOptions.length < 0 ? stat.size - +statOptions.offset : Math.min(stat.size - +statOptions.offset, statOptions.length);
    let rangeError;
    if (!Number.isInteger(statOptions.offset) || statOptions.offset > stat.size)
      rangeError = $ERR_OUT_OF_RANGE("options.offset", `>= 0 && <= ${stat.size}`, statOptions.offset);
    else if (!Number.isInteger(statOptions.length))
      rangeError = $ERR_OUT_OF_RANGE("options.length", "an integer", statOptions.length);
    if (rangeError) {
      if (ownsFd)
        tryClose(fd);
      this.destroy(rangeError);
      return;
    }
    for (let i in headers)
      if (i?.toLowerCase() === HTTP2_HEADER_CONTENT_LENGTH)
        delete headers[i];
    headers[HTTP2_HEADER_CONTENT_LENGTH] = statOptions.length;
  }
  try {
    this.respond(headers, respondOptions);
  } catch (err) {
    if (this[kOwnsFd] === !0)
      tryClose(fd);
    if (typeof onError === "function")
      onError(err);
    else
      this.destroy(err);
    return;
  }
  let finishNativeStream = closeWritableForFileResponse(this);
  if (statOptions.length === 0) {
    if (ownsFd)
      tryClose(fd);
    finishNativeStream(() => {});
    return;
  }
  let stream = this, fileStream = fs.createReadStream(null, {
    fd,
    autoClose: this[kOwnsFd] === !0,
    start: stat.isFile() ? statOptions.offset : void 0,
    end: typeof statOptions.length === "number" ? statOptions.length + (statOptions.offset || 0) - 1 : void 0,
    emitClose: !1
  }), sink = new Stream.Writable({
    write(chunk, _encoding, cb) {
      let native = stream[bunHTTP2Session]?.[bunHTTP2Native];
      if (!native || stream.destroyed || stream.closed) {
        cb();
        return;
      }
      if (stream[kTimeout])
        stream[kTimeout].refresh();
      if (native.writeStream(stream.id, chunk, void 0, !1, cb, !0) & kWriteFlushedWithoutCallback)
        process.nextTick(cb);
    },
    final(cb) {
      if (stream.destroyed || stream.closed) {
        cb();
        return;
      }
      finishNativeStream(cb);
    }
  });
  fileStream.on("error", onFileStreamError.bind(this)), this.once("close", () => {
    if (fileStream.unpipe(sink), ownsFd)
      fileStream.destroy();
    else
      fileStream.pause();
  }), fileStream.pipe(sink);
}
function onFileStreamError() {
  if (!this.destroyed && !this.closed)
    this.close(NGHTTP2_INTERNAL_ERROR);
}
var kFileResponseFinal = Symbol("fileResponseFinal");
function closeWritableForFileResponse(stream) {
  let final = stream[kFileResponseFinal];
  if (final === void 0)
    final = stream._final.bind(stream), stream[kFileResponseFinal] = final, stream._final = null, stream.end();
  return final;
}
function afterOpen(options, headers, err, fd) {
  let onError = options.onError;
  if (err) {
    if (tryClose(fd), onError)
      onError(err);
    else
      this.destroy(err);
    return;
  }
  if (this.destroyed || this.closed) {
    tryClose(fd);
    return;
  }
  fs.fstat(fd, doSendFileFD.bind(this, options, fd, headers));
}
function maybeCloseUnreadServerStream(stream) {
  if (stream._readableState.ended || stream.destroyed || stream.closed)
    return;
  if (!stream.writableFinished || !stream.headersSent)
    return;
  if ((stream[bunHTTP2StreamStatus] & 16 /* WritableClosed */) === 0)
    return;
  if (stream[kFileResponseFinal] !== void 0)
    return;
  if (!stream.readableDidRead && stream.readableFlowing === null)
    setImmediate(closeUnreadServerStream, stream);
}
function serverStreamOnFinish() {
  maybeCloseUnreadServerStream(this);
}
function closeUnreadServerStream(stream) {
  if (stream.destroyed || stream.closed)
    return;
  if (!stream.readableDidRead && stream.readableFlowing === null)
    stream.close();
}

class ServerHttp2Stream extends Http2Stream {
  headersSent = !1;
  constructor(streamId, session, headers) {
    super(streamId, session, headers);
  }
  _final(callback) {
    if (!this._readableState.ended)
      this.once("finish", serverStreamOnFinish);
    super._final(callback);
  }
  _write(chunk, encoding, callback) {
    if (!this.headersSent && !this.destroyed && !this.closed && this.session !== void 0)
      this.respond();
    super._write(chunk, encoding, callback);
  }
  _writev(data, callback) {
    if (!this.headersSent && !this.destroyed && !this.closed && this.session !== void 0)
      this.respond();
    super._writev(data, callback);
  }
  pushStream(headers, options, callback) {
    if (typeof options === "function")
      callback = options, options = void 0;
    {
      let session = this[bunHTTP2Session];
      if (session == null || session.destroyed || session.closed)
        throw $ERR_HTTP2_PUSH_DISABLED();
    }
    if (typeof callback !== "function")
      throw $ERR_INVALID_ARG_TYPE("callback", "function", callback);
    if ((this.id & 1) === 0) {
      let err = Error("A push stream cannot initiate another push stream.");
      throw err.code = "ERR_HTTP2_NESTED_PUSH", err;
    }
    if (!this.pushAllowed)
      throw $ERR_HTTP2_PUSH_DISABLED();
    let session = this[bunHTTP2Session], parser = session?.[bunHTTP2Native];
    if (!parser)
      throw $ERR_HTTP2_INVALID_STREAM();
    if (this[kTimeout])
      this[kTimeout].refresh();
    headers = { ...headers }, assertNoConnectionHeaders(headers);
    let sensitives = headers[sensitiveHeaders];
    if (sensitives !== void 0 && !$isArray(sensitives))
      throw $ERR_INVALID_ARG_VALUE("headers[http2.neverIndex]", sensitives);
    let sensitiveNames = buildSensitiveNames(headers, sensitives), parentRequestHeaders = this[kRequestHeaders];
    if (headers[HTTP2_HEADER_METHOD] === void 0)
      headers[HTTP2_HEADER_METHOD] = "GET";
    if (headers[HTTP2_HEADER_PATH] === void 0)
      headers[HTTP2_HEADER_PATH] = "/";
    if (headers[HTTP2_HEADER_SCHEME] === void 0)
      headers[HTTP2_HEADER_SCHEME] = parentRequestHeaders?.[HTTP2_HEADER_SCHEME] || this.scheme;
    if (getAuthority(headers) === void 0 && parentRequestHeaders)
      headers[HTTP2_HEADER_AUTHORITY] = getAuthority(parentRequestHeaders);
    let wireHeaders;
    try {
      parser.validateRequest(headers), wireHeaders = stringifyFields(headers);
    } catch (err) {
      if (err?.code === "ERR_HTTP2_HEADER_SINGLE_VALUE")
        throw err;
      process.nextTick(callback, err);
      return;
    }
    let pushId = parser.getNextStream();
    if (pushId === -1) {
      process.nextTick(callback, $ERR_HTTP2_OUT_OF_STREAMS());
      return;
    }
    let pushedStream = parser.getStreamContext(pushId);
    if (pushedStream && pushedStream[bunHTTP2Headers] == null)
      pushedStream[bunHTTP2Headers] = headers, pushedStream[kRequestHeaders] = headers;
    if (pushedStream)
      endInboundHalf(pushedStream);
    let pushResult;
    try {
      if (session.closed || session.remoteSettings?.enablePush === !1)
        throw $ERR_HTTP2_PUSH_DISABLED();
      pushResult = parser.pushPromise(this.id, pushId, wireHeaders, sensitiveNames);
    } catch (err) {
      if (pushedStream && !pushedStream.destroyed)
        session[kReleaseUnannouncedStream](pushId), pushedStream.destroy();
      process.nextTick(callback, err);
      return;
    }
    if (pushedStream?.destroyed) {
      process.nextTick(callback, $ERR_HTTP2_INVALID_STREAM());
      return;
    }
    if (pushResult === -1) {
      if (pushedStream)
        pushedStream[bunHTTP2StreamStatus] |= 64 /* Delivered */;
    } else if (pushedStream) {
      if (pushedStream[bunHTTP2StreamStatus] |= 64 /* Delivered */, headers[HTTP2_HEADER_METHOD] === HTTP2_METHOD_HEAD)
        pushedStream[kHeadRequest] = !0, pushedStream.end();
      else if (options?.endStream)
        pushedStream.end();
    }
    if (process.nextTick(deliverPushedStreamNT, callback, pushedStream, headers), onServerStreamCreatedChannel.hasSubscribers)
      onServerStreamCreatedChannel.publish({ stream: pushedStream, headers });
  }
  respondWithFile(path, headers, options) {
    if (this.destroyed || this.closed)
      throw $ERR_HTTP2_INVALID_STREAM();
    if (this.headersSent)
      throw $ERR_HTTP2_HEADERS_SENT();
    if ($isArray(headers))
      throw $ERR_INVALID_ARG_TYPE("headers", ["Array", "Object"], headers);
    if (headers == null)
      headers = {};
    else if (!$isObject(headers))
      throw $ERR_INVALID_ARG_TYPE("headers", "object", headers);
    else
      headers = { ...headers };
    if (headers[HTTP2_HEADER_STATUS] === void 0)
      headers[HTTP2_HEADER_STATUS] = 200;
    let statusCode = headers[HTTP2_HEADER_STATUS] |= 0;
    if (statusCode < 200 || statusCode > 599)
      throw $ERR_HTTP2_STATUS_INVALID(statusCode);
    if (options = { ...options }, statusCode === HTTP_STATUS_NO_CONTENT || statusCode === HTTP_STATUS_RESET_CONTENT || statusCode === HTTP_STATUS_NOT_MODIFIED || this.headRequest)
      throw $ERR_HTTP2_PAYLOAD_FORBIDDEN(statusCode);
    if (options.offset !== void 0 && typeof options.offset !== "number")
      throw $ERR_INVALID_ARG_VALUE("options.offset", options.offset);
    if (options.length !== void 0 && typeof options.length !== "number")
      throw $ERR_INVALID_ARG_VALUE("options.length", options.length);
    if (options.statCheck !== void 0 && typeof options.statCheck !== "function")
      throw $ERR_INVALID_ARG_VALUE("options.statCheck", options.statCheck);
    this[kOwnsFd] = !0, fs.open(path, "r", afterOpen.bind(this, options || {}, headers));
  }
  respondWithFD(fd, headers, options) {
    if (typeof fd !== "number")
      if (fd !== null && typeof fd === "object" && typeof fd.fd === "number")
        fd = fd.fd;
      else {
        let err = TypeError(`The "fd" argument must be of type number or an instance of FileHandle. Received ${receivedValueLabel(fd)}`);
        throw err.code = "ERR_INVALID_ARG_TYPE", err;
      }
    if (this.destroyed || this.closed)
      throw $ERR_HTTP2_INVALID_STREAM();
    if (this.headersSent)
      throw $ERR_HTTP2_HEADERS_SENT();
    if ($isArray(headers))
      throw $ERR_INVALID_ARG_TYPE("headers", ["Array", "Object"], headers);
    if (headers == null)
      headers = {};
    else if (!$isObject(headers))
      throw $ERR_INVALID_ARG_TYPE("headers", "object", headers);
    else
      headers = { ...headers };
    if (headers[HTTP2_HEADER_STATUS] === void 0)
      headers[HTTP2_HEADER_STATUS] = 200;
    let statusCode = headers[HTTP2_HEADER_STATUS] |= 0;
    if (statusCode < 200 || statusCode > 599)
      throw $ERR_HTTP2_STATUS_INVALID(statusCode);
    if (statusCode === HTTP_STATUS_NO_CONTENT || statusCode === HTTP_STATUS_RESET_CONTENT || statusCode === HTTP_STATUS_NOT_MODIFIED || this.headRequest)
      throw $ERR_HTTP2_PAYLOAD_FORBIDDEN(statusCode);
    if (options = { ...options }, options.offset !== void 0 && typeof options.offset !== "number")
      throw $ERR_INVALID_ARG_VALUE("options.offset", options.offset);
    if (options.length !== void 0 && typeof options.length !== "number")
      throw $ERR_INVALID_ARG_VALUE("options.length", options.length);
    if (options.statCheck !== void 0 && typeof options.statCheck !== "function")
      throw $ERR_INVALID_ARG_VALUE("options.statCheck", options.statCheck);
    if (this[kOwnsFd] = !1, options.statCheck === void 0)
      closeWritableForFileResponse(this);
    if (fd instanceof FileHandle)
      fs.fstat(fd.fd, doSendFileFD.bind(this, options, fd, headers));
    else
      fs.fstat(fd, doSendFileFD.bind(this, options, fd, headers));
  }
  additionalHeaders(headers) {
    if (this.destroyed || this.closed || this.session === void 0)
      throw $ERR_HTTP2_INVALID_STREAM();
    if (this.sentTrailers)
      throw $ERR_HTTP2_TRAILERS_ALREADY_SENT();
    if (this.headersSent)
      throw $ERR_HTTP2_HEADERS_AFTER_RESPOND();
    if (this[kTimeout])
      this[kTimeout].refresh();
    if (headers == null)
      headers = {};
    else if (!$isObject(headers) || $isArray(headers))
      throw $ERR_INVALID_ARG_TYPE("headers", "object", headers);
    else
      headers = { ...headers };
    for (let name in headers)
      if (name.startsWith(":") && name !== HTTP2_HEADER_STATUS)
        throw $ERR_HTTP2_INVALID_PSEUDOHEADER(name);
    let sensitives = headers[sensitiveHeaders];
    if (sensitives !== void 0 && !$isArray(sensitives))
      throw $ERR_INVALID_ARG_VALUE("headers[http2.neverIndex]", sensitives);
    let sensitiveNames = buildSensitiveNames(headers, sensitives);
    if (assertNoConnectionHeaders(headers), headers[HTTP2_HEADER_STATUS] != null) {
      let statusCode = headers[HTTP2_HEADER_STATUS] |= 0;
      if (statusCode === HTTP_STATUS_SWITCHING_PROTOCOLS)
        throw $ERR_HTTP2_STATUS_101();
      if (statusCode < 100 || statusCode >= 200)
        throw $ERR_HTTP2_INVALID_INFO_STATUS(statusCode);
    }
    let session = this[bunHTTP2Session];
    if (assertSession(session), !this[kInfoHeaders])
      this[kInfoHeaders] = [headers];
    else
      ArrayPrototypePush.call(this[kInfoHeaders], headers);
    session[bunHTTP2Native]?.request(this.id, void 0, headers, sensitiveNames, void 0, !0);
  }
  respond(headers, options) {
    if (this.destroyed || this.closed || this.session === void 0)
      throw $ERR_HTTP2_INVALID_STREAM();
    let session = this[bunHTTP2Session];
    if (assertSession(session), this.headersSent)
      throw $ERR_HTTP2_HEADERS_SENT();
    if (this.sentTrailers)
      throw $ERR_HTTP2_TRAILERS_ALREADY_SENT();
    if (options !== null)
      assertIsObject(options, "options");
    if (this[kTimeout])
      this[kTimeout].refresh();
    let rawHeadersList = null, statusCode;
    if (headers == null)
      headers = {};
    else if ($isArray(headers)) {
      statusCode = 0;
      let statusFound = !1, isDateSet = !1, sensitiveNamesForCopy = headers[sensitiveHeaders];
      if (headers = headers.slice(), sensitiveNamesForCopy !== void 0)
        headers[sensitiveHeaders] = sensitiveNamesForCopy;
      for (let i = 0;i < headers.length; i += 2) {
        let key = headers[i];
        if (typeof key !== "string")
          continue;
        let lowered = key.toLowerCase();
        if (lowered === HTTP2_HEADER_STATUS)
          statusFound = !0, statusCode = headers[i + 1] | 0;
        else if (lowered === HTTP2_HEADER_DATE)
          isDateSet = !0;
      }
      if (!statusFound)
        statusCode = 200, headers.unshift(HTTP2_HEADER_STATUS, statusCode);
      let sendDateOption = options?.sendDate;
      if (!isDateSet && (sendDateOption == null || sendDateOption))
        headers.push(HTTP2_HEADER_DATE, utcDate());
      rawHeadersList = headers;
      let headersObject = headerListToObject(rawHeadersList);
      if (rawHeadersList[sensitiveHeaders] !== void 0)
        headersObject[sensitiveHeaders] = rawHeadersList[sensitiveHeaders];
      headers = headersObject;
    } else if (!$isObject(headers))
      throw $ERR_INVALID_ARG_TYPE("headers", "object", headers);
    else
      headers = { ...headers };
    let sensitives = headers[sensitiveHeaders];
    if (sensitives !== void 0 && !$isArray(sensitives))
      throw $ERR_INVALID_ARG_VALUE("headers[http2.neverIndex]", sensitives);
    let sensitiveNames = buildSensitiveNames(headers, sensitives);
    if (assertNoConnectionHeaders(headers), sensitives !== void 0)
      headers[sensitiveHeaders] = sensitives;
    if (rawHeadersList === null) {
      for (let name in headers)
        if (headerValueIsUnsendable(headers[name]))
          delete headers[name];
      if (headers[HTTP2_HEADER_STATUS] === void 0)
        headers[HTTP2_HEADER_STATUS] = 200;
      statusCode = headers[HTTP2_HEADER_STATUS] |= 0;
    }
    if (statusCode < 200 || statusCode > 599)
      throw $ERR_HTTP2_STATUS_INVALID(statusCode);
    let endStream = !!options?.endStream;
    if (endStream || statusCode === HTTP_STATUS_NO_CONTENT || statusCode === HTTP_STATUS_RESET_CONTENT || statusCode === HTTP_STATUS_NOT_MODIFIED || this.headRequest === !0 || (this[bunHTTP2StreamStatus] & 2048 /* EndedBeforeHeaders */) !== 0)
      endStream = !0;
    let waitForTrailers = !endStream && !!options?.waitForTrailers, sendDate = options?.sendDate;
    if (rawHeadersList === null && (sendDate == null || sendDate)) {
      if (headers.date == null)
        headers.date = utcDate();
    }
    let wireHeaders = rawHeadersList !== null ? rawHeadersList : headers;
    this[kSendingHeaders] = !0;
    try {
      let paddingStrategy = options?.paddingStrategy;
      if (!endStream && !waitForTrailers && paddingStrategy === void 0)
        session[bunHTTP2Native]?.request(this.id, void 0, wireHeaders, sensitiveNames);
      else if (session[bunHTTP2Native]?.request(this.id, void 0, wireHeaders, sensitiveNames, {
        endStream,
        waitForTrailers,
        paddingStrategy
      }), waitForTrailers)
        this[bunHTTP2WaitForTrailers] = !0;
      if (this[kSendingHeaders] = !1, this.headersSent = !0, this[bunHTTP2Headers] = headers, endStream) {
        if (!this._writableState.ending)
          this[bunHTTP2StreamStatus] |= 512 /* EndedForUser */;
        this.end();
      }
      if (onServerStreamFinishChannel.hasSubscribers) {
        let flags = 5;
        if (this.headRequest)
          flags |= 8 /* HeadRequest */;
        if (this[bunHTTP2WaitForTrailers])
          flags |= 32 /* HasTrailers */;
        onServerStreamFinishChannel.publish({ stream: this, headers, flags });
      }
    } finally {
      this[kSendingHeaders] = !1;
    }
    return;
  }
}
function connectWithProtocol(protocol, options, listener) {
  switch (protocol) {
    case "http:":
      return net.connect(options, listener);
    case "https:":
      return tls.connect(options, listener);
    default:
      throw $ERR_HTTP2_UNSUPPORTED_PROTOCOL(protocol);
  }
}
function emitConnectNT(self, socket) {
  self.emit("connect", self, socket);
}
function destroyWithInvalidSessionNT(stream) {
  if (!stream.destroyed)
    stream.destroy($ERR_HTTP2_INVALID_SESSION());
}
function destroyUnsentRequestNT(stream, error, rstCode) {
  if (stream.destroyed)
    return;
  stream.rstCode ||= rstCode, stream.destroy(error);
}
function scheduleSettingsAckGraceNT(session) {
  if (session[kSettingsAckGraceTimer] !== void 0)
    return;
  let timer = setTimeout(destroySessionInternally, 250, session);
  timer.unref?.(), session[kSettingsAckGraceTimer] = timer;
}
function destroySessionInternally(session) {
  session[kInternalDestroy] = !0, session.destroy();
}
function destroyIfNotDestroyedNT(target) {
  if (!target.destroyed)
    target.destroy();
}
function scheduleDestroyIfNotDestroyed(target) {
  if (!target.destroyed)
    setImmediate(destroyIfNotDestroyedNT, target);
}
function rejectRequestNT(session, req) {
  if (req.closed) {
    req.destroy();
    return;
  }
  req.rstCode = constants.NGHTTP2_PROTOCOL_ERROR, emitStreamErrorNT(session, req, constants.NGHTTP2_PROTOCOL_ERROR, !1);
}
function closeOnResetWithNoError(session, stream) {
  if (stream.closed || session.destroyed)
    return;
  if (stream.rstCode = NGHTTP2_NO_ERROR, closeStreamOnce(stream, !0))
    markWritableDone(stream);
}
function closeStreamResetWithNoError(session, stream) {
  if (closeOnResetWithNoError(session, stream), stream.destroyed)
    return;
  endReadableAtClose(stream), destroyClosedStream(session, stream);
}
function emitStreamErrorNT(self, stream, error, destroy_self) {
  if (stream) {
    if (stream.destroyed && stream.listenerCount("error") === 0) {
      if (destroy_self)
        destroySessionInternally(self);
      return;
    }
    if (typeof error === "number" && self != null && self[kSessionDestroyError] != null) {
      if (error !== 0 && !stream.rstCode)
        stream.rstCode = error;
      error = self[kSessionDestroyError];
    }
    if (typeof error === "number" && keepsOwnRstCode(stream))
      error = stream.rstCode;
    let error_instance = void 0;
    if (stream.listenerCount("error") > 0)
      if (typeof error === "number") {
        if (stream.rstCode = error, error !== NGHTTP2_NO_ERROR && error !== NGHTTP2_CANCEL)
          error_instance = streamErrorFromCode(error);
      } else
        error_instance = error;
    if (error === NGHTTP2_NO_ERROR && !self.destroyed && (stream.readable || !stream._writableState.ending))
      closeStreamResetWithNoError(self, stream);
    else {
      let closedHere = !1;
      if (typeof error !== "object" && !stream.destroyed)
        abortIfWritableOpen(stream), closedHere = closeStreamOnce(stream);
      if (stream.destroy(error_instance, stream.rstCode), closedHere)
        markWritableDone(stream);
    }
    if (destroy_self)
      destroySessionInternally(self);
  }
}
var kForbiddenConnectionHeaders = new SafeSet([
  "connection",
  "upgrade",
  "http2-settings",
  "keep-alive",
  "proxy-connection",
  "transfer-encoding"
]);
function isConnectionSpecificHeader(name, value) {
  if (kForbiddenConnectionHeaders.has(name))
    return !0;
  if (name !== "te")
    return !1;
  if ($isArray(value) && value.length === 1)
    value = value[0];
  return `${value}` !== "trailers";
}
function assertNoConnectionHeaders(headers) {
  let keys = ObjectKeys(headers);
  for (let i = 0;i < keys.length; i++) {
    let value = headers[keys[i]];
    if (value === void 0 || $isArray(value) && value.length === 0)
      continue;
    let lower = keys[i].toLowerCase();
    if (isConnectionSpecificHeader(lower, value))
      throw $ERR_HTTP2_INVALID_CONNECTION_HEADERS(`HTTP/1 Connection specific headers are forbidden: "${lower}"`);
  }
}
function stringifyFieldValue(value) {
  if (!$isObject(value))
    return value;
  if (!$isArray(value))
    return `${value}`;
  let values = [];
  for (let i = 0;i < value.length; i++)
    $arrayPush(values, `${value[i]}`);
  return values;
}
function stringifyFields(headers) {
  if ($isArray(headers)) {
    let list = [];
    for (let i = 0;i < headers.length; i++)
      $arrayPush(list, stringifyFieldValue(headers[i]));
    return list;
  }
  let copy, keys = ObjectKeys(headers);
  for (let i = 0;i < keys.length; i++) {
    let value = headers[keys[i]];
    if ($isObject(value))
      (copy ??= { ...headers })[keys[i]] = stringifyFieldValue(value);
  }
  return copy ?? headers;
}
function headerValueIsUnsendable(value) {
  if ($isArray(value)) {
    for (let i = 0;i < value.length; i++)
      if (headerValueIsUnsendable(value[i]))
        return !0;
    return !1;
  }
  if (typeof value !== "string")
    return !1;
  for (let i = 0;i < value.length; i++) {
    let c = value.charCodeAt(i);
    if (c > 255 || c === 13 || c === 10 || c === 0)
      return !0;
  }
  return !1;
}
function stripInvalidWhitespaceFields(rawheaders) {
  let filtered = null;
  for (let i = 0;i < rawheaders.length; i += 2) {
    let value = rawheaders[i + 1], bad = !1;
    if (typeof value === "string" && value.length > 0) {
      let first = value.charCodeAt(0), last = value.charCodeAt(value.length - 1);
      bad = first === 32 || first === 9 || last === 32 || last === 9;
    }
    if (bad) {
      if (filtered === null)
        filtered = rawheaders.slice(0, i);
    } else if (filtered !== null)
      filtered.push(rawheaders[i], value);
  }
  return filtered === null ? rawheaders : filtered;
}
function receivedValueLabel(value) {
  if (value === null)
    return "null";
  if (typeof value === "object")
    return "an instance of " + (value.constructor?.name || "Object");
  if (typeof value === "function")
    return `function ${value.name}`;
  if (typeof value === "string")
    return `type string ('${value}')`;
  if (typeof value === "symbol")
    return `type symbol (${String(value)})`;
  if (typeof value === "number")
    return `type number (${String(value)})`;
  return `type ${typeof value} (${JSON.stringify(value)})`;
}
function buildSensitiveNames(headers, sensitives) {
  let map = {};
  if (sensitives)
    for (let i = 0;i < sensitives.length; i++)
      map[String(sensitives[i]).toLowerCase()] = !0;
  if (headers != null && typeof headers === "object") {
    let keys = Object.keys(headers);
    for (let i = 0;i < keys.length; i++) {
      let lower = keys[i].toLowerCase();
      if (lower === "authorization")
        map.authorization = !0;
      else if (lower === "cookie") {
        let cookie = headers[keys[i]];
        if (typeof cookie === "string" && cookie.length < 20)
          map.cookie = !0;
      }
    }
  }
  return map;
}
function headerListToObject(list) {
  let headers = { __proto__: null };
  for (let i = 0;i < list.length; i += 2) {
    let key = list[i], value = list[i + 1], existing = headers[key];
    if (existing === void 0)
      headers[key] = $isArray(value) ? ArrayPrototypeSlice.call(value) : value;
    else if ($isArray(existing))
      existing.push(value);
    else
      headers[key] = [existing, value];
  }
  return headers;
}
function toHeaderObject(headers, sensitiveHeadersValue) {
  let obj = { __proto__: null, [sensitiveHeaders]: sensitiveHeadersValue };
  for (let n = 0;n < headers.length; n += 2) {
    let name = headers[n], value = headers[n + 1] || "";
    if (name === HTTP2_HEADER_STATUS)
      value |= 0;
    let existing = obj[name];
    if (existing === void 0)
      obj[name] = name === HTTP2_HEADER_SET_COOKIE ? [value] : value;
    else if (!kSingleValueHeaders.has(name))
      switch (name) {
        case HTTP2_HEADER_COOKIE:
          obj[name] = `${existing}; ${value}`;
          break;
        case HTTP2_HEADER_SET_COOKIE:
          ArrayPrototypePush.call(existing, value);
          break;
        default:
          obj[name] = `${existing}, ${value}`;
          break;
      }
  }
  return obj;
}
function getOrigin(origin, isAltSvc) {
  if (typeof origin === "string")
    try {
      origin = new URL(origin).origin;
    } catch (e) {
      if (isAltSvc)
        throw $ERR_HTTP2_ALTSVC_INVALID_ORIGIN();
      else
        throw $ERR_INVALID_URL(origin);
    }
  else if (origin != null && typeof origin === "object")
    origin = origin.origin;
  if (validateString(origin, "origin"), !origin || origin === "null")
    if (isAltSvc)
      throw $ERR_HTTP2_ALTSVC_INVALID_ORIGIN();
    else
      throw $ERR_HTTP2_INVALID_ORIGIN();
  return origin;
}
function initOriginSet(session, socket) {
  let originSet = session[bunHTTP2OriginSet];
  if (originSet === void 0) {
    session[bunHTTP2OriginSet] = originSet = /* @__PURE__ */ new Set;
    let hostName = socket.servername;
    if (!hostName)
      if (socket.remoteFamily === "IPv6")
        hostName = `[${socket.remoteAddress}]`;
      else
        hostName = socket.remoteAddress;
    let originString = `https://${hostName}`;
    if (socket.remotePort != null)
      originString += `:${socket.remotePort}`;
    originSet.add(originString);
  }
  return originSet;
}
function removeOriginFromSet(session, stream) {
  let originSet = session[bunHTTP2OriginSet], origin = `https://${stream.authority}`;
  if (originSet && origin)
    originSet.delete(origin);
}

class ServerHttp2Session extends Http2Session {
  [kServer] = null;
  #closed = !1;
  #destroying = !1;
  #closeCalled = !1;
  #connected = !1;
  #socket_proxy;
  #parser;
  #alpnProtocol = void 0;
  #localSettings = null;
  #encrypted = !1;
  #maxOutstandingSettings = 10;
  #pendingSettingsCallbacks = [null];
  #remoteSettings = null;
  #pingCallbacks = null;
  #strictFieldWhitespaceValidation = !0;
  #closingStreams = new SafeSet;
  static #Handlers = {
    streamStart(self, stream_id) {
      if (!self)
        return;
      return new ServerHttp2Stream(stream_id, self, void 0);
    },
    frameError(self, stream, frameType, errorCode) {
      if (!self || typeof stream !== "object")
        return;
      process.nextTick(emitFrameErrorEventNT, stream, frameType, errorCode), setImmediate(closeAfterFrameError, self, stream, errorCode);
    },
    aborted(self, stream, error) {
      if (!self || typeof stream !== "object")
        return;
      abortOnPeerCancel(stream), process.nextTick(emitStreamErrorNT, self, stream, error, self.#isClosedAndIdle());
    },
    streamError(self, stream, error) {
      if (!self || typeof stream !== "object")
        return;
      if (error === NGHTTP2_NO_ERROR)
        closeOnResetWithNoError(self, stream);
      process.nextTick(emitStreamErrorNT, self, stream, error, self.#isClosedAndIdle());
    },
    streamEnd(self, stream, state) {
      if (!self || typeof stream !== "object")
        return;
      if (state === 7 && stream[kSendingHeaders]) {
        if (!stream.headersSent)
          stream[bunHTTP2StreamStatus] |= 48;
        self.#closingStreams.add(stream), process.nextTick(ServerHttp2Session.#finishClose, self, stream);
        return;
      }
      if (state == 6)
        endReadableAtHalfClose(stream);
      else if (state == 7 && stream.readable)
        runInFrame(stream[bunHTTP2AsyncContextFrame], endReadableAtClose, void 0, stream);
      if (state === 7) {
        if (markStreamClosed(stream), destroyClosedStream(self, stream), self.#isClosedAndIdle())
          if (self.#pendingSettingsCallbacks.length > 0 || self.#pingCallbacks !== null && self.#pingCallbacks.length > 0)
            scheduleSettingsAckGraceNT(self);
          else
            captureHttp2PerfFrameSnapshot(self, self[bunHTTP2Native]), setImmediate(destroySessionInternally, self);
      } else if (state === 5)
        markWritableDone(stream);
    },
    streamData(self, stream, data) {
      if (!self || typeof stream !== "object" || !data)
        return;
      pushToStream(stream, data);
    },
    streamHeaders(self, stream, headersTuple, flags) {
      if (!self || typeof stream !== "object" || stream.closed)
        return;
      if (self.closed && (stream[bunHTTP2StreamStatus] & 64 /* Delivered */) === 0) {
        self.#parser?.rstStream(stream.id, constants.NGHTTP2_REFUSED_STREAM);
        return;
      }
      if (self[kTimeout])
        self[kTimeout].refresh();
      let requestPerf = stream[kPerfState];
      if (requestPerf !== void 0 && requestPerf.firstHeader === 0)
        requestPerf.firstHeader = performance.now() - requestPerf.start;
      let rawheaders = headersTuple[0], headers = headersTuple[1];
      if (self.#strictFieldWhitespaceValidation) {
        let filtered = stripInvalidWhitespaceFields(rawheaders);
        if (filtered !== rawheaders)
          rawheaders = filtered, headers = toHeaderObject(filtered, headersTuple[2] || []);
      }
      if (stream[kRequestHeaders] === void 0)
        stream[kRequestHeaders] = headers;
      if (headers[HTTP2_HEADER_METHOD] === HTTP2_METHOD_HEAD)
        stream[kHeadRequest] = !0;
      let status = stream[bunHTTP2StreamStatus], endOfStream = (flags & constants.NGHTTP2_FLAG_END_STREAM) !== 0;
      if ((status & 8 /* StreamResponded */) !== 0) {
        if (endOfStream)
          endInboundHalf(stream);
        stream.emit("trailers", headers, flags, rawheaders);
      } else {
        if (stream[bunHTTP2StreamStatus] |= 72, endOfStream)
          stream[bunHTTP2StreamStatus] |= 256 /* EndAfterHeaders */;
        if (onServerStreamCreatedChannel.hasSubscribers)
          onServerStreamCreatedChannel.publish({ stream, headers });
        if (onServerStreamStartChannel.hasSubscribers)
          onServerStreamStartChannel.publish({ stream, headers });
        if (endOfStream)
          endInboundHalf(stream);
        self[kServer]?.emit("stream", stream, headers, flags, rawheaders), self.emit("stream", stream, headers, flags, rawheaders);
      }
    },
    localSettings(self, settings) {
      if (!self)
        return;
      self.#localSettings = settings;
      let acked = self.#pendingSettingsCallbacks.shift(), pingsDrained = self.#pingCallbacks === null || self.#pingCallbacks.length === 0;
      if (self.#pendingSettingsCallbacks.length === 0 && pingsDrained && self[kSettingsAckGraceTimer] !== void 0)
        clearTimeout(self[kSettingsAckGraceTimer]), self[kSettingsAckGraceTimer] = void 0;
      if (self.#isClosedAndIdle() && self.#pendingSettingsCallbacks.length === 0 && pingsDrained && !self.destroyed)
        captureHttp2PerfFrameSnapshot(self, self[bunHTTP2Native]), setImmediate(destroySessionInternally, self);
      onSettingsAck(self, settings, acked);
    },
    remoteSettings(self, settings) {
      if (!self)
        return;
      if (self[kTimeout])
        self[kTimeout].refresh();
      self.#remoteSettings = settings, self.emit("remoteSettings", settings);
    },
    ping(self, payload, isACK) {
      if (!self)
        return;
      if (!isACK) {
        if (self[kTimeout])
          self[kTimeout].refresh();
        self.emit("ping", payload);
      }
      if (isACK) {
        let callbacks = self.#pingCallbacks;
        if (callbacks) {
          let callbackInfo = callbacks.shift();
          if (callbackInfo) {
            let [callback, start] = callbackInfo, rtt = Date.now() - start, stats = self[kPerfStats];
            if (stats !== void 0)
              stats.pingRTT = rtt;
            if (callback(null, rtt, payload), callbacks.length === 0 && self.#pendingSettingsCallbacks.length === 0) {
              if (self[kSettingsAckGraceTimer] !== void 0)
                clearTimeout(self[kSettingsAckGraceTimer]), self[kSettingsAckGraceTimer] = void 0;
              if (self.#isClosedAndIdle() && !self.destroyed)
                captureHttp2PerfFrameSnapshot(self, self[bunHTTP2Native]), setImmediate(destroySessionInternally, self);
            }
          }
        }
      }
    },
    error(self, errorCode, lastStreamId, opaqueData) {
      if (!self)
        return;
      if (errorCode === "ERR_HTTP2_TOO_MANY_INVALID_FRAMES") {
        self.destroy($ERR_HTTP2_TOO_MANY_INVALID_FRAMES());
        return;
      }
      if (typeof errorCode === "number" && errorCode < 0) {
        if (self.#parser?.hasRejectedSend())
          self.#parser.forEachStream(streamSocketClosed);
        self.destroy(new NghttpError(errorCode));
        return;
      }
      self.destroy(errorCode);
    },
    wantTrailers(self, stream) {
      if (!self || typeof stream !== "object")
        return;
      let status = stream[bunHTTP2StreamStatus];
      if ((status & 2 /* WantTrailer */) !== 0)
        return;
      if (stream[bunHTTP2StreamStatus] = status | 2 /* WantTrailer */, stream.listenerCount("wantTrailers") === 0)
        self[bunHTTP2Native]?.noTrailers(stream.id);
      else
        stream.emit("wantTrailers");
    },
    goaway(self, errorCode, lastStreamId, opaqueData) {
      if (!self)
        return;
      if (self.destroyed)
        return;
      if (self[kGoawayCode] = errorCode, self[kGoawayLastStreamID] = lastStreamId, self.emit("goaway", errorCode, lastStreamId, opaqueData || Buffer.allocUnsafe(0)), errorCode === constants.NGHTTP2_NO_ERROR)
        self.#parser?.refusePushesAbove(lastStreamId), self.close();
      else if (self.closed && self.#isClosedAndIdle())
        destroySessionInternally(self);
      else
        self.destroy(sessionErrorFromCode(errorCode), constants.NGHTTP2_NO_ERROR);
    },
    end(self, errorCode, lastStreamId, opaqueData) {
      if (!self)
        return;
      destroySessionInternally(self);
    },
    write(self, buffer, transportClosed) {
      if (!self)
        return -1;
      let socket = self[bunHTTP2Socket];
      if (transportClosed)
        return writeToClosedTransport(self, socket);
      if (socket && !socket.writableEnded && self.#connected)
        return socket.write(buffer) === !1 ? 0 : 1;
      return -1;
    }
  };
  #onRead(data) {
    if (this[kTimeout])
      this[kTimeout].refresh();
    this.#parser?.read(data);
  }
  #onClose() {
    this[kTransportClosed] = !0, this.#parser?.readHeldInput(), this.#finishClosingStreams();
    let parser = this.#parser, closedAndIdle = this.#isClosedAndIdle(), unread = unreadClosedStreams(parser);
    if (parser)
      parser.flush(!0), parser.forEachStream(streamCancel), parser.forEachStream(streamSocketClosed), parser.detach(), this.#parser = null;
    settleUnreadClosedStreams(unread, null, closedAndIdle, !0), this.close(), destroySessionInternally(this);
  }
  #onError(error) {
    if (this.#parser?.readHeldInput(), this.destroyed)
      return;
    if (isEconnresetAfterGoaway(this, error)) {
      destroySessionInternally(this);
      return;
    }
    if (this.listenerCount("error") === 0 && error?.code === "ECONNRESET") {
      destroySessionInternally(this);
      return;
    }
    this.destroy(error);
  }
  #onDrain() {
    let parser = this.#parser;
    if (parser)
      parser.flush(!0);
  }
  altsvc(alt, originOrStream) {
    let parser = this.#parser;
    if (this.destroyed || !parser)
      throw $ERR_HTTP2_INVALID_SESSION();
    let stream = 0, origin;
    if (typeof originOrStream === "string")
      origin = getOrigin(originOrStream, !0);
    else if (typeof originOrStream === "number") {
      if (originOrStream >>> 0 !== originOrStream || originOrStream === 0)
        throw $ERR_OUT_OF_RANGE("originOrStream", "> 0 && < 4294967296", originOrStream);
      stream = originOrStream;
    } else if (originOrStream !== void 0) {
      if (originOrStream !== null && typeof originOrStream === "object")
        origin = originOrStream.origin;
      if (typeof origin !== "string")
        throw $ERR_INVALID_ARG_TYPE("originOrStream", ["string", "number", "URL", "object"], originOrStream);
      else if (origin === "null" || origin === "")
        throw $ERR_HTTP2_ALTSVC_INVALID_ORIGIN();
    }
    if (validateString(alt, "alt"), !kQuotedString.test(alt))
      throw $ERR_INVALID_CHAR("alt");
    if (origin = origin || "", origin.length + alt.length > 16382)
      throw $ERR_HTTP2_ALTSVC_LENGTH();
    parser.altsvc(origin, alt, stream);
  }
  origin(...origins) {
    let parser = this.#parser;
    if (this.destroyed || !parser)
      throw $ERR_HTTP2_INVALID_SESSION();
    let length = origins.length;
    if (length === 0)
      return;
    if (length === 1)
      return parser.origin(getOrigin(origins[0], !1));
    let validOrigins = Array(length);
    for (let i = 0;i < length; i++)
      validOrigins[i] = getOrigin(origins[i], !1);
    parser.origin(validOrigins);
  }
  #isClosedAndIdle() {
    return this.#closed && !this.#parser?.hasOpenStreams();
  }
  static #finishClose(self, stream) {
    if (self.#closingStreams.delete(stream))
      ServerHttp2Session.#Handlers.streamEnd(self, stream, 7);
  }
  #finishClosingStreams() {
    for (let stream of this.#closingStreams)
      if (!stream[kSendingHeaders])
        ServerHttp2Session.#finishClose(this, stream);
  }
  [kReleaseUnannouncedStream](streamId) {
    this.#parser?.setStreamContext(streamId, void 0);
  }
  constructor(socket, options, server) {
    super();
    if (socket[kBoundSession] !== void 0) {
      let err = Error("The socket is already bound to an Http2Session");
      throw err.code = "ERR_HTTP2_SOCKET_BOUND", err;
    }
    if (socket[kBoundSession] = this, this[kServer] = server, options?.strictFieldWhitespaceValidation === !1)
      this.#strictFieldWhitespaceValidation = !1;
    if (server)
      server[kSessions].add(this);
    if (this.#connected = !0, socket instanceof TLSSocket)
      this.#alpnProtocol = socket.alpnProtocol || "h2";
    else
      this.#alpnProtocol = "h2c";
    this[bunHTTP2Socket] = socket;
    let nativeSocket = socket._handle;
    if (this[kDeferWriteCallback] = deferWriteCallbackForSocket(nativeSocket), this.#encrypted = socket instanceof TLSSocket, typeof options?.maxOutstandingSettings === "number")
      this.#maxOutstandingSettings = Math.max(1, options.maxOutstandingSettings);
    let nativeSettings = serverNativeSettings(options);
    this.#localSettings = initialLocalSettings(nativeSettings), this.#parser = new H2FrameParser({
      native: nativeSocket,
      context: this,
      settings: nativeSettings,
      type: 0,
      handlers: ServerHttp2Session.#Handlers
    }), socket.on("close", this.#onClose.bind(this)), socket.on("error", this.#onError.bind(this)), closeDuplexTransportOnEnd(socket), initHttp2SessionPerf(this, "server"), socket.on("data", this.#onRead.bind(this)), socket.resume(), socket.on("drain", this.#onDrain.bind(this)), process.nextTick(emitConnectNT, this, socket);
  }
  get server() {
    return this[kServer];
  }
  get originSet() {
    let socket = this[bunHTTP2Socket];
    if (!this.encrypted || !socket)
      return;
    return Array.from(initOriginSet(this, socket));
  }
  get alpnProtocol() {
    return this.#alpnProtocol;
  }
  get connecting() {
    let socket = this[bunHTTP2Socket];
    if (!socket)
      return !1;
    return socket.connecting || !1;
  }
  get connected() {
    return this[bunHTTP2Socket]?.connecting === !1;
  }
  get destroyed() {
    return this.#destroying || this[bunHTTP2Socket] === null;
  }
  get encrypted() {
    return this.#encrypted;
  }
  get closed() {
    return this.#closeCalled;
  }
  get remoteSettings() {
    if (this[bunHTTP2Socket] === null || this.connecting)
      return {};
    return this.#remoteSettings ??= getDefaultSettings();
  }
  get localSettings() {
    if (this[bunHTTP2Socket] === null || this.connecting)
      return {};
    return this.#localSettings ??= getDefaultSettings();
  }
  get pendingSettingsAck() {
    return this.#pendingSettingsCallbacks.length > 0;
  }
  get type() {
    return 0;
  }
  get socket() {
    if (!this[bunHTTP2Socket])
      return;
    if (this.#socket_proxy)
      return this.#socket_proxy;
    return this.#socket_proxy = new Proxy(this, proxySocketHandler), this.#socket_proxy;
  }
  get state() {
    return this.#parser?.getCurrentState() ?? {};
  }
  get [bunHTTP2Native]() {
    return this.#parser;
  }
  unref() {
    let socket = this[bunHTTP2Socket];
    if (typeof socket?.unref === "function")
      return socket.unref();
  }
  ref() {
    let socket = this[bunHTTP2Socket];
    if (typeof socket?.ref === "function")
      return socket.ref();
  }
  setTimeout(msecs, callback) {
    return setIdleTimeout.call(this, msecs, callback, this, sessionTimerExpired);
  }
  ping(payload, callback) {
    if (this.destroyed)
      throw $ERR_HTTP2_INVALID_SESSION();
    if (typeof payload === "function")
      callback = payload, payload = void 0;
    if (payload) {
      if (validateBuffer(payload, "payload"), payload.byteLength !== 8)
        throw $ERR_HTTP2_PING_LENGTH();
    }
    validateFunction(callback, "callback");
    let cb = makeHttp2Ping(callback), parser = this.#parser;
    if (!parser || !this[bunHTTP2Socket])
      return process.nextTick(cb, $ERR_HTTP2_PING_CANCEL(), 0, payload), !1;
    if (parser.ping(payload || kEmptyPingPayload, this.#pingCallbacks ??= [], [cb, Date.now()]) === !1)
      return process.nextTick(cb, $ERR_HTTP2_PING_CANCEL(), 0, payload), !1;
    return !0;
  }
  setLocalWindowSize(windowSize) {
    if (this.destroyed)
      throw $ERR_HTTP2_INVALID_SESSION();
    return validateWindowSize(windowSize), this.#parser?.setLocalWindowSize?.(windowSize);
  }
  settings(settings, callback) {
    if (this.destroyed)
      throw $ERR_HTTP2_INVALID_SESSION();
    if (settings === void 0)
      settings = {};
    if (validateSettings(settings), callback)
      validateFunction(callback, "callback");
    if (settings = { ...settings, enablePush: !1 }, this.#pendingSettingsCallbacks.length >= this.#maxOutstandingSettings) {
      this.destroy($ERR_HTTP2_MAX_PENDING_SETTINGS_ACK(), constants.NGHTTP2_INTERNAL_ERROR);
      return;
    }
    submitSettings(this, this.#parser, this.#pendingSettingsCallbacks, settings, callback);
  }
  close(callback) {
    if (this.#closed || this.destroyed)
      return;
    if (this.#closed = !0, this.#closeCalled = !0, typeof callback === "function")
      this.once("close", callback);
    if (this.goaway(), this[kGoawaySent] = !0, this.#parser?.flush?.(), this.#isClosedAndIdle())
      if (this.#pendingSettingsCallbacks.length > 0 || this.#pingCallbacks !== null && this.#pingCallbacks.length > 0)
        scheduleSettingsAckGraceNT(this);
      else
        captureHttp2PerfFrameSnapshot(this, this.#parser), setImmediate(destroySessionInternally, this);
  }
  destroy(error = NGHTTP2_NO_ERROR, code) {
    if (this.#finishClosingStreams(), this.#destroying)
      return;
    this.#destroying = !0, emitHttp2SessionPerf(this, this.#parser, this[bunHTTP2Socket]);
    let socket = this[bunHTTP2Socket], destroysSocket = !1;
    try {
      let server = this[kServer];
      if (server)
        server[kSessions].delete(this);
      if (this[kTimeout])
        clearTimeout(this[kTimeout]), this[kTimeout] = null;
      if (cancelPendingPings(this.#pingCallbacks), this.#pingCallbacks = null, typeof error === "number")
        code = error, error = code !== NGHTTP2_NO_ERROR ? $ERR_HTTP2_SESSION_ERROR(code) : void 0;
      if (code === void 0 && error != null)
        code = constants.NGHTTP2_INTERNAL_ERROR;
      if (error)
        this[kSessionDestroyError] = error;
      if (!this.#connected)
        return;
      let endsGracefulClose = this[kInternalDestroy] === !0 && this.#isClosedAndIdle(), unread = unreadClosedStreams(this.#parser);
      if (this.#closed = !0, socket && (!this[kGoawaySent] || code))
        sendGoaway(this, code || constants.NGHTTP2_NO_ERROR, 0);
      let parser = this.#parser;
      if (parser) {
        let streamRstCode = this[kGoawayCode] || code || constants.NGHTTP2_NO_ERROR;
        parser.forEachStream(FunctionPrototypeBind.call(destroyStreamForSessionDestroy, void 0, error, streamRstCode)), parser.emitErrorToAllStreams(streamRstCode), this.#parser = null, parser.detach(!error && this.#closeCalled);
      }
      if (settleUnreadClosedStreams(unread, error, endsGracefulClose, !socket || socket.destroyed), this.#connected = !1, socket)
        if (destroysSocket = !!error || !this.#closeCalled, destroysSocket)
          endThenDestroySessionSocket(socket, error);
        else
          socket.resume(), socket.end();
    } catch (e) {
      throw this.#destroying = !1, e;
    }
    this[bunHTTP2Socket] = null, this.#pendingSettingsCallbacks.fill(null);
    let asyncFrame = this[bunHTTP2AsyncContextFrame];
    if (this[bunHTTP2AsyncContextFrame] = void 0, error)
      runInFrame(asyncFrame, this.emit, this, "error", error);
    if (destroysSocket && socket instanceof net.Socket && !socket.destroyed)
      socket.once("close", FunctionPrototypeBind.call(emitSessionCloseNT, void 0, this, asyncFrame));
    else
      process.nextTick(emitSessionCloseNT, this, asyncFrame);
  }
}
var kTimeoutBytesSnapshot = Symbol("timeoutBytesSnapshot"), kTimeoutWrittenSnapshot = Symbol("timeoutWrittenSnapshot");
function sessionBytesWritten(session) {
  let socket = session?.[bunHTTP2Socket];
  return socket ? socketBytesWritten(socket) : 0;
}
var sessionHasPendingWrite = !1;
function checkStreamWritePending(stream) {
  if (stream.writableLength > 0)
    sessionHasPendingWrite = !0;
}
function setIdleTimeout(msecs, callback, session, onExpired) {
  if (this.destroyed)
    return this;
  if (this.timeout = msecs, msecs = getTimerDuration(msecs, "msecs"), clearTimeout(this[kTimeout]), this[kTimeout] = null, msecs === 0) {
    if (callback !== void 0)
      validateFunction(callback, "callback"), this.removeListener("timeout", callback);
  } else if (this[kTimeoutWrittenSnapshot] = sessionBytesWritten(session), this[kTimeout] = setTimeout(onExpired, msecs, this).unref(), callback !== void 0)
    validateFunction(callback, "callback"), this.once("timeout", callback);
  return this;
}
function destroySessionSocketDelayedNT(socket, error) {
  if (!socket.destroyed)
    socket.destroy(error);
}
function endThenDestroySessionSocket(socket, error) {
  socket.end(() => setImmediate(destroySessionSocketDelayedNT, socket, error));
}
function destroyTransportSoon() {
  if (this.writable)
    this.end();
  if (this.writableFinished)
    this.destroy();
  else
    this.once("finish", this.destroy);
}
function closeDuplexTransportOnEnd(socket) {
  if (!(socket instanceof net.Socket))
    socket.on("end", destroyTransportSoon);
}
function sessionTimerExpired(session) {
  if (session.destroyed)
    return;
  let parser = session[bunHTTP2Native];
  if (parser) {
    let bytesWritten = sessionBytesWritten(session);
    if (bytesWritten !== (session[kTimeoutWrittenSnapshot] ?? 0)) {
      session[kTimeoutWrittenSnapshot] = bytesWritten, session[kTimeout]?.refresh();
      return;
    }
    sessionHasPendingWrite = !1, parser.forEachStream(checkStreamWritePending);
    let nativeBuffered = parser.bufferSize(), previousBuffered = session[kTimeoutBytesSnapshot] ?? 0;
    if (sessionHasPendingWrite || nativeBuffered > 0 || previousBuffered > 0) {
      if (nativeBuffered !== previousBuffered) {
        session[kTimeoutBytesSnapshot] = nativeBuffered, session[kTimeout]?.refresh();
        return;
      }
    }
  }
  session.emit("timeout");
}
function streamTimerExpired(stream) {
  if (stream.destroyed)
    return;
  if (stream.writableLength > 0) {
    let bytesWritten = sessionBytesWritten(stream[bunHTTP2Session]);
    if (bytesWritten !== stream[kTimeoutWrittenSnapshot]) {
      stream[kTimeoutWrittenSnapshot] = bytesWritten, stream[kTimeout]?.refresh();
      return;
    }
  }
  stream.emit("timeout");
}
function destroySelfOnEnd() {
  this.destroy();
}
function destroySelfOnEndAndFinish() {
  if (this.writableEnded && !this.writableFinished)
    this.once("finish", destroySelfOnEnd);
  else
    this.destroy();
}
function destroySelfIfErrored() {
  if (this.errored != null)
    process.nextTick(destroyIfNotDestroyedNT, this);
}
function destroyClosedStream(session, stream) {
  if (stream.readable && !stream.rstCode && !session.destroyed) {
    if (stream.once("end", destroySelfOnEndAndFinish), stream.on(EventEmitter.errorMonitor, destroySelfIfErrored), !stream.readableFlowing || stream.readableLength > 0) {
      if (stream[bunHTTP2StreamStatus] |= 1024 /* AwaitsReader */, session[bunHTTP2Native]?.releaseStream(stream.id, !0), stream instanceof ClientHttp2Stream && !stream[kPush]) {
        let own = (stream[bunHTTP2StreamStatus] & 4096 /* HasSignal */) !== 0 ? 1 : 0;
        if (stream.listenerCount("close") > own)
          keepUntilClose.call(stream, "close");
        else
          stream.on("newListener", keepUntilClose);
      }
    }
  } else if (!stream.writableFinished && !stream.destroyed && stream.errored == null) {
    if (!stream[kEndingWithChunk])
      stream.end();
    stream.once("finish", destroySelfOnEnd);
  } else
    stream.destroy();
}
function keepUntilClose(event) {
  let session = this[bunHTTP2Session];
  if (event === "close" && session && !session.destroyed)
    (session[kAwaitedUnreadStreams] ??= new SafeSet).add(this);
}
function unreadClosedStreams(parser) {
  let streams = [];
  return parser?.forEachStream((stream) => {
    if (!stream.destroyed)
      streams.push(stream);
  }, !0), streams;
}
function settleUnreadClosedStreams(streams, error, endsGracefulClose, transportGone) {
  if (error == null && endsGracefulClose)
    return;
  for (let stream of streams) {
    if (error == null && transportGone && stream.readableFlowing !== null)
      continue;
    stream.destroy(error != null && stream.listenerCount("error") > 0 ? error : void 0);
  }
}
function streamCancel(stream) {
  stream.close(NGHTTP2_CANCEL);
}
function writeToClosedTransport(session, socket) {
  if (session[kTransportClosed] = !0, socket?.allowHalfOpen && !socket.writableEnded)
    socket.end();
  return 1;
}
function streamSocketClosed(stream) {
  if (!stream.destroyed)
    stream.destroy();
}
function rejectStreamAboveGoawayLastId(lastStreamId, stream) {
  if (typeof stream?.id === "number" && stream.id > lastStreamId && !stream[kPush])
    streamRejectedByGoawaySession(stream);
}
function streamRejectedByGoawaySession(stream) {
  if (!stream.destroyed) {
    let err = Error("New streams cannot be created after receiving a GOAWAY");
    err.code = "ERR_HTTP2_GOAWAY_SESSION", stream.rstCode = constants.NGHTTP2_REFUSED_STREAM, stream.destroy(err);
  }
}

class ClientHttp2Session extends Http2Session {
  #closed = !1;
  #destroying = !1;
  #failedByGoaway = !1;
  #streamRstCode = NGHTTP2_CANCEL;
  #closeCalled = !1;
  #connected = !1;
  #socket_proxy;
  #parser;
  #defaultScheme;
  #authority;
  #alpnProtocol = void 0;
  #localSettings = null;
  #encrypted = !1;
  #maxOutstandingSettings = 10;
  #pendingSettingsCallbacks = [null];
  #remoteSettings = null;
  #pingCallbacks = null;
  #maxReservedRemoteStreams = 200;
  [kOpenPushes] = 0;
  [kAwaitedUnreadStreams] = null;
  #maxOriginSetSize = 128;
  #strictFieldWhitespaceValidation = !0;
  #pendingRequests = null;
  static #Handlers = {
    streamPush(self, pushId, headersTuple, flags) {
      if (!self)
        return;
      if (self.listenerCount("stream") === 0 || self[kOpenPushes] >= self.#maxReservedRemoteStreams) {
        self.#parser?.rstStream(pushId, constants.NGHTTP2_CANCEL);
        return;
      }
      self[kOpenPushes]++;
      let rawheaders = headersTuple[0], headers = headersTuple[1];
      if (self.#strictFieldWhitespaceValidation) {
        let filtered = stripInvalidWhitespaceFields(rawheaders);
        if (filtered !== rawheaders)
          rawheaders = filtered, headers = toHeaderObject(filtered, headersTuple[2] || []);
      }
      let pushedStream = new ClientHttp2Stream(pushId, self, void 0, !1);
      if (pushedStream[kRequestHeaders] = headers, pushedStream[kPush] = !0, self.#parser?.setStreamContext(pushId, pushedStream), publishClientStreamCreated(pushedStream, headers), publishClientStreamStart(pushedStream, headers), onClientStreamBodySentChannel.hasSubscribers && !pushedStream.destroyed)
        onClientStreamBodySentChannel.publish({ stream: pushedStream });
      self.emit("stream", pushedStream, headers, flags, rawheaders);
    },
    frameError: withStreamFrame((self, stream, frameType, errorCode) => {
      if (!self || typeof stream !== "object")
        return;
      process.nextTick(emitFrameErrorEventNT, stream, frameType, errorCode), setImmediate(closeAfterFrameError, self, stream, errorCode);
    }),
    aborted: withStreamFrame((self, stream, error) => {
      if (!self || typeof stream !== "object")
        return;
      abortOnPeerCancel(stream), self.#flushPendingRequests(), process.nextTick(emitStreamErrorNT, self, stream, error, self.#isClosedAndIdle());
    }),
    streamError: withStreamFrame((self, stream, error) => {
      if (!self)
        return;
      if (typeof stream !== "object")
        return self.#maybeDestroy();
      if (error === NGHTTP2_NO_ERROR)
        closeOnResetWithNoError(self, stream);
      self.#flushPendingRequests(), process.nextTick(emitStreamErrorNT, self, stream, error, self.#isClosedAndIdle());
    }),
    streamEnd: withStreamFrame((self, stream, state) => {
      if (!self || typeof stream !== "object")
        return;
      if (state === 7 && stream[kSendingHeaders]) {
        process.nextTick(ClientHttp2Session.#Handlers.streamEnd, self, stream, state);
        return;
      }
      if (state == 6)
        endReadableAtHalfClose(stream);
      else if (state == 7 && stream.readable)
        endInboundHalf(stream), stream.read(0);
      if (state === 7) {
        if (markStreamClosed(stream), self.#flushPendingRequests(), destroyClosedStream(self, stream), self.#isClosedAndIdle())
          if (self.#pendingSettingsCallbacks.length > 0 || self.#pingCallbacks !== null && self.#pingCallbacks.length > 0)
            scheduleSettingsAckGraceNT(self);
          else
            captureHttp2PerfFrameSnapshot(self, self[bunHTTP2Native]), setImmediate(destroySessionInternally, self);
      } else if (state === 5)
        markWritableDone(stream);
    }),
    streamData: withStreamFrame((self, stream, data) => {
      if (!self || typeof stream !== "object" || !data)
        return;
      pushToStream(stream, data);
    }),
    streamHeaders: withStreamFrame((self, stream, headersTuple, flags) => {
      if (!self || typeof stream !== "object" || stream.rstCode || stream.closed)
        return;
      if (self[kTimeout])
        self[kTimeout].refresh();
      let rawheaders = headersTuple[0], headers = headersTuple[1];
      if (self.#strictFieldWhitespaceValidation) {
        let filtered = stripInvalidWhitespaceFields(rawheaders);
        if (filtered !== rawheaders)
          rawheaders = filtered, headers = toHeaderObject(filtered, headersTuple[2] || []);
      }
      let status = stream[bunHTTP2StreamStatus], header_status = headers[HTTP2_HEADER_STATUS], endOfStream = (flags & constants.NGHTTP2_FLAG_END_STREAM) !== 0;
      if (header_status === HTTP_STATUS_CONTINUE)
        stream.emit("continue");
      if ((status & 8 /* StreamResponded */) !== 0) {
        if (endOfStream)
          endInboundHalf(stream);
        stream.emit("trailers", headers, flags, rawheaders);
      } else if (header_status >= 100 && header_status < 200)
        stream.emit("headers", headers, flags, rawheaders);
      else {
        if (stream[bunHTTP2StreamStatus] |= 8 /* StreamResponded */, header_status === 421)
          removeOriginFromSet(self, stream);
        if (onClientStreamFinishChannel.hasSubscribers && !stream.destroyed)
          onClientStreamFinishChannel.publish({ stream, headers, flags });
        if (endOfStream)
          endInboundHalf(stream);
        if (stream[kPush])
          stream.emit("push", headers, flags, rawheaders);
        else {
          let responsePerf = stream[kPerfState];
          if (responsePerf !== void 0 && responsePerf.firstHeader === 0)
            responsePerf.firstHeader = performance.now() - responsePerf.start;
          stream.emit("response", headers, flags, rawheaders);
        }
      }
    }),
    localSettings(self, settings) {
      if (!self)
        return;
      self.#localSettings = settings;
      let acked = self.#pendingSettingsCallbacks.shift(), pingsDrained = self.#pingCallbacks === null || self.#pingCallbacks.length === 0;
      if (self.#pendingSettingsCallbacks.length === 0 && pingsDrained && self[kSettingsAckGraceTimer] !== void 0)
        clearTimeout(self[kSettingsAckGraceTimer]), self[kSettingsAckGraceTimer] = void 0;
      if (self.#isClosedAndIdle() && self.#pendingSettingsCallbacks.length === 0 && pingsDrained && !self.destroyed)
        captureHttp2PerfFrameSnapshot(self, self[bunHTTP2Native]), setImmediate(destroySessionInternally, self);
      onSettingsAck(self, settings, acked);
    },
    remoteSettings(self, settings) {
      if (!self)
        return;
      if (self[kTimeout])
        self[kTimeout].refresh();
      self.#remoteSettings = settings, self.emit("remoteSettings", settings), self.#flushPendingRequests();
    },
    ping(self, payload, isACK) {
      if (!self)
        return;
      if (!isACK) {
        if (self[kTimeout])
          self[kTimeout].refresh();
        self.emit("ping", payload);
      }
      if (isACK) {
        let callbacks = self.#pingCallbacks;
        if (callbacks) {
          let callbackInfo = callbacks.shift();
          if (callbackInfo) {
            let [callback, start] = callbackInfo, rtt = Date.now() - start, stats = self[kPerfStats];
            if (stats !== void 0)
              stats.pingRTT = rtt;
            if (callback(null, rtt, payload), callbacks.length === 0 && self.#pendingSettingsCallbacks.length === 0) {
              if (self[kSettingsAckGraceTimer] !== void 0)
                clearTimeout(self[kSettingsAckGraceTimer]), self[kSettingsAckGraceTimer] = void 0;
              self.#maybeDestroy();
            }
          }
        }
      }
    },
    error(self, errorCode, lastStreamId, opaqueData) {
      if (!self)
        return;
      let error_instance = errorCode === "ERR_HTTP2_TOO_MANY_INVALID_FRAMES" ? $ERR_HTTP2_TOO_MANY_INVALID_FRAMES() : typeof errorCode === "number" && errorCode < 0 ? new NghttpError(errorCode) : sessionErrorFromCode(errorCode);
      self.destroy(error_instance);
    },
    wantTrailers: withStreamFrame((self, stream) => {
      if (!self || typeof stream !== "object")
        return;
      let status = stream[bunHTTP2StreamStatus];
      if ((status & 2 /* WantTrailer */) !== 0)
        return;
      if (stream[bunHTTP2StreamStatus] = status | 2 /* WantTrailer */, stream.listenerCount("wantTrailers") === 0)
        self[bunHTTP2Native]?.noTrailers(stream.id);
      else
        stream.emit("wantTrailers");
    }),
    goaway(self, errorCode, lastStreamId, opaqueData) {
      if (!self)
        return;
      if (self.destroyed)
        return;
      if (self[kGoawayCode] = errorCode, self[kGoawayLastStreamID] = lastStreamId, self[kReceivedGoaway] = !0, self.emit("goaway", errorCode, lastStreamId, opaqueData || Buffer.allocUnsafe(0)), errorCode !== constants.NGHTTP2_NO_ERROR)
        self.#failedByGoaway = !0;
      if (self.#parser?.forEachStream(rejectStreamAboveGoawayLastId.bind(null, lastStreamId)), self.#rejectPendingRequests(), errorCode === constants.NGHTTP2_NO_ERROR)
        if (self.#closed)
          self.#maybeDestroy();
        else
          self.close();
      else if (self.closed && self.#isClosedAndIdle())
        destroySessionInternally(self);
      else
        self.destroy(sessionErrorFromCode(errorCode), constants.NGHTTP2_NO_ERROR);
    },
    end(self, errorCode, lastStreamId, opaqueData) {
      if (!self)
        return;
      destroySessionInternally(self);
    },
    altsvc(self, origin, value, streamId) {
      if (!self)
        return;
      self.emit("altsvc", value, origin, streamId);
    },
    origin(self, origin) {
      if (!self)
        return;
      let socket = self[bunHTTP2Socket];
      if (self.encrypted && socket && origin) {
        let originSet = initOriginSet(self, socket), origins = $isArray(origin) ? origin : [origin];
        for (let i = 0;i < origins.length; i++) {
          if (originSet.size >= self.#maxOriginSetSize) {
            self.destroy($ERR_HTTP2_TOO_MANY_ORIGINS(self.#maxOriginSetSize));
            return;
          }
          originSet.add(origins[i]);
        }
        self.emit("origin", origins);
      }
    },
    write(self, buffer, transportClosed) {
      if (!self)
        return -1;
      let socket = self[bunHTTP2Socket];
      if (transportClosed)
        return writeToClosedTransport(self, socket);
      if (socket && !socket.writableEnded && self.#connected)
        return socket.write(buffer) === !1 ? 0 : 1;
      return -1;
    }
  };
  #onRead(data) {
    if (this[kTimeout])
      this[kTimeout].refresh();
    this.#parser?.read(data);
  }
  get originSet() {
    let socket = this[bunHTTP2Socket];
    if (!this.encrypted || !socket)
      return;
    return Array.from(initOriginSet(this, socket));
  }
  get alpnProtocol() {
    return this.#alpnProtocol;
  }
  #onConnect() {
    let socket = this[bunHTTP2Socket];
    if (!socket)
      return;
    if (this.#connected = !0, socket instanceof TLSSocket) {
      if (socket.alpnProtocol !== "h2") {
        socket.end();
        let error = $ERR_HTTP2_ERROR("h2 is not supported");
        this.emit("error", error);
      }
      this.#alpnProtocol = "h2";
    } else
      this.#alpnProtocol = "h2c";
    let nativeSocket = socket._handle;
    if (nativeSocket)
      this.#parser.setNativeSocket(nativeSocket), this[kDeferWriteCallback] = deferWriteCallbackForSocket(nativeSocket);
    this.#parser.flush();
  }
  #emitConnect(socket, wasConnecting) {
    if (!wasConnecting)
      this.#flushPendingRequests();
    if (this.emit("connect", this, socket), this.#closed && wasConnecting)
      this.#rejectPendingRequests();
    else
      this.#flushPendingRequests();
    if (this.#isClosedAndIdle())
      destroySessionInternally(this);
  }
  #onClose() {
    this[kTransportClosed] = !0, this.#parser?.readHeldInput();
    let parser = this.#parser, err = this.connecting ? $ERR_SOCKET_CLOSED() : null, closedAndIdle = this.#isClosedAndIdle(), unread = unreadClosedStreams(parser);
    if (parser)
      parser.forEachStream(streamCancel), parser.forEachStream(streamSocketClosed), parser.detach(), this.#parser = null;
    if (settleUnreadClosedStreams(unread, err, closedAndIdle, !0), !this.destroyed)
      this.#closeCalled = !0;
    this.#cancelPendingRequests(err, NGHTTP2_NO_ERROR), this.destroy(err, NGHTTP2_NO_ERROR), this[bunHTTP2Socket] = null;
  }
  #onError(error) {
    if (this.#parser?.readHeldInput(), this.destroyed)
      return;
    if (this.#closed) {
      destroySessionInternally(this);
      return;
    }
    if (isEconnresetAfterGoaway(this, error)) {
      destroySessionInternally(this);
      return;
    }
    if (this.listenerCount("error") === 0 && error?.code === "ECONNRESET") {
      destroySessionInternally(this);
      return;
    }
    this.destroy(error);
  }
  #onDrain() {
    let parser = this.#parser;
    if (parser)
      parser.flush(!0);
  }
  get connecting() {
    let socket = this[bunHTTP2Socket];
    if (!socket)
      return !1;
    return socket.connecting || !1;
  }
  get connected() {
    return this[bunHTTP2Socket]?.connecting === !1;
  }
  get destroyed() {
    return this.#destroying || this.#failedByGoaway || this[bunHTTP2Socket] === null;
  }
  get encrypted() {
    return this.#encrypted;
  }
  get closed() {
    return this.#closeCalled;
  }
  get remoteSettings() {
    if (this[bunHTTP2Socket] === null || this.connecting)
      return {};
    return this.#remoteSettings ??= getDefaultSettings();
  }
  get localSettings() {
    if (this[bunHTTP2Socket] === null || this.connecting)
      return {};
    return this.#localSettings ??= getDefaultSettings();
  }
  get pendingSettingsAck() {
    return this.#pendingSettingsCallbacks.length > 0;
  }
  get type() {
    return 1;
  }
  unref() {
    let socket = this[bunHTTP2Socket];
    if (typeof socket?.unref === "function")
      return socket.unref();
  }
  ref() {
    let socket = this[bunHTTP2Socket];
    if (typeof socket?.ref === "function")
      return socket.ref();
  }
  setNextStreamID(id) {
    if (this.destroyed)
      throw $ERR_HTTP2_INVALID_SESSION();
    if (validateNumber(id, "id"), id <= 0 || id > kMaxStreams)
      throw $ERR_OUT_OF_RANGE("id", `> 0 and <= ${kMaxStreams}`, id);
    this.#parser?.setNextStreamID(id);
  }
  setTimeout(msecs, callback) {
    return setIdleTimeout.call(this, msecs, callback, this, sessionTimerExpired);
  }
  ping(payload, callback) {
    if (this.destroyed)
      throw $ERR_HTTP2_INVALID_SESSION();
    if (typeof payload === "function")
      callback = payload, payload = void 0;
    if (payload) {
      if (validateBuffer(payload, "payload"), payload.byteLength !== 8)
        throw $ERR_HTTP2_PING_LENGTH();
    }
    validateFunction(callback, "callback");
    let cb = makeHttp2Ping(callback), parser = this.#parser;
    if (!parser || !this[bunHTTP2Socket])
      return process.nextTick(cb, $ERR_HTTP2_PING_CANCEL(), 0, payload), !1;
    if (parser.ping(payload || kEmptyPingPayload, this.#pingCallbacks ??= [], [cb, Date.now()]) === !1)
      return process.nextTick(cb, $ERR_HTTP2_PING_CANCEL(), 0, payload), !1;
    return !0;
  }
  setLocalWindowSize(windowSize) {
    if (this.destroyed)
      throw $ERR_HTTP2_INVALID_SESSION();
    return validateWindowSize(windowSize), this.#parser?.setLocalWindowSize?.(windowSize);
  }
  get socket() {
    if (!this[bunHTTP2Socket])
      return;
    if (this.#socket_proxy)
      return this.#socket_proxy;
    return this.#socket_proxy = new Proxy(this, proxySocketHandler), this.#socket_proxy;
  }
  get state() {
    return this.#parser?.getCurrentState() ?? {};
  }
  settings(settings, callback) {
    if (this.destroyed)
      throw $ERR_HTTP2_INVALID_SESSION();
    if (settings === void 0)
      settings = {};
    if (validateSettings(settings), callback)
      validateFunction(callback, "callback");
    if (this.#pendingSettingsCallbacks.length >= this.#maxOutstandingSettings) {
      this.destroy($ERR_HTTP2_MAX_PENDING_SETTINGS_ACK(), constants.NGHTTP2_INTERNAL_ERROR);
      return;
    }
    submitSettings(this, this.#parser, this.#pendingSettingsCallbacks, settings, callback);
  }
  constructor(url, options, listener) {
    super();
    if (typeof options === "function")
      listener = options, options = void 0;
    assertIsObject(options, "options"), options = { ...options };
    let { maxOriginSetSize } = options;
    if (maxOriginSetSize != null)
      validateNumber(maxOriginSetSize, "options.maxOriginSetSize", 0), this.#maxOriginSetSize = maxOriginSetSize;
    if (assertIsArray(options.remoteCustomSettings, "options.remoteCustomSettings"), options.remoteCustomSettings) {
      if (options.remoteCustomSettings = [...options.remoteCustomSettings], options.remoteCustomSettings.length > MAX_ADDITIONAL_SETTINGS)
        throw $ERR_HTTP2_TOO_MANY_CUSTOM_SETTINGS();
    }
    if (options.strictSingleValueFields !== void 0)
      validateBoolean(options.strictSingleValueFields, "options.strictSingleValueFields");
    else
      options.strictSingleValueFields = !0;
    if (typeof url === "string")
      url = new URL(url);
    if (assertIsObject(url, "authority", ["string", "Object", "URL"]), options.maxReservedRemoteStreams !== void 0)
      this.#maxReservedRemoteStreams = options.maxReservedRemoteStreams;
    if (options.strictFieldWhitespaceValidation === !1)
      this.#strictFieldWhitespaceValidation = !1;
    let protocol = url.protocol || options?.protocol || "https:";
    this.#defaultScheme = StringPrototypeSlice.call(protocol, 0, -1);
    let port = url.port ? parseInt(url.port, 10) : protocol === "http:" ? 80 : 443, host = "localhost";
    if (url.hostname) {
      if (host = url.hostname, host[0] === "[")
        host = host.slice(1, -1);
    } else if (url.host)
      host = url.host;
    let authorityHost = typeof options?.servername === "string" && options.servername !== "" ? options.servername : host;
    {
      let needsBrackets = StringPrototypeIncludes.call(authorityHost, ":") && !StringPrototypeStartsWith.call(authorityHost, "[");
      this.#authority = needsBrackets ? `[${authorityHost}]:${port}` : `${authorityHost}:${port}`;
    }
    let constructorThrew = !1;
    function onConnect() {
      if (constructorThrew)
        return;
      if (this.#parser === void 0) {
        process.nextTick(onConnect.bind(this));
        return;
      }
      try {
        this.#onConnect();
      } catch (e) {
        this.destroy(e);
      }
      if (connectOnNextTick)
        this.#emitConnect(socket, !1);
      else
        process.nextTick(() => this.#emitConnect(socket, !0));
    }
    let socket;
    if (typeof options?.maxOutstandingSettings === "number")
      this.#maxOutstandingSettings = Math.max(1, options.maxOutstandingSettings);
    let connectOnNextTick = !1;
    if (typeof options?.createConnection === "function")
      if (socket = options.createConnection(url, options), this[bunHTTP2Socket] = socket, socket.connecting || socket.secureConnecting) {
        let connectEvent = socket instanceof tls.TLSSocket ? "secureConnect" : "connect";
        socket.once(connectEvent, onConnect.bind(this));
      } else
        connectOnNextTick = !0;
    else {
      if (protocol === "https:")
        initializeOptions(options);
      socket = connectWithProtocol(protocol, options ? {
        host,
        port: String(port),
        ALPNProtocols: ["h2"],
        ...options
      } : {
        host,
        port: String(port),
        ALPNProtocols: ["h2"]
      }, onConnect.bind(this)), this[bunHTTP2Socket] = socket;
    }
    this.#encrypted = socket instanceof TLSSocket;
    let nativeSocket = socket._handle;
    this[kDeferWriteCallback] = deferWriteCallbackForSocket(nativeSocket);
    try {
      let nativeSettings = nativeSessionSettings(options);
      this.#localSettings = initialLocalSettings(nativeSettings), this.#parser = new H2FrameParser({
        context: this,
        settings: nativeSettings,
        handlers: ClientHttp2Session.#Handlers
      });
    } catch (e) {
      throw constructorThrew = !0, this[bunHTTP2Socket] = null, socket.destroy(), e;
    }
    if (socket.on("data", this.#onRead.bind(this)), socket.resume(), socket.on("drain", this.#onDrain.bind(this)), socket.on("close", this.#onClose.bind(this)), socket.on("error", this.#onError.bind(this)), closeDuplexTransportOnEnd(socket), initHttp2SessionPerf(this, "client"), connectOnNextTick)
      process.nextTick(onConnect.bind(this));
    if (typeof listener === "function")
      this.once("connect", listener);
  }
  close(callback) {
    if (this.#closed || this.destroyed)
      return;
    if (this.#closed = !0, this.#closeCalled = !0, typeof callback === "function")
      this.once("close", callback);
    this.goaway(), this[kGoawaySent] = !0, this.#parser?.flush?.(), this.#maybeDestroy();
  }
  #maybeDestroy() {
    if (!this.#closed || this.#destroying || this.destroyed)
      return;
    if (!this.#isClosedAndIdle() || this.#pendingRequests !== null && this.#pendingRequests.size > 0)
      return;
    if (this.#pendingSettingsCallbacks.length > 0 || this.#pingCallbacks !== null && this.#pingCallbacks.length > 0)
      scheduleSettingsAckGraceNT(this);
    else
      captureHttp2PerfFrameSnapshot(this, this.#parser), setImmediate(destroySessionInternally, this);
  }
  [kRemoveQueuedRequest](req) {
    if (req[kQueuedRequest] = void 0, this.#pendingRequests?.delete(req))
      this.#maybeDestroy();
  }
  [kCancelQueuedRequest](req) {
    if (!this.#connected || req[kQueuedRequest] === void 0)
      return !1;
    return scheduleDestroyIfNotDestroyed(req), this[kRemoveQueuedRequest](req), !0;
  }
  #rejectPendingRequests() {
    let pendingRequests = this.#pendingRequests;
    if (pendingRequests === null)
      return;
    this.#pendingRequests = null;
    for (let req of pendingRequests)
      runInFrame(req[bunHTTP2AsyncContextFrame], streamRejectedByGoawaySession, void 0, req);
  }
  #cancelPendingRequests(error, code) {
    let pendingRequests = this.#pendingRequests;
    if (this.#pendingRequests = null, pendingRequests === null || pendingRequests.size === 0)
      return;
    let cancelError = createPendingStreamCancelError(error), sessionCode = this[kGoawayCode] || code;
    for (let req of pendingRequests)
      if (!req.destroyed) {
        if (sessionCode && !req.rstCode)
          req.rstCode = sessionCode;
        req.destroy(cancelError);
      }
  }
  destroy(error, code) {
    if (this.#destroying)
      return;
    let socket = this[bunHTTP2Socket];
    if (this.#closed && !this.#connected && !this.#parser)
      return;
    this.#destroying = !0, emitHttp2SessionPerf(this, this.#parser, socket);
    let destroysSocket = !1;
    try {
      if (this[kTimeout])
        clearTimeout(this[kTimeout]), this[kTimeout] = null;
      if (cancelPendingPings(this.#pingCallbacks), this.#pingCallbacks = null, error === void 0)
        code = void 0;
      else if (typeof error === "number")
        code = error, error = code !== constants.NGHTTP2_NO_ERROR ? $ERR_HTTP2_SESSION_ERROR(code) : void 0;
      if (code === void 0 && error != null)
        code = constants.NGHTTP2_INTERNAL_ERROR;
      if (error)
        this[kSessionDestroyError] = error;
      let endsGracefulClose = this[kInternalDestroy] === !0 && this.#isClosedAndIdle(), unread = unreadClosedStreams(this.#parser);
      if (this.#closed = !0, this.#cancelPendingRequests(error, code), socket && (!this[kGoawaySent] || code))
        sendGoaway(this, code || constants.NGHTTP2_NO_ERROR, 0);
      let parser = this.#parser;
      if (parser) {
        if (this[kSessionDestroyError] == null && error == null)
          this[kSessionDestroyError] = createPendingStreamCancelError();
        let streamRstCode = this[kGoawayCode] || (code !== void 0 ? code : constants.NGHTTP2_CANCEL);
        if (typeof streamRstCode === "number")
          this.#streamRstCode = streamRstCode, parser.forEachStream(FunctionPrototypeBind.call(cancelStreamForSessionDestroy, void 0, this, streamRstCode));
        this[bunHTTP2SessionTeardownFrame] = $getAsyncContext();
        try {
          parser.emitErrorToAllStreams(streamRstCode);
        } finally {
          this[bunHTTP2SessionTeardownFrame] = kNoSessionTeardown;
        }
        this.#parser = null, parser.detach(!error && this.#closeCalled);
      }
      if (settleUnreadClosedStreams(unread, error, endsGracefulClose, !socket || socket.destroyed), this.#connected = !1, socket)
        if (destroysSocket = !!error || !this.#closeCalled, destroysSocket)
          endThenDestroySessionSocket(socket, error);
        else
          socket.resume(), socket.end();
    } catch (e) {
      throw this.#destroying = !1, e;
    }
    this.#parser = null, this[kAwaitedUnreadStreams] = null, this[bunHTTP2Socket] = null, this.#pendingSettingsCallbacks.fill(null);
    let asyncFrame = this[bunHTTP2AsyncContextFrame];
    if (this[bunHTTP2AsyncContextFrame] = void 0, error)
      runInFrame(asyncFrame, this.emit, this, "error", error);
    if (destroysSocket && socket instanceof net.Socket && !socket.destroyed)
      socket.once("close", FunctionPrototypeBind.call(emitSessionCloseNT, void 0, this, asyncFrame));
    else
      process.nextTick(emitSessionCloseNT, this, asyncFrame);
  }
  request(headers, options) {
    let allocated = !1;
    try {
      if (options !== void 0) {
        if (options.endStream !== void 0)
          validateBoolean(options.endStream, "options.endStream");
        if (options.parent !== void 0)
          validateNumber(options.parent, "options.parent", 0);
        if (options.exclusive !== void 0)
          validateBoolean(options.exclusive, "options.exclusive");
        if (options.silent !== void 0)
          validateBoolean(options.silent, "options.silent");
      }
      if (!this.destroyed && (this[kReceivedGoaway] || this.closed)) {
        let err = Error("New streams cannot be created after receiving a GOAWAY");
        throw err.code = "ERR_HTTP2_GOAWAY_SESSION", err;
      }
      let rawHeadersList = null;
      if (headers == null)
        headers = {};
      else if ($isArray(headers)) {
        let raw = headers, method, scheme, authority, path, protocol;
        for (let i = 0;i < raw.length; i += 2) {
          let key = raw[i];
          if (typeof key !== "string" || key.charCodeAt(0) !== 58)
            continue;
          let lowered = key.toLowerCase(), value = raw[i + 1];
          if (lowered === HTTP2_HEADER_METHOD)
            method = value;
          else if (lowered === HTTP2_HEADER_SCHEME)
            scheme = value;
          else if (lowered === HTTP2_HEADER_AUTHORITY)
            authority = value;
          else if (lowered === HTTP2_HEADER_PATH)
            path = value;
          else if (lowered === HTTP2_HEADER_PROTOCOL)
            protocol = value;
        }
        let additionalPseudoHeaders = [];
        if (method === void 0)
          method = HTTP2_METHOD_GET, additionalPseudoHeaders.push(HTTP2_HEADER_METHOD, method);
        if (method !== HTTP2_METHOD_CONNECT || protocol !== void 0) {
          let rawHasHost = !1;
          for (let i = 0;i < raw.length; i += 2)
            if (typeof raw[i] === "string" && raw[i].toLowerCase() === HTTP2_HEADER_HOST) {
              rawHasHost = !0;
              break;
            }
          if (authority === void 0 && !rawHasHost)
            authority = this.#authority, additionalPseudoHeaders.push(HTTP2_HEADER_AUTHORITY, authority);
          if (scheme === void 0)
            scheme = this.#defaultScheme, additionalPseudoHeaders.push(HTTP2_HEADER_SCHEME, scheme);
          if (path === void 0)
            additionalPseudoHeaders.push(HTTP2_HEADER_PATH, "/");
        } else {
          if (authority === void 0)
            throw $ERR_HTTP2_CONNECT_AUTHORITY();
          if (scheme !== void 0)
            throw $ERR_HTTP2_CONNECT_SCHEME();
          if (path !== void 0)
            throw $ERR_HTTP2_CONNECT_PATH();
        }
        rawHeadersList = additionalPseudoHeaders.length ? additionalPseudoHeaders.concat(raw) : raw;
        let headersObject = headerListToObject(rawHeadersList);
        if (raw[sensitiveHeaders] !== void 0)
          headersObject[sensitiveHeaders] = raw[sensitiveHeaders];
        headers = headersObject;
      } else if (!$isObject(headers))
        throw $ERR_INVALID_ARG_TYPE("headers", "object", headers);
      else
        headers = { ...headers };
      if ($isObject(options))
        options = { ...options };
      if ($isObject(options) && "weight" in options) {
        if (!priorityWeightDeprecationWarned)
          priorityWeightDeprecationWarned = !0, process.emitWarning("Priority signaling has been deprecated as of RFC 9113.", "DeprecationWarning", "DEP0194");
      }
      let sensitives = headers[sensitiveHeaders];
      if (sensitives !== void 0 && !$isArray(sensitives))
        throw $ERR_INVALID_ARG_VALUE("headers[http2.neverIndex]", sensitives);
      let sensitiveNames = buildSensitiveNames(headers, sensitives);
      if (assertNoConnectionHeaders(headers), sensitives !== void 0)
        headers[sensitiveHeaders] = sensitives;
      if (headers[":method"] === HTTP2_METHOD_CONNECT && headers[":protocol"] === void 0) {
        if (!headers[":authority"])
          throw $ERR_HTTP2_CONNECT_AUTHORITY();
        if (headers[":scheme"] !== void 0)
          throw $ERR_HTTP2_CONNECT_SCHEME();
        if (headers[":path"] !== void 0)
          throw $ERR_HTTP2_CONNECT_PATH();
      }
      let method = headers[":method"];
      if (!method)
        method = "GET", headers[":method"] = method;
      let authority = headers[":authority"];
      if (!authority) {
        if (authority = this.#authority, !headers.host)
          headers[":authority"] = authority;
      }
      if (method !== HTTP2_METHOD_CONNECT || headers[":protocol"] !== void 0) {
        if (!headers[":scheme"])
          headers[":scheme"] = this.#defaultScheme;
        if (headers[":path"] == null)
          headers[":path"] = "/";
      }
      if (this.destroyed) {
        let req = new ClientHttp2Stream(void 0, this, headers);
        return process.nextTick(destroyWithInvalidSessionNT, req), publishClientStreamCreated(req, headers), req;
      }
      let rejectContentLengthOnNoPayload = !1;
      if (NoPayloadMethods.has(method.toUpperCase())) {
        if (!options || !$isObject(options))
          options = { endStream: !0 };
        else if (options.endStream === void 0)
          options = { ...options, endStream: !0 };
        if (options.endStream) {
          for (let key of Object.keys(headers))
            if (key.toLowerCase() === "content-length") {
              let value = headers[key];
              if (value !== void 0 && String(value) !== "0") {
                rejectContentLengthOnNoPayload = !0;
                break;
              }
            }
        }
      }
      {
        let path = headers[":path"];
        if (typeof path === "string")
          for (let i = 0;i < path.length; i++) {
            let c = path.charCodeAt(i);
            if (c <= 32 || c === 127) {
              let req = new ClientHttp2Stream(void 0, this, headers);
              return req.authority = authority, req[kHeadRequest] = method === HTTP2_METHOD_HEAD, process.nextTick(rejectRequestNT, this, req), process.nextTick(emitEventNT, req, "ready"), publishClientStreamCreated(req, headers), req;
            }
          }
      }
      if (rejectContentLengthOnNoPayload) {
        let req = new ClientHttp2Stream(void 0, this, headers);
        return req.authority = authority, req[kHeadRequest] = method === HTTP2_METHOD_HEAD, process.nextTick(rejectRequestNT, this, req), process.nextTick(emitEventNT, req, "ready"), publishClientStreamCreated(req, headers), req;
      }
      let signal;
      if ($isObject(options) && options.signal) {
        if (signal = options.signal, validateAbortSignal(signal, "options.signal"), signal.aborted) {
          let req = new ClientHttp2Stream(void 0, this, headers);
          if (options.endStream)
            req.end();
          return publishClientStreamCreated(req, headers), req.destroy($makeAbortError(void 0, { cause: signal.reason })), req;
        }
      }
      let wireHeaders = stringifyFields(rawHeadersList !== null ? rawHeadersList : headers), parser = this.#parser;
      if (!parser || this.destroyed) {
        let req = new ClientHttp2Stream(void 0, this, headers);
        return process.nextTick(destroyWithInvalidSessionNT, req), publishClientStreamCreated(req, headers), req;
      }
      let stream_id = this.#connected && (this.#pendingRequests === null || this.#pendingRequests.size === 0) ? parser.getNextStream() : 0, refused = this.destroyed || this.closed || this[kReceivedGoaway];
      if (stream_id === 0 || refused) {
        if (stream_id > 0)
          parser.setStreamContext(stream_id, void 0);
        parser.validateRequest(wireHeaders);
        let req = new ClientHttp2Stream(void 0, this, headers);
        if (req.authority = authority, req[kHeadRequest] = method === HTTP2_METHOD_HEAD, !refused)
          req[kQueuedRequest] = {
            headers,
            wireHeaders,
            sensitiveNames,
            options
          }, (this.#pendingRequests ??= new SafeSet).add(req);
        else if (this[kReceivedGoaway] || !this.destroyed)
          process.nextTick(streamRejectedByGoawaySession, req);
        else {
          let error = this[kSessionDestroyError] ?? createPendingStreamCancelError();
          process.nextTick(destroyUnsentRequestNT, req, error, this.#streamRstCode);
        }
        return req.cork(), process.nextTick(uncorkNT, req), setupRequestEndAndSignal(req, options, signal), publishClientStreamCreated(req, headers), req;
      }
      if (stream_id < 0) {
        let req = new ClientHttp2Stream(void 0, this, headers);
        return process.nextTick(emitOutofStreamErrorNT, req), publishClientStreamCreated(req, headers), req;
      }
      let req = new ClientHttp2Stream(stream_id, this, headers);
      return req.authority = authority, req[kHeadRequest] = method === HTTP2_METHOD_HEAD, allocated = !0, parser.request(stream_id, req, wireHeaders, sensitiveNames, options), allocated = !1, req.cork(), process.nextTick(uncorkNT, req), publishClientStreamCreated(req, headers), publishClientStreamStart(req, headers), setupRequestEndAndSignal(req, options, signal), process.nextTick(emitEventNT, req, "ready"), req;
    } catch (e) {
      if (allocated) {
        if (this.#flushPendingRequests(), this.#isClosedAndIdle())
          setImmediate(destroySessionInternally, this);
      }
      throw e;
    }
  }
  #isClosedAndIdle() {
    return this.#closed && !this.#parser?.hasOpenStreams();
  }
  #flushPendingRequests() {
    let queue = this.#pendingRequests;
    if (queue === null || queue.size === 0)
      return;
    for (let req of queue) {
      let queued = req[kQueuedRequest];
      if (queued === void 0)
        continue;
      let parser = this.#parser;
      if (this.destroyed || !parser) {
        req.rstCode = constants.NGHTTP2_CANCEL, req.destroy();
        continue;
      }
      let stream_id = parser.getNextStream();
      if (stream_id === 0)
        break;
      if (req[kQueuedRequest] === void 0) {
        if (stream_id > 0)
          parser.setStreamContext(stream_id, void 0);
        continue;
      }
      queue.delete(req), req[kQueuedRequest] = void 0, runInFrame(req[bunHTTP2AsyncContextFrame], this.#submitQueuedRequest, this, parser, req, stream_id, queued);
    }
    this.#maybeDestroy();
  }
  #submitQueuedRequest(parser, req, stream_id, { headers, wireHeaders, sensitiveNames, options }) {
    if (stream_id < 0) {
      process.nextTick(emitOutofStreamErrorNT, req);
      return;
    }
    req[kSetStreamId](stream_id);
    try {
      if (typeof options > "u")
        parser.request(stream_id, req, wireHeaders, sensitiveNames);
      else
        parser.request(stream_id, req, wireHeaders, sensitiveNames, options);
    } catch (err) {
      if (!req.destroyed)
        req.destroy(err);
      return;
    }
    startQueuedRequest(req, headers);
  }
  static connect(url, options, listener) {
    return new ClientHttp2Session(url, options, listener);
  }
  get [bunHTTP2Native]() {
    return this.#parser;
  }
}
function connect(url, options, listener) {
  return ClientHttp2Session.connect(url, options, listener);
}
function setupCompat(ev) {
  if (ev === "request") {
    this.removeListener("newListener", setupCompat);
    let options = this[bunSocketServerOptions], ServerRequest = options?.Http2ServerRequest || Http2ServerRequest, ServerResponse = options?.Http2ServerResponse || Http2ServerResponse;
    this.on("stream", FunctionPrototypeBind.call(onServerStream, this, ServerRequest, ServerResponse));
  }
}
function sessionOnError(error) {
  this[kServer]?.emit("sessionError", error, this);
}
function sessionOnTimeout() {
  if (this.destroyed || this.closed)
    return;
  if (!this[kServer].emit("timeout", this))
    destroySessionInternally(this);
}
function closeAllSessions(server) {
  let sessions = server[kSessions];
  if (sessions.size > 0)
    for (let session of sessions)
      session.close();
}
function connectionListener(socket) {
  let options = this[bunSocketServerOptions] || {};
  if (socket.alpnProtocol === !1 || socket.alpnProtocol === "http/1.1") {
    if (options.allowHTTP1 === !0)
      return require("_http_server")._connectionListener.call(this, socket);
    if (!this.emit("unknownProtocol", socket)) {
      let timer = setTimeout(() => {
        if (!socket.destroyed)
          socket.destroy();
      }, options.unknownProtocolTimeout);
      timer.unref(), socket.once("close", () => clearTimeout(timer)), socket.end("HTTP/1.0 403 Forbidden\r\nContent-Type: text/plain\r\n\r\nMissing ALPN Protocol, expected `h2` to be available.\nIf this is a HTTP request: The server was not configured with the `allowHTTP1` option or a listener for the `unknownProtocol` event.\n");
    }
    return;
  }
  let session = new ServerHttp2Session(socket, options, this);
  session.on("error", sessionOnError);
  let timeout = this.timeout;
  if (timeout)
    session.setTimeout(timeout, sessionOnTimeout);
  if (this.emit("session", session), options.origins && $isArray(options.origins))
    try {
      session.origin(...options.origins);
    } catch (e) {
      session.emit("frameError", HTTP2_HEADER_ORIGIN, e, 0);
    }
}
function initializeOptions(options) {
  if (assertIsObject(options, "options"), options = { ...options }, assertIsObject(options.settings, "options.settings"), options.settings = { ...options.settings }, assertIsArray(options.remoteCustomSettings, "options.remoteCustomSettings"), options.remoteCustomSettings) {
    if (options.remoteCustomSettings = [...options.remoteCustomSettings], options.remoteCustomSettings.length > MAX_ADDITIONAL_SETTINGS)
      throw $ERR_HTTP2_TOO_MANY_CUSTOM_SETTINGS();
  }
  if (options.strictSingleValueFields !== void 0)
    validateBoolean(options.strictSingleValueFields, "options.strictSingleValueFields");
  if (options.maxSessionInvalidFrames !== void 0)
    validateUint32(options.maxSessionInvalidFrames, "options.maxSessionInvalidFrames");
  if (options.maxSessionRejectedStreams !== void 0)
    validateUint32(options.maxSessionRejectedStreams, "options.maxSessionRejectedStreams");
  if (options.unknownProtocolTimeout !== void 0)
    validateUint32(options.unknownProtocolTimeout, "options.unknownProtocolTimeout");
  else
    options.unknownProtocolTimeout = 1e4;
  if (options.http1Options = { ...options.http1Options }, options.Http1IncomingMessage !== void 0)
    options.http1Options.IncomingMessage ??= options.Http1IncomingMessage;
  if (options.Http1ServerResponse !== void 0)
    options.http1Options.ServerResponse ??= options.Http1ServerResponse;
  return options.Http2ServerRequest ||= Http2ServerRequest, options.Http2ServerResponse ||= Http2ServerResponse, options;
}

class Http2Server extends net.Server {
  timeout = 0;
  [kSessions] = new SafeSet;
  constructor(options, onRequestHandler) {
    if (typeof options === "function")
      onRequestHandler = options, options = {};
    options = initializeOptions(options);
    super(options);
    if (this[kSessions] = new SafeSet, this[kOptions] = { settings: options.settings || {} }, this.setMaxListeners(0), this.on("connection", connectionListener), this.on("newListener", setupCompat), typeof onRequestHandler === "function")
      this.on("request", onRequestHandler);
  }
  setTimeout(ms, callback) {
    if (callback !== void 0 && typeof callback !== "function")
      throw $ERR_INVALID_ARG_TYPE("callback", "function", callback);
    if (this.timeout = ms, typeof callback === "function")
      this.on("timeout", callback);
    return this;
  }
  updateSettings(settings) {
    validateSettings(settings);
    let options = this[bunSocketServerOptions];
    if (options)
      options.settings = { ...options.settings, ...settings };
    this[kOptions].settings = { ...this[kOptions].settings, ...settings };
  }
  close(callback) {
    super.close(callback), closeAllSessions(this);
  }
}
Http2Server.prototype[EventEmitter.captureRejectionSymbol] = function(err, event, ...args) {
  switch (event) {
    case "stream": {
      let { 0: stream } = args;
      if (stream.sentHeaders)
        stream.destroy(err);
      else
        stream.respond({ [HTTP2_HEADER_STATUS]: 500 }), stream.end();
      break;
    }
    case "request": {
      let { 1: res } = args;
      if (!res.headersSent && !res.finished) {
        for (let name of res.getHeaderNames())
          res.removeHeader(name);
        res.statusCode = 500, res.end(STATUS_CODES[500]);
      } else
        res.destroy();
      break;
    }
    default:
      net.Server.prototype[EventEmitter.captureRejectionSymbol].call(this, err, event, ...args);
  }
};
function onErrorSecureServerSession(err, socket) {
  if (!this.emit("clientError", err, socket)) {
    if (!socket.destroyed)
      socket.destroy();
  }
}
function emitFrameErrorEventNT(stream, frameType, errorCode) {
  stream.emit("frameError", frameType, errorCode, stream.id);
}
function closeAfterFrameError(session, stream, code) {
  stream.close(code), session.close();
}
var kNumericHTTP1Options = [
  "keepAliveTimeout",
  "keepAliveTimeoutBuffer",
  "headersTimeout",
  "requestTimeout",
  "connectionsCheckingInterval",
  "maxHeaderSize"
];

class Http2SecureServer extends tls.Server {
  timeout = 0;
  [kSessions] = new SafeSet;
  constructor(options, onRequestHandler) {
    if (options = initializeOptions(options), !options.ALPNCallback) {
      if (options.ALPNProtocols = ["h2"], options.allowHTTP1 === !0)
        options.ALPNProtocols.push("http/1.1");
    }
    super(options, connectionListener);
    if (this[kSessions] = new SafeSet, this[kOptions] = { settings: options.settings }, this.setMaxListeners(0), this.on("newListener", setupCompat), options.allowHTTP1 === !0) {
      let { storeHTTPOptions, setupConnectionsTracking } = require("_http_server"), http1Options = { ...options, ...options.http1Options };
      for (let name of kNumericHTTP1Options) {
        let value = http1Options[name];
        if (typeof value === "string" && value.trim() !== "" && Number.isFinite(+value))
          http1Options[name] = +value;
      }
      let { insecureHTTPParser } = http1Options;
      if (typeof insecureHTTPParser === "number")
        http1Options.insecureHTTPParser = insecureHTTPParser !== 0;
      storeHTTPOptions.call(this, http1Options), this.maxHeadersCount = http1Options.maxHeadersCount ?? null, this.maxRequestsPerSocket = http1Options.maxRequestsPerSocket ?? 0, this.on("listening", setupConnectionsTracking);
    }
    if (typeof onRequestHandler === "function")
      this.on("request", onRequestHandler);
    this.on("tlsClientError", onErrorSecureServerSession);
  }
  setTimeout(ms, callback) {
    if (callback !== void 0 && typeof callback !== "function")
      throw $ERR_INVALID_ARG_TYPE("callback", "function", callback);
    if (this.timeout = ms, typeof callback === "function")
      this.on("timeout", callback);
    return this;
  }
  updateSettings(settings) {
    validateSettings(settings);
    let options = this[bunSocketServerOptions];
    if (options)
      options.settings = { ...options.settings, ...settings };
    this[kOptions].settings = { ...this[kOptions].settings, ...settings };
  }
  close(callback) {
    if (super.close(callback), this[bunSocketServerOptions]?.allowHTTP1 === !0)
      require("_http_server").httpServerPreClose(this);
    closeAllSessions(this);
  }
  closeIdleConnections() {
    if (this[bunSocketServerOptions]?.allowHTTP1 === !0)
      require("_http_server").Server.prototype.closeIdleConnections.call(this);
  }
}
function createServer(options, onRequestHandler) {
  return new Http2Server(options, onRequestHandler);
}
function createSecureServer(options, onRequestHandler) {
  return new Http2SecureServer(options, onRequestHandler);
}
function performServerHandshake(socket, options = {}) {
  return options = initializeOptions(options), new ServerHttp2Session(socket, options, void 0);
}
function getDefaultSettings() {
  return getUnpackedSettings();
}
Object.defineProperty(connect, promisify.custom, {
  __proto__: null,
  value: function(authority, options) {
    let { promise, resolve, reject } = Promise.withResolvers();
    try {
      let server = connect(authority, options, () => (server.removeListener("error", reject), resolve(server)));
      server.once("error", reject);
    } catch (e) {
      reject(e);
    }
    return promise;
  }
});
var in_default = {
  constants,
  createServer,
  createSecureServer,
  getDefaultSettings,
  getPackedSettings,
  getUnpackedSettings,
  performServerHandshake,
  sensitiveHeaders,
  Http2ServerRequest,
  Http2ServerResponse,
  connect,
  ClientHttp2Session,
  [Symbol.for("::bunhttp2internals::")]: {
    core: {
      Http2Session,
      ServerHttp2Session,
      ClientHttp2Session,
      Http2Stream,
      ServerHttp2Stream,
      ClientHttp2Stream
    },
    util: {
      assertIsObject,
      assertIsArray,
      assertWithinRange,
      assertValidPseudoHeader,
      sessionName,
      NghttpError
    }
  }
};
module.exports = in_default;

// From src/js/node/http2.ts:
/*
 * Portions of this code are derived from the Node.js project (https://nodejs.org/),
 * originally developed by Node.js contributors and Joyent, Inc.
 *
 * Copyright Node.js contributors. All rights reserved.
 * Copyright Joyent, Inc. and other Node contributors. All rights reserved.
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in
 * all copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
 * THE SOFTWARE.
 *
 * Modifications were made to the original code.
 */
//
// nghttp2_strerror() messages for the codes the runtime/test-suite surface; everything else uses
// nghttp2's default branch ("Unknown error code").
// https://github.com/nghttp2/nghttp2/blob/master/lib/nghttp2_helper.c (nghttp2_strerror)

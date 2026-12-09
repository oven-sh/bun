// From Bun's src/js/node/_http_outgoing by tools/port-node.ts
"use strict";
const { $ERR_HTTP_BODY_NOT_ALLOWED, $ERR_HTTP_CONTENT_LENGTH_MISMATCH, $ERR_HTTP_HEADERS_SENT, $ERR_HTTP_INVALID_HEADER_VALUE, $ERR_HTTP_TRAILER_INVALID, $ERR_INVALID_ARG_TYPE, $ERR_INVALID_ARG_VALUE, $ERR_INVALID_CHAR, $ERR_METHOD_NOT_IMPLEMENTED, $ERR_STREAM_ALREADY_FINISHED, $ERR_STREAM_CANNOT_PIPE, $ERR_STREAM_DESTROYED, $ERR_STREAM_NULL_VALUES, $ERR_STREAM_WRITE_AFTER_END, $toClass } = require("internal/net-natives");
var { Stream } = require("internal/bun/stream"), { validateString } = require("internal/bun/validators"), { isUint8Array } = require("util/types"), { deprecate } = require("internal/bun/util/deprecate"), { getDefaultHighWaterMark } = require("internal/bun/streams/state"), {
  kOutHeaders,
  kNeedDrain,
  kFailHeldWrites,
  kFinishesWithoutLastWrite,
  utcDate,
  RE_CONN_CLOSE
} = require("internal/bun/http"), {
  validateHeaderName,
  validateHeaderValue,
  _checkInvalidHeaderChar: checkInvalidHeaderChar,
  chunkExpression: RE_TE_CHUNKED,
  isLenient
} = require("_http_common"), EE = require("events"), { defineProperty: ObjectDefineProperty, keys: ObjectKeys, values: ObjectValues, hasOwn: ObjectHasOwn } = Object, ArrayIsArray = Array.isArray, MathFloor = Math.floor, commonLowercasedHeaders = { __proto__: null };
for (let name of [
  "accept",
  "accept-encoding",
  "accept-language",
  "accept-ranges",
  "access-control-allow-origin",
  "age",
  "cache-control",
  "connection",
  "content-disposition",
  "content-encoding",
  "content-language",
  "content-length",
  "content-range",
  "content-type",
  "cookie",
  "date",
  "etag",
  "expires",
  "host",
  "last-modified",
  "location",
  "pragma",
  "server",
  "set-cookie",
  "transfer-encoding",
  "user-agent",
  "vary",
  "x-content-type-options",
  "x-forwarded-for",
  "x-powered-by",
  "x-requested-with"
]) {
  commonLowercasedHeaders[name] = name;
  let titled = "";
  for (let part of name.split("-"))
    titled += (titled ? "-" : "") + part.charAt(0).toUpperCase() + part.slice(1);
  commonLowercasedHeaders[titled] = name, validateHeaderName(name), validateHeaderName(titled);
}
commonLowercasedHeaders.ETag = "etag";
commonLowercasedHeaders.etag = "etag";
validateHeaderName("ETag");
function lowercaseHeaderName(name) {
  let known = commonLowercasedHeaders[name];
  return known !== void 0 ? known : name.toLowerCase();
}
var kMaxValidatedHeaderNames = 256, kMaxValidatedHeaderNameLength = 64, validatedHeaderNames = { __proto__: null }, validatedHeaderNameCount = 0;
function validatedLowercaseHeaderName(name) {
  if (typeof name === "string") {
    let known = commonLowercasedHeaders[name] ?? validatedHeaderNames[name];
    if (known !== void 0)
      return known;
  }
  validateHeaderName(name);
  let lowercased = name.toLowerCase();
  if (name.length <= kMaxValidatedHeaderNameLength) {
    if (validatedHeaderNameCount === kMaxValidatedHeaderNames)
      validatedHeaderNames = { __proto__: null }, validatedHeaderNameCount = 0;
    validatedHeaderNameCount++, validatedHeaderNames[name] = lowercased;
  }
  return lowercased;
}
var kCorked = Symbol("corked"), kSocket = Symbol("kSocket"), kChunkedBuffer = Symbol("kChunkedBuffer"), kChunkedLength = Symbol("kChunkedLength"), kUniqueHeaders = Symbol("kUniqueHeaders"), kBytesWritten = Symbol("kBytesWritten"), kErrored = Symbol("errored"), kEndCallbacks = Symbol("kEndCallbacks"), kHighWaterMark = Symbol("kHighWaterMark"), kRejectNonStandardBodyWrites = Symbol("kRejectNonStandardBodyWrites"), kLenientValidation = Symbol("kLenientValidation"), nop = () => {};
function isCookieField(s) {
  return s.length === 6 && s.toLowerCase() === "cookie";
}
function isContentDispositionField(s) {
  return s.length === 19 && s.toLowerCase() === "content-disposition";
}
function OutgoingMessage(options) {
  Stream.call(this, options), this.outputData = [], this.outputSize = 0, this.writable = !0, this.destroyed = !1, this._last = !1, this.chunkedEncoding = !1, this.shouldKeepAlive = !0, this.maxRequestsOnConnectionReached = !1, this._defaultKeepAlive = !0, this.useChunkedEncodingByDefault = !0, this.sendDate = !1, this._removedConnection = !1, this._removedContLen = !1, this._removedTE = !1, this.strictContentLength = !1, this[kBytesWritten] = 0, this._contentLength = null, this._hasBody = !0, this._trailer = "", this[kNeedDrain] = !1, this.finished = !1, this._headerSent = !1, this[kCorked] = 0, this[kChunkedBuffer] = [], this[kChunkedLength] = 0, this._closed = !1, this[kSocket] = null, this._header = null, this[kOutHeaders] = null, this._keepAliveTimeout = 0, this._onPendingData = nop, this[kErrored] = null, this[kHighWaterMark] = options?.highWaterMark ?? getDefaultHighWaterMark(), this[kRejectNonStandardBodyWrites] = options?.rejectNonStandardBodyWrites ?? !1, this[kLenientValidation] = void 0;
}
$toClass(OutgoingMessage, "OutgoingMessage", Stream);
OutgoingMessage.prototype._isLenientHeaderValidation = function() {
  let cached = this[kLenientValidation];
  if (cached !== void 0)
    return cached;
  let result, httpValidation = this.httpValidation;
  if (httpValidation !== void 0)
    result = httpValidation !== "strict";
  else {
    let server = this.req?.socket?.server, serverHttpValidation = server?.httpValidation;
    if (serverHttpValidation !== void 0)
      result = serverHttpValidation !== "strict";
    else {
      let insecureHTTPParser = this.insecureHTTPParser;
      if (typeof insecureHTTPParser === "boolean")
        result = insecureHTTPParser;
      else {
        let serverOption = server?.insecureHTTPParser;
        result = typeof serverOption === "boolean" ? serverOption : isLenient();
      }
    }
  }
  return this[kLenientValidation] = result;
};
ObjectDefineProperty(OutgoingMessage.prototype, "errored", {
  __proto__: null,
  get() {
    return this[kErrored];
  }
});
ObjectDefineProperty(OutgoingMessage.prototype, "closed", {
  __proto__: null,
  get() {
    return this._closed;
  }
});
ObjectDefineProperty(OutgoingMessage.prototype, "writableFinished", {
  __proto__: null,
  get() {
    return this.finished && this.outputSize === 0 && (!this[kSocket] || !this[kSocket].writableLength);
  }
});
ObjectDefineProperty(OutgoingMessage.prototype, "writableObjectMode", {
  __proto__: null,
  get() {
    return !1;
  }
});
ObjectDefineProperty(OutgoingMessage.prototype, "writableLength", {
  __proto__: null,
  get() {
    return this.outputSize + this[kChunkedLength] + (this[kSocket] ? this[kSocket].writableLength : 0);
  }
});
ObjectDefineProperty(OutgoingMessage.prototype, "writableHighWaterMark", {
  __proto__: null,
  get() {
    return this[kSocket] ? this[kSocket].writableHighWaterMark : this[kHighWaterMark];
  }
});
ObjectDefineProperty(OutgoingMessage.prototype, "writableCorked", {
  __proto__: null,
  get() {
    return this[kCorked];
  }
});
ObjectDefineProperty(OutgoingMessage.prototype, "connection", {
  __proto__: null,
  get: function() {
    return this[kSocket];
  },
  set: function(val) {
    this.socket = val;
  }
});
ObjectDefineProperty(OutgoingMessage.prototype, "socket", {
  __proto__: null,
  get: function() {
    return this[kSocket];
  },
  set: function(val) {
    for (let n = 0;n < this[kCorked]; n++)
      val?.cork(), this[kSocket]?.uncork();
    this[kSocket] = val;
  }
});
OutgoingMessage.prototype._renderHeaders = function _renderHeaders() {
  if (this._header)
    throw $ERR_HTTP_HEADERS_SENT("render");
  let headersMap = this[kOutHeaders], headers = {};
  if (headersMap !== null) {
    let keys = ObjectKeys(headersMap);
    for (let i = 0, l = keys.length;i < l; i++) {
      let key = keys[i];
      headers[headersMap[key][0]] = headersMap[key][1];
    }
  }
  return headers;
};
OutgoingMessage.prototype.cork = function cork() {
  if (this[kCorked]++, this[kSocket])
    this[kSocket].cork();
};
OutgoingMessage.prototype.uncork = function uncork() {
  this[kCorked]--;
  let socket = this[kSocket];
  try {
    if (this[kCorked] || this[kChunkedBuffer].length === 0)
      return;
    let len = this[kChunkedLength], buf = this[kChunkedBuffer];
    if (this.destroyed || socket?.destroyed) {
      failCorkedChunks(this, this[kErrored] || socket?._writableState?.errored || $ERR_STREAM_DESTROYED("write"));
      return;
    }
    if (this[kNeedDrain])
      process.nextTick(emitDrainIfFlushedNT, this);
    let callbacks;
    this._send(len.toString(16), "latin1", null), this._send(crlf_buf, null, null);
    for (let n = 0;n < buf.length; n += 3)
      if (this._send(buf[n + 0], buf[n + 1], null), buf[n + 2])
        callbacks ??= [], callbacks.push(buf[n + 2]);
    this._send(crlf_buf, null, callbacks?.length ? runChunkCallbacks.bind(void 0, callbacks) : null), this[kChunkedBuffer].length = 0, this[kChunkedLength] = 0;
  } finally {
    socket?.uncork();
  }
};
function failCorkedChunks(msg, err) {
  let buf = msg[kChunkedBuffer];
  for (let n = 2;n < buf.length; n += 3)
    if (buf[n] !== nop)
      process.nextTick(buf[n], err);
  buf.length = 0, msg[kChunkedLength] = 0;
}
OutgoingMessage.prototype[kFailHeldWrites] = function(err) {
  let held = this.outputData;
  if (held.length === 0 && this[kChunkedBuffer].length === 0)
    return !1;
  err ??= $ERR_STREAM_DESTROYED("write"), this[kFinishesWithoutLastWrite] = !1, failCorkedChunks(this, err), this.outputData = [], this._onPendingData(-this.outputSize), this.outputSize = 0;
  for (let i = 0;i < held.length; i++) {
    let callback = held[i].callback;
    if (typeof callback === "function")
      process.nextTick(callback, err);
  }
  return !0;
};
function runChunkCallbacks(callbacks, err) {
  for (let callback of callbacks)
    callback(err);
}
OutgoingMessage.prototype.setTimeout = function setTimeout(msecs, callback) {
  if (callback)
    this.on("timeout", callback);
  if (!this[kSocket])
    this.once("socket", function socketSetTimeoutOnConnect(socket) {
      socket.setTimeout(msecs);
    });
  else
    this[kSocket].setTimeout(msecs);
  return this;
};
OutgoingMessage.prototype.destroy = function destroy(error) {
  if (this.destroyed)
    return this;
  if (this.destroyed = !0, this[kErrored] = error, this[kSocket])
    this[kSocket].destroy(error);
  else
    process.nextTick(emitDestroyNT, this);
  return this;
};
function emitDestroyNT(self) {
  if (!self._closed)
    self._closed = !0, self.emit("close");
}
OutgoingMessage.prototype._send = function _send(data, encoding, callback, byteLength) {
  let header;
  if (!this._headerSent && (header = this._header) !== null) {
    if (typeof data === "string" && (encoding === "utf8" || encoding === "latin1" || !encoding))
      data = header + data;
    else
      this.outputData.unshift({
        data: header,
        encoding: "latin1",
        callback: null
      }), this.outputSize += header.length, this._onPendingData(header.length);
    this._headerSent = !0;
  }
  return this._writeRaw(data, encoding, callback, byteLength);
};
OutgoingMessage.prototype._writeRaw = _writeRaw;
function _writeRaw(data, encoding, callback, _size) {
  let conn = this[kSocket];
  if (typeof encoding === "function")
    callback = encoding, encoding = null;
  if (conn?.destroyed) {
    if (typeof callback === "function")
      process.nextTick(callback, conn.errored ?? $ERR_STREAM_DESTROYED("write"));
    return !1;
  }
  if (conn && conn._httpMessage === this && (conn.writable || conn.errored)) {
    if (this.outputData.length)
      this._flushOutput(conn);
    return conn.write(data, encoding, callback);
  }
  return this.outputData.push({ data, encoding, callback }), this.outputSize += data.length, this._onPendingData(data.length), this.outputSize < this[kHighWaterMark];
}
OutgoingMessage.prototype._storeHeader = _storeHeader;
function _storeHeader(firstLine, headers, trailerHeaderChecked = !1) {
  let state = {
    connection: !1,
    contLen: !1,
    te: !1,
    date: !1,
    expect: !1,
    trailer: !1,
    header: firstLine
  }, lenient = this._isLenientHeaderValidation();
  if (headers) {
    if (headers === this[kOutHeaders])
      for (let key in headers) {
        let entry = headers[key];
        processHeader(this, state, entry[0], entry[1], !1, lenient);
      }
    else if (ArrayIsArray(headers)) {
      let headersLength = headers.length;
      if (headersLength && ArrayIsArray(headers[0]))
        for (let i = 0;i < headersLength; i++) {
          let entry = headers[i];
          processHeader(this, state, entry[0], entry[1], !0, lenient);
        }
      else {
        if (headersLength % 2 !== 0)
          throw $ERR_INVALID_ARG_VALUE("headers", headers);
        for (let n = 0;n < headersLength; n += 2)
          processHeader(this, state, headers[n + 0], headers[n + 1], !0, lenient);
      }
    } else
      for (let key in headers)
        if (ObjectHasOwn(headers, key))
          processHeader(this, state, key, headers[key], !0, lenient);
  }
  let { header } = state;
  if (this.sendDate && !state.date)
    header += "Date: " + utcDate() + `\r
`;
  if (this.chunkedEncoding && (this.statusCode === 204 || this.statusCode === 304))
    this.chunkedEncoding = !1, this.shouldKeepAlive = !1;
  if (this._removedConnection)
    this._last = !this.shouldKeepAlive;
  else if (!state.connection) {
    let shouldSendKeepAlive = this.shouldKeepAlive && (state.contLen || this.useChunkedEncodingByDefault || this.agent);
    if (shouldSendKeepAlive && this.maxRequestsOnConnectionReached)
      header += `Connection: close\r
`;
    else if (shouldSendKeepAlive) {
      header += `Connection: keep-alive\r
`;
      let keepAliveTimeout = this._keepAliveTimeout;
      if (keepAliveTimeout && this._defaultKeepAlive) {
        let timeoutSeconds = MathFloor(keepAliveTimeout / 1000), max = "", maxRequestsPerSocket = this._maxRequestsPerSocket;
        if (~~maxRequestsPerSocket > 0)
          max = `, max=${maxRequestsPerSocket}`;
        header += `Keep-Alive: timeout=${timeoutSeconds}${max}\r
`;
      }
    } else
      this._last = !0, header += `Connection: close\r
`;
  }
  if (!state.contLen && !state.te)
    if (!this._hasBody)
      this.chunkedEncoding = !1;
    else if (!this.useChunkedEncodingByDefault)
      this._last = !0;
    else {
      let contentLength;
      if (!state.trailer && !this._removedContLen && typeof (contentLength = this._contentLength) === "number")
        header += "Content-Length: " + contentLength + `\r
`;
      else if (!this._removedTE)
        header += `Transfer-Encoding: chunked\r
`, this.chunkedEncoding = !0;
      else
        this._last = !0;
    }
  if (this.chunkedEncoding !== !0 && state.trailer && !trailerHeaderChecked)
    throw $ERR_HTTP_TRAILER_INVALID();
  if (this._header = header + `\r
`, this._headerSent = !1, state.expect)
    this._send("");
}
function processHeader(self, state, key, value, validate, lenient) {
  if (validate)
    validateHeaderName(key);
  if (isContentDispositionField(key) && self._contentLength)
    if (ArrayIsArray(value))
      for (let i = 0;i < value.length; i++)
        value[i] = Buffer.from(value[i], "latin1");
    else
      value = Buffer.from(value, "latin1");
  if (ArrayIsArray(value)) {
    let valueLength = value.length;
    if ((valueLength < 2 || !isCookieField(key)) && (!self[kUniqueHeaders] || !self[kUniqueHeaders].has(key.toLowerCase()))) {
      for (let i = 0;i < valueLength; i++)
        storeHeader(self, state, key, value[i], validate, lenient);
      return;
    }
    value = value.join("; ");
  }
  storeHeader(self, state, key, value, validate, lenient);
}
function validateHeaderValueLenient(name, value, lenient) {
  if (value === void 0)
    throw $ERR_HTTP_INVALID_HEADER_VALUE(value, name);
  if (checkInvalidHeaderChar(value, lenient))
    throw $ERR_INVALID_CHAR("header content", name);
}
function storeHeader(self, state, key, value, validate, lenient) {
  if (validate)
    validateHeaderValueLenient(key, value, lenient);
  state.header += key + ": " + value + `\r
`, matchHeader(self, state, key, value);
}
function matchHeader(self, state, field, value) {
  if (field.length < 4 || field.length > 17)
    return;
  switch (field = field.toLowerCase(), field) {
    case "connection":
      if (state.connection = !0, self._removedConnection = !1, RE_CONN_CLOSE.test(value))
        self._last = !0;
      else
        self.shouldKeepAlive = !0;
      break;
    case "transfer-encoding":
      if (state.te = !0, self._removedTE = !1, RE_TE_CHUNKED.test(value))
        self.chunkedEncoding = !0;
      break;
    case "content-length":
      state.contLen = !0, self._contentLength = +value, self._removedContLen = !1;
      break;
    case "date":
    case "expect":
    case "trailer":
      state[field] = !0;
      break;
    case "keep-alive":
      self._defaultKeepAlive = !1;
      break;
  }
}
function parseUniqueHeadersOption(headers) {
  if (!ArrayIsArray(headers))
    return null;
  let unique = /* @__PURE__ */ new Set, l = headers.length;
  for (let i = 0;i < l; i++)
    unique.add(headers[i].toLowerCase());
  return unique;
}
OutgoingMessage.prototype.setHeader = function setHeader(name, value) {
  if (this._header)
    throw $ERR_HTTP_HEADERS_SENT("set");
  let field = validatedLowercaseHeaderName(name);
  validateHeaderValueLenient(name, value, this._isLenientHeaderValidation());
  let headers = this[kOutHeaders];
  if (headers === null)
    this[kOutHeaders] = headers = { __proto__: null };
  return headers[field] = [name, value], this;
};
OutgoingMessage.prototype.setHeaders = function setHeaders(headers) {
  if (this._header)
    throw $ERR_HTTP_HEADERS_SENT("set");
  if (!headers || ArrayIsArray(headers) || typeof headers.keys !== "function" || typeof headers.get !== "function")
    throw $ERR_INVALID_ARG_TYPE("headers", ["Headers", "Map"], headers);
  let cookies = null;
  for (let { 0: key, 1: value } of headers) {
    if (key === "set-cookie") {
      if (ArrayIsArray(value))
        cookies ??= [], cookies.push(...value);
      else
        cookies ??= [], cookies.push(value);
      continue;
    }
    this.setHeader(key, value);
  }
  if (cookies != null)
    this.setHeader("set-cookie", cookies);
  return this;
};
OutgoingMessage.prototype.appendHeader = function appendHeader(name, value) {
  if (this._header)
    throw $ERR_HTTP_HEADERS_SENT("append");
  let field = validatedLowercaseHeaderName(name), headers = this[kOutHeaders];
  if (headers === null || !headers[field])
    return this.setHeader(name, value);
  if (validateHeaderValueLenient(name, value, this._isLenientHeaderValidation()), !ArrayIsArray(headers[field][1]))
    headers[field][1] = [headers[field][1]];
  let existingValues = headers[field][1];
  if (ArrayIsArray(value))
    for (let i = 0, length = value.length;i < length; i++)
      existingValues.push(value[i]);
  else
    existingValues.push(value);
  return this;
};
OutgoingMessage.prototype.getHeader = function getHeader(name) {
  validateString(name, "name");
  let headers = this[kOutHeaders];
  if (headers === null)
    return;
  return headers[lowercaseHeaderName(name)]?.[1];
};
OutgoingMessage.prototype.getHeaderNames = function getHeaderNames() {
  return this[kOutHeaders] !== null ? ObjectKeys(this[kOutHeaders]) : [];
};
OutgoingMessage.prototype.getRawHeaderNames = function getRawHeaderNames() {
  let headersMap = this[kOutHeaders];
  if (headersMap === null)
    return [];
  let values = ObjectValues(headersMap), headers = Array(values.length);
  for (let i = 0, l = values.length;i < l; i++)
    headers[i] = values[i][0];
  return headers;
};
OutgoingMessage.prototype.getHeaders = function getHeaders() {
  let headers = this[kOutHeaders], ret = { __proto__: null };
  if (headers) {
    let keys = ObjectKeys(headers);
    for (let i = 0;i < keys.length; ++i) {
      let key = keys[i], val = headers[key][1];
      ret[key] = val;
    }
  }
  return ret;
};
OutgoingMessage.prototype.hasHeader = function hasHeader(name) {
  return validateString(name, "name"), this[kOutHeaders] !== null && !!this[kOutHeaders][lowercaseHeaderName(name)];
};
OutgoingMessage.prototype.removeHeader = function removeHeader(name) {
  if (validateString(name, "name"), this._header)
    throw $ERR_HTTP_HEADERS_SENT("remove");
  let key = lowercaseHeaderName(name);
  switch (key) {
    case "connection":
      this._removedConnection = !0;
      break;
    case "content-length":
      this._removedContLen = !0;
      break;
    case "transfer-encoding":
      this._removedTE = !0;
      break;
    case "date":
      this.sendDate = !1;
      break;
  }
  if (this[kOutHeaders] !== null)
    delete this[kOutHeaders][key];
};
OutgoingMessage.prototype._implicitHeader = function _implicitHeader() {
  throw $ERR_METHOD_NOT_IMPLEMENTED("_implicitHeader()");
};
ObjectDefineProperty(OutgoingMessage.prototype, "headersSent", {
  __proto__: null,
  configurable: !0,
  enumerable: !0,
  get: function() {
    return !!this._header;
  }
});
ObjectDefineProperty(OutgoingMessage.prototype, "writableEnded", {
  __proto__: null,
  get: function() {
    return this.finished;
  }
});
ObjectDefineProperty(OutgoingMessage.prototype, "writableNeedDrain", {
  __proto__: null,
  get: function() {
    return !this.destroyed && !this.finished && this[kNeedDrain];
  }
});
var crlf_buf = Buffer.from(`\r
`);
OutgoingMessage.prototype.write = function write(chunk, encoding, callback) {
  if (typeof encoding === "function")
    callback = encoding, encoding = null;
  let ret = write_(this, chunk, encoding, callback, !1);
  if (!ret)
    this[kNeedDrain] = !0;
  return ret;
};
function onError(msg, err, callback) {
  if (msg.destroyed)
    return;
  process.nextTick(emitErrorNt, msg, err, callback);
}
function emitErrorNt(msg, err, callback) {
  if (callback(err), typeof msg.emit === "function" && !msg.destroyed)
    msg.emit("error", err);
}
function strictContentLength(msg) {
  return msg.strictContentLength && msg._contentLength != null && msg._hasBody && !msg._removedContLen && !msg.chunkedEncoding && !msg.hasHeader("transfer-encoding");
}
function write_(msg, chunk, encoding, callback, fromEnd) {
  if (typeof callback !== "function")
    callback = nop;
  if (chunk === null)
    throw $ERR_STREAM_NULL_VALUES();
  else if (typeof chunk !== "string" && !isUint8Array(chunk))
    throw $ERR_INVALID_ARG_TYPE("chunk", ["string", "Buffer", "Uint8Array"], chunk);
  let err;
  if (msg.finished)
    err = $ERR_STREAM_WRITE_AFTER_END();
  else if (msg.destroyed)
    err = $ERR_STREAM_DESTROYED("write");
  if (err) {
    if (!msg.destroyed)
      onError(msg, err, callback);
    else
      process.nextTick(callback, err);
    return !1;
  }
  let len;
  if (msg.strictContentLength) {
    len ??= typeof chunk === "string" ? Buffer.byteLength(chunk, encoding) : chunk.byteLength;
    let contentLength = msg._contentLength;
    if (strictContentLength(msg) && (fromEnd ? msg[kBytesWritten] + len !== contentLength : msg[kBytesWritten] + len > contentLength))
      throw $ERR_HTTP_CONTENT_LENGTH_MISMATCH(len + msg[kBytesWritten], contentLength);
    msg[kBytesWritten] += len;
  }
  if (!msg._header) {
    if (fromEnd)
      len ??= typeof chunk === "string" ? Buffer.byteLength(chunk, encoding) : chunk.byteLength, msg._contentLength = len;
    msg._implicitHeader();
  }
  if (!msg._hasBody)
    if (msg[kRejectNonStandardBodyWrites])
      throw $ERR_HTTP_BODY_NOT_ALLOWED();
    else
      return process.nextTick(callback), !0;
  if (callback !== nop && msg[kSocket]?.destroyed)
    process.nextTick(callback, msg[kSocket]._writableState?.errored || $ERR_STREAM_DESTROYED("write")), callback = nop;
  let msgSocket;
  if (!fromEnd && (msgSocket = msg.socket) && !msgSocket.writableCorked)
    msgSocket.cork(), process.nextTick(connectionCorkNT, msgSocket);
  let ret;
  if (msg.chunkedEncoding && chunk.length !== 0)
    if (len ??= typeof chunk === "string" ? Buffer.byteLength(chunk, encoding) : chunk.byteLength, msg[kCorked] > 0 && msg._headerSent)
      msg[kChunkedBuffer].push(chunk, encoding, callback), msg[kChunkedLength] += len, ret = msg[kChunkedLength] < msg[kHighWaterMark];
    else
      msg._send(len.toString(16), "latin1", null), msg._send(crlf_buf, null, null), msg._send(chunk, encoding, null, len), ret = msg._send(crlf_buf, null, callback);
  else
    ret = msg._send(chunk, encoding, callback, len);
  return ret;
}
function connectionCorkNT(conn) {
  conn.uncork();
}
OutgoingMessage.prototype.addTrailers = function addTrailers(headers) {
  this._trailer = "";
  let keys = ObjectKeys(headers), isArray = ArrayIsArray(headers), lenient = this._isLenientHeaderValidation();
  for (let i = 0, l = keys.length;i < l; i++) {
    let field, value, key = keys[i];
    if (isArray)
      field = headers[key][0], value = headers[key][1];
    else
      field = key, value = headers[key];
    validateHeaderName(field, "Trailer name");
    let isArrayValue = ArrayIsArray(value), valueLength = isArrayValue ? value.length : 0;
    if (isArrayValue && valueLength > 1 && (!this[kUniqueHeaders] || !this[kUniqueHeaders].has(field.toLowerCase())))
      for (let j = 0, l = valueLength;j < l; j++) {
        if (checkInvalidHeaderChar(value[j], lenient))
          throw $ERR_INVALID_CHAR("trailer content", field);
        this._trailer += field + ": " + value[j] + `\r
`;
      }
    else {
      if (isArrayValue)
        value = value.join("; ");
      if (checkInvalidHeaderChar(value, lenient))
        throw $ERR_INVALID_CHAR("trailer content", field);
      this._trailer += field + ": " + value + `\r
`;
    }
  }
};
function queueEndCallback(msg, callback) {
  msg.once("finish", callback), (msg[kEndCallbacks] ??= []).push(callback);
}
function onFinish(outmsg, err) {
  let callbacks = outmsg[kEndCallbacks];
  if (callbacks)
    outmsg[kEndCallbacks] = void 0;
  if (outmsg[kFinishesWithoutLastWrite] && outmsg[kSocket] && !outmsg._closed || !err && !outmsg.socket?._hadError)
    return void outmsg.emit("finish");
  if (!callbacks)
    return;
  err ??= outmsg[kErrored] ?? outmsg[kSocket]?.errored ?? $ERR_STREAM_DESTROYED("end");
  for (let i = 0;i < callbacks.length; i++)
    callbacks[i](err);
}
OutgoingMessage.prototype.end = function end(chunk, encoding, callback) {
  if (typeof chunk === "function")
    callback = chunk, chunk = null, encoding = null;
  else if (typeof encoding === "function")
    callback = encoding, encoding = null;
  if (chunk) {
    if (this.finished)
      return onError(this, $ERR_STREAM_WRITE_AFTER_END(), typeof callback !== "function" ? nop : callback), this;
    if (this[kSocket])
      this[kSocket].cork();
    write_(this, chunk, encoding, null, !0);
  } else if (this.finished) {
    if (typeof callback === "function")
      if (!this.writableFinished)
        queueEndCallback(this, callback);
      else
        callback($ERR_STREAM_ALREADY_FINISHED("end"));
    return this;
  } else if (!this._header) {
    if (this[kSocket])
      this[kSocket].cork();
    this._contentLength = 0, this._implicitHeader();
  }
  if (typeof callback === "function")
    queueEndCallback(this, callback);
  let contentLength;
  if (strictContentLength(this) && this[kBytesWritten] !== (contentLength = this._contentLength))
    throw $ERR_HTTP_CONTENT_LENGTH_MISMATCH(this[kBytesWritten], contentLength);
  if (this[kChunkedBuffer].length !== 0)
    this[kSocket]?.cork(), this[kCorked] = 1, this.uncork();
  let finish = onFinish.bind(void 0, this), lastWrite = this[kSocket]?.destroyed ? nop : finish;
  if (this._hasBody && this.chunkedEncoding)
    this._send(`0\r
` + this._trailer + `\r
`, "latin1", lastWrite);
  else if (!this._headerSent || this.writableLength || chunk)
    this._send("", "latin1", lastWrite);
  else
    process.nextTick(finish);
  if (this[kSocket])
    this[kSocket]._writableState.corked = 1, this[kSocket].uncork();
  if (this[kCorked] = 1, this.uncork(), this.finished = !0, this.outputData.length === 0 && this[kSocket] && this[kSocket]._httpMessage === this)
    this._finish();
  return this;
};
OutgoingMessage.prototype._finish = function _finish() {
  this.emit("prefinish");
};
OutgoingMessage.prototype._flush = function _flush() {
  let socket = this[kSocket];
  if (socket?.writable) {
    if (this[kNeedDrain])
      process.nextTick(emitDrainIfFlushedNT, this);
    if (this._flushOutput(socket), this.finished)
      this._finish();
  }
};
function emitDrainIfFlushedNT(msg) {
  if (!msg[kNeedDrain] || msg.writableLength !== 0)
    return;
  if (msg[kNeedDrain] = !1, !msg.destroyed && !msg.finished)
    msg.emit("drain");
}
OutgoingMessage.prototype._flushOutput = function _flushOutput(socket) {
  let outputLength = this.outputData.length;
  if (outputLength <= 0)
    return;
  let outputData = this.outputData;
  socket.cork();
  let ret;
  for (let i = 0;i < outputLength; i++) {
    let { data, encoding, callback } = outputData[i];
    outputData[i].data = null, ret = socket.write(data, encoding, callback);
  }
  return socket.uncork(), this.outputData = [], this._onPendingData(-this.outputSize), this.outputSize = 0, ret;
};
OutgoingMessage.prototype.flushHeaders = function flushHeaders() {
  if (!this._header)
    this._implicitHeader();
  this._send("");
};
OutgoingMessage.prototype.pipe = function pipe() {
  this.emit("error", $ERR_STREAM_CANNOT_PIPE());
};
OutgoingMessage.prototype[EE.captureRejectionSymbol] = function(err, _event) {
  this.destroy(err);
};
ObjectDefineProperty(OutgoingMessage.prototype, "_headers", {
  __proto__: null,
  get: deprecate(function() {
    return this.getHeaders();
  }, "OutgoingMessage.prototype._headers is deprecated", "DEP0066"),
  set: deprecate(function(val) {
    if (val == null)
      this[kOutHeaders] = null;
    else if (typeof val === "object") {
      let headers = this[kOutHeaders] = { __proto__: null }, keys = ObjectKeys(val);
      for (let i = 0;i < keys.length; ++i) {
        let name = keys[i];
        headers[lowercaseHeaderName(name)] = [name, val[name]];
      }
    }
  }, "OutgoingMessage.prototype._headers is deprecated", "DEP0066")
});
ObjectDefineProperty(OutgoingMessage.prototype, "headers", {
  __proto__: null,
  get() {
    return this.getHeaders();
  },
  set(val) {
    if (val == null)
      this[kOutHeaders] = null;
    else if (typeof val === "object") {
      this[kOutHeaders] = { __proto__: null };
      let keys = ObjectKeys(val);
      for (let i = 0;i < keys.length; ++i) {
        let name = keys[i];
        this.setHeader(name, val[name]);
      }
    }
  }
});
ObjectDefineProperty(OutgoingMessage.prototype, "_headerNames", {
  __proto__: null,
  get: deprecate(function() {
    let headers = this[kOutHeaders];
    if (headers !== null) {
      let out = { __proto__: null }, keys = ObjectKeys(headers);
      for (let i = 0;i < keys.length; ++i) {
        let key = keys[i], val = headers[key][0];
        out[key] = val;
      }
      return out;
    }
    return null;
  }, "OutgoingMessage.prototype._headerNames is deprecated", "DEP0066"),
  set: deprecate(function(val) {
    if (typeof val === "object" && val !== null) {
      let headers = this[kOutHeaders];
      if (!headers)
        return;
      let keys = ObjectKeys(val);
      for (let i = 0;i < keys.length; ++i) {
        let header = headers[keys[i]];
        if (header)
          header[0] = val[keys[i]];
      }
    }
  }, "OutgoingMessage.prototype._headerNames is deprecated", "DEP0066")
});
var in_default = {
  kHighWaterMark,
  kUniqueHeaders,
  kOutHeaders,
  kErrored,
  kSocket,
  kRejectNonStandardBodyWrites,
  parseUniqueHeadersOption,
  validateHeaderName,
  validateHeaderValue,
  OutgoingMessage
};
module.exports = in_default;

// From src/js/node/_http_outgoing.ts:
// Hardcoded module "node:_http_outgoing"
// This is a port of Node.js's lib/_http_outgoing.js
// https://github.com/nodejs/node/blob/v26.3.0/lib/_http_outgoing.js

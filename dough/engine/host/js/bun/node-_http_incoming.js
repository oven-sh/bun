// From Bun's src/js/node/_http_incoming by tools/port-node.ts
"use strict";
const { $isCallable, $toClass } = require("internal/net-natives");
var Readable = require("internal/bun/streams/readable"), finished = require("internal/bun/streams/end-of-stream"), {
  abortedSymbol,
  eofInProgress,
  kHandle,
  kHeaderSource,
  noBodySymbol,
  emitErrorNextTickIfErrorListenerNT,
  NodeHTTPBodyReadState,
  emitEOFIncomingMessage,
  onDataIncomingMessage,
  kAbortController
} = require("internal/bun/http"), ObjectDefineProperty = Object.defineProperty, ObjectPrototypeLookupGetter = Object.prototype.__lookupGetter__, kHeaders = Symbol("kHeaders"), kReqShouldKeepAlive = Symbol("kReqShouldKeepAlive"), kHeadersDistinct = Symbol("kHeadersDistinct"), kHeadersCount = Symbol("kHeadersCount"), kRawHeaders = Symbol("kRawHeaders"), kTrailers = Symbol("kTrailers"), kTrailersDistinct = Symbol("kTrailersDistinct"), kTrailersCount = Symbol("kTrailersCount");
function readStart(socket) {
  if (socket && !socket._paused && socket.readable)
    socket.resume();
}
function readStop(socket) {
  if (socket)
    socket.pause();
}
function onIncomingMessageResumeNodeHTTPResponse() {
  let handle = this[kHandle];
  if (handle && !this.destroyed)
    handle.resume();
}
function IncomingMessage(socket) {
  if (this[abortedSymbol] = !1, this[eofInProgress] = !1, this._consuming = !1, this._dumped = !1, this.complete = !1, this._closed = !1, this[kHeaders] = null, this[kReqShouldKeepAlive] = void 0, this[kRawHeaders] = null, this[kHeaderSource] = void 0, this[kHeadersCount] = 0, this[kTrailers] = null, this[kTrailersCount] = 0, this.rawTrailers = [], this[kAbortController] = null, socket === kHandle)
    this.url = arguments[1], this.method = arguments[2], this[kHeaderSource] = arguments[5], this[kHandle] = arguments[5], this[noBodySymbol] = !arguments[6], this.socket = arguments[7], this.client = arguments[7], this.upgrade = null, Readable.call(this, arguments[7] ? { highWaterMark: arguments[7].readableHighWaterMark } : void 0);
  else {
    let streamOptions;
    if (socket)
      streamOptions = {
        highWaterMark: socket.readableHighWaterMark
      };
    Readable.call(this, streamOptions), this.socket = socket, this.httpVersionMajor = null, this.httpVersionMinor = null, this.httpVersion = null, this.rawHeaders = [], this.joinDuplicateHeaders = !1, this.upgrade = null, this.url = "", this.method = null, this.statusCode = null, this.statusMessage = null, this.client = socket, this[noBodySymbol] = !1;
  }
  this._readableState.readingMore = !0;
}
$toClass(IncomingMessage, "IncomingMessage", Readable);
IncomingMessage.prototype.httpVersion = "1.1";
IncomingMessage.prototype.httpVersionMajor = 1;
IncomingMessage.prototype.httpVersionMinor = 1;
IncomingMessage.prototype.url = "";
IncomingMessage.prototype.method = null;
IncomingMessage.prototype.statusCode = null;
IncomingMessage.prototype.statusMessage = null;
IncomingMessage.prototype.upgrade = null;
IncomingMessage.prototype.joinDuplicateHeaders = !1;
ObjectDefineProperty(IncomingMessage.prototype, "connection", {
  __proto__: null,
  get: function() {
    return this.socket;
  },
  set: function(val) {
    this.socket = val;
  }
});
ObjectDefineProperty(IncomingMessage.prototype, "aborted", {
  __proto__: null,
  get: function() {
    return this[abortedSymbol];
  },
  set: function(val) {
    this[abortedSymbol] = val;
  }
});
function getRawHeaders() {
  let raw = this[kRawHeaders];
  if (raw === null) {
    let source = this[kHeaderSource], built = source != null ? source.takeRawHeaders(this[kHeaders]) : void 0;
    if (built === void 0)
      built = [];
    raw = this[kRawHeaders] = built, this[kHeadersCount] = built.length;
  }
  return raw;
}
ObjectDefineProperty(IncomingMessage.prototype, "rawHeaders", {
  __proto__: null,
  enumerable: !0,
  get: getRawHeaders,
  set: function(value) {
    this[kRawHeaders] = value, this[kHeadersCount] = value ? value.length : 0;
  }
});
ObjectDefineProperty(IncomingMessage.prototype, "headers", {
  __proto__: null,
  get: function() {
    let dst = this[kHeaders];
    if (!dst) {
      let addHeaderLine = this._addHeaderLine;
      if (this[kRawHeaders] === null && addHeaderLine === _addHeaderLine && ObjectPrototypeLookupGetter.call(this, "rawHeaders") === getRawHeaders) {
        let built = this[kHeaderSource]?.headersObject();
        if (built !== void 0)
          return this[kHeaders] = built;
      }
      dst = this[kHeaders] = {};
      let src = this.rawHeaders, count = this[kHeadersCount];
      for (let n = 0;n < count; n += 2)
        addHeaderLine.call(this, src[n + 0], src[n + 1], dst);
    }
    return dst;
  },
  set: function(val) {
    this[kHeaders] = val;
  }
});
ObjectDefineProperty(IncomingMessage.prototype, "headersDistinct", {
  __proto__: null,
  get: function() {
    if (!this[kHeadersDistinct]) {
      this[kHeadersDistinct] = { __proto__: null };
      let src = this.rawHeaders, dst = this[kHeadersDistinct];
      for (let n = 0;n < this[kHeadersCount]; n += 2)
        this._addHeaderLineDistinct(src[n + 0], src[n + 1], dst);
    }
    return this[kHeadersDistinct];
  },
  set: function(val) {
    this[kHeadersDistinct] = val;
  }
});
ObjectDefineProperty(IncomingMessage.prototype, "trailers", {
  __proto__: null,
  get: function() {
    if (!this[kTrailers]) {
      this[kTrailers] = {};
      let src = this.rawTrailers, dst = this[kTrailers];
      for (let n = 0;n < this[kTrailersCount]; n += 2)
        this._addHeaderLine(src[n + 0], src[n + 1], dst);
    }
    return this[kTrailers];
  },
  set: function(val) {
    this[kTrailers] = val;
  }
});
ObjectDefineProperty(IncomingMessage.prototype, "trailersDistinct", {
  __proto__: null,
  get: function() {
    if (!this[kTrailersDistinct]) {
      this[kTrailersDistinct] = { __proto__: null };
      let src = this.rawTrailers, dst = this[kTrailersDistinct];
      for (let n = 0;n < this[kTrailersCount]; n += 2)
        this._addHeaderLineDistinct(src[n + 0], src[n + 1], dst);
    }
    return this[kTrailersDistinct];
  },
  set: function(val) {
    this[kTrailersDistinct] = val;
  }
});
ObjectDefineProperty(IncomingMessage.prototype, "signal", {
  __proto__: null,
  configurable: !0,
  get: function() {
    if (this[kAbortController] === null) {
      let ac = new AbortController;
      if (this[kAbortController] = ac, this.destroyed)
        ac.abort();
      else
        this.once("close", function() {
          ac.abort();
        });
    }
    return this[kAbortController].signal;
  }
});
IncomingMessage.prototype.setTimeout = function setTimeout(msecs, callback) {
  if (callback)
    this.on("timeout", callback);
  return this.socket?.setTimeout(msecs), this;
};
IncomingMessage.prototype._read = function _read(_n) {
  if (!this._consuming)
    this._readableState.readingMore = !1, this._consuming = !0;
  let handle = this[kHandle];
  if (!handle) {
    let socket = this.socket;
    if (socket && socket.readable)
      readStart(socket);
    return;
  }
  let socket = this.socket;
  if (socket && socket.readable)
    if (this.upgrade || socket.parser === null)
      onIncomingMessageResumeNodeHTTPResponse.call(this);
    else
      readStart(socket);
  if (this[eofInProgress])
    return;
  if (this[noBodySymbol]) {
    emitEOFIncomingMessage(this);
    return;
  }
  let bodyReadState = handle.hasBody;
  if ((bodyReadState & NodeHTTPBodyReadState.done) !== 0 || bodyReadState === NodeHTTPBodyReadState.none)
    emitEOFIncomingMessage(this);
  if (!handle.ondata)
    handle.ondata = onDataIncomingMessage.bind(this);
};
IncomingMessage.prototype._destroy = function _destroy(err, cb) {
  let shouldEmitAborted = !this.readableEnded || !this.complete;
  if (shouldEmitAborted)
    this[abortedSymbol] = !0, this.emit("aborted");
  let handle = this[kHandle];
  if (handle) {
    if (this[kHandle] = void 0, handle.forgetHandlers(), !handle.finished && shouldEmitAborted && this.socket)
      handle.abort();
    let socket = this.socket;
    if (socket && !socket.destroyed && shouldEmitAborted)
      socket.destroy(err);
    if ($isCallable(cb))
      emitErrorNextTickIfErrorListenerNT(this, err, cb);
    return;
  }
  let socket = this.socket;
  if (socket && !socket.destroyed && this.aborted) {
    socket.destroy(err);
    let state = { cleanup: void 0 };
    state.cleanup = finished(socket, onFinishedAfterDestroy.bind(this, state, err, cb));
  } else if (err == null && !this.aborted)
    cb();
  else {
    if (!socket && !this.complete)
      readStart(this.client);
    process.nextTick(onError, this, err, cb);
  }
};
function onFinishedAfterDestroy(state, err, cb, e) {
  if (e?.code === "ERR_STREAM_PREMATURE_CLOSE")
    e = null;
  state.cleanup(), process.nextTick(onError, this, e || err, cb);
}
IncomingMessage.prototype._addHeaderLines = _addHeaderLines;
function _addHeaderLines(headers, n) {
  if (headers?.length) {
    let dest;
    if (this.complete)
      this.rawTrailers = headers, this[kTrailersCount] = n, dest = this[kTrailers];
    else
      this.rawHeaders = headers, this[kHeadersCount] = n, dest = this[kHeaders];
    if (dest)
      for (let i = 0;i < n; i += 2)
        this._addHeaderLine(headers[i], headers[i + 1], dest);
  }
}
var kFieldList = 0, kFieldSetCookie = 1, kFieldCookie = 2, kFieldUnique = 3, matchedFieldFlag = kFieldUnique;
function matchKnownFields(field, lowercased) {
  switch (field.length) {
    case 3:
      if (field === "Age" || field === "age")
        return matchedFieldFlag = kFieldUnique, "age";
      break;
    case 4:
      if (field === "Host" || field === "host")
        return matchedFieldFlag = kFieldUnique, "host";
      if (field === "From" || field === "from")
        return matchedFieldFlag = kFieldUnique, "from";
      if (field === "ETag" || field === "etag")
        return matchedFieldFlag = kFieldUnique, "etag";
      if (field === "Date" || field === "date")
        return matchedFieldFlag = kFieldList, "date";
      if (field === "Vary" || field === "vary")
        return matchedFieldFlag = kFieldList, "vary";
      break;
    case 6:
      if (field === "Server" || field === "server")
        return matchedFieldFlag = kFieldUnique, "server";
      if (field === "Cookie" || field === "cookie")
        return matchedFieldFlag = kFieldCookie, "cookie";
      if (field === "Origin" || field === "origin")
        return matchedFieldFlag = kFieldList, "origin";
      if (field === "Expect" || field === "expect")
        return matchedFieldFlag = kFieldList, "expect";
      if (field === "Accept" || field === "accept")
        return matchedFieldFlag = kFieldList, "accept";
      break;
    case 7:
      if (field === "Referer" || field === "referer")
        return matchedFieldFlag = kFieldUnique, "referer";
      if (field === "Expires" || field === "expires")
        return matchedFieldFlag = kFieldUnique, "expires";
      if (field === "Upgrade" || field === "upgrade")
        return matchedFieldFlag = kFieldList, "upgrade";
      break;
    case 8:
      if (field === "Location" || field === "location")
        return matchedFieldFlag = kFieldUnique, "location";
      if (field === "If-Match" || field === "if-match")
        return matchedFieldFlag = kFieldList, "if-match";
      break;
    case 10:
      if (field === "User-Agent" || field === "user-agent")
        return matchedFieldFlag = kFieldUnique, "user-agent";
      if (field === "Set-Cookie" || field === "set-cookie")
        return matchedFieldFlag = kFieldSetCookie, "set-cookie";
      if (field === "Connection" || field === "connection")
        return matchedFieldFlag = kFieldList, "connection";
      break;
    case 11:
      if (field === "Retry-After" || field === "retry-after")
        return matchedFieldFlag = kFieldUnique, "retry-after";
      break;
    case 12:
      if (field === "Content-Type" || field === "content-type")
        return matchedFieldFlag = kFieldUnique, "content-type";
      if (field === "Max-Forwards" || field === "max-forwards")
        return matchedFieldFlag = kFieldUnique, "max-forwards";
      break;
    case 13:
      if (field === "Authorization" || field === "authorization")
        return matchedFieldFlag = kFieldUnique, "authorization";
      if (field === "Last-Modified" || field === "last-modified")
        return matchedFieldFlag = kFieldUnique, "last-modified";
      if (field === "Cache-Control" || field === "cache-control")
        return matchedFieldFlag = kFieldList, "cache-control";
      if (field === "If-None-Match" || field === "if-none-match")
        return matchedFieldFlag = kFieldList, "if-none-match";
      break;
    case 14:
      if (field === "Content-Length" || field === "content-length")
        return matchedFieldFlag = kFieldUnique, "content-length";
      break;
    case 15:
      if (field === "Accept-Encoding" || field === "accept-encoding")
        return matchedFieldFlag = kFieldList, "accept-encoding";
      if (field === "Accept-Language" || field === "accept-language")
        return matchedFieldFlag = kFieldList, "accept-language";
      if (field === "X-Forwarded-For" || field === "x-forwarded-for")
        return matchedFieldFlag = kFieldList, "x-forwarded-for";
      break;
    case 16:
      if (field === "Content-Encoding" || field === "content-encoding")
        return matchedFieldFlag = kFieldList, "content-encoding";
      if (field === "X-Forwarded-Host" || field === "x-forwarded-host")
        return matchedFieldFlag = kFieldList, "x-forwarded-host";
      break;
    case 17:
      if (field === "If-Modified-Since" || field === "if-modified-since")
        return matchedFieldFlag = kFieldUnique, "if-modified-since";
      if (field === "Transfer-Encoding" || field === "transfer-encoding")
        return matchedFieldFlag = kFieldList, "transfer-encoding";
      if (field === "X-Forwarded-Proto" || field === "x-forwarded-proto")
        return matchedFieldFlag = kFieldList, "x-forwarded-proto";
      break;
    case 19:
      if (field === "Proxy-Authorization" || field === "proxy-authorization")
        return matchedFieldFlag = kFieldUnique, "proxy-authorization";
      if (field === "If-Unmodified-Since" || field === "if-unmodified-since")
        return matchedFieldFlag = kFieldUnique, "if-unmodified-since";
      break;
  }
  if (lowercased)
    return matchedFieldFlag = kFieldList, field;
  return matchKnownFields(field.toLowerCase(), !0);
}
IncomingMessage.prototype._addHeaderLine = _addHeaderLine;
function _addHeaderLine(field, value, dest) {
  field = matchKnownFields(field);
  let flag = matchedFieldFlag;
  if (flag === kFieldList || flag === kFieldCookie)
    if (typeof dest[field] === "string")
      dest[field] += (flag === kFieldList ? ", " : "; ") + value;
    else
      dest[field] = value;
  else if (flag === kFieldSetCookie)
    if (dest["set-cookie"] !== void 0)
      dest["set-cookie"].push(value);
    else
      dest["set-cookie"] = [value];
  else if (this.joinDuplicateHeaders)
    if (dest[field] === void 0)
      dest[field] = value;
    else
      dest[field] += ", " + value;
  else if (dest[field] === void 0)
    dest[field] = value;
}
IncomingMessage.prototype._addHeaderLineDistinct = _addHeaderLineDistinct;
function _addHeaderLineDistinct(field, value, dest) {
  if (field = field.toLowerCase(), !dest[field])
    dest[field] = [value];
  else
    dest[field].push(value);
}
IncomingMessage.prototype._dumpAndCloseReadable = function _dumpAndCloseReadable() {
  this._dumped = !0, this._readableState.ended = !0, this._readableState.endEmitted = !0, this._readableState.destroyed = !0, this._readableState.closed = !0, this._readableState.closeEmitted = !0;
};
IncomingMessage.prototype._dump = function _dump() {
  if (!this._dumped)
    if (this._dumped = !0, this.removeAllListeners("data"), this._readableState.ended && !this.destroyed && this.readableLength === 0)
      this.read(0);
    else
      this.resume();
};
function onError(self, error, cb) {
  if (self.listenerCount("error") === 0)
    cb();
  else
    cb(error);
}
module.exports = {
  IncomingMessage,
  kReqShouldKeepAlive,
  readStart,
  readStop
};

// From src/js/node/_http_incoming.ts:
// Hardcoded module "node:_http_incoming"
// This is a port of Node.js's lib/_http_incoming.js adapted so that the
// native Bun.serve-based node:http server can construct IncomingMessage
// instances directly from its native handle (the `kHandle` constructor form).
// https://github.com/nodejs/node/blob/v26.3.0/lib/_http_incoming.js

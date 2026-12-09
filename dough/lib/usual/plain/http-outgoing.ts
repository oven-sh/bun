"use dough";
import { captureRejectionSymbol } from "node:events";
import { getDefaultHighWaterMark, Stream } from "node:stream";
import { TOKEN } from "./http-messages.ts";

const errors = require("internal/errors"), kCorked = Symbol("corked"), kWritten = Symbol("written"), kAtEnd = Symbol("at end"), nothing = () => {};

export const kFields = Symbol("fields"), kSocket = Symbol("socket"), kNeedDrain = Symbol("needs drain"), kErrored = Symbol("errored"), kMost = Symbol("most"), kFinishesAnyway = Symbol("finishes anyway"), kStrictBodies = Symbol("strict bodies");
export const CLOSE = /(?:^|\W)close(?:$|\W)/i, CHUNKED = /(?:^|\W)chunked(?:$|\W)/i, isOdd = text => /[^\t\x20-\x7e\x80-\xff]/.test(text);
export const isSent = what => $$coded("Error", "ERR_HTTP_HEADERS_SENT", `Cannot ${what} headers after they are sent to the client`);
export const isDestroyed = what => $$coded("Error", "ERR_STREAM_DESTROYED", `Cannot call ${what} after a stream was destroyed`);
export const oddIn = (what, name) => $$coded("TypeError", "ERR_INVALID_CHAR", `Invalid character in ${what}${name === undefined ? "" : ` ["${name}"]`}`);
export const badTrailer = () => $$coded("Error", "ERR_HTTP_TRAILER_INVALID", "Trailers are invalid with this transfer encoding");
export const noBody = () => $$coded("Error", "ERR_HTTP_BODY_NOT_ALLOWED", "Adding content for this request method or response status is not allowed.");
export const otherLength = (is, said) => $$coded("Error", "ERR_HTTP_CONTENT_LENGTH_MISMATCH", `Response body's content-length of ${is} byte(s) does not match the content-length of ${said} byte(s) set in header`);
const isOver = () => $$coded("Error", "ERR_STREAM_WRITE_AFTER_END", "write after end");

export function validateHeaderName(name, label) {
  if (typeof name !== "string" || !TOKEN.test(name)) throw $$coded("TypeError", "ERR_INVALID_HTTP_TOKEN", `${label || "Header name"} must be a valid HTTP token ["${name}"]`);
}

export function validateHeaderValue(name, value) {
  if (value === undefined) throw $$coded("TypeError", "ERR_HTTP_INVALID_HEADER_VALUE", `Invalid value "${value}" for header "${name}"`);
  if (isOdd(value)) throw oddIn("header content", name);
}

export function pairsOf(fields) {
  if (!Array.isArray(fields)) return Object.entries(fields);
  if (Array.isArray(fields[0])) return fields;
  if (fields.length % 2 !== 0) throw errors.ERR_INVALID_ARG_VALUE("headers", fields);
  return Array.from({ length: fields.length / 2 }, (_, i) => [fields[i * 2], fields[i * 2 + 1]]);
}

/** One for each line */
export function valuesOf(name, value) {
  return !Array.isArray(value) ? [value] : value.length > 1 && name.toLowerCase() === "cookie" ? [value.join("; ")] : value;
}

export function close(message) {
  if (message._closed) return;
  message.destroyed = message._closed = true;
  message.emit("close");
}

export function OutgoingMessage(options) {
  Stream.call(this);
  Object.assign(this, { outputData: [], outputSize: 0, writable: true, destroyed: false, _last: false, chunkedEncoding: false, shouldKeepAlive: true, maxRequestsOnConnectionReached: false, _defaultKeepAlive: true });
  Object.assign(this, { useChunkedEncodingByDefault: true, sendDate: false, _removedConnection: false, _removedContLen: false, _removedTE: false, strictContentLength: false, _contentLength: null, _hasBody: true, _trailer: "" });
  Object.assign(this, { finished: false, _headerSent: false, _closed: false, _header: null, _keepAliveTimeout: 0, [kWritten]: 0, [kNeedDrain]: false, [kCorked]: 0, [kSocket]: null, [kFields]: null, [kErrored]: null });
  Object.assign(this, { [kMost]: options?.highWaterMark ?? getDefaultHighWaterMark(), [kStrictBodies]: options?.rejectNonStandardBodyWrites ?? false });
}

Object.setPrototypeOf(OutgoingMessage.prototype, Stream.prototype);
Object.setPrototypeOf(OutgoingMessage, Stream);

const READ = {
  errored: it => it[kErrored],
  closed: it => it._closed,
  writableFinished: it => it.finished && it.outputSize === 0 && !it[kSocket]?.writableLength,
  writableObjectMode: () => false,
  writableLength: it => it.outputSize + (it[kSocket] ? it[kSocket].writableLength : 0),
  writableHighWaterMark: it => (it[kSocket] ? it[kSocket].writableHighWaterMark : it[kMost]),
  writableCorked: it => it[kCorked],
  headersSent: it => !!it._header,
  writableEnded: it => it.finished,
  writableNeedDrain: it => !it.destroyed && !it.finished && it[kNeedDrain],
};

export function reads(prototype, all) {
  for (const [name, read] of Object.entries(all)) {
    Object.defineProperty(prototype, name, {
      get() {
        return read(this);
      },
    });
  }
}

export function attach(message, socket) {
  for (let n = 0; n < message[kCorked]; n++) socket?.cork(), message[kSocket]?.uncork();
  message[kSocket] = socket;
}

reads(OutgoingMessage.prototype, READ);
for (const name of ["connection", "socket"]) {
  Object.defineProperty(OutgoingMessage.prototype, name, {
    get() {
      return this[kSocket];
    },
    set(socket) {
      attach(this, socket);
    },
  });
}

function fail(message, e, done) {
  if (!message.destroyed) process.nextTick(() => (done(e), message.destroyed || message.emit("error", e)));
}

function isStrict(it) {
  return it.strictContentLength && it._contentLength != null && it._hasBody && !it._removedContLen && !it.chunkedEncoding && !it.hasHeader("transfer-encoding");
}

function put(it, chunk, encoding, done, isLast) {
  if (typeof done !== "function") done = nothing;
  if (chunk === null) throw $$coded("TypeError", "ERR_STREAM_NULL_VALUES", "May not write null values to stream");
  if (typeof chunk !== "string" && !(chunk instanceof Uint8Array)) throw errors.ERR_INVALID_ARG_TYPE("chunk", "of type string or an instance of Buffer or Uint8Array", chunk);
  if (it.destroyed) return process.nextTick(done, it.finished ? isOver() : isDestroyed("write")), false;
  if (it.finished) return fail(it, isOver(), done), false;
  const length = typeof chunk === "string" ? Buffer.byteLength(chunk, encoding) : chunk.byteLength, total = it[kWritten] + length;
  if (isStrict(it) && (isLast ? total !== it._contentLength : total > it._contentLength)) throw otherLength(total, it._contentLength);
  if (it.strictContentLength) it[kWritten] = total;
  if (!it._header) {
    if (isLast) it._contentLength = length;
    it._implicitHeader();
  }
  if (!it._hasBody && it[kStrictBodies]) throw noBody();
  if (!it._hasBody) return process.nextTick(done), true;
  if (done !== nothing && it[kSocket]?.destroyed) process.nextTick(done, it[kSocket]._writableState?.errored || isDestroyed("write")), (done = nothing);
  const { socket } = it;
  if (!isLast && socket && !socket.writableCorked) socket.cork(), process.nextTick(() => socket.uncork());
  if (!it.chunkedEncoding || chunk.length === 0) return it._send(chunk, encoding, done);
  it._send(length.toString(16) + "\r\n", "latin1", null);
  it._send(chunk, encoding, null);
  return it._send("\r\n", "latin1", done);
}

function atEnd(it, done) {
  it.once("finish", done);
  (it[kAtEnd] ??= []).push(done);
}

function finish(it, e) {
  const all = it[kAtEnd];
  it[kAtEnd] = undefined;
  if ((it[kFinishesAnyway] && it[kSocket] && !it._closed) || (!e && !it.socket?._hadError)) return void it.emit("finish");
  for (const done of all ?? []) done((e ??= it[kErrored] ?? it[kSocket]?.errored ?? isDestroyed("end")));
}

Object.assign(OutgoingMessage.prototype, {
  cork() {
    this[kCorked]++;
    this[kSocket]?.cork();
  },

  uncork() {
    this[kCorked]--;
    this[kSocket]?.uncork();
  },

  setTimeout(ms, done) {
    if (done) this.on("timeout", done);
    if (this[kSocket]) this[kSocket].setTimeout(ms);
    else this.once("socket", socket => socket.setTimeout(ms));
    return this;
  },

  destroy(e) {
    if (this.destroyed) return this;
    this.destroyed = true;
    this[kErrored] = e;
    if (this[kSocket]) this[kSocket].destroy(e);
    else process.nextTick(close, this);
    return this;
  },

  _send(data, encoding, done) {
    if (!this._headerSent && this._header !== null) {
      if (typeof data === "string" && (!encoding || encoding === "utf8" || encoding === "latin1")) data = this._header + data;
      else this.outputData.unshift({ data: this._header, encoding: "latin1", callback: null }), (this.outputSize += this._header.length);
      this._headerSent = true;
    }
    return this._writeRaw(data, encoding, done);
  },

  _writeRaw(data, encoding, done) {
    const socket = this[kSocket];
    if (typeof encoding === "function") [encoding, done] = [null, encoding];
    if (socket?.destroyed) return typeof done === "function" && process.nextTick(done, socket.errored ?? isDestroyed("write")), false;
    if (socket && socket._httpMessage === this && (socket.writable || socket.errored)) return this._flushOutput(socket), socket.write(data, encoding, done);
    this.outputData.push({ data, encoding, callback: done });
    return (this.outputSize += data.length) < this[kMost];
  },

  _storeHeader(head, fields, hasCheckedTrailer = false) {
    const isOwn = fields === this[kFields], has = new Set();
    for (const [name, given] of !fields ? [] : isOwn ? Object.values(fields) : pairsOf(fields)) {
      if (!isOwn) validateHeaderName(name);
      const key = name.toLowerCase();
      $$check(key !== "content-disposition" || !this._contentLength || !/[^\0-\x7f]/.test(given));
      for (const value of valuesOf(name, given)) {
        if (!isOwn) validateHeaderValue(name, value);
        head += name + ": " + value + "\r\n";
        has.add(key);
        if (key === "connection") (this._removedConnection = false), CLOSE.test(value) ? (this._last = true) : (this.shouldKeepAlive = true);
        if (key === "transfer-encoding") (this._removedTE = false), (this.chunkedEncoding ||= CHUNKED.test(value));
        if (key === "content-length") (this._removedContLen = false), (this._contentLength = +value);
        if (key === "keep-alive") this._defaultKeepAlive = false;
      }
    }
    if (this.sendDate && !has.has("date")) head += "Date: " + new Date().toUTCString() + "\r\n";
    if (this.chunkedEncoding && (this.statusCode === 204 || this.statusCode === 304)) this.chunkedEncoding = this.shouldKeepAlive = false;
    if (this._removedConnection) {
      this._last = !this.shouldKeepAlive;
    } else if (!has.has("connection")) {
      const stays = this.shouldKeepAlive && (has.has("content-length") || this.useChunkedEncodingByDefault || this.agent);
      if (!stays) this._last = true;
      head += !stays || this.maxRequestsOnConnectionReached ? "Connection: close\r\n" : "Connection: keep-alive\r\n" + (this._defaultKeepAlive ? patienceOf(this) : "");
    }
    if (!has.has("content-length") && !has.has("transfer-encoding")) {
      if (!this._hasBody) this.chunkedEncoding = false;
      else if (!this.useChunkedEncodingByDefault) this._last = true;
      else if (!has.has("trailer") && !this._removedContLen && typeof this._contentLength === "number") head += "Content-Length: " + this._contentLength + "\r\n";
      else if (!this._removedTE) (head += "Transfer-Encoding: chunked\r\n"), (this.chunkedEncoding = true);
      else this._last = true;
    }
    if (this.chunkedEncoding !== true && has.has("trailer") && !hasCheckedTrailer) throw badTrailer();
    this._header = head + "\r\n";
    this._headerSent = false;
    if (has.has("expect")) this._send("");
  },

  setHeader(name, value) {
    if (this._header) throw isSent("set");
    validateHeaderName(name);
    validateHeaderValue(name, value);
    (this[kFields] ??= { __proto__: null })[name.toLowerCase()] = [name, value];
    return this;
  },

  setHeaders(all) {
    if (this._header) throw isSent("set");
    if (!all || Array.isArray(all) || typeof all.keys !== "function" || typeof all.get !== "function") throw errors.ERR_INVALID_ARG_TYPE("headers", "an instance of Headers or Map", all);
    let cookies;
    for (const [name, value] of all) name === "set-cookie" ? (cookies ??= []).push(...(Array.isArray(value) ? value : [value])) : this.setHeader(name, value);
    if (cookies) this.setHeader("set-cookie", cookies);
    return this;
  },

  appendHeader(name, value) {
    if (this._header) throw isSent("append");
    validateHeaderName(name);
    const found = this[kFields]?.[name.toLowerCase()];
    if (!found) return this.setHeader(name, value);
    validateHeaderValue(name, value);
    if (!Array.isArray(found[1])) found[1] = [found[1]];
    found[1].push(...(Array.isArray(value) ? value : [value]));
    return this;
  },

  getHeader(name) {
    errors.expectString(name, "name");
    return this[kFields]?.[name.toLowerCase()]?.[1];
  },

  getHeaderNames() {
    return Object.keys(this[kFields] ?? {});
  },

  getRawHeaderNames() {
    return Object.values(this[kFields] ?? {}).map(([name]) => name);
  },

  getHeaders() {
    const all = { __proto__: null };
    for (const [key, [, value]] of Object.entries(this[kFields] ?? {})) all[key] = value;
    return all;
  },

  hasHeader(name) {
    errors.expectString(name, "name");
    return !!this[kFields]?.[name.toLowerCase()];
  },

  removeHeader(name) {
    errors.expectString(name, "name");
    if (this._header) throw isSent("remove");
    const key = name.toLowerCase();
    if (key === "connection") this._removedConnection = true;
    if (key === "content-length") this._removedContLen = true;
    if (key === "transfer-encoding") this._removedTE = true;
    if (key === "date") this.sendDate = false;
    if (this[kFields] !== null) delete this[kFields][key];
  },

  _implicitHeader() {
    throw $$coded("Error", "ERR_METHOD_NOT_IMPLEMENTED", "The _implicitHeader() method is not implemented");
  },

  write(chunk, encoding, done) {
    if (typeof encoding === "function") [encoding, done] = [null, encoding];
    const takesMore = put(this, chunk, encoding, done, false);
    if (!takesMore) this[kNeedDrain] = true;
    return takesMore;
  },

  addTrailers(fields) {
    this._trailer = "";
    for (const [name, given] of Array.isArray(fields) ? fields : Object.entries(fields)) {
      validateHeaderName(name, "Trailer name");
      for (const value of !Array.isArray(given) ? [given] : given.length > 1 ? given : [given.join("; ")]) {
        if (isOdd(value)) throw oddIn("trailer content", name);
        this._trailer += name + ": " + value + "\r\n";
      }
    }
  },

  end(chunk, encoding, done) {
    if (typeof chunk === "function") [chunk, encoding, done] = [null, null, chunk];
    else if (typeof encoding === "function") [encoding, done] = [null, encoding];
    if (this.finished) {
      if (chunk) fail(this, isOver(), typeof done === "function" ? done : nothing);
      else if (typeof done === "function" && !this.writableFinished) atEnd(this, done);
      else if (typeof done === "function") done($$coded("Error", "ERR_STREAM_ALREADY_FINISHED", "Cannot call end after a stream was finished"));
      return this;
    }
    if (chunk || !this._header) this[kSocket]?.cork();
    if (chunk) put(this, chunk, encoding, null, true);
    else if (!this._header) (this._contentLength = 0), this._implicitHeader();
    if (typeof done === "function") atEnd(this, done);
    if (isStrict(this) && this[kWritten] !== this._contentLength) throw otherLength(this[kWritten], this._contentLength);
    const last = this[kSocket]?.destroyed ? nothing : e => finish(this, e);
    if (this._hasBody && this.chunkedEncoding) this._send("0\r\n" + this._trailer + "\r\n", "latin1", last);
    else if (!this._headerSent || this.writableLength || chunk) this._send("", "latin1", last);
    else process.nextTick(finish, this);
    if (this[kSocket]) (this[kSocket]._writableState.corked = 1), this[kSocket].uncork();
    this[kCorked] = 1;
    this.uncork();
    this.finished = true;
    if (this.outputData.length === 0 && this[kSocket]?._httpMessage === this) this._finish();
    return this;
  },

  _finish() {
    this.emit("prefinish");
  },

  _flush() {
    const socket = this[kSocket], drained = () => {
      if (!this[kNeedDrain] || this.writableLength !== 0) return;
      this[kNeedDrain] = false;
      if (!this.destroyed && !this.finished) this.emit("drain");
    };
    if (!socket?.writable) return;
    if (this[kNeedDrain]) process.nextTick(drained);
    this._flushOutput(socket);
    if (this.finished) this._finish();
  },

  _flushOutput(socket) {
    if (this.outputData.length === 0) return;
    let takesMore;
    socket.cork();
    for (const { data, encoding, callback } of this.outputData) takesMore = socket.write(data, encoding, callback);
    socket.uncork();
    [this.outputData, this.outputSize] = [[], 0];
    return takesMore;
  },

  flushHeaders() {
    if (!this._header) this._implicitHeader();
    this._send("");
  },

  pipe() {
    this.emit("error", $$coded("Error", "ERR_STREAM_CANNOT_PIPE", "Cannot pipe, not readable"));
  },
});

export function patienceOf({ _keepAliveTimeout: time, _maxRequestsPerSocket: most }) {
  return time ? `Keep-Alive: timeout=${Math.floor(time / 1000)}${~~most > 0 ? ", max=" + most : ""}\r\n` : "";
}

$$unlisted(OutgoingMessage.prototype, "_onPendingData _isLenientHeaderValidation _renderHeaders _headers _headerNames headers");

OutgoingMessage.prototype[captureRejectionSymbol] = function (e) {
  this.destroy(e);
};

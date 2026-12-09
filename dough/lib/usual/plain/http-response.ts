"use dough";
import { Duplex } from "node:stream";
import { format } from "node:util";
import { STATUS_CODES } from "./http-messages.ts";
import { attach, badTrailer, CHUNKED, CLOSE, close, isDestroyed, isOdd, isSent, kErrored, kFields, kFinishesAnyway, kNeedDrain, kSocket, kStrictBodies, noBody, oddIn, otherLength } from "./http-outgoing.ts";
import { OutgoingMessage, pairsOf, patienceOf, reads, validateHeaderName, validateHeaderValue, valuesOf } from "./http-outgoing.ts";

const errors = require("internal/errors"), base = OutgoingMessage.prototype, LINK = /^(?:<[^>]*>)(?:\s*;\s*[^;"\s=]+(?:=(")?[^;"\s]*\1)?)*$/;
const kSeen = Symbol("seen"), kStatus = Symbol("status"), kFrozen = Symbol("frozen"), kFromEnd = Symbol("from end"), kChunks = Symbol("chunks"), kLately = Symbol("lately"), kSent = Symbol("sent");

/** It answers a request to a server of the library. */
export const kServed = Symbol("served"), kStays = Symbol("stays");

/** What is there when the connection has been given back */
class Socket extends Duplex {
  bytesRead = 0;
  bytesWritten = 0;
  connecting = false;
  timeout = 0;
  isServer = false;
  localAddress = "127.0.0.1";
  localFamily = "IPv4";
  localPort = 80;
  pending = false;

  constructor(message) {
    super();
    this._httpMessage = message;
  }

  _read() {}

  _write(chunk, encoding, done) {
    done();
  }

  destroy() {
    this._httpMessage?.destroy?.();
    return super.destroy();
  }

  static {
    for (const name of ["connect", "ref", "unref", "resetAndDestroy", "setKeepAlive", "setNoDelay", "setTimeout"]) {
      this.prototype[name] = function () {
        return this;
      };
    }
  }
}

$$unlisted(Socket.prototype, "address bufferSize readyState _onTimeout");

export function ServerResponse(req, options) {
  if (!(this instanceof ServerResponse)) return new ServerResponse(req, options);
  OutgoingMessage.call(this, options);
  Object.assign(this, { req, sendDate: true, _sent100: false, _expect_continue: false, statusCode: 200, statusMessage: undefined, [kServed]: !!req[kServed], [kLately]: 0, [kSent]: 0 });
  if (req.method === "HEAD") this._hasBody = false;
  if (req.httpVersionMajor < 1 || req.httpVersionMinor < 1) (this.useChunkedEncodingByDefault = CHUNKED.test(req.headers?.te ?? "")), (this.shouldKeepAlive = false);
}

Object.setPrototypeOf(ServerResponse.prototype, base);
Object.setPrototypeOf(ServerResponse, OutgoingMessage);

const ofBase = (it, name) => Reflect.get(base, name, it);

reads(ServerResponse.prototype, {
  headers: it => it.getHeaders(),
  writableCorked: it => (it[kServed] && it[kSocket] ? it[kSocket].writableCorked : ofBase(it, "writableCorked")),
  writableNeedDrain: it => (!it[kServed] || !it[kSocket] ? ofBase(it, "writableNeedDrain") : !it.destroyed && !it.finished && (it[kNeedDrain] || it[kLately] >= it.writableHighWaterMark)),
  writableLength: it => (!it[kServed] ? ofBase(it, "writableLength") : it.writableFinished ? 0 : it[kLately] + ofBase(it, "writableLength")),
});

for (const name of ["socket", "connection"]) {
  Object.defineProperty(ServerResponse.prototype, name, {
    get() {
      return this[kSeen] !== undefined ? this[kSeen] : (this[kSeen] = new Socket(this));
    },
    set(socket) {
      this[kSeen] = socket ?? undefined;
      attach(this, socket);
    },
  });
}

export function letWait(res) {
  res[kSeen] = null;
}

function statusOf(given) {
  if ((given | 0) < 100 || (given | 0) > 999) throw $$coded("RangeError", "ERR_HTTP_INVALID_STATUS_CODE", `Invalid status code: ${format("%s", given)}`);
  return given | 0;
}

function noteStatus(res, status) {
  if (status === 204 || status === 304 || (status >= 100 && status <= 199)) res._hasBody = false;
}

function comesInChunks(res) {
  const { "transfer-encoding": coding, "content-length": length } = res[kFields] ?? {};
  return coding !== undefined ? CHUNKED.test(coding[1]) : length === undefined && res._hasBody !== false && !res._removedTE && res.useChunkedEncodingByDefault === true;
}

function endsAtClose(res) {
  const { "transfer-encoding": coding, "content-length": length, trailer } = res[kFields] ?? {};
  if (res._hasBody === false || length !== undefined) return false;
  if (coding !== undefined) return !CHUNKED.test(coding[1]);
  return res._removedTE && (trailer !== undefined || res._removedContLen || typeof res._contentLength !== "number");
}

function begin(res, status, message, fields, isAskedFor) {
  if (res._header) throw isSent("writeHead");
  status = statusOf(status);
  if (typeof message === "string") res.statusMessage = message;
  else (res.statusMessage ||= STATUS_CODES[status] || "unknown"), (fields ??= message);
  if (isOdd(res.statusMessage)) throw oddIn("statusMessage");
  noteStatus(res, (res.statusCode = status));
  const isList = Array.isArray(fields), copied = value => (Array.isArray(value) ? [...value] : value), hasBadTrailer = () => !comesInChunks(res) && res[kFields]?.trailer !== undefined;
  const pairs = fields ? pairsOf(fields) : [];
  if (isList && !Array.isArray(fields[0])) {
    if (hasBadTrailer()) throw badTrailer();
    for (const [name] of pairs) res.removeHeader(name);
  }
  for (const pair of pairs) if (isList && Array.isArray(fields[0]) ? pair : pair[0]) res[isList ? "appendHeader" : "setHeader"](pair[0], copied(pair[1]));
  if (isAskedFor && hasBadTrailer()) throw (res.removeHeader("trailer"), badTrailer());
  res[kStatus] = [res.statusCode, res.statusMessage];
  res[kFrozen] = !res[kFromEnd] && !res.hasHeader("content-length") && !res.hasHeader("transfer-encoding");
  if (res[kServed]) return (res._header = " "), res;
  if (res._expect_continue && !res._sent100) res.shouldKeepAlive = false;
  const isLast = endsAtClose(res);
  if (isLast) res.shouldKeepAlive = false;
  if (isOdd(`${res.statusMessage}`)) throw oddIn("statusMessage");
  res._storeHeader(`HTTP/1.1 ${res.statusCode | 0} ${res.statusMessage}\r\n`, res[kFields], true);
  if (isLast) res._last = true;
  return res;
}

/** `length` is that of the body, if all of it is there. */
function headOf(res, length) {
  const fields = res[kFields] ?? {}, { "transfer-encoding": coding, "content-length": size, connection } = fields, [status, message] = res[kStatus] ?? [res.statusCode, res.statusMessage];
  const isAncient = res.req.httpVersionMinor === 0, isDefective = coding !== undefined && (status === 204 || status === 304), canStay = !!res.useChunkedEncodingByDefault || size !== undefined;
  let head = `HTTP/1.1 ${status} ${message || ($$check(STATUS_CODES[status]), STATUS_CODES[status])}\r\n`, untilClose = false, isForced = false, isChunked = false;
  for (const [key, [name, value]] of Object.entries(fields)) for (const it of valuesOf(key, value)) head += `${name}: ${it}\r\n`;
  if ((connection && CLOSE.test(connection[1])) || isDefective) res._last = true;
  if (size === undefined && coding === undefined) {
    const isFrozen = res._removedContLen || res[kFrozen];
    untilClose = res._hasBody !== false && (!res.useChunkedEncodingByDefault || res._removedTE || (isFrozen && isAncient));
    isForced = res._hasBody !== false && !untilClose && isFrozen;
  } else if (coding !== undefined && res._hasBody !== false) {
    isChunked = CHUNKED.test(coding[1]);
    untilClose = !isChunked && size === undefined;
  }
  if (untilClose) res._last = true;
  if (res._expect_continue && !res._sent100 && !connection) res.shouldKeepAlive = false;
  const date = res.sendDate && !fields.date ? `Date: ${new Date().toUTCString()}\r\n` : "", says = !res._removedConnection && !connection;
  const stays = says && !isDefective && !untilClose && canStay && !res.maxRequestsOnConnectionReached && res.shouldKeepAlive !== false && res.req[kStays];
  const words = !says ? "" : stays ? "Connection: keep-alive\r\n" + (fields["keep-alive"] ? "" : patienceOf(res)) : "Connection: close\r\n";
  if (res._removedConnection ? res.shouldKeepAlive === false : says && !stays && (res.shouldKeepAlive === false || !canStay)) res._last = true;
  head += words.includes(", max=") ? words + date : date + words;
  const isOpen = res._hasBody !== false && !untilClose && !isForced && !isChunked && size === undefined, wantsChunks = isOpen && (length === undefined || (!isAncient && res._trailer !== "" && comesInChunks(res)));
  res[kChunks] = isForced || isChunked || (wantsChunks && !isAncient);
  if (isForced || (wantsChunks && !isAncient)) head += "Transfer-Encoding: chunked\r\n";
  else if (isOpen && !wantsChunks) head += `Content-Length: ${length}\r\n`;
  return Buffer.from(head + "\r\n", "latin1");
}

function bytesOf(chunk, encoding) {
  if (chunk == null) return Buffer.alloc(0);
  if (typeof chunk === "string" || chunk instanceof String) return Buffer.from(`${chunk}`, encoding || undefined);
  if (ArrayBuffer.isView(chunk)) return Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
  if (chunk instanceof ArrayBuffer) return Buffer.from(chunk);
  throw errors.ERR_INVALID_ARG_TYPE("chunk", "of type string or an instance of Buffer or Uint8Array", chunk);
}

/** It tells whether all has gone out. */
function send(res, bytes, isLast, done, hadHead) {
  const parts = res._headerSent ? [] : [headOf(res, isLast ? bytes.length : undefined)], said = +(res._contentLength ?? res.getHeader("content-length") ?? NaN), total = res[kSent] + bytes.length;
  const isStrict = res.strictContentLength && (isLast || hadHead) && res._hasBody && !res.chunkedEncoding && !res.hasHeader("transfer-encoding") && said === said;
  if (isStrict && (isLast ? total !== said : total > said)) throw (send(res, bytes.subarray(0, 0), false, undefined, false), otherLength(total, said));
  res[kSent] = total;
  [res._header, res._headerSent] = [" ", true];
  if (res[kChunks] && bytes.length > 0) parts.push(Buffer.from(bytes.length.toString(16) + "\r\n"), bytes, Buffer.from("\r\n"));
  else if (res._hasBody) parts.push(bytes);
  if (res[kChunks] && isLast) parts.push(Buffer.from(`0\r\n${comesInChunks(res) ? res._trailer : ""}\r\n`, "latin1"));
  base._writeRaw.call(res, parts.length === 1 ? parts[0] : Buffer.concat(parts), null, done);
  return res.outputSize === 0 && res[kSocket].writableLength === 0;
}

function settleHead(res, isFromEnd) {
  if (res._header || (res.writeHead === writeHead && res._implicitHeader === _implicitHeader)) return;
  res[kFromEnd] = isFromEnd;
  try {
    res.writeHead(res.statusCode, res.statusMessage);
  } finally {
    res[kFromEnd] = false;
  }
}

function checkHead(res) {
  if (res._header) return;
  res.statusCode = statusOf(res.statusCode);
  if (res.statusMessage !== undefined && isOdd(res.statusMessage)) throw oddIn("statusMessage");
  noteStatus(res, res.statusCode);
}

function usual(res, chunk) {
  if (typeof chunk === "string" || typeof chunk === "function" || chunk == null) return chunk;
  if (!res._header) noteStatus(res, res.statusCode);
  return !res._hasBody ? "" : ArrayBuffer.isView(chunk) || chunk instanceof ArrayBuffer || chunk instanceof String ? bytesOf(chunk) : chunk;
}

function ordered(chunk, encoding, done) {
  return typeof chunk === "function" ? [undefined, undefined, chunk] : typeof encoding === "function" ? [chunk, undefined, encoding] : [chunk, encoding, typeof done === "function" ? done : undefined];
}

const isGone = res => res._closed || !!res.req.client.destroyed;

function whenClosed() {
  if (this._httpMessage) close(this._httpMessage);
}

function writeHead(status, message, fields) {
  return begin(this, status, message, fields, true);
}

function _implicitHeader() {
  if (this._header) return;
  if (this.writeHead === writeHead) begin(this, this.statusCode, undefined, undefined, false);
  else this.writeHead(this.statusCode);
}

Object.assign(ServerResponse.prototype, {
  statusCode: 200,
  _ended: false,
  [kFinishesAnyway]: true,
  writeHead,
  _implicitHeader,

  writeInformation(status, fields, done) {
    if (this.headersSent) throw isSent("write");
    errors.expectInteger(status, "statusCode", 100, 199);
    if (status === 101) throw $$coded("RangeError", "ERR_HTTP_INVALID_STATUS_CODE", "Invalid status code: 101");
    if (fields != null && !Array.isArray(fields)) errors.expectObject(fields, "headers");
    const lines = pairsOf(fields ?? []).map(([name, value]) => (validateHeaderName(name), validateHeaderValue(name, value), `${name}: ${value}\r\n`));
    return this._writeRaw(`HTTP/1.1 ${status} ${STATUS_CODES[status] || "unknown"}\r\n${lines.join("")}\r\n`, "ascii", done);
  },

  writeEarlyHints(hints, done) {
    errors.expectObject(hints, "hints");
    const { link, ...rest } = hints;
    if (link == null) return;
    const all = Array.isArray(link) ? link : [link], wrong = all.findIndex(it => (all !== link && typeof it !== "string") || it === undefined || !LINK.test(it) || /[\r\n]/.test(it));
    if (wrong >= 0) throw errors.ERR_INVALID_ARG_VALUE("hints", all[wrong], 'must be an array or string of format "</styles.css>; rel=preload; as=style"');
    if (all.length === 0) return;
    this.writeInformation(103, { Link: all.join(", "), ...rest }, done);
  },

  writeProcessing(done) {
    return this.writeInformation(102, null, done);
  },

  writeContinue(done) {
    this.writeInformation(100, null, done);
    this._sent100 = true;
  },

  write(...given) {
    if (!this[kServed] || this.finished || this.destroyed) return base.write.call(this, usual(this, this[kServed] ? (given[0] ?? "") : given[0]), given[1], given[2]);
    const [chunk, encoding, done] = ordered(...given), hadHead = !!this._header;
    settleHead(this, false);
    checkHead(this);
    if (isGone(this)) return done && process.nextTick(done, this[kSocket]?.errored ?? isDestroyed("write")), false;
    if (!this._hasBody) {
      if ((chunk || chunk === "") && this[kStrictBodies]) throw noBody();
      this._implicitHeader();
      if (done) process.nextTick(done);
      return true;
    }
    const bytes = bytesOf(chunk, encoding), waits = !this[kSocket], socket = this[kSocket];
    const drained = e => {
      done?.(e);
      if (e || !this[kNeedDrain] || socket?.writableLength > 0) return;
      this[kNeedDrain] = false;
      this.emit("drain");
    };
    if (!send(this, bytes, false, drained, hadHead) && !(socket?.writableCorked > 0)) return !(this[kNeedDrain] = !waits || this.outputSize >= this.writableHighWaterMark);
    const written = chunk ? (typeof chunk === "string" ? bytes.length : chunk.length) : 0;
    if (!(written > 0)) return this[kLately] < this.writableHighWaterMark;
    if (this[kLately] === 0) {
      process.nextTick(() => {
        const isOwed = this[kLately] >= this.writableHighWaterMark;
        this[kLately] = 0;
        if (isOwed && !this.destroyed && !this.finished && !this[kNeedDrain]) this.emit("drain");
      });
    }
    this[kLately] += written + (this.getHeader("content-length") === undefined ? written.toString(16).length + 4 : 0);
    return this[kLately] < this.writableHighWaterMark;
  },

  end(...given) {
    if (!this[kServed] || this.finished) return base.end.call(this, usual(this, given[0]), given[1], given[2]);
    let [chunk, encoding, done] = ordered(...given), isTold = false;
    const isDropped = !!chunk && this.destroyed, over = () => {
      this.finished = true;
      process.nextTick(() => (this._ended = true));
    };
    const tell = () => {
      if (isTold) return;
      isTold = true;
      process.nextTick(close, this);
      this.emit("finish");
      try {
        done?.();
      } catch (e) {
        this.emit("error", e);
      }
    };
    checkHead(this);
    if (chunk && !isDropped && !this._hasBody && this[kStrictBodies]) throw noBody();
    if (isDropped || !this._hasBody) chunk = undefined;
    if (!isDropped) settleHead(this, true);
    if (isGone(this)) {
      if (!isDropped || this._header) [this._header, this._headerSent] = [" ", true];
      over();
      this.emit("prefinish");
      return this;
    }
    const bytes = bytesOf(chunk, encoding), isWhole = !this._headerSent, socket = this[kSocket];
    if (socket?._writableState.corked) (socket._writableState.corked = 1), socket.uncork();
    const isOut = send(this, bytes, true, e => e || isOut || process.nextTick(tell), true);
    if (isWhole) this._contentLength = bytes.length;
    over();
    if (socket) this.emit("prefinish");
    if (isOut) process.nextTick(tell);
    return this;
  },

  flushHeaders() {
    if (!this._header) this._implicitHeader === _implicitHeader ? this.writeHead(this.statusCode) : this._implicitHeader();
    if (!this[kServed]) return base.flushHeaders.call(this);
    if (this._headerSent || this[kFromEnd]) return;
    if (isGone(this)) this._headerSent = true;
    else send(this, Buffer.alloc(0), false, undefined, true);
  },

  _send(data, encoding, done) {
    $$check(!this[kServed]);
    return base._send.call(this, data, encoding, done);
  },

  assignSocket(socket) {
    if (socket._httpMessage) throw $$coded("Error", "ERR_HTTP_SOCKET_ASSIGNED", "ServerResponse has an already assigned socket");
    socket._httpMessage = this;
    if (!this[kServed]) socket.on("close", whenClosed);
    this.socket = socket;
    this.emit("socket", socket);
    this._flush();
  },

  detachSocket(socket) {
    if (socket?._httpMessage === this) socket.removeListener("close", whenClosed)._httpMessage = null;
    this.socket = null;
  },

  destroy(e) {
    if (this.destroyed) return this;
    this.destroyed = true;
    this[kErrored] = e;
    if (this[kSocket]) this[kSocket].destroy(e);
    else process.nextTick(close, this);
    return this;
  },
});

$$lacks(ServerResponse.prototype, "_callPendingCallbacks");

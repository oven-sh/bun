// From Bun's src/js/internal/quic/quic by tools/port-node.ts
"use strict";
const { $ERR_ILLEGAL_CONSTRUCTOR, $ERR_INTERNAL_ASSERTION, $ERR_INVALID_ARG_TYPE, $ERR_INVALID_ARG_VALUE, $ERR_INVALID_STATE, $ERR_INVALID_THIS, $ERR_MISSING_ARGS, $ERR_OUT_OF_RANGE, $ERR_QUIC_CONNECTION_FAILED, $ERR_QUIC_ENDPOINT_CLOSED, $ERR_QUIC_OPEN_STREAM_FAILED, $ERR_QUIC_STREAM_ABORTED, $ERR_QUIC_STREAM_RESET, $ERR_QUIC_VERSION_NEGOTIATION_ERROR, $private } = require("internal/node-natives");
var { uncurryThis, SafeSet } = require("internal/bun/primordials"), { inspect, debuglog } = require("util"), { Buffer } = require("buffer"), {
  isArrayBuffer,
  isArrayBufferView,
  isDataView,
  isPromise,
  isSharedArrayBuffer,
  isKeyObject
} = require("util/types"), { SocketAddress, BlockList } = require("net"), X509Certificate;
function wrapCertificate(der) {
  if (der === void 0)
    return;
  return X509Certificate ??= require("crypto").X509Certificate, new X509Certificate(Buffer.from(der.buffer ?? der, der.byteOffset ?? 0, der.byteLength));
}
var ArrayIsArray = Array.isArray, StringPrototypeIncludes = uncurryThis(String.prototype.includes), { isInteger: NumberIsInteger, isNaN: NumberIsNaN } = Number, ArrayPrototypePush = uncurryThis(Array.prototype.push), ErrorCaptureStackTrace = Error.captureStackTrace, FunctionPrototypeBind = uncurryThis(Function.prototype.bind), { defineProperties: ObjectDefineProperties, keys: ObjectKeys } = Object, PromisePrototypeThen = uncurryThis(Promise.prototype.then), PromiseResolve = (value) => Promise.resolve(value), PromiseWithResolvers = () => Promise.withResolvers(), { asyncDispose: SymbolAsyncDispose, asyncIterator: SymbolAsyncIterator, dispose: SymbolDispose, iterator: SymbolIterator } = Symbol, DataViewPrototypeGetByteLength = uncurryThis(Object.getOwnPropertyDescriptor(DataView.prototype, "byteLength").get), DataViewPrototypeGetUint32 = uncurryThis(DataView.prototype.getUint32), TypedArrayPrototypeGetByteLength = uncurryThis(Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Uint8Array.prototype), "byteLength").get), debug = debuglog("quic", (fn) => {
  debug = fn;
});
function assert(value, message) {
  if (!value)
    throw $ERR_INTERNAL_ASSERTION(message || "Internal assertion failed");
}
function noop() {}
function markPromiseAsHandled(promise) {
  PromisePrototypeThen(promise, noop, noop);
}
var {
  Endpoint: Endpoint_,
  setCallbacks,
  CC_ALGO_RENO_STR: CC_ALGO_RENO,
  CC_ALGO_CUBIC_STR: CC_ALGO_CUBIC,
  CC_ALGO_BBR_STR: CC_ALGO_BBR,
  DEFAULT_CIPHERS,
  DEFAULT_GROUPS,
  PREFERRED_ADDRESS_IGNORE: kPreferredAddressIgnore,
  PREFERRED_ADDRESS_USE: kPreferredAddressUse,
  DEFAULT_PREFERRED_ADDRESS_POLICY: kPreferredAddressDefault,
  STREAM_DIRECTION_BIDIRECTIONAL: kStreamDirectionBidirectional,
  STREAM_DIRECTION_UNIDIRECTIONAL: kStreamDirectionUnidirectional,
  CLOSECONTEXT_CLOSE: kCloseContextClose,
  CLOSECONTEXT_BIND_FAILURE: kCloseContextBindFailure,
  CLOSECONTEXT_LISTEN_FAILURE: kCloseContextListenFailure,
  CLOSECONTEXT_RECEIVE_FAILURE: kCloseContextReceiveFailure,
  CLOSECONTEXT_SEND_FAILURE: kCloseContextSendFailure,
  CLOSECONTEXT_START_FAILURE: kCloseContextStartFailure,
  QUIC_STREAM_HEADERS_KIND_INITIAL: kHeadersKindInitial,
  QUIC_STREAM_HEADERS_KIND_HINTS: kHeadersKindHints,
  QUIC_STREAM_HEADERS_KIND_TRAILING: kHeadersKindTrailing,
  QUIC_STREAM_HEADERS_FLAGS_NONE: kHeadersFlagsNone,
  QUIC_STREAM_HEADERS_FLAGS_TERMINAL: kHeadersFlagsTerminal
} = require("internal/quic/binding"), kHeadersKindName = [];
kHeadersKindName[kHeadersKindHints] = "hints";
kHeadersKindName[kHeadersKindInitial] = "initial";
kHeadersKindName[kHeadersKindTrailing] = "trailing";
function ERR_QUIC_CONNECTION_FAILED() {
  return $ERR_QUIC_CONNECTION_FAILED("QUIC connection failed");
}
function ERR_QUIC_ENDPOINT_CLOSED(context, status) {
  return $ERR_QUIC_ENDPOINT_CLOSED(`QUIC endpoint closed: ${context} (${status})`);
}
function ERR_QUIC_OPEN_STREAM_FAILED() {
  return $ERR_QUIC_OPEN_STREAM_FAILED("Failed to open QUIC stream");
}
function ERR_QUIC_STREAM_ABORTED(message) {
  return $ERR_QUIC_STREAM_ABORTED(`${message}`);
}
function ERR_QUIC_STREAM_RESET(code) {
  return $ERR_QUIC_STREAM_RESET(`The QUIC stream was reset by the peer with error code ${code}`);
}
function ERR_QUIC_VERSION_NEGOTIATION_ERROR() {
  return $ERR_QUIC_VERSION_NEGOTIATION_ERROR("The QUIC session requires version negotiation");
}
function InternalSocketAddress(handle) {
  return handle;
}
function isBlob(value) {
  return value instanceof Blob;
}
function getKeyObjectHandle(key) {
  return key.export({ format: "pem", type: "pkcs8" });
}
function getKeyObjectType(key) {
  return key.type;
}
var FileHandleImpl = require("fs/promises")[$private.data].FileHandle, kFileLocked = Symbol("kFileLocked"), kFileHandle = Symbol("kFileHandle");
Object.defineProperty(FileHandleImpl.prototype, kFileHandle, {
  __proto__: null,
  get() {
    return this.fd;
  },
  configurable: !0
});
var FileHandle = {
  isFileHandle(value) {
    return value instanceof FileHandleImpl;
  }
}, { drainableProtocol, kValidatedSource } = require("internal/bun/streams/iter/types"), { toUint8Array, convertChunks } = require("internal/bun/streams/iter/utils"), { from: streamFrom, fromSync: streamFromSync } = require("internal/bun/streams/iter/from"), {
  validateAbortSignal,
  validateBoolean,
  validateFunction,
  validateInteger,
  validateObject,
  validateOneOf,
  validateString
} = require("internal/bun/validators"), {
  buildNgHeaderString,
  assertValidPseudoHeader,
  assertValidPseudoHeaderTrailer
} = require("internal/bun/quic/http2util"), kEmptyObject = { __proto__: null }, symbols = require("internal/bun/quic/symbols"), { kAttachFileHandle, kAvailable, kBlocked, kConnect, kDatagram, kDatagramStatus, kDrain, kEarlyDataRejected, kFinishClose, kGoaway, kHandshake, kHandshakeCompleted, kVerifyPeer, kHeaders, kOwner, kRemoveSession, kKeylog, kListen, kNewSession, kQlog, kRemoveStream, kNewStream, kNewToken, kOrigin, kStreamCallbacks, kStreamIdleTimeout, kPathValidation, kPrivateConstructor, kReset, kSessionTicket, kStopSending, kTrailers, kVersionNegotiation, kInspect } = symbols, { QuicEndpointStats, QuicStreamStats, QuicSessionStats, kCreateDisconnected } = require("internal/bun/quic/stats"), { QuicEndpointState, QuicSessionState, QuicStreamState } = require("internal/bun/quic/state"), { hasObserver, startPerf, stopPerf } = require("internal/bun/shared"), kPerfEntry = Symbol("kPerfEntry"), {
  onEndpointCreatedChannel,
  onEndpointListeningChannel,
  onEndpointClosingChannel,
  onEndpointClosedChannel,
  onEndpointErrorChannel,
  onEndpointBusyChangeChannel,
  onEndpointClientSessionChannel,
  onEndpointServerSessionChannel,
  onSessionOpenStreamChannel,
  onSessionReceivedStreamChannel,
  onSessionSendDatagramChannel,
  onSessionUpdateKeyChannel,
  onSessionClosingChannel,
  onSessionClosedChannel,
  onSessionReceiveDatagramChannel,
  onSessionReceiveDatagramStatusChannel,
  onSessionPathValidationChannel,
  onSessionNewTokenChannel,
  onSessionTicketChannel,
  onSessionVersionNegotiationChannel,
  onSessionOriginChannel,
  onSessionHandshakeChannel,
  onSessionGoawayChannel,
  onSessionEarlyRejectedChannel,
  onStreamClosedChannel,
  onStreamHeadersChannel,
  onStreamTrailersChannel,
  onStreamInfoChannel,
  onStreamResetChannel,
  onStreamBlockedChannel,
  onSessionErrorChannel,
  onEndpointConnectChannel
} = require("internal/bun/quic/diagnostics"), kMaxBatchChunks = 16;
async function* createBlobReaderIterable(reader, options = {}) {
  let { getReadError } = options, wakeup = PromiseWithResolvers();
  reader.setWakeup(wakeup.resolve);
  try {
    while (!0) {
      let batch = [], blocked = !1, eos = !1, error = null, pullStatus = 0, pullBuffer = null, onPull = (status, buffer) => {
        pullStatus = status, pullBuffer = buffer;
      };
      while (!0) {
        if (reader.pull(onPull), pullStatus === 0) {
          eos = !0;
          break;
        }
        if (pullStatus < 0) {
          error = typeof getReadError === "function" ? getReadError(pullStatus) : $ERR_INVALID_STATE("The reader is not readable");
          break;
        }
        if (pullStatus === 2) {
          blocked = !0;
          break;
        }
        if (ArrayPrototypePush(batch, new Uint8Array(pullBuffer)), batch.length >= kMaxBatchChunks)
          break;
      }
      if (batch.length > 0)
        yield batch;
      if (eos)
        return;
      if (error)
        throw error;
      if (blocked) {
        let fin = await wakeup.promise;
        if (wakeup = PromiseWithResolvers(), reader.setWakeup(wakeup.resolve), fin)
          continue;
      }
    }
  } finally {
    reader.setWakeup(void 0);
  }
}
var kNilDatagramId = 0n, endpointRegistry = new SafeSet, beingInspected = new SafeSet;
function inspectOnce(self, fields, options) {
  beingInspected.add(self);
  try {
    return inspect(fields, options);
  } finally {
    beingInspected.delete(self);
  }
}
var releaseEndpointSocket;
process.on("exit", () => {
  for (let endpoint of endpointRegistry)
    releaseEndpointSocket(endpoint);
});
setCallbacks({
  onEndpointClose(context, status) {
    debug("endpoint close callback", status), this[kOwner][kFinishClose](context, status);
  },
  onSessionNew(session) {
    debug("new server session callback", this[kOwner], session), this[kOwner][kNewSession](session);
  },
  onSessionClose(errorType, code, reason, errorName) {
    debug("session close callback", errorType, code, reason, errorName), this[kOwner][kFinishClose](errorType, code, reason, errorName);
  },
  onSessionApplication(settings) {
    debug("session application callback", settings, this[kOwner]);
  },
  onSessionGoaway(lastStreamId) {
    debug("session goaway callback", lastStreamId), this[kOwner][kGoaway](lastStreamId);
  },
  onSessionDatagram(uint8Array, early) {
    debug("session datagram callback", TypedArrayPrototypeGetByteLength(uint8Array), early), this[kOwner][kDatagram](uint8Array, early);
  },
  onSessionDatagramStatus(id, status) {
    debug("session datagram status callback", id, status), this[kOwner][kDatagramStatus](id, status);
  },
  onSessionHandshake(servername, protocol, cipher, cipherVersion, validationErrorReason, validationErrorCode, earlyDataAttempted, earlyDataAccepted) {
    debug("session handshake callback", servername, protocol, cipher, cipherVersion, validationErrorReason, validationErrorCode, earlyDataAttempted, earlyDataAccepted), this[kOwner][kHandshake](servername, protocol, cipher, cipherVersion, validationErrorReason, validationErrorCode, earlyDataAttempted, earlyDataAccepted);
  },
  onSessionPathValidation(result, newLocalAddress, newRemoteAddress, oldLocalAddress, oldRemoteAddress, preferredAddress) {
    debug("session path validation callback", this[kOwner]), this[kOwner][kPathValidation](result, newLocalAddress, newRemoteAddress, oldLocalAddress, oldRemoteAddress, preferredAddress);
  },
  onSessionTicket(ticket) {
    debug("session ticket callback", this[kOwner]), this[kOwner][kSessionTicket](ticket);
  },
  onSessionNewToken(token, address) {
    debug("session new token callback", this[kOwner]), this[kOwner][kNewToken](token, address);
  },
  onSessionEarlyDataRejected() {
    debug("session early data rejected callback", this[kOwner]), this[kOwner][kEarlyDataRejected]();
  },
  onSessionOrigin(origins) {
    debug("session origin callback", this[kOwner]), this[kOwner][kOrigin](origins);
  },
  onSessionVersionNegotiation(version, requestedVersions, supportedVersions) {
    debug("session version negotiation callback", version, requestedVersions, supportedVersions, this[kOwner]), this[kOwner][kVersionNegotiation](version, requestedVersions, supportedVersions);
  },
  onSessionKeyLog(line) {
    debug("session key log callback", line, this[kOwner]), this[kOwner][kKeylog](line);
  },
  onSessionQlog(data, fin) {
    if (this[kOwner] === void 0) {
      this._pendingQlog ??= [], this._pendingQlog.push(data, fin);
      return;
    }
    debug("session qlog callback", this[kOwner]), this[kOwner][kQlog](data, fin);
  },
  onStreamCreated(stream, direction) {
    let session = this[kOwner];
    if (debug("stream created callback", session, direction), session.destroyed) {
      stream.destroy();
      return;
    }
    session[kNewStream](stream, direction);
  },
  onStreamAvailable() {
    debug("stream available callback", this[kOwner]), this[kOwner][kAvailable]();
  },
  onStreamBlocked() {
    debug("stream blocked callback", this[kOwner]), this[kOwner][kBlocked]();
  },
  onStreamDrain() {
    debug("stream drain callback", this[kOwner]), this[kOwner][kDrain]();
  },
  onStreamClose(error) {
    if (error !== void 0)
      error = convertQuicError(error);
    else if (this[kOwner] && !this[kOwner].destroyed)
      error = streamResetError(this[kOwner]);
    debug(`stream ${this[kOwner].id} closed callback with error: ${error}`), this[kOwner][kFinishClose](error);
  },
  onStreamReset(error) {
    if (error !== void 0)
      error = convertQuicError(error);
    debug("stream reset callback", this[kOwner], error), this[kOwner][kReset](error);
  },
  onStreamStopSending(error) {
    if (error !== void 0)
      error = convertQuicError(error);
    debug("stream stop sending callback", this[kOwner], error), this[kOwner][kStopSending](error);
  },
  onStreamHeaders(headers, kind) {
    debug(`stream ${this[kOwner].id} headers callback`, headers, kind), this[kOwner][kHeaders](headers, kind);
  },
  onStreamTrailers() {
    debug("stream want trailers callback", this[kOwner]), this[kOwner][kTrailers]();
  }
});
function assertPrivateSymbol(privateSymbol) {
  if (privateSymbol !== kPrivateConstructor)
    throw $ERR_ILLEGAL_CONSTRUCTOR();
}
var kMaxQuicErrorCode = (1n << 62n) - 1n;

class QuicError extends Error {
  #errorCode;
  #type;
  static isQuicError(val) {
    return val != null && typeof val === "object" && #errorCode in val;
  }
  constructor(message, options = kEmptyObject) {
    validateString(message, "message"), validateObject(options, "options");
    let { errorCode, code = "ERR_QUIC_STREAM_ABORTED", type = "application" } = options;
    if (errorCode === void 0)
      throw $ERR_MISSING_ARGS("options.errorCode");
    if (typeof errorCode !== "bigint" && typeof errorCode !== "number")
      throw $ERR_INVALID_ARG_TYPE("options.errorCode", ["bigint", "number"], errorCode);
    validateString(code, "options.code"), validateOneOf(type, "options.type", ["transport", "application"]);
    let numericCode = BigInt(errorCode);
    if (numericCode < 0n || numericCode > kMaxQuicErrorCode)
      throw $ERR_OUT_OF_RANGE("options.errorCode", `>= 0 and <= ${kMaxQuicErrorCode}`, errorCode);
    super(message);
    this.code = code, this.#errorCode = numericCode, this.#type = type;
  }
  get errorCode() {
    return this.#errorCode;
  }
  get type() {
    return this.#type;
  }
}
function quicErrorMessage(prefix, errorCode, reason, errorName) {
  let msg = `${prefix} `;
  if (msg += errorName ? `${errorName} (${errorCode})` : `${errorCode}`, reason)
    msg += `: ${reason}`;
  return msg;
}
function makeQuicError(code, prefix, type, errorCode, reason, errorName) {
  let err = new QuicError(quicErrorMessage(prefix, errorCode, reason, errorName), { errorCode, code, type });
  if (ErrorCaptureStackTrace(err, makeQuicError), reason)
    err.reason = reason;
  if (errorName)
    err.errorName = errorName;
  return err;
}
function convertQuicError(error) {
  let type = error[0], code = error[1], reason = error[2], errorName = error[3];
  switch (type) {
    case "transport":
      return makeQuicError("ERR_QUIC_TRANSPORT_ERROR", "QUIC transport error", "transport", code, reason, errorName);
    case "application":
      return makeQuicError("ERR_QUIC_APPLICATION_ERROR", "QUIC application error", "application", code, reason, errorName);
    case "version_negotiation":
      return ERR_QUIC_VERSION_NEGOTIATION_ERROR();
    default:
      return makeQuicError("ERR_QUIC_TRANSPORT_ERROR", "QUIC transport error", "transport", code, reason, errorName);
  }
}
function errorToCloseOptions(error) {
  if (error === void 0 || error === null)
    return;
  return { code: 0x1n, type: "transport", reason: typeof error === "object" && error !== null && error.message ? `${error.message}` : `${error}` };
}
function safeCallbackInvoke(fn, owner, ...args) {
  try {
    let result = fn(...args, owner);
    if (isPromise(result))
      PromisePrototypeThen(result, void 0, (err) => {
        owner.destroy(err);
      });
  } catch (err) {
    owner.destroy(err);
  }
}
function invokeOnerror(fn, error) {
  try {
    let result = fn(error);
    if (isPromise(result))
      PromisePrototypeThen(result, void 0, (err) => {
        process.nextTick(() => {
          throw new SuppressedError(err, error, err?.message);
        });
      });
  } catch (err) {
    process.nextTick(() => {
      throw new SuppressedError(err, error, err?.message);
    });
  }
}
function validateBody(body) {
  if (body === void 0)
    return body;
  if (isArrayBuffer(body) || isSharedArrayBuffer(body) || isArrayBufferView(body) || isBlob(body))
    return body;
  if (typeof body === "string")
    return Buffer.from(body, "utf8");
  if (FileHandle.isFileHandle(body)) {
    if (body[kFileLocked])
      throw $ERR_INVALID_STATE("FileHandle is locked");
    return body[kFileLocked] = !0, body[kFileHandle];
  }
  throw $ERR_INVALID_ARG_TYPE("options.body", ["string", "ArrayBuffer", "ArrayBufferView", "Blob", "FileHandle"], body);
}
function parseHeaderPairs(pairs) {
  assert(ArrayIsArray(pairs)), assert(pairs.length % 2 === 0);
  let block = { __proto__: null };
  for (let n = 0;n + 1 < pairs.length; n += 2)
    if (block[pairs[n]] !== void 0)
      if (ArrayIsArray(block[pairs[n]]))
        ArrayPrototypePush(block[pairs[n]], pairs[n + 1]);
      else
        block[pairs[n]] = [block[pairs[n]], pairs[n + 1]];
    else
      block[pairs[n]] = pairs[n + 1];
  return block;
}
function updateHeaderInterest(inner) {
  inner.state.wantsHeaders = inner.onheaders !== void 0 || inner.ontrailers !== void 0 || inner.oninfo !== void 0;
}
function applyCallbacks(session, cbs) {
  let {
    onerror,
    onstream,
    ondatagram,
    ondatagramstatus,
    onpathvalidation,
    onsessionticket,
    onversionnegotiation,
    onhandshake,
    onnewtoken,
    onearlyrejected,
    onorigin,
    ongoaway,
    onkeylog,
    onqlog,
    onheaders,
    ontrailers,
    oninfo,
    onwanttrailers,
    streamIdleTimeout
  } = cbs;
  if (onerror)
    session.onerror = onerror;
  if (onstream)
    session.onstream = onstream;
  if (ondatagram)
    session.ondatagram = ondatagram;
  if (ondatagramstatus)
    session.ondatagramstatus = ondatagramstatus;
  if (onpathvalidation)
    session.onpathvalidation = onpathvalidation;
  if (onsessionticket)
    session.onsessionticket = onsessionticket;
  if (onversionnegotiation)
    session.onversionnegotiation = onversionnegotiation;
  if (onhandshake)
    session.onhandshake = onhandshake;
  if (onnewtoken)
    session.onnewtoken = onnewtoken;
  if (onearlyrejected)
    session.onearlyrejected = onearlyrejected;
  if (onorigin)
    session.onorigin = onorigin;
  if (ongoaway)
    session.ongoaway = ongoaway;
  if (onkeylog)
    session.onkeylog = onkeylog;
  if (onqlog)
    session.onqlog = onqlog;
  if (onheaders || ontrailers || oninfo || onwanttrailers)
    session[kStreamCallbacks] = {
      __proto__: null,
      onheaders,
      ontrailers,
      oninfo,
      onwanttrailers
    };
  if (streamIdleTimeout)
    session[kStreamIdleTimeout] = streamIdleTimeout;
}
var kDefaultHighWaterMark = 65536, kDefaultMaxPendingDatagrams = 128;
function configureOutbound(handle, stream, body) {
  if (body === null) {
    handle.initStreamingSource(), handle.endWrite();
    return;
  }
  if (isPromise(body)) {
    let onError = (err) => {
      if (!stream.destroyed)
        stream.destroy(err);
    };
    PromisePrototypeThen(body, (resolved) => {
      try {
        configureOutbound(handle, stream, resolved);
      } catch (err) {
        onError(err);
      }
    }, onError);
    return;
  }
  if (typeof body === "string") {
    handle.attachSource(validateBody(Buffer.from(body, "utf8")));
    return;
  }
  if (FileHandle.isFileHandle(body)) {
    if (body[kFileLocked])
      throw $ERR_INVALID_STATE("FileHandle is locked");
    if (body[kFileLocked] = !0, isReceiveOnlyQuicStream(stream)) {
      markPromiseAsHandled(body.close());
      return;
    }
    consumeAsyncSource(handle, stream, body.createReadStream());
    return;
  }
  if (isBlob(body)) {
    if (isReceiveOnlyQuicStream(stream))
      return;
    consumeAsyncSource(handle, stream, body.stream());
    return;
  }
  if (isArrayBuffer(body) || isSharedArrayBuffer(body) || isArrayBufferView(body)) {
    handle.attachSource(validateBody(body));
    return;
  }
  if (isAsyncIterable(body)) {
    consumeAsyncSource(handle, stream, body);
    return;
  }
  if (isSyncIterable(body)) {
    consumeSyncSource(handle, stream, body);
    return;
  }
  throw $ERR_INVALID_ARG_TYPE("body", [
    "string",
    "ArrayBuffer",
    "SharedArrayBuffer",
    "TypedArray",
    "Blob",
    "Iterable",
    "AsyncIterable",
    "Promise",
    "null"
  ], body);
}
function initStreamingBackpressure(stream) {
  let state = getQuicStreamState(stream);
  if (state.highWaterMark === 0)
    state.highWaterMark = kDefaultHighWaterMark;
  if (state.writeDesiredSize === 0)
    state.writeDesiredSize = state.highWaterMark;
}
function waitForDrain(stream) {
  let { promise, resolve } = PromiseWithResolvers(), prevDrain = stream[kDrain];
  return stream[kDrain] = () => {
    stream[kDrain] = prevDrain, resolve();
  }, promise;
}
async function writeBatchWithDrain(handle, stream, batch) {
  if (getQuicStreamState(stream).writeDesiredSize === 0) {
    if (await waitForDrain(stream), stream.destroyed)
      return !0;
  }
  if (handle.write(batch) === void 0) {
    if (!stream.destroyed)
      stream.destroy($ERR_INVALID_STATE("Stream write failed"));
    return !0;
  }
  return !1;
}
async function consumeAsyncSource(handle, stream, source) {
  try {
    handle.initStreamingSource(), initStreamingBackpressure(stream);
    let normalized = streamFrom(source);
    for await (let batch of normalized) {
      if (stream.destroyed)
        return;
      if (await writeBatchWithDrain(handle, stream, batch))
        return;
    }
    handle.endWrite();
  } catch (err) {
    if (!stream.destroyed)
      stream.destroy(err);
    else
      throw err;
  }
}
async function consumeSyncSource(handle, stream, source) {
  try {
    handle.initStreamingSource(), initStreamingBackpressure(stream);
    let iter = streamFromSync(source)[SymbolIterator]();
    while (!0) {
      if (stream.destroyed)
        return;
      let { value: batch, done } = iter.next();
      if (done)
        break;
      if (await writeBatchWithDrain(handle, stream, batch))
        return;
    }
    handle.endWrite();
  } catch (err) {
    if (!stream.destroyed)
      stream.destroy(err);
    else
      throw err;
  }
}
function isAsyncIterable(obj) {
  return obj != null && typeof obj[SymbolAsyncIterator] === "function";
}
function isSyncIterable(obj) {
  return obj != null && typeof obj[SymbolIterator] === "function";
}
var getQuicStreamState, getQuicSessionState, isQuicSessionDestroying, isQuicSessionClosedByNative, getQuicEndpointState, assertIsQuicEndpoint, assertIsQuicStream, assertIsQuicSession, assertHeadersSupported, assertEndpointNotClosedOrClosing, assertEndpointIsNotBusy, isQuicStream, isReceiveOnlyQuicStream, isQuicSession, isQuicEndpoint;
function streamResetError(stream) {
  let resetCode = getQuicStreamState(stream).resetCode;
  if (resetCode !== void 0 && resetCode > 0n)
    return makeQuicError("ERR_QUIC_APPLICATION_ERROR", "QUIC application error", "application", resetCode, `stream reset with code ${resetCode}`);
}
function maybeGetCloseError(context, status, pendingError) {
  switch (context) {
    case kCloseContextClose:
      return pendingError;
    case kCloseContextBindFailure:
      return ERR_QUIC_ENDPOINT_CLOSED("Bind failure", status);
    case kCloseContextListenFailure:
      return ERR_QUIC_ENDPOINT_CLOSED("Listen failure", status);
    case kCloseContextReceiveFailure:
      return ERR_QUIC_ENDPOINT_CLOSED("Receive failure", status);
    case kCloseContextSendFailure:
      return ERR_QUIC_ENDPOINT_CLOSED("Send failure", status);
    case kCloseContextStartFailure:
      return ERR_QUIC_ENDPOINT_CLOSED("Start failure", status);
  }
}

class QuicStream {
  #handle;
  #inner = {
    __proto__: null,
    session: void 0,
    direction: void 0,
    isLocal: !1,
    state: void 0,
    stats: void 0,
    pendingClose: void 0,
    pendingOpen: void 0,
    reader: void 0,
    destroying: !1,
    iteratorLocked: !1,
    outboundSet: !1,
    localResetError: void 0,
    writer: void 0,
    fileHandle: void 0,
    headers: void 0,
    pendingTrailers: void 0,
    onerror: void 0,
    onblocked: void 0,
    onreset: void 0,
    onstopsending: void 0,
    onheaders: void 0,
    ontrailers: void 0,
    oninfo: void 0,
    onwanttrailers: void 0
  };
  static {
    isQuicStream = function(val) {
      return val != null && typeof val === "object" && #handle in val;
    }, isReceiveOnlyQuicStream = function(stream) {
      let inner = stream.#inner;
      return inner.direction === kStreamDirectionUnidirectional && !inner.isLocal;
    }, assertIsQuicStream = function(val) {
      if (!isQuicStream(val))
        throw $ERR_INVALID_THIS("QuicStream");
    }, assertHeadersSupported = function(session) {
      if (getQuicSessionState(session).headersSupported === 2)
        throw $ERR_INVALID_STATE("The negotiated QUIC application protocol does not support headers");
    }, getQuicStreamState = function(stream) {
      return assertIsQuicStream(stream), stream.#inner.state;
    };
  }
  constructor(privateSymbol, handle, session, direction, isLocal) {
    assertPrivateSymbol(privateSymbol), this.#handle = handle, handle[kOwner] = this;
    let inner = this.#inner;
    if (inner.session = session, inner.direction = direction, inner.isLocal = isLocal, inner.state = new QuicStreamState(kPrivateConstructor, handle.state, handle.stateByteOffset), inner.state.pending)
      inner.pendingOpen = PromiseWithResolvers();
    if (hasObserver("quic"))
      startPerf(this, kPerfEntry, { type: "quic", name: "QuicStream" });
    debug("stream created");
  }
  get [kValidatedSource]() {
    return !0;
  }
  async* [SymbolAsyncIterator]() {
    assertIsQuicStream(this);
    let inner = this.#inner;
    if (inner.iteratorLocked)
      throw $ERR_INVALID_STATE("Stream is already being read");
    if (inner.iteratorLocked = !0, inner.reader ??= this.#handle?.getReader(), !inner.reader)
      return;
    yield* createBlobReaderIterable(inner.reader, {
      getReadError: () => {
        if (inner.state.readEnded && !inner.state.finReceived) {
          if (inner.state.reset)
            return ERR_QUIC_STREAM_RESET(Number(inner.state.resetCode ?? 0n));
          return ERR_QUIC_STREAM_ABORTED("Stream aborted before FIN was received");
        }
        return $ERR_INVALID_STATE("The stream is not readable");
      }
    });
    let writeOnly = inner.direction === kStreamDirectionUnidirectional && inner.isLocal;
    if (inner.finReceivedSnapshot === !1 && !writeOnly) {
      if (await this.closed, inner.cutByConnection)
        throw ERR_QUIC_STREAM_ABORTED("Stream aborted before FIN was received");
    }
  }
  get pending() {
    return assertIsQuicStream(this), this.#inner.state.pending;
  }
  get opened() {
    assertIsQuicStream(this);
    let inner = this.#inner;
    return (inner.pendingOpen ??= { promise: PromiseResolve(), resolve: void 0, reject: void 0 }).promise;
  }
  get early() {
    return assertIsQuicStream(this), this.#inner.state.early ?? this.#inner.earlySnapshot;
  }
  get highWaterMark() {
    return assertIsQuicStream(this), this.#inner.state.highWaterMark;
  }
  set highWaterMark(val) {
    assertIsQuicStream(this), validateInteger(val, "highWaterMark", 0, 4294967295);
    let inner = this.#inner;
    if (inner.state.highWaterMark = val, inner.state.writeDesiredSize === 0 && val > 0)
      inner.state.writeDesiredSize = val;
  }
  get onerror() {
    return assertIsQuicStream(this), this.#inner.onerror;
  }
  set onerror(fn) {
    assertIsQuicStream(this);
    let inner = this.#inner;
    if (fn === void 0)
      inner.onerror = void 0;
    else
      validateFunction(fn, "onerror"), inner.onerror = FunctionPrototypeBind(fn, this), inner.pendingClose ??= PromiseWithResolvers(), markPromiseAsHandled(inner.pendingClose.promise);
  }
  get onblocked() {
    return assertIsQuicStream(this), this.#inner.onblocked;
  }
  set onblocked(fn) {
    assertIsQuicStream(this);
    let inner = this.#inner;
    if (fn === void 0)
      inner.onblocked = void 0, inner.state.wantsBlock = !1;
    else
      validateFunction(fn, "onblocked"), inner.onblocked = FunctionPrototypeBind(fn, this), inner.state.wantsBlock = !0;
  }
  get onreset() {
    return assertIsQuicStream(this), this.#inner.onreset;
  }
  set onreset(fn) {
    assertIsQuicStream(this);
    let inner = this.#inner;
    if (fn === void 0)
      inner.onreset = void 0, inner.state.wantsReset = !1;
    else
      validateFunction(fn, "onreset"), inner.onreset = FunctionPrototypeBind(fn, this), inner.state.wantsReset = !0;
  }
  get onstopsending() {
    return assertIsQuicStream(this), this.#inner.onstopsending;
  }
  set onstopsending(fn) {
    assertIsQuicStream(this);
    let inner = this.#inner;
    if (fn === void 0)
      inner.onstopsending = void 0, inner.state.wantsStopSending = !1;
    else
      validateFunction(fn, "onstopsending"), inner.onstopsending = FunctionPrototypeBind(fn, this), inner.state.wantsStopSending = !0;
  }
  get onheaders() {
    return assertIsQuicStream(this), this.#inner.onheaders;
  }
  set onheaders(fn) {
    assertIsQuicStream(this);
    let inner = this.#inner;
    if (fn === void 0)
      inner.onheaders = void 0;
    else
      validateFunction(fn, "onheaders"), assertHeadersSupported(inner.session), inner.onheaders = FunctionPrototypeBind(fn, this);
    updateHeaderInterest(inner);
  }
  get oninfo() {
    return assertIsQuicStream(this), this.#inner.oninfo;
  }
  set oninfo(fn) {
    assertIsQuicStream(this);
    let inner = this.#inner;
    if (fn === void 0)
      inner.oninfo = void 0;
    else
      validateFunction(fn, "oninfo"), assertHeadersSupported(inner.session), inner.oninfo = FunctionPrototypeBind(fn, this);
    updateHeaderInterest(inner);
  }
  get ontrailers() {
    return assertIsQuicStream(this), this.#inner.ontrailers;
  }
  set ontrailers(fn) {
    assertIsQuicStream(this);
    let inner = this.#inner;
    if (fn === void 0)
      inner.ontrailers = void 0;
    else
      validateFunction(fn, "ontrailers"), assertHeadersSupported(inner.session), inner.ontrailers = FunctionPrototypeBind(fn, this);
    updateHeaderInterest(inner);
  }
  get onwanttrailers() {
    return assertIsQuicStream(this), this.#inner.onwanttrailers;
  }
  set onwanttrailers(fn) {
    assertIsQuicStream(this);
    let inner = this.#inner;
    if (fn === void 0)
      inner.onwanttrailers = void 0, inner.state.wantsTrailers = !1;
    else
      validateFunction(fn, "onwanttrailers"), assertHeadersSupported(inner.session), inner.onwanttrailers = FunctionPrototypeBind(fn, this), inner.state.wantsTrailers = !0;
  }
  get headers() {
    return assertIsQuicStream(this), this.#inner.headers;
  }
  get pendingTrailers() {
    return assertIsQuicStream(this), this.#inner.pendingTrailers;
  }
  set pendingTrailers(headers) {
    let inner = this.#inner;
    if (assertIsQuicStream(this), assertHeadersSupported(inner.session), headers === void 0) {
      inner.pendingTrailers = void 0;
      return;
    }
    validateObject(headers, "headers"), inner.pendingTrailers = headers;
  }
  get stats() {
    assertIsQuicStream(this);
    let inner = this.#inner, handle = this.#handle;
    return inner.stats ??= handle == null ? QuicStreamStats[kCreateDisconnected]() : new QuicStreamStats(kPrivateConstructor, handle.stats, handle.statsByteOffset);
  }
  get session() {
    return assertIsQuicStream(this), this.#inner.session;
  }
  get id() {
    if (assertIsQuicStream(this), this.pending)
      return null;
    return this.#inner.state.id;
  }
  get direction() {
    return assertIsQuicStream(this), this.#inner.direction === kStreamDirectionBidirectional ? "bidi" : "uni";
  }
  get destroyed() {
    return assertIsQuicStream(this), this.#handle === void 0;
  }
  get closed() {
    return assertIsQuicStream(this), this.#inner.pendingClose ??= PromiseWithResolvers(), this.#inner.pendingClose.promise;
  }
  destroy(error, options = kEmptyObject) {
    assertIsQuicStream(this);
    let inner = this.#inner;
    if (inner.destroying || this.destroyed)
      return;
    validateObject(options, "options");
    let { code: optionCode, reason } = options;
    if (optionCode !== void 0 && typeof optionCode !== "bigint" && typeof optionCode !== "number")
      throw $ERR_INVALID_ARG_TYPE("options.code", ["bigint", "number"], optionCode);
    if (reason !== void 0)
      validateString(reason, "options.reason");
    inner.destroying = !0;
    let abortCode;
    if (optionCode !== void 0)
      abortCode = BigInt(optionCode);
    else if (error !== void 0)
      abortCode = QuicError.isQuicError(error) && error.type !== "transport" ? error.errorCode : getQuicSessionState(inner.session).internalErrorCode;
    else
      abortCode = 0n;
    let cascadingFromSessionDestroy = inner.session !== void 0 && isQuicSessionDestroying(inner.session);
    if (abortCode !== void 0 && !cascadingFromSessionDestroy) {
      let wantStop = !inner.state.readEnded, wantReset = inner.writer === void 0 && !inner.state.writeEnded;
      if (wantStop || wantReset)
        this.#handle.abortForDestroy(wantStop ? abortCode : void 0, wantReset ? abortCode : void 0);
    }
    let closedByConnection = cascadingFromSessionDestroy && isQuicSessionClosedByNative(inner.session);
    if (inner.cutByConnection = closedByConnection && (inner.headers !== void 0 || this.stats.bytesReceived > 0n), closedByConnection)
      error ??= inner.localResetError ?? streamResetError(this);
    let { onerror } = inner;
    if (error !== void 0 && closedByConnection)
      markPromiseAsHandled(this.closed);
    else if (error !== void 0 && typeof onerror === "function")
      invokeOnerror(onerror, error);
    let handle = this.#handle;
    this[kFinishClose](error), handle.destroy(cascadingFromSessionDestroy);
  }
  setOutbound(outbound) {
    if (assertIsQuicStream(this), this.destroyed)
      throw $ERR_INVALID_STATE("Stream is destroyed");
    if (this.#inner.state.hasOutbound)
      throw $ERR_INVALID_STATE("Stream already has an outbound data source");
    this.#handle.attachSource(validateBody(outbound));
  }
  sendHeaders(headers, options = kEmptyObject) {
    if (assertIsQuicStream(this), this.destroyed)
      return !1;
    if (getQuicSessionState(this.#inner.session).headersSupported === 2)
      throw $ERR_INVALID_STATE("The negotiated QUIC application protocol does not support headers");
    validateObject(headers, "headers");
    let { terminal = !1 } = options, headerString = buildNgHeaderString(headers, assertValidPseudoHeader, !0), flags = terminal ? kHeadersFlagsTerminal : kHeadersFlagsNone;
    return this.#handle.sendHeaders(kHeadersKindInitial, headerString, flags);
  }
  sendInformationalHeaders(headers) {
    if (assertIsQuicStream(this), this.destroyed)
      return !1;
    if (getQuicSessionState(this.#inner.session).headersSupported === 2)
      throw $ERR_INVALID_STATE("The negotiated QUIC application protocol does not support headers");
    validateObject(headers, "headers");
    let headerString = buildNgHeaderString(headers, assertValidPseudoHeader, !0);
    return this.#handle.sendHeaders(kHeadersKindHints, headerString, kHeadersFlagsNone);
  }
  sendTrailers(headers) {
    if (assertIsQuicStream(this), this.destroyed)
      return !1;
    if (getQuicSessionState(this.#inner.session).headersSupported === 2)
      throw $ERR_INVALID_STATE("The negotiated QUIC application protocol does not support headers");
    validateObject(headers, "headers");
    let headerString = buildNgHeaderString(headers, assertValidPseudoHeaderTrailer);
    return this.#handle.sendHeaders(kHeadersKindTrailing, headerString, kHeadersFlagsNone);
  }
  get writer() {
    assertIsQuicStream(this);
    let inner = this.#inner, existingWriter = inner.writer;
    if (existingWriter !== void 0)
      return existingWriter;
    if (inner.outboundSet)
      throw $ERR_INVALID_STATE("Stream outbound already configured with a body source");
    let handle = this.#handle, stream = this, closed = !1, errored = !1, error = null, totalBytesWritten = 0, drainWakeup = null;
    stream[kDrain] = () => {
      if (drainWakeup)
        drainWakeup.resolve(!0), drainWakeup = null;
    };
    let onStopSending = stream[kStopSending];
    stream[kStopSending] = (reason) => {
      if (!closed && !errored) {
        if (errored = !0, error = reason, markPromiseAsHandled(stream.closed), drainWakeup != null)
          markPromiseAsHandled(drainWakeup.promise), drainWakeup.reject(error), drainWakeup = null;
      }
      onStopSending.call(stream, reason);
    };
    function writeSync(chunk) {
      if (closed || errored || stream.#inner.state.writeEnded || drainWakeup != null)
        return !1;
      chunk = toUint8Array(chunk);
      let len = TypedArrayPrototypeGetByteLength(chunk);
      if (len === 0)
        return !0;
      if (stream.#inner.state.writeDesiredSize === 0)
        return !1;
      if (handle.write([chunk]) === void 0)
        return !1;
      return totalBytesWritten += len, !0;
    }
    async function write(chunk, options = kEmptyObject) {
      validateObject(options, "options");
      let { signal } = options;
      if (signal !== void 0)
        validateAbortSignal(signal, "options.signal"), signal.throwIfAborted();
      if (errored)
        throw error;
      if (closed || stream.#inner.state.writeEnded)
        throw $ERR_INVALID_STATE("Writer is closed");
      if (drainWakeup != null)
        throw $ERR_INVALID_STATE("Stream write buffer is full");
      if (!writeSync(chunk))
        throw $ERR_INVALID_STATE("Stream write buffer is full");
    }
    function writevSync(chunks) {
      if (closed || errored || stream.#inner.state.writeEnded || drainWakeup != null)
        return !1;
      chunks = convertChunks(chunks);
      let len = 0;
      for (let c of chunks)
        len += TypedArrayPrototypeGetByteLength(c);
      if (len === 0)
        return !0;
      if (stream.#inner.state.writeDesiredSize === 0)
        return !1;
      if (handle.write(chunks) === void 0)
        return !1;
      return totalBytesWritten += len, !0;
    }
    async function writev(chunks, options = kEmptyObject) {
      validateObject(options, "options");
      let { signal } = options;
      if (signal !== void 0)
        validateAbortSignal(signal, "options.signal"), signal.throwIfAborted();
      if (errored)
        throw error;
      if (closed || stream.#inner.state.writeEnded)
        throw $ERR_INVALID_STATE("Writer is closed");
      if (drainWakeup != null)
        throw $ERR_INVALID_STATE("Stream write buffer is full");
      if (!writevSync(chunks))
        throw $ERR_INVALID_STATE("Stream write buffer is full");
    }
    function endSync() {
      if (errored)
        return -1;
      if (closed)
        return totalBytesWritten;
      if (drainWakeup != null)
        return -1;
      return handle.endWrite(), closed = !0, totalBytesWritten;
    }
    async function end(options = kEmptyObject) {
      validateObject(options, "options");
      let { signal } = options;
      if (signal !== void 0)
        validateAbortSignal(signal, "options.signal"), signal.throwIfAborted();
      let n = endSync();
      if (n >= 0)
        return n;
      if (errored)
        throw error;
      drainWakeup ??= PromiseWithResolvers();
      try {
        await drainWakeup.promise;
      } finally {
        drainWakeup = null;
      }
      return endSync();
    }
    function fail(reason) {
      if (closed || errored)
        return;
      errored = !0, error = reason ?? $ERR_INVALID_STATE("Failed");
      let code = reason === void 0 ? 0n : QuicError.isQuicError(error) ? error.errorCode : getQuicSessionState(stream.#inner.session).internalErrorCode;
      if (handle.resetStream(code), markPromiseAsHandled(stream.closed), drainWakeup != null)
        drainWakeup.reject(error), drainWakeup = null;
    }
    let writer = {
      __proto__: null,
      get desiredSize() {
        if (closed || errored || stream.#inner.state.writeEnded)
          return null;
        return stream.#inner.state.writeDesiredSize;
      },
      writeSync,
      write,
      writevSync,
      writev,
      endSync,
      end,
      fail,
      [drainableProtocol]() {
        if (closed || errored)
          return null;
        if (drainWakeup != null)
          return drainWakeup.promise;
        if (stream.#inner.state.writeDesiredSize > 0)
          return null;
        return drainWakeup = PromiseWithResolvers(), drainWakeup.promise;
      },
      [SymbolAsyncDispose]() {
        if (!closed && !errored)
          fail();
        return PromiseResolve();
      },
      [SymbolDispose]() {
        if (!closed && !errored)
          fail();
      }
    };
    if (!handle || this.destroyed || inner.state.writeEnded || isReceiveOnlyQuicStream(this))
      return closed = !0, inner.writer = writer;
    return handle.initStreamingSource(), initStreamingBackpressure(this), inner.writer = writer;
  }
  setBody(body) {
    if (assertIsQuicStream(this), this.destroyed)
      throw $ERR_INVALID_STATE("Stream is destroyed");
    let inner = this.#inner;
    if (inner.outboundSet)
      throw $ERR_INVALID_STATE("Stream outbound already configured");
    if (inner.writer !== void 0)
      throw $ERR_INVALID_STATE("Stream writer already accessed");
    if (inner.outboundSet = !0, FileHandle.isFileHandle(body))
      inner.fileHandle = body;
    configureOutbound(this.#handle, this, body);
  }
  [kAttachFileHandle](fh) {
    this.#inner.fileHandle = fh;
  }
  stopSending(code = 0n) {
    if (assertIsQuicStream(this), this.destroyed)
      return;
    this.#handle.stopSending(BigInt(code));
  }
  resetStream(code = 0n) {
    if (assertIsQuicStream(this), this.destroyed)
      return;
    if (code = BigInt(code), this.#handle.resetStream(code) === !1)
      return;
    this.#inner.localResetError ??= makeQuicError("ERR_QUIC_APPLICATION_ERROR", "QUIC application error", "application", code, `stream reset with code ${code}`);
  }
  get priority() {
    if (assertIsQuicStream(this), this.destroyed || !getQuicSessionState(this.#inner.session).isPrioritySupported)
      return null;
    let packed = this.#handle.getPriority(), urgency = packed >> 1, incremental = !!(packed & 1);
    return { level: urgency < 3 ? "high" : urgency > 3 ? "low" : "default", incremental };
  }
  setPriority(options = kEmptyObject) {
    if (assertIsQuicStream(this), this.destroyed)
      return;
    if (!getQuicSessionState(this.#inner.session).isPrioritySupported)
      throw $ERR_INVALID_STATE("The session does not support stream priority");
    validateObject(options, "options");
    let { level = "default", incremental = !1 } = options;
    validateOneOf(level, "options.level", ["default", "low", "high"]), validateBoolean(incremental, "options.incremental");
    let urgency = level === "high" ? 0 : level === "low" ? 7 : 3;
    this.#handle.setPriority(urgency << 1 | (incremental ? 1 : 0));
  }
  [kFinishClose](error) {
    let inner = this.#inner;
    if (inner.pendingClose ??= PromiseWithResolvers(), this.destroyed)
      return inner.pendingClose.promise;
    if (!inner.destroying)
      error ??= inner.localResetError;
    if (error !== void 0)
      inner.pendingClose.reject(error);
    else
      inner.pendingClose.resolve();
    let { pendingOpen } = inner;
    if (pendingOpen?.resolve !== void 0) {
      if (error !== void 0 && inner.state.pending)
        markPromiseAsHandled(pendingOpen.promise), pendingOpen.reject(error);
      else
        pendingOpen.resolve();
      pendingOpen.resolve = void 0, pendingOpen.reject = void 0;
    }
    if (debug("stream closed"), onStreamClosedChannel.hasSubscribers)
      onStreamClosedChannel.publish({
        __proto__: null,
        stream: this,
        session: inner.session,
        error,
        stats: this.stats
      });
    if (this[kPerfEntry] && hasObserver("quic"))
      stopPerf(this, kPerfEntry, {
        detail: {
          stats: this.stats,
          direction: this.direction
        }
      });
    if (inner.stats?.[kFinishClose](), inner.earlySnapshot = inner.state?.early, inner.finReceivedSnapshot = inner.state?.finReceived, inner.state?.[kFinishClose](), inner.session[kRemoveStream](this), inner.writer?.fail(error), inner.reader ??= this.#handle?.getReader(), inner.session = void 0, inner.pendingClose.reject = void 0, inner.pendingClose.resolve = void 0, inner.onblocked = void 0, inner.onreset = void 0, inner.onstopsending = void 0, inner.onheaders = void 0, inner.onerror = void 0, inner.ontrailers = void 0, inner.oninfo = void 0, inner.onwanttrailers = void 0, this.#handle = void 0, this[kDrain]?.(), inner.fileHandle !== void 0)
      markPromiseAsHandled(inner.fileHandle.close()), inner.fileHandle = void 0;
  }
  [kAvailable]() {
    let { pendingOpen } = this.#inner;
    if (pendingOpen?.resolve === void 0)
      return;
    pendingOpen.resolve(), pendingOpen.resolve = void 0, pendingOpen.reject = void 0;
  }
  [kBlocked]() {
    let inner = this.#inner;
    if (assert(inner.onblocked, "Unexpected stream blocked event"), onStreamBlockedChannel.hasSubscribers)
      onStreamBlockedChannel.publish({
        __proto__: null,
        stream: this,
        session: inner.session
      });
    safeCallbackInvoke(inner.onblocked, this);
  }
  [kDrain]() {}
  [kReset](error) {
    let inner = this.#inner;
    if (assert(inner.onreset, "Unexpected stream reset event"), onStreamResetChannel.hasSubscribers)
      onStreamResetChannel.publish({
        __proto__: null,
        stream: this,
        session: inner.session,
        error
      });
    safeCallbackInvoke(inner.onreset, this, error);
  }
  [kStopSending](error) {
    let inner = this.#inner;
    assert(inner.onstopsending, "Unexpected stream stop sending event"), safeCallbackInvoke(inner.onstopsending, this, error);
  }
  [kHeaders](headers, kind) {
    let block = parseHeaderPairs(headers), kindName = kHeadersKindName[kind] ?? kind, inner = this.#inner;
    switch (kindName) {
      case "initial":
        if (inner.headers ??= block, onStreamHeadersChannel.hasSubscribers)
          onStreamHeadersChannel.publish({
            __proto__: null,
            stream: this,
            session: inner.session,
            headers: block
          });
        {
          let { onheaders } = inner;
          if (onheaders)
            safeCallbackInvoke(onheaders, this, block);
        }
        break;
      case "trailing":
        if (onStreamTrailersChannel.hasSubscribers)
          onStreamTrailersChannel.publish({
            __proto__: null,
            stream: this,
            session: inner.session,
            trailers: block
          });
        {
          let { ontrailers } = inner;
          if (ontrailers)
            safeCallbackInvoke(ontrailers, this, block);
        }
        break;
      case "hints":
        if (onStreamInfoChannel.hasSubscribers)
          onStreamInfoChannel.publish({
            __proto__: null,
            stream: this,
            session: inner.session,
            headers: block
          });
        {
          let { oninfo } = inner;
          if (typeof oninfo === "function")
            safeCallbackInvoke(oninfo, this, block);
        }
        break;
    }
  }
  [kTrailers]() {
    if (this.destroyed)
      return;
    let inner = this.#inner;
    if (inner.pendingTrailers) {
      let sent;
      try {
        sent = this.sendTrailers(inner.pendingTrailers);
      } catch (error) {
        this.destroy(error);
        return;
      }
      if (!sent) {
        this.destroy(ERR_QUIC_STREAM_ABORTED("Failed to submit trailing headers"));
        return;
      }
      inner.pendingTrailers = void 0;
    } else {
      let { onwanttrailers } = inner;
      if (typeof onwanttrailers === "function")
        safeCallbackInvoke(onwanttrailers, this);
    }
  }
  [kInspect](depth, options) {
    if (depth < 0)
      return "QuicStream { }";
    if (beingInspected.has(this))
      return "[Circular]";
    let opts = {
      __proto__: null,
      ...options,
      depth: options.depth == null ? null : options.depth - 1
    }, { id, direction, pending, stats, session } = this;
    return `QuicStream ${inspectOnce(this, {
      __proto__: null,
      id,
      direction,
      pending,
      stats,
      state: this.#inner.state,
      session
    }, opts)}`;
  }
}

class QuicSession {
  #handle;
  #inner = {
    __proto__: null,
    endpoint: void 0,
    isPendingClose: !1,
    selfInitiatedClose: !1,
    destroying: !1,
    closedByNative: !1,
    handshakeCompleted: !1,
    pendingClose: PromiseWithResolvers(),
    pendingOpen: PromiseWithResolvers(),
    state: void 0,
    stats: void 0,
    streams: new SafeSet,
    onerror: void 0,
    onstream: void 0,
    ondatagram: void 0,
    ondatagramstatus: void 0,
    onpathvalidation: void 0,
    onsessionticket: void 0,
    onversionnegotiation: void 0,
    onhandshake: void 0,
    onnewtoken: void 0,
    onearlyrejected: void 0,
    onorigin: void 0,
    ongoaway: void 0,
    onkeylog: void 0,
    onqlog: void 0,
    pendingQlog: void 0,
    verifyPeer: "manual",
    handshakeInfo: void 0,
    path: void 0,
    certificate: void 0,
    peerCertificate: void 0,
    ephemeralKeyInfo: void 0,
    localTransportParams: void 0,
    remoteTransportParams: void 0
  };
  static {
    isQuicSession = function(val) {
      return val != null && typeof val === "object" && #handle in val;
    }, assertIsQuicSession = function(val) {
      if (!isQuicSession(val))
        throw $ERR_INVALID_THIS("QuicSession");
    }, getQuicSessionState = function(session) {
      return assertIsQuicSession(session), session.#inner.state;
    }, isQuicSessionDestroying = function(session) {
      return assertIsQuicSession(session), session.#inner.destroying;
    }, isQuicSessionClosedByNative = function(session) {
      return assertIsQuicSession(session), session.#inner.closedByNative;
    };
  }
  constructor(privateSymbol, handle, endpoint) {
    assertPrivateSymbol(privateSymbol), this.#handle = handle, this.#handle[kOwner] = this;
    let inner = this.#inner;
    if (inner.endpoint = endpoint, handle._pendingQlog !== void 0)
      inner.pendingQlog = handle._pendingQlog, handle._pendingQlog = void 0;
    if (inner.stats = new QuicSessionStats(kPrivateConstructor, handle.stats, handle.statsByteOffset), inner.state = new QuicSessionState(kPrivateConstructor, handle.state, handle.stateByteOffset), hasObserver("quic"))
      startPerf(this, kPerfEntry, { type: "quic", name: "QuicSession" });
    debug("session created");
  }
  get applicationOptions() {
    if (this.destroyed)
      return null;
    return this.#handle.applicationOptions();
  }
  get localTransportParams() {
    if (this.#inner.localTransportParams !== void 0)
      return this.#inner.localTransportParams;
    if (this.destroyed)
      return null;
    let params = this.#handle.localTransportParams();
    if (params.preferredAddressIpv4 !== void 0)
      params.preferredAddressIpv4 = new InternalSocketAddress(params.preferredAddressIpv4);
    if (params.preferredAddressIpv6 !== void 0)
      params.preferredAddressIpv6 = new InternalSocketAddress(params.preferredAddressIpv6);
    return this.#inner.localTransportParams = params;
  }
  get remoteTransportParams() {
    if (this.#inner.remoteTransportParams !== void 0)
      return this.#inner.remoteTransportParams;
    if (this.destroyed)
      return null;
    let params = this.#handle.remoteTransportParams();
    if (params === void 0)
      return;
    if (params.preferredAddressIpv4 !== void 0)
      params.preferredAddressIpv4 = new InternalSocketAddress(params.preferredAddressIpv4);
    if (params.preferredAddressIpv6 !== void 0)
      params.preferredAddressIpv6 = new InternalSocketAddress(params.preferredAddressIpv6);
    return this.#inner.remoteTransportParams = params;
  }
  get #isClosedOrClosing() {
    return this.#handle === void 0 || this.#inner.isPendingClose;
  }
  get onerror() {
    return assertIsQuicSession(this), this.#inner.onerror;
  }
  set onerror(fn) {
    assertIsQuicSession(this);
    let inner = this.#inner;
    if (fn === void 0)
      inner.onerror = void 0;
    else {
      validateFunction(fn, "onerror"), inner.onerror = FunctionPrototypeBind(fn, this), markPromiseAsHandled(inner.pendingClose.promise), markPromiseAsHandled(inner.pendingOpen.promise);
      for (let stream of inner.streams)
        markPromiseAsHandled(stream.closed);
    }
  }
  get onstream() {
    return assertIsQuicSession(this), this.#inner.onstream;
  }
  set onstream(fn) {
    assertIsQuicSession(this);
    let inner = this.#inner;
    if (fn === void 0)
      inner.onstream = void 0;
    else
      validateFunction(fn, "onstream"), inner.onstream = FunctionPrototypeBind(fn, this);
  }
  get ondatagram() {
    return assertIsQuicSession(this), this.#inner.ondatagram;
  }
  set ondatagram(fn) {
    assertIsQuicSession(this);
    let inner = this.#inner;
    if (fn === void 0)
      inner.ondatagram = void 0, inner.state.hasDatagramListener = !1;
    else
      validateFunction(fn, "ondatagram"), inner.ondatagram = FunctionPrototypeBind(fn, this), inner.state.hasDatagramListener = !0;
  }
  get ondatagramstatus() {
    return assertIsQuicSession(this), this.#inner.ondatagramstatus;
  }
  set ondatagramstatus(fn) {
    assertIsQuicSession(this);
    let inner = this.#inner;
    if (fn === void 0)
      inner.ondatagramstatus = void 0, inner.state.hasDatagramStatusListener = !1;
    else
      validateFunction(fn, "ondatagramstatus"), inner.ondatagramstatus = FunctionPrototypeBind(fn, this), inner.state.hasDatagramStatusListener = !0;
  }
  get onpathvalidation() {
    return assertIsQuicSession(this), this.#inner.onpathvalidation;
  }
  set onpathvalidation(fn) {
    assertIsQuicSession(this);
    let inner = this.#inner;
    if (fn === void 0)
      inner.onpathvalidation = void 0, inner.state.hasPathValidationListener = !1;
    else
      validateFunction(fn, "onpathvalidation"), inner.onpathvalidation = FunctionPrototypeBind(fn, this), inner.state.hasPathValidationListener = !0;
  }
  get onkeylog() {
    return assertIsQuicSession(this), this.#inner.onkeylog;
  }
  set onkeylog(fn) {
    assertIsQuicSession(this);
    let inner = this.#inner;
    if (fn === void 0)
      inner.onkeylog = void 0;
    else
      validateFunction(fn, "onkeylog"), inner.onkeylog = FunctionPrototypeBind(fn, this);
  }
  get onqlog() {
    return assertIsQuicSession(this), this.#inner.onqlog;
  }
  set onqlog(fn) {
    assertIsQuicSession(this);
    let inner = this.#inner;
    if (fn === void 0)
      inner.onqlog = void 0;
    else if (validateFunction(fn, "onqlog"), inner.onqlog = FunctionPrototypeBind(fn, this), inner.pendingQlog !== void 0) {
      let pending = inner.pendingQlog;
      inner.pendingQlog = void 0;
      for (let i = 0;i < pending.length; i += 2)
        this[kQlog](pending[i], pending[i + 1]);
    }
  }
  get onsessionticket() {
    return assertIsQuicSession(this), this.#inner.onsessionticket;
  }
  set onsessionticket(fn) {
    assertIsQuicSession(this);
    let inner = this.#inner;
    if (fn === void 0)
      inner.onsessionticket = void 0, inner.state.hasSessionTicketListener = !1;
    else
      validateFunction(fn, "onsessionticket"), inner.onsessionticket = FunctionPrototypeBind(fn, this), inner.state.hasSessionTicketListener = !0;
  }
  get onversionnegotiation() {
    return assertIsQuicSession(this), this.#inner.onversionnegotiation;
  }
  set onversionnegotiation(fn) {
    assertIsQuicSession(this);
    let inner = this.#inner;
    if (fn === void 0)
      inner.onversionnegotiation = void 0;
    else
      validateFunction(fn, "onversionnegotiation"), inner.onversionnegotiation = FunctionPrototypeBind(fn, this);
  }
  get onhandshake() {
    return assertIsQuicSession(this), this.#inner.onhandshake;
  }
  set onhandshake(fn) {
    assertIsQuicSession(this);
    let inner = this.#inner;
    if (fn === void 0)
      inner.onhandshake = void 0;
    else
      validateFunction(fn, "onhandshake"), inner.onhandshake = FunctionPrototypeBind(fn, this);
  }
  get onnewtoken() {
    return assertIsQuicSession(this), this.#inner.onnewtoken;
  }
  set onnewtoken(fn) {
    assertIsQuicSession(this);
    let inner = this.#inner;
    if (fn === void 0)
      inner.onnewtoken = void 0, inner.state.hasNewTokenListener = !1;
    else
      validateFunction(fn, "onnewtoken"), inner.onnewtoken = FunctionPrototypeBind(fn, this), inner.state.hasNewTokenListener = !0;
  }
  get onearlyrejected() {
    return assertIsQuicSession(this), this.#inner.onearlyrejected;
  }
  set onearlyrejected(fn) {
    assertIsQuicSession(this);
    let inner = this.#inner;
    if (fn === void 0)
      inner.onearlyrejected = void 0;
    else
      validateFunction(fn, "onearlyrejected"), inner.onearlyrejected = FunctionPrototypeBind(fn, this);
  }
  get onorigin() {
    return assertIsQuicSession(this), this.#inner.onorigin;
  }
  set onorigin(fn) {
    assertIsQuicSession(this);
    let inner = this.#inner;
    if (fn === void 0)
      inner.onorigin = void 0, inner.state.hasOriginListener = !1;
    else
      validateFunction(fn, "onorigin"), inner.onorigin = FunctionPrototypeBind(fn, this), inner.state.hasOriginListener = !0;
  }
  get ongoaway() {
    return assertIsQuicSession(this), this.#inner.ongoaway;
  }
  set ongoaway(fn) {
    assertIsQuicSession(this);
    let inner = this.#inner;
    if (fn === void 0)
      inner.ongoaway = void 0;
    else
      validateFunction(fn, "ongoaway"), inner.ongoaway = FunctionPrototypeBind(fn, this);
  }
  get maxDatagramSize() {
    return assertIsQuicSession(this), this.#inner.state.maxDatagramSize;
  }
  get maxPendingDatagrams() {
    return assertIsQuicSession(this), this.#inner.state.maxPendingDatagrams;
  }
  set maxPendingDatagrams(val) {
    assertIsQuicSession(this), validateInteger(val, "maxPendingDatagrams", 0, 65535), this.#inner.state.maxPendingDatagrams = val;
  }
  get stats() {
    return assertIsQuicSession(this), this.#inner.stats;
  }
  get endpoint() {
    if (assertIsQuicSession(this), this.destroyed)
      return null;
    return this.#inner.endpoint;
  }
  get path() {
    if (assertIsQuicSession(this), this.destroyed)
      return;
    return this.#inner.path ??= {
      __proto__: null,
      local: new InternalSocketAddress(this.#handle.getLocalAddress()),
      remote: new InternalSocketAddress(this.#handle.getRemoteAddress())
    };
  }
  get certificate() {
    if (assertIsQuicSession(this), this.destroyed)
      return;
    return this.#inner.certificate ??= wrapCertificate(this.#handle.getCertificate());
  }
  get peerCertificate() {
    if (assertIsQuicSession(this), this.destroyed)
      return;
    return this.#inner.peerCertificate ??= wrapCertificate(this.#handle.getPeerCertificate());
  }
  get ephemeralKeyInfo() {
    if (assertIsQuicSession(this), this.destroyed)
      return;
    return this.#inner.ephemeralKeyInfo ??= this.#handle.getEphemeralKey();
  }
  async#createStream(direction, options = kEmptyObject) {
    let inner = this.#inner;
    if (this.#isClosedOrClosing)
      throw $ERR_INVALID_STATE("Session is closed. New streams cannot be opened.");
    let dir = direction === kStreamDirectionBidirectional ? "bidi" : "uni";
    if (inner.state.isStreamOpenAllowed)
      debug(`opening new pending ${dir} stream`);
    else
      debug(`opening new ${dir} stream`);
    validateObject(options, "options");
    let {
      body,
      priority = "default",
      incremental = !1,
      highWaterMark = kDefaultHighWaterMark,
      headers,
      onheaders,
      ontrailers,
      oninfo,
      onwanttrailers
    } = options;
    validateOneOf(priority, "options.priority", ["default", "low", "high"]), validateBoolean(incremental, "options.incremental");
    let deferredBody = body !== void 0 && (isBlob(body) || FileHandle.isFileHandle(body)), validatedBody = deferredBody ? void 0 : validateBody(body), handle = this.#handle.openStream(direction, validatedBody);
    if (handle === void 0)
      throw ERR_QUIC_OPEN_STREAM_FAILED();
    if (inner.state.isPrioritySupported) {
      let urgency = priority === "high" ? 0 : priority === "low" ? 7 : 3;
      handle.setPriority(urgency << 1 | (incremental ? 1 : 0));
    }
    let stream = new QuicStream(kPrivateConstructor, handle, this, direction, !0);
    if (inner.streams.add(stream), typeof this.#inner.onerror === "function")
      markPromiseAsHandled(stream.closed);
    if (FileHandle.isFileHandle(body))
      stream[kAttachFileHandle](body);
    if (stream.highWaterMark = highWaterMark, onheaders)
      stream.onheaders = onheaders;
    if (ontrailers)
      stream.ontrailers = ontrailers;
    if (oninfo)
      stream.oninfo = oninfo;
    if (onwanttrailers)
      stream.onwanttrailers = onwanttrailers;
    if (headers !== void 0 && !stream.sendHeaders(headers, { terminal: validatedBody === void 0 && !deferredBody })) {
      let error = ERR_QUIC_OPEN_STREAM_FAILED();
      throw markPromiseAsHandled(stream.closed), stream.destroy(error), error;
    }
    if (deferredBody)
      stream.setBody(body);
    if (onSessionOpenStreamChannel.hasSubscribers)
      onSessionOpenStreamChannel.publish({
        __proto__: null,
        stream,
        session: this,
        direction: dir
      });
    return stream;
  }
  async createBidirectionalStream(options = kEmptyObject) {
    return assertIsQuicSession(this), await this.#createStream(kStreamDirectionBidirectional, options);
  }
  async createUnidirectionalStream(options = kEmptyObject) {
    return assertIsQuicSession(this), await this.#createStream(kStreamDirectionUnidirectional, options);
  }
  async sendDatagram(datagram, encoding = "utf8") {
    if (assertIsQuicSession(this), this.#isClosedOrClosing)
      throw $ERR_INVALID_STATE("Session is closed");
    let maxDatagramSize = this.#inner.state.maxDatagramSize;
    if (maxDatagramSize === 0)
      return kNilDatagramId;
    if (isPromise(datagram)) {
      if (datagram = await datagram, this.#isClosedOrClosing)
        return kNilDatagramId;
    }
    if (typeof datagram === "string")
      datagram = new Uint8Array(Buffer.from(datagram, encoding));
    else if (!isArrayBufferView(datagram))
      throw $ERR_INVALID_ARG_TYPE("datagram", ["ArrayBufferView", "string"], datagram);
    let length = isDataView(datagram) ? DataViewPrototypeGetByteLength(datagram) : TypedArrayPrototypeGetByteLength(datagram);
    if (length === 0)
      return kNilDatagramId;
    if (length > maxDatagramSize)
      return kNilDatagramId;
    let id = this.#handle.sendDatagram(datagram);
    if (id !== kNilDatagramId && onSessionSendDatagramChannel.hasSubscribers)
      onSessionSendDatagramChannel.publish({
        __proto__: null,
        id,
        length,
        session: this
      });
    return debug(`datagram ${id} sent with ${length} bytes`), id;
  }
  updateKey() {
    if (assertIsQuicSession(this), this.#isClosedOrClosing)
      throw $ERR_INVALID_STATE("Session is closed");
    if (debug("updating session key"), this.#handle.updateKey(), onSessionUpdateKeyChannel.hasSubscribers)
      onSessionUpdateKeyChannel.publish({
        __proto__: null,
        session: this
      });
  }
  close(options = kEmptyObject) {
    assertIsQuicSession(this), options = validateCloseOptions(options);
    let inner = this.#inner;
    if (!this.#isClosedOrClosing) {
      if (inner.isPendingClose = !0, options?.code !== void 0)
        inner.selfInitiatedClose = !0;
      if (debug("gracefully closing the session"), this.#handle.gracefulClose(options), onSessionClosingChannel.hasSubscribers)
        onSessionClosingChannel.publish({
          __proto__: null,
          session: this
        });
    }
    return this.closed;
  }
  get closing() {
    return this.#inner.isPendingClose;
  }
  get opened() {
    return assertIsQuicSession(this), this.#inner.pendingOpen.promise;
  }
  get closed() {
    return assertIsQuicSession(this), this.#inner.pendingClose.promise;
  }
  get destroyed() {
    return assertIsQuicSession(this), this.#handle === void 0;
  }
  destroy(error, options) {
    assertIsQuicSession(this);
    let inner = this.#inner;
    if (inner.destroying || this.destroyed)
      return;
    if (options !== void 0)
      options = validateCloseOptions(options);
    if (inner.destroying = !0, debug("destroying the session"), error !== void 0) {
      if (onSessionErrorChannel.hasSubscribers)
        onSessionErrorChannel.publish({
          __proto__: null,
          session: this,
          error
        });
      let { onerror } = inner;
      if (typeof onerror === "function")
        invokeOnerror(onerror, error);
    }
    for (let stream of inner.streams)
      stream.destroy(error);
    let streamCount = inner.streams.size;
    if (streamCount)
      process.emitWarning(`The session is destroyed with ${streamCount} active streams. This should not happen and indicates a bug in Node.js. Please open an issue in the Node.js GitHub repository at https://github.com/nodejs/node to report the problem.`);
    if (inner.streams.clear(), inner.endpoint[kRemoveSession](this), inner.endpoint = void 0, inner.isPendingClose = !1, inner.pendingOpen.reject)
      markPromiseAsHandled(inner.pendingOpen.promise), inner.pendingOpen.reject(error ?? $ERR_INVALID_STATE("Session was destroyed before it opened"));
    if (error)
      inner.pendingClose.reject?.(error);
    else
      inner.pendingClose.resolve?.();
    if (inner.pendingClose.reject = void 0, inner.pendingClose.resolve = void 0, inner.pendingOpen.reject = void 0, inner.pendingOpen.resolve = void 0, inner.state[kFinishClose](), inner.stats[kFinishClose](), this[kPerfEntry] && hasObserver("quic"))
      stopPerf(this, kPerfEntry, {
        detail: {
          stats: inner.stats,
          handshake: inner.handshakeInfo,
          path: inner.path
        }
      });
    if (inner.onerror = void 0, inner.onstream = void 0, inner.ondatagram = void 0, inner.ondatagramstatus = void 0, inner.onpathvalidation = void 0, inner.onsessionticket = void 0, inner.onkeylog = void 0, inner.onversionnegotiation = void 0, inner.onhandshake = void 0, inner.onnewtoken = void 0, inner.onorigin = void 0, inner.ongoaway = void 0, inner.path = void 0, inner.certificate = void 0, inner.peerCertificate = void 0, inner.ephemeralKeyInfo = void 0, this.#handle.destroy(options), this.#handle = void 0, onSessionClosedChannel.hasSubscribers)
      onSessionClosedChannel.publish({
        __proto__: null,
        session: this,
        error,
        stats: inner.stats
      });
  }
  [kGoaway](lastStreamId) {
    let inner = this.#inner;
    if (inner.isPendingClose = !0, onSessionClosingChannel.hasSubscribers)
      onSessionClosingChannel.publish({ __proto__: null, session: this });
    if (onSessionGoawayChannel.hasSubscribers)
      onSessionGoawayChannel.publish({
        __proto__: null,
        session: this,
        lastStreamId
      });
    let { ongoaway } = inner;
    if (typeof ongoaway === "function")
      safeCallbackInvoke(ongoaway, this, lastStreamId);
  }
  [kFinishClose](errorType, code, reason, errorName) {
    if (this.#inner.closedByNative = !0, code === 0n) {
      debug("finishing closing the session with no error"), this.destroy();
      return;
    }
    if (debug("finishing closing the session with an error", errorType, code, reason, errorName), this.#inner.selfInitiatedClose) {
      this.destroy();
      return;
    }
    switch (errorType) {
      case 0:
        this.destroy(makeQuicError("ERR_QUIC_TRANSPORT_ERROR", "QUIC transport error", "transport", code, reason, errorName));
        break;
      case 1:
        this.destroy(makeQuicError("ERR_QUIC_APPLICATION_ERROR", "QUIC application error", "application", code, reason, errorName));
        break;
      case 2:
        this.destroy(ERR_QUIC_VERSION_NEGOTIATION_ERROR());
        break;
      case 3:
        this.destroy();
        break;
      default:
        this.destroy(makeQuicError("ERR_QUIC_TRANSPORT_ERROR", "QUIC transport error", "transport", code, reason, errorName));
        break;
    }
  }
  [kKeylog](line) {
    let inner = this.#inner;
    if (this.destroyed || inner.onkeylog === void 0)
      return;
    safeCallbackInvoke(inner.onkeylog, this, line);
  }
  [kQlog](data, fin) {
    let inner = this.#inner;
    if (inner.onqlog === void 0)
      return;
    safeCallbackInvoke(inner.onqlog, this, data, fin);
  }
  [kDatagram](u8, early) {
    let inner = this.#inner;
    if (assert(typeof inner.ondatagram === "function", "Unexpected datagram event"), this.destroyed)
      return;
    let length = TypedArrayPrototypeGetByteLength(u8);
    if (onSessionReceiveDatagramChannel.hasSubscribers)
      onSessionReceiveDatagramChannel.publish({
        __proto__: null,
        length,
        early,
        session: this
      });
    safeCallbackInvoke(inner.ondatagram, this, u8, early);
  }
  [kDatagramStatus](id, status) {
    let inner = this.#inner;
    if (assert(typeof inner.ondatagramstatus === "function", "Unexpected datagram status event"), this.destroyed)
      return;
    if (onSessionReceiveDatagramStatusChannel.hasSubscribers)
      onSessionReceiveDatagramStatusChannel.publish({
        __proto__: null,
        id,
        status,
        session: this
      });
    safeCallbackInvoke(inner.ondatagramstatus, this, id, status);
  }
  [kPathValidation](result, newLocalAddress, newRemoteAddress, oldLocalAddress, oldRemoteAddress, preferredAddress) {
    let inner = this.#inner;
    if (assert(typeof inner.onpathvalidation === "function", "Unexpected path validation event"), this.destroyed)
      return;
    let newLocal = new InternalSocketAddress(newLocalAddress), newRemote = new InternalSocketAddress(newRemoteAddress), oldLocal = oldLocalAddress !== void 0 ? new InternalSocketAddress(oldLocalAddress) : null, oldRemote = oldRemoteAddress !== void 0 ? new InternalSocketAddress(oldRemoteAddress) : null;
    if (onSessionPathValidationChannel.hasSubscribers)
      onSessionPathValidationChannel.publish({
        __proto__: null,
        result,
        newLocalAddress: newLocal,
        newRemoteAddress: newRemote,
        oldLocalAddress: oldLocal,
        oldRemoteAddress: oldRemote,
        preferredAddress,
        session: this
      });
    safeCallbackInvoke(inner.onpathvalidation, this, result, newLocal, newRemote, oldLocal, oldRemote, preferredAddress);
  }
  [kSessionTicket](ticket) {
    let inner = this.#inner;
    if (assert(typeof inner.onsessionticket === "function", "Unexpected session ticket event"), this.destroyed)
      return;
    if (onSessionTicketChannel.hasSubscribers)
      onSessionTicketChannel.publish({
        __proto__: null,
        ticket,
        session: this
      });
    safeCallbackInvoke(inner.onsessionticket, this, ticket);
  }
  [kNewToken](token, address) {
    let inner = this.#inner;
    if (assert(typeof inner.onnewtoken === "function", "Unexpected new token event"), this.destroyed)
      return;
    let addr = new InternalSocketAddress(address);
    if (onSessionNewTokenChannel.hasSubscribers)
      onSessionNewTokenChannel.publish({
        __proto__: null,
        token,
        address: addr,
        session: this
      });
    safeCallbackInvoke(inner.onnewtoken, this, token, addr);
  }
  [kEarlyDataRejected]() {
    if (this.destroyed)
      return;
    if (onSessionEarlyRejectedChannel.hasSubscribers)
      onSessionEarlyRejectedChannel.publish({
        __proto__: null,
        session: this
      });
    let inner = this.#inner, { onearlyrejected } = inner;
    if (typeof onearlyrejected === "function")
      safeCallbackInvoke(onearlyrejected, this);
  }
  [kVersionNegotiation](version, requestedVersions, supportedVersions) {
    if (this.destroyed)
      return;
    if (onSessionVersionNegotiationChannel.hasSubscribers)
      onSessionVersionNegotiationChannel.publish({
        __proto__: null,
        version,
        requestedVersions,
        supportedVersions,
        session: this
      });
    let inner = this.#inner, { onversionnegotiation } = inner;
    if (typeof onversionnegotiation === "function")
      safeCallbackInvoke(onversionnegotiation, this, version, requestedVersions, supportedVersions);
    this.destroy(ERR_QUIC_VERSION_NEGOTIATION_ERROR());
  }
  [kOrigin](origins) {
    if (this.destroyed)
      return;
    let inner = this.#inner;
    if (assert(typeof inner.onorigin === "function", "Unexpected origin event"), onSessionOriginChannel.hasSubscribers)
      onSessionOriginChannel.publish({
        __proto__: null,
        origins,
        session: this
      });
    safeCallbackInvoke(inner.onorigin, this, origins);
  }
  [kHandshake](servername, protocol, cipher, cipherVersion, validationErrorReason, validationErrorCode, earlyDataAttempted, earlyDataAccepted) {
    let inner = this.#inner;
    if (this.destroyed || !inner.pendingOpen.resolve)
      return;
    let addr = this.#handle.getRemoteAddress(), info = {
      __proto__: null,
      local: inner.endpoint.address,
      remote: addr !== void 0 ? new InternalSocketAddress(addr) : void 0,
      servername,
      protocol,
      cipher,
      cipherVersion,
      validationErrorReason,
      validationErrorCode,
      earlyDataAttempted,
      earlyDataAccepted
    };
    if (inner.handshakeInfo = {
      __proto__: null,
      servername,
      protocol,
      earlyDataAttempted,
      earlyDataAccepted
    }, onSessionHandshakeChannel.hasSubscribers)
      onSessionHandshakeChannel.publish({
        __proto__: null,
        session: this,
        ...info
      });
    let { onhandshake } = inner;
    if (typeof onhandshake === "function")
      safeCallbackInvoke(onhandshake, this, info);
    if (inner.verifyPeer === "auto" && validationErrorReason !== void 0) {
      let err = makeQuicError("ERR_QUIC_TRANSPORT_ERROR", "QUIC transport error", "transport", 0n, `Peer certificate validation failed: ${validationErrorReason} [${validationErrorCode}]`);
      inner.pendingOpen.reject?.(err), inner.pendingOpen.resolve = void 0, inner.pendingOpen.reject = void 0, inner.handshakeCompleted = !0, this.destroy();
      return;
    }
    inner.pendingOpen.resolve?.(info), inner.pendingOpen.resolve = void 0, inner.pendingOpen.reject = void 0, inner.handshakeCompleted = !0;
  }
  get [kHandshakeCompleted]() {
    return this.#inner.handshakeCompleted;
  }
  set [kVerifyPeer](value) {
    this.#inner.verifyPeer = value;
  }
  [kNewStream](handle, direction) {
    let inner = this.#inner, stream = new QuicStream(kPrivateConstructor, handle, this, direction, !1);
    if (stream.highWaterMark = kDefaultHighWaterMark, typeof inner.onstream !== "function") {
      process.emitWarning("A new stream was received but no onstream callback was provided"), stream.destroy();
      return;
    }
    if (inner.streams.add(stream), typeof inner.onerror === "function")
      markPromiseAsHandled(stream.closed);
    let idleTimeout = this[kStreamIdleTimeout];
    if (idleTimeout > 0) {
      let timer = setTimeout(() => {
        if (!stream.destroyed)
          stream.destroy(makeQuicError("ERR_QUIC_TRANSPORT_ERROR", "QUIC transport error", "transport", 0n, "stream idle timeout"));
      }, idleTimeout);
      if (typeof timer?.unref === "function")
        timer.unref();
      let clear = () => clearTimeout(timer);
      PromisePrototypeThen(stream.closed, clear, clear);
    }
    let scbs = this[kStreamCallbacks];
    if (scbs) {
      let { onheaders, ontrailers, oninfo, onwanttrailers } = scbs;
      if (onheaders)
        stream.onheaders = onheaders;
      if (ontrailers)
        stream.ontrailers = ontrailers;
      if (oninfo)
        stream.oninfo = oninfo;
      if (onwanttrailers)
        stream.onwanttrailers = onwanttrailers;
    }
    if (onSessionReceivedStreamChannel.hasSubscribers)
      onSessionReceivedStreamChannel.publish({
        __proto__: null,
        stream,
        session: this,
        direction: direction === kStreamDirectionBidirectional ? "bidi" : "uni"
      });
    safeCallbackInvoke(inner.onstream, this, stream);
  }
  [kRemoveStream](stream) {
    this.#inner.streams.delete(stream);
  }
  [kInspect](depth, options) {
    if (depth < 0)
      return "QuicSession { }";
    if (beingInspected.has(this))
      return "[Circular]";
    let opts = {
      __proto__: null,
      ...options,
      depth: options.depth == null ? null : options.depth - 1
    }, { isPendingClose: closing, endpoint, path, state, stats, streams } = this.#inner;
    return `QuicSession ${inspectOnce(this, {
      closed: this.closed,
      closing,
      destroyed: this.destroyed,
      endpoint,
      path,
      state,
      stats,
      streams
    }, opts)}`;
  }
  async[SymbolAsyncDispose]() {
    await this.close();
  }
}
class QuicEndpoint {
  #handle;
  #inner = {
    __proto__: null,
    address: void 0,
    busy: !1,
    isPendingClose: !1,
    listening: !1,
    pendingClose: PromiseWithResolvers(),
    pendingError: void 0,
    sessions: new SafeSet,
    state: void 0,
    stats: void 0,
    onsession: void 0,
    sessionCallbacks: void 0
  };
  static {
    isQuicEndpoint = function(val) {
      return val != null && typeof val === "object" && #handle in val;
    }, assertIsQuicEndpoint = function(val) {
      if (!isQuicEndpoint(val))
        throw $ERR_INVALID_THIS("QuicEndpoint");
    }, getQuicEndpointState = function(endpoint) {
      return assertIsQuicEndpoint(endpoint), endpoint.#inner.state;
    }, releaseEndpointSocket = function(endpoint) {
      endpoint.#handle?.releaseSocket();
    }, assertEndpointNotClosedOrClosing = function(endpoint) {
      if (endpoint.#isClosedOrClosing)
        throw $ERR_INVALID_STATE("Endpoint is closed");
    }, assertEndpointIsNotBusy = function(endpoint) {
      if (endpoint.#inner.state.isBusy)
        throw $ERR_INVALID_STATE("Endpoint is busy");
    };
  }
  #processEndpointOptions(options) {
    validateObject(options, "options");
    let { address } = options, {
      retryTokenExpiration,
      tokenExpiration,
      maxConnectionsPerHost,
      maxConnectionsTotal = 1e4,
      disableStatelessReset,
      addressLRUSize,
      retryRate,
      retryBurst,
      statelessResetRate,
      statelessResetBurst,
      versionNegotiationRate,
      versionNegotiationBurst,
      immediateCloseRate,
      immediateCloseBurst,
      sessionCreationRate,
      sessionCreationBurst,
      blockList,
      blockListPolicy = "deny",
      rxDiagnosticLoss,
      txDiagnosticLoss,
      udpReceiveBufferSize,
      udpSendBufferSize,
      udpTTL,
      idleTimeout,
      ipv6Only,
      reusePort,
      resetTokenSecret,
      tokenSecret
    } = options;
    if (blockList !== void 0) {
      if (!BlockList.isBlockList(blockList))
        throw $ERR_INVALID_ARG_TYPE("options.blockList", "net.BlockList", blockList);
    }
    validateOneOf(blockListPolicy, "options.blockListPolicy", ["deny", "allow"]);
    for (let [name, v] of [
      ["retryTokenExpiration", retryTokenExpiration],
      ["tokenExpiration", tokenExpiration],
      ["addressLRUSize", addressLRUSize]
    ]) {
      if (v === void 0)
        continue;
      if (typeof v === "bigint") {
        if (v < 0n)
          throw $ERR_OUT_OF_RANGE(`options.${name}`, ">= 0", v);
      } else
        validateInteger(v, `options.${name}`, 0);
    }
    for (let [name, v] of [
      ["retryRate", retryRate],
      ["retryBurst", retryBurst],
      ["statelessResetRate", statelessResetRate],
      ["statelessResetBurst", statelessResetBurst],
      ["versionNegotiationRate", versionNegotiationRate],
      ["versionNegotiationBurst", versionNegotiationBurst],
      ["immediateCloseRate", immediateCloseRate],
      ["immediateCloseBurst", immediateCloseBurst],
      ["sessionCreationRate", sessionCreationRate],
      ["sessionCreationBurst", sessionCreationBurst],
      ["rxDiagnosticLoss", rxDiagnosticLoss],
      ["txDiagnosticLoss", txDiagnosticLoss]
    ]) {
      if (v === void 0)
        continue;
      if (typeof v !== "number")
        throw $ERR_INVALID_ARG_TYPE(`options.${name}`, "number", v);
      if (v < 0 || NumberIsNaN(v))
        throw $ERR_OUT_OF_RANGE(`options.${name}`, ">= 0", v);
    }
    if (udpReceiveBufferSize !== void 0)
      validateInteger(udpReceiveBufferSize, "options.udpReceiveBufferSize", 0);
    if (udpSendBufferSize !== void 0)
      validateInteger(udpSendBufferSize, "options.udpSendBufferSize", 0);
    if (udpTTL !== void 0)
      validateInteger(udpTTL, "options.udpTTL", 0, 255);
    for (let [name, v] of [
      ["resetTokenSecret", resetTokenSecret],
      ["tokenSecret", tokenSecret]
    ]) {
      if (v === void 0)
        continue;
      if (!isArrayBufferView(v))
        throw $ERR_INVALID_ARG_TYPE(`options.${name}`, ["ArrayBufferView"], v);
      if (v.byteLength !== 16)
        throw $ERR_INVALID_ARG_VALUE(`options.${name}`, v, "must be exactly 16 bytes");
    }
    if (address !== void 0 && !SocketAddress.isSocketAddress(address))
      if (typeof address === "string")
        address = SocketAddress.parse(address);
      else if (typeof address === "object" && address !== null)
        address = new SocketAddress(address);
      else
        throw $ERR_INVALID_ARG_TYPE("options.address", ["SocketAddress", "string"], address);
    return {
      __proto__: null,
      address,
      maxConnectionsPerHost,
      maxConnectionsTotal,
      disableStatelessReset,
      statelessResetRate,
      statelessResetBurst,
      blockList,
      blockListPolicy,
      udpReceiveBufferSize,
      udpSendBufferSize,
      udpTTL,
      idleTimeout,
      ipv6Only,
      reusePort
    };
  }
  #newSession(handle) {
    let session = new QuicSession(kPrivateConstructor, handle, this);
    return this.#inner.sessions.add(session), session.maxPendingDatagrams = kDefaultMaxPendingDatagrams, session;
  }
  constructor(config = kEmptyObject) {
    let options = this.#processEndpointOptions(config);
    this.#handle = new Endpoint_(options), this.#handle[kOwner] = this;
    let inner = this.#inner;
    inner.stats = new QuicEndpointStats(kPrivateConstructor, this.#handle.stats), inner.state = new QuicEndpointState(kPrivateConstructor, this.#handle.state);
    let { maxConnectionsPerHost, maxConnectionsTotal } = options;
    if (maxConnectionsPerHost !== void 0)
      this.maxConnectionsPerHost = maxConnectionsPerHost;
    if (maxConnectionsTotal !== void 0)
      this.maxConnectionsTotal = maxConnectionsTotal;
    if (inner.idleTimeout = typeof options.idleTimeout === "bigint" ? Number(options.idleTimeout) : options.idleTimeout ?? 0, endpointRegistry.add(this), hasObserver("quic"))
      startPerf(this, kPerfEntry, { type: "quic", name: "QuicEndpoint" });
    if (onEndpointCreatedChannel.hasSubscribers)
      onEndpointCreatedChannel.publish({
        __proto__: null,
        endpoint: this,
        config
      });
    debug("endpoint created");
  }
  get stats() {
    return assertIsQuicEndpoint(this), this.#inner.stats;
  }
  get #isClosedOrClosing() {
    return this.destroyed || this.#inner.isPendingClose;
  }
  get busy() {
    return assertIsQuicEndpoint(this), this.#inner.busy;
  }
  set busy(val) {
    assertIsQuicEndpoint(this), assertEndpointNotClosedOrClosing(this);
    let inner = this.#inner;
    if (!!val !== inner.busy) {
      if (debug("toggling endpoint busy status to ", !inner.busy), inner.busy = !inner.busy, this.#handle.markBusy(inner.busy), onEndpointBusyChangeChannel.hasSubscribers)
        onEndpointBusyChangeChannel.publish({
          __proto__: null,
          endpoint: this,
          busy: inner.busy
        });
    }
  }
  get maxConnectionsPerHost() {
    return assertIsQuicEndpoint(this), this.#inner.state.maxConnectionsPerHost;
  }
  set maxConnectionsPerHost(val) {
    assertIsQuicEndpoint(this), validateInteger(val, "maxConnectionsPerHost", 0, 65535), this.#inner.state.maxConnectionsPerHost = val;
  }
  get maxConnectionsTotal() {
    return assertIsQuicEndpoint(this), this.#inner.state.maxConnectionsTotal;
  }
  set maxConnectionsTotal(val) {
    assertIsQuicEndpoint(this), validateInteger(val, "maxConnectionsTotal", 0, 65535), this.#inner.state.maxConnectionsTotal = val;
  }
  get address() {
    if (assertIsQuicEndpoint(this), this.#isClosedOrClosing)
      return;
    if (this.#inner.address === void 0) {
      let addr = this.#handle.address();
      if (addr !== void 0)
        this.#inner.address = new InternalSocketAddress(addr);
    }
    return this.#inner.address;
  }
  [kListen](onsession, options) {
    assertEndpointNotClosedOrClosing(this), assertEndpointIsNotBusy(this);
    let inner = this.#inner;
    if (inner.listening)
      throw $ERR_INVALID_STATE("Endpoint is already listening");
    validateObject(options, "options"), validateFunction(onsession, "onsession"), this.#inner.onsession = FunctionPrototypeBind(onsession, this);
    let {
      onerror,
      onstream,
      ondatagram,
      ondatagramstatus,
      onpathvalidation,
      onsessionticket,
      onversionnegotiation,
      onhandshake,
      onnewtoken,
      onearlyrejected,
      onorigin,
      ongoaway,
      onkeylog,
      onqlog,
      onheaders,
      ontrailers,
      oninfo,
      onwanttrailers,
      ...rest
    } = options;
    inner.sessionCallbacks = {
      __proto__: null,
      onerror,
      onstream,
      ondatagram,
      ondatagramstatus,
      onpathvalidation,
      onsessionticket,
      onversionnegotiation,
      onhandshake,
      onnewtoken,
      onearlyrejected,
      onorigin,
      ongoaway,
      onkeylog,
      onqlog,
      onheaders,
      ontrailers,
      oninfo,
      onwanttrailers,
      streamIdleTimeout: typeof rest.streamIdleTimeout === "bigint" ? Number(rest.streamIdleTimeout) : rest.streamIdleTimeout || 0
    }, this.#handle.listen(rest), inner.listening = !0, debug("endpoint listening as a server");
  }
  [kConnect](address, options) {
    assertEndpointNotClosedOrClosing(this), assertEndpointIsNotBusy(this), validateObject(options, "options");
    let { sessionTicket, ...rest } = options;
    debug("endpoint connecting as a client");
    let handle = this.#handle.connect(address, rest, sessionTicket);
    if (handle === void 0)
      throw ERR_QUIC_CONNECTION_FAILED();
    let session = this.#newSession(handle);
    applyCallbacks(session, options);
    let { verifyPeer } = options;
    if (verifyPeer !== void 0)
      session[kVerifyPeer] = verifyPeer;
    return session;
  }
  close() {
    if (assertIsQuicEndpoint(this), !this.#isClosedOrClosing) {
      debug("gracefully closing the endpoint");
      let inner = this.#inner;
      if (inner.isPendingClose = !0, this.#handle.closeGracefully(), onEndpointClosingChannel.hasSubscribers && !inner.suppressCloseChannels)
        onEndpointClosingChannel.publish({
          __proto__: null,
          endpoint: this,
          hasPendingError: inner.pendingError !== void 0
        });
    }
    return this.closed;
  }
  get closed() {
    return assertIsQuicEndpoint(this), this.#inner.pendingClose.promise;
  }
  get closing() {
    return assertIsQuicEndpoint(this), this.#inner.isPendingClose;
  }
  get listening() {
    return assertIsQuicEndpoint(this), this.#inner.listening;
  }
  get destroyed() {
    return assertIsQuicEndpoint(this), this.#handle === void 0;
  }
  destroy(error) {
    assertIsQuicEndpoint(this), debug("destroying the endpoint");
    let inner = this.#inner;
    if (error !== void 0)
      inner.pendingError ??= error;
    let closeOptions = errorToCloseOptions(error), alreadyClosing = this.#isClosedOrClosing;
    for (let session of inner.sessions)
      markPromiseAsHandled(session.closed), session.destroy(error, !alreadyClosing && session[kHandshakeCompleted] ? closeOptions : void 0);
    if (!this.#isClosedOrClosing)
      this.close();
    return this.closed;
  }
  setSNIContexts(entries, options = kEmptyObject) {
    if (assertIsQuicEndpoint(this), this.#handle === void 0)
      throw $ERR_INVALID_STATE("Endpoint is destroyed");
    validateObject(entries, "entries");
    let { replace = !1 } = options;
    validateBoolean(replace, "options.replace");
    let processed = { __proto__: null };
    for (let hostname of ObjectKeys(entries)) {
      validateString(hostname, "entries key");
      let identity = processIdentityOptions(entries[hostname], `entries['${hostname}']`);
      if (identity.keys.length === 0)
        throw $ERR_MISSING_ARGS(`entries['${hostname}'].keys`);
      if (identity.certs === void 0)
        throw $ERR_MISSING_ARGS(`entries['${hostname}'].certs`);
      processed[hostname] = identity;
    }
    this.#handle.setSNIContexts(processed, replace);
  }
  [kFinishClose](context, status) {
    if (this.#handle === void 0)
      return;
    debug("endpoint is finishing close", context, status), endpointRegistry.delete(this), this.#handle = void 0;
    let inner = this.#inner;
    if (inner.stats[kFinishClose](), inner.state[kFinishClose](), this[kPerfEntry] && hasObserver("quic"))
      stopPerf(this, kPerfEntry, {
        detail: { stats: this.stats }
      });
    inner.address = void 0, inner.busy = !1, inner.listening = !1, inner.isPendingClose = !1;
    let sessionCount = inner.sessions.size;
    if (sessionCount > 0)
      process.emitWarning(`The endpoint is closed with ${sessionCount} active sessions. This should not happen and indicates a bug in Node.js. Please open an issue in the Node.js GitHub repository at https://github.com/nodejs/node to report the problem.`);
    inner.sessions.clear();
    let maybeCloseError = maybeGetCloseError(context, status, inner.pendingError);
    if (maybeCloseError !== void 0) {
      if (onEndpointErrorChannel.hasSubscribers)
        onEndpointErrorChannel.publish({
          __proto__: null,
          endpoint: this,
          error: maybeCloseError
        });
      inner.pendingClose.reject(maybeCloseError);
    } else
      inner.pendingClose.resolve();
    if (onEndpointClosedChannel.hasSubscribers && !inner.suppressCloseChannels)
      onEndpointClosedChannel.publish({
        __proto__: null,
        endpoint: this,
        stats: inner.stats
      });
    inner.pendingClose.resolve = void 0, inner.pendingClose.reject = void 0, inner.pendingError = void 0;
  }
  [kNewSession](handle) {
    let inner = this.#inner;
    assert(typeof inner.onsession === "function", "onsession callback not specified");
    let session = this.#newSession(handle), { sessionCallbacks } = inner;
    if (sessionCallbacks)
      applyCallbacks(session, sessionCallbacks);
    if (onEndpointServerSessionChannel.hasSubscribers)
      onEndpointServerSessionChannel.publish({
        __proto__: null,
        endpoint: this,
        session,
        address: session.path?.remote
      });
    safeCallbackInvoke(inner.onsession, this, session);
  }
  [kRemoveSession](session) {
    let inner = this.#inner;
    if (inner.sessions.delete(session), inner.sessions.size !== 0 || inner.listening || this.destroyed || inner.isPendingClose)
      return;
    if (!inner.idleTimeout)
      return;
    let timer = setTimeout(() => {
      if (!this.destroyed && !inner.listening && inner.sessions.size === 0)
        inner.suppressCloseChannels = !0, this.destroy();
    }, inner.idleTimeout * 1000);
    if (typeof timer?.unref === "function")
      timer.unref();
  }
  [kInspect](depth, options) {
    if (depth < 0)
      return "QuicEndpoint { }";
    if (beingInspected.has(this))
      return "[Circular]";
    let opts = {
      __proto__: null,
      ...options,
      depth: options.depth == null ? null : options.depth - 1
    }, { address, busy, isPendingClose: closing, listening, sessions, stats, state } = this.#inner;
    return `QuicEndpoint ${inspectOnce(this, {
      address,
      busy,
      closed: this.closed,
      closing,
      destroyed: this.destroyed,
      listening,
      sessions,
      stats,
      state
    }, opts)}`;
  }
  async[SymbolAsyncDispose]() {
    await this.close();
  }
}
function findSuitableEndpoint() {
  for (let endpoint of endpointRegistry)
    if (!endpoint.destroyed && !endpoint.closing && !endpoint.busy && !endpoint.listening)
      return endpoint;
  return;
}
function processEndpointOption(endpoint, reuseEndpoint, forServer) {
  if (isQuicEndpoint(endpoint))
    return endpoint;
  if (endpoint !== void 0)
    return new QuicEndpoint(endpoint);
  if (reuseEndpoint && !forServer) {
    let existing = findSuitableEndpoint();
    if (existing !== void 0)
      return existing;
  }
  return new QuicEndpoint;
}
function processIdentityOptions(identity, label) {
  let { keys, certs, verifyPrivateKey = !1 } = identity;
  if (certs !== void 0) {
    let certInputs = ArrayIsArray(certs) ? certs : [certs];
    for (let cert of certInputs)
      if (!isArrayBufferView(cert) && !isArrayBuffer(cert))
        throw $ERR_INVALID_ARG_TYPE(`${label}.certs`, ["ArrayBufferView", "ArrayBuffer"], cert);
  }
  let keyHandles = [];
  if (keys !== void 0) {
    let keyInputs = ArrayIsArray(keys) ? keys : [keys];
    for (let key of keyInputs)
      if (isKeyObject(key)) {
        if (getKeyObjectType(key) !== "private")
          throw $ERR_INVALID_ARG_VALUE(`${label}.keys`, key, "must be a private key");
        ArrayPrototypePush(keyHandles, getKeyObjectHandle(key));
      } else
        throw $ERR_INVALID_ARG_TYPE(`${label}.keys`, "KeyObject", key);
  }
  return validateBoolean(verifyPrivateKey, `${label}.verifyPrivateKey`), {
    __proto__: null,
    keys: keyHandles,
    certs,
    verifyPrivateKey
  };
}
function processTlsOptions(tls, forServer) {
  let {
    servername,
    alpn,
    ciphers = DEFAULT_CIPHERS,
    groups = DEFAULT_GROUPS,
    keylog = !1,
    verifyClient = !1,
    rejectUnauthorized = !0,
    enableEarlyData = !0,
    tlsTrace = !1,
    sni,
    keys,
    certs,
    ca,
    crl,
    verifyPrivateKey = !1
  } = tls;
  if (servername !== void 0)
    validateString(servername, "options.servername");
  if (ciphers !== void 0)
    validateString(ciphers, "options.ciphers");
  if (groups !== void 0)
    validateString(groups, "options.groups");
  validateBoolean(keylog, "options.keylog"), validateBoolean(verifyClient, "options.verifyClient"), validateBoolean(rejectUnauthorized, "options.rejectUnauthorized"), validateBoolean(enableEarlyData, "options.enableEarlyData"), validateBoolean(tlsTrace, "options.tlsTrace");
  let encodedAlpn;
  if (alpn !== void 0) {
    let protocols = forServer ? ArrayIsArray(alpn) ? alpn : [alpn] : [alpn];
    if (!forServer)
      validateString(alpn, "options.alpn");
    let totalLen = 0;
    for (let i = 0;i < protocols.length; i++) {
      if (validateString(protocols[i], `options.alpn[${i}]`), protocols[i].length === 0 || protocols[i].length > 255)
        throw $ERR_INVALID_ARG_VALUE(`options.alpn[${i}]`, protocols[i], "must be between 1 and 255 characters");
      totalLen += 1 + protocols[i].length;
    }
    let buf = Buffer.allocUnsafe(totalLen), offset = 0;
    for (let i = 0;i < protocols.length; i++)
      buf[offset++] = protocols[i].length, buf.write(protocols[i], offset, "ascii"), offset += protocols[i].length;
    encodedAlpn = buf;
  }
  if (ca !== void 0) {
    let caInputs = ArrayIsArray(ca) ? ca : [ca];
    for (let caCert of caInputs)
      if (!isArrayBufferView(caCert) && !isArrayBuffer(caCert))
        throw $ERR_INVALID_ARG_TYPE("options.ca", ["ArrayBufferView", "ArrayBuffer"], caCert);
  }
  if (crl !== void 0) {
    let crlInputs = ArrayIsArray(crl) ? crl : [crl];
    for (let crlCert of crlInputs)
      if (!isArrayBufferView(crlCert) && !isArrayBuffer(crlCert))
        throw $ERR_INVALID_ARG_TYPE("options.crl", ["ArrayBufferView", "ArrayBuffer"], crlCert);
  }
  let shared = {
    __proto__: null,
    servername,
    alpn: encodedAlpn,
    ciphers,
    groups,
    keylog,
    verifyClient,
    rejectUnauthorized,
    enableEarlyData,
    tlsTrace,
    ca,
    crl
  };
  if (forServer) {
    if (sni === void 0 || typeof sni !== "object")
      throw $ERR_MISSING_ARGS("options.sni");
    let sniKeys = ObjectKeys(sni);
    if (sniKeys.length === 0)
      throw $ERR_MISSING_ARGS("options.sni");
    let defaultIdentity = {};
    if (sni["*"] !== void 0) {
      if (defaultIdentity = processIdentityOptions(sni["*"], "options.sni['*']"), defaultIdentity.keys.length === 0)
        throw $ERR_MISSING_ARGS("options.sni['*'].keys");
      if (defaultIdentity.certs === void 0)
        throw $ERR_MISSING_ARGS("options.sni['*'].certs");
    }
    let sniEntries = { __proto__: null }, origins = [];
    for (let hostname of sniKeys) {
      if (hostname === "*")
        continue;
      validateString(hostname, "options.sni key");
      let identity = processIdentityOptions(sni[hostname], `options.sni['${hostname}']`);
      if (identity.keys.length === 0)
        throw $ERR_MISSING_ARGS(`options.sni['${hostname}'].keys`);
      if (identity.certs === void 0)
        throw $ERR_MISSING_ARGS(`options.sni['${hostname}'].certs`);
      let { port, authoritative } = sni[hostname];
      if (authoritative !== !1 && !StringPrototypeIncludes(hostname, "*"))
        ArrayPrototypePush(origins, `https://${hostname}${port !== void 0 && port !== 443 ? `:${port}` : ""}`);
      sniEntries[hostname] = {
        __proto__: null,
        ...shared,
        ...identity,
        ...port !== void 0 ? { port } : {},
        ...authoritative !== void 0 ? { authoritative } : {}
      };
    }
    return {
      __proto__: null,
      ...shared,
      ...defaultIdentity,
      sni: sniEntries,
      ...origins.length !== 0 ? { origins } : {}
    };
  }
  let clientIdentity = processIdentityOptions({
    keys,
    certs,
    verifyPrivateKey
  }, "options");
  return {
    __proto__: null,
    ...shared,
    ...clientIdentity
  };
}
function validateCloseOptions(options) {
  validateObject(options, "options");
  let { code, type = "transport", reason } = options;
  if (code !== void 0) {
    if (typeof code !== "bigint" && typeof code !== "number")
      throw $ERR_INVALID_ARG_TYPE("options.code", ["bigint", "number"], code);
  }
  if (validateOneOf(type, "options.type", ["transport", "application"]), reason !== void 0)
    validateString(reason, "options.reason");
  return { __proto__: null, code, type, reason };
}
function getPreferredAddressPolicy(policy = "default") {
  switch (policy) {
    case "use":
      return kPreferredAddressUse;
    case "ignore":
      return kPreferredAddressIgnore;
    case "default":
      return kPreferredAddressDefault;
  }
  throw $ERR_INVALID_ARG_VALUE("options.preferredAddressPolicy", policy);
}
function processSessionOptions(options, config = kEmptyObject) {
  validateObject(options, "options");
  let {
    endpoint,
    reuseEndpoint = !0,
    version,
    minVersion,
    preferredAddressPolicy = "ignore",
    transportParams = kEmptyObject,
    qlog = !1,
    sessionTicket,
    token,
    handshakeTimeout,
    keepAlive,
    cc,
    datagramDropPolicy = "drop-oldest",
    drainingPeriodMultiplier = 3,
    maxDatagramSendAttempts = 5,
    streamIdleTimeout,
    verifyPeer = "auto",
    application = kEmptyObject,
    onerror,
    onstream,
    ondatagram,
    ondatagramstatus,
    onpathvalidation,
    onsessionticket,
    onversionnegotiation,
    onhandshake,
    onnewtoken,
    onearlyrejected,
    onorigin,
    ongoaway,
    onkeylog,
    onqlog,
    onheaders,
    ontrailers,
    oninfo,
    onwanttrailers
  } = options, { forServer = !1 } = config;
  if (token !== void 0) {
    if (!isArrayBufferView(token))
      throw $ERR_INVALID_ARG_TYPE("options.token", ["ArrayBufferView"], token);
  }
  if (cc !== void 0)
    validateOneOf(cc, "options.cc", [CC_ALGO_RENO, CC_ALGO_BBR, CC_ALGO_CUBIC]);
  validateOneOf(datagramDropPolicy, "options.datagramDropPolicy", ["drop-oldest", "drop-newest"]), validateOneOf(verifyPeer, "options.verifyPeer", ["strict", "auto", "manual"]), validateInteger(drainingPeriodMultiplier, "options.drainingPeriodMultiplier", 3, 255), validateInteger(maxDatagramSendAttempts, "options.maxDatagramSendAttempts", 1, 255);
  let checkedTransportParams = { __proto__: null };
  for (let name of [
    "initialMaxStreamDataBidiLocal",
    "initialMaxStreamDataBidiRemote",
    "initialMaxStreamDataUni",
    "initialMaxData",
    "initialMaxStreamsBidi",
    "initialMaxStreamsUni",
    "maxIdleTimeout",
    "maxUdpPayloadSize",
    "maxAckDelay",
    "ackDelayExponent",
    "activeConnectionIDLimit",
    "maxDatagramFrameSize"
  ]) {
    let v = transportParams[name];
    if (v === void 0)
      continue;
    if (typeof v !== "number" && typeof v !== "bigint" || typeof v === "number" && (v < 0 || !NumberIsInteger(v)) || typeof v === "bigint" && v < 0n || name === "maxDatagramFrameSize" && BigInt(v) > 65535n)
      throw $ERR_INVALID_ARG_VALUE(`options.transportParams.${name}`, v, "must be a non-negative number or bigint");
    checkedTransportParams[name] = v;
  }
  let { preferredAddressIpv4, preferredAddressIpv6, disableActiveMigration } = transportParams;
  if (preferredAddressIpv4 !== void 0) {
    if (!SocketAddress.isSocketAddress(preferredAddressIpv4))
      throw $ERR_INVALID_ARG_TYPE("options.transportParams.preferredAddressIpv4", "SocketAddress", preferredAddressIpv4);
    if (preferredAddressIpv4.family !== "ipv4")
      throw $ERR_INVALID_ARG_VALUE("options.transportParams.preferredAddressIpv4", preferredAddressIpv4, "must be an IPv4 address");
  }
  if (preferredAddressIpv6 !== void 0) {
    if (!SocketAddress.isSocketAddress(preferredAddressIpv6))
      throw $ERR_INVALID_ARG_TYPE("options.transportParams.preferredAddressIpv6", "SocketAddress", preferredAddressIpv6);
    if (preferredAddressIpv6.family !== "ipv6")
      throw $ERR_INVALID_ARG_VALUE("options.transportParams.preferredAddressIpv6", preferredAddressIpv6, "must be an IPv6 address");
  }
  let {
    maxHeaderPairs = 128n,
    maxHeaderLength = 16384n,
    maxFieldSectionSize = 0n,
    qpackMaxDTableCapacity = 0n,
    qpackEncoderMaxDTableCapacity = 0n,
    qpackBlockedStreams = 0n,
    enableConnectProtocol = !1,
    enableDatagrams = !0
  } = application, actualEndpoint = processEndpointOption(endpoint, reuseEndpoint, forServer);
  if (sessionTicket !== void 0) {
    if (!isArrayBufferView(sessionTicket))
      throw $ERR_INVALID_ARG_TYPE("options.sessionTicket", ["ArrayBufferView"], sessionTicket);
    let tb = new DataView(sessionTicket.buffer, sessionTicket.byteOffset, sessionTicket.byteLength), ok = sessionTicket.byteLength >= 16 && DataViewPrototypeGetUint32(tb, 4) === 1;
    if (ok) {
      let ticketSz = DataViewPrototypeGetUint32(tb, 8);
      if (ok = 12 + ticketSz + 4 <= sessionTicket.byteLength, ok) {
        let trapaSz = DataViewPrototypeGetUint32(tb, 12 + ticketSz);
        ok = 12 + ticketSz + 4 + trapaSz === sessionTicket.byteLength;
      }
    }
    if (!ok)
      throw $ERR_INVALID_ARG_VALUE("options.sessionTicket", sessionTicket, "is not a valid session ticket");
  }
  let normalizedApplication = {
    __proto__: null,
    maxHeaderPairs: BigInt(maxHeaderPairs),
    maxHeaderLength: BigInt(maxHeaderLength),
    maxFieldSectionSize: BigInt(maxFieldSectionSize),
    qpackMaxDtableCapacity: BigInt(qpackMaxDTableCapacity),
    qpackEncoderMaxDtableCapacity: BigInt(qpackEncoderMaxDTableCapacity),
    qpackBlockedStreams: BigInt(qpackBlockedStreams),
    enableConnectProtocol: !!enableConnectProtocol,
    enableDatagrams: !!enableDatagrams
  };
  return {
    __proto__: null,
    endpoint: actualEndpoint,
    version,
    minVersion,
    preferredAddressPolicy: getPreferredAddressPolicy(preferredAddressPolicy),
    transportParams: { ...checkedTransportParams, preferredAddressIpv4, preferredAddressIpv6, disableActiveMigration },
    tls: {
      ...processTlsOptions(options, forServer),
      verifyPeerStrict: verifyPeer === "strict",
      verifyHostname: verifyPeer !== "manual"
    },
    verifyPeer,
    qlog,
    handshakeTimeout,
    keepAlive,
    sessionTicket,
    cc,
    datagramDropPolicy,
    streamIdleTimeout,
    application: normalizedApplication,
    onerror,
    onstream,
    ondatagram,
    ondatagramstatus,
    onpathvalidation,
    onsessionticket,
    onversionnegotiation,
    onhandshake,
    onnewtoken,
    onearlyrejected,
    onorigin,
    ongoaway,
    onkeylog,
    onqlog,
    onheaders,
    ontrailers,
    oninfo,
    onwanttrailers
  };
}
async function listen(callback, options = kEmptyObject) {
  validateFunction(callback, "callback");
  let { endpoint, ...sessionOptions } = processSessionOptions(options, { forServer: !0 });
  if (endpoint[kListen](callback, sessionOptions), onEndpointListeningChannel.hasSubscribers)
    onEndpointListeningChannel.publish({
      __proto__: null,
      endpoint,
      options
    });
  return endpoint;
}
async function connect(address, options = kEmptyObject) {
  if (typeof address === "string")
    address = SocketAddress.parse(address);
  if (!SocketAddress.isSocketAddress(address)) {
    if (address == null || typeof address !== "object")
      throw $ERR_INVALID_ARG_TYPE("address", ["SocketAddress", "string"], address);
    address = new SocketAddress(address);
  }
  let { endpoint, ...rest } = processSessionOptions(options);
  if (onEndpointConnectChannel.hasSubscribers)
    onEndpointConnectChannel.publish({
      __proto__: null,
      endpoint,
      address,
      options
    });
  let session = endpoint[kConnect](address, rest);
  if (onEndpointClientSessionChannel.hasSubscribers)
    onEndpointClientSessionChannel.publish({
      __proto__: null,
      endpoint,
      session,
      address,
      options
    });
  return session;
}
ObjectDefineProperties(QuicEndpoint, {
  Stats: {
    __proto__: null,
    writable: !1,
    configurable: !1,
    enumerable: !0,
    value: QuicEndpointStats
  }
});
ObjectDefineProperties(QuicSession, {
  Stats: {
    __proto__: null,
    writable: !1,
    configurable: !1,
    enumerable: !0,
    value: QuicSessionStats
  }
});
ObjectDefineProperties(QuicStream, {
  Stats: {
    __proto__: null,
    writable: !1,
    configurable: !1,
    enumerable: !0,
    value: QuicStreamStats
  }
});
var in_default = {
  listen,
  connect,
  QuicEndpoint,
  QuicError,
  QuicSession,
  QuicStream,
  CC_ALGO_RENO,
  CC_ALGO_CUBIC,
  CC_ALGO_BBR,
  DEFAULT_CIPHERS,
  DEFAULT_GROUPS,
  getQuicStreamState,
  getQuicSessionState,
  getQuicEndpointState
};
module.exports = in_default;

// From src/js/internal/quic/quic.ts:
// Ported from Node.js lib/internal/quic/quic.js (v26.3.0).
//
/*
 * Portions of this code are derived from the Node.js project (https://nodejs.org/),
 * originally developed by Node.js contributors and Joyent, Inc.
 *
 * Copyright Node.js contributors. All rights reserved.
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

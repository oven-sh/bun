// Ported from Node.js lib/internal/quic/quic.js (v26.12.1).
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
const { uncurryThis, SafeSet } = require("internal/primordials");
const { inspect, debuglog } = require("node:util");
const { Buffer } = require("node:buffer");
const {
  isArrayBuffer,
  isArrayBufferView,
  isDataView,
  isPromise,
  isSharedArrayBuffer,
  isKeyObject,
} = require("node:util/types");
const { SocketAddress, BlockList } = require("node:net");

// The native binding hands certificates over as DER bytes; expose them as
// X509Certificate objects like Node does.
let X509Certificate: $BunModules["node:crypto"]["X509Certificate"] | undefined;
function wrapCertificate(der: Uint8Array | undefined) {
  if (der === undefined) return undefined;
  X509Certificate ??= require("node:crypto").X509Certificate;
  return new X509Certificate(Buffer.from(der.buffer ?? der, der.byteOffset ?? 0, der.byteLength));
}

// Stand-ins for the Node.js primordials used by the original source.
const ArrayFrom = Array.from;
const ArrayIsArray = Array.isArray;
const StringPrototypeIncludes = uncurryThis(String.prototype.includes);
const NumberIsInteger = Number.isInteger;
const NumberIsNaN = Number.isNaN;
const ArrayPrototypePush = uncurryThis(Array.prototype.push);
const ErrorCaptureStackTrace = Error.captureStackTrace;
const FunctionPrototypeBind = uncurryThis(Function.prototype.bind);
const ObjectDefineProperties = Object.defineProperties;
const ObjectKeys = Object.keys;
const PromisePrototypeThen = uncurryThis(Promise.prototype.then);
const PromiseResolve = (value?: unknown) => Promise.$resolve(value);
const PromiseWithResolvers = (): {
  promise: Promise<unknown>;
  resolve: (value?: unknown) => void;
  reject: (reason?: unknown) => void;
} => Promise.withResolvers();
const SymbolAsyncDispose = Symbol.asyncDispose;
const SymbolAsyncIterator = Symbol.asyncIterator;
const SymbolDispose = Symbol.dispose;
const SymbolIterator = Symbol.iterator;
const DataViewPrototypeGetByteLength = uncurryThis(
  Object.getOwnPropertyDescriptor(DataView.prototype, "byteLength")!.get,
);
const DataViewPrototypeGetUint32 = uncurryThis(DataView.prototype.getUint32);
const TypedArrayPrototypeGetByteLength = uncurryThis(
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Uint8Array.prototype), "byteLength")!.get,
);

let debug: (...args: unknown[]) => void = debuglog("quic", fn => {
  debug = fn;
});

// Internal assertion helper (stand-in for Node's `internal/assert`).
function assert(value, message?: string) {
  if (!value) {
    throw $ERR_INTERNAL_ASSERTION(message || "Internal assertion failed");
  }
}

// Stand-in for Node's internalBinding('util').markPromiseAsHandled.
function noop() {}
function markPromiseAsHandled(promise) {
  PromisePrototypeThen(promise, noop, noop);
}

// The native quic binding (Bun's equivalent of internalBinding('quic')).
const {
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
  QUIC_STREAM_HEADERS_FLAGS_TERMINAL: kHeadersFlagsTerminal,
} = require("internal/quic/binding");

const kHeadersKindName: string[] = [];
kHeadersKindName[kHeadersKindHints] = "hints";
kHeadersKindName[kHeadersKindInitial] = "initial";
kHeadersKindName[kHeadersKindTrailing] = "trailing";

// Message templates match Node's internal/errors.js definitions.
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
function ERR_QUIC_VERSION_NEGOTIATION_ERROR() {
  return $ERR_QUIC_VERSION_NEGOTIATION_ERROR("The QUIC session requires version negotiation");
}

function InternalSocketAddress(handle): void {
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

const FileHandleImpl = require("node:fs/promises").$data.FileHandle;
const kFileLocked = Symbol("kFileLocked");
const kFileHandle = Symbol("kFileHandle");
Object.defineProperty(FileHandleImpl.prototype, kFileHandle, {
  __proto__: null,
  get() {
    return this.fd;
  },
  configurable: true,
});
const FileHandle = {
  isFileHandle(value) {
    return value instanceof FileHandleImpl;
  },
};

const { drainableProtocol, kValidatedSource } = require("internal/streams/iter/types");

const { convertChunks, getWriterSignal, toWriterUint8Array } = require("internal/streams/iter/utils");

const { from: streamFrom, fromSync: streamFromSync } = require("internal/streams/iter/from");

const {
  validateBoolean,
  validateFunction,
  validateInteger,
  validateObject,
  validateOneOf,
  validateString,
} = require("internal/validators");

const {
  buildNgHeaderString,
  assertValidPseudoHeader,
  assertValidPseudoHeaderTrailer,
} = require("internal/quic/http2util");

const kEmptyObject: {} = { __proto__: null };

const symbols = require("internal/quic/symbols");
const kAttachFileHandle: typeof symbols.kAttachFileHandle = symbols.kAttachFileHandle;
const kAvailable: typeof symbols.kAvailable = symbols.kAvailable;
const kBlocked: typeof symbols.kBlocked = symbols.kBlocked;
const kConnect: typeof symbols.kConnect = symbols.kConnect;
const kDatagram: typeof symbols.kDatagram = symbols.kDatagram;
const kDatagramStatus: typeof symbols.kDatagramStatus = symbols.kDatagramStatus;
const kDrain: typeof symbols.kDrain = symbols.kDrain;
const kEarlyDataRejected: typeof symbols.kEarlyDataRejected = symbols.kEarlyDataRejected;
const kFinishClose: typeof symbols.kFinishClose = symbols.kFinishClose;
const kGoaway: typeof symbols.kGoaway = symbols.kGoaway;
const kHandshake: typeof symbols.kHandshake = symbols.kHandshake;
const kHandshakeCompleted: typeof symbols.kHandshakeCompleted = symbols.kHandshakeCompleted;
const kVerifyPeer: typeof symbols.kVerifyPeer = symbols.kVerifyPeer;
const kHeaders: typeof symbols.kHeaders = symbols.kHeaders;
const kOwner: typeof symbols.kOwner = symbols.kOwner;
const kRemoveSession: typeof symbols.kRemoveSession = symbols.kRemoveSession;
const kKeylog: typeof symbols.kKeylog = symbols.kKeylog;
const kListen: typeof symbols.kListen = symbols.kListen;
const kNewSession: typeof symbols.kNewSession = symbols.kNewSession;
const kQlog: typeof symbols.kQlog = symbols.kQlog;
const kRemoveStream: typeof symbols.kRemoveStream = symbols.kRemoveStream;
const kNewStream: typeof symbols.kNewStream = symbols.kNewStream;
const kNewToken: typeof symbols.kNewToken = symbols.kNewToken;
const kOrigin: typeof symbols.kOrigin = symbols.kOrigin;
const kStreamCallbacks: typeof symbols.kStreamCallbacks = symbols.kStreamCallbacks;
const kStreamIdleTimeout: typeof symbols.kStreamIdleTimeout = symbols.kStreamIdleTimeout;
const kPathValidation: typeof symbols.kPathValidation = symbols.kPathValidation;
const kPrivateConstructor: typeof symbols.kPrivateConstructor = symbols.kPrivateConstructor;
const kReset: typeof symbols.kReset = symbols.kReset;
const kSessionApplication: typeof symbols.kSessionApplication = symbols.kSessionApplication;
const kSessionTicket: typeof symbols.kSessionTicket = symbols.kSessionTicket;
const kStopSending: typeof symbols.kStopSending = symbols.kStopSending;
const kTrailers: typeof symbols.kTrailers = symbols.kTrailers;
const kVersionNegotiation: typeof symbols.kVersionNegotiation = symbols.kVersionNegotiation;
const kInspect: typeof symbols.kInspect = symbols.kInspect;

const { QuicEndpointStats, QuicStreamStats, QuicSessionStats, kCreateDisconnected } = require("internal/quic/stats");

const { QuicEndpointState, QuicSessionState, QuicStreamState } = require("internal/quic/state");

const { hasObserver, startPerf, stopPerf } = require("internal/shared");

const kPerfEntry = Symbol("kPerfEntry");

const {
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
  onSessionApplicationChannel,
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
  onEndpointConnectChannel,
} = require("internal/quic/diagnostics");

// Ported from Node lib/internal/blob.js createBlobReaderIterable().
const kMaxBatchChunks = 16;
const kMaxBatchBytes = 65536;

async function* createBlobReaderIterable(reader: QuicStreamReader) {
  let wakeup = PromiseWithResolvers();
  reader.setWakeup(wakeup.resolve);

  try {
    while (true) {
      const batch = [];
      let batchBytes = 0;
      let blocked = false;
      let eos = false;

      let pullStatus = 0;
      let pullBuffer: ArrayBuffer | null | undefined = null;
      const onPull = (status: number, buffer: ArrayBuffer | undefined) => {
        pullStatus = status;
        pullBuffer = buffer;
      };
      while (true) {
        reader.pull(onPull);

        if (pullStatus === 0) {
          eos = true;
          break;
        }
        if (pullStatus === 2) {
          blocked = true;
          break;
        }
        ArrayPrototypePush(batch, new Uint8Array(pullBuffer!));
        batchBytes += pullBuffer!.byteLength;
        if (batchBytes >= kMaxBatchBytes || batch.length >= kMaxBatchChunks) break;
      }

      if (batch.length > 0) {
        yield batch;
      }

      if (eos) return;

      if (blocked) {
        await wakeup.promise;
        wakeup = PromiseWithResolvers();
        reader.setWakeup(wakeup.resolve);
      }
    }
  } finally {
    reader.setWakeup(undefined);
  }
}

const kNilDatagramId = 0n;

const endpointRegistry: Set<QuicEndpoint> = new SafeSet();

// Each [kInspect] below inspects a fresh wrapper object, so util.inspect's own cycle check never sees the back-references.
const beingInspected = new SafeSet();
function inspectOnce(self, fields, options) {
  beingInspected.add(self);
  try {
    return inspect(fields, options);
  } finally {
    beingInspected.delete(self);
  }
}

let releaseEndpointSocket: (endpoint: QuicEndpoint) => void;
process.on("exit", () => {
  for (const endpoint of endpointRegistry) {
    releaseEndpointSocket(endpoint);
  }
});

/**
 * @typedef {import('../socketaddress.js').SocketAddress} SocketAddress
 * @typedef {import('../crypto/keys.js').KeyObject} KeyObject
 */

/**
 * @typedef {object} OpenStreamOptions
 * @property {string|ArrayBuffer|SharedArrayBuffer|ArrayBufferView|Blob|
 *   FileHandle|AsyncIterable|Iterable|Promise|null} [body] The outbound
 *   body source. See the public docs for `stream.setBody()` for details
 *   on supported types. When omitted, the stream is closed immediately.
 * @property {object} [headers] Initial request or response headers to
 *   send. Only used when the negotiated application supports headers
 *   (e.g. HTTP/3).
 * @property {'high'|'default'|'low'} [priority] The priority level of the stream.
 * @property {boolean} [incremental] Whether to interleave data with same-priority streams.
 * @property {number} [budget] The byte budget for write
 *   backpressure, in bytes. **Default:** `65536`.
 * @property {OnHeadersCallback} [onheaders] Callback for incoming initial headers
 * @property {OnTrailersCallback} [ontrailers] Callback for incoming trailing headers
 * @property {OnInfoCallback} [oninfo] Callback for informational (1xx) headers
 * @property {OnWantTrailersCallback} [onwanttrailers] Callback fired when the
 *   transport is ready to send trailers for this stream.
 */

/**
 * Provides the configuration options for a QuicEndpoint.
 * @typedef {object} EndpointOptions
 * @property {SocketAddress|string} [address] The local address to bind to
 * @property {bigint|number} [addressLRUSize] The size of the address LRU cache
 * @property {'reno'|'cubic'|'bbr'} [cc] The congestion control algorithm
 * @property {boolean} [disableStatelessReset] When true, the endpoint will not send stateless resets
 * @property {bigint|number} [idleTimeout] The default idle timeout for sessions on this endpoint
 * @property {boolean} [ipv6Only] Use IPv6 only
 * @property {boolean} [reusePort] Enable SO_REUSEPORT for multi-process load balancing
 * @property {bigint|number} [maxConnectionsPerHost] The maximum number of connections per host
 * @property {bigint|number} [maxConnectionsTotal] The maximum number of total connections
 * @property {number} [retryRate] Global rate limit for retry packets (per second)
 * @property {number} [retryBurst] Burst capacity for retry rate limiter
 * @property {number} [statelessResetRate] Global rate limit for stateless reset packets (per second)
 * @property {number} [statelessResetBurst] Burst capacity for stateless reset rate limiter
 * @property {number} [versionNegotiationRate] Global rate limit for version negotiation packets (per second)
 * @property {number} [versionNegotiationBurst] Burst capacity for version negotiation rate limiter
 * @property {number} [immediateCloseRate] Global rate limit for immediate close packets (per second)
 * @property {number} [immediateCloseBurst] Burst capacity for immediate close rate limiter
 * @property {number} [sessionCreationRate] Per-host rate limit for session creation (per second)
 * @property {number} [sessionCreationBurst] Per-host burst capacity for session creation rate limiter
 * @property {net.BlockList} [blockList] Block list for filtering incoming packets by source address
 * @property {'deny'|'allow'} [blockListPolicy='deny'] How to interpret the block list
 * @property {ArrayBufferView} [resetTokenSecret] The reset token secret
 * @property {bigint|number} [retryTokenExpiration] The retry token expiration
 * @property {number} [rxDiagnosticLoss] The receive diagnostic loss probability (range 0.0-1.0)
 * @property {bigint|number} [tokenExpiration] The token expiration
 * @property {ArrayBufferView} [tokenSecret] The token secret
 * @property {number} [txDiagnosticLoss] The transmit diagnostic loss probability (range 0.0-1.0)
 * @property {number} [udpReceiveBufferSize] The UDP receive buffer size
 * @property {number} [udpSendBufferSize] The UDP send buffer size
 * @property {number} [udpTTL] The UDP TTL
 * @property {boolean} [validateAddress] Validate the address using retry packets
 */

/**
 * @typedef {object} TransportParams
 * @property {SocketAddress} [preferredAddressIpv4] The preferred IPv4 address
 * @property {SocketAddress} [preferredAddressIpv6] The preferred IPv6 address
 * @property {bigint|number} [initialMaxStreamDataBidiLocal] The initial maximum stream data bidirectional local
 * @property {bigint|number} [initialMaxStreamDataBidiRemote] The initial maximum stream data bidirectional remote
 * @property {bigint|number} [initialMaxStreamDataUni] The initial maximum stream data unidirectional
 * @property {bigint|number} [initialMaxData] The initial maximum data
 * @property {bigint|number} [initialMaxStreamsBidi] The initial maximum streams bidirectional
 * @property {bigint|number} [initialMaxStreamsUni] The initial maximum streams unidirectional
 * @property {bigint|number} [maxIdleTimeout] The maximum idle timeout
 * @property {bigint|number} [activeConnectionIDLimit] The active connection ID limit
 * @property {bigint|number} [ackDelayExponent] The acknowledgment delay exponent
 * @property {bigint|number} [maxAckDelay] The maximum acknowledgment delay
 * @property {bigint|number} [maxDatagramFrameSize] The maximum datagram frame size
 */

/**
 * @typedef {object} ApplicationOptions
 * @property {bigint|number} [maxHeaderPairs] The maximum header pairs
 * @property {bigint|number} [maxHeaderLength] The maximum header length
 * @property {bigint|number} [maxFieldSectionSize] The maximum field section size
 * @property {bigint|number} [qpackMaxDTableCapacity] The qpack maximum dynamic table capacity
 * @property {bigint|number} [qpackEncoderMaxDTableCapacity] The qpack encoder maximum dynamic table capacity
 * @property {bigint|number} [qpackBlockedStreams] The qpack blocked streams
 * @property {boolean} [enableConnectProtocol] Enable the connect protocol
 * @property {boolean} [enableDatagrams] Enable datagrams
 */

/**
 * Per-identity TLS options. Used as the values in the `sni` map of
 * `SessionOptions` for server endpoints.
 * @typedef {object} IdentityOptions
 * @property {KeyObject|KeyObject[]} keys The TLS private keys.
 * @property {ArrayBuffer|ArrayBufferView|Array<ArrayBuffer|ArrayBufferView>} certs The TLS certificates.
 * @property {boolean} [verifyPrivateKey] Verify the private key.
 *   **Default:** `false`.
 * @property {number} [port] The port to advertise in HTTP/3 ORIGIN frames
 *   for this host name. **Default:** `443`.
 * @property {boolean} [authoritative] Whether to include this host name
 *   in HTTP/3 ORIGIN frames. **Default:** `true`. Wildcard (`'*'`)
 *   entries are always excluded regardless of this setting.
 */

/**
 * @typedef {object} SessionOptions
 * @property {EndpointOptions|QuicEndpoint} [endpoint] An endpoint to use.
 * @property {boolean} [reuseEndpoint] When `true` (default), `connect()`
 *   will attempt to reuse an existing endpoint rather than create a new
 *   one. Has no effect for server sessions.
 * @property {number} [version] The QUIC version
 * @property {number} [minVersion] The minimum acceptable QUIC version
 * @property {'use'|'ignore'|'default'} [preferredAddressPolicy] The preferred address policy
 * @property {'strict'|'auto'|'manual'} [verifyPeer='auto'] Peer certificate verification policy (client only)
 * @property {ApplicationOptions} [application] The application options
 * @property {TransportParams} [transportParams] The transport parameters
 * @property {string} [servername] The server name identifier (client only)
 * @property {string|string[]} [alpn] The ALPN protocol identifier(s).
 *   For client sessions, a single string. For server sessions, an array
 *   of protocol names in preference order.
 * @property {string} [ciphers] The TLS ciphers
 * @property {string} [groups] The TLS key-exchange groups
 * @property {boolean} [keylog] Enable TLS key logging
 * @property {boolean} [verifyClient] Verify the client certificate (server only)
 * @property {boolean} [tlsTrace] Enable TLS tracing
 * @property {boolean} [enableEarlyData] Enable 0-RTT early data.
 *   **Default:** `true`.
 * @property {boolean} [rejectUnauthorized] Verify the peer certificate
 *   against the supplied CAs. **Default:** `true`.
 * @property {boolean} [verifyPrivateKey] Verify the private key (client only)
 * @property {KeyObject|KeyObject[]} [keys] The TLS private keys (client only)
 * @property {ArrayBuffer|ArrayBufferView|Array<ArrayBuffer|ArrayBufferView>} [certs] The TLS certificates (client only)
 * @property {ArrayBuffer|ArrayBufferView|Array<ArrayBuffer|ArrayBufferView>} [ca] The certificate authority
 * @property {ArrayBuffer|ArrayBufferView|Array<ArrayBuffer|ArrayBufferView>} [crl] The certificate revocation list
 * @property {{[key: string]: IdentityOptions}} [sni] Map of host names to
 *   per-identity TLS options for Server Name Indication. Required for
 *   server sessions. The special key `'*'` specifies the optional
 *   default/fallback identity.
 * @property {boolean} [qlog] Enable qlog
 * @property {ArrayBufferView} [sessionTicket] A session ticket from a
 *   prior session, used to resume that session (client only).
 * @property {ArrayBufferView} [token] An opaque address validation token
 *   previously received from the server via `onnewtoken` (client only).
 * @property {bigint|number} [handshakeTimeout] The handshake timeout
 * @property {bigint|number} [initialRtt] The initial round-trip time estimate in milliseconds.
 *   Used for PTO computation and initial pacing before the first RTT sample. Default uses
 *   the default of 333ms. Set lower for low-latency environments.
 * @property {bigint|number} [keepAlive] The keep-alive timeout in milliseconds. When set,
 *   PING frames will be sent automatically to prevent idle timeout.
 * @property {bigint|number} [maxStreamWindow] The maximum stream window
 * @property {bigint|number} [maxWindow] The maximum connection window
 * @property {bigint|number} [maxPayloadSize] The maximum payload size
 * @property {bigint|number} [unacknowledgedPacketThreshold] The unacknowledged packet threshold
 * @property {'reno'|'cubic'|'bbr'} [cc] The congestion control algorithm
 * @property {'drop-oldest'|'drop-newest'} [datagramDropPolicy] The
 *   policy used when the pending datagram queue is full.
 *   **Default:** `'drop-oldest'`.
 * @property {number} [drainingPeriodMultiplier] Multiplier applied to the
 *   draining period (3 * PTO). Range `3..255`.
 *   **Default:** `3`.
 * @property {bigint|number} [streamIdleTimeout] Time in ms before idle peer-initiated streams are destroyed
 * @property {number} [maxDatagramSendAttempts] Maximum number of times a
 *   datagram is retried before being abandoned. Range `1..255`.
 *   **Default:** `5`.
 * @property {OnSessionErrorCallback} [onerror] Session error callback.
 * @property {OnStreamCallback} [onstream] Incoming stream callback.
 * @property {OnDatagramCallback} [ondatagram] Incoming datagram callback.
 * @property {OnDatagramStatusCallback} [ondatagramstatus] Outgoing datagram status callback.
 * @property {OnPathValidationCallback} [onpathvalidation] Path validation callback.
 * @property {OnSessionTicketCallback} [onsessionticket] New session-ticket callback.
 * @property {OnVersionNegotiationCallback} [onversionnegotiation] Version negotiation callback.
 * @property {OnHandshakeCallback} [onhandshake] Handshake-completed callback.
 * @property {OnNewTokenCallback} [onnewtoken] NEW_TOKEN frame callback (client only).
 * @property {OnOriginCallback} [onorigin] ORIGIN frame callback (client only).
 * @property {OnGoawayCallback} [ongoaway] GOAWAY frame callback.
 * @property {OnKeylogCallback} [onkeylog] TLS key-log callback.
 * @property {OnQlogCallback} [onqlog] qlog data callback.
 * @property {OnHeadersCallback} [onheaders] Default per-stream initial-headers callback.
 * @property {OnTrailersCallback} [ontrailers] Default per-stream trailing-headers callback.
 * @property {OnInfoCallback} [oninfo] Default per-stream informational-headers callback.
 * @property {OnWantTrailersCallback} [onwanttrailers] Default per-stream
 *   want-trailers callback.
 */

/**
 * @typedef {object} Datagrams
 * @property {ReadableStream} readable The readable stream
 * @property {WritableStream} writable The writable stream
 */

/**
 * @typedef {object} Path
 * @property {SocketAddress} local The local address
 * @property {SocketAddress} remote The remote address
 */

/**
 * @typedef {object} QuicSessionInfo
 * @property {SocketAddress} local The local address
 * @property {SocketAddress} remote The remote address
 * @property {string} protocol The alpn protocol identifier negotiated for this session
 * @property {string} servername The servername identifier for this session
 * @property {string} cipher The cipher suite negotiated for this session
 * @property {string} cipherVersion The version of the cipher suite negotiated for this session
 * @property {string} [validationErrorReason] The reason the session failed validation (if any)
 * @property {string} [validationErrorCode] The error code for the validation failure (if any)
 */

/**
 * @typedef {object} QuicStreamDestroyOptions
 * @property {bigint|number} [code] An explicit application
 *   error code to send on the resulting `RESET_STREAM` /
 *   `STOP_SENDING` frames. Numbers are coerced to `BigInt`. When
 *   omitted, the code is derived from `error` per the precedence
 *   above.
 * @property {string} [reason] Optional human-readable reason.
 *   Accepted for symmetry with `session.close()` /
 *   `session.destroy()`; QUIC `RESET_STREAM` and `STOP_SENDING`
 *   frames do not themselves carry a reason field over the wire.
 */

/**
 * @typedef {object} SendHeadersOptions
 * @property {boolean} [terminal] When true, indicates that no body data will be
 *   sent after these headers.
 */

/**
 * @typedef {object} StreamPriority
 * @property {'default' | 'low' | 'high'} level The priority level of the stream.
 * @property {boolean} incremental Whether to interleave data with same-priority streams.
 */

/**
 * @typedef {object} QuicSessionPath
 * @property {SocketAddress} local The local address for this path
 * @property {SocketAddress} remote The remote address for this path
 */

/**
 * @typedef {object} SNIContextOptions
 * @property {boolean} [replace] When `true`, the provided SNI context will replace
 *   the default context for the session. When `false` (default), the provided
 *   context will be merged with the default context, with precedence given to
 *   the provided context on any overlapping options.
 */

/**
 * @typedef {object} ProcessSessionOptions
 * @property {boolean} forServer true if processing options for a server session
 * @property {string} addressFamily the address family to use for validating
 */

/**
 * Called when the Endpoint receives a new server-side Session.
 * @callback OnSessionCallback
 * @this {QuicEndpoint}
 * @param {QuicSession} session
 * @returns {void}
 */

/**
 * Called when a session is destroyed with an error.
 * @callback OnSessionErrorCallback
 * @this {QuicSession}
 * @param {any} error
 * @returns {void}
 */

/**
 * @callback OnStreamCallback
 * @this {QuicSession}
 * @param {QuicStream} stream
 * @returns {void}
 */

/**
 * @callback OnDatagramCallback
 * @this {QuicSession}
 * @param {Uint8Array} datagram
 * @param {boolean} early A datagram is early if it was received before the TLS handshake completed
 * @returns {void}
 */

/**
 * Called when the status of a previously sent datagram is reported.
 * @callback OnDatagramStatusCallback
 * @this {QuicSession}
 * @param {bigint} id The datagram id
 * @param {'acknowledged'|'lost'|'abandoned'} status
 * @returns {void}
 */

/**
 * Called when QUIC path validation completes (or fails).
 * @callback OnPathValidationCallback
 * @this {QuicSession}
 * @param {'success'|'failure'|'aborted'} result
 * @param {SocketAddress} newLocalAddress
 * @param {SocketAddress} newRemoteAddress
 * @param {SocketAddress|null} oldLocalAddress
 * @param {SocketAddress|null} oldRemoteAddress
 * @param {boolean} [preferredAddress] `true` if the validation was triggered
 *   by a preferred-address migration on the client side.
 * @returns {void}
 */

/**
 * @callback OnSessionTicketCallback
 * @this {QuicSession}
 * @param {object} ticket
 * @returns {void}
 */

/**
 * Called when the server responds with a Version Negotiation packet.
 * The session is destroyed immediately after this returns.
 * @callback OnVersionNegotiationCallback
 * @this {QuicSession}
 * @param {number} version The QUIC version configured for this session
 * @param {number[]} requestedVersions The versions advertised by the server
 * @param {number[]} supportedVersions A `[minVersion, maxVersion]` pair
 * @returns {void}
 */

/**
 * Called when the TLS handshake completes successfully.
 * @callback OnHandshakeCallback
 * @this {QuicSession}
 * @param {string} sni
 * @param {string} alpn
 * @param {string} cipher
 * @param {string} cipherVersion
 * @param {string} [validationErrorReason]
 * @param {number} [validationErrorCode]
 * @param {boolean} earlyDataAttempted
 * @param {boolean} earlyDataAccepted
 * @returns {void}
 */

/**
 * Called when the server issues a NEW_TOKEN frame to the client.
 * @callback OnNewTokenCallback
 * @this {QuicSession}
 * @param {Buffer} token The opaque token data
 * @param {SocketAddress} address The remote server address
 * @returns {void}
 */

/**
 * Called when the server sends an ORIGIN frame.
 * @callback OnOriginCallback
 * @this {QuicSession}
 * @param {string[]} origins The list of origins the server claims authority for
 * @returns {void}
 */

/**
 * Called when the peer sends a GOAWAY frame (HTTP/3 only).
 * @callback OnGoawayCallback
 * @this {QuicSession}
 * @param {bigint} lastStreamId The highest stream ID the peer may have processed
 * @returns {void}
 */

/**
 * Called when TLS key-log material is available. Only fires when
 * `sessionOptions.keylog` is `true`.
 * @callback OnKeylogCallback
 * @this {QuicSession}
 * @param {string} line A single NSS Key Log Format line, including trailing newline.
 * @returns {void}
 */

/**
 * Called when qlog diagnostic data is available. Only fires when
 * `sessionOptions.qlog` is `true`.
 * @callback OnQlogCallback
 * @this {QuicSession}
 * @param {string} data A chunk of JSON-SEQ formatted qlog data
 * @param {boolean} fin `true` if this is the final qlog chunk for the session.
 * @returns {void}
 */

/**
 * @callback OnBlockedCallback
 * @this {QuicStream}
 * @returns {void}
 */

/**
 * @callback OnStreamErrorCallback
 * @this {QuicStream}
 * @param {any} error
 * @returns {void}
 */

/**
 * Called when initial request or response headers are received.
 * @callback OnHeadersCallback
 * @this {QuicStream}
 * @param {object} headers Header object with lowercase string keys and
 *   string or string-array values.
 * @returns {void}
 */

/**
 * Called when trailing headers are received from the peer.
 * @callback OnTrailersCallback
 * @this {QuicStream}
 * @param {object} trailers Trailing header object.
 * @returns {void}
 */

/**
 * Called when informational (1xx) headers are received from the server
 * (e.g. 103 Early Hints).
 * @callback OnInfoCallback
 * @this {QuicStream}
 * @param {object} headers Informational header object.
 * @returns {void}
 */

/**
 * Called when the transport is ready to send trailers for this stream.
 * The handler should call `stream.sendTrailers(...)` (or
 * `stream.sendTrailers()` with previously-set trailers) to provide them.
 * @callback OnWantTrailersCallback
 * @this {QuicStream}
 * @returns {void}
 */

setCallbacks({
  /**
   * Called when the QuicEndpoint C++ handle has closed and we need to finish
   * cleaning up the JS side.
   * @param {number} context Identifies the reason the endpoint was closed.
   * @param {number} status If context indicates an error, provides the error code.
   */
  onEndpointClose(this: EndpointHandle, context, status) {
    debug("endpoint close callback", status);
    this[kOwner]![kFinishClose](context, status);
  },
  /**
   * Called when the QuicEndpoint C++ handle receives a new server-side session
   * @param {object} session The QuicSession C++ handle
   */
  onSessionNew(this: EndpointHandle, session) {
    debug("new server session callback", this[kOwner], session);
    this[kOwner]![kNewSession](session);
  },

  /**
   * Called when the underlying session C++ handle is closed either normally
   * or with an error.
   * @param {number} errorType
   * @param {number} code
   * @param {string} [reason]
   * @param {string} [errorName] Decoded TLS alert name when `code` is a
   *   CRYPTO_ERROR; otherwise undefined.
   */
  onSessionClose(this: SessionHandle, errorType, code, reason, errorName) {
    debug("session close callback", errorType, code, reason, errorName);
    this[kOwner]![kFinishClose](errorType, code, reason, errorName);
  },

  /**
   * Called when the peer sends a GOAWAY frame (HTTP/3 only).
   * @param {bigint} lastStreamId The highest stream ID the peer may have
   *   processed. Streams above this ID were not processed and can be retried.
   */
  onSessionGoaway(this: SessionHandle, lastStreamId) {
    debug("session goaway callback", lastStreamId);
    this[kOwner]![kGoaway](lastStreamId);
  },

  /**
   * Called when a datagram is received on this session.
   * @param {Uint8Array} uint8Array
   * @param {boolean} early
   */
  onSessionDatagram(this: SessionHandle, uint8Array, early) {
    debug("session datagram callback", TypedArrayPrototypeGetByteLength(uint8Array), early);
    this[kOwner]![kDatagram](uint8Array, early);
  },

  /**
   * Called when the status of a datagram is received.
   * @param {bigint} id
   * @param {'lost' | 'acknowledged'} status
   */
  onSessionDatagramStatus(this: SessionHandle, id, status) {
    debug("session datagram status callback", id, status);
    this[kOwner]![kDatagramStatus](id, status);
  },

  /**
   * Called when the session handshake completes.
   * @param {string} servername
   * @param {string} protocol
   * @param {string} cipher
   * @param {string} cipherVersion
   * @param {string} validationErrorReason
   * @param {number} validationErrorCode
   * @param {boolean} earlyDataAttempted
   * @param {boolean} earlyDataAccepted
   */
  onSessionHandshake(
    this: SessionHandle,
    servername,
    protocol,
    cipher,
    cipherVersion,
    validationErrorReason,
    validationErrorCode,
    earlyDataAttempted,
    earlyDataAccepted,
  ) {
    debug(
      "session handshake callback",
      servername,
      protocol,
      cipher,
      cipherVersion,
      validationErrorReason,
      validationErrorCode,
      earlyDataAttempted,
      earlyDataAccepted,
    );
    this[kOwner]![kHandshake](
      servername,
      protocol,
      cipher,
      cipherVersion,
      validationErrorReason,
      validationErrorCode,
      earlyDataAttempted,
      earlyDataAccepted,
    );
  },

  /**
   * Called when the session path validation completes.
   * @param {'aborted'|'failure'|'success'} result
   * @param {SocketAddress} newLocalAddress
   * @param {SocketAddress} newRemoteAddress
   * @param {SocketAddress} oldLocalAddress
   * @param {SocketAddress} oldRemoteAddress
   * @param {boolean} preferredAddress
   */
  onSessionPathValidation(
    this: SessionHandle,
    result,
    newLocalAddress,
    newRemoteAddress,
    oldLocalAddress,
    oldRemoteAddress,
    preferredAddress,
  ) {
    debug("session path validation callback", this[kOwner]);
    this[kOwner]![kPathValidation](
      result,
      newLocalAddress,
      newRemoteAddress,
      oldLocalAddress,
      oldRemoteAddress,
      preferredAddress,
    );
  },

  onSessionApplication(this: SessionHandle, applicationoptions) {
    debug("session application callback", this[kOwner]);
    this[kOwner]![kSessionApplication](applicationoptions);
  },

  /**
   * Called when the session generates a new TLS session ticket
   * @param {object} ticket An opaque session ticket
   */
  onSessionTicket(this: SessionHandle, ticket) {
    debug("session ticket callback", this[kOwner]);
    this[kOwner]![kSessionTicket](ticket);
  },

  /**
   * Called when the client receives a NEW_TOKEN frame from the server.
   * The token can be used for future connections to the same server
   * address to skip address validation.
   * @param {Buffer} token The opaque token data
   * @param {SocketAddress} address The remote server address
   */
  onSessionNewToken(this: SessionHandle, token, address) {
    debug("session new token callback", this[kOwner]);
    this[kOwner]![kNewToken](token, address);
  },

  onSessionEarlyDataRejected(this: SessionHandle) {
    debug("session early data rejected callback", this[kOwner]);
    this[kOwner]![kEarlyDataRejected]();
  },

  /**
   * Called when the session receives an ORIGIN frame from the peer (RFC 9412).
   * @param {string[]} origins The list of origins the peer claims authority for
   */
  onSessionOrigin(this: SessionHandle, origins) {
    debug("session origin callback", this[kOwner]);
    this[kOwner]![kOrigin](origins);
  },

  /**
   * Called when the session receives a session version negotiation request
   * @param {number} version
   * @param {number[]} requestedVersions
   * @param {number[]} supportedVersions
   */
  onSessionVersionNegotiation(this: SessionHandle, version, requestedVersions, supportedVersions) {
    debug("session version negotiation callback", version, requestedVersions, supportedVersions, this[kOwner]);
    this[kOwner]![kVersionNegotiation](version, requestedVersions, supportedVersions);
  },

  onSessionKeyLog(this: SessionHandle, line) {
    debug("session key log callback", line, this[kOwner]);
    this[kOwner]![kKeylog](line);
  },

  onSessionQlog(this: SessionHandle, data, fin) {
    if (this[kOwner] === undefined) {
      this._pendingQlog ??= [];
      this._pendingQlog.push(data, fin);
      return;
    }
    debug("session qlog callback", this[kOwner]);
    this[kOwner]![kQlog](data, fin);
  },

  /**
   * Called when a new stream has been received for the session
   * @param {object} stream The QuicStream C++ handle
   * @param {number} direction The stream direction (0 == bidi, 1 == uni)
   */
  onStreamCreated(this: SessionHandle, stream: StreamHandle, direction: number) {
    const session = this[kOwner]!;
    debug("stream created callback", session, direction);
    if (session.destroyed) {
      stream.destroy();
      return;
    }
    session[kNewStream](stream, direction);
  },

  /** Called when a pending stream gets its ID. */
  onStreamAvailable() {
    debug("stream available callback", this[kOwner]);
    this[kOwner][kAvailable]();
  },

  onStreamBlocked(this: StreamHandle) {
    debug("stream blocked callback", this[kOwner]);
    this[kOwner]![kBlocked]();
  },

  onStreamDrain(this: StreamHandle) {
    debug("stream drain callback", this[kOwner]);
    this[kOwner]![kDrain]();
  },

  onStreamClose(this: StreamHandle, error) {
    if (!this[kOwner]) return;
    if (error !== undefined) {
      error = convertQuicError(error);
    } else if (this[kOwner] && !this[kOwner].destroyed) {
      error = streamResetError(this[kOwner]);
    }
    debug(`stream ${this[kOwner]!.id} closed callback with error: ${error}`);
    this[kOwner]![kFinishClose](error);
  },

  onStreamReset(this: StreamHandle, error) {
    if (error !== undefined) {
      error = convertQuicError(error);
    }
    debug("stream reset callback", this[kOwner], error);
    this[kOwner]![kReset](error);
  },

  /** @param {any} error The application error carried by the peer's STOP_SENDING. */
  onStreamStopSending(error) {
    if (error !== undefined) {
      error = convertQuicError(error);
    }
    debug("stream stop sending callback", this[kOwner], error);
    this[kOwner][kStopSending](error);
  },

  onStreamHeaders(this: StreamHandle, headers, kind) {
    debug(`stream ${this[kOwner]!.id} headers callback`, headers, kind);
    this[kOwner]![kHeaders](headers, kind);
  },

  onStreamTrailers(this: StreamHandle) {
    debug("stream want trailers callback", this[kOwner]);
    this[kOwner]![kTrailers]();
  },
});

function assertPrivateSymbol(privateSymbol) {
  if (privateSymbol !== kPrivateConstructor) {
    throw $ERR_ILLEGAL_CONSTRUCTOR();
  }
}

// QUIC error codes are 62-bit varints (RFC 9000 section 16). The
// maximum representable code is 2**62 - 1.
const kMaxQuicErrorCode = (1n << 62n) - 1n;

/**
 * An Error subclass that carries an explicit numeric QUIC error code.
 * Use this when destroying a stream or aborting an outbound writer to
 * communicate a specific application-protocol-defined error code to
 * the peer. When a `QuicError` is supplied, the QUIC stack uses
 * `errorCode` as the wire code for the resulting RESET_STREAM /
 * STOP_SENDING / CONNECTION_CLOSE frame; otherwise the negotiated
 * application's "internal error" code is used (see
 * `QuicSessionState.internalErrorCode`).
 *
 * The Node.js error code (`error.code`) defaults to
 * `'ERR_QUIC_STREAM_ABORTED'` but can be overridden via
 * `options.code`. The numeric QUIC code lives on the separate
 * `errorCode` property to avoid colliding with Node.js's convention
 * that `error.code` is a string.
 */
interface QuicErrorOptions {
  __proto__?: null;
  errorCode?: bigint | number;
  code?: string;
  type?: "transport" | "application";
}

class QuicError extends Error {
  declare reason?: string;
  declare errorName?: string;
  /** @type {bigint} */
  #errorCode;
  /** @type {'transport' | 'application'} */
  #type;

  static isQuicError(val): val is QuicError {
    return val != null && typeof val === "object" && #errorCode in val;
  }

  /**
   * @param {string} message
   * @param {object} options
   * @param {bigint|number} options.errorCode The numeric QUIC error
   *   code. Numbers are coerced to BigInt. Must be a non-negative
   *   62-bit unsigned varint
   *   (`0n <= errorCode <= 2n ** 62n - 1n`).
   * @param {string} [options.code] The Node.js-style error code
   *   string assigned to `error.code`. Defaults to
   *   `'ERR_QUIC_STREAM_ABORTED'`.
   * @param {'transport'|'application'} [options.type] Whether the
   *   code is a transport-layer code (defined by RFC 9000) or an
   *   application-layer code (defined by the negotiated ALPN, e.g.
   *   RFC 9114 for HTTP/3). Defaults to `'application'`. Stream
   *   resets always carry application codes; this option is exposed
   *   for use sites that may target either layer.
   */
  constructor(message, options: QuicErrorOptions = kEmptyObject) {
    validateString(message, "message");
    validateObject(options, "options");
    const { errorCode, code = "ERR_QUIC_STREAM_ABORTED", type = "application" } = options;
    if (errorCode === undefined) {
      throw $ERR_MISSING_ARGS("options.errorCode");
    }
    if (typeof errorCode !== "bigint" && typeof errorCode !== "number") {
      throw $ERR_INVALID_ARG_TYPE("options.errorCode", ["bigint", "number"], errorCode);
    }
    validateString(code, "options.code");
    validateOneOf(type, "options.type", ["transport", "application"]);
    const numericCode = BigInt(errorCode);
    if (numericCode < 0n || numericCode > kMaxQuicErrorCode) {
      throw $ERR_OUT_OF_RANGE("options.errorCode", `>= 0 and <= ${kMaxQuicErrorCode}`, errorCode);
    }
    super(message);
    this.code = code;
    this.#errorCode = numericCode;
    this.#type = type;
  }

  /** @type {bigint} */
  get errorCode() {
    return this.#errorCode;
  }

  /** @type {'transport' | 'application'} */
  get type() {
    return this.#type;
  }
}

// `errorName`: TLS alert (CRYPTO_ERROR; 0x100..0x1ff) or named transport code from RFC 9000.
function quicErrorMessage(prefix, errorCode, reason, errorName) {
  let msg = `${prefix} `;
  msg += errorName ? `${errorName} (${errorCode})` : `${errorCode}`;
  if (reason) msg += `: ${reason}`;
  return msg;
}

function makeQuicError(code, prefix, type, errorCode, reason, errorName?: string) {
  const err = new QuicError(quicErrorMessage(prefix, errorCode, reason, errorName), { errorCode, code, type });
  ErrorCaptureStackTrace(err, makeQuicError);
  if (reason) err.reason = reason;
  if (errorName) err.errorName = errorName;
  return err;
}

function convertQuicError(error) {
  const type = error[0];
  const code = error[1];
  const reason = error[2];
  const errorName = error[3];
  switch (type) {
    case "transport":
      return makeQuicError("ERR_QUIC_TRANSPORT_ERROR", "QUIC transport error", "transport", code, reason, errorName);
    case "application":
      return makeQuicError(
        "ERR_QUIC_APPLICATION_ERROR",
        "QUIC application error",
        "application",
        code,
        reason,
        errorName,
      );
    case "version_negotiation":
      return ERR_QUIC_VERSION_NEGOTIATION_ERROR();
    default:
      return makeQuicError("ERR_QUIC_TRANSPORT_ERROR", "QUIC transport error", "transport", code, reason, errorName);
  }
}

function errorToCloseOptions(error) {
  if (error === undefined || error === null) return undefined;
  const reason = typeof error === "object" && error !== null && error.message ? `${error.message}` : `${error}`;
  return { code: 0x1n, type: "transport", reason };
}

/**
 * Safely invoke a user-supplied callback. If the callback throws
 * synchronously, the owning object is destroyed with the error. If the
 * callback returns a promise that rejects, the rejection is caught and the
 * owning object is destroyed. Sync callbacks that do not throw incur no
 * promise allocation overhead.
 * @param {Function} fn  The callback to invoke.
 * @param {object} owner The QuicSession or QuicStream that owns the callback.
 * @param  {...any} args Arguments forwarded to the callback.
 */
function safeCallbackInvoke(
  fn: Callback | undefined,
  owner: { destroy(error?: unknown): unknown },
  ...args: unknown[]
) {
  try {
    const result = fn!(...args, owner);
    if (isPromise(result)) {
      PromisePrototypeThen(result, undefined, err => {
        owner.destroy(err);
      });
    }
  } catch (err) {
    owner.destroy(err);
  }
}

/**
 * Invoke an onerror callback. If the callback itself throws synchronously
 * or returns a promise that rejects, a SuppressedError wrapping both the
 * onerror failure and the original error is surfaced as an uncaught exception.
 * @param {Function} fn  The onerror callback.
 * @param {any} error    The original error that triggered destruction.
 */
function invokeOnerror(fn: Callback, error: unknown) {
  try {
    const result = fn(error);
    if (isPromise(result)) {
      PromisePrototypeThen(result, undefined, err => {
        process.nextTick(() => {
          // eslint-disable-next-line no-restricted-syntax
          throw new SuppressedError(err, error, err?.message);
        });
      });
    }
  } catch (err) {
    process.nextTick(() => {
      // eslint-disable-next-line no-restricted-syntax
      throw new SuppressedError(err, error, (err as { message?: string } | null | undefined)?.message);
    });
  }
}

function validateBody(body) {
  if (body === undefined) return body;
  if (isArrayBuffer(body) || isSharedArrayBuffer(body) || isArrayBufferView(body) || isBlob(body)) {
    return body;
  }

  if (typeof body === "string") {
    return Buffer.from(body, "utf8");
  }

  if (FileHandle.isFileHandle(body)) {
    if (body[kFileLocked]) {
      throw $ERR_INVALID_STATE("FileHandle is locked");
    }
    body[kFileLocked] = true;
    return body[kFileHandle];
  }

  throw $ERR_INVALID_ARG_TYPE("options.body", ["string", "ArrayBuffer", "ArrayBufferView", "Blob", "FileHandle"], body);
}

/**
 * Parses an alternating [name, value, name, value, ...] array from C++
 * into a plain header object. Multi-value headers become arrays.
 * @param {string[]} pairs
 * @returns {object}
 */
function parseHeaderPairs(pairs) {
  assert(ArrayIsArray(pairs));
  assert(pairs.length % 2 === 0);
  const block = { __proto__: null };
  for (let n = 0; n + 1 < pairs.length; n += 2) {
    const name = pairs[n];
    let value = pairs[n + 1];
    if (name === ":status") value |= 0;
    if (block[name] !== undefined) {
      if (ArrayIsArray(block[name])) {
        ArrayPrototypePush(block[name], value);
      } else {
        block[name] = [block[name], value];
      }
    } else {
      block[name] = value;
    }
  }
  return block;
}

// One native flag gates all three kinds of header block, as in Node's updateHeaderInterest().
function updateHeaderInterest(inner: QuicStreamInner) {
  inner.state.wantsHeaders =
    inner.onheaders !== undefined || inner.ontrailers !== undefined || inner.oninfo !== undefined;
  inner.state.wantsTrailers = inner.onwanttrailers !== undefined || inner.pendingTrailers !== undefined;
}

/**
 * Applies session and stream callbacks from an options object to a session.
 * @param {QuicSession} session
 * @param {object} cbs
 */
function applyCallbacks(session, cbs) {
  const {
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
    onapplication,
    onheaders,
    ontrailers,
    oninfo,
    onwanttrailers,
    streamIdleTimeout,
  } = cbs;
  if (onerror) session.onerror = onerror;
  if (onstream) session.onstream = onstream;
  if (ondatagram) session.ondatagram = ondatagram;
  if (ondatagramstatus) session.ondatagramstatus = ondatagramstatus;
  if (onpathvalidation) session.onpathvalidation = onpathvalidation;
  if (onsessionticket) session.onsessionticket = onsessionticket;
  if (onversionnegotiation) session.onversionnegotiation = onversionnegotiation;
  if (onhandshake) session.onhandshake = onhandshake;
  if (onnewtoken) session.onnewtoken = onnewtoken;
  if (onearlyrejected) session.onearlyrejected = onearlyrejected;
  if (onorigin) session.onorigin = onorigin;
  if (ongoaway) session.ongoaway = ongoaway;
  if (onkeylog) session.onkeylog = onkeylog;
  if (onqlog) session.onqlog = onqlog;
  if (onapplication) session.onapplication = onapplication;
  if (onheaders || ontrailers || oninfo || onwanttrailers) {
    session[kStreamCallbacks] = {
      __proto__: null,
      onheaders,
      ontrailers,
      oninfo,
      onwanttrailers,
    };
  }
  if (streamIdleTimeout) {
    session[kStreamIdleTimeout] = streamIdleTimeout;
  }
}

/**
 * Configures the outbound data source for a stream. Detects the source
 * type and calls the appropriate C++ method.
 * @param {object} handle The C++ stream handle
 * @param {QuicStream} stream The JS stream object
 * @param {any} body The body source
 */
const kDefaultBudget = 65536;
const kDefaultMaxPendingDatagrams = 128;

function configureOutbound(handle: StreamHandle, stream: QuicStream, body) {
  if (body === null) {
    handle.initStreamingSource();
    handle.endWrite();
    return;
  }

  if (isPromise(body)) {
    const onError = err => {
      if (!stream.destroyed) {
        stream.destroy(err);
      }
    };
    PromisePrototypeThen(
      body,
      resolved => {
        try {
          configureOutbound(handle, stream, resolved);
        } catch (err) {
          onError(err);
        }
      },
      onError,
    );
    return;
  }

  if (typeof body === "string") {
    handle.attachSource(validateBody(Buffer.from(body, "utf8")));
    return;
  }

  if (FileHandle.isFileHandle(body)) {
    if (body[kFileLocked]) {
      throw $ERR_INVALID_STATE("FileHandle is locked");
    }
    body[kFileLocked] = true;
    // Node attaches a FileHandle or a Blob natively, which drops it on a receive-only stream.
    if (isReceiveOnlyQuicStream(stream)) {
      markPromiseAsHandled(body.close());
      return;
    }
    consumeAsyncSource(handle, stream, body.createReadStream());
    return;
  }

  if (isBlob(body)) {
    if (isReceiveOnlyQuicStream(stream)) return;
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

  throw $ERR_INVALID_ARG_TYPE(
    "body",
    [
      "string",
      "ArrayBuffer",
      "SharedArrayBuffer",
      "TypedArray",
      "Blob",
      "Iterable",
      "AsyncIterable",
      "Promise",
      "null",
    ],
    body,
  );
}

function initStreamingBackpressure(stream) {
  const state = getQuicStreamState(stream);
  if (state.budget === 0) {
    state.budget = kDefaultBudget;
  }
  if (state.writeDesiredSize === 0) {
    state.writeDesiredSize = state.budget;
  }
}

function waitForDrain(stream: QuicStream) {
  const { promise, resolve } = PromiseWithResolvers();
  const prevDrain = stream[kDrain];
  stream[kDrain] = () => {
    stream[kDrain] = prevDrain;
    resolve();
  };
  return promise;
}

async function writeBatchWithDrain(handle: StreamHandle, stream: QuicStream, batch: Uint8Array[]) {
  const state = getQuicStreamState(stream);

  if (state.writeDesiredSize === 0) {
    await waitForDrain(stream);
    if (stream.destroyed) return true;
  }

  const result = handle.write(batch);
  if (result === undefined) {
    if (!stream.destroyed) {
      stream.destroy($ERR_INVALID_STATE("Stream write failed"));
    }
    return true;
  }
  return false;
}

async function consumeAsyncSource(handle: StreamHandle, stream: QuicStream, source) {
  try {
    handle.initStreamingSource();
    initStreamingBackpressure(stream);
    const normalized = streamFrom(source);
    for await (const batch of normalized) {
      if (stream.destroyed) return;
      if (await writeBatchWithDrain(handle, stream, batch)) return;
    }
    handle.endWrite();
  } catch (err) {
    if (!stream.destroyed) {
      stream.destroy(err);
    } else {
      throw err;
    }
  }
}

async function consumeSyncSource(handle: StreamHandle, stream: QuicStream, source) {
  try {
    handle.initStreamingSource();
    initStreamingBackpressure(stream);
    const normalized: Iterable<Uint8Array[]> = streamFromSync(source);
    const iter: Iterator<Uint8Array[]> = normalized[SymbolIterator]();
    while (true) {
      if (stream.destroyed) return;
      const { value: batch, done } = iter.next();
      if (done) break;
      if (await writeBatchWithDrain(handle, stream, batch)) return;
    }
    handle.endWrite();
  } catch (err) {
    if (!stream.destroyed) {
      stream.destroy(err);
    } else {
      throw err;
    }
  }
}

function isAsyncIterable(obj) {
  return obj != null && typeof obj[SymbolAsyncIterator] === "function";
}

function isSyncIterable(obj) {
  return obj != null && typeof obj[SymbolIterator] === "function";
}

let getQuicStreamState: (stream: QuicStream) => QuicStreamInner["state"];
let getQuicSessionState: (session: QuicSession | undefined) => QuicSessionInner["state"];
let isQuicSessionDestroying: (session: QuicSession | undefined) => QuicSessionInner["destroying"];
let isQuicSessionClosedByNative;
let getQuicEndpointState: (endpoint: QuicEndpoint) => QuicEndpointInner["state"];
let assertIsQuicEndpoint: (val: unknown) => asserts val is QuicEndpoint;
let assertIsQuicStream: (val: unknown) => asserts val is QuicStream;
let assertIsQuicSession: (val: unknown) => asserts val is QuicSession;
let assertHeadersSupported: (session: QuicSession | undefined) => void;
let assertEndpointNotClosedOrClosing: (endpoint: QuicEndpoint) => void;
let assertEndpointIsNotBusy: (endpoint: QuicEndpoint) => void;
let isQuicStream: (val: unknown) => val is QuicStream;
let isReceiveOnlyQuicStream;
let isQuicSession: (val: unknown) => val is QuicSession;
let isQuicEndpoint: (val: unknown) => val is QuicEndpoint;

// A reset is an abnormal end of the stream even if the stream or its session then closes cleanly.
function streamResetError(stream) {
  const resetCode = getQuicStreamState(stream).closeCode;
  if (resetCode > 0n) {
    return makeQuicError(
      "ERR_QUIC_APPLICATION_ERROR",
      "QUIC application error",
      "application",
      resetCode,
      `stream reset with code ${resetCode}`,
    );
  }
}

function maybeGetCloseError(context, status, pendingError) {
  switch (context) {
    case kCloseContextClose: {
      return pendingError;
    }
    case kCloseContextBindFailure: {
      return ERR_QUIC_ENDPOINT_CLOSED("Bind failure", status);
    }
    case kCloseContextListenFailure: {
      return ERR_QUIC_ENDPOINT_CLOSED("Listen failure", status);
    }
    case kCloseContextReceiveFailure: {
      return ERR_QUIC_ENDPOINT_CLOSED("Receive failure", status);
    }
    case kCloseContextSendFailure: {
      return ERR_QUIC_ENDPOINT_CLOSED("Send failure", status);
    }
    case kCloseContextStartFailure: {
      return ERR_QUIC_ENDPOINT_CLOSED("Start failure", status);
    }
  }
}

type QuicEndpointState = InstanceType<typeof QuicEndpointState>;
type QuicSessionState = InstanceType<typeof QuicSessionState>;
type QuicStreamState = InstanceType<typeof QuicStreamState>;
type QuicEndpointStats = InstanceType<typeof QuicEndpointStats>;
type QuicSessionStats = InstanceType<typeof QuicSessionStats>;
type QuicStreamStats = InstanceType<typeof QuicStreamStats>;

/** The native handles. Each class stores itself on its handle, where the callbacks of the binding find it. */
type EndpointHandle = $Bindgen.QuicEndpoint & { [kOwner]?: QuicEndpoint };
type SessionHandle = $Bindgen.QuicSession & { [kOwner]?: QuicSession; _pendingQlog?: unknown[] };
type StreamHandle = $Bindgen.QuicStream & { [kOwner]?: QuicStream };
/** A listener that a user set: `onerror`, `onstream` .. */
type Callback = (...args: unknown[]) => unknown;

interface PendingPromise {
  promise: Promise<unknown>;
  resolve: ((value?: unknown) => void) | undefined;
  reject: ((reason?: unknown) => void) | undefined;
}

interface QuicStreamReader {
  setWakeup(wakeup: ((value?: unknown) => void) | undefined): void;
  pull(callback: (status: number, buffer: ArrayBuffer | undefined) => void): void;
}

interface QuicStreamWriterOptions {
  signal?: AbortSignal;
}

interface QuicStreamWriter {
  __proto__?: null;
  readonly canWrite: boolean | null;
  writeSync(chunk: string | Uint8Array): boolean;
  write(chunk: string | Uint8Array, options?: QuicStreamWriterOptions): Promise<void>;
  writevSync(chunks: Array<string | Uint8Array>): boolean;
  writev(chunks: Array<string | Uint8Array>, options?: QuicStreamWriterOptions): Promise<void>;
  endSync(): number;
  end(options?: QuicStreamWriterOptions): Promise<number>;
  fail(reason?: unknown): void;
  [drainableProtocol](): Promise<unknown> | null;
  [SymbolAsyncDispose](): Promise<unknown>;
  [SymbolDispose](): void;
}

interface QuicStreamDestroyOptions {
  code?: bigint | number;
  reason?: string;
}

interface SendHeadersOptions {
  terminal?: boolean;
}

interface StreamPriority {
  level?: "default" | "low" | "high";
  incremental?: boolean;
}

interface QuicStreamInner {
  __proto__?: null;
  session: QuicSession | undefined;
  direction: number | undefined;
  isLocal: boolean;
  state: QuicStreamState;
  stats: QuicStreamStats | undefined;
  pendingClose: PendingPromise | undefined;
  pendingOpen: PendingPromise | undefined;
  reader: QuicStreamReader | undefined;
  destroying: boolean;
  iteratorLocked: boolean;
  outboundSet: boolean;
  localResetError: QuicError | undefined;
  stopSendingCode: bigint | undefined;
  truncatedReads: string | undefined;
  writer: QuicStreamWriter | undefined;
  fileHandle: $Node.FileHandle | undefined;
  headers: object | undefined;
  pendingTrailers: object | undefined;
  onerror: Callback | undefined;
  onblocked: Callback | undefined;
  onreset: Callback | undefined;
  onstopsending: Callback | undefined;
  onheaders: Callback | undefined;
  ontrailers: Callback | undefined;
  oninfo: Callback | undefined;
  onwanttrailers: Callback | undefined;
  earlySnapshot?: boolean;
}

class QuicStream {
  #handle: StreamHandle | undefined;
  #inner: QuicStreamInner = {
    __proto__: null,
    session: undefined,
    direction: undefined,
    isLocal: false,
    state: undefined as unknown as QuicStreamState,
    stats: undefined,
    pendingClose: undefined,
    pendingOpen: undefined,
    stopSendingCode: undefined,
    truncatedReads: undefined,
    reader: undefined,
    destroying: false,
    iteratorLocked: false,
    outboundSet: false,
    localResetError: undefined,
    writer: undefined,
    fileHandle: undefined,
    headers: undefined,
    pendingTrailers: undefined,
    onerror: undefined,
    onblocked: undefined,
    onreset: undefined,
    onstopsending: undefined,
    onheaders: undefined,
    ontrailers: undefined,
    oninfo: undefined,
    onwanttrailers: undefined,
  };

  static {
    isQuicStream = function (val): val is QuicStream {
      return val != null && typeof val === "object" && #handle in val;
    };

    isReceiveOnlyQuicStream = function (stream) {
      const inner = stream.#inner;
      return inner.direction === kStreamDirectionUnidirectional && !inner.isLocal;
    };

    assertIsQuicStream = function (val): asserts val is QuicStream {
      if (!isQuicStream(val)) {
        throw $ERR_INVALID_THIS("QuicStream");
      }
    };

    assertHeadersSupported = function (session) {
      if (getQuicSessionState(session).headersSupported === 2) {
        throw $ERR_INVALID_STATE("The negotiated QUIC application protocol does not support headers");
      }
    };

    getQuicStreamState = function (stream) {
      assertIsQuicStream(stream);
      return stream.#inner.state;
    };
  }

  /**
   * @param {symbol} privateSymbol
   * @param {object} handle
   * @param {QuicSession} session
   * @param {number} direction
   * @param {boolean} [isLocal]
   * @param {"error"|"ignore"} [truncatedReads]
   */
  constructor(privateSymbol, handle, session, direction, isLocal, truncatedReads) {
    assertPrivateSymbol(privateSymbol);

    this.#handle = handle;
    handle[kOwner] = this;
    const inner = this.#inner;
    inner.session = session;
    inner.direction = direction;
    inner.isLocal = isLocal;
    inner.truncatedReads = truncatedReads;
    inner.state = new QuicStreamState(kPrivateConstructor, handle.state, handle.stateByteOffset);
    if (inner.state.pending) {
      inner.pendingOpen = PromiseWithResolvers();
    }

    if (hasObserver("quic")) {
      startPerf(this, kPerfEntry, { type: "quic", name: "QuicStream" });
    }

    debug("stream created");
  }

  get [kValidatedSource]() {
    return true;
  }

  /**
   * Returns an AsyncIterator that yields Uint8Array[] batches of
   * incoming data. Only one iterator can be obtained per stream.
   * Non-readable streams return an immediately-finished iterator.
   * @yields {Uint8Array[]}
   */
  async *[SymbolAsyncIterator]() {
    assertIsQuicStream(this);
    const inner = this.#inner;
    if (inner.iteratorLocked) {
      throw $ERR_INVALID_STATE("Stream is already being read");
    }
    inner.iteratorLocked = true;

    if (inner.direction === kStreamDirectionUnidirectional && inner.isLocal) return;

    const reader = (inner.reader ??= this.#handle?.getReader());
    if (reader) {
      yield* createBlobReaderIterable(reader);
    }

    if (inner.state.readEnded && !inner.state.finReceived) {
      const { stopSendingCode } = inner;
      if (stopSendingCode! > 0n) {
        throw new QuicError("Stream aborted before FIN was received", {
          __proto__: null,
          errorCode: stopSendingCode,
        });
      }

      const peerResetCode = inner.state.resetCode;
      if (peerResetCode > 0n) {
        throw new QuicError(`The QUIC stream was reset by the peer with error code ${peerResetCode}`, {
          __proto__: null,
          code: "ERR_QUIC_STREAM_RESET",
          errorCode: peerResetCode,
        });
      }

      if (this.destroyed || this.stats.destroyedAt !== 0n) {
        await this.closed;
      }

      if (inner.truncatedReads === "error") {
        throw new QuicError("Stream aborted before FIN was received", {
          __proto__: null,
          errorCode: peerResetCode ?? 0n,
        });
      }
    }
  }

  /**
   * True if the stream is still pending (i.e. it has not yet been opened
   * and assigned an ID).
   * @type {boolean}
   */
  get pending() {
    assertIsQuicStream(this);
    return this.#inner.state.pending;
  }

  /** @type {Promise<void>} Fulfilled once the stream has an ID. */
  get opened() {
    assertIsQuicStream(this);
    const inner = this.#inner;
    // Only a stream that was pending at creation gets a deferred.
    const pendingOpen = (inner.pendingOpen ??= { promise: PromiseResolve(), resolve: undefined, reject: undefined });
    return pendingOpen.promise;
  }

  /**
   * True if any data on this stream was received as 0-RTT (early data)
   * before the TLS handshake completed. Early data is less secure and
   * could be replayed by an attacker.
   * @type {boolean}
   */
  get early() {
    assertIsQuicStream(this);
    return this.#inner.state.early ?? this.#inner.earlySnapshot;
  }

  /**
   * The byte budget for write backpressure. Once this many outbound bytes are
   * queued, writeSync returns false and canWrite is false. Default is 65536.
   * @type {number}
   */
  get budget() {
    assertIsQuicStream(this);
    return this.#inner.state.budget;
  }

  set budget(val) {
    assertIsQuicStream(this);
    validateInteger(val, "budget", 0, 0xffffffff);
    const inner = this.#inner;
    inner.state.budget = val;
    if (inner.state.writeDesiredSize === 0 && val > 0) {
      inner.state.writeDesiredSize = val;
    }
  }

  /** @type {Function|undefined} */
  get onerror() {
    assertIsQuicStream(this);
    return this.#inner.onerror;
  }

  set onerror(fn) {
    assertIsQuicStream(this);
    const inner = this.#inner;
    if (fn === undefined) {
      inner.onerror = undefined;
    } else {
      validateFunction(fn, "onerror");
      inner.onerror = FunctionPrototypeBind(fn, this);
      inner.pendingClose ??= PromiseWithResolvers();
      markPromiseAsHandled(inner.pendingClose.promise);
    }
  }

  /** @type {OnBlockedCallback} */
  get onblocked() {
    assertIsQuicStream(this);
    return this.#inner.onblocked;
  }

  set onblocked(fn) {
    assertIsQuicStream(this);
    const inner = this.#inner;
    if (fn === undefined) {
      inner.onblocked = undefined;
      inner.state.wantsBlock = false;
    } else {
      validateFunction(fn, "onblocked");
      inner.onblocked = FunctionPrototypeBind(fn, this);
      inner.state.wantsBlock = true;
    }
  }

  /** @type {OnStreamErrorCallback} */
  get onreset() {
    assertIsQuicStream(this);
    return this.#inner.onreset;
  }

  set onreset(fn) {
    assertIsQuicStream(this);
    const inner = this.#inner;
    if (fn === undefined) {
      inner.onreset = undefined;
      inner.state.wantsReset = false;
    } else {
      validateFunction(fn, "onreset");
      inner.onreset = FunctionPrototypeBind(fn, this);
      inner.state.wantsReset = true;
    }
  }

  /** @type {OnStreamErrorCallback} */
  get onstopsending() {
    assertIsQuicStream(this);
    return this.#inner.onstopsending;
  }

  set onstopsending(fn) {
    assertIsQuicStream(this);
    const inner = this.#inner;
    if (fn === undefined) {
      inner.onstopsending = undefined;
      inner.state.wantsStopSending = false;
    } else {
      validateFunction(fn, "onstopsending");
      inner.onstopsending = FunctionPrototypeBind(fn, this);
      inner.state.wantsStopSending = true;
    }
  }

  /** @type {OnHeadersCallback} */
  get onheaders() {
    assertIsQuicStream(this);
    return this.#inner.onheaders;
  }

  set onheaders(fn) {
    assertIsQuicStream(this);
    const inner = this.#inner;
    if (fn === undefined) {
      inner.onheaders = undefined;
    } else {
      validateFunction(fn, "onheaders");
      assertHeadersSupported(inner.session);
      inner.onheaders = FunctionPrototypeBind(fn, this);
    }
    updateHeaderInterest(inner);
  }

  /** @type {Function|undefined} */
  get oninfo() {
    assertIsQuicStream(this);
    return this.#inner.oninfo;
  }

  set oninfo(fn) {
    assertIsQuicStream(this);
    const inner = this.#inner;
    if (fn === undefined) {
      inner.oninfo = undefined;
    } else {
      validateFunction(fn, "oninfo");
      assertHeadersSupported(inner.session);
      inner.oninfo = FunctionPrototypeBind(fn, this);
    }
    updateHeaderInterest(inner);
  }

  /** @type {Function|undefined} */
  get ontrailers() {
    assertIsQuicStream(this);
    return this.#inner.ontrailers;
  }

  set ontrailers(fn) {
    assertIsQuicStream(this);
    const inner = this.#inner;
    if (fn === undefined) {
      inner.ontrailers = undefined;
    } else {
      validateFunction(fn, "ontrailers");
      assertHeadersSupported(inner.session);
      inner.ontrailers = FunctionPrototypeBind(fn, this);
    }
    updateHeaderInterest(inner);
  }

  /** @type {Function|undefined} */
  get onwanttrailers() {
    assertIsQuicStream(this);
    return this.#inner.onwanttrailers;
  }

  set onwanttrailers(fn) {
    assertIsQuicStream(this);
    const inner = this.#inner;
    if (fn === undefined) {
      inner.onwanttrailers = undefined;
    } else {
      validateFunction(fn, "onwanttrailers");
      assertHeadersSupported(inner.session);
      inner.onwanttrailers = FunctionPrototypeBind(fn, this);
    }
    updateHeaderInterest(inner);
  }

  /**
   * The buffered initial headers received on this stream, or undefined
   * if the application does not support headers or no headers have
   * been received yet.
   * @type {object|undefined}
   */
  get headers() {
    assertIsQuicStream(this);
    return this.#inner.headers;
  }

  /**
   * Set trailing headers to be sent when the HTTP/3 layer asks for them.
   * @type {object|undefined}
   */
  get pendingTrailers() {
    assertIsQuicStream(this);
    return this.#inner.pendingTrailers;
  }

  set pendingTrailers(headers) {
    const inner = this.#inner;
    assertIsQuicStream(this);
    assertHeadersSupported(inner.session);
    if (headers === undefined) {
      inner.pendingTrailers = undefined;
      updateHeaderInterest(inner);
      return;
    }
    validateObject(headers, "headers");
    inner.pendingTrailers = headers;
    updateHeaderInterest(inner);
  }

  /**
   * The statistics collected for this stream.
   * @type {QuicStreamStats}
   */
  get stats() {
    assertIsQuicStream(this);
    const inner = this.#inner;
    const handle = this.#handle;
    return (inner.stats ??=
      handle == null
        ? (QuicStreamStats[kCreateDisconnected] as () => QuicStreamStats)()
        : new QuicStreamStats(kPrivateConstructor, handle.stats, handle.statsByteOffset));
  }

  /**
   * The session this stream belongs to. If the stream is destroyed,
   * `null` will be returned.
   * @type {QuicSession | null}
   */
  get session() {
    assertIsQuicStream(this);
    return this.#inner.session;
  }

  /**
   * Returns the id for this stream. If the stream is still pending,
   * `null` will be returned.
   * @type {bigint | null}
   */
  get id() {
    assertIsQuicStream(this);
    if (this.pending) return null;
    return this.#inner.state.id;
  }

  /**
   * Returns the directionality of this stream.
   * @type {'bidi'|'uni'}
   */
  get direction() {
    assertIsQuicStream(this);
    return this.#inner.direction === kStreamDirectionBidirectional ? "bidi" : "uni";
  }

  /**
   * True if the stream has been destroyed.
   * @type {boolean}
   */
  get destroyed() {
    assertIsQuicStream(this);
    return this.#handle === undefined;
  }

  /**
   * A promise that will be resolved when the stream is closed.
   * @type {Promise<void>}
   */
  get closed() {
    assertIsQuicStream(this);
    this.#inner.pendingClose ??= PromiseWithResolvers();
    return this.#inner.pendingClose.promise;
  }

  /**
   * Immediately destroys the stream. Any queued data is discarded. If
   * an error is given, the closed promise will be rejected with that
   * error. If no error is given, the closed promise will be resolved.
   * When destroying with an error, RESET_STREAM and/or STOP_SENDING
   * are emitted to the peer for any still-open writable / readable
   * side of the stream. The wire code is resolved as:
   * `options.code` -> `error.errorCode` (when `error` is a
   * `QuicError`) -> the negotiated application's "internal error"
   * code from `QuicSessionState.internalErrorCode`.
   * @param {any} error
   * @param {QuicStreamDestroyOptions} [options]
   */
  destroy(error?, options: QuicStreamDestroyOptions = kEmptyObject) {
    assertIsQuicStream(this);
    const inner = this.#inner;
    if (inner.destroying || this.destroyed) return;
    validateObject(options, "options");
    const { code: optionCode, reason } = options;
    if (optionCode !== undefined && typeof optionCode !== "bigint" && typeof optionCode !== "number") {
      throw $ERR_INVALID_ARG_TYPE("options.code", ["bigint", "number"], optionCode);
    }
    if (reason !== undefined) {
      validateString(reason, "options.reason");
    }
    inner.destroying = true;
    let abortCode;
    if (optionCode !== undefined) {
      abortCode = BigInt(optionCode);
    } else if (error !== undefined) {
      // RESET_STREAM / STOP_SENDING carry APPLICATION error codes
      // (RFC 9000 §19.4/§19.5); a transport-typed QuicError cannot go on
      // the wire as-is and maps to the application's internal error code
      // (Node's ShutdownStream does the same).
      abortCode =
        QuicError.isQuicError(error) && error.type !== "transport"
          ? error.errorCode
          : getQuicSessionState(inner.session).internalErrorCode;
    } else {
      // No error: Node still shuts the stream down on the wire with
      // RESET_STREAM(0)/STOP_SENDING(0) (ngtcp2_conn_shutdown_stream with
      // app code 0) — a clean FIN would make the peer surface a normal
      // empty stream instead of never seeing it.
      abortCode = 0n;
    }
    // When the whole session is being torn down, the cascaded per-stream
    // destroys must not emit wire frames: the session goes away immediately
    // (Node destroys the native session before its deferred send runs), and
    // the surviving peer is expected to clean up via its own close/idle
    // timeout rather than via per-stream RESET/STOP_SENDING.
    const cascadingFromSessionDestroy = inner.session !== undefined && isQuicSessionDestroying(inner.session);
    // Node parity for streams created and abandoned in one turn.
    if (abortCode !== undefined && !cascadingFromSessionDestroy) {
      const wantStop = !inner.state.readEnded;
      const wantReset = inner.writer === undefined && !inner.state.writeEnded;
      if (wantStop || wantReset) {
        this.#handle!.abortForDestroy(wantStop ? abortCode : undefined, wantReset ? abortCode : undefined);
      }
    }
    // Node doesn't call `onerror` for a stream that its connection closed. `session.closed` rejects with the same error.
    const closedByConnection = cascadingFromSessionDestroy && isQuicSessionClosedByNative(inner.session);
    if (closedByConnection) error ??= inner.localResetError ?? streamResetError(this);
    const { onerror } = inner;
    if (error !== undefined && closedByConnection) {
      markPromiseAsHandled(this.closed);
    } else if (error !== undefined && typeof onerror === "function") {
      invokeOnerror(onerror, error);
    }
    const handle = this.#handle;
    if (closedByConnection) inner.reader ??= handle!.getReader();
    this[kFinishClose](error);
    handle!.destroy(cascadingFromSessionDestroy);
  }

  /**
   * Sets the outbound data source for the stream. This can only be called
   * once and must be called before any data will be sent. The body can be
   * an ArrayBuffer, a TypedArray or DataView, or a Blob. If the stream
   * is destroyed or already has an outbound data source, an error will
   * be thrown.
   * @param {ArrayBuffer|SharedArrayBuffer|ArrayBufferView|Blob} outbound
   */
  setOutbound(outbound) {
    assertIsQuicStream(this);
    if (this.destroyed) {
      throw $ERR_INVALID_STATE("Stream is destroyed");
    }
    if (this.#inner.state.hasOutbound) {
      throw $ERR_INVALID_STATE("Stream already has an outbound data source");
    }
    this.#handle!.attachSource(validateBody(outbound));
  }

  /**
   * @param {object} headers
   * @param {SendHeadersOptions} [options]
   * @returns {boolean}
   */
  sendHeaders(headers, options: SendHeadersOptions = kEmptyObject) {
    assertIsQuicStream(this);
    if (this.destroyed) return false;
    if (getQuicSessionState(this.#inner.session).headersSupported === 2) {
      throw $ERR_INVALID_STATE("The negotiated QUIC application protocol does not support headers");
    }
    validateObject(headers, "headers");
    const { terminal = false } = options;
    const headerString = buildNgHeaderString(headers, assertValidPseudoHeader, true);
    const flags = terminal ? kHeadersFlagsTerminal : kHeadersFlagsNone;
    return this.#handle!.sendHeaders(kHeadersKindInitial, headerString, flags);
  }

  /**
   * Send informational (1xx) headers on this stream. Server only.
   * Throws if the application does not support headers.
   * @param {object} headers
   * @returns {boolean}
   */
  sendInformationalHeaders(headers) {
    assertIsQuicStream(this);
    if (this.destroyed) return false;
    if (getQuicSessionState(this.#inner.session).headersSupported === 2) {
      throw $ERR_INVALID_STATE("The negotiated QUIC application protocol does not support headers");
    }
    validateObject(headers, "headers");
    const headerString = buildNgHeaderString(headers, assertValidPseudoHeader, true);
    return this.#handle!.sendHeaders(kHeadersKindHints, headerString, kHeadersFlagsNone);
  }

  /**
   * Send trailing headers on this stream. Must be called synchronously
   * during the onwanttrailers callback, or set via pendingTrailers before
   * the body completes. Throws if the application does not support headers.
   * @param {object} headers
   * @returns {boolean}
   */
  sendTrailers(headers) {
    assertIsQuicStream(this);
    if (this.destroyed) return false;
    if (getQuicSessionState(this.#inner.session).headersSupported === 2) {
      throw $ERR_INVALID_STATE("The negotiated QUIC application protocol does not support headers");
    }
    validateObject(headers, "headers");
    const headerString = buildNgHeaderString(headers, assertValidPseudoHeaderTrailer);
    return this.#handle!.sendHeaders(kHeadersKindTrailing, headerString, kHeadersFlagsNone);
  }

  /**
   * Returns a Writer for pushing data to this stream incrementally.
   * Only available when no body source was provided at creation time
   * or via setBody(). Non-writable streams return an already-closed Writer.
   * @type {object}
   */
  get writer() {
    assertIsQuicStream(this);
    const inner = this.#inner;
    const existingWriter = inner.writer;
    if (existingWriter !== undefined) return existingWriter;
    if (inner.outboundSet) {
      throw $ERR_INVALID_STATE("Stream outbound already configured with a body source");
    }

    const handle = this.#handle;
    const stream = this;
    let closed = false;
    let ending = false;
    let errored = false;
    let error: unknown = null;
    let totalBytesWritten = 0;
    let drainWakeup: PromiseWithResolvers<unknown> | null = null;
    let pendingWrite: { done: PromiseWithResolvers<unknown> } | null = null;
    let pendingEnd: Promise<number> | null = null;

    function raceWithSignal(promise, signal) {
      if (signal === undefined) return promise;
      signal.throwIfAborted();

      const deferred = PromiseWithResolvers();
      const onAbort = () => deferred.reject(signal.reason);
      signal.addEventListener("abort", onAbort, {
        __proto__: null,
        once: true,
      });
      PromisePrototypeThen(
        promise,
        value => {
          signal.removeEventListener("abort", onAbort);
          deferred.resolve(value);
        },
        reason => {
          signal.removeEventListener("abort", onAbort);
          deferred.reject(reason);
        },
      );
      return deferred.promise;
    }

    function waitForDrain(signal) {
      drainWakeup ??= PromiseWithResolvers();
      return raceWithSignal(drainWakeup.promise, signal);
    }

    stream[kDrain] = () => {
      if (drainWakeup) {
        drainWakeup.resolve(true);
        drainWakeup = null;
      }
    };

    const onStopSending = stream[kStopSending];
    stream[kStopSending] = reason => {
      if (!closed && !errored) {
        errored = true;
        error = reason;
        // `fail()` is a no-op for an errored writer, so mark `closed` here.
        markPromiseAsHandled(stream.closed);
        if (drainWakeup != null) {
          markPromiseAsHandled(drainWakeup.promise);
          drainWakeup.reject(error);
          drainWakeup = null;
        }
      }
      onStopSending.$call(stream, reason);
    };

    function writeConvertedSync(chunk, token?) {
      const isPending = pendingWrite === token && token !== undefined;
      if (
        closed ||
        errored ||
        stream.#inner.state.writeEnded ||
        (ending && !isPending) ||
        (pendingWrite !== null && !isPending)
      ) {
        return false;
      }
      const len = TypedArrayPrototypeGetByteLength(chunk);
      if (len === 0) return true;
      if (stream.#inner.state.writeDesiredSize === 0) return false;
      const result = handle!.write([chunk]);
      if (result === undefined) return false;
      totalBytesWritten += len;
      return true;
    }

    function writeSync(chunk) {
      return writeConvertedSync(toWriterUint8Array(chunk));
    }

    function write(chunk, options: QuicStreamWriterOptions = kEmptyObject) {
      chunk = toWriterUint8Array(chunk);
      const signal = getWriterSignal(options);
      return writeAsync(chunk, signal);
    }

    async function writeAsync(chunk, signal) {
      if (errored) throw error;
      if (closed || ending || stream.#inner.state.writeEnded) {
        throw $ERR_INVALID_STATE_TypeError("Writer is closed");
      }
      signal?.throwIfAborted();

      if (writeConvertedSync(chunk)) return;
      await writeWhenDrained(chunk, writeConvertedSync, signal);
    }

    async function writeWhenDrained(chunks, writeConverted, signal) {
      if (pendingWrite !== null) {
        throw $ERR_INVALID_STATE_RangeError(
          "Backpressure violation: too many pending writes. " + "Await each write() call to respect backpressure.",
        );
      }
      if (stream.#inner.state.writeDesiredSize !== 0) {
        throw $ERR_INVALID_STATE("Stream write buffer is full");
      }

      const done = PromiseWithResolvers();
      const token = { __proto__: null, done };
      pendingWrite = token;
      try {
        while (true) {
          await waitForDrain(signal);
          if (errored) throw error;
          if (closed || stream.#inner.state.writeEnded) {
            throw $ERR_INVALID_STATE_TypeError("Writer is closed");
          }
          signal?.throwIfAborted();
          if (writeConverted(chunks, token)) return;
          if (stream.#inner.state.writeDesiredSize !== 0) {
            throw $ERR_INVALID_STATE("Stream write buffer is full");
          }
        }
      } finally {
        if (pendingWrite === token) pendingWrite = null;
        done.resolve();
      }
    }

    function writevConvertedSync(chunks, token?) {
      const isPending = pendingWrite === token && token !== undefined;
      if (
        closed ||
        errored ||
        stream.#inner.state.writeEnded ||
        (ending && !isPending) ||
        (pendingWrite !== null && !isPending)
      ) {
        return false;
      }
      let len = 0;
      for (const c of chunks) len += TypedArrayPrototypeGetByteLength(c);
      if (len === 0) return true;
      if (stream.#inner.state.writeDesiredSize === 0) return false;
      const result = handle!.write(chunks);
      if (result === undefined) return false;
      totalBytesWritten += len;
      return true;
    }

    function writevSync(chunks) {
      return writevConvertedSync(convertChunks(chunks));
    }

    function writev(chunks, options: QuicStreamWriterOptions = kEmptyObject) {
      chunks = convertChunks(chunks);
      const signal = getWriterSignal(options);
      return writevAsync(chunks, signal);
    }

    async function writevAsync(chunks, signal) {
      if (errored) throw error;
      if (closed || ending || stream.#inner.state.writeEnded) {
        throw $ERR_INVALID_STATE_TypeError("Writer is closed");
      }
      signal?.throwIfAborted();

      if (writevConvertedSync(chunks)) return;
      await writeWhenDrained(chunks, writevConvertedSync, signal);
    }

    function endSync() {
      if (errored) return -1;

      if (closed) return totalBytesWritten;

      if (ending || pendingWrite !== null || drainWakeup !== null) return -1;

      handle!.endWrite();
      closed = true;
      return totalBytesWritten;
    }

    function end(options: QuicStreamWriterOptions = kEmptyObject) {
      const signal = getWriterSignal(options);
      return endAsync(signal);
    }

    async function endAsync(signal) {
      if (errored) throw error;
      if (closed) return totalBytesWritten;
      signal?.throwIfAborted();

      const n = endSync();

      if (n >= 0) return n;
      if (errored) throw error;

      if (pendingEnd === null) {
        ending = true;
        pendingEnd = finishEnd();
      }
      return raceWithSignal(pendingEnd, signal);
    }

    async function finishEnd() {
      if (pendingWrite !== null) {
        await pendingWrite.done.promise;
      }
      if (errored) throw error;

      if (drainWakeup !== null) {
        await drainWakeup.promise;
      }
      if (errored) throw error;

      if (!stream.#inner.state.writeEnded) handle!.endWrite();
      closed = true;
      ending = false;
      return totalBytesWritten;
    }

    function fail(reason?: unknown) {
      if (closed || errored) return;
      errored = true;
      error = reason;
      const code =
        reason === undefined
          ? 0n
          : QuicError.isQuicError(error)
            ? error.errorCode
            : getQuicSessionState(stream.#inner.session).internalErrorCode;
      handle!.resetStream(code);
      markPromiseAsHandled(stream.closed);
      if (drainWakeup != null) {
        markPromiseAsHandled(drainWakeup.promise);
        drainWakeup.reject(error);
        drainWakeup = null;
      }
    }

    const writer: QuicStreamWriter = {
      __proto__: null,
      get canWrite() {
        if (closed || ending || errored || stream.#inner.state.writeEnded) {
          return null;
        }
        return stream.#inner.state.writeDesiredSize > 0;
      },
      writeSync,
      write,
      writevSync,
      writev,
      endSync,
      end,
      fail,
      [drainableProtocol]() {
        if (closed || ending || errored) return null;
        if (drainWakeup != null) return drainWakeup.promise;
        if (stream.#inner.state.writeDesiredSize > 0) return null;
        drainWakeup = PromiseWithResolvers();
        return drainWakeup.promise;
      },
      [SymbolAsyncDispose]() {
        if (ending) return pendingEnd!;
        if (!closed && !errored) fail();
        return PromiseResolve() as Promise<void>;
      },
      [SymbolDispose]() {
        if (!closed && !errored) fail();
      },
    };

    if (!handle || this.destroyed || inner.state.writeEnded || isReceiveOnlyQuicStream(this)) {
      closed = true;
      return (inner.writer = writer);
    }

    handle.initStreamingSource();
    initStreamingBackpressure(this);

    return (inner.writer = writer);
  }

  /**
   * Sets the outbound body source for this stream. Accepts all body
   * source types (string, TypedArray, Blob, AsyncIterable, Promise, null).
   * Can only be called once. Mutually exclusive with stream.writer.
   * @param {any} body
   */
  setBody(body) {
    assertIsQuicStream(this);
    if (this.destroyed) {
      throw $ERR_INVALID_STATE("Stream is destroyed");
    }
    const inner = this.#inner;
    if (inner.outboundSet) {
      throw $ERR_INVALID_STATE("Stream outbound already configured");
    }
    if (inner.writer !== undefined) {
      throw $ERR_INVALID_STATE("Stream writer already accessed");
    }
    inner.outboundSet = true;
    if (FileHandle.isFileHandle(body)) {
      inner.fileHandle = body;
    }
    configureOutbound(this.#handle!, this, body);
  }

  /**
   * Associates a FileHandle with this stream so it is closed automatically
   * when the stream finishes. Called internally when a FileHandle is used
   * as a body source.
   * @param {FileHandle} fh
   */
  [kAttachFileHandle](fh) {
    this.#inner.fileHandle = fh;
  }

  /**
   * Tells the peer to stop sending data for this stream. The optional error
   * code will be sent to the peer as part of the request. If the stream is
   * already destroyed, this is a no-op. No acknowledgement of this action
   * will be provided.
   * @param {number|bigint} code
   */
  stopSending(code = 0n) {
    assertIsQuicStream(this);
    if (this.destroyed) return;
    const abortCode = BigInt(code);
    this.#inner.stopSendingCode = abortCode;
    this.#handle!.stopSending(abortCode);
  }

  /**
   * Tells the peer that this end will not send any more data on this stream.
   * The optional error code will be sent to the peer as part of the
   * request. If the stream is already destroyed, this is a no-op. No
   * acknowledgement of this action will be provided.
   * @param {number|bigint} code
   */
  resetStream(code = 0n) {
    assertIsQuicStream(this);
    if (this.destroyed) return;
    code = BigInt(code);
    // The native side returns false for a receive-only stream, which has nothing to reset.
    if (this.#handle!.resetStream(code) === false) return;
    this.#inner.localResetError ??= makeQuicError(
      "ERR_QUIC_APPLICATION_ERROR",
      "QUIC application error",
      "application",
      code,
      `stream reset with code ${code}`,
    );
  }

  /**
   * The priority of the stream. If the stream is destroyed or if
   * the session does not support priority, `null` will be
   * returned.
   * @type {StreamPriority | null}
   */
  get priority() {
    assertIsQuicStream(this);
    if (this.destroyed || !getQuicSessionState(this.#inner.session).isPrioritySupported) return null;
    const packed = this.#handle!.getPriority();
    const urgency = packed >> 1;
    const incremental = !!(packed & 1);
    const level = urgency < 3 ? "high" : urgency > 3 ? "low" : "default";
    return { level, incremental };
  }

  /**
   * Sets the priority of the stream.
   * @param {StreamPriority} [options]
   */
  setPriority(options: StreamPriority = kEmptyObject) {
    assertIsQuicStream(this);
    if (this.destroyed) return;
    if (!getQuicSessionState(this.#inner.session).isPrioritySupported) {
      throw $ERR_INVALID_STATE("The session does not support stream priority");
    }
    validateObject(options, "options");
    const { level = "default", incremental = false } = options;
    validateOneOf(level, "options.level", ["default", "low", "high"]);
    validateBoolean(incremental, "options.incremental");
    const urgency = level === "high" ? 0 : level === "low" ? 7 : 3;
    this.#handle!.setPriority((urgency << 1) | (incremental ? 1 : 0));
  }

  [kFinishClose](error) {
    const inner = this.#inner;
    inner.pendingClose ??= PromiseWithResolvers();
    if (this.destroyed) {
      return inner.pendingClose.promise;
    }
    if (!inner.destroying) {
      error ??= inner.localResetError;
    }
    if (error !== undefined) {
      inner.pendingClose.reject!(error);
    } else {
      inner.pendingClose.resolve!();
    }
    const { pendingOpen } = inner;
    if (pendingOpen?.resolve !== undefined) {
      // A stream with an ID did open, even if kAvailable hasn't run yet.
      if (error !== undefined && inner.state.pending) {
        markPromiseAsHandled(pendingOpen.promise);
        pendingOpen.reject!(error);
      } else {
        pendingOpen.resolve();
      }
      pendingOpen.resolve = undefined;
      pendingOpen.reject = undefined;
    }
    debug("stream closed");
    if (onStreamClosedChannel.hasSubscribers) {
      onStreamClosedChannel.publish({
        __proto__: null,
        stream: this,
        session: inner.session,
        error,
        stats: this.stats,
      });
    }
    if (this[kPerfEntry] && hasObserver("quic")) {
      stopPerf(this, kPerfEntry, {
        detail: {
          stats: this.stats,
          direction: this.direction,
        },
      });
    }
    inner.stats?.[kFinishClose]();
    inner.earlySnapshot = inner.state?.early;
    inner.state?.[kFinishClose]();
    inner.session![kRemoveStream](this);
    inner.writer?.fail(error);
    if (!inner.destroying) inner.reader ??= this.#handle?.getReader();
    inner.session = undefined;
    inner.pendingClose.reject = undefined;
    inner.pendingClose.resolve = undefined;
    inner.onblocked = undefined;
    inner.onreset = undefined;
    inner.onstopsending = undefined;
    inner.onheaders = undefined;
    inner.onerror = undefined;
    inner.ontrailers = undefined;
    inner.oninfo = undefined;
    inner.onwanttrailers = undefined;
    this.#handle = undefined;
    this[kDrain]?.();
    if (inner.fileHandle !== undefined) {
      markPromiseAsHandled(inner.fileHandle.close());
      inner.fileHandle = undefined;
    }
  }

  [kAvailable]() {
    const { pendingOpen } = this.#inner;
    if (pendingOpen?.resolve === undefined) return;
    pendingOpen.resolve();
    pendingOpen.resolve = undefined;
    pendingOpen.reject = undefined;
  }

  [kBlocked]() {
    const inner = this.#inner;
    assert(inner.onblocked, "Unexpected stream blocked event");
    if (onStreamBlockedChannel.hasSubscribers) {
      onStreamBlockedChannel.publish({
        __proto__: null,
        stream: this,
        session: inner.session,
      });
    }
    safeCallbackInvoke(inner.onblocked, this);
  }

  [kDrain]() {}

  [kReset](error) {
    const inner = this.#inner;
    assert(inner.onreset, "Unexpected stream reset event");
    if (onStreamResetChannel.hasSubscribers) {
      onStreamResetChannel.publish({
        __proto__: null,
        stream: this,
        session: inner.session,
        error,
      });
    }
    safeCallbackInvoke(inner.onreset, this, error);
  }

  [kStopSending](error) {
    const inner = this.#inner;
    assert(inner.onstopsending, "Unexpected stream stop sending event");
    safeCallbackInvoke(inner.onstopsending, this, error);
  }

  [kHeaders](headers, kind) {
    const block = parseHeaderPairs(headers);
    const kindName = kHeadersKindName[kind] ?? kind;
    const inner = this.#inner;

    switch (kindName) {
      case "initial":
        inner.headers ??= block;
        if (onStreamHeadersChannel.hasSubscribers) {
          onStreamHeadersChannel.publish({
            __proto__: null,
            stream: this,
            session: inner.session,
            headers: block,
          });
        }
        {
          const { onheaders } = inner;
          if (onheaders) safeCallbackInvoke(onheaders, this, block);
        }
        break;
      case "trailing":
        if (onStreamTrailersChannel.hasSubscribers) {
          onStreamTrailersChannel.publish({
            __proto__: null,
            stream: this,
            session: inner.session,
            trailers: block,
          });
        }
        {
          const { ontrailers } = inner;
          if (ontrailers) safeCallbackInvoke(ontrailers, this, block);
        }
        break;
      case "hints":
        if (onStreamInfoChannel.hasSubscribers) {
          onStreamInfoChannel.publish({
            __proto__: null,
            stream: this,
            session: inner.session,
            headers: block,
          });
        }
        {
          const { oninfo } = inner;
          if (typeof oninfo === "function") safeCallbackInvoke(oninfo, this, block);
        }
        break;
    }
  }

  [kTrailers]() {
    if (this.destroyed) return;
    const inner = this.#inner;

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
      inner.pendingTrailers = undefined;
      updateHeaderInterest(inner);
    } else {
      const { onwanttrailers } = inner;
      if (typeof onwanttrailers === "function") safeCallbackInvoke(onwanttrailers, this);
    }
  }

  [kInspect](depth, options) {
    if (depth < 0) {
      return "QuicStream { }";
    }
    if (beingInspected.has(this)) {
      return "[Circular]";
    }

    const opts = {
      __proto__: null,
      ...options,
      depth: options.depth == null ? null : options.depth - 1,
    };

    const { id, direction, pending, stats, session } = this;

    return `QuicStream ${inspectOnce(
      this,
      {
        __proto__: null,
        id,
        direction,
        pending,
        stats,
        state: this.#inner.state,
        session,
      },
      opts,
    )}`;
  }
}

type QuicStreamBody =
  | string
  | ArrayBuffer
  | SharedArrayBuffer
  | ArrayBufferView
  | Blob
  | import("node:fs/promises").FileHandle
  | AsyncIterable<unknown>
  | Iterable<unknown>
  | Promise<unknown>
  | null;

interface OpenStreamOptions {
  body?: QuicStreamBody;
  headers?: object;
  priority?: "high" | "default" | "low";
  incremental?: boolean;
  budget?: number;
  onheaders?: Callback;
  ontrailers?: Callback;
  oninfo?: Callback;
  onwanttrailers?: Callback;
}

interface SessionCloseOptions {
  code?: bigint | number;
  type?: string;
  reason?: string;
}

interface QuicSessionPath {
  __proto__?: null;
  local: import("node:net").SocketAddress;
  remote: import("node:net").SocketAddress;
}

interface QuicSessionHandshakeInfo {
  __proto__?: null;
  servername: string;
  protocol: string;
  earlyDataAttempted: boolean;
  earlyDataAccepted: boolean;
}

interface QuicSessionInfo {
  __proto__?: null;
  local: import("node:net").SocketAddress | undefined;
  remote: import("node:net").SocketAddress | undefined;
  servername: string;
  protocol: string;
  cipher: string;
  cipherVersion: string;
  validationErrorReason: string | undefined;
  validationErrorCode: number | undefined;
  earlyDataAttempted: boolean;
  earlyDataAccepted: boolean;
}

interface QuicSessionInner {
  __proto__?: null;
  truncatedReads: string;
  servername?: string | boolean;
  alpnProtocol?: string | false;
  onapplication?: Callback;
  endpoint: QuicEndpoint | undefined;
  isPendingClose: boolean;
  selfInitiatedClose: boolean;
  destroying: boolean;
  closedByNative: boolean;
  handshakeCompleted: boolean;
  pendingClose: PendingPromise;
  pendingOpen: PendingPromise;
  state: QuicSessionState;
  stats: QuicSessionStats;
  streams: Set<QuicStream>;
  onerror: Callback | undefined;
  onstream: Callback | undefined;
  ondatagram: Callback | undefined;
  ondatagramstatus: Callback | undefined;
  onpathvalidation: Callback | undefined;
  onsessionticket: Callback | undefined;
  onversionnegotiation: Callback | undefined;
  onhandshake: Callback | undefined;
  onnewtoken: Callback | undefined;
  onearlyrejected: Callback | undefined;
  onorigin: Callback | undefined;
  ongoaway: Callback | undefined;
  onkeylog: Callback | undefined;
  onqlog: Callback | undefined;
  pendingQlog: Array<string | boolean> | undefined;
  verifyPeer: string;
  handshakeInfo: QuicSessionHandshakeInfo | undefined;
  path: QuicSessionPath | undefined;
  certificate: import("node:crypto").X509Certificate | undefined;
  peerCertificate: import("node:crypto").X509Certificate | undefined;
  ephemeralKeyInfo: object | undefined;
  localTransportParams: object | undefined;
  remoteTransportParams: object | undefined;
}

class QuicSession {
  /** @type {object|undefined} */
  #handle: SessionHandle | undefined;

  #inner: QuicSessionInner = {
    __proto__: null,
    /** @type {QuicEndpoint} */
    endpoint: undefined,
    isPendingClose: false,
    selfInitiatedClose: false,
    destroying: false,
    closedByNative: false,
    handshakeCompleted: false,
    pendingClose: PromiseWithResolvers(),
    pendingOpen: PromiseWithResolvers(),
    state: undefined as unknown as QuicSessionState,
    stats: undefined as unknown as QuicSessionStats,
    streams: new SafeSet(),
    onerror: undefined,
    onstream: undefined,
    ondatagram: undefined,
    ondatagramstatus: undefined,
    onpathvalidation: undefined,
    onsessionticket: undefined,
    onversionnegotiation: undefined,
    onhandshake: undefined,
    onnewtoken: undefined,
    onearlyrejected: undefined,
    onorigin: undefined,
    ongoaway: undefined,
    onkeylog: undefined,
    onqlog: undefined,
    pendingQlog: undefined,
    verifyPeer: "manual",
    truncatedReads: "error",
    handshakeInfo: undefined,
    /** @type {QuicSessionPath|undefined} */
    path: undefined,
    certificate: undefined,
    peerCertificate: undefined,
    ephemeralKeyInfo: undefined,
    servername: undefined,
    alpnProtocol: undefined,
    localTransportParams: undefined,
    remoteTransportParams: undefined,
  };

  static {
    isQuicSession = function (val): val is QuicSession {
      return val != null && typeof val === "object" && #handle in val;
    };

    assertIsQuicSession = function (val): asserts val is QuicSession {
      if (!isQuicSession(val)) {
        throw $ERR_INVALID_THIS("QuicSession");
      }
    };

    getQuicSessionState = function (session) {
      assertIsQuicSession(session);
      return session.#inner.state;
    };

    isQuicSessionDestroying = function (session) {
      assertIsQuicSession(session);
      return session.#inner.destroying;
    };

    isQuicSessionClosedByNative = function (session) {
      assertIsQuicSession(session);
      return session.#inner.closedByNative;
    };
  }

  /**
   * @param {symbol} privateSymbol
   * @param {object} handle
   * @param {QuicEndpoint} endpoint
   */
  constructor(privateSymbol, handle, endpoint, options: { truncatedReads?: string } = kEmptyObject) {
    assertPrivateSymbol(privateSymbol);

    this.#handle = handle;
    this.#handle![kOwner] = this;

    const inner = this.#inner;
    inner.endpoint = endpoint;
    const { truncatedReads } = options;
    if (truncatedReads !== undefined) inner.truncatedReads = truncatedReads;
    if (handle._pendingQlog !== undefined) {
      inner.pendingQlog = handle._pendingQlog;
      handle._pendingQlog = undefined;
    }
    inner.stats = new QuicSessionStats(kPrivateConstructor, handle.stats, handle.statsByteOffset);
    inner.state = new QuicSessionState(kPrivateConstructor, handle.state, handle.stateByteOffset);

    if (hasObserver("quic")) {
      startPerf(this, kPerfEntry, { type: "quic", name: "QuicSession" });
    }

    debug("session created");
  }

  get applicationOptions() {
    if (this.destroyed) return null;
    return this.#handle!.applicationOptions();
  }

  get localTransportParams() {
    if (this.#inner.localTransportParams !== undefined) {
      return this.#inner.localTransportParams;
    }
    if (this.destroyed) return null;
    const params = this.#handle!.localTransportParams() as $Bindgen.QuicTransportParams;
    if (params.preferredAddressIpv4 !== undefined) {
      params.preferredAddressIpv4 = new InternalSocketAddress(params.preferredAddressIpv4);
    }
    if (params.preferredAddressIpv6 !== undefined) {
      params.preferredAddressIpv6 = new InternalSocketAddress(params.preferredAddressIpv6);
    }
    return (this.#inner.localTransportParams = params);
  }

  get remoteTransportParams() {
    if (this.#inner.remoteTransportParams !== undefined) {
      return this.#inner.remoteTransportParams;
    }
    if (this.destroyed) return null;
    const params = this.#handle!.remoteTransportParams() as $Bindgen.QuicTransportParams | undefined;
    if (params === undefined) return undefined;
    if (params.preferredAddressIpv4 !== undefined) {
      params.preferredAddressIpv4 = new InternalSocketAddress(params.preferredAddressIpv4);
    }
    if (params.preferredAddressIpv6 !== undefined) {
      params.preferredAddressIpv6 = new InternalSocketAddress(params.preferredAddressIpv6);
    }
    return (this.#inner.remoteTransportParams = params);
  }

  /** @type {boolean} */
  get #isClosedOrClosing() {
    return this.#handle === undefined || this.#inner.isPendingClose;
  }

  /** @type {Function|undefined} */
  get onerror() {
    assertIsQuicSession(this);
    return this.#inner.onerror;
  }

  set onerror(fn) {
    assertIsQuicSession(this);
    const inner = this.#inner;
    if (fn === undefined) {
      inner.onerror = undefined;
    } else {
      validateFunction(fn, "onerror");
      inner.onerror = FunctionPrototypeBind(fn, this);
      markPromiseAsHandled(inner.pendingClose.promise);
      markPromiseAsHandled(inner.pendingOpen.promise);
      for (const stream of inner.streams) {
        markPromiseAsHandled(stream.closed);
      }
    }
  }

  /** @type {OnStreamCallback} */
  get onstream() {
    assertIsQuicSession(this);
    return this.#inner.onstream;
  }

  set onstream(fn) {
    assertIsQuicSession(this);
    const inner = this.#inner;
    if (fn === undefined) {
      inner.onstream = undefined;
    } else {
      validateFunction(fn, "onstream");
      inner.onstream = FunctionPrototypeBind(fn, this);
    }
  }

  get servername() {
    assertIsQuicSession(this);
    const inner = this.#inner;
    const { servername } = inner;
    if (servername !== undefined) return servername;
    if (this.destroyed) return null;
    const value = this.#handle!.getServername();
    if (value !== null) inner.servername = value;
    return value;
  }

  get alpnProtocol() {
    assertIsQuicSession(this);
    const inner = this.#inner;
    const { alpnProtocol } = inner;
    if (alpnProtocol !== undefined) return alpnProtocol;
    if (this.destroyed) return null;
    const value = this.#handle!.getAlpnProtocol();
    if (value !== null) inner.alpnProtocol = value;
    return value;
  }

  /** @type {OnDatagramCallback} */
  get ondatagram() {
    assertIsQuicSession(this);
    return this.#inner.ondatagram;
  }

  set ondatagram(fn) {
    assertIsQuicSession(this);
    const inner = this.#inner;
    if (fn === undefined) {
      inner.ondatagram = undefined;
      inner.state.hasDatagramListener = false;
    } else {
      validateFunction(fn, "ondatagram");
      inner.ondatagram = FunctionPrototypeBind(fn, this);
      inner.state.hasDatagramListener = true;
    }
  }

  /**
   * The ondatagramstatus callback is called when the status of a sent datagram
   * is received. This is best-effort only.
   * @type {OnDatagramStatusCallback}
   */
  get ondatagramstatus() {
    assertIsQuicSession(this);
    return this.#inner.ondatagramstatus;
  }

  set ondatagramstatus(fn) {
    assertIsQuicSession(this);
    const inner = this.#inner;
    if (fn === undefined) {
      inner.ondatagramstatus = undefined;
      inner.state.hasDatagramStatusListener = false;
    } else {
      validateFunction(fn, "ondatagramstatus");
      inner.ondatagramstatus = FunctionPrototypeBind(fn, this);
      inner.state.hasDatagramStatusListener = true;
    }
  }

  /** @type {Function|undefined} */
  get onpathvalidation() {
    assertIsQuicSession(this);
    return this.#inner.onpathvalidation;
  }

  set onpathvalidation(fn) {
    assertIsQuicSession(this);
    const inner = this.#inner;
    if (fn === undefined) {
      inner.onpathvalidation = undefined;
      inner.state.hasPathValidationListener = false;
    } else {
      validateFunction(fn, "onpathvalidation");
      inner.onpathvalidation = FunctionPrototypeBind(fn, this);
      inner.state.hasPathValidationListener = true;
    }
  }

  get onkeylog() {
    assertIsQuicSession(this);
    return this.#inner.onkeylog;
  }

  set onkeylog(fn) {
    assertIsQuicSession(this);
    const inner = this.#inner;
    if (fn === undefined) {
      inner.onkeylog = undefined;
    } else {
      validateFunction(fn, "onkeylog");
      inner.onkeylog = FunctionPrototypeBind(fn, this);
    }
  }

  get onqlog() {
    assertIsQuicSession(this);
    return this.#inner.onqlog;
  }

  set onqlog(fn) {
    assertIsQuicSession(this);
    const inner = this.#inner;
    if (fn === undefined) {
      inner.onqlog = undefined;
    } else {
      validateFunction(fn, "onqlog");
      inner.onqlog = FunctionPrototypeBind(fn, this);
      if (inner.pendingQlog !== undefined) {
        const pending = inner.pendingQlog;
        inner.pendingQlog = undefined;
        for (let i = 0; i < pending.length; i += 2) {
          this[kQlog](pending[i], pending[i + 1]);
        }
      }
    }
  }

  /** @type {Function|undefined} */
  get onsessionticket() {
    assertIsQuicSession(this);
    return this.#inner.onsessionticket;
  }

  set onsessionticket(fn) {
    assertIsQuicSession(this);
    const inner = this.#inner;
    if (fn === undefined) {
      inner.onsessionticket = undefined;
      inner.state.hasSessionTicketListener = false;
    } else {
      validateFunction(fn, "onsessionticket");
      inner.onsessionticket = FunctionPrototypeBind(fn, this);
      inner.state.hasSessionTicketListener = true;
    }
  }

  get onapplication() {
    assertIsQuicSession(this);
    return this.#inner.onapplication;
  }

  set onapplication(fn) {
    assertIsQuicSession(this);
    const inner = this.#inner;
    if (fn === undefined) {
      inner.onapplication = undefined;
      inner.state.hasApplicationListener = false;
    } else {
      validateFunction(fn, "onapplication");
      inner.onapplication = FunctionPrototypeBind(fn, this);
      inner.state.hasApplicationListener = true;
    }
  }

  /** @type {Function|undefined} */
  get onversionnegotiation() {
    assertIsQuicSession(this);
    return this.#inner.onversionnegotiation;
  }

  set onversionnegotiation(fn) {
    assertIsQuicSession(this);
    const inner = this.#inner;
    if (fn === undefined) {
      inner.onversionnegotiation = undefined;
    } else {
      validateFunction(fn, "onversionnegotiation");
      inner.onversionnegotiation = FunctionPrototypeBind(fn, this);
    }
  }

  /** @type {Function|undefined} */
  get onhandshake() {
    assertIsQuicSession(this);
    return this.#inner.onhandshake;
  }

  set onhandshake(fn) {
    assertIsQuicSession(this);
    const inner = this.#inner;
    if (fn === undefined) {
      inner.onhandshake = undefined;
    } else {
      validateFunction(fn, "onhandshake");
      inner.onhandshake = FunctionPrototypeBind(fn, this);
    }
  }

  /** @type {Function|undefined} */
  get onnewtoken() {
    assertIsQuicSession(this);
    return this.#inner.onnewtoken;
  }

  set onnewtoken(fn) {
    assertIsQuicSession(this);
    const inner = this.#inner;
    if (fn === undefined) {
      inner.onnewtoken = undefined;
      inner.state.hasNewTokenListener = false;
    } else {
      validateFunction(fn, "onnewtoken");
      inner.onnewtoken = FunctionPrototypeBind(fn, this);
      inner.state.hasNewTokenListener = true;
    }
  }

  /** @type {Function|undefined} */
  get onearlyrejected() {
    assertIsQuicSession(this);
    return this.#inner.onearlyrejected;
  }

  set onearlyrejected(fn) {
    assertIsQuicSession(this);
    const inner = this.#inner;
    if (fn === undefined) {
      inner.onearlyrejected = undefined;
    } else {
      validateFunction(fn, "onearlyrejected");
      inner.onearlyrejected = FunctionPrototypeBind(fn, this);
    }
  }

  /** @type {Function|undefined} */
  get onorigin() {
    assertIsQuicSession(this);
    return this.#inner.onorigin;
  }

  set onorigin(fn) {
    assertIsQuicSession(this);
    const inner = this.#inner;
    if (fn === undefined) {
      inner.onorigin = undefined;
      inner.state.hasOriginListener = false;
    } else {
      validateFunction(fn, "onorigin");
      inner.onorigin = FunctionPrototypeBind(fn, this);
      inner.state.hasOriginListener = true;
    }
  }

  /** @type {Function|undefined} */
  get ongoaway() {
    assertIsQuicSession(this);
    return this.#inner.ongoaway;
  }

  set ongoaway(fn) {
    assertIsQuicSession(this);
    const inner = this.#inner;
    if (fn === undefined) {
      inner.ongoaway = undefined;
    } else {
      validateFunction(fn, "ongoaway");
      inner.ongoaway = FunctionPrototypeBind(fn, this);
    }
  }

  /**
   * The maximum datagram size the peer will accept, or 0 if datagrams
   * are not supported or the handshake has not yet completed.
   * @type {bigint}
   */
  get maxDatagramSize() {
    assertIsQuicSession(this);
    return this.#inner.state.maxDatagramSize;
  }

  /**
   * Maximum number of datagrams that can be queued while inside a
   * native callback scope. When the queue is full, the oldest
   * datagram is dropped and reported as lost. Default is 128.
   * @type {number}
   */
  get maxPendingDatagrams() {
    assertIsQuicSession(this);
    return this.#inner.state.maxPendingDatagrams;
  }

  set maxPendingDatagrams(val) {
    assertIsQuicSession(this);
    validateInteger(val, "maxPendingDatagrams", 0, 0xffff);
    this.#inner.state.maxPendingDatagrams = val;
  }

  /**
   * The statistics collected for this session.
   * @type {QuicSessionStats}
   */
  get stats() {
    assertIsQuicSession(this);
    return this.#inner.stats;
  }

  /**
   * The endpoint this session belongs to. If the session has been destroyed,
   * `null` will be returned.
   * @type {QuicEndpoint|null}
   */
  get endpoint() {
    assertIsQuicSession(this);
    if (this.destroyed) return null;
    return this.#inner.endpoint;
  }

  /**
   * The local and remote socket addresses associated with the session.
   * @type {QuicSessionPath | undefined}
   */
  get path() {
    assertIsQuicSession(this);
    if (this.destroyed) return undefined;
    return (this.#inner.path ??= {
      __proto__: null,
      local: new InternalSocketAddress(this.#handle!.getLocalAddress()),
      remote: new InternalSocketAddress(this.#handle!.getRemoteAddress()),
    });
  }

  /**
   * The local certificate as an object, or undefined if not available.
   * @type {object|undefined}
   */
  get certificate() {
    assertIsQuicSession(this);
    if (this.destroyed) return undefined;
    return (this.#inner.certificate ??= wrapCertificate(this.#handle!.getCertificate()));
  }

  /**
   * The peer's certificate as an object, or undefined if the peer did
   * not present a certificate or the session is destroyed.
   * @type {object|undefined}
   */
  get peerCertificate() {
    assertIsQuicSession(this);
    if (this.destroyed) return undefined;
    return (this.#inner.peerCertificate ??= wrapCertificate(this.#handle!.getPeerCertificate()));
  }

  /**
   * The ephemeral key info for the session. Only available on client
   * sessions. Returns undefined for server sessions or if the session
   * is destroyed.
   * @type {object|undefined}
   */
  get ephemeralKeyInfo() {
    assertIsQuicSession(this);
    if (this.destroyed) return undefined;
    return (this.#inner.ephemeralKeyInfo ??= this.#handle!.getEphemeralKey());
  }

  /**
   * @param {number} direction
   * @param {OpenStreamOptions} options
   * @returns {QuicStream}
   */
  async #createStream(direction, options: OpenStreamOptions = kEmptyObject) {
    const inner = this.#inner;
    if (this.#isClosedOrClosing) {
      throw $ERR_INVALID_STATE("Session is closed. New streams cannot be opened.");
    }
    const dir = direction === kStreamDirectionBidirectional ? "bidi" : "uni";
    if (inner.state.isStreamOpenAllowed) {
      debug(`opening new pending ${dir} stream`);
    } else {
      debug(`opening new ${dir} stream`);
    }

    validateObject(options, "options");
    const {
      body,
      priority = "default",
      incremental = false,
      budget = kDefaultBudget,
      headers,
      onheaders,
      ontrailers,
      oninfo,
      onwanttrailers,
    } = options;

    validateOneOf(priority, "options.priority", ["default", "low", "high"]);
    validateBoolean(incremental, "options.incremental");

    const deferredBody = body !== undefined && (isBlob(body) || FileHandle.isFileHandle(body));
    const validatedBody = deferredBody ? undefined : validateBody(body);

    const handle = this.#handle!.openStream(direction, validatedBody) as StreamHandle | undefined;
    if (handle === undefined) {
      throw ERR_QUIC_OPEN_STREAM_FAILED();
    }

    if (inner.state.isPrioritySupported) {
      const urgency = priority === "high" ? 0 : priority === "low" ? 7 : 3;
      handle.setPriority((urgency << 1) | (incremental ? 1 : 0));
    }

    const stream = new QuicStream(kPrivateConstructor, handle, this, direction, true, inner.truncatedReads);
    inner.streams.add(stream);
    if (typeof this.#inner.onerror === "function") {
      markPromiseAsHandled(stream.closed);
    }

    if (FileHandle.isFileHandle(body)) {
      stream[kAttachFileHandle](body);
    }

    stream.budget = budget;

    if (onheaders) stream.onheaders = onheaders;
    if (ontrailers) stream.ontrailers = ontrailers;
    if (oninfo) stream.oninfo = oninfo;
    if (onwanttrailers) stream.onwanttrailers = onwanttrailers;

    if (
      headers !== undefined &&
      !stream.sendHeaders(headers, { terminal: validatedBody === undefined && !deferredBody })
    ) {
      const error = ERR_QUIC_OPEN_STREAM_FAILED();
      // The caller never gets the stream.
      markPromiseAsHandled(stream.closed);
      stream.destroy(error);
      throw error;
    }

    if (deferredBody) {
      stream.setBody(body);
    }

    if (onSessionOpenStreamChannel.hasSubscribers) {
      onSessionOpenStreamChannel.publish({
        __proto__: null,
        stream,
        session: this,
        direction: dir,
      });
    }
    return stream;
  }

  /**
   * Creates a new bidirectional stream on this session. If the session
   * does not allow new streams to be opened, an error will be thrown.
   * @param {OpenStreamOptions} [options]
   * @returns {Promise<QuicStream>}
   */
  async createBidirectionalStream(options: OpenStreamOptions = kEmptyObject) {
    assertIsQuicSession(this);
    return await this.#createStream(kStreamDirectionBidirectional, options);
  }

  /**
   * Creates a new unidirectional stream on this session. If the session
   * does not allow new streams to be opened, an error will be thrown.
   * @param {OpenStreamOptions} [options]
   * @returns {Promise<QuicStream>}
   */
  async createUnidirectionalStream(options: OpenStreamOptions = kEmptyObject) {
    assertIsQuicSession(this);
    return await this.#createStream(kStreamDirectionUnidirectional, options);
  }

  /**
   * Send a datagram. The id of the sent datagram will be returned. The status
   * of the sent datagram will be reported via the datagram-status event if
   * possible.
   *
   * If a string is given it will be encoded using the specified encoding.
   *
   * If an ArrayBufferView is given, the bytes are copied into an internal
   * buffer; the caller's source buffer is unchanged and may be reused
   * immediately. Callers that want to ensure their source cannot be
   * mutated after the call (for example, when handing the buffer off to
   * another async consumer) can call ArrayBuffer.prototype.transfer()
   * themselves before passing it.
   *
   * If a Promise is given, it will be awaited before sending. If the
   * session closes while awaiting, 0n is returned silently.
   * @param {ArrayBufferView|string|Promise} datagram The datagram payload
   * @param {string} [encoding] The encoding to use if datagram is a string
   * @returns {Promise<bigint>} The datagram ID
   */
  async sendDatagram(datagram, encoding = "utf8") {
    assertIsQuicSession(this);
    if (this.#isClosedOrClosing) {
      throw $ERR_INVALID_STATE("Session is closed");
    }

    const maxDatagramSize = this.#inner.state.maxDatagramSize;

    if (maxDatagramSize === 0) return kNilDatagramId;

    if (isPromise(datagram)) {
      datagram = await datagram;
      if (this.#isClosedOrClosing) return kNilDatagramId;
    }

    if (typeof datagram === "string") {
      datagram = new Uint8Array(Buffer.from(datagram, encoding));
    } else if (!isArrayBufferView(datagram)) {
      throw $ERR_INVALID_ARG_TYPE("datagram", ["ArrayBufferView", "string"], datagram);
    }

    const length = isDataView(datagram)
      ? DataViewPrototypeGetByteLength(datagram)
      : TypedArrayPrototypeGetByteLength(datagram);

    if (length === 0) return kNilDatagramId;

    if (length > maxDatagramSize) return kNilDatagramId;

    const id = this.#handle!.sendDatagram(datagram);

    if (id !== kNilDatagramId && onSessionSendDatagramChannel.hasSubscribers) {
      onSessionSendDatagramChannel.publish({
        __proto__: null,
        id,
        length,
        session: this,
      });
    }

    debug(`datagram ${id} sent with ${length} bytes`);
    return id;
  }

  updateKey() {
    assertIsQuicSession(this);
    if (this.#isClosedOrClosing) {
      throw $ERR_INVALID_STATE("Session is closed");
    }

    debug("updating session key");

    this.#handle!.updateKey();
    if (onSessionUpdateKeyChannel.hasSubscribers) {
      onSessionUpdateKeyChannel.publish({
        __proto__: null,
        session: this,
      });
    }
  }

  /**
   * Gracefully closes the session. Any streams created on the session will be
   * allowed to complete gracefully and any datagrams that have already been
   * queued for sending will be allowed to complete. Once all streams have been
   * completed and all datagrams have been sent, the session will be closed.
   * New streams will not be allowed to be created. The returned promise will
   * be resolved when the session closes, or will be rejected if the session
   * closes abruptly due to an error.
   * @param {object} [options]
   * @param {bigint|number} [options.code] The error code to send in the
   *   CONNECTION_CLOSE frame. Defaults to NO_ERROR (0).
   * @param {string} [options.type] Either `'transport'` (default) or
   *   `'application'`. Determines the error code namespace.
   * @param {string} [options.reason] An optional human-readable reason
   *   string included in the CONNECTION_CLOSE frame (diagnostic only).
   * @returns {Promise<void>}
   */
  close(options: SessionCloseOptions = kEmptyObject) {
    assertIsQuicSession(this);
    options = validateCloseOptions(options);
    const inner = this.#inner;
    if (!this.#isClosedOrClosing) {
      inner.isPendingClose = true;
      if (options?.code !== undefined) {
        inner.selfInitiatedClose = true;
      }

      debug("gracefully closing the session");

      this.#handle!.gracefulClose(options);
      if (onSessionClosingChannel.hasSubscribers) {
        onSessionClosingChannel.publish({
          __proto__: null,
          session: this,
        });
      }
    }
    return this.closed;
  }

  /** @type {boolean} */
  get closing() {
    return this.#inner.isPendingClose;
  }

  /** @type {Promise<QuicSessionInfo>} */
  get opened() {
    assertIsQuicSession(this);
    return this.#inner.pendingOpen.promise;
  }

  /**
   * A promise that is resolved when the session is closed, or is rejected if
   * the session is closed abruptly due to an error.
   * @type {Promise<void>}
   */
  get closed() {
    assertIsQuicSession(this);
    return this.#inner.pendingClose.promise;
  }

  /** @type {boolean} */
  get destroyed() {
    assertIsQuicSession(this);
    return this.#handle === undefined;
  }

  /**
   * Forcefully closes the session abruptly without waiting for streams to be
   * completed naturally. Any streams that are still open will be immediately
   * destroyed and any queued datagrams will be dropped. If an error is given,
   * the closed promise will be rejected with that error. If no error is given,
   * the closed promise will be resolved.
   * @param {any} error
   * @param {object} [options]
   * @param {bigint|number} [options.code] The error code to send in the
   *   CONNECTION_CLOSE frame. Defaults to NO_ERROR (0).
   * @param {string} [options.type] Either `'transport'` (default) or
   *   `'application'`. Determines the error code namespace.
   * @param {string} [options.reason] An optional human-readable reason
   *   string included in the CONNECTION_CLOSE frame (diagnostic only).
   */
  destroy(error?, options?: SessionCloseOptions) {
    assertIsQuicSession(this);
    const inner = this.#inner;
    if (inner.destroying || this.destroyed) return;

    if (options !== undefined) options = validateCloseOptions(options);
    inner.destroying = true;

    debug("destroying the session");

    if (error !== undefined) {
      if (onSessionErrorChannel.hasSubscribers) {
        onSessionErrorChannel.publish({
          __proto__: null,
          session: this,
          error,
        });
      }
      const { onerror } = inner;
      if (typeof onerror === "function") {
        invokeOnerror(onerror, error);
      }
    }

    for (const stream of inner.streams) {
      stream.destroy(error);
    }
    const streamCount = inner.streams.size;
    if (streamCount) {
      process.emitWarning(
        `The session is destroyed with ${streamCount} active streams. ` +
          "This should not happen and indicates a bug in Node.js. Please open an " +
          "issue in the Node.js GitHub repository at https://github.com/nodejs/node " +
          "to report the problem.",
      );
    }
    inner.streams.clear();

    inner.endpoint![kRemoveSession](this);
    inner.endpoint = undefined;
    inner.isPendingClose = false;

    if (inner.pendingOpen.reject) {
      markPromiseAsHandled(inner.pendingOpen.promise);
      inner.pendingOpen.reject(error ?? $ERR_INVALID_STATE("Session was destroyed before it opened"));
    }

    if (error) {
      markPromiseAsHandled(inner.pendingClose.promise);
      inner.pendingClose.reject?.(error);
    } else {
      inner.pendingClose.resolve?.();
    }

    inner.pendingClose.reject = undefined;
    inner.pendingClose.resolve = undefined;
    inner.pendingOpen.reject = undefined;
    inner.pendingOpen.resolve = undefined;

    inner.state[kFinishClose]();
    inner.stats[kFinishClose]();

    if (this[kPerfEntry] && hasObserver("quic")) {
      stopPerf(this, kPerfEntry, {
        detail: {
          stats: inner.stats,
          handshake: inner.handshakeInfo,
          path: inner.path,
        },
      });
    }

    inner.onerror = undefined;
    inner.onstream = undefined;
    inner.ondatagram = undefined;
    inner.ondatagramstatus = undefined;
    inner.onpathvalidation = undefined;
    inner.onsessionticket = undefined;
    inner.onapplication = undefined;
    inner.onkeylog = undefined;
    inner.onversionnegotiation = undefined;
    inner.onhandshake = undefined;
    inner.onnewtoken = undefined;
    inner.onorigin = undefined;
    inner.ongoaway = undefined;
    inner.path = undefined;
    inner.certificate = undefined;
    inner.peerCertificate = undefined;
    inner.ephemeralKeyInfo = undefined;

    this.#handle!.destroy(options);
    this.#handle = undefined;

    if (onSessionClosedChannel.hasSubscribers) {
      onSessionClosedChannel.publish({
        __proto__: null,
        session: this,
        error,
        stats: inner.stats,
      });
    }
  }

  /**
   * Called when the peer sends a GOAWAY frame (HTTP/3 only). The
   * lastStreamId indicates the highest stream ID the peer may have
   * processed - streams above it were not processed and may be retried.
   * @param {bigint} lastStreamId
   */
  [kGoaway](lastStreamId) {
    const inner = this.#inner;
    inner.isPendingClose = true;
    if (onSessionClosingChannel.hasSubscribers) {
      onSessionClosingChannel.publish({ __proto__: null, session: this });
    }
    if (onSessionGoawayChannel.hasSubscribers) {
      onSessionGoawayChannel.publish({
        __proto__: null,
        session: this,
        lastStreamId,
      });
    }
    const { ongoaway } = inner;
    if (typeof ongoaway === "function") {
      safeCallbackInvoke(ongoaway, this, lastStreamId);
    }
  }

  /**
   * @param {number} errorType
   * @param {number} code
   * @param {string} [reason]
   */
  [kFinishClose](errorType, code, reason, errorName) {
    this.#inner.closedByNative = true;
    if (code === 0n) {
      debug("finishing closing the session with no error");
      this.destroy();
      return;
    }

    debug("finishing closing the session with an error", errorType, code, reason, errorName);

    if (this.#inner.selfInitiatedClose) {
      this.destroy();
      return;
    }

    switch (errorType) {
      case 0:
        this.destroy(
          makeQuicError("ERR_QUIC_TRANSPORT_ERROR", "QUIC transport error", "transport", code, reason, errorName),
        );
        break;
      case 1:
        this.destroy(
          makeQuicError("ERR_QUIC_APPLICATION_ERROR", "QUIC application error", "application", code, reason, errorName),
        );
        break;
      case 2:
        this.destroy(ERR_QUIC_VERSION_NEGOTIATION_ERROR());
        break;
      case 3:
        this.destroy();
        break;
      default:
        this.destroy(
          makeQuicError("ERR_QUIC_TRANSPORT_ERROR", "QUIC transport error", "transport", code, reason, errorName),
        );
        break;
    }
  }

  [kKeylog](line) {
    const inner = this.#inner;
    if (this.destroyed || inner.onkeylog === undefined) return;
    safeCallbackInvoke(inner.onkeylog, this, line);
  }

  [kQlog](data, fin) {
    const inner = this.#inner;
    if (inner.onqlog === undefined) return;
    safeCallbackInvoke(inner.onqlog, this, data, fin);
  }

  /**
   * @param {Uint8Array} u8 The datagram payload
   * @param {boolean} early A boolean indicating whether this datagram was received before the handshake completed
   */
  [kDatagram](u8, early) {
    const inner = this.#inner;
    assert(typeof inner.ondatagram === "function", "Unexpected datagram event");
    if (this.destroyed) return;
    const length = TypedArrayPrototypeGetByteLength(u8);
    if (onSessionReceiveDatagramChannel.hasSubscribers) {
      onSessionReceiveDatagramChannel.publish({
        __proto__: null,
        length,
        early,
        session: this,
      });
    }
    safeCallbackInvoke(inner.ondatagram, this, u8, early);
  }

  /**
   * @param {bigint} id
   * @param {'lost'|'acknowledged'} status
   */
  [kDatagramStatus](id, status) {
    const inner = this.#inner;
    assert(typeof inner.ondatagramstatus === "function", "Unexpected datagram status event");
    if (this.destroyed) return;
    if (onSessionReceiveDatagramStatusChannel.hasSubscribers) {
      onSessionReceiveDatagramStatusChannel.publish({
        __proto__: null,
        id,
        status,
        session: this,
      });
    }
    safeCallbackInvoke(inner.ondatagramstatus, this, id, status);
  }

  /**
   * @param {'aborted'|'failure'|'success'} result
   * @param {SocketAddress} newLocalAddress
   * @param {SocketAddress} newRemoteAddress
   * @param {SocketAddress} oldLocalAddress
   * @param {SocketAddress} oldRemoteAddress
   * @param {boolean} preferredAddress
   */
  [kPathValidation](result, newLocalAddress, newRemoteAddress, oldLocalAddress, oldRemoteAddress, preferredAddress) {
    const inner = this.#inner;
    assert(typeof inner.onpathvalidation === "function", "Unexpected path validation event");
    if (this.destroyed) return;
    const newLocal = new InternalSocketAddress(newLocalAddress);
    const newRemote = new InternalSocketAddress(newRemoteAddress);
    const oldLocal = oldLocalAddress !== undefined ? new InternalSocketAddress(oldLocalAddress) : null;
    const oldRemote = oldRemoteAddress !== undefined ? new InternalSocketAddress(oldRemoteAddress) : null;
    if (onSessionPathValidationChannel.hasSubscribers) {
      onSessionPathValidationChannel.publish({
        __proto__: null,
        result,
        newLocalAddress: newLocal,
        newRemoteAddress: newRemote,
        oldLocalAddress: oldLocal,
        oldRemoteAddress: oldRemote,
        preferredAddress,
        session: this,
      });
    }
    safeCallbackInvoke(
      inner.onpathvalidation,
      this,
      result,
      newLocal,
      newRemote,
      oldLocal,
      oldRemote,
      preferredAddress,
    );
  }

  /**
   * @param {object} ticket
   */
  [kSessionTicket](ticket) {
    const inner = this.#inner;
    assert(typeof inner.onsessionticket === "function", "Unexpected session ticket event");
    if (this.destroyed) return;
    if (onSessionTicketChannel.hasSubscribers) {
      onSessionTicketChannel.publish({
        __proto__: null,
        ticket,
        session: this,
      });
    }
    safeCallbackInvoke(inner.onsessionticket, this, ticket);
  }

  [kSessionApplication](applicationoptions) {
    if (this.destroyed) return;
    if (onSessionApplicationChannel.hasSubscribers) {
      onSessionApplicationChannel.publish({
        __proto__: null,
        applicationoptions,
        session: this,
      });
    }
    const { onapplication } = this.#inner;
    if (typeof onapplication === "function") safeCallbackInvoke(onapplication, this, applicationoptions);
  }

  /**
   * @param {Buffer} token
   * @param {SocketAddress} address
   */
  [kNewToken](token, address) {
    const inner = this.#inner;
    assert(typeof inner.onnewtoken === "function", "Unexpected new token event");
    if (this.destroyed) return;
    const addr = new InternalSocketAddress(address);
    if (onSessionNewTokenChannel.hasSubscribers) {
      onSessionNewTokenChannel.publish({
        __proto__: null,
        token,
        address: addr,
        session: this,
      });
    }
    safeCallbackInvoke(inner.onnewtoken, this, token, addr);
  }

  [kEarlyDataRejected]() {
    if (this.destroyed) return;
    if (onSessionEarlyRejectedChannel.hasSubscribers) {
      onSessionEarlyRejectedChannel.publish({
        __proto__: null,
        session: this,
      });
    }
    const inner = this.#inner;
    const { onearlyrejected } = inner;
    if (typeof onearlyrejected === "function") {
      safeCallbackInvoke(onearlyrejected, this);
    }
  }

  /**
   * @param {number} version
   * @param {number[]} requestedVersions
   * @param {number[]} supportedVersions
   */
  [kVersionNegotiation](version, requestedVersions, supportedVersions) {
    if (this.destroyed) return;
    if (onSessionVersionNegotiationChannel.hasSubscribers) {
      onSessionVersionNegotiationChannel.publish({
        __proto__: null,
        version,
        requestedVersions,
        supportedVersions,
        session: this,
      });
    }
    const inner = this.#inner;
    const { onversionnegotiation } = inner;
    if (typeof onversionnegotiation === "function") {
      safeCallbackInvoke(onversionnegotiation, this, version, requestedVersions, supportedVersions);
    }
    this.destroy(ERR_QUIC_VERSION_NEGOTIATION_ERROR());
  }

  /**
   * Called when the session receives an ORIGIN frame (RFC 9412).
   * @param {string[]} origins
   */
  [kOrigin](origins) {
    if (this.destroyed) return;
    const inner = this.#inner;
    assert(typeof inner.onorigin === "function", "Unexpected origin event");
    if (onSessionOriginChannel.hasSubscribers) {
      onSessionOriginChannel.publish({
        __proto__: null,
        origins,
        session: this,
      });
    }
    safeCallbackInvoke(inner.onorigin, this, origins);
  }

  /**
   * @param {string} servername
   * @param {string} protocol
   * @param {string} cipher
   * @param {string} cipherVersion
   * @param {string} validationErrorReason
   * @param {number} validationErrorCode
   */
  [kHandshake](
    servername,
    protocol,
    cipher,
    cipherVersion,
    validationErrorReason,
    validationErrorCode,
    earlyDataAttempted,
    earlyDataAccepted,
  ) {
    const inner = this.#inner;
    if (this.destroyed || !inner.pendingOpen.resolve) return;

    const addr = this.#handle!.getRemoteAddress();

    const info: QuicSessionInfo = {
      __proto__: null,
      local: inner.endpoint!.address,
      remote: addr !== undefined ? new InternalSocketAddress(addr) : undefined,
      servername,
      protocol,
      cipher,
      cipherVersion,
      validationErrorReason,
      validationErrorCode,
      earlyDataAttempted,
      earlyDataAccepted,
    };

    inner.handshakeInfo = {
      __proto__: null,
      servername,
      protocol,
      earlyDataAttempted,
      earlyDataAccepted,
    };

    if (onSessionHandshakeChannel.hasSubscribers) {
      onSessionHandshakeChannel.publish({
        __proto__: null,
        session: this,
        ...info,
      });
    }

    const { onhandshake } = inner;
    if (typeof onhandshake === "function") {
      safeCallbackInvoke(onhandshake, this, info);
    }

    if (inner.verifyPeer === "auto" && validationErrorReason !== undefined) {
      const err = makeQuicError(
        "ERR_QUIC_TRANSPORT_ERROR",
        "QUIC transport error",
        "transport",
        0n,
        `Peer certificate validation failed: ${validationErrorReason}` + ` [${validationErrorCode}]`,
      );
      inner.pendingOpen.reject?.(err);
      inner.pendingOpen.resolve = undefined;
      inner.pendingOpen.reject = undefined;
      inner.handshakeCompleted = true;
      this.destroy();
      return;
    }

    inner.pendingOpen.resolve?.(info);
    inner.pendingOpen.resolve = undefined;
    inner.pendingOpen.reject = undefined;
    inner.handshakeCompleted = true;
  }

  /** @type {boolean} */
  get [kHandshakeCompleted]() {
    return this.#inner.handshakeCompleted;
  }

  set [kVerifyPeer](value) {
    this.#inner.verifyPeer = value;
  }

  #hasStreamConsumer() {
    if (typeof this.#inner.onstream === "function") return true;
    if (typeof this[kStreamCallbacks]?.onheaders !== "function") return false;
    return getQuicSessionState(this).streamCallbacksSupported === 1;
  }

  /**
   * @param {object} handle
   * @param {number} direction
   */
  [kNewStream](handle, direction) {
    const inner = this.#inner;
    const stream = new QuicStream(kPrivateConstructor, handle, this, direction, false, inner.truncatedReads);

    stream.budget = kDefaultBudget;

    if (!this.#hasStreamConsumer()) {
      process.emitWarning("A new stream was received but no stream consumer callback was provided");
      const rejectedCode = getQuicSessionState(this).requestRejectedCode;
      if (getQuicSessionState(this).streamCallbacksSupported === 1) {
        stream.destroy(undefined, { code: rejectedCode });
      } else {
        stream.destroy();
      }
      return;
    }

    inner.streams.add(stream);
    if (typeof inner.onerror === "function") {
      markPromiseAsHandled(stream.closed);
    }

    const idleTimeout = this[kStreamIdleTimeout];
    if (idleTimeout > 0) {
      const timer = setTimeout(() => {
        if (!stream.destroyed) {
          stream.destroy(
            makeQuicError("ERR_QUIC_TRANSPORT_ERROR", "QUIC transport error", "transport", 0n, "stream idle timeout"),
          );
        }
      }, idleTimeout);
      if (typeof timer?.unref === "function") timer.unref();
      const clear = () => clearTimeout(timer);
      PromisePrototypeThen(stream.closed, clear, clear);
    }

    const scbs = this[kStreamCallbacks];
    if (scbs) {
      const { onheaders, ontrailers, oninfo, onwanttrailers } = scbs;
      if (onheaders) stream.onheaders = onheaders;
      if (ontrailers) stream.ontrailers = ontrailers;
      if (oninfo) stream.oninfo = oninfo;
      if (onwanttrailers) stream.onwanttrailers = onwanttrailers;
    }

    if (onSessionReceivedStreamChannel.hasSubscribers) {
      onSessionReceivedStreamChannel.publish({
        __proto__: null,
        stream,
        session: this,
        direction: direction === kStreamDirectionBidirectional ? "bidi" : "uni",
      });
    }

    const { onstream } = inner;
    if (typeof onstream === "function") {
      safeCallbackInvoke(onstream, this, stream);
    }
  }

  [kRemoveStream](stream) {
    this.#inner.streams.delete(stream);
  }

  [kInspect](depth, options) {
    if (depth < 0) {
      return "QuicSession { }";
    }
    if (beingInspected.has(this)) {
      return "[Circular]";
    }

    const opts = {
      __proto__: null,
      ...options,
      depth: options.depth == null ? null : options.depth - 1,
    };

    const { isPendingClose: closing, endpoint, path, state, stats, streams } = this.#inner;

    return `QuicSession ${inspectOnce(
      this,
      {
        closed: this.closed,
        closing,
        destroyed: this.destroyed,
        endpoint,
        path,
        state,
        stats,
        streams,
      },
      opts,
    )}`;
  }

  async [SymbolAsyncDispose]() {
    await this.close();
  }
}

interface EndpointOptions {
  address?: import("node:net").SocketAddress | string;
  addressLRUSize?: bigint | number;
  cc?: "reno" | "cubic" | "bbr";
  disableStatelessReset?: boolean;
  idleTimeout?: bigint | number;
  ipv6Only?: boolean;
  reusePort?: boolean;
  maxConnectionsPerHost?: bigint | number;
  maxConnectionsTotal?: bigint | number;
  retryRate?: number;
  retryBurst?: number;
  statelessResetRate?: number;
  statelessResetBurst?: number;
  versionNegotiationRate?: number;
  versionNegotiationBurst?: number;
  immediateCloseRate?: number;
  immediateCloseBurst?: number;
  sessionCreationRate?: number;
  sessionCreationBurst?: number;
  blockList?: import("node:net").BlockList;
  blockListPolicy?: "deny" | "allow";
  resetTokenSecret?: ArrayBufferView;
  retryTokenExpiration?: bigint | number;
  rxDiagnosticLoss?: number;
  tokenExpiration?: bigint | number;
  tokenSecret?: ArrayBufferView;
  txDiagnosticLoss?: number;
  udpReceiveBufferSize?: number;
  udpSendBufferSize?: number;
  udpTTL?: number;
  validateAddress?: boolean;
}

interface TransportParams {
  preferredAddressIpv4?: import("node:net").SocketAddress;
  preferredAddressIpv6?: import("node:net").SocketAddress;
  initialMaxStreamDataBidiLocal?: bigint | number;
  initialMaxStreamDataBidiRemote?: bigint | number;
  initialMaxStreamDataUni?: bigint | number;
  initialMaxData?: bigint | number;
  initialMaxStreamsBidi?: bigint | number;
  initialMaxStreamsUni?: bigint | number;
  maxIdleTimeout?: bigint | number;
  activeConnectionIDLimit?: bigint | number;
  ackDelayExponent?: bigint | number;
  maxAckDelay?: bigint | number;
  maxDatagramFrameSize?: bigint | number;
}

interface ApplicationOptions {
  maxHeaderPairs?: bigint | number;
  maxHeaderLength?: bigint | number;
  maxFieldSectionSize?: bigint | number;
  qpackMaxDTableCapacity?: bigint | number;
  qpackEncoderMaxDTableCapacity?: bigint | number;
  qpackBlockedStreams?: bigint | number;
  enableConnectProtocol?: boolean;
  enableDatagrams?: boolean;
}

interface IdentityOptions {
  keys: import("node:crypto").KeyObject | Array<import("node:crypto").KeyObject>;
  certs: TlsCertificateInput;
  verifyPrivateKey?: boolean;
  port?: number;
  authoritative?: boolean;
}

interface SessionOptions {
  endpoint?: EndpointOptions | QuicEndpoint;
  reuseEndpoint?: boolean;
  version?: number;
  minVersion?: number;
  preferredAddressPolicy?: "use" | "ignore" | "default";
  verifyPeer?: "strict" | "auto" | "manual";
  application?: ApplicationOptions;
  transportParams?: TransportParams;
  servername?: string;
  alpn?: string | string[];
  ciphers?: string;
  groups?: string;
  keylog?: boolean;
  verifyClient?: boolean;
  tlsTrace?: boolean;
  enableEarlyData?: boolean;
  rejectUnauthorized?: boolean;
  verifyPrivateKey?: boolean;
  keys?: import("node:crypto").KeyObject | Array<import("node:crypto").KeyObject>;
  certs?: TlsCertificateInput;
  ca?: TlsCertificateInput;
  crl?: TlsCertificateInput;
  sni?: { [key: string]: IdentityOptions };
  qlog?: boolean;
  sessionTicket?: ArrayBufferView;
  token?: ArrayBufferView;
  handshakeTimeout?: bigint | number;
  initialRtt?: bigint | number;
  keepAlive?: bigint | number;
  maxStreamWindow?: bigint | number;
  maxWindow?: bigint | number;
  maxPayloadSize?: bigint | number;
  unacknowledgedPacketThreshold?: bigint | number;
  cc?: "reno" | "cubic" | "bbr";
  datagramDropPolicy?: "drop-oldest" | "drop-newest";
  drainingPeriodMultiplier?: number;
  streamIdleTimeout?: bigint | number;
  maxDatagramSendAttempts?: number;
  onerror?: Callback;
  onstream?: Callback;
  ondatagram?: Callback;
  ondatagramstatus?: Callback;
  onpathvalidation?: Callback;
  onsessionticket?: Callback;
  onversionnegotiation?: Callback;
  onhandshake?: Callback;
  onnewtoken?: Callback;
  onearlyrejected?: Callback;
  onorigin?: Callback;
  ongoaway?: Callback;
  onkeylog?: Callback;
  onqlog?: Callback;
  onheaders?: Callback;
  ontrailers?: Callback;
  oninfo?: Callback;
  onwanttrailers?: Callback;
}

interface ProcessSessionOptions {
  forServer?: boolean;
}

interface SessionCallbacks {
  __proto__?: null;
  onapplication: Callback | undefined;
  onerror: Callback | undefined;
  onstream: Callback | undefined;
  ondatagram: Callback | undefined;
  ondatagramstatus: Callback | undefined;
  onpathvalidation: Callback | undefined;
  onsessionticket: Callback | undefined;
  onversionnegotiation: Callback | undefined;
  onhandshake: Callback | undefined;
  onnewtoken: Callback | undefined;
  onearlyrejected: Callback | undefined;
  onorigin: Callback | undefined;
  ongoaway: Callback | undefined;
  onkeylog: Callback | undefined;
  onqlog: Callback | undefined;
  onheaders: Callback | undefined;
  ontrailers: Callback | undefined;
  oninfo: Callback | undefined;
  onwanttrailers: Callback | undefined;
  streamIdleTimeout: number;
}

interface SNIContextOptions {
  replace?: boolean;
}

interface QuicEndpointInner {
  __proto__?: null;
  truncatedReads: string | undefined;
  address: import("node:net").SocketAddress | undefined;
  busy: boolean;
  isPendingClose: boolean;
  listening: boolean;
  pendingClose: PendingPromise;
  pendingError: unknown;
  sessions: Set<QuicSession>;
  state: QuicEndpointState;
  stats: QuicEndpointStats;
  onsession: Callback | undefined;
  sessionCallbacks: SessionCallbacks | undefined;
  idleTimeout?: number;
  suppressCloseChannels?: boolean;
}

class QuicEndpoint {
  #handle: EndpointHandle | undefined;
  #inner: QuicEndpointInner = {
    __proto__: null,
    address: undefined,
    busy: false,
    isPendingClose: false,
    listening: false,
    pendingClose: PromiseWithResolvers(),
    pendingError: undefined,
    sessions: new SafeSet(),
    state: undefined as unknown as QuicEndpointState,
    stats: undefined as unknown as QuicEndpointStats,
    truncatedReads: undefined,
    onsession: undefined,
    sessionCallbacks: undefined,
  };

  static {
    isQuicEndpoint = function (val): val is QuicEndpoint {
      return val != null && typeof val === "object" && #handle in val;
    };

    assertIsQuicEndpoint = function (val): asserts val is QuicEndpoint {
      if (!isQuicEndpoint(val)) {
        throw $ERR_INVALID_THIS("QuicEndpoint");
      }
    };

    getQuicEndpointState = function (endpoint) {
      assertIsQuicEndpoint(endpoint);
      return endpoint.#inner.state;
    };

    releaseEndpointSocket = function (endpoint) {
      endpoint.#handle?.releaseSocket();
    };

    assertEndpointNotClosedOrClosing = function (endpoint) {
      if (endpoint.#isClosedOrClosing) {
        throw $ERR_INVALID_STATE("Endpoint is closed");
      }
    };

    assertEndpointIsNotBusy = function (endpoint) {
      if (endpoint.#inner.state.isBusy) {
        throw $ERR_INVALID_STATE("Endpoint is busy");
      }
    };
  }

  /**
   * @param {EndpointOptions} options
   * @returns {EndpointOptions}
   */
  #processEndpointOptions(options) {
    validateObject(options, "options");
    let { address } = options;
    const {
      retryTokenExpiration,
      tokenExpiration,
      maxConnectionsPerHost,
      maxConnectionsTotal = 10_000,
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
      tokenSecret,
    } = options;

    if (blockList !== undefined) {
      if (!BlockList.isBlockList(blockList)) {
        throw $ERR_INVALID_ARG_TYPE("options.blockList", "net.BlockList", blockList);
      }
    }

    validateOneOf(blockListPolicy, "options.blockListPolicy", ["deny", "allow"]);

    for (const [name, v] of [
      ["retryTokenExpiration", retryTokenExpiration],
      ["tokenExpiration", tokenExpiration],
      ["addressLRUSize", addressLRUSize],
    ]) {
      if (v === undefined) continue;
      if (typeof v === "bigint") {
        if (v < 0n) throw $ERR_OUT_OF_RANGE(`options.${name}`, ">= 0", v);
      } else {
        validateInteger(v, `options.${name}`, 0);
      }
    }
    if (addressLRUSize === 0 || addressLRUSize === 0n) {
      throw $ERR_INVALID_ARG_VALUE("options.addressLRUSize", addressLRUSize, "must be greater than 0");
    }

    for (const [name, v] of [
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
      ["txDiagnosticLoss", txDiagnosticLoss],
    ]) {
      if (v === undefined) continue;
      if (typeof v !== "number") {
        throw $ERR_INVALID_ARG_TYPE(`options.${name}`, "number", v);
      }
      if (v < 0 || NumberIsNaN(v)) {
        throw $ERR_OUT_OF_RANGE(`options.${name}`, ">= 0", v);
      }
    }

    if (udpReceiveBufferSize !== undefined) {
      validateInteger(udpReceiveBufferSize, "options.udpReceiveBufferSize", 0);
    }
    if (udpSendBufferSize !== undefined) {
      validateInteger(udpSendBufferSize, "options.udpSendBufferSize", 0);
    }
    if (udpTTL !== undefined) {
      validateInteger(udpTTL, "options.udpTTL", 0, 255);
    }

    for (const [name, v] of [
      ["resetTokenSecret", resetTokenSecret],
      ["tokenSecret", tokenSecret],
    ]) {
      if (v === undefined) continue;
      if (!isArrayBufferView(v)) {
        throw $ERR_INVALID_ARG_TYPE(`options.${name}`, ["ArrayBufferView"], v);
      }
      if (v.byteLength !== 16) {
        throw $ERR_INVALID_ARG_VALUE(`options.${name}`, v, "must be exactly 16 bytes");
      }
    }

    if (address !== undefined && !SocketAddress.isSocketAddress(address)) {
      if (typeof address === "string") {
        address = SocketAddress.parse(address);
      } else if (typeof address === "object" && address !== null) {
        address = new SocketAddress(address);
      } else {
        throw $ERR_INVALID_ARG_TYPE("options.address", ["SocketAddress", "string"], address);
      }
    }

    // The other options are checked like in Node, and have no effect.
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
      reusePort,
    };
  }

  #newSession(handle, options) {
    const session = new QuicSession(kPrivateConstructor, handle, this, options);
    this.#inner.sessions.add(session);
    session.maxPendingDatagrams = kDefaultMaxPendingDatagrams;
    return session;
  }

  /**
   * @param {EndpointOptions} config
   */
  constructor(config: EndpointOptions = kEmptyObject) {
    const options = this.#processEndpointOptions(config);
    this.#handle = new Endpoint_(options);
    this.#handle![kOwner] = this;
    const inner = this.#inner;
    inner.stats = new QuicEndpointStats(kPrivateConstructor, this.#handle!.stats);
    inner.state = new QuicEndpointState(kPrivateConstructor, this.#handle!.state);

    const { maxConnectionsPerHost, maxConnectionsTotal } = options;
    if (maxConnectionsPerHost !== undefined) {
      this.maxConnectionsPerHost = maxConnectionsPerHost;
    }
    if (maxConnectionsTotal !== undefined) {
      this.maxConnectionsTotal = maxConnectionsTotal;
    }
    inner.idleTimeout =
      typeof options.idleTimeout === "bigint" ? Number(options.idleTimeout) : (options.idleTimeout ?? 0);

    endpointRegistry.add(this);

    if (hasObserver("quic")) {
      startPerf(this, kPerfEntry, { type: "quic", name: "QuicEndpoint" });
    }

    if (onEndpointCreatedChannel.hasSubscribers) {
      onEndpointCreatedChannel.publish({
        __proto__: null,
        endpoint: this,
        config,
      });
    }

    debug("endpoint created");
  }

  /**
   * Statistics collected while the endpoint is operational.
   * @type {QuicEndpointStats}
   */
  get stats() {
    assertIsQuicEndpoint(this);
    return this.#inner.stats;
  }

  get #isClosedOrClosing() {
    return this.destroyed || this.#inner.isPendingClose;
  }

  /**
   * When an endpoint is marked as busy, it will not accept new connections.
   * Existing connections will continue to work.
   * @type {boolean}
   */
  get busy() {
    assertIsQuicEndpoint(this);
    return this.#inner.busy;
  }

  /**
   * @type {boolean}
   */
  set busy(val) {
    assertIsQuicEndpoint(this);
    assertEndpointNotClosedOrClosing(this);
    const inner = this.#inner;
    if (!!val !== inner.busy) {
      debug("toggling endpoint busy status to ", !inner.busy);
      inner.busy = !inner.busy;
      this.#handle!.markBusy(inner.busy);
      if (onEndpointBusyChangeChannel.hasSubscribers) {
        onEndpointBusyChangeChannel.publish({
          __proto__: null,
          endpoint: this,
          busy: inner.busy,
        });
      }
    }
  }

  /**
   * Maximum concurrent connections per remote IP address.
   * 0 means unlimited. Only enforced once it is set.
   * @type {number}
   */
  get maxConnectionsPerHost() {
    assertIsQuicEndpoint(this);
    return this.#inner.state.maxConnectionsPerHost;
  }

  set maxConnectionsPerHost(val) {
    assertIsQuicEndpoint(this);
    validateInteger(val, "maxConnectionsPerHost", 0, 0xffff);
    this.#inner.state.maxConnectionsPerHost = val;
  }

  /**
   * Maximum total concurrent connections.
   * 0 means unlimited (default).
   * @type {number}
   */
  get maxConnectionsTotal() {
    assertIsQuicEndpoint(this);
    return this.#inner.state.maxConnectionsTotal;
  }

  set maxConnectionsTotal(val) {
    assertIsQuicEndpoint(this);
    validateInteger(val, "maxConnectionsTotal", 0, 0xffff);
    this.#inner.state.maxConnectionsTotal = val;
  }

  /**
   * The local address the endpoint is bound to (if any)
   * @type {SocketAddress|undefined}
   */
  get address() {
    assertIsQuicEndpoint(this);
    if (this.#isClosedOrClosing) return undefined;
    if (this.#inner.address === undefined) {
      const addr = this.#handle!.address();
      if (addr !== undefined) this.#inner.address = new InternalSocketAddress(addr);
    }
    return this.#inner.address;
  }

  /**
   * Configures the endpoint to listen for incoming connections.
   * @param {OnSessionCallback|SessionOptions} [onsession]
   * @param {SessionOptions} [options]
   */
  [kListen](onsession, options) {
    assertEndpointNotClosedOrClosing(this);
    assertEndpointIsNotBusy(this);
    const inner = this.#inner;
    if (inner.listening) {
      throw $ERR_INVALID_STATE("Endpoint is already listening");
    }
    validateObject(options, "options");
    validateFunction(onsession, "onsession");
    this.#inner.onsession = FunctionPrototypeBind(onsession, this);

    const {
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
      onapplication,
      onheaders,
      ontrailers,
      oninfo,
      onwanttrailers,
      truncatedReads,
      ...rest
    } = options;

    inner.truncatedReads = truncatedReads;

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
      onapplication,
      onheaders,
      ontrailers,
      oninfo,
      onwanttrailers,
      streamIdleTimeout:
        typeof rest.streamIdleTimeout === "bigint" ? Number(rest.streamIdleTimeout) : rest.streamIdleTimeout || 0,
    };

    this.#handle!.listen(rest);
    inner.listening = true;
    debug("endpoint listening as a server");
  }

  /**
   * Initiates a session with a remote endpoint.
   * @param {object} address
   * @param {SessionOptions} [options]
   * @returns {QuicSession}
   */
  [kConnect](address, options) {
    assertEndpointNotClosedOrClosing(this);
    assertEndpointIsNotBusy(this);
    validateObject(options, "options");
    const { sessionTicket, truncatedReads, ...rest } = options;

    debug("endpoint connecting as a client");
    const handle = this.#handle!.connect(address, rest, sessionTicket);
    if (handle === undefined) {
      throw ERR_QUIC_CONNECTION_FAILED();
    }
    const session = this.#newSession(handle, { __proto__: null, truncatedReads });
    applyCallbacks(session, options);
    const { verifyPeer } = options;
    if (verifyPeer !== undefined) {
      session[kVerifyPeer] = verifyPeer;
    }
    return session;
  }

  /**
   * Gracefully closes the endpoint. Any existing sessions will be permitted to
   * end gracefully, after which the endpoint will be closed immediately. New
   * sessions will not be accepted or created. The returned promise will be resolved
   * when closing is complete, or will be rejected if the endpoint is closed abruptly
   * due to an error.
   * @returns {Promise<void>} Returns this.closed
   */
  close() {
    assertIsQuicEndpoint(this);
    if (!this.#isClosedOrClosing) {
      debug("gracefully closing the endpoint");
      const inner = this.#inner;
      inner.isPendingClose = true;
      this.#handle!.closeGracefully();
      if (onEndpointClosingChannel.hasSubscribers && !inner.suppressCloseChannels) {
        onEndpointClosingChannel.publish({
          __proto__: null,
          endpoint: this,
          hasPendingError: inner.pendingError !== undefined,
        });
      }
    }
    return this.closed;
  }

  /**
   * Returns a promise that is resolved when the endpoint is closed or rejects
   * if the endpoint is closed abruptly due to an error. The closed property
   * is set to the same promise that is returned by the close() method.
   * @type {Promise<void>}
   */
  get closed() {
    assertIsQuicEndpoint(this);
    return this.#inner.pendingClose.promise;
  }

  /**
   * True if the endpoint is pending close.
   * @type {boolean}
   */
  get closing() {
    assertIsQuicEndpoint(this);
    return this.#inner.isPendingClose;
  }

  /** @type {boolean} */
  get listening() {
    assertIsQuicEndpoint(this);
    return this.#inner.listening;
  }

  /** @type {boolean} */
  get destroyed() {
    assertIsQuicEndpoint(this);
    return this.#handle === undefined;
  }

  /**
   * Forcefully terminates the endpoint by immediately destroying all sessions
   * after calling close. If an error is given, the closed promise will be
   * rejected with that error. If no error is given, the closed promise will
   * be resolved.
   * @param {any} [error]
   * @returns {Promise<void>} Returns this.closed
   */
  destroy(error?) {
    assertIsQuicEndpoint(this);
    debug("destroying the endpoint");
    const inner = this.#inner;
    // Node finishes a graceful close as the last session goes, so an error that comes after that is too late.
    const drained = inner.isPendingClose && inner.sessions.size === 0;
    if (error !== undefined && !drained) inner.pendingError ??= error;
    const closeOptions = errorToCloseOptions(error);
    // Node's Endpoint::Send drops packets in the closing state.
    const alreadyClosing = this.#isClosedOrClosing;
    for (const session of inner.sessions) {
      markPromiseAsHandled(session.closed);
      session.destroy(error, !alreadyClosing && session[kHandshakeCompleted] ? closeOptions : undefined);
    }
    if (!this.#isClosedOrClosing) {
      this.close();
    }
    return this.closed;
  }

  /**
   * Replace or merge SNI TLS contexts for this endpoint. Each entry
   * in the map is a host name to TLS identity options object. If
   * replace is true, the entire SNI map is replaced. Otherwise, the
   * provided entries are merged into the existing map.
   * @param {object} entries
   * @param {SNIContextOptions} [options]
   */
  setSNIContexts(entries, options: SNIContextOptions = kEmptyObject) {
    assertIsQuicEndpoint(this);
    if (this.#handle === undefined) {
      throw $ERR_INVALID_STATE("Endpoint is destroyed");
    }
    validateObject(entries, "entries");
    const { replace = false } = options;
    validateBoolean(replace, "options.replace");

    const processed = { __proto__: null };
    for (const hostname of ObjectKeys(entries)) {
      validateString(hostname, "entries key");
      const identity = processIdentityOptions(entries[hostname], `entries['${hostname}']`);
      if (identity.keys.length === 0) {
        throw $ERR_MISSING_ARGS(`entries['${hostname}'].keys`);
      }
      if (identity.certs === undefined) {
        throw $ERR_MISSING_ARGS(`entries['${hostname}'].certs`);
      }
      processed[hostname] = identity;
    }

    this.#handle!.setSNIContexts(processed, replace);
  }

  [kFinishClose](context, status) {
    if (this.#handle === undefined) return;
    debug("endpoint is finishing close", context, status);
    endpointRegistry.delete(this);
    this.#handle = undefined;
    const inner = this.#inner;
    inner.stats[kFinishClose]();
    inner.state[kFinishClose]();
    if (this[kPerfEntry] && hasObserver("quic")) {
      stopPerf(this, kPerfEntry, {
        detail: { stats: this.stats },
      });
    }
    inner.address = undefined;
    inner.busy = false;
    inner.listening = false;
    inner.isPendingClose = false;

    const sessionCount = inner.sessions.size;
    if (sessionCount > 0) {
      process.emitWarning(
        `The endpoint is closed with ${sessionCount} active sessions. ` +
          "This should not happen and indicates a bug in Node.js. Please open an " +
          "issue in the Node.js GitHub repository at https://github.com/nodejs/node " +
          "to report the problem.",
      );
    }
    inner.sessions.clear();

    const maybeCloseError = maybeGetCloseError(context, status, inner.pendingError);
    if (maybeCloseError !== undefined) {
      if (onEndpointErrorChannel.hasSubscribers) {
        onEndpointErrorChannel.publish({
          __proto__: null,
          endpoint: this,
          error: maybeCloseError,
        });
      }
      inner.pendingClose.reject!(maybeCloseError);
    } else {
      inner.pendingClose.resolve!();
    }
    if (onEndpointClosedChannel.hasSubscribers && !inner.suppressCloseChannels) {
      onEndpointClosedChannel.publish({
        __proto__: null,
        endpoint: this,
        stats: inner.stats,
      });
    }

    inner.pendingClose.resolve = undefined;
    inner.pendingClose.reject = undefined;
    inner.pendingError = undefined;
  }

  [kNewSession](handle) {
    const inner = this.#inner;
    assert(typeof inner.onsession === "function", "onsession callback not specified");
    const session = this.#newSession(handle, { __proto__: null, truncatedReads: inner.truncatedReads });
    const { sessionCallbacks } = inner;
    if (sessionCallbacks) {
      applyCallbacks(session, sessionCallbacks);
    }
    if (onEndpointServerSessionChannel.hasSubscribers) {
      onEndpointServerSessionChannel.publish({
        __proto__: null,
        endpoint: this,
        session,
        address: session.path?.remote,
      });
    }
    safeCallbackInvoke(inner.onsession, this, session);
  }

  [kRemoveSession](session) {
    const inner = this.#inner;
    inner.sessions.delete(session);
    if (inner.sessions.size !== 0 || inner.listening || this.destroyed || inner.isPendingClose) {
      return;
    }
    // Node parity: idle endpoints are unref'd, not destroyed — see test-quic-endpoint-idle-timeout.
    if (!inner.idleTimeout) {
      return;
    }
    const timer = setTimeout(() => {
      if (!this.destroyed && !inner.listening && inner.sessions.size === 0) {
        inner.suppressCloseChannels = true;
        this.destroy();
      }
    }, inner.idleTimeout * 1000);
    if (typeof timer?.unref === "function") timer.unref();
  }

  [kInspect](depth, options) {
    if (depth < 0) {
      return "QuicEndpoint { }";
    }
    if (beingInspected.has(this)) {
      return "[Circular]";
    }

    const opts = {
      __proto__: null,
      ...options,
      depth: options.depth == null ? null : options.depth - 1,
    };

    const { address, busy, isPendingClose: closing, listening, sessions, stats, state } = this.#inner;

    return `QuicEndpoint ${inspectOnce(
      this,
      {
        address,
        busy,
        closed: this.closed,
        closing,
        destroyed: this.destroyed,
        listening,
        sessions,
        stats,
        state,
      },
      opts,
    )}`;
  }

  async [SymbolAsyncDispose]() {
    await this.close();
  }
}

function findSuitableEndpoint() {
  for (const endpoint of endpointRegistry) {
    if (!endpoint.destroyed && !endpoint.closing && !endpoint.busy && !endpoint.listening) {
      return endpoint;
    }
  }
  return undefined;
}

function listEndpoints(options: { active?: boolean } = kEmptyObject) {
  validateObject(options, "options");
  const { active = true } = options;
  validateBoolean(active, "options.active");
  if (!active) {
    return ArrayFrom(endpointRegistry);
  }
  return ArrayFrom(endpointRegistry).filter(endpoint => {
    return !endpoint.destroyed && !endpoint.closing && !endpoint.busy;
  });
}

/**
 * @param {EndpointOptions|QuicEndpoint|undefined} endpoint
 * @param {boolean} reuseEndpoint
 * @param {boolean} forServer
 * @returns {QuicEndpoint}
 */
function processEndpointOption(endpoint, reuseEndpoint, forServer): QuicEndpoint {
  if (isQuicEndpoint(endpoint)) {
    return endpoint;
  }
  if (endpoint !== undefined) {
    return new QuicEndpoint(endpoint);
  }
  if (reuseEndpoint && !forServer) {
    const existing = findSuitableEndpoint();
    if (existing !== undefined) return existing;
  }
  return new QuicEndpoint();
}

/**
 * Validate and extract identity options (keys, certs) from an SNI entry.
 * CA and CRL are shared TLS options, not per-identity.
 * @param {object} identity
 * @param {string} label
 * @returns {object}
 */
interface ProcessedIdentityOptions {
  __proto__?: null;
  keys: string[];
  certs: TlsCertificateInput | undefined;
  verifyPrivateKey: boolean;
}

function processIdentityOptions(identity, label): ProcessedIdentityOptions {
  const { keys, certs, verifyPrivateKey = false } = identity;

  if (certs !== undefined) {
    const certInputs = ArrayIsArray(certs) ? certs : [certs];
    for (const cert of certInputs) {
      if (!isArrayBufferView(cert) && !isArrayBuffer(cert)) {
        throw $ERR_INVALID_ARG_TYPE(`${label}.certs`, ["ArrayBufferView", "ArrayBuffer"], cert);
      }
    }
  }

  const keyHandles = [];
  if (keys !== undefined) {
    const keyInputs = ArrayIsArray(keys) ? keys : [keys];
    for (const key of keyInputs) {
      if (isKeyObject(key)) {
        if (getKeyObjectType(key) !== "private") {
          throw $ERR_INVALID_ARG_VALUE(`${label}.keys`, key, "must be a private key");
        }
        ArrayPrototypePush(keyHandles, getKeyObjectHandle(key));
      } else {
        throw $ERR_INVALID_ARG_TYPE(`${label}.keys`, "KeyObject", key);
      }
    }
  }

  validateBoolean(verifyPrivateKey, `${label}.verifyPrivateKey`);

  return {
    __proto__: null,
    keys: keyHandles,
    certs,
    verifyPrivateKey,
  };
}

/**
 * @param {object} tls
 * @param {boolean} forServer
 * @returns {object}
 */
type TlsCertificateInput = ArrayBuffer | ArrayBufferView | Array<ArrayBuffer | ArrayBufferView>;

interface SharedTlsOptions {
  __proto__?: null;
  certificateCompression: unknown;
  servername: string | undefined;
  alpn: Buffer | undefined;
  ciphers: string | undefined;
  groups: string | undefined;
  keylog: boolean;
  verifyClient: boolean;
  rejectUnauthorized: boolean;
  enableEarlyData: boolean;
  tlsTrace: boolean;
  ca: TlsCertificateInput | undefined;
  crl: TlsCertificateInput | undefined;
}

function processTlsOptions(tls, forServer) {
  const {
    servername,
    alpn,
    ciphers = DEFAULT_CIPHERS,
    groups = DEFAULT_GROUPS,
    keylog = false,
    verifyClient = false,
    rejectUnauthorized = true,
    enableEarlyData = true,
    tlsTrace = false,
    certificateCompression,
    sni,
    keys,
    certs,
    ca,
    crl,
    verifyPrivateKey = false,
  } = tls;

  if (servername !== undefined) {
    validateString(servername, "options.servername");
  }
  if (ciphers !== undefined) {
    validateString(ciphers, "options.ciphers");
  }
  if (groups !== undefined) {
    validateString(groups, "options.groups");
  }
  validateBoolean(keylog, "options.keylog");
  validateBoolean(verifyClient, "options.verifyClient");
  validateBoolean(rejectUnauthorized, "options.rejectUnauthorized");
  validateBoolean(enableEarlyData, "options.enableEarlyData");
  validateBoolean(tlsTrace, "options.tlsTrace");

  let packedCertificateCompression = 0;
  if (certificateCompression !== undefined) {
    if (!ArrayIsArray(certificateCompression)) {
      throw $ERR_INVALID_ARG_TYPE("options.certificateCompression", "Array", certificateCompression);
    }
    if (certificateCompression.length > 3) {
      throw $ERR_INVALID_ARG_VALUE(
        "options.certificateCompression",
        certificateCompression,
        "can specify at most 3 algorithms",
      );
    }
    let packed = certificateCompression.length;
    for (let i = 0; i < certificateCompression.length; i++) {
      const algoName = certificateCompression[i];
      let id;
      if (algoName === "zlib") id = 1;
      else if (algoName === "brotli") id = 2;
      else if (algoName === "zstd") id = 3;
      else {
        throw $ERR_INVALID_ARG_VALUE(
          `options.certificateCompression[${i}]`,
          algoName,
          "must be 'zlib', 'brotli', or 'zstd'",
        );
      }
      packed |= id << (8 * (i + 1));
    }
    packedCertificateCompression = packed;
  }

  let encodedAlpn;
  if (alpn !== undefined) {
    const protocols = forServer ? (ArrayIsArray(alpn) ? alpn : [alpn]) : [alpn];
    if (!forServer) {
      validateString(alpn, "options.alpn");
    }
    if (protocols.length === 0) {
      throw $ERR_INVALID_ARG_VALUE("options.alpn", alpn, "must offer at least one protocol");
    }
    let totalLen = 0;
    for (let i = 0; i < protocols.length; i++) {
      validateString(protocols[i], `options.alpn[${i}]`);
      if (protocols[i].length === 0 || protocols[i].length > 255) {
        throw $ERR_INVALID_ARG_VALUE(`options.alpn[${i}]`, protocols[i], "must be between 1 and 255 characters");
      }
      totalLen += 1 + protocols[i].length;
    }
    const buf = Buffer.allocUnsafe(totalLen);
    let offset = 0;
    for (let i = 0; i < protocols.length; i++) {
      buf[offset++] = protocols[i].length;
      buf.write(protocols[i], offset, "ascii");
      offset += protocols[i].length;
    }
    encodedAlpn = buf;
  }

  if (ca !== undefined) {
    const caInputs = ArrayIsArray(ca) ? ca : [ca];
    for (const caCert of caInputs) {
      if (!isArrayBufferView(caCert) && !isArrayBuffer(caCert)) {
        throw $ERR_INVALID_ARG_TYPE("options.ca", ["ArrayBufferView", "ArrayBuffer"], caCert);
      }
    }
  }

  if (crl !== undefined) {
    const crlInputs = ArrayIsArray(crl) ? crl : [crl];
    for (const crlCert of crlInputs) {
      if (!isArrayBufferView(crlCert) && !isArrayBuffer(crlCert)) {
        throw $ERR_INVALID_ARG_TYPE("options.crl", ["ArrayBufferView", "ArrayBuffer"], crlCert);
      }
    }
  }

  const shared: SharedTlsOptions = {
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
    certificateCompression: packedCertificateCompression,
    ca,
    crl,
  };

  if (forServer) {
    if (sni === undefined || typeof sni !== "object") {
      throw $ERR_MISSING_ARGS("options.sni");
    }

    const sniKeys = ObjectKeys(sni);
    if (sniKeys.length === 0) {
      throw $ERR_MISSING_ARGS("options.sni");
    }

    let defaultIdentity: ProcessedIdentityOptions | Record<string, never> = {};
    if (sni["*"] !== undefined) {
      defaultIdentity = processIdentityOptions(sni["*"], "options.sni['*']");
      if (defaultIdentity.keys.length === 0) {
        throw $ERR_MISSING_ARGS("options.sni['*'].keys");
      }
      if (defaultIdentity.certs === undefined) {
        throw $ERR_MISSING_ARGS("options.sni['*'].certs");
      }
    }

    // Non-wildcard authoritative entries are advertised via an ORIGIN frame (RFC 9412).
    const sniEntries = { __proto__: null };
    const origins = [];
    for (const hostname of sniKeys) {
      if (hostname === "*") continue;
      validateString(hostname, "options.sni key");
      const identity = processIdentityOptions(sni[hostname], `options.sni['${hostname}']`);
      if (identity.keys.length === 0) {
        throw $ERR_MISSING_ARGS(`options.sni['${hostname}'].keys`);
      }
      if (identity.certs === undefined) {
        throw $ERR_MISSING_ARGS(`options.sni['${hostname}'].certs`);
      }
      const { port, authoritative } = sni[hostname];
      // A wildcard key (`*.example.com`, which match_sni serves) has no valid
      // RFC 6454 origin serialization, so it is served but never advertised.
      if (authoritative !== false && !StringPrototypeIncludes(hostname, "*")) {
        ArrayPrototypePush(origins, `https://${hostname}${port !== undefined && port !== 443 ? `:${port}` : ""}`);
      }
      sniEntries[hostname] = {
        __proto__: null,
        ...shared,
        ...identity,
        ...(port !== undefined ? { port } : {}),
        ...(authoritative !== undefined ? { authoritative } : {}),
      };
    }

    return {
      __proto__: null,
      ...shared,
      ...defaultIdentity,
      sni: sniEntries,
      ...(origins.length !== 0 ? { origins } : {}),
    };
  }

  const clientIdentity = processIdentityOptions(
    {
      keys,
      certs,
      verifyPrivateKey,
    },
    "options",
  );

  return {
    __proto__: null,
    ...shared,
    ...clientIdentity,
  };
}

/**
 * @param {'use'|'ignore'|'default'} policy
 * @returns {number}
 */
/**
 * Validate and normalize close error options for session.close() and
 * session.destroy(). Returns the options object to pass to C++.
 * @param {object} options
 * @returns {object}
 */
function validateCloseOptions(options) {
  validateObject(options, "options");
  const { code, type = "transport", reason } = options;

  if (code !== undefined) {
    if (typeof code !== "bigint" && typeof code !== "number") {
      throw $ERR_INVALID_ARG_TYPE("options.code", ["bigint", "number"], code);
    }
    if (typeof code === "number" && !NumberIsInteger(code)) {
      throw $ERR_OUT_OF_RANGE("options.code", "an integer", code);
    }
    if (code < 0 || code > kMaxQuicErrorCode) {
      throw $ERR_OUT_OF_RANGE("options.code", `>= 0 and <= ${kMaxQuicErrorCode}`, code);
    }
  }
  validateOneOf(type, "options.type", ["transport", "application"]);
  if (reason !== undefined) {
    validateString(reason, "options.reason");
  }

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

/**
 * @param {SessionOptions} options
 * @param {ProcessSessionOptions} [config]
 * @returns {SessionOptions}
 */
function processSessionOptions(options, config: ProcessSessionOptions = kEmptyObject) {
  validateObject(options, "options");
  const {
    endpoint,
    reuseEndpoint = true,
    version,
    minVersion,
    preferredAddressPolicy = "ignore",
    transportParams = kEmptyObject,
    qlog = false,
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
    truncatedReads = "error",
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
    onapplication,
    onheaders,
    ontrailers,
    oninfo,
    onwanttrailers,
  } = options;

  const { forServer = false } = config;

  if (token !== undefined) {
    if (!isArrayBufferView(token)) {
      throw $ERR_INVALID_ARG_TYPE("options.token", ["ArrayBufferView"], token);
    }
  }

  if (cc !== undefined) {
    validateOneOf(cc, "options.cc", [CC_ALGO_RENO, CC_ALGO_BBR, CC_ALGO_CUBIC]);
  }

  validateOneOf(datagramDropPolicy, "options.datagramDropPolicy", ["drop-oldest", "drop-newest"]);

  validateOneOf(verifyPeer, "options.verifyPeer", ["strict", "auto", "manual"]);

  validateOneOf(truncatedReads, "options.truncatedReads", ["error", "ignore"]);

  validateInteger(drainingPeriodMultiplier, "options.drainingPeriodMultiplier", 3, 255);

  validateInteger(maxDatagramSendAttempts, "options.maxDatagramSendAttempts", 1, 255);

  // Native code reads this copy, so each option is read from the caller's object once, and what was checked is what is used.
  const checkedTransportParams = { __proto__: null };
  // Node accepts number | bigint and rejects everything else with ERR_INVALID_ARG_TYPE.
  for (const name of [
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
    "maxDatagramFrameSize",
  ]) {
    const v = transportParams[name];
    if (v === undefined) continue;
    if (
      (typeof v !== "number" && typeof v !== "bigint") ||
      (typeof v === "number" && (v < 0 || !NumberIsInteger(v))) ||
      (typeof v === "bigint" && v < 0n) ||
      // maxDatagramFrameSize is a uint16 (RFC 9221 §3).
      (name === "maxDatagramFrameSize" && BigInt(v) > 65535n)
    ) {
      throw $ERR_INVALID_ARG_VALUE(`options.transportParams.${name}`, v, "must be a non-negative number or bigint");
    }
    checkedTransportParams[name] = v;
  }

  const { preferredAddressIpv4, preferredAddressIpv6, disableActiveMigration } = transportParams;
  if (preferredAddressIpv4 !== undefined) {
    if (!SocketAddress.isSocketAddress(preferredAddressIpv4)) {
      throw $ERR_INVALID_ARG_TYPE(
        "options.transportParams.preferredAddressIpv4",
        "SocketAddress",
        preferredAddressIpv4,
      );
    }
    if (preferredAddressIpv4.family !== "ipv4") {
      throw $ERR_INVALID_ARG_VALUE(
        "options.transportParams.preferredAddressIpv4",
        preferredAddressIpv4,
        "must be an IPv4 address",
      );
    }
  }
  if (preferredAddressIpv6 !== undefined) {
    if (!SocketAddress.isSocketAddress(preferredAddressIpv6)) {
      throw $ERR_INVALID_ARG_TYPE(
        "options.transportParams.preferredAddressIpv6",
        "SocketAddress",
        preferredAddressIpv6,
      );
    }
    if (preferredAddressIpv6.family !== "ipv6") {
      throw $ERR_INVALID_ARG_VALUE(
        "options.transportParams.preferredAddressIpv6",
        preferredAddressIpv6,
        "must be an IPv6 address",
      );
    }
  }

  // Normalize into the shape Node stores and returns from `session.applicationOptions`.
  const {
    maxHeaderPairs = 128n,
    maxHeaderLength = 16384n,
    maxFieldSectionSize = 0n,
    qpackMaxDTableCapacity = 0n,
    qpackEncoderMaxDTableCapacity = 0n,
    qpackBlockedStreams = 0n,
    enableConnectProtocol = false,
    enableDatagrams = true,
  } = application;

  const actualEndpoint = processEndpointOption(endpoint, reuseEndpoint, forServer);

  if (sessionTicket !== undefined) {
    if (!isArrayBufferView(sessionTicket)) {
      throw $ERR_INVALID_ARG_TYPE("options.sessionTicket", ["ArrayBufferView"], sessionTicket);
    }
    const tb = new DataView(sessionTicket.buffer, sessionTicket.byteOffset, sessionTicket.byteLength);
    let ok = sessionTicket.byteLength >= 16 && DataViewPrototypeGetUint32(tb, 4) === 1;
    if (ok) {
      const ticketSz = DataViewPrototypeGetUint32(tb, 8);
      ok = 12 + ticketSz + 4 <= sessionTicket.byteLength;
      if (ok) {
        const trapaSz = DataViewPrototypeGetUint32(tb, 12 + ticketSz);
        ok = 12 + ticketSz + 4 + trapaSz === sessionTicket.byteLength;
      }
    }
    if (!ok) {
      throw $ERR_INVALID_ARG_VALUE("options.sessionTicket", sessionTicket, "is not a valid session ticket");
    }
  }

  const normalizedApplication = {
    __proto__: null,
    maxHeaderPairs: BigInt(maxHeaderPairs),
    maxHeaderLength: BigInt(maxHeaderLength),
    maxFieldSectionSize: BigInt(maxFieldSectionSize),
    qpackMaxDtableCapacity: BigInt(qpackMaxDTableCapacity),
    qpackEncoderMaxDtableCapacity: BigInt(qpackEncoderMaxDTableCapacity),
    qpackBlockedStreams: BigInt(qpackBlockedStreams),
    enableConnectProtocol: !!enableConnectProtocol,
    enableDatagrams: !!enableDatagrams,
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
      verifyHostname: verifyPeer !== "manual",
    },
    verifyPeer,
    truncatedReads,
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
    onapplication,
    onheaders,
    ontrailers,
    oninfo,
    onwanttrailers,
  };
}

/**
 * @param {OnSessionCallback} callback
 * @param {SessionOptions} [options]
 * @returns {Promise<QuicEndpoint>}
 */
async function listen(callback, options: SessionOptions = kEmptyObject) {
  validateFunction(callback, "callback");
  const { endpoint, ...sessionOptions } = processSessionOptions(options, { forServer: true });
  endpoint[kListen](callback, sessionOptions);

  if (onEndpointListeningChannel.hasSubscribers) {
    onEndpointListeningChannel.publish({
      __proto__: null,
      endpoint,
      options,
    });
  }

  return endpoint;
}

/**
 * @param {string|SocketAddress} address
 * @param {SessionOptions} [options]
 * @returns {Promise<QuicSession>}
 */
async function connect(address, options: SessionOptions = kEmptyObject) {
  if (typeof address === "string") {
    address = SocketAddress.parse(address);
  }

  if (!SocketAddress.isSocketAddress(address)) {
    if (address == null || typeof address !== "object") {
      throw $ERR_INVALID_ARG_TYPE("address", ["SocketAddress", "string"], address);
    }
    address = new SocketAddress(address);
  }

  const { endpoint, ...rest } = processSessionOptions(options);

  if (onEndpointConnectChannel.hasSubscribers) {
    onEndpointConnectChannel.publish({
      __proto__: null,
      endpoint,
      address,
      options,
    });
  }

  const session = endpoint[kConnect](address, rest);

  if (onEndpointClientSessionChannel.hasSubscribers) {
    onEndpointClientSessionChannel.publish({
      __proto__: null,
      endpoint,
      session,
      address,
      options,
    });
  }

  return session;
}

ObjectDefineProperties(QuicEndpoint, {
  Stats: {
    __proto__: null,
    writable: false,
    configurable: false,
    enumerable: true,
    value: QuicEndpointStats,
  },
});
ObjectDefineProperties(QuicSession, {
  Stats: {
    __proto__: null,
    writable: false,
    configurable: false,
    enumerable: true,
    value: QuicSessionStats,
  },
});
ObjectDefineProperties(QuicStream, {
  Stats: {
    __proto__: null,
    writable: false,
    configurable: false,
    enumerable: true,
    value: QuicStreamStats,
  },
});

export default {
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
  getQuicEndpointState,
  listEndpoints,
};

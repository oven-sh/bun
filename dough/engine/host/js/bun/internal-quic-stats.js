// From Bun's src/js/internal/quic/stats by tools/port-node.ts
"use strict";
const { $ERR_ILLEGAL_CONSTRUCTOR, $ERR_INVALID_ARG_TYPE, $ERR_INVALID_THIS } = require("internal/node-natives");
var { uncurryThis } = require("internal/bun/primordials"), { isArrayBuffer } = require("util/types"), { inspect } = require("util"), JSONStringify = JSON.stringify, TypedArrayPrototypeSubarray = uncurryThis(Uint8Array.prototype.subarray), symbols = require("internal/bun/quic/symbols"), { kFinishClose, kInspect, kPrivateConstructor } = symbols, {
  IDX_STATS_ENDPOINT_CREATED_AT,
  IDX_STATS_ENDPOINT_DESTROYED_AT,
  IDX_STATS_ENDPOINT_BYTES_RECEIVED,
  IDX_STATS_ENDPOINT_BYTES_SENT,
  IDX_STATS_ENDPOINT_PACKETS_RECEIVED,
  IDX_STATS_ENDPOINT_PACKETS_SENT,
  IDX_STATS_ENDPOINT_SERVER_SESSIONS,
  IDX_STATS_ENDPOINT_CLIENT_SESSIONS,
  IDX_STATS_ENDPOINT_SERVER_BUSY_COUNT,
  IDX_STATS_ENDPOINT_RETRY_COUNT,
  IDX_STATS_ENDPOINT_RETRY_RATE_LIMITED,
  IDX_STATS_ENDPOINT_VERSION_NEGOTIATION_COUNT,
  IDX_STATS_ENDPOINT_VERSION_NEGOTIATION_RATE_LIMITED,
  IDX_STATS_ENDPOINT_STATELESS_RESET_COUNT,
  IDX_STATS_ENDPOINT_STATELESS_RESET_RATE_LIMITED,
  IDX_STATS_ENDPOINT_IMMEDIATE_CLOSE_COUNT,
  IDX_STATS_ENDPOINT_IMMEDIATE_CLOSE_RATE_LIMITED,
  IDX_STATS_ENDPOINT_SESSION_CREATION_RATE_LIMITED,
  IDX_STATS_ENDPOINT_PACKETS_BLOCKED,
  IDX_STATS_SESSION_CREATED_AT,
  IDX_STATS_SESSION_DESTROYED_AT,
  IDX_STATS_SESSION_CLOSING_AT,
  IDX_STATS_SESSION_HANDSHAKE_COMPLETED_AT,
  IDX_STATS_SESSION_HANDSHAKE_CONFIRMED_AT,
  IDX_STATS_SESSION_BYTES_RECEIVED,
  IDX_STATS_SESSION_BIDI_IN_STREAM_COUNT,
  IDX_STATS_SESSION_BIDI_OUT_STREAM_COUNT,
  IDX_STATS_SESSION_UNI_IN_STREAM_COUNT,
  IDX_STATS_SESSION_UNI_OUT_STREAM_COUNT,
  IDX_STATS_SESSION_MAX_BYTES_IN_FLIGHT,
  IDX_STATS_SESSION_BYTES_IN_FLIGHT,
  IDX_STATS_SESSION_BLOCK_COUNT,
  IDX_STATS_SESSION_CWND,
  IDX_STATS_SESSION_LATEST_RTT,
  IDX_STATS_SESSION_MIN_RTT,
  IDX_STATS_SESSION_RTTVAR,
  IDX_STATS_SESSION_SMOOTHED_RTT,
  IDX_STATS_SESSION_SSTHRESH,
  IDX_STATS_SESSION_PKT_SENT,
  IDX_STATS_SESSION_BYTES_SENT,
  IDX_STATS_SESSION_PKT_RECV,
  IDX_STATS_SESSION_BYTES_RECV,
  IDX_STATS_SESSION_PKT_LOST,
  IDX_STATS_SESSION_BYTES_LOST,
  IDX_STATS_SESSION_PING_RECV,
  IDX_STATS_SESSION_PKT_DISCARDED,
  IDX_STATS_SESSION_DATAGRAMS_RECEIVED,
  IDX_STATS_SESSION_DATAGRAMS_SENT,
  IDX_STATS_SESSION_DATAGRAMS_ACKNOWLEDGED,
  IDX_STATS_SESSION_DATAGRAMS_LOST,
  IDX_STATS_SESSION_STREAMS_IDLE_TIMED_OUT,
  IDX_STATS_STREAM_CREATED_AT,
  IDX_STATS_STREAM_OPENED_AT,
  IDX_STATS_STREAM_RECEIVED_AT,
  IDX_STATS_STREAM_ACKED_AT,
  IDX_STATS_STREAM_DESTROYED_AT,
  IDX_STATS_STREAM_BYTES_RECEIVED,
  IDX_STATS_STREAM_BYTES_SENT,
  IDX_STATS_STREAM_MAX_OFFSET,
  IDX_STATS_STREAM_MAX_OFFSET_ACK,
  IDX_STATS_STREAM_MAX_OFFSET_RECV,
  IDX_STATS_STREAM_FINAL_SIZE,
  IDX_STATS_STREAM_BYTES_ACCUMULATED,
  IDX_STATS_STREAM_MAX_BYTES_ACCUMULATED,
  IDX_STATS_STREAM_COUNT,
  IDX_STATS_SESSION_COUNT
} = require("internal/quic/binding"), kCreateDisconnected = Symbol("kCreateDisconnected"), assertIsQuicEndpointStats, assertIsQuicSessionStats, assertIsQuicStreamStats, isQuicEndpointStats, isQuicSessionStats, isQuicStreamStats;
function assertIsPrivateConstructor(privateSymbol) {
  if (privateSymbol !== kPrivateConstructor)
    throw $ERR_ILLEGAL_CONSTRUCTOR();
}

class QuicEndpointStats {
  #handle;
  #disconnected = !1;
  static {
    isQuicEndpointStats = function(val) {
      return val != null && typeof val === "object" && #handle in val;
    }, assertIsQuicEndpointStats = function(val) {
      if (!isQuicEndpointStats(val))
        throw $ERR_INVALID_THIS("QuicEndpointStats");
    };
  }
  constructor(privateSymbol, buffer) {
    if (assertIsPrivateConstructor(privateSymbol), !isArrayBuffer(buffer))
      throw $ERR_INVALID_ARG_TYPE("buffer", ["ArrayBuffer"], buffer);
    this.#handle = new BigUint64Array(buffer);
  }
  get createdAt() {
    return assertIsQuicEndpointStats(this), this.#handle[IDX_STATS_ENDPOINT_CREATED_AT];
  }
  get destroyedAt() {
    return assertIsQuicEndpointStats(this), this.#handle[IDX_STATS_ENDPOINT_DESTROYED_AT];
  }
  get bytesReceived() {
    return assertIsQuicEndpointStats(this), this.#handle[IDX_STATS_ENDPOINT_BYTES_RECEIVED];
  }
  get bytesSent() {
    return assertIsQuicEndpointStats(this), this.#handle[IDX_STATS_ENDPOINT_BYTES_SENT];
  }
  get packetsReceived() {
    return assertIsQuicEndpointStats(this), this.#handle[IDX_STATS_ENDPOINT_PACKETS_RECEIVED];
  }
  get packetsSent() {
    return assertIsQuicEndpointStats(this), this.#handle[IDX_STATS_ENDPOINT_PACKETS_SENT];
  }
  get serverSessions() {
    return assertIsQuicEndpointStats(this), this.#handle[IDX_STATS_ENDPOINT_SERVER_SESSIONS];
  }
  get clientSessions() {
    return assertIsQuicEndpointStats(this), this.#handle[IDX_STATS_ENDPOINT_CLIENT_SESSIONS];
  }
  get serverBusyCount() {
    return assertIsQuicEndpointStats(this), this.#handle[IDX_STATS_ENDPOINT_SERVER_BUSY_COUNT];
  }
  get retryCount() {
    return assertIsQuicEndpointStats(this), this.#handle[IDX_STATS_ENDPOINT_RETRY_COUNT];
  }
  get retryRateLimited() {
    return assertIsQuicEndpointStats(this), this.#handle[IDX_STATS_ENDPOINT_RETRY_RATE_LIMITED];
  }
  get versionNegotiationCount() {
    return assertIsQuicEndpointStats(this), this.#handle[IDX_STATS_ENDPOINT_VERSION_NEGOTIATION_COUNT];
  }
  get versionNegotiationRateLimited() {
    return assertIsQuicEndpointStats(this), this.#handle[IDX_STATS_ENDPOINT_VERSION_NEGOTIATION_RATE_LIMITED];
  }
  get statelessResetCount() {
    return assertIsQuicEndpointStats(this), this.#handle[IDX_STATS_ENDPOINT_STATELESS_RESET_COUNT];
  }
  get statelessResetRateLimited() {
    return assertIsQuicEndpointStats(this), this.#handle[IDX_STATS_ENDPOINT_STATELESS_RESET_RATE_LIMITED];
  }
  get immediateCloseCount() {
    return assertIsQuicEndpointStats(this), this.#handle[IDX_STATS_ENDPOINT_IMMEDIATE_CLOSE_COUNT];
  }
  get immediateCloseRateLimited() {
    return assertIsQuicEndpointStats(this), this.#handle[IDX_STATS_ENDPOINT_IMMEDIATE_CLOSE_RATE_LIMITED];
  }
  get sessionCreationRateLimited() {
    return assertIsQuicEndpointStats(this), this.#handle[IDX_STATS_ENDPOINT_SESSION_CREATION_RATE_LIMITED];
  }
  get packetsBlocked() {
    return assertIsQuicEndpointStats(this), this.#handle[IDX_STATS_ENDPOINT_PACKETS_BLOCKED];
  }
  toString() {
    return JSONStringify(this.toJSON());
  }
  toJSON() {
    assertIsQuicEndpointStats(this);
    let {
      createdAt,
      destroyedAt,
      bytesReceived,
      bytesSent,
      packetsReceived,
      packetsSent,
      serverSessions,
      clientSessions,
      serverBusyCount,
      retryCount,
      retryRateLimited,
      versionNegotiationCount,
      versionNegotiationRateLimited,
      statelessResetCount,
      statelessResetRateLimited,
      immediateCloseCount,
      immediateCloseRateLimited,
      sessionCreationRateLimited,
      packetsBlocked
    } = this;
    return {
      __proto__: null,
      connected: this.isConnected,
      createdAt: `${createdAt}`,
      destroyedAt: `${destroyedAt}`,
      bytesReceived: `${bytesReceived}`,
      bytesSent: `${bytesSent}`,
      packetsReceived: `${packetsReceived}`,
      packetsSent: `${packetsSent}`,
      serverSessions: `${serverSessions}`,
      clientSessions: `${clientSessions}`,
      serverBusyCount: `${serverBusyCount}`,
      retryCount: `${retryCount}`,
      retryRateLimited: `${retryRateLimited}`,
      versionNegotiationCount: `${versionNegotiationCount}`,
      versionNegotiationRateLimited: `${versionNegotiationRateLimited}`,
      statelessResetCount: `${statelessResetCount}`,
      statelessResetRateLimited: `${statelessResetRateLimited}`,
      immediateCloseCount: `${immediateCloseCount}`,
      immediateCloseRateLimited: `${immediateCloseRateLimited}`,
      sessionCreationRateLimited: `${sessionCreationRateLimited}`,
      packetsBlocked: `${packetsBlocked}`
    };
  }
  [kInspect](depth, options) {
    if (assertIsQuicEndpointStats(this), depth < 0)
      return "QuicEndpointStats { }";
    let opts = {
      __proto__: null,
      ...options,
      depth: options.depth == null ? null : options.depth - 1
    }, {
      createdAt,
      destroyedAt,
      bytesReceived,
      bytesSent,
      packetsReceived,
      packetsSent,
      serverSessions,
      clientSessions,
      serverBusyCount,
      retryCount,
      retryRateLimited,
      versionNegotiationCount,
      versionNegotiationRateLimited,
      statelessResetCount,
      statelessResetRateLimited,
      immediateCloseCount,
      immediateCloseRateLimited,
      sessionCreationRateLimited,
      packetsBlocked
    } = this;
    return `QuicEndpointStats ${inspect({
      connected: this.isConnected,
      createdAt,
      destroyedAt,
      bytesReceived,
      bytesSent,
      packetsReceived,
      packetsSent,
      serverSessions,
      clientSessions,
      serverBusyCount,
      retryCount,
      retryRateLimited,
      versionNegotiationCount,
      versionNegotiationRateLimited,
      statelessResetCount,
      statelessResetRateLimited,
      immediateCloseCount,
      immediateCloseRateLimited,
      sessionCreationRateLimited,
      packetsBlocked
    }, opts)}`;
  }
  get isConnected() {
    return assertIsQuicEndpointStats(this), !this.#disconnected;
  }
  [kFinishClose]() {
    this.#handle = new BigUint64Array(this.#handle), this.#disconnected = !0;
  }
}

class QuicSessionStats {
  #handle;
  #disconnected = !1;
  #offset = 0;
  static {
    isQuicSessionStats = function(val) {
      return val != null && typeof val === "object" && #handle in val;
    }, assertIsQuicSessionStats = function(val) {
      if (!isQuicSessionStats(val))
        throw $ERR_INVALID_THIS("QuicSessionStats");
    };
  }
  constructor(privateSymbol, view, byteOffset = 0) {
    if (assertIsPrivateConstructor(privateSymbol), isArrayBuffer(view))
      this.#handle = new BigUint64Array(view);
    else
      this.#handle = view;
    this.#offset = byteOffset / 8;
  }
  get createdAt() {
    return assertIsQuicSessionStats(this), this.#handle[this.#offset + IDX_STATS_SESSION_CREATED_AT];
  }
  get destroyedAt() {
    return assertIsQuicSessionStats(this), this.#handle[this.#offset + IDX_STATS_SESSION_DESTROYED_AT];
  }
  get closingAt() {
    return assertIsQuicSessionStats(this), this.#handle[this.#offset + IDX_STATS_SESSION_CLOSING_AT];
  }
  get handshakeCompletedAt() {
    return assertIsQuicSessionStats(this), this.#handle[this.#offset + IDX_STATS_SESSION_HANDSHAKE_COMPLETED_AT];
  }
  get handshakeConfirmedAt() {
    return assertIsQuicSessionStats(this), this.#handle[this.#offset + IDX_STATS_SESSION_HANDSHAKE_CONFIRMED_AT];
  }
  get bytesReceived() {
    return assertIsQuicSessionStats(this), this.#handle[this.#offset + IDX_STATS_SESSION_BYTES_RECEIVED];
  }
  get bidiInStreamCount() {
    return assertIsQuicSessionStats(this), this.#handle[this.#offset + IDX_STATS_SESSION_BIDI_IN_STREAM_COUNT];
  }
  get bidiOutStreamCount() {
    return assertIsQuicSessionStats(this), this.#handle[this.#offset + IDX_STATS_SESSION_BIDI_OUT_STREAM_COUNT];
  }
  get uniInStreamCount() {
    return assertIsQuicSessionStats(this), this.#handle[this.#offset + IDX_STATS_SESSION_UNI_IN_STREAM_COUNT];
  }
  get uniOutStreamCount() {
    return assertIsQuicSessionStats(this), this.#handle[this.#offset + IDX_STATS_SESSION_UNI_OUT_STREAM_COUNT];
  }
  get maxBytesInFlight() {
    return assertIsQuicSessionStats(this), this.#handle[this.#offset + IDX_STATS_SESSION_MAX_BYTES_IN_FLIGHT];
  }
  get bytesInFlight() {
    return assertIsQuicSessionStats(this), this.#handle[this.#offset + IDX_STATS_SESSION_BYTES_IN_FLIGHT];
  }
  get blockCount() {
    return assertIsQuicSessionStats(this), this.#handle[this.#offset + IDX_STATS_SESSION_BLOCK_COUNT];
  }
  get cwnd() {
    return assertIsQuicSessionStats(this), this.#handle[this.#offset + IDX_STATS_SESSION_CWND];
  }
  get latestRtt() {
    return assertIsQuicSessionStats(this), this.#handle[this.#offset + IDX_STATS_SESSION_LATEST_RTT];
  }
  get minRtt() {
    return assertIsQuicSessionStats(this), this.#handle[this.#offset + IDX_STATS_SESSION_MIN_RTT];
  }
  get rttVar() {
    return assertIsQuicSessionStats(this), this.#handle[this.#offset + IDX_STATS_SESSION_RTTVAR];
  }
  get smoothedRtt() {
    return assertIsQuicSessionStats(this), this.#handle[this.#offset + IDX_STATS_SESSION_SMOOTHED_RTT];
  }
  get ssthresh() {
    return assertIsQuicSessionStats(this), this.#handle[this.#offset + IDX_STATS_SESSION_SSTHRESH];
  }
  get pktSent() {
    return assertIsQuicSessionStats(this), this.#handle[this.#offset + IDX_STATS_SESSION_PKT_SENT];
  }
  get bytesSent() {
    return assertIsQuicSessionStats(this), this.#handle[this.#offset + IDX_STATS_SESSION_BYTES_SENT];
  }
  get pktRecv() {
    return assertIsQuicSessionStats(this), this.#handle[this.#offset + IDX_STATS_SESSION_PKT_RECV];
  }
  get bytesRecv() {
    return assertIsQuicSessionStats(this), this.#handle[this.#offset + IDX_STATS_SESSION_BYTES_RECV];
  }
  get pktLost() {
    return assertIsQuicSessionStats(this), this.#handle[this.#offset + IDX_STATS_SESSION_PKT_LOST];
  }
  get bytesLost() {
    return assertIsQuicSessionStats(this), this.#handle[this.#offset + IDX_STATS_SESSION_BYTES_LOST];
  }
  get pingRecv() {
    return assertIsQuicSessionStats(this), this.#handle[this.#offset + IDX_STATS_SESSION_PING_RECV];
  }
  get pktDiscarded() {
    return assertIsQuicSessionStats(this), this.#handle[this.#offset + IDX_STATS_SESSION_PKT_DISCARDED];
  }
  get datagramsReceived() {
    return assertIsQuicSessionStats(this), this.#handle[this.#offset + IDX_STATS_SESSION_DATAGRAMS_RECEIVED];
  }
  get datagramsSent() {
    return assertIsQuicSessionStats(this), this.#handle[this.#offset + IDX_STATS_SESSION_DATAGRAMS_SENT];
  }
  get datagramsAcknowledged() {
    return assertIsQuicSessionStats(this), this.#handle[this.#offset + IDX_STATS_SESSION_DATAGRAMS_ACKNOWLEDGED];
  }
  get datagramsLost() {
    return assertIsQuicSessionStats(this), this.#handle[this.#offset + IDX_STATS_SESSION_DATAGRAMS_LOST];
  }
  get streamsIdleTimedOut() {
    return assertIsQuicSessionStats(this), this.#handle[this.#offset + IDX_STATS_SESSION_STREAMS_IDLE_TIMED_OUT];
  }
  toString() {
    return JSONStringify(this.toJSON());
  }
  toJSON() {
    assertIsQuicSessionStats(this);
    let {
      createdAt,
      closingAt,
      handshakeCompletedAt,
      handshakeConfirmedAt,
      bytesReceived,
      bidiInStreamCount,
      bidiOutStreamCount,
      uniInStreamCount,
      uniOutStreamCount,
      maxBytesInFlight,
      bytesInFlight,
      blockCount,
      cwnd,
      latestRtt,
      minRtt,
      rttVar,
      smoothedRtt,
      ssthresh,
      pktSent,
      bytesSent,
      pktRecv,
      bytesRecv,
      pktLost,
      bytesLost,
      pingRecv,
      pktDiscarded,
      datagramsReceived,
      datagramsSent,
      datagramsAcknowledged,
      datagramsLost,
      streamsIdleTimedOut
    } = this;
    return {
      __proto__: null,
      connected: this.isConnected,
      createdAt: `${createdAt}`,
      closingAt: `${closingAt}`,
      handshakeCompletedAt: `${handshakeCompletedAt}`,
      handshakeConfirmedAt: `${handshakeConfirmedAt}`,
      bytesReceived: `${bytesReceived}`,
      bidiInStreamCount: `${bidiInStreamCount}`,
      bidiOutStreamCount: `${bidiOutStreamCount}`,
      uniInStreamCount: `${uniInStreamCount}`,
      uniOutStreamCount: `${uniOutStreamCount}`,
      maxBytesInFlight: `${maxBytesInFlight}`,
      bytesInFlight: `${bytesInFlight}`,
      blockCount: `${blockCount}`,
      cwnd: `${cwnd}`,
      latestRtt: `${latestRtt}`,
      minRtt: `${minRtt}`,
      rttVar: `${rttVar}`,
      smoothedRtt: `${smoothedRtt}`,
      ssthresh: `${ssthresh}`,
      pktSent: `${pktSent}`,
      bytesSent: `${bytesSent}`,
      pktRecv: `${pktRecv}`,
      bytesRecv: `${bytesRecv}`,
      pktLost: `${pktLost}`,
      bytesLost: `${bytesLost}`,
      pingRecv: `${pingRecv}`,
      pktDiscarded: `${pktDiscarded}`,
      datagramsReceived: `${datagramsReceived}`,
      datagramsSent: `${datagramsSent}`,
      datagramsAcknowledged: `${datagramsAcknowledged}`,
      datagramsLost: `${datagramsLost}`,
      streamsIdleTimedOut: `${streamsIdleTimedOut}`
    };
  }
  [kInspect](depth, options) {
    if (depth < 0)
      return "QuicSessionStats { }";
    let opts = {
      __proto__: null,
      ...options,
      depth: options.depth == null ? null : options.depth - 1
    }, {
      createdAt,
      closingAt,
      handshakeCompletedAt,
      handshakeConfirmedAt,
      bytesReceived,
      bidiInStreamCount,
      bidiOutStreamCount,
      uniInStreamCount,
      uniOutStreamCount,
      maxBytesInFlight,
      bytesInFlight,
      blockCount,
      cwnd,
      latestRtt,
      minRtt,
      rttVar,
      smoothedRtt,
      ssthresh,
      pktSent,
      bytesSent,
      pktRecv,
      bytesRecv,
      pktLost,
      bytesLost,
      pingRecv,
      pktDiscarded,
      datagramsReceived,
      datagramsSent,
      datagramsAcknowledged,
      datagramsLost,
      streamsIdleTimedOut
    } = this;
    return `QuicSessionStats ${inspect({
      connected: this.isConnected,
      createdAt,
      closingAt,
      handshakeCompletedAt,
      handshakeConfirmedAt,
      bytesReceived,
      bidiInStreamCount,
      bidiOutStreamCount,
      uniInStreamCount,
      uniOutStreamCount,
      maxBytesInFlight,
      bytesInFlight,
      blockCount,
      cwnd,
      latestRtt,
      minRtt,
      rttVar,
      smoothedRtt,
      ssthresh,
      pktSent,
      bytesSent,
      pktRecv,
      bytesRecv,
      pktLost,
      bytesLost,
      pingRecv,
      pktDiscarded,
      datagramsReceived,
      datagramsSent,
      datagramsAcknowledged,
      datagramsLost,
      streamsIdleTimedOut
    }, opts)}`;
  }
  get isConnected() {
    return !this.#disconnected;
  }
  [kFinishClose]() {
    let view = TypedArrayPrototypeSubarray(this.#handle, this.#offset, this.#offset + IDX_STATS_SESSION_COUNT);
    this.#handle = new BigUint64Array(view), this.#offset = 0, this.#disconnected = !0;
  }
}

class QuicStreamStats {
  #handle;
  #offset = 0;
  #disconnected = !1;
  static {
    isQuicStreamStats = function(val) {
      return val != null && typeof val === "object" && #handle in val;
    }, assertIsQuicStreamStats = function(val) {
      if (!isQuicStreamStats(val))
        throw $ERR_INVALID_THIS("QuicStreamStats");
    };
  }
  constructor(privateSymbol, view, byteOffset = 0) {
    if (assertIsPrivateConstructor(privateSymbol), isArrayBuffer(view))
      this.#handle = new BigUint64Array(view);
    else
      this.#handle = view;
    this.#offset = byteOffset / 8;
  }
  get createdAt() {
    return assertIsQuicStreamStats(this), this.#handle[this.#offset + IDX_STATS_STREAM_CREATED_AT];
  }
  get openedAt() {
    return assertIsQuicStreamStats(this), this.#handle[this.#offset + IDX_STATS_STREAM_OPENED_AT];
  }
  get receivedAt() {
    return assertIsQuicStreamStats(this), this.#handle[this.#offset + IDX_STATS_STREAM_RECEIVED_AT];
  }
  get ackedAt() {
    return assertIsQuicStreamStats(this), this.#handle[this.#offset + IDX_STATS_STREAM_ACKED_AT];
  }
  get destroyedAt() {
    return assertIsQuicStreamStats(this), this.#handle[this.#offset + IDX_STATS_STREAM_DESTROYED_AT];
  }
  get bytesReceived() {
    return assertIsQuicStreamStats(this), this.#handle[this.#offset + IDX_STATS_STREAM_BYTES_RECEIVED];
  }
  get bytesSent() {
    return assertIsQuicStreamStats(this), this.#handle[this.#offset + IDX_STATS_STREAM_BYTES_SENT];
  }
  get maxOffset() {
    return assertIsQuicStreamStats(this), this.#handle[this.#offset + IDX_STATS_STREAM_MAX_OFFSET];
  }
  get maxOffsetAcknowledged() {
    return assertIsQuicStreamStats(this), this.#handle[this.#offset + IDX_STATS_STREAM_MAX_OFFSET_ACK];
  }
  get maxOffsetReceived() {
    return assertIsQuicStreamStats(this), this.#handle[this.#offset + IDX_STATS_STREAM_MAX_OFFSET_RECV];
  }
  get finalSize() {
    return assertIsQuicStreamStats(this), this.#handle[this.#offset + IDX_STATS_STREAM_FINAL_SIZE];
  }
  get bytesAccumulated() {
    return assertIsQuicStreamStats(this), this.#handle[this.#offset + IDX_STATS_STREAM_BYTES_ACCUMULATED];
  }
  get maxBytesAccumulated() {
    return assertIsQuicStreamStats(this), this.#handle[this.#offset + IDX_STATS_STREAM_MAX_BYTES_ACCUMULATED];
  }
  toString() {
    return JSONStringify(this.toJSON());
  }
  toJSON() {
    assertIsQuicStreamStats(this);
    let {
      createdAt,
      openedAt,
      receivedAt,
      ackedAt,
      destroyedAt,
      bytesReceived,
      bytesSent,
      maxOffset,
      maxOffsetAcknowledged,
      maxOffsetReceived,
      finalSize,
      bytesAccumulated,
      maxBytesAccumulated
    } = this;
    return {
      __proto__: null,
      connected: this.isConnected,
      createdAt: `${createdAt}`,
      openedAt: `${openedAt}`,
      receivedAt: `${receivedAt}`,
      ackedAt: `${ackedAt}`,
      destroyedAt: `${destroyedAt}`,
      bytesReceived: `${bytesReceived}`,
      bytesSent: `${bytesSent}`,
      maxOffset: `${maxOffset}`,
      maxOffsetAcknowledged: `${maxOffsetAcknowledged}`,
      maxOffsetReceived: `${maxOffsetReceived}`,
      finalSize: `${finalSize}`,
      bytesAccumulated: `${bytesAccumulated}`,
      maxBytesAccumulated: `${maxBytesAccumulated}`
    };
  }
  [kInspect](depth, options) {
    if (depth < 0)
      return "QuicStreamStats { }";
    let opts = {
      __proto__: null,
      ...options,
      depth: options.depth == null ? null : options.depth - 1
    }, {
      createdAt,
      openedAt,
      receivedAt,
      ackedAt,
      destroyedAt,
      bytesReceived,
      bytesSent,
      maxOffset,
      maxOffsetAcknowledged,
      maxOffsetReceived,
      finalSize,
      bytesAccumulated,
      maxBytesAccumulated
    } = this;
    return `QuicStreamStats ${inspect({
      connected: this.isConnected,
      createdAt,
      openedAt,
      receivedAt,
      ackedAt,
      destroyedAt,
      bytesReceived,
      bytesSent,
      maxOffset,
      maxOffsetAcknowledged,
      maxOffsetReceived,
      finalSize,
      bytesAccumulated,
      maxBytesAccumulated
    }, opts)}`;
  }
  get isConnected() {
    return !this.#disconnected;
  }
  [kFinishClose]() {
    let view = TypedArrayPrototypeSubarray(this.#handle, this.#offset, this.#offset + IDX_STATS_STREAM_COUNT);
    this.#handle = new BigUint64Array(view), this.#offset = 0, this.#disconnected = !0;
  }
  static [kCreateDisconnected]() {
    let count = IDX_STATS_STREAM_COUNT, stats = new QuicStreamStats(kPrivateConstructor, new BigUint64Array(count), 0);
    return stats.#disconnected = !0, stats;
  }
}
var in_default = {
  QuicEndpointStats,
  QuicSessionStats,
  QuicStreamStats,
  kCreateDisconnected
};
module.exports = in_default;

// From src/js/internal/quic/stats.ts:
// Ported from Node.js lib/internal/quic/stats.js (v26.3.0).

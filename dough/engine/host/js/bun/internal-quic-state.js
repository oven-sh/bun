// From Bun's src/js/internal/quic/state by tools/port-node.ts
"use strict";
const { $ERR_ILLEGAL_CONSTRUCTOR, $ERR_INVALID_ARG_TYPE } = require("internal/node-natives");
var { uncurryThis } = require("internal/bun/primordials"), { isArrayBuffer } = require("util/types"), { inspect } = require("util"), JSONStringify = JSON.stringify, DataViewPrototypeGetBigInt64 = uncurryThis(DataView.prototype.getBigInt64), DataViewPrototypeGetBigUint64 = uncurryThis(DataView.prototype.getBigUint64), DataViewPrototypeGetUint16 = uncurryThis(DataView.prototype.getUint16), DataViewPrototypeGetUint32 = uncurryThis(DataView.prototype.getUint32), DataViewPrototypeGetUint8 = uncurryThis(DataView.prototype.getUint8), DataViewPrototypeSetUint16 = uncurryThis(DataView.prototype.setUint16), DataViewPrototypeSetUint32 = uncurryThis(DataView.prototype.setUint32), DataViewPrototypeSetUint8 = uncurryThis(DataView.prototype.setUint8), kIsLittleEndian = require("os").endianness() === "LE", symbols = require("internal/bun/quic/symbols"), { kFinishClose, kInspect, kPrivateConstructor } = symbols, {
  IDX_STATE_SESSION_LISTENER_FLAGS,
  IDX_STATE_SESSION_CLOSING,
  IDX_STATE_SESSION_GRACEFUL_CLOSE,
  IDX_STATE_SESSION_SILENT_CLOSE,
  IDX_STATE_SESSION_STATELESS_RESET,
  IDX_STATE_SESSION_HANDSHAKE_COMPLETED,
  IDX_STATE_SESSION_HANDSHAKE_CONFIRMED,
  IDX_STATE_SESSION_STREAM_OPEN_ALLOWED,
  IDX_STATE_SESSION_PRIORITY_SUPPORTED,
  IDX_STATE_SESSION_HEADERS_SUPPORTED,
  IDX_STATE_SESSION_WRAPPED,
  IDX_STATE_SESSION_APPLICATION_TYPE,
  IDX_STATE_SESSION_NO_ERROR_CODE,
  IDX_STATE_SESSION_INTERNAL_ERROR_CODE,
  IDX_STATE_SESSION_MAX_DATAGRAM_SIZE,
  IDX_STATE_SESSION_LAST_DATAGRAM_ID,
  IDX_STATE_SESSION_MAX_PENDING_DATAGRAMS,
  IDX_STATE_ENDPOINT_BOUND,
  IDX_STATE_ENDPOINT_RECEIVING,
  IDX_STATE_ENDPOINT_LISTENING,
  IDX_STATE_ENDPOINT_CLOSING,
  IDX_STATE_ENDPOINT_BUSY,
  IDX_STATE_ENDPOINT_MAX_CONNECTIONS_PER_HOST,
  IDX_STATE_ENDPOINT_MAX_CONNECTIONS_TOTAL,
  IDX_STATE_ENDPOINT_PENDING_CALLBACKS,
  IDX_STATE_STREAM_ID,
  IDX_STATE_STREAM_PENDING,
  IDX_STATE_STREAM_FIN_SENT,
  IDX_STATE_STREAM_FIN_RECEIVED,
  IDX_STATE_STREAM_READ_ENDED,
  IDX_STATE_STREAM_WRITE_ENDED,
  IDX_STATE_STREAM_RESET,
  IDX_STATE_STREAM_HAS_OUTBOUND,
  IDX_STATE_STREAM_HAS_READER,
  IDX_STATE_STREAM_WANTS_BLOCK,
  IDX_STATE_STREAM_WANTS_HEADERS,
  IDX_STATE_STREAM_WANTS_RESET,
  IDX_STATE_STREAM_WANTS_TRAILERS,
  IDX_STATE_STREAM_WANTS_STOP_SENDING,
  IDX_STATE_STREAM_RECEIVED_EARLY_DATA,
  IDX_STATE_STREAM_WRITE_DESIRED_SIZE,
  IDX_STATE_STREAM_HIGH_WATER_MARK,
  IDX_STATE_STREAM_RESET_CODE
} = require("internal/quic/binding"), kEmptyObject = { __proto__: null };

class QuicEndpointState {
  #handle;
  #hasMaxConnectionsPerHost = !1;
  constructor(privateSymbol, buffer) {
    if (privateSymbol !== kPrivateConstructor)
      throw $ERR_ILLEGAL_CONSTRUCTOR();
    if (!isArrayBuffer(buffer))
      throw $ERR_INVALID_ARG_TYPE("buffer", ["ArrayBuffer"], buffer);
    this.#handle = new DataView(buffer);
  }
  get isBound() {
    let handle = this.#handle;
    if (handle === void 0)
      return;
    return DataViewPrototypeGetUint8(handle, IDX_STATE_ENDPOINT_BOUND) !== 0;
  }
  get isReceiving() {
    let handle = this.#handle;
    if (handle === void 0)
      return;
    return DataViewPrototypeGetUint8(handle, IDX_STATE_ENDPOINT_RECEIVING) !== 0;
  }
  get isListening() {
    let handle = this.#handle;
    if (handle === void 0)
      return;
    return DataViewPrototypeGetUint8(handle, IDX_STATE_ENDPOINT_LISTENING) !== 0;
  }
  get isClosing() {
    let handle = this.#handle;
    if (handle === void 0)
      return;
    return DataViewPrototypeGetUint8(handle, IDX_STATE_ENDPOINT_CLOSING) !== 0;
  }
  get isBusy() {
    let handle = this.#handle;
    if (handle === void 0)
      return;
    return DataViewPrototypeGetUint8(handle, IDX_STATE_ENDPOINT_BUSY) !== 0;
  }
  get maxConnectionsPerHost() {
    let handle = this.#handle;
    if (handle === void 0)
      return;
    if (!this.#hasMaxConnectionsPerHost)
      return 100;
    return DataViewPrototypeGetUint16(handle, IDX_STATE_ENDPOINT_MAX_CONNECTIONS_PER_HOST, kIsLittleEndian);
  }
  set maxConnectionsPerHost(val) {
    let handle = this.#handle;
    if (handle === void 0)
      return;
    this.#hasMaxConnectionsPerHost = !0, DataViewPrototypeSetUint16(handle, IDX_STATE_ENDPOINT_MAX_CONNECTIONS_PER_HOST, val, kIsLittleEndian);
  }
  get maxConnectionsTotal() {
    let handle = this.#handle;
    if (handle === void 0)
      return;
    return DataViewPrototypeGetUint16(handle, IDX_STATE_ENDPOINT_MAX_CONNECTIONS_TOTAL, kIsLittleEndian);
  }
  set maxConnectionsTotal(val) {
    let handle = this.#handle;
    if (handle === void 0)
      return;
    DataViewPrototypeSetUint16(handle, IDX_STATE_ENDPOINT_MAX_CONNECTIONS_TOTAL, val, kIsLittleEndian);
  }
  get pendingCallbacks() {
    let handle = this.#handle;
    if (handle === void 0)
      return;
    return DataViewPrototypeGetBigUint64(handle, IDX_STATE_ENDPOINT_PENDING_CALLBACKS, kIsLittleEndian);
  }
  toString() {
    return JSONStringify(this.toJSON());
  }
  toJSON() {
    if (this.#handle === void 0)
      return kEmptyObject;
    let {
      isBound,
      isReceiving,
      isListening,
      isClosing,
      isBusy,
      maxConnectionsPerHost,
      maxConnectionsTotal,
      pendingCallbacks
    } = this;
    return {
      __proto__: null,
      isBound,
      isReceiving,
      isListening,
      isClosing,
      isBusy,
      maxConnectionsPerHost,
      maxConnectionsTotal,
      pendingCallbacks: Number(pendingCallbacks)
    };
  }
  [kInspect](depth, options) {
    if (this.#handle === void 0)
      return "QuicEndpointState { <Closed> }";
    if (depth < 0)
      return "QuicEndpointState { }";
    let opts = {
      __proto__: null,
      ...options,
      depth: options.depth == null ? null : options.depth - 1
    }, {
      isBound,
      isReceiving,
      isListening,
      isClosing,
      isBusy,
      maxConnectionsPerHost,
      maxConnectionsTotal,
      pendingCallbacks
    } = this;
    return `QuicEndpointState ${inspect({
      isBound,
      isReceiving,
      isListening,
      isClosing,
      isBusy,
      maxConnectionsPerHost,
      maxConnectionsTotal,
      pendingCallbacks
    }, opts)}`;
  }
  [kFinishClose]() {
    this.#handle = void 0;
  }
}

class QuicSessionState {
  #handle;
  #offset = 0;
  constructor(privateSymbol, view, byteOffset = 0) {
    if (privateSymbol !== kPrivateConstructor)
      throw $ERR_ILLEGAL_CONSTRUCTOR();
    if (isArrayBuffer(view))
      this.#handle = new DataView(view);
    else
      this.#handle = view;
    this.#offset = byteOffset;
  }
  static #LISTENER_PATH_VALIDATION = 1;
  static #LISTENER_DATAGRAM = 2;
  static #LISTENER_DATAGRAM_STATUS = 4;
  static #LISTENER_SESSION_TICKET = 8;
  static #LISTENER_NEW_TOKEN = 16;
  static #LISTENER_ORIGIN = 32;
  #getListenerFlag(flag) {
    let handle = this.#handle;
    if (handle === void 0)
      return;
    return (DataViewPrototypeGetUint32(handle, this.#offset + IDX_STATE_SESSION_LISTENER_FLAGS, kIsLittleEndian) & flag) !== 0;
  }
  #setListenerFlag(flag, val) {
    let handle = this.#handle;
    if (handle === void 0)
      return;
    let current = DataViewPrototypeGetUint32(handle, this.#offset + IDX_STATE_SESSION_LISTENER_FLAGS, kIsLittleEndian);
    DataViewPrototypeSetUint32(handle, this.#offset + IDX_STATE_SESSION_LISTENER_FLAGS, val ? current | flag : current & ~flag, kIsLittleEndian);
  }
  get hasPathValidationListener() {
    return this.#getListenerFlag(QuicSessionState.#LISTENER_PATH_VALIDATION);
  }
  set hasPathValidationListener(val) {
    this.#setListenerFlag(QuicSessionState.#LISTENER_PATH_VALIDATION, val);
  }
  get hasDatagramListener() {
    return this.#getListenerFlag(QuicSessionState.#LISTENER_DATAGRAM);
  }
  set hasDatagramListener(val) {
    this.#setListenerFlag(QuicSessionState.#LISTENER_DATAGRAM, val);
  }
  get hasDatagramStatusListener() {
    return this.#getListenerFlag(QuicSessionState.#LISTENER_DATAGRAM_STATUS);
  }
  set hasDatagramStatusListener(val) {
    this.#setListenerFlag(QuicSessionState.#LISTENER_DATAGRAM_STATUS, val);
  }
  get hasSessionTicketListener() {
    return this.#getListenerFlag(QuicSessionState.#LISTENER_SESSION_TICKET);
  }
  set hasSessionTicketListener(val) {
    this.#setListenerFlag(QuicSessionState.#LISTENER_SESSION_TICKET, val);
  }
  get hasNewTokenListener() {
    return this.#getListenerFlag(QuicSessionState.#LISTENER_NEW_TOKEN);
  }
  set hasNewTokenListener(val) {
    this.#setListenerFlag(QuicSessionState.#LISTENER_NEW_TOKEN, val);
  }
  get hasOriginListener() {
    return this.#getListenerFlag(QuicSessionState.#LISTENER_ORIGIN);
  }
  set hasOriginListener(val) {
    this.#setListenerFlag(QuicSessionState.#LISTENER_ORIGIN, val);
  }
  get isClosing() {
    let handle = this.#handle;
    if (handle === void 0)
      return;
    return DataViewPrototypeGetUint8(handle, this.#offset + IDX_STATE_SESSION_CLOSING) !== 0;
  }
  get isGracefulClose() {
    let handle = this.#handle;
    if (handle === void 0)
      return;
    return DataViewPrototypeGetUint8(handle, this.#offset + IDX_STATE_SESSION_GRACEFUL_CLOSE) !== 0;
  }
  get isSilentClose() {
    let handle = this.#handle;
    if (handle === void 0)
      return;
    return DataViewPrototypeGetUint8(handle, this.#offset + IDX_STATE_SESSION_SILENT_CLOSE) !== 0;
  }
  get isStatelessReset() {
    let handle = this.#handle;
    if (handle === void 0)
      return;
    return DataViewPrototypeGetUint8(handle, this.#offset + IDX_STATE_SESSION_STATELESS_RESET) !== 0;
  }
  get isHandshakeCompleted() {
    let handle = this.#handle;
    if (handle === void 0)
      return;
    return DataViewPrototypeGetUint8(handle, this.#offset + IDX_STATE_SESSION_HANDSHAKE_COMPLETED) !== 0;
  }
  get isHandshakeConfirmed() {
    let handle = this.#handle;
    if (handle === void 0)
      return;
    return DataViewPrototypeGetUint8(handle, this.#offset + IDX_STATE_SESSION_HANDSHAKE_CONFIRMED) !== 0;
  }
  get isStreamOpenAllowed() {
    let handle = this.#handle;
    if (handle === void 0)
      return;
    return DataViewPrototypeGetUint8(handle, this.#offset + IDX_STATE_SESSION_STREAM_OPEN_ALLOWED) !== 0;
  }
  get isPrioritySupported() {
    let handle = this.#handle;
    if (handle === void 0)
      return;
    return DataViewPrototypeGetUint8(handle, this.#offset + IDX_STATE_SESSION_PRIORITY_SUPPORTED) !== 0;
  }
  get headersSupported() {
    let handle = this.#handle;
    if (handle === void 0)
      return;
    return DataViewPrototypeGetUint8(handle, this.#offset + IDX_STATE_SESSION_HEADERS_SUPPORTED);
  }
  get isWrapped() {
    let handle = this.#handle;
    if (handle === void 0)
      return;
    return DataViewPrototypeGetUint8(handle, this.#offset + IDX_STATE_SESSION_WRAPPED) !== 0;
  }
  get applicationType() {
    let handle = this.#handle;
    if (handle === void 0)
      return;
    return DataViewPrototypeGetUint8(handle, this.#offset + IDX_STATE_SESSION_APPLICATION_TYPE);
  }
  get noErrorCode() {
    let handle = this.#handle;
    if (handle === void 0)
      return;
    return DataViewPrototypeGetBigUint64(handle, this.#offset + IDX_STATE_SESSION_NO_ERROR_CODE, kIsLittleEndian);
  }
  get internalErrorCode() {
    let handle = this.#handle;
    if (handle === void 0)
      return;
    return DataViewPrototypeGetBigUint64(handle, this.#offset + IDX_STATE_SESSION_INTERNAL_ERROR_CODE, kIsLittleEndian);
  }
  get maxDatagramSize() {
    let handle = this.#handle;
    if (handle === void 0)
      return;
    return DataViewPrototypeGetUint16(handle, this.#offset + IDX_STATE_SESSION_MAX_DATAGRAM_SIZE, kIsLittleEndian);
  }
  get lastDatagramId() {
    let handle = this.#handle;
    if (handle === void 0)
      return;
    return DataViewPrototypeGetBigUint64(handle, this.#offset + IDX_STATE_SESSION_LAST_DATAGRAM_ID, kIsLittleEndian);
  }
  get maxPendingDatagrams() {
    let handle = this.#handle;
    if (handle === void 0)
      return;
    return DataViewPrototypeGetUint16(handle, this.#offset + IDX_STATE_SESSION_MAX_PENDING_DATAGRAMS, kIsLittleEndian);
  }
  set maxPendingDatagrams(val) {
    let handle = this.#handle;
    if (handle === void 0)
      return;
    DataViewPrototypeSetUint16(handle, this.#offset + IDX_STATE_SESSION_MAX_PENDING_DATAGRAMS, val, kIsLittleEndian);
  }
  toString() {
    return JSONStringify(this.toJSON());
  }
  toJSON() {
    if (this.#handle === void 0)
      return kEmptyObject;
    let {
      hasPathValidationListener,
      hasDatagramListener,
      hasDatagramStatusListener,
      hasSessionTicketListener,
      hasNewTokenListener,
      hasOriginListener,
      isClosing,
      isGracefulClose,
      isSilentClose,
      isStatelessReset,
      isHandshakeCompleted,
      isHandshakeConfirmed,
      isStreamOpenAllowed,
      isPrioritySupported,
      headersSupported,
      isWrapped,
      applicationType,
      noErrorCode,
      internalErrorCode,
      maxDatagramSize,
      lastDatagramId,
      maxPendingDatagrams
    } = this;
    return {
      __proto__: null,
      hasPathValidationListener,
      hasDatagramListener,
      hasDatagramStatusListener,
      hasSessionTicketListener,
      hasNewTokenListener,
      hasOriginListener,
      isClosing,
      isGracefulClose,
      isSilentClose,
      isStatelessReset,
      isHandshakeCompleted,
      isHandshakeConfirmed,
      isStreamOpenAllowed,
      isPrioritySupported,
      headersSupported,
      isWrapped,
      applicationType,
      noErrorCode: `${noErrorCode}`,
      internalErrorCode: `${internalErrorCode}`,
      maxDatagramSize: `${maxDatagramSize}`,
      lastDatagramId: `${lastDatagramId}`,
      maxPendingDatagrams
    };
  }
  [kInspect](depth, options) {
    if (this.#handle === void 0)
      return "QuicSessionState { <Closed> }";
    if (depth < 0)
      return "QuicSessionState { }";
    let opts = {
      __proto__: null,
      ...options,
      depth: options.depth == null ? null : options.depth - 1
    }, {
      hasPathValidationListener,
      hasDatagramListener,
      hasDatagramStatusListener,
      hasSessionTicketListener,
      hasNewTokenListener,
      hasOriginListener,
      isClosing,
      isGracefulClose,
      isSilentClose,
      isStatelessReset,
      isHandshakeCompleted,
      isHandshakeConfirmed,
      isStreamOpenAllowed,
      isPrioritySupported,
      headersSupported,
      isWrapped,
      applicationType,
      noErrorCode,
      internalErrorCode,
      maxDatagramSize,
      lastDatagramId,
      maxPendingDatagrams
    } = this;
    return `QuicSessionState ${inspect({
      hasPathValidationListener,
      hasDatagramListener,
      hasDatagramStatusListener,
      hasSessionTicketListener,
      hasNewTokenListener,
      hasOriginListener,
      isClosing,
      isGracefulClose,
      isSilentClose,
      isStatelessReset,
      isHandshakeCompleted,
      isHandshakeConfirmed,
      isStreamOpenAllowed,
      isPrioritySupported,
      headersSupported,
      isWrapped,
      applicationType,
      noErrorCode,
      internalErrorCode,
      maxDatagramSize,
      lastDatagramId,
      maxPendingDatagrams
    }, opts)}`;
  }
  [kFinishClose]() {
    this.#handle = void 0;
  }
}

class QuicStreamState {
  #handle;
  #offset = 0;
  #id = void 0;
  constructor(privateSymbol, view, byteOffset = 0) {
    if (privateSymbol !== kPrivateConstructor)
      throw $ERR_ILLEGAL_CONSTRUCTOR();
    if (isArrayBuffer(view))
      this.#handle = new DataView(view);
    else
      this.#handle = view;
    this.#offset = byteOffset;
  }
  get id() {
    let handle = this.#handle;
    if (handle === void 0)
      return this.#id;
    return DataViewPrototypeGetBigInt64(handle, this.#offset + IDX_STATE_STREAM_ID, kIsLittleEndian);
  }
  get pending() {
    let handle = this.#handle;
    if (handle === void 0)
      return;
    return DataViewPrototypeGetUint8(handle, this.#offset + IDX_STATE_STREAM_PENDING) !== 0;
  }
  get finSent() {
    let handle = this.#handle;
    if (handle === void 0)
      return;
    return DataViewPrototypeGetUint8(handle, this.#offset + IDX_STATE_STREAM_FIN_SENT) !== 0;
  }
  get finReceived() {
    let handle = this.#handle;
    if (handle === void 0)
      return;
    return DataViewPrototypeGetUint8(handle, this.#offset + IDX_STATE_STREAM_FIN_RECEIVED) !== 0;
  }
  get readEnded() {
    let handle = this.#handle;
    if (handle === void 0)
      return;
    return DataViewPrototypeGetUint8(handle, this.#offset + IDX_STATE_STREAM_READ_ENDED) !== 0;
  }
  get writeEnded() {
    let handle = this.#handle;
    if (handle === void 0)
      return;
    return DataViewPrototypeGetUint8(handle, this.#offset + IDX_STATE_STREAM_WRITE_ENDED) !== 0;
  }
  get reset() {
    let handle = this.#handle;
    if (handle === void 0)
      return;
    return DataViewPrototypeGetUint8(handle, this.#offset + IDX_STATE_STREAM_RESET) !== 0;
  }
  get hasOutbound() {
    let handle = this.#handle;
    if (handle === void 0)
      return;
    return DataViewPrototypeGetUint8(handle, this.#offset + IDX_STATE_STREAM_HAS_OUTBOUND) !== 0;
  }
  get hasReader() {
    let handle = this.#handle;
    if (handle === void 0)
      return;
    return DataViewPrototypeGetUint8(handle, this.#offset + IDX_STATE_STREAM_HAS_READER) !== 0;
  }
  get wantsBlock() {
    let handle = this.#handle;
    if (handle === void 0)
      return;
    return DataViewPrototypeGetUint8(handle, this.#offset + IDX_STATE_STREAM_WANTS_BLOCK) !== 0;
  }
  set wantsBlock(val) {
    let handle = this.#handle;
    if (handle === void 0)
      return;
    DataViewPrototypeSetUint8(handle, this.#offset + IDX_STATE_STREAM_WANTS_BLOCK, val ? 1 : 0);
  }
  get wantsHeaders() {
    let handle = this.#handle;
    if (handle === void 0)
      return;
    return DataViewPrototypeGetUint8(handle, this.#offset + IDX_STATE_STREAM_WANTS_HEADERS) !== 0;
  }
  set wantsHeaders(val) {
    let handle = this.#handle;
    if (handle === void 0)
      return;
    DataViewPrototypeSetUint8(handle, this.#offset + IDX_STATE_STREAM_WANTS_HEADERS, val ? 1 : 0);
  }
  get wantsReset() {
    let handle = this.#handle;
    if (handle === void 0)
      return;
    return DataViewPrototypeGetUint8(handle, this.#offset + IDX_STATE_STREAM_WANTS_RESET) !== 0;
  }
  set wantsReset(val) {
    let handle = this.#handle;
    if (handle === void 0)
      return;
    DataViewPrototypeSetUint8(handle, this.#offset + IDX_STATE_STREAM_WANTS_RESET, val ? 1 : 0);
  }
  get wantsTrailers() {
    let handle = this.#handle;
    if (handle === void 0)
      return;
    return DataViewPrototypeGetUint8(handle, this.#offset + IDX_STATE_STREAM_WANTS_TRAILERS) !== 0;
  }
  set wantsTrailers(val) {
    let handle = this.#handle;
    if (handle === void 0)
      return;
    DataViewPrototypeSetUint8(handle, this.#offset + IDX_STATE_STREAM_WANTS_TRAILERS, val ? 1 : 0);
  }
  get wantsStopSending() {
    let handle = this.#handle;
    if (handle === void 0)
      return;
    return DataViewPrototypeGetUint8(handle, this.#offset + IDX_STATE_STREAM_WANTS_STOP_SENDING) !== 0;
  }
  set wantsStopSending(val) {
    let handle = this.#handle;
    if (handle === void 0)
      return;
    DataViewPrototypeSetUint8(handle, this.#offset + IDX_STATE_STREAM_WANTS_STOP_SENDING, val ? 1 : 0);
  }
  get early() {
    let handle = this.#handle;
    if (handle === void 0)
      return;
    return DataViewPrototypeGetUint8(handle, this.#offset + IDX_STATE_STREAM_RECEIVED_EARLY_DATA) !== 0;
  }
  get resetCode() {
    let handle = this.#handle;
    if (handle === void 0)
      return;
    return DataViewPrototypeGetBigUint64(handle, this.#offset + IDX_STATE_STREAM_RESET_CODE, kIsLittleEndian);
  }
  get writeDesiredSize() {
    let handle = this.#handle;
    if (handle === void 0)
      return;
    return DataViewPrototypeGetUint32(handle, this.#offset + IDX_STATE_STREAM_WRITE_DESIRED_SIZE, kIsLittleEndian);
  }
  set writeDesiredSize(val) {
    let handle = this.#handle;
    if (handle === void 0)
      return;
    DataViewPrototypeSetUint32(handle, this.#offset + IDX_STATE_STREAM_WRITE_DESIRED_SIZE, val, kIsLittleEndian);
  }
  get highWaterMark() {
    let handle = this.#handle;
    if (handle === void 0)
      return;
    return DataViewPrototypeGetUint32(handle, this.#offset + IDX_STATE_STREAM_HIGH_WATER_MARK, kIsLittleEndian);
  }
  set highWaterMark(val) {
    let handle = this.#handle;
    if (handle === void 0)
      return;
    DataViewPrototypeSetUint32(handle, this.#offset + IDX_STATE_STREAM_HIGH_WATER_MARK, val, kIsLittleEndian);
  }
  toString() {
    return JSONStringify(this.toJSON());
  }
  toJSON() {
    if (this.#handle === void 0)
      return kEmptyObject;
    let {
      id,
      pending,
      finSent,
      finReceived,
      readEnded,
      writeEnded,
      reset,
      hasOutbound,
      hasReader,
      wantsBlock,
      wantsReset,
      wantsHeaders,
      wantsTrailers,
      wantsStopSending,
      early,
      resetCode,
      writeDesiredSize,
      highWaterMark
    } = this;
    return {
      __proto__: null,
      id: `${id}`,
      pending,
      finSent,
      finReceived,
      readEnded,
      writeEnded,
      reset,
      hasOutbound,
      hasReader,
      wantsBlock,
      wantsReset,
      wantsHeaders,
      wantsTrailers,
      wantsStopSending,
      early,
      resetCode: `${resetCode}`,
      writeDesiredSize,
      highWaterMark
    };
  }
  [kInspect](depth, options) {
    if (this.#handle === void 0)
      return "QuicStreamState { <Closed> }";
    if (depth < 0)
      return "QuicStreamState { }";
    let opts = {
      __proto__: null,
      ...options,
      depth: options.depth == null ? null : options.depth - 1
    }, {
      id,
      pending,
      finSent,
      finReceived,
      readEnded,
      writeEnded,
      reset,
      hasOutbound,
      hasReader,
      wantsBlock,
      wantsReset,
      wantsHeaders,
      wantsTrailers,
      wantsStopSending,
      early,
      resetCode,
      writeDesiredSize,
      highWaterMark
    } = this;
    return `QuicStreamState ${inspect({
      id,
      pending,
      finSent,
      finReceived,
      readEnded,
      writeEnded,
      reset,
      hasOutbound,
      hasReader,
      wantsBlock,
      wantsReset,
      wantsHeaders,
      wantsTrailers,
      wantsStopSending,
      early,
      resetCode,
      writeDesiredSize,
      highWaterMark
    }, opts)}`;
  }
  [kFinishClose]() {
    this.#id = this.id, this.#handle = void 0;
  }
}
var in_default = {
  QuicEndpointState,
  QuicSessionState,
  QuicStreamState
};
module.exports = in_default;

// From src/js/internal/quic/state.ts:
// Ported from Node.js lib/internal/quic/state.js (v26.3.0).
